"""
evaluation.py — Offline evaluation framework for the recommendation engine.

Methodology:
  - Leave-One-Out split per user, run across multiple random seeds
  - ALL model components rebuilt from TRAIN DATA ONLY (no leakage)
  - Active-product filter (≥3 train ratings) re-applied, matching production
  - User-CF uses top-N neighbor restriction with normalized weighted-average
  - Metrics reported as mean ± std ACROSS seed-level means (not pooled users)
  - Primary metrics: HitRate@K, NDCG@K, Coverage@K
  - Secondary metrics: Precision@K, Recall@K (redundant under LOO — see notes)
  - RMSE/MAE excluded: serving logic does not produce rating-scale predictions

Run:
    python evaluation.py

Caveats:
  - With 1 held-out item per user: Recall@K = HitRate@K; Precision@K = HitRate@K / K
  - Similarity matrices are recomputed from (filtered) train data per seed
  - Popularity is recomputed from train interactions per seed
  - Std reflects cross-seed variance (3 seeds); estimates are indicative not definitive
"""

import os
import math
import random
import warnings

import numpy as np
import pandas as pd
from sklearn.metrics.pairwise import cosine_similarity

warnings.filterwarnings("ignore", category=RuntimeWarning)

# ── Config ────────────────────────────────────────────────────────────────────
MODEL_DIR        = os.path.join(os.path.dirname(os.path.abspath(__file__)), "model")
K                = 5
SEEDS            = [42, 123, 456]
MIN_USER_RATINGS = 3    # mirrors production: users need ≥3 ratings to be eligible
MIN_ITEM_RATINGS = 3    # mirrors engine.R: products need ≥3 ratings to enter model
TOP_N_NEIGHBORS  = 50   # user-CF: use only top-50 most similar users as neighbors
                         # Rationale: suppresses noise from weakly-similar users;
                         # top-20 too restrictive for this sparse dataset (~3 ratings/user)


# ── Data Loading ──────────────────────────────────────────────────────────────

def load_ratings() -> pd.DataFrame:
    """Load user_ratings.csv — the only artifact used as evaluation source."""
    path = os.path.join(MODEL_DIR, "user_ratings.csv")
    df = pd.read_csv(path, dtype={"UserId": str, "ProductId": str})
    df["Rating"] = df["Rating"].astype(float)
    return df


# ── Train / Test Split ────────────────────────────────────────────────────────

def loo_split(ratings: pd.DataFrame, seed: int):
    """
    Leave-One-Out split: for each user with >= MIN_USER_RATINGS ratings,
    hold out one random interaction as the test item.

    Returns:
        train_df  — pd.DataFrame, all ratings except held-out
        test_dict — {user_id: (product_id, true_rating)}
    """
    rng = random.Random(seed)
    train_rows = []
    test_dict  = {}

    for user_id, group in ratings.groupby("UserId"):
        rows = group.reset_index(drop=True).to_dict("records")
        if len(rows) < MIN_USER_RATINGS:
            train_rows.extend(rows)
            continue
        i    = rng.randrange(len(rows))
        held = rows[i]
        test_dict[user_id] = (held["ProductId"], held["Rating"])
        train_rows.extend(r for j, r in enumerate(rows) if j != i)

    return pd.DataFrame(train_rows), test_dict


# ── Train-Only Model Construction ─────────────────────────────────────────────

def build_train_artifacts(train_df: pd.DataFrame) -> dict:
    """
    Build all model components from TRAIN DATA ONLY.

    Applies MIN_ITEM_RATINGS filter to match production engine.R behavior:
    only products with >= MIN_ITEM_RATINGS interactions in train are kept.

    Returns dict with keys:
        item_sim, user_sim, item_ids, item_idx,
        user_ids, user_idx, train_matrix, train_popularity
    """
    # ── Active-product filter (mirrors engine.R) ──────────────────────────────
    item_counts     = train_df.groupby("ProductId").size()
    active_products = set(item_counts[item_counts >= MIN_ITEM_RATINGS].index)
    filtered_train  = train_df[train_df["ProductId"].isin(active_products)]

    # ── User-item rating matrix ───────────────────────────────────────────────
    pivot = filtered_train.pivot_table(
        index="UserId", columns="ProductId", values="Rating", fill_value=0.0
    )
    user_ids  = list(pivot.index)
    item_ids  = list(pivot.columns)
    user_idx  = {uid: i for i, uid in enumerate(user_ids)}
    item_idx  = {pid: i for i, pid in enumerate(item_ids)}
    train_mat = pivot.values.astype(np.float64)  # (n_users, n_items)

    # ── Similarity matrices from train data only ──────────────────────────────
    # Items are columns → transpose for item-item similarity
    item_sim = cosine_similarity(train_mat.T)  # (n_items, n_items)
    user_sim = cosine_similarity(train_mat)    # (n_users, n_users)

    # ── Popularity from filtered train interactions ───────────────────────────
    pop_counts       = filtered_train.groupby("ProductId").size().sort_values(ascending=False)
    train_popularity = list(pop_counts.index)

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
    Item-CF: score(u, i) = user_vec · item_sim[:, i], from train ratings only.
    Seen items are masked before ranking.
    """
    n_items  = len(item_ids)
    user_vec = np.zeros(n_items)
    for pid, rating in user_train_pairs:
        if pid in item_idx:
            user_vec[item_idx[pid]] = rating

    if user_vec.sum() == 0:
        return []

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

    rated_mask = (train_matrix > 0).astype(np.float64)  # (n_users, n_items)

    numerator   = sim_row          @ train_matrix   # (n_items,) — weighted ratings
    denominator = np.abs(sim_row)  @ rated_mask     # (n_items,) — |sim|-weighted rater count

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

    After the train-time active-product filter, some held-out items may not
    be in the train catalog. These are 'impossible' cases: no method can ever
    recommend them. Two policies:
      skip_impossible=False (default): count them as zeros — production realism.
          All methods equally penalized. Absolute metrics may be deflated.
      skip_impossible=True: exclude impossible users from metric computation.
          Fairer model comparison; removes production constraint.
    Counts (n_evaluable, n_impossible) are always reported.

    Returns:
        {method: {metric: mean_over_users, ...},
         "_meta": {n_total, n_evaluable, n_impossible, skip_impossible}}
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
    train_item_set   = set(item_ids)  # items surviving the ≥MIN_ITEM_RATINGS filter

    train_by_user: dict = {}
    for uid, grp in train_df.groupby("UserId"):
        train_by_user[uid] = list(zip(grp["ProductId"], grp["Rating"]))

    methods   = ["item_cf", "user_cf", "popularity"]
    scores    = {m: {"hit_rate": [], "ndcg": [], "precision": [], "recall": []}
                 for m in methods}
    recs_sets = {m: set() for m in methods}  # for coverage

    n_total      = len(test_dict)
    n_impossible = 0

    for user_id, (test_item, _) in test_dict.items():
        is_impossible = test_item not in train_item_set

        if is_impossible:
            n_impossible += 1
            if skip_impossible:
                continue  # exclude from metrics entirely
            # else: fall through — all methods produce empty recs → score 0

        user_train = train_by_user.get(user_id, [])
        seen_set   = {pid for pid, _ in user_train}
        relevant   = {test_item}

        if is_impossible:
            # Test item not recommendable by any method; force empty recs
            item_recs = user_recs = pop_recs = []
        else:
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

    n_evaluable = n_total - n_impossible
    n_catalog   = len(item_ids)

    results = {"_meta": {
        "n_total":         n_total,
        "n_evaluable":     n_evaluable,
        "n_impossible":    n_impossible,
        "skip_impossible": skip_impossible,
    }}

    for m in methods:
        s = scores[m]
        results[m] = {
            "hit_rate":  float(np.mean(s["hit_rate"]))  if s["hit_rate"]  else 0.0,
            "ndcg":      float(np.mean(s["ndcg"]))      if s["ndcg"]      else 0.0,
            "precision": float(np.mean(s["precision"])) if s["precision"] else 0.0,
            "recall":    float(np.mean(s["recall"]))    if s["recall"]    else 0.0,
            "coverage":  len(recs_sets[m]) / n_catalog  if n_catalog > 0  else 0.0,
            "n_users":   n_evaluable if skip_impossible else n_total,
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
    ratings    = load_ratings()
    n_eligible = (ratings.groupby("UserId").size() >= MIN_USER_RATINGS).sum()
    policy     = "skip impossible" if skip_impossible else "count impossible as zero"
    print(f"  Eligible users (≥{MIN_USER_RATINGS} ratings): {n_eligible}")
    print(f"  MIN_ITEM_RATINGS filter: ≥{MIN_ITEM_RATINGS} train interactions")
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
        "n_total":         int(round(np.mean([sr["_meta"]["n_total"]      for sr in seed_results]))),
        "n_evaluable":     int(round(np.mean([sr["_meta"]["n_evaluable"]  for sr in seed_results]))),
        "n_impossible":    int(round(np.mean([sr["_meta"]["n_impossible"] for sr in seed_results]))),
        "skip_impossible": skip_impossible,
    }

    return final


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
        f"  Active-product filter: >=3 train ratings (matches production)",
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
        f"  Impossible (filtered out)   : {meta.get('n_impossible', '?')}",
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

def main():
    # skip_impossible=False: impossible held-out items counted as zeros (default).
    # Set skip_impossible=True to evaluate only on users whose held-out item
    # survived the train-time product filter (fairer model comparison).
    results = run_evaluation(
        k=K,
        seeds=SEEDS,
        n_neighbors=TOP_N_NEIGHBORS,
        skip_impossible=False,
    )
    print(format_results(results, k=K, seeds=SEEDS, n_neighbors=TOP_N_NEIGHBORS))
    return results


if __name__ == "__main__":
    main()
