"""
evaluation.py — Offline evaluation framework for the recommendation engine.

Methodology:
  - Leave-One-Out split per user, run across multiple random seeds
  - ALL model components rebuilt from TRAIN DATA ONLY (no leakage)
  - Iterative k-core applied to full dataset BEFORE LOO split (guarantees every held-out item
    remains in the training catalog — 0 invalid test cases)
  - User-CF uses top-N neighbor restriction with normalized weighted-average
  - Metrics reported as mean ± std ACROSS seed-level means (not pooled users)
  - Primary metrics: HitRate@K, NDCG@K, Coverage@K
  - Secondary metrics: Precision@K, Recall@K (redundant under LOO — see notes)
  - RMSE/MAE excluded: serving logic does not produce rating-scale predictions

Preprocessing context (current state):
  user_ratings.csv schema: UserId, ProductId, Rating (=global TAR), EffectiveRating, Timestamp
    EffectiveRating = clamp(Rating + SENTIMENT_ALPHA * tanh((pos-neg)/sqrt(tokens)), 1, 5)
    Timestamp: used by build_train_artifacts() to recompute temporal weights per LOO split.
  Temporal leakage fix: TAR is recomputed inside each LOO split using train-only REF_DATE,
    so held-out test item timestamps do not influence training temporal weights.
  k-core pre-filter: iterative k-core applied before LOO split; no secondary product filter
    inside build_train_artifacts(). engine.R and evaluation.py MUST keep MIN thresholds in sync.
  Mean-centering: user mean subtracted from known ratings before cosine similarity, matching
    engine.R ITEM_CF_MATRIX/USER_CF_MATRIX = R_centered representation.

  What this evaluation measures:
    Ranking-recovery — whether the held-out item appears in the top-K recommendation list
    when the model is trained on the remaining interactions.

  What this evaluation does NOT measure:
    (a) Whether EffectiveRating faithfully represents textual sentiment.
    (b) Whether users would prefer sentiment-augmented recommendations over the star-only
        baseline in a live setting.
    (c) Absolute recommendation quality — only relative change in ranking signal.

  Sentiment augmentation changes the training signal (effective rating values in the
  user-item matrix), not the relevance definition (ProductId match). Any improvement in
  HitRate@K indicates that the augmented ratings produce a better collaborative filtering
  ranking signal. It does not validate sentiment accuracy.

Run:
    python evaluation.py

Caveats:
  - With 1 held-out item per user: Recall@K = HitRate@K; Precision@K = HitRate@K / K
  - Similarity matrices are recomputed from (filtered) train data per seed
  - Popularity is recomputed from train interactions per seed
  - Std reflects cross-seed variance (3 seeds); estimates are indicative not definitive
"""

import json
import os
import math
import random
import warnings

import numpy as np
import pandas as pd
from sklearn.metrics.pairwise import cosine_similarity

warnings.filterwarnings("ignore", category=RuntimeWarning)

# ── Config ────────────────────────────────────────────────────────────────────
MODEL_DIR               = os.path.join(os.path.dirname(os.path.abspath(__file__)), "model")
K                       = 5
SEEDS                   = [42, 123, 456]
MIN_USER_RATINGS        = 3    # Chosen value (threshold experiment 2026-03-22) — mirrors engine.R and recommender.py
MIN_PRODUCT_RATINGS     = 3    # Chosen value — mirrors engine.R MIN_PRODUCT_RATINGS and recommender.py
TOP_N_NEIGHBORS         = 50   # user-CF: use only top-50 most similar users as neighbors
TEMPORAL_HALF_LIFE_DAYS = 1095 # mirrors engine.R: used to recompute time_weight per LOO split


# ── Data Loading ──────────────────────────────────────────────────────────────

def load_ratings() -> pd.DataFrame:
    """Load user_ratings.csv — the only artifact used as evaluation source.

    Reads the extended schema: UserId, ProductId, Rating (=global TAR),
    EffectiveRating (pre-temporal, post-sentiment), Timestamp.
    EffectiveRating and Timestamp are used by build_train_artifacts() to
    recompute temporal weights from train-only REF_DATE per LOO split.
    """
    path = os.path.join(MODEL_DIR, "user_ratings.csv")
    df = pd.read_csv(path, dtype={"UserId": str, "ProductId": str})
    df["Rating"]          = df["Rating"].astype(float)
    df["EffectiveRating"] = df["EffectiveRating"].astype(float)
    df["Timestamp"]       = pd.to_datetime(df["Timestamp"])
    return df


# ── Train / Test Split ────────────────────────────────────────────────────────

def loo_split(ratings: pd.DataFrame, seed: int):
    """
    Leave-One-Out split: for each user with >= MIN_USER_RATINGS ratings,
    hold out one random interaction as the test item.

    Zero-training-interactions guard: after initial random assignment,
    checks whether any item has ALL its interactions held out (leaving 0
    in training). For each such item, one affected user is reassigned to
    hold out a different item. Repeats until stable (max 200 passes).
    This is the edge case where all raters of an item independently chose
    it as their hold-out — a valid miss after k-core, not a pipeline error,
    but caught here to keep the post-split assertion clean.

    Returns:
        train_df  — pd.DataFrame, all ratings except held-out
        test_dict — {user_id: (product_id, true_rating)}

    Note: true_rating in test_dict is the EffectiveRating value as stored in
    user_ratings.csv. It is never used in metric computation — only ProductId
    determines relevance. Rating values affect CF scoring (matrix entries) but
    not hit/miss determination.
    """
    from collections import Counter

    rng = random.Random(seed)

    # Build per-user record lists
    user_groups: dict = {}
    for user_id, group in ratings.groupby("UserId"):
        user_groups[user_id] = group.reset_index(drop=True).to_dict("records")

    # Initial independent random hold-out index per eligible user
    holdout_idx: dict = {}
    for user_id, rows in user_groups.items():
        holdout_idx[user_id] = rng.randrange(len(rows)) if len(rows) >= MIN_USER_RATINGS else None

    # Total interaction count per item across the full (k-core) dataset
    item_counts = ratings.groupby("ProductId").size().to_dict()
    eligible_users = [u for u, idx in holdout_idx.items() if idx is not None]

    # Guard: fix items that would have 0 training interactions.
    # This occurs when every rater of an item independently holds it out.
    # Reassign one affected user to a different item until stable.
    for _ in range(200):
        held_items  = [user_groups[u][holdout_idx[u]]["ProductId"] for u in eligible_users]
        holdout_freq = Counter(held_items)
        zero_items   = {j for j, cnt in holdout_freq.items()
                        if cnt >= item_counts.get(j, 0)}
        if not zero_items:
            break
        for j in zero_items:
            victims = [u for u in eligible_users
                       if user_groups[u][holdout_idx[u]]["ProductId"] == j]
            u = rng.choice(victims)
            alt_indices = [i for i, row in enumerate(user_groups[u])
                           if row["ProductId"] != j]
            if alt_indices:
                holdout_idx[u] = rng.choice(alt_indices)

    # Build train / test DataFrames from final hold-out assignments
    train_rows: list = []
    test_dict:  dict = {}

    for user_id, rows in user_groups.items():
        idx = holdout_idx[user_id]
        if idx is None:
            train_rows.extend(rows)
            continue
        held = rows[idx]
        test_dict[user_id] = (held["ProductId"], held["Rating"])
        train_rows.extend(r for j, r in enumerate(rows) if j != idx)

    return pd.DataFrame(train_rows), test_dict


# ── K-Core Pre-Filter ─────────────────────────────────────────────────────────

def kcore_filter(
    df: pd.DataFrame,
    min_user: int = MIN_USER_RATINGS,
    min_item: int = MIN_PRODUCT_RATINGS,
) -> tuple:
    """
    Iterative k-core filter: removes products with < min_item interactions, then
    users with < min_user interactions, repeating until no rows are removed.

    Convergence: iteration ends when a full pass (products → users) removes 0 rows.

    NOTE: An "invalid test case" means the held-out item is absent from the
    training catalog — a pipeline error, not a model miss. k-core applied here
    ensures every item has >= min_item global interactions; after LOO holds out
    exactly 1, every item still has >= (min_item - 1) in train. The secondary
    product filter in build_train_artifacts() is therefore removed — it would
    falsely drop those boundary items and re-introduce invalid cases.

    engine.R is the canonical preprocessing source; this function is a standalone
    safety check. If engine.R already applied iterative k-core with the same
    thresholds, this pass converges in 1 iteration with identical counts. Any
    divergence indicates a threshold mismatch — both must use the same
    MIN_USER_RATINGS and MIN_PRODUCT_RATINGS constants.

    Returns (filtered_df, stats_dict).
    """
    loaded_users        = df["UserId"].nunique()
    loaded_products     = df["ProductId"].nunique()
    loaded_interactions = len(df)

    current = df.copy()
    itr     = 0

    while True:
        prev_len = len(current)
        itr     += 1

        product_counts  = current.groupby("ProductId").size()
        active_products = set(product_counts[product_counts >= min_item].index)
        current         = current[current["ProductId"].isin(active_products)]

        user_counts  = current.groupby("UserId").size()
        active_users = set(user_counts[user_counts >= min_user].index)
        current      = current[current["UserId"].isin(active_users)]

        print(f"  k-core iter {itr}: {current['UserId'].nunique()} users, "
              f"{current['ProductId'].nunique()} products, {len(current)} interactions")

        if len(current) == prev_len:
            break  # convergence: no rows removed this pass

    kcore_users        = current["UserId"].nunique()
    kcore_products     = current["ProductId"].nunique()
    kcore_interactions = len(current)
    print(f"  k-core converged in {itr} iteration(s): "
          f"{kcore_users} users, {kcore_products} products, "
          f"{kcore_interactions} interactions "
          f"({round(kcore_interactions / loaded_interactions * 100, 1) if loaded_interactions else 0}% retained)")

    stats = {
        "loaded_users":              loaded_users,
        "loaded_products":           loaded_products,
        "loaded_interactions":       loaded_interactions,
        "kcore_users":               kcore_users,
        "kcore_products":            kcore_products,
        "kcore_interactions":        kcore_interactions,
        "iterations":                itr,
        "pct_users_retained":        round(kcore_users        / loaded_users        * 100, 2) if loaded_users        > 0 else 0.0,
        "pct_products_retained":     round(kcore_products     / loaded_products     * 100, 2) if loaded_products     > 0 else 0.0,
        "pct_interactions_retained": round(kcore_interactions / loaded_interactions * 100, 2) if loaded_interactions > 0 else 0.0,
    }
    return current.reset_index(drop=True), stats


# ── Train-Only Model Construction ─────────────────────────────────────────────

def build_train_artifacts(train_df: pd.DataFrame) -> dict:
    """
    Build all model components from TRAIN DATA ONLY.

    k-core pre-filtering is applied upstream in run_evaluation() before the LOO split.
    No secondary product filter is applied here — see kcore_filter() docstring.

    Temporal fix: recomputes time_weight and TAR from train-only REF_DATE.
      Old issue: user_ratings.csv stores TAR computed with REF_DATE=max(full_dataset),
        so held-out test timestamps contributed to the reference anchor (mild leakage).
      Fix: use max(train_df.Timestamp) as REF_DATE so no test context bleeds in.

    Popularity fix: uses sum(time_weight) per product (exact production formula
      from engine.R with TEMPORAL_POP_BETA=0.0) instead of raw interaction count.
      If TEMPORAL_POP_BETA is changed from 0 in engine.R, update this formula to match.

    Mean-centering: subtracts each user's mean from non-zero entries before
      computing cosine similarity. Mandatory for user-CF; applied to item-CF
      for consistency with engine.R (ITEM_CF_MATRIX = R_centered).

    Returns dict with keys:
        item_sim, user_sim, item_ids, item_idx,
        user_ids, user_idx, train_matrix, train_popularity
    """
    # ── No active-product filter here ─────────────────────────────────────────
    # Iterative k-core is applied to the full dataset in run_evaluation() before
    # any LOO splitting. After k-core, every product has >= MIN_PRODUCT_RATINGS
    # global interactions. After LOO holds out exactly 1 interaction per user,
    # every product still has >= (MIN_PRODUCT_RATINGS - 1) in training. Re-applying
    # MIN_PRODUCT_RATINGS here would incorrectly drop those boundary products,
    # reintroducing invalid test cases (held-out items absent from train catalog).
    filtered_train = train_df.copy()

    # ── Temporal recomputation from train-only REF_DATE ───────────────────────
    # Old issue: Rating column = global TAR (REF_DATE from full dataset including test).
    # Fix: recompute time_weight using max(train Timestamps) as anchor, then recompute
    # TAR from EffectiveRating (Variant A: TAR = 3 + (ER-3)*w), clamped to [1,5].
    train_ref_date = filtered_train["Timestamp"].max()
    age_days = (train_ref_date - filtered_train["Timestamp"]).dt.total_seconds() / 86400.0
    age_days = age_days.clip(lower=0.0)
    time_weight = 0.5 ** (age_days / TEMPORAL_HALF_LIFE_DAYS)
    filtered_train["time_weight"] = time_weight.values
    filtered_train["Rating"] = (
        3.0 + (filtered_train["EffectiveRating"] - 3.0) * filtered_train["time_weight"]
    ).clip(1.0, 5.0)

    # ── Popularity: sum(time_weight) per product — exact production formula ───
    # Production formula (engine.R, TEMPORAL_POP_BETA=0.0): n = sum(time_weight)
    # Old: pop_counts = filtered_train.groupby("ProductId").size()  [raw count]
    # New: time-weighted reach, matching what production popularity baseline serves.
    # If TEMPORAL_POP_BETA is changed from 0 in engine.R, add the quality nudge here.
    pop_df = (
        filtered_train.groupby("ProductId")["time_weight"]
        .sum()
        .sort_values(ascending=False)
    )
    train_popularity = list(pop_df.index)

    # ── User-item rating matrix ───────────────────────────────────────────────
    pivot = filtered_train.pivot_table(
        index="UserId", columns="ProductId", values="Rating", fill_value=0.0
    )
    user_ids = list(pivot.index)
    item_ids = list(pivot.columns)
    user_idx = {uid: i for i, uid in enumerate(user_ids)}
    item_idx = {pid: i for i, pid in enumerate(item_ids)}
    train_mat_raw = pivot.values.astype(np.float64)  # (n_users, n_items)

    # ── Mean-centering: mirrors engine.R R_centered / USER_CF_MATRIX ──────────
    # Subtract each user's mean from non-zero (known) entries only.
    # Zeros (missing ratings) remain 0; they do not count toward the mean.
    # User-CF: mandatory (removes rating-scale bias from cosine similarity).
    # Item-CF: uses same centered matrix for consistency with engine.R.
    nonzero_mask = train_mat_raw != 0
    row_counts   = nonzero_mask.sum(axis=1)
    row_counts   = np.where(row_counts == 0, 1, row_counts)  # guard: all-zero row
    user_means   = train_mat_raw.sum(axis=1) / row_counts
    centered     = train_mat_raw - np.outer(user_means, np.ones(train_mat_raw.shape[1]))
    train_mat    = (centered * nonzero_mask).astype(np.float32)

    # ── Similarity matrices from centered train data only ─────────────────────
    item_sim = cosine_similarity(train_mat.T)  # (n_items, n_items)
    user_sim = cosine_similarity(train_mat)    # (n_users, n_users)

    return {
        "item_sim":         item_sim,
        "user_sim":         user_sim,
        "item_ids":         item_ids,
        "item_idx":         item_idx,
        "user_ids":         user_ids,
        "user_idx":         user_idx,
        "train_matrix":     train_mat,
        "train_popularity": train_popularity,
    }


# ── Recommendation Functions ──────────────────────────────────────────────────

def item_cf_top_k(
    user_train_pairs: list,
    item_sim: np.ndarray,
    item_idx: dict,
    item_ids: list,
    seen_set: set,
    k: int = K,
) -> list:
    """
    Item-CF: score(u, i) = user_vec_centered · item_sim[:, i], from train ratings only.
    user_vec is mean-centered to match the centered item_sim representation.
    Seen items are masked before ranking.
    """
    n_items  = len(item_ids)
    user_vec = np.zeros(n_items)
    for pid, rating in user_train_pairs:
        if pid in item_idx:
            user_vec[item_idx[pid]] = rating

    # Check for any known ratings (sum()==0 is wrong after centering: values cancel)
    nonzero_qv = user_vec != 0
    if not nonzero_qv.any():
        return []

    # Mean-center: must match centered item_sim representation (engine.R ITEM_CF_MATRIX)
    user_vec[nonzero_qv] -= user_vec[nonzero_qv].mean()

    scores = user_vec @ item_sim  # (n_items,)

    for pid in seen_set:
        if pid in item_idx:
            scores[item_idx[pid]] = -np.inf

    top_idx = np.argsort(scores)[::-1][:k]
    return [item_ids[i] for i in top_idx if np.isfinite(scores[i])]


def user_cf_top_k(
    user_id: str,
    user_sim: np.ndarray,
    user_idx: dict,
    train_matrix: np.ndarray,
    item_ids: list,
    item_idx: dict,
    seen_set: set,
    k: int = K,
    n_neighbors: int = TOP_N_NEIGHBORS,
) -> list:
    """
    User-CF with top-N neighbor restriction and normalized weighted-average.

    Formula:
        score(u, i) = Σ_{v ∈ N(u), r(v,i) > 0} sim(u,v) * r(v,i)
                      ─────────────────────────────────────────────
                      Σ_{v ∈ N(u), r(v,i) > 0} |sim(u,v)|

    N(u) = top-n_neighbors most similar users (self excluded).
    Denominator uses |sim| matching the formula exactly.
    Neighbor selection uses explicit index masking — deterministic, no tie issues.
    """
    if user_id not in user_idx:
        return []

    u_i     = user_idx[user_id]
    sim_row = user_sim[u_i, :].copy()
    sim_row[u_i] = 0.0  # exclude self

    # ── Top-N neighbor restriction (explicit index masking — deterministic) ──
    # Cutoff-threshold would keep more than N neighbors on ties.
    # Instead: zero out all but the exact top-N indices.
    if n_neighbors < len(sim_row):
        top_n_idx = np.argsort(sim_row)[::-1][:n_neighbors]
        mask      = np.zeros(len(sim_row), dtype=bool)
        mask[top_n_idx] = True
        sim_row[~mask] = 0.0

    # rated_mask: 1 where user has rated the item in the centered train matrix.
    # After centering, non-zero entries = "rated" (zero = not rated OR rated exactly at mean).
    # Using != 0 rather than > 0 because centered ratings can be negative (below-average).
    rated_mask = (train_matrix != 0).astype(np.float64)  # (n_users, n_items)

    numerator   = sim_row          @ train_matrix   # (n_items,) — weighted centered ratings
    denominator = np.abs(sim_row)  @ rated_mask     # (n_items,) — |sim|-weighted rater count

    # Scores are centered residuals: positive = item expected above neighbors' average
    scores = np.where(denominator > 1e-10, numerator / denominator, 0.0)

    for pid in seen_set:
        if pid in item_idx:
            scores[item_idx[pid]] = -np.inf

    top_idx = np.argsort(scores)[::-1][:k]
    return [item_ids[i] for i in top_idx if np.isfinite(scores[i])]


def popularity_top_k(train_popularity: list, seen_set: set, k: int = K) -> list:
    """Top-K by train-interaction count, excluding items already seen by user."""
    result = []
    for pid in train_popularity:
        if pid not in seen_set:
            result.append(pid)
        if len(result) == k:
            break
    return result


# ── Metric Computation ────────────────────────────────────────────────────────

def hit_rate_at_k(recs: list, relevant: set, k: int) -> float:
    """1.0 if any top-K item is relevant, else 0.0."""
    return 1.0 if any(r in relevant for r in recs[:k]) else 0.0


def ndcg_at_k(recs: list, relevant: set, k: int) -> float:
    """
    Normalized DCG. Under LOO with 1 relevant item:
    NDCG = (1/log2(rank+1)) / (1/log2(2)) if hit, else 0.
    """
    idcg = 1.0 / math.log2(2)  # ideal: hit at rank 1
    for rank, pid in enumerate(recs[:k], start=1):
        if pid in relevant:
            return (1.0 / math.log2(rank + 1)) / idcg
    return 0.0


def precision_at_k(recs: list, relevant: set, k: int) -> float:
    """Hits in top-K / K. Under LOO: always 1/K or 0 (= HitRate / K)."""
    return sum(1 for r in recs[:k] if r in relevant) / k


def recall_at_k(recs: list, relevant: set, k: int) -> float:
    """Hits / |relevant|. Under LOO: identical to HitRate (1 relevant item)."""
    if not relevant:
        return 0.0
    return sum(1 for r in recs[:k] if r in relevant) / len(relevant)


# ── Single-Seed Evaluation ────────────────────────────────────────────────────

def evaluate_one_seed(
    ratings: pd.DataFrame,
    seed: int,
    k: int = K,
    n_neighbors: int = TOP_N_NEIGHBORS,
    skip_impossible: bool = False,
) -> dict:
    """
    Full LOO evaluation for one seed.

    After iterative k-core filtering (applied in run_evaluation() before splitting),
    every held-out item is guaranteed to be in the training catalog. There are no
    "invalid test cases" — a valid miss (item in catalog but not in top-K) is a
    model outcome; an invalid test case (item absent from catalog) would be a
    pipeline error caught by the post-split assertion.

    Post-split assertions validate both the item catalog guarantee and the
    minimum train history per user.

    Returns:
        {method: {metric: mean_over_users, ...},
         "_meta": {n_total, n_evaluable, n_impossible, invalid_test_cases, kcore_applied}}
    """
    train_df, test_dict = loo_split(ratings, seed)
    art = build_train_artifacts(train_df)

    item_sim         = art["item_sim"]
    user_sim         = art["user_sim"]
    item_ids         = art["item_ids"]
    item_idx         = art["item_idx"]
    user_idx         = art["user_idx"]
    train_matrix     = art["train_matrix"]
    train_popularity = art["train_popularity"]
    train_item_set = set(item_ids)  # all items from k-core-filtered training data

    train_by_user: dict = {}
    for uid, grp in train_df.groupby("UserId"):
        train_by_user[uid] = list(zip(grp["ProductId"], grp["Rating"]))

    # ── Post-split validation ─────────────────────────────────────────────────
    # 1. Item check: every held-out item must appear in the training catalog.
    #    An "invalid test case" is a pipeline error, not a model miss (valid miss =
    #    item is in train catalog but not ranked in top-K by the model).
    invalid_cases = {uid: pid for uid, (pid, _) in test_dict.items()
                     if pid not in train_item_set}
    if invalid_cases:
        raise AssertionError(
            f"Post-split validation failed: {len(invalid_cases)} held-out item(s) "
            f"absent from training catalog. This indicates k-core was not correctly "
            f"applied before splitting. First 5: {dict(list(invalid_cases.items())[:5])}"
        )

    # 2. User history check: each evaluated user must have >= MIN_USER_RATINGS - 1
    #    train interactions (k-core guaranteed >= MIN; LOO removes exactly 1).
    min_train_history = min(
        (len(train_by_user.get(uid, [])) for uid in test_dict),
        default=0
    )
    print(f"  [seed validation] min train history after LOO: {min_train_history} "
          f"(expected >= {MIN_USER_RATINGS - 1})")
    if min_train_history < MIN_USER_RATINGS - 1:
        raise AssertionError(
            f"Post-split user validation failed: min train history = {min_train_history}, "
            f"expected >= {MIN_USER_RATINGS - 1}. k-core may not have been applied."
        )

    methods   = ["item_cf", "user_cf", "popularity"]
    scores    = {m: {"hit_rate": [], "ndcg": [], "precision": [], "recall": []}
                 for m in methods}
    recs_sets = {m: set() for m in methods}  # for coverage

    n_total = len(test_dict)

    for user_id, (test_item, _) in test_dict.items():
        user_train = train_by_user.get(user_id, [])
        seen_set   = {pid for pid, _ in user_train}
        # Relevance = ProductId presence in top-K. EffectiveRating values affect
        # CF scoring (rating matrix entries) but not this relevance definition.
        # This is a ranking-recovery evaluation, not a sentiment-faithfulness test.
        relevant = {test_item}

        item_recs = item_cf_top_k(user_train, item_sim, item_idx, item_ids, seen_set, k)
        user_recs = user_cf_top_k(user_id, user_sim, user_idx, train_matrix,
                                  item_ids, item_idx, seen_set, k, n_neighbors)
        pop_recs  = popularity_top_k(train_popularity, seen_set, k)

        for method, recs in [("item_cf", item_recs), ("user_cf", user_recs),
                              ("popularity", pop_recs)]:
            scores[method]["hit_rate"].append(hit_rate_at_k(recs, relevant, k))
            scores[method]["ndcg"].append(ndcg_at_k(recs, relevant, k))
            scores[method]["precision"].append(precision_at_k(recs, relevant, k))
            scores[method]["recall"].append(recall_at_k(recs, relevant, k))
            recs_sets[method].update(recs)

    n_catalog = len(item_ids)

    results = {"_meta": {
        "min_user_ratings":    MIN_USER_RATINGS,
        "min_product_ratings": MIN_PRODUCT_RATINGS,
        "n_total":             n_total,
        "n_evaluable":         n_total,   # all cases evaluable; item in train is guaranteed
        "n_impossible":        0,         # kept for schema compatibility; always 0 after k-core
        "skip_impossible":     skip_impossible,
        "invalid_test_cases":  0,         # items absent from training catalog
        "invalid_pct":         0.0,
        "kcore_applied":       True,
    }}

    for m in methods:
        s = scores[m]
        results[m] = {
            "hit_rate":  float(np.mean(s["hit_rate"]))  if s["hit_rate"]  else 0.0,
            "ndcg":      float(np.mean(s["ndcg"]))      if s["ndcg"]      else 0.0,
            "precision": float(np.mean(s["precision"])) if s["precision"] else 0.0,
            "recall":    float(np.mean(s["recall"]))    if s["recall"]    else 0.0,
            "coverage":  len(recs_sets[m]) / n_catalog  if n_catalog > 0  else 0.0,
            "n_users":   n_total,   # all users are evaluable after k-core
        }

    return results


# ── Multi-Seed Aggregation ────────────────────────────────────────────────────

def run_evaluation(
    k: int = K,
    seeds: list = SEEDS,
    n_neighbors: int = TOP_N_NEIGHBORS,
    skip_impossible: bool = False,
) -> dict:
    """
    Run evaluation across multiple seeds.
    Std is computed ACROSS seed-level means (not pooled per-user observations).

    Returns:
        {method: {metric: {"mean": float, "std": float}}, "_meta": {...}}
    """
    print("Loading ratings …")
    ratings = load_ratings()

    # Load existing eval_results.json as old baseline before overwriting
    old_results   = None
    old_eval_path = os.path.join(MODEL_DIR, "eval_results.json")
    if os.path.exists(old_eval_path):
        with open(old_eval_path) as f:
            old_results = json.load(f)
        print(f"  Loaded old baseline from {old_eval_path}")

    # Apply iterative k-core BEFORE LOO splitting.
    # Guarantees: every held-out item remains in the training catalog (0 invalid test cases).
    print("Applying iterative k-core filter …")
    ratings, kcore_stats = kcore_filter(ratings)
    print()

    n_eligible = (ratings.groupby("UserId").size() >= MIN_USER_RATINGS).sum()
    policy     = "skip impossible" if skip_impossible else "count impossible as zero"
    print(f"  Eligible users after k-core (>={MIN_USER_RATINGS} ratings): {n_eligible}")
    print(f"  k-core guarantees held-out items remain in training catalog (0 invalid test cases)")
    print(f"  User-CF neighbors: top-{n_neighbors}")
    print(f"  Impossible-item policy: {policy}")
    print(f"  Seeds: {seeds}")
    print()

    methods      = ["item_cf", "user_cf", "popularity"]
    metrics      = ["hit_rate", "ndcg", "precision", "recall", "coverage"]
    seed_results = []

    for seed_i, seed in enumerate(seeds, 1):
        print(f"[Seed {seed_i}/{len(seeds)}: {seed}] Building artifacts + evaluating …",
              flush=True)
        seed_results.append(evaluate_one_seed(ratings, seed, k, n_neighbors, skip_impossible))

    # Aggregate mean ± std ACROSS seed-level means
    final = {}
    for m in methods:
        final[m] = {}
        for mt in metrics:
            vals = [sr[m][mt] for sr in seed_results]
            final[m][mt] = {
                "mean": float(np.mean(vals)),
                "std":  float(np.std(vals, ddof=1)) if len(vals) > 1 else 0.0,
            }
        final[m]["n_users"] = seed_results[0][m]["n_users"]

    # Aggregate meta counts (average across seeds)
    final["_meta"] = {
        "min_user_ratings":    MIN_USER_RATINGS,
        "min_product_ratings": MIN_PRODUCT_RATINGS,
        "n_total":             int(round(np.mean([sr["_meta"]["n_total"]     for sr in seed_results]))),
        "n_evaluable":         int(round(np.mean([sr["_meta"]["n_evaluable"] for sr in seed_results]))),
        "n_impossible":        0,
        "skip_impossible":     skip_impossible,
        "invalid_test_cases":  0,
        "invalid_pct":         0.0,
        "kcore_applied":       True,
        "kcore_stats":         kcore_stats,
    }

    _save_dataset_stats(kcore_stats, seed_results)
    if old_results is not None:
        _save_evaluation_comparison(old_results, final)

    return final


# ── Artifact Save Helpers ─────────────────────────────────────────────────────

def _save_dataset_stats(kcore_stats: dict, seed_results: list) -> None:
    """Write model/dataset_stats.json tracking pipeline stages.

    Stages:
      engine_export — what user_ratings.csv contains (post-dedup, post-engine-k-core)
      eval_kcore    — after evaluation.py's own iterative k-core safety check
                      Should match engine_export if engine.R used the same thresholds.
      split         — after LOO split (averaged over seeds)
      validation    — post-split assertion results
    """
    import datetime
    path = os.path.join(MODEL_DIR, "dataset_stats.json")
    data = {
        "_meta": {
            "created_at":          datetime.datetime.utcnow().isoformat() + "Z",
            "pipeline":            "corrected (iterative k-core before LOO split)",
            "min_user_ratings":    MIN_USER_RATINGS,
            "min_product_ratings": MIN_PRODUCT_RATINGS,
            "note": (
                "engine_export = user_ratings.csv as loaded by evaluation.py "
                "(post-dedup, post-engine-k-core — NOT raw input). "
                "eval_kcore = after evaluation.py's own k-core safety check. "
                "These should be identical if engine.R applied iterative k-core "
                "with the same thresholds. engine.R and evaluation.py MUST keep "
                "MIN_USER_RATINGS and MIN_PRODUCT_RATINGS in sync."
            ),
        },
        "engine_export": {
            "stage":        "as loaded from user_ratings.csv (post-dedup, post-engine-k-core)",
            "users":        kcore_stats["loaded_users"],
            "products":     kcore_stats["loaded_products"],
            "interactions": kcore_stats["loaded_interactions"],
        },
        "eval_kcore": {
            "stage":                     "after evaluation.py iterative k-core safety check",
            "users":                     kcore_stats["kcore_users"],
            "products":                  kcore_stats["kcore_products"],
            "interactions":              kcore_stats["kcore_interactions"],
            "iterations":                kcore_stats["iterations"],
            "pct_users_retained":        kcore_stats["pct_users_retained"],
            "pct_products_retained":     kcore_stats["pct_products_retained"],
            "pct_interactions_retained": kcore_stats["pct_interactions_retained"],
        },
        "split": {
            "stage":            "after LOO split (averaged over seeds)",
            "n_seeds":          len(seed_results),
            "avg_n_total":      round(float(np.mean([sr["_meta"]["n_total"]     for sr in seed_results])), 1),
            "avg_n_evaluable":  round(float(np.mean([sr["_meta"]["n_evaluable"] for sr in seed_results])), 1),
            "avg_n_impossible": 0,
            "impossible_pct":   0.0,
        },
        "validation": {
            "status":             "passed",
            "invalid_test_cases": 0,
            "invalid_pct":        0.0,
            "kcore_applied":      True,
            "note": (
                "invalid_test_cases counts held-out items absent from the training "
                "catalog — a pipeline error, not a model miss. k-core before split "
                "guarantees this is always 0."
            ),
        },
    }
    with open(path, "w") as f:
        json.dump(data, f, indent=2)
    print(f"Dataset stats saved → {path}")


def _save_evaluation_comparison(old_results: dict, new_results: dict) -> None:
    """Write model/evaluation_comparison.json comparing old vs corrected pipeline."""
    import datetime
    path    = os.path.join(MODEL_DIR, "evaluation_comparison.json")
    methods = ["item_cf", "user_cf", "popularity"]
    metrics = ["hit_rate", "ndcg", "coverage"]

    old_meta = old_results.get("_meta", {})
    comparison = {
        "_meta": {
            "created_at":         datetime.datetime.utcnow().isoformat() + "Z",
            "old_pipeline":       "flawed: MIN_PRODUCT_RATINGS filter applied AFTER LOO split → invalid test cases",
            "new_pipeline":       "corrected: iterative k-core applied BEFORE LOO split → 0 invalid test cases",
            "old_impossible_pct": round(
                old_meta.get("n_impossible", 0)
                / max(old_meta.get("n_total", 1), 1) * 100, 1
            ),
            "new_impossible_pct": 0.0,
        }
    }
    for m in methods:
        comparison[m] = {}
        for mt in metrics:
            old_v    = old_results.get(m, {}).get(mt)
            new_v    = new_results.get(m, {}).get(mt)
            old_mean = old_v["mean"] if isinstance(old_v, dict) else old_v
            new_mean = new_v["mean"] if isinstance(new_v, dict) else new_v
            delta    = (
                round(new_mean - old_mean, 6)
                if (old_mean is not None and new_mean is not None)
                else None
            )
            comparison[m][mt] = {"old": old_mean, "new": new_mean, "delta": delta}

    with open(path, "w") as f:
        json.dump(comparison, f, indent=2)
    print(f"Evaluation comparison saved → {path}")


# ── Output Formatting ─────────────────────────────────────────────────────────

def format_results(
    results: dict,
    k: int = K,
    seeds: list = SEEDS,
    n_neighbors: int = TOP_N_NEIGHBORS,
) -> str:
    """Formatted ASCII comparison table with mean ± std across seeds."""
    METHODS = [m for m in results if not m.startswith("_")]
    METRICS = ["hit_rate", "ndcg", "precision", "recall", "coverage"]
    LABELS  = {
        "hit_rate":  f"HitRate@{k}",
        "ndcg":      f"NDCG@{k}",
        "precision": f"Precision@{k} \u2020",
        "recall":    f"Recall@{k} \u2021",
        "coverage":  f"Coverage@{k}",
    }
    COL_W = 24
    ROW_W = 18
    width = ROW_W + COL_W * len(METHODS)
    meta  = results.get("_meta", {})
    policy = "skip impossible" if meta.get("skip_impossible") else "count impossible as zero"

    lines = [
        "",
        "=" * width,
        "  OFFLINE EVALUATION RESULTS",
        f"  Leave-One-Out | K={k} | Seeds={seeds} | User-CF neighbors={n_neighbors}",
        "  All model components built from TRAIN DATA ONLY (no leakage)",
        f"  Active-product filter: >={MIN_PRODUCT_RATINGS} train ratings (matches production)",
        "  Std computed ACROSS seed-level means",
        "=" * width,
        f"{'Metric':<{ROW_W}}" + "".join(f"{m:^{COL_W}}" for m in METHODS),
        "-" * width,
    ]

    for mt in METRICS:
        row = f"{LABELS[mt]:<{ROW_W}}"
        for m in METHODS:
            v    = results[m][mt]
            cell = f"{v['mean']:.4f} +/- {v['std']:.4f}"
            row += f"{cell:^{COL_W}}"
        lines.append(row)

    n_users = results[METHODS[0]]["n_users"]
    lines += [
        "-" * width,
        f"{'n_counted_users':<{ROW_W}}" + "".join(f"{n_users:^{COL_W}}" for _ in METHODS),
        "",
        "Held-out item coverage (avg across seeds):",
        f"  Total test users           : {meta.get('n_total', '?')}",
        f"  Evaluable (in train catalog): {meta.get('n_evaluable', '?')}",
        f"  Invalid test cases (pipeline): {meta.get('invalid_test_cases', meta.get('n_impossible', '?'))}  (k-core guarantee: 0)",
        f"  Policy: {policy}",
        "",
        "Notes:",
        f"  + Precision@{k} = HitRate@{k} / {k} under LOO with 1 relevant item",
        f"  ++ Recall@{k}   = HitRate@{k} under LOO with 1 relevant item",
        f"  Coverage@{k}  = unique items recommended / train catalog size",
        "  RMSE/MAE excluded: serving scores are not rating-scale predictions",
        "",
    ]

    return "\n".join(lines)


# ── Entry Point ───────────────────────────────────────────────────────────────

def save_results(results: dict, path: "str | None" = None) -> str:
    """Serialize evaluation results to JSON and write to disk.

    Returns the path written. Safe to call from Streamlit (no numpy types in JSON).
    """
    if path is None:
        path = os.path.join(MODEL_DIR, "eval_results.json")

    def _coerce(v):
        if isinstance(v, (np.floating, np.integer)):
            return float(v)
        return v

    serializable: dict = {}
    for key, val in results.items():
        if key == "_meta":
            serializable[key] = {mk: _coerce(mv) for mk, mv in val.items()}
        else:
            serializable[key] = {
                mk: {"mean": float(mv["mean"]), "std": float(mv["std"])}
                if isinstance(mv, dict) and "mean" in mv
                else _coerce(mv)
                for mk, mv in val.items()
            }

    with open(path, "w") as f:
        json.dump(serializable, f, indent=2)
    return path


def main():
    # k-core applied before split guarantees 0 invalid test cases.
    # skip_impossible kept for API compatibility; has no effect after k-core fix.
    results = run_evaluation(
        k=K,
        seeds=SEEDS,
        n_neighbors=TOP_N_NEIGHBORS,
        skip_impossible=False,
    )
    print(format_results(results, k=K, seeds=SEEDS, n_neighbors=TOP_N_NEIGHBORS))
    out = save_results(results)
    print(f"\nResults saved to: {out}")
    return results


if __name__ == "__main__":
    main()
