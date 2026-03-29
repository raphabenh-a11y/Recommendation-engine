"""
prepare_data.py — Step 1 of the k-core threshold comparison experiment.

Reads model/all_user_ratings.csv (pre-k-core, 14 552 rows) and produces two
filtered datasets — one at MIN=3 (baseline) and one at MIN=2 (experiment) —
plus per-threshold statistics files.

ISOLATION GUARANTEE
  - Reads ONLY: ../../model/all_user_ratings.csv  (read-only)
  - Writes ONLY: data/data_min{K}.csv  and  results/stats_min{K}.json
  - No existing file in model/ or elsewhere is modified.

Run:
    python prepare_data.py
"""

import json
import os

import numpy as np
import pandas as pd

# ── Paths ─────────────────────────────────────────────────────────────────────
HERE        = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
SOURCE_FILE  = os.path.join(PROJECT_ROOT, "model", "all_user_ratings.csv")
DATA_DIR     = os.path.join(HERE, "data")
RESULTS_DIR  = os.path.join(HERE, "results")

# ── Constants (mirror engine.R exactly) ───────────────────────────────────────
TEMPORAL_HALF_LIFE_DAYS = 1095   # 3-year exponential decay — engine.R line 64
THRESHOLDS              = [3, 2] # baseline first, then experiment


# ── K-Core Filter ─────────────────────────────────────────────────────────────
def kcore_filter(df: pd.DataFrame, min_user: int, min_item: int) -> tuple:
    """
    Iterative k-core: products → users, repeat until convergence.
    Exact replica of evaluation.py:170-241 logic.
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

        print(f"    iter {itr}: {current['UserId'].nunique()} users, "
              f"{current['ProductId'].nunique()} products, {len(current)} interactions")

        if len(current) == prev_len:
            break

    kcore_users        = current["UserId"].nunique()
    kcore_products     = current["ProductId"].nunique()
    kcore_interactions = len(current)

    print(f"    converged in {itr} iteration(s): "
          f"{kcore_users} users / {kcore_products} products / "
          f"{kcore_interactions} interactions "
          f"({kcore_interactions / loaded_interactions * 100:.1f}% retained)")

    sparsity = (
        1.0 - (kcore_interactions / (kcore_users * kcore_products))
        if kcore_users > 0 and kcore_products > 0 else 1.0
    )

    # Eligibility: users with >= min_user interactions (can participate in LOO)
    user_counts_post = current.groupby("UserId").size()
    n_eligible = int((user_counts_post >= min_user).sum())

    stats = {
        "threshold":                 min_user,   # same for user and product
        "source":                    "model/all_user_ratings.csv",
        "loaded_users":              loaded_users,
        "loaded_products":           loaded_products,
        "loaded_interactions":       loaded_interactions,
        "kcore_users":               kcore_users,
        "kcore_products":            kcore_products,
        "kcore_interactions":        kcore_interactions,
        "iterations":                itr,
        "sparsity":                  round(sparsity, 8),
        "pct_users_retained":        round(kcore_users        / loaded_users        * 100, 2),
        "pct_products_retained":     round(kcore_products     / loaded_products     * 100, 2),
        "pct_interactions_retained": round(kcore_interactions / loaded_interactions * 100, 2),
        "n_eligible_for_loo":        n_eligible,
        "pct_eligible_for_loo":      round(n_eligible / kcore_users * 100, 2) if kcore_users > 0 else 0.0,
    }
    return current.reset_index(drop=True), stats


# ── Main ──────────────────────────────────────────────────────────────────────
def main():
    print(f"Source: {SOURCE_FILE}")
    if not os.path.exists(SOURCE_FILE):
        raise FileNotFoundError(f"Source file not found: {SOURCE_FILE}")

    # Load pre-kcore data: UserId, ProductId, EffectiveRating, Timestamp
    print("Loading all_user_ratings.csv …")
    df = pd.read_csv(SOURCE_FILE, dtype={"UserId": str, "ProductId": str})
    df["EffectiveRating"] = df["EffectiveRating"].astype(float)
    df["Timestamp"]       = pd.to_datetime(df["Timestamp"])
    print(f"  Loaded {len(df):,} rows — "
          f"{df['UserId'].nunique()} users, {df['ProductId'].nunique()} products")

    # Compute global TAR (Rating) from global REF_DATE = max(Timestamp)
    # eval_experiment.py recomputes TAR per LOO split from EffectiveRating + Timestamp;
    # this column just satisfies the input schema.
    print("Computing global temporal adjustment (Rating = TAR) …")
    ref_date  = df["Timestamp"].max()
    age_days  = (ref_date - df["Timestamp"]).dt.total_seconds() / 86400.0
    age_days  = age_days.clip(lower=0.0)
    time_w    = 0.5 ** (age_days / TEMPORAL_HALF_LIFE_DAYS)
    df["Rating"] = (3.0 + (df["EffectiveRating"] - 3.0) * time_w).clip(1.0, 5.0)
    print(f"  Global REF_DATE: {ref_date}")

    # Reorder columns to match user_ratings.csv schema
    df = df[["UserId", "ProductId", "Rating", "EffectiveRating", "Timestamp"]]

    for min_k in THRESHOLDS:
        print(f"\n{'='*60}")
        print(f"Applying k-core MIN={min_k} …")
        filtered, stats = kcore_filter(df, min_user=min_k, min_item=min_k)

        # Save filtered data
        out_data = os.path.join(DATA_DIR, f"data_min{min_k}.csv")
        filtered.to_csv(out_data, index=False)
        print(f"  → Saved {len(filtered):,} rows to {out_data}")

        # Save statistics
        out_stats = os.path.join(RESULTS_DIR, f"stats_min{min_k}.json")
        with open(out_stats, "w") as f:
            json.dump(stats, f, indent=2)
        print(f"  → Saved stats to {out_stats}")

    print("\nDone. No files in model/ were modified.")


if __name__ == "__main__":
    main()
