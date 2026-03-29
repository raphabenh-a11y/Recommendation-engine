"""
eval_experiment.py — Step 2 of the k-core threshold comparison experiment.

Self-contained LOO evaluation script.  Replicates evaluation.py logic exactly —
same algorithms, same constants, same seeds — with two differences:
  1. Data file and MIN threshold are CLI parameters (not hardcoded to model/).
  2. Results are written to experiments/kcore_threshold_comparison/results/,
     never to model/.

ISOLATION GUARANTEE
  - Reads ONLY: data/data_min{K}.csv  (written by prepare_data.py)
  - Writes ONLY: results/eval_min{K}.json
  - No file in model/ or any other production path is read or written.

Run:
    python eval_experiment.py --min-k 3   # baseline
    python eval_experiment.py --min-k 2   # experiment
"""

import argparse
import json
import math
import os
import random
import warnings

import numpy as np
import pandas as pd
from sklearn.metrics.pairwise import cosine_similarity

warnings.filterwarnings("ignore", category=RuntimeWarning)

# ── Constants (exact mirrors of evaluation.py) ────────────────────────────────
K                       = 5
SEEDS                   = [42, 123, 456]
TOP_N_NEIGHBORS         = 50
TEMPORAL_HALF_LIFE_DAYS = 1095

# ── Paths ─────────────────────────────────────────────────────────────────────
HERE        = os.path.dirname(os.path.abspath(__file__))
DATA_DIR    = os.path.join(HERE, "data")
RESULTS_DIR = os.path.join(HERE, "results")


# ── K-Core Filter ─────────────────────────────────────────────────────────────
def kcore_filter(df: pd.DataFrame, min_user: int, min_item: int) -> tuple:
    """
    Iterative k-core filter — exact replica of evaluation.py:170-241.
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
            break

    kcore_users        = current["UserId"].nunique()
    kcore_products     = current["ProductId"].nunique()
    kcore_interactions = len(current)
    print(f"  k-core converged in {itr} iteration(s): "
          f"{kcore_users} users, {kcore_products} products, "
          f"{kcore_interactions} interactions "
          f"({kcore_interactions / loaded_interactions * 100:.1f}% retained)")

    sparsity = (
        1.0 - (kcore_interactions / (kcore_users * kcore_products))
        if kcore_users > 0 and kcore_products > 0 else 1.0
    )

    stats = {
        "loaded_users":              loaded_users,
        "loaded_products":           loaded_products,
        "loaded_interactions":       loaded_interactions,
        "kcore_users":               kcore_users,
        "kcore_products":            kcore_products,
        "kcore_interactions":        kcore_interactions,
        "iterations":                itr,
        "sparsity":                  round(sparsity, 8),
        "pct_users_retained":        round(kcore_users        / loaded_users        * 100, 2) if loaded_users        > 0 else 0.0,
        "pct_products_retained":     round(kcore_products     / loaded_products     * 100, 2) if loaded_products     > 0 else 0.0,
        "pct_interactions_retained": round(kcore_interactions / loaded_interactions * 100, 2) if loaded_interactions > 0 else 0.0,
    }
    return current.reset_index(drop=True), stats


# ── LOO Split ─────────────────────────────────────────────────────────────────
def loo_split(ratings: pd.DataFrame, seed: int, min_user_ratings: int) -> tuple:
    """
    Leave-One-Out split — exact replica of evaluation.py:93-165.
    Returns (train_df, test_dict).
    """
    from collections import Counter

    rng = random.Random(seed)

    user_groups: dict = {}
    for user_id, group in ratings.groupby("UserId"):
        user_groups[user_id] = group.reset_index(drop=True).to_dict("records")

    holdout_idx: dict = {}
    for user_id, rows in user_groups.items():
        holdout_idx[user_id] = rng.randrange(len(rows)) if len(rows) >= min_user_ratings else None

    item_counts    = ratings.groupby("ProductId").size().to_dict()
    eligible_users = [u for u, idx in holdout_idx.items() if idx is not None]

    for _ in range(200):
        held_items   = [user_groups[u][holdout_idx[u]]["ProductId"] for u in eligible_users]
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


# ── Build Train Artifacts ─────────────────────────────────────────────────────
def build_train_artifacts(train_df: pd.DataFrame) -> dict:
    """
    Build model components from train data only — exact replica of evaluation.py:246-339.
    Recomputes TAR from EffectiveRating + train-only REF_DATE (temporal leakage fix).
    """
    filtered_train = train_df.copy()

    # Temporal recomputation from train-only REF_DATE
    train_ref_date = filtered_train["Timestamp"].max()
    age_days       = (train_ref_date - filtered_train["Timestamp"]).dt.total_seconds() / 86400.0
    age_days       = age_days.clip(lower=0.0)
    time_weight    = 0.5 ** (age_days / TEMPORAL_HALF_LIFE_DAYS)
    filtered_train["time_weight"] = time_weight.values
    filtered_train["Rating"] = (
        3.0 + (filtered_train["EffectiveRating"] - 3.0) * filtered_train["time_weight"]
    ).clip(1.0, 5.0)

    # Popularity: sum(time_weight) — exact production formula (TEMPORAL_POP_BETA=0)
    pop_df = (
        filtered_train.groupby("ProductId")["time_weight"]
        .sum()
        .sort_values(ascending=False)
    )
    train_popularity = list(pop_df.index)

    # User-item rating matrix
    pivot = filtered_train.pivot_table(
        index="UserId", columns="ProductId", values="Rating", fill_value=0.0
    )
    user_ids = list(pivot.index)
    item_ids = list(pivot.columns)
    user_idx = {uid: i for i, uid in enumerate(user_ids)}
    item_idx = {pid: i for i, pid in enumerate(item_ids)}
    train_mat_raw = pivot.values.astype(np.float64)

    # Mean-centering (non-zero entries only) — mirrors engine.R R_centered
    nonzero_mask = train_mat_raw != 0
    row_counts   = nonzero_mask.sum(axis=1)
    row_counts   = np.where(row_counts == 0, 1, row_counts)
    user_means   = train_mat_raw.sum(axis=1) / row_counts
    centered     = train_mat_raw - np.outer(user_means, np.ones(train_mat_raw.shape[1]))
    train_mat    = (centered * nonzero_mask).astype(np.float32)

    # Similarity matrices from centered train data only
    item_sim = cosine_similarity(train_mat.T)
    user_sim = cosine_similarity(train_mat)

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
def item_cf_top_k(user_train_pairs, item_sim, item_idx, item_ids, seen_set, k=K):
    """Item-CF — exact replica of evaluation.py:344-378."""
    n_items  = len(item_ids)
    user_vec = np.zeros(n_items)
    for pid, rating in user_train_pairs:
        if pid in item_idx:
            user_vec[item_idx[pid]] = rating

    nonzero_qv = user_vec != 0
    if not nonzero_qv.any():
        return []

    user_vec[nonzero_qv] -= user_vec[nonzero_qv].mean()
    scores = user_vec @ item_sim

    for pid in seen_set:
        if pid in item_idx:
            scores[item_idx[pid]] = -np.inf

    top_idx = np.argsort(scores)[::-1][:k]
    return [item_ids[i] for i in top_idx if np.isfinite(scores[i])]


def user_cf_top_k(user_id, user_sim, user_idx, train_matrix, item_ids, item_idx,
                  seen_set, k=K, n_neighbors=TOP_N_NEIGHBORS):
    """User-CF with top-N restriction — exact replica of evaluation.py:381-436."""
    if user_id not in user_idx:
        return []

    u_i     = user_idx[user_id]
    sim_row = user_sim[u_i, :].copy()
    sim_row[u_i] = 0.0

    if n_neighbors < len(sim_row):
        top_n_idx = np.argsort(sim_row)[::-1][:n_neighbors]
        mask      = np.zeros(len(sim_row), dtype=bool)
        mask[top_n_idx] = True
        sim_row[~mask] = 0.0

    rated_mask  = (train_matrix != 0).astype(np.float64)
    numerator   = sim_row         @ train_matrix
    denominator = np.abs(sim_row) @ rated_mask
    scores      = np.where(denominator > 1e-10, numerator / denominator, 0.0)

    for pid in seen_set:
        if pid in item_idx:
            scores[item_idx[pid]] = -np.inf

    top_idx = np.argsort(scores)[::-1][:k]
    return [item_ids[i] for i in top_idx if np.isfinite(scores[i])]


def popularity_top_k(train_popularity, seen_set, k=K):
    """Popularity — exact replica of evaluation.py:439-447."""
    result = []
    for pid in train_popularity:
        if pid not in seen_set:
            result.append(pid)
        if len(result) == k:
            break
    return result


# ── Metric Functions ──────────────────────────────────────────────────────────
def hit_rate_at_k(recs, relevant, k):
    return 1.0 if any(r in relevant for r in recs[:k]) else 0.0

def ndcg_at_k(recs, relevant, k):
    idcg = 1.0 / math.log2(2)
    for rank, pid in enumerate(recs[:k], start=1):
        if pid in relevant:
            return (1.0 / math.log2(rank + 1)) / idcg
    return 0.0

def precision_at_k(recs, relevant, k):
    return sum(1 for r in recs[:k] if r in relevant) / k

def recall_at_k(recs, relevant, k):
    if not relevant:
        return 0.0
    return sum(1 for r in recs[:k] if r in relevant) / len(relevant)


# ── Single-Seed Evaluation ────────────────────────────────────────────────────
def evaluate_one_seed(ratings, seed, min_user_ratings, k=K,
                      n_neighbors=TOP_N_NEIGHBORS) -> dict:
    """Full LOO evaluation for one seed — exact replica of evaluation.py:483-602."""
    train_df, test_dict = loo_split(ratings, seed, min_user_ratings)
    art = build_train_artifacts(train_df)

    item_sim         = art["item_sim"]
    user_sim         = art["user_sim"]
    item_ids         = art["item_ids"]
    item_idx         = art["item_idx"]
    user_idx         = art["user_idx"]
    train_matrix     = art["train_matrix"]
    train_popularity = art["train_popularity"]
    train_item_set   = set(item_ids)

    train_by_user: dict = {}
    for uid, grp in train_df.groupby("UserId"):
        train_by_user[uid] = list(zip(grp["ProductId"], grp["Rating"]))

    # Post-split validation 1: held-out items in training catalog
    invalid_cases = {uid: pid for uid, (pid, _) in test_dict.items()
                     if pid not in train_item_set}
    if invalid_cases:
        raise AssertionError(
            f"Post-split validation failed: {len(invalid_cases)} held-out item(s) "
            f"absent from training catalog. k-core may not have been applied correctly."
        )

    # Post-split validation 2: min train history
    min_train_history = min(
        (len(train_by_user.get(uid, [])) for uid in test_dict),
        default=0
    )
    print(f"  [seed validation] min train history after LOO: {min_train_history} "
          f"(expected >= {min_user_ratings - 1})")
    if min_train_history < min_user_ratings - 1:
        raise AssertionError(
            f"Post-split user validation failed: min train history = {min_train_history}, "
            f"expected >= {min_user_ratings - 1}."
        )

    methods   = ["item_cf", "user_cf", "popularity"]
    scores    = {m: {"hit_rate": [], "ndcg": [], "precision": [], "recall": []}
                 for m in methods}
    recs_sets = {m: set() for m in methods}

    n_total = len(test_dict)

    for user_id, (test_item, _) in test_dict.items():
        user_train = train_by_user.get(user_id, [])
        seen_set   = {pid for pid, _ in user_train}
        relevant   = {test_item}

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
        "n_total":      n_total,
        "n_evaluable":  n_total,
        "n_impossible": 0,
        "kcore_applied": True,
    }}

    for m in methods:
        s = scores[m]
        results[m] = {
            "hit_rate":  float(np.mean(s["hit_rate"]))  if s["hit_rate"]  else 0.0,
            "ndcg":      float(np.mean(s["ndcg"]))      if s["ndcg"]      else 0.0,
            "precision": float(np.mean(s["precision"])) if s["precision"] else 0.0,
            "recall":    float(np.mean(s["recall"]))    if s["recall"]    else 0.0,
            "coverage":  len(recs_sets[m]) / n_catalog  if n_catalog > 0  else 0.0,
            "n_users":   n_total,
        }

    return results


# ── Multi-Seed Aggregation ────────────────────────────────────────────────────
def run_evaluation(data_file: str, min_k: int) -> dict:
    """
    Run LOO evaluation across 3 seeds.
    Std computed ACROSS seed-level means — mirrors evaluation.py:655-679.
    """
    print(f"Loading data from: {data_file}")
    df = pd.read_csv(data_file, dtype={"UserId": str, "ProductId": str})
    df["Rating"]          = df["Rating"].astype(float)
    df["EffectiveRating"] = df["EffectiveRating"].astype(float)
    df["Timestamp"]       = pd.to_datetime(df["Timestamp"])
    print(f"  {len(df):,} rows loaded — "
          f"{df['UserId'].nunique()} users, {df['ProductId'].nunique()} products")

    # K-core safety pass (data was pre-filtered by prepare_data.py; should converge in 1 iter)
    print("Applying iterative k-core filter …")
    ratings, kcore_stats = kcore_filter(df, min_user=min_k, min_item=min_k)
    print()

    n_eligible = int((ratings.groupby("UserId").size() >= min_k).sum())
    sparsity   = kcore_stats["sparsity"]

    print(f"  Eligible users (>= {min_k} ratings): {n_eligible}")
    print(f"  Sparsity: {sparsity:.6f}")
    print(f"  Seeds: {SEEDS}")
    print()

    methods      = ["item_cf", "user_cf", "popularity"]
    metrics      = ["hit_rate", "ndcg", "precision", "recall", "coverage"]
    seed_results = []

    for seed_i, seed in enumerate(SEEDS, 1):
        print(f"[Seed {seed_i}/{len(SEEDS)}: {seed}] Building artifacts + evaluating …",
              flush=True)
        seed_results.append(evaluate_one_seed(ratings, seed, min_k, K, TOP_N_NEIGHBORS))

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

    final["_meta"] = {
        "min_user_ratings":    min_k,
        "min_product_ratings": min_k,
        "n_total":             int(round(np.mean([sr["_meta"]["n_total"]     for sr in seed_results]))),
        "n_evaluable":         int(round(np.mean([sr["_meta"]["n_evaluable"] for sr in seed_results]))),
        "n_impossible":        0,
        "kcore_applied":       True,
        "kcore_stats":         kcore_stats,
        "sparsity":            sparsity,
        "n_eligible":          n_eligible,
        "pct_eligible":        round(n_eligible / kcore_stats["kcore_users"] * 100, 2)
                               if kcore_stats["kcore_users"] > 0 else 0.0,
        "seeds":               SEEDS,
        "k":                   K,
        "top_n_neighbors":     TOP_N_NEIGHBORS,
        "data_file":           os.path.basename(data_file),
        "isolation_note":      "experiment only — no model/ artifacts modified",
    }

    return final


# ── Entry Point ───────────────────────────────────────────────────────────────
def main():
    parser = argparse.ArgumentParser(description="Isolated k-core threshold evaluation")
    parser.add_argument("--min-k", type=int, required=True, choices=[2, 3],
                        help="K-core threshold (2=experiment, 3=baseline)")
    args = parser.parse_args()

    min_k     = args.min_k
    data_file = os.path.join(DATA_DIR, f"data_min{min_k}.csv")
    out_file  = os.path.join(RESULTS_DIR, f"eval_min{min_k}.json")

    if not os.path.exists(data_file):
        raise FileNotFoundError(
            f"Data file not found: {data_file}\n"
            "Run prepare_data.py first."
        )

    print(f"\n{'='*60}")
    print(f"EXPERIMENT: k-core MIN={min_k}")
    print(f"{'='*60}\n")

    results = run_evaluation(data_file, min_k)

    with open(out_file, "w") as f:
        json.dump(results, f, indent=2)

    print(f"\nResults saved to: {out_file}")
    print(f"  Item-CF  HitRate@{K}: {results['item_cf']['hit_rate']['mean']:.4f} "
          f"± {results['item_cf']['hit_rate']['std']:.4f}")
    print(f"  User-CF  HitRate@{K}: {results['user_cf']['hit_rate']['mean']:.4f} "
          f"± {results['user_cf']['hit_rate']['std']:.4f}")
    print(f"  Popularity HitRate@{K}: {results['popularity']['hit_rate']['mean']:.4f} "
          f"± {results['popularity']['hit_rate']['std']:.4f}")
    print(f"\nNo files in model/ were read or modified.")


if __name__ == "__main__":
    main()
