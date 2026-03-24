"""
recommender.py — Thin serving layer over R-generated model artifacts.

The recommendation model is built entirely by engine.R (item-based and
user-based collaborative filtering with cosine similarity, as implemented in
recommender.Rmd).  This file only loads the pre-computed CSV files and
performs fast serving dot-products at query time.

Run engine.R first (or let load_engine() do it automatically):
    Rscript engine.R
"""

import os
import subprocess
from dataclasses import dataclass, field

import numpy as np
import pandas as pd


# ── Config ────────────────────────────────────────────────────────────────────
MIN_USER_RATINGS    = 3  # Chosen value (threshold experiment 2026-03-22) — mirrors engine.R and evaluation.py
MIN_PRODUCT_RATINGS = 3  # Mirrors engine.R MIN_PRODUCT_RATINGS and evaluation.py — canonical source for api.py
TOPK                = 5  # mirrors R: top_n = 5
MODEL_DIR        = os.path.join(os.path.dirname(os.path.abspath(__file__)), "model")
ENGINE_R         = os.path.join(os.path.dirname(os.path.abspath(__file__)), "engine.R")


@dataclass
class MethodResult:
    """Result from a single recommendation method."""
    method:       str                          # "popularity" | "item_cf" | "user_cf"
    label:        str                          # human-readable display name
    items:        list = field(default_factory=list)  # [(product_id, score ∈ [0,1]), ...]
    explanations: list = field(default_factory=list)  # parallel to items; explanations[i] → items[i]
    available:    bool = True                  # False when method cannot serve this user
    reason:       str  = ""                    # explanation when available=False


class RecommendationEngine:
    """Serving engine backed by R-generated model artifacts."""

    def __init__(self):
        self._load()

    # ── public API ────────────────────────────────────────────────────────────

    def get_all_recommendations(self, user_id: str) -> dict[str, MethodResult]:
        """Return all three recommendation methods side by side for comparison.

        Returns a dict with keys "popularity", "item_cf", "user_cf", each a
        MethodResult with items=[(product_id, score), ...] normalised to [0, 1].
        """
        user_id = str(user_id).strip()
        results = {
            "popularity": self._popularity_recs(user_id),
            "item_cf":    self._item_cf_recs(user_id),
            "user_cf":    self._user_cf_recs(user_id),
        }
        self._attach_explanations(user_id, results)
        return results

    def get_recommendations(self, user_id: str) -> list[str]:
        """Return up to TOPK recommended ProductIds for *user_id*. (legacy)"""
        return [pid for pid, _ in self.get_recommendations_with_scores(user_id)]

    def get_recommendations_with_scores(self, user_id: str) -> list[tuple[str, float]]:
        """Return (product_id, score) tuples with score normalised to [0, 1]. (legacy)

        Preserved for backward compatibility. Now delegates to _item_cf_recs()
        for active users, _popularity_recs() for cold-start users.
        """
        user_id = str(user_id).strip()
        if self.is_cold_start(user_id):
            return self._popularity_recs(user_id).items
        result = self._item_cf_recs(user_id)
        return result.items if result.available else self._popularity_recs(user_id).items

    def is_cold_start(self, user_id: str) -> bool:
        """True when the user has insufficient ratings for CF methods."""
        user_id = str(user_id).strip()
        if user_id not in self.all_user_ids:
            return True
        n = (self._user_ratings["UserId"] == user_id).sum()
        return n < MIN_USER_RATINGS

    def user_exists(self, user_id: str) -> bool:
        return str(user_id).strip() in self.all_user_ids

    def get_product_name(self, product_id: str) -> str:
        return self._product_names.get(str(product_id), "Unknown product")

    def get_stats(self) -> dict:
        n_users    = self._user_ratings["UserId"].nunique()
        n_items    = len(self.item_ids)
        n_interact = len(self._user_ratings)
        sparsity   = 1 - (n_interact / (n_users * n_items)) if (n_users * n_items) > 0 else 1.0
        return {
            "users":        n_users,
            "products":     n_items,
            "interactions": n_interact,
            "sparsity":     sparsity,
            # Pre-filter counts (post-dedup, before activity filtering).
            # n_all_users comes from all_users.csv (engine.R Step 5).
            # n_cf_eligible == users (same set — post-filter active users).
            "n_all_users":   len(self.all_user_ids),
            "n_cf_eligible": n_users,
        }

    # ── private recommendation methods ─────────────────────────────────────────

    def _popularity_recs(self, user_id: str) -> MethodResult:
        """Top-N global popular items, excluding already-rated ones."""
        # Build set of items this user has already rated (may be empty for unknown users)
        seen: set[str] = set()
        if user_id in self.all_user_ids:
            seen = set(self._user_ratings.loc[
                self._user_ratings["UserId"] == user_id, "ProductId"
            ])

        # Walk the top-20 pool in order, skipping seen items
        selected = []
        for pid, score in self._popular_items_scored:
            if pid not in seen:
                selected.append((pid, score))
            if len(selected) == TOPK:
                break

        return MethodResult(
            method="popularity",
            label="Trending",
            items=selected,
            available=True,
            reason="",
        )

    def _item_cf_recs(self, user_id: str) -> MethodResult:
        """Item-based collaborative filtering recommendations."""
        if user_id not in self._user_idx_cf:
            return MethodResult(
                method="item_cf",
                label="Item-Based CF",
                items=[],
                available=False,
                reason=f"Fewer than {MIN_USER_RATINGS} ratings — item-based personalization unavailable",
            )

        user_rows = self._user_ratings[self._user_ratings["UserId"] == user_id]

        # Build user rating vector (1 × n_products)
        user_vec = np.zeros(len(self.item_ids))
        for _, row in user_rows.iterrows():
            if row["ProductId"] in self._item_idx:
                user_vec[self._item_idx[row["ProductId"]]] = float(row["Rating"])

        # Mean-center query vector: item_sim was built on user-mean-centered profiles
        # (engine.R ITEM_CF_MATRIX = R_centered), so the query must match that representation.
        _nonzero_qv = user_vec != 0
        if _nonzero_qv.any():
            user_vec[_nonzero_qv] -= user_vec[_nonzero_qv].mean()

        # Item-CF scoring: scores = user_vec_centered · item_sim_matrix
        scores = user_vec @ self._item_sim   # shape: (n_products,)

        # Mask already-seen items
        for pid in user_rows["ProductId"]:
            if pid in self._item_idx:
                scores[self._item_idx[pid]] = -np.inf

        top_idx    = np.argsort(scores)[::-1][:TOPK]
        top_scores = scores[top_idx]
        max_s      = top_scores[0] if np.isfinite(top_scores[0]) and top_scores[0] > 0 else 1.0
        normalised = [max(0.0, float(s) / max_s) if np.isfinite(s) else 0.0 for s in top_scores]

        return MethodResult(
            method="item_cf",
            label="Item-Based CF",
            items=[(self.item_ids[i], normalised[j]) for j, i in enumerate(top_idx)],
            available=True,
            reason="",
        )

    def _user_cf_recs(self, user_id: str) -> MethodResult:
        """User-based collaborative filtering recommendations."""
        u_idx = self._user_idx_cf.get(user_id)
        if u_idx is None:
            return MethodResult(
                method="user_cf",
                label="User-Based CF",
                items=[],
                available=False,
                reason=f"Fewer than {MIN_USER_RATINGS} ratings — user-based personalization unavailable",
            )

        # Weighted sum of other users' ratings for each item
        sim_row = self._user_sim[u_idx, :]            # (n_active_users,)
        scores  = sim_row @ self._user_item_matrix    # (n_items,)

        # Mask already-seen items
        user_rows = self._user_ratings[self._user_ratings["UserId"] == user_id]
        for pid in user_rows["ProductId"]:
            if pid in self._item_idx:
                scores[self._item_idx[pid]] = -np.inf

        top_idx    = np.argsort(scores)[::-1][:TOPK]
        top_scores = scores[top_idx]
        max_s      = top_scores[0] if np.isfinite(top_scores[0]) and top_scores[0] > 0 else 1.0
        normalised = [max(0.0, float(s) / max_s) if np.isfinite(s) else 0.0 for s in top_scores]

        return MethodResult(
            method="user_cf",
            label="User-Based CF",
            items=[(self.item_ids[i], normalised[j]) for j, i in enumerate(top_idx)],
            available=True,
            reason="",
        )

    # ── explainability ────────────────────────────────────────────────────────
    #
    # Explanation schema (one dict per recommended item):
    #   {
    #     "product_id":   str,
    #     "method":       "popularity" | "item_cf" | "user_cf",
    #     "short_reason": str,                # one-line human-readable reason
    #     "strength":     "high"|"medium"|"low",  # user-facing signal strength label
    #     "evidence":     { ... }             # method-specific evidence fields
    #   }
    #
    # Strength is a simple approximation — not a calibrated probability:
    #   popularity → based on rank in the 20-item pool (rank 1-7=high, 8-14=medium, 15-20=low)
    #   item_cf    → based on normalised score (≥0.7=high, ≥0.4=medium, <0.4=low)
    #   user_cf    → based on similar-neighbour count (≥6=high, ≥2=medium, <2=low)
    #
    # INVARIANT enforced by _attach_explanations:
    #   len(result.explanations) == len(result.items) after attachment.
    #   result.items is never modified.

    @staticmethod
    def _popularity_strength(rank_in_pool: int) -> str:
        if rank_in_pool <= 7:  return "high"
        if rank_in_pool <= 14: return "medium"
        return "low"

    @staticmethod
    def _item_cf_strength(score: float) -> str:
        if score >= 0.7: return "high"
        if score >= 0.4: return "medium"
        return "low"

    @staticmethod
    def _user_cf_strength(similar_user_count: int) -> str:
        if similar_user_count >= 6: return "high"
        if similar_user_count >= 2: return "medium"
        return "low"

    def _expl_popularity(self, user_id: str, result: MethodResult) -> None:
        """Attach popularity explanations to result (mutates result.explanations)."""
        if not result.items:
            result.explanations = []
            return

        # Build pool-rank lookup and interaction-count lookup
        pool_rank: dict[str, int] = {}
        pool_pos = 0
        seen: set[str] = set()
        if user_id in self.all_user_ids:
            seen = set(self._user_ratings.loc[
                self._user_ratings["UserId"] == user_id, "ProductId"
            ])
        for pid, _ in self._popular_items_scored:
            pool_pos += 1
            if pid not in seen:
                pool_rank[pid] = pool_pos

        # pop_reach: recency-weighted reach score (float = sum of time_weights for this product).
        # Not an interaction count — reflects how many recent raters this product attracted.
        pop_reach: dict[str, float] = dict(zip(
            self._popular_df["ProductId"].astype(str),
            self._popular_df["n"].astype(float),
        ))

        explanations = []
        for pid, score in result.items:
            rank  = pool_rank.get(pid, len(self._popular_items_scored))
            reach = pop_reach.get(pid, 0.0)
            explanations.append({
                "product_id":   pid,
                "method":       "popularity",
                "short_reason": "Recommended because this item is among the most popular products in the catalog.",
                "strength":     self._popularity_strength(rank),
                "evidence": {
                    "popularity_rank":   rank,
                    "recency_reach":     round(reach, 2),   # sum(time_weight): recency-weighted rater count
                    "pool_size":         len(self._popular_items_scored),
                },
            })
        result.explanations = explanations

    def _expl_item_cf(self, user_id: str, result: MethodResult) -> None:
        """Attach item-CF explanations to result (mutates result.explanations)."""
        if not result.items:
            result.explanations = []
            return

        # Rebuild user rating vector (same logic as _item_cf_recs)
        user_rows = self._user_ratings[self._user_ratings["UserId"] == user_id]

        explanations = []
        for pid, score in result.items:
            rec_idx = self._item_idx.get(pid)
            if rec_idx is None:
                # Product outside similarity matrix — safe fallback
                explanations.append({
                    "product_id":   pid,
                    "method":       "item_cf",
                    "short_reason": "Recommended because it is similar to products from your history.",
                    "strength":     self._item_cf_strength(score),
                    "evidence":     {"top_contributing_items": [], "n_supporting_items": 0, "score": round(score, 4)},
                })
                continue

            # Contribution of each past rated item i to this recommended item (approximation).
            # Scoring uses centered user_vec; explanation uses raw Rating from user_ratings.csv.
            # This is intentional: raw ratings are more interpretable for display purposes.
            # contrib(i → rec) = raw_rating[i] * item_sim[i, rec_idx]
            contribs = []
            for _, row in user_rows.iterrows():
                past_pid = str(row["ProductId"])
                past_idx = self._item_idx.get(past_pid)
                if past_idx is None:
                    continue
                rating  = float(row["Rating"])
                sim_val = float(self._item_sim[past_idx, rec_idx])
                contrib = rating * sim_val
                if contrib > 0:
                    contribs.append({
                        "product_id":   past_pid,
                        "product_name": self._product_names.get(past_pid, past_pid),
                        "similarity":   round(sim_val, 2),
                        "contribution": round(contrib, 2),
                    })

            contribs.sort(key=lambda x: x["contribution"], reverse=True)
            n_supporting = len(contribs)
            top3 = contribs[:3]

            explanations.append({
                "product_id":   pid,
                "method":       "item_cf",
                "short_reason": "Recommended because it is similar to products from your history.",
                "strength":     self._item_cf_strength(score),
                "evidence": {
                    "top_contributing_items": top3,
                    "n_supporting_items":     n_supporting,
                    "score":                  round(score, 4),
                },
            })
        result.explanations = explanations

    def _expl_user_cf(self, user_id: str, result: MethodResult) -> None:
        """Attach user-CF explanations to result (mutates result.explanations)."""
        if not result.items:
            result.explanations = []
            return

        u_idx = self._user_idx_cf.get(user_id)
        if u_idx is None:
            result.explanations = [
                {
                    "product_id":   pid,
                    "method":       "user_cf",
                    "short_reason": "Recommended because users similar to you also liked this item.",
                    "strength":     "low",
                    "evidence":     {"similar_user_count": 0, "avg_neighbor_score": 0.0, "score": round(score, 4)},
                }
                for pid, score in result.items
            ]
            return

        sim_row = self._user_sim[u_idx, :]  # (n_active_users,)

        explanations = []
        for pid, score in result.items:
            item_col = self._item_idx.get(pid)
            if item_col is None:
                explanations.append({
                    "product_id":   pid,
                    "method":       "user_cf",
                    "short_reason": "Recommended because users similar to you also liked this item.",
                    "strength":     self._user_cf_strength(0),
                    "evidence":     {"similar_user_count": 0, "avg_neighbor_score": 0.0, "score": round(score, 4)},
                })
                continue

            item_ratings = self._user_item_matrix[:, item_col]  # (n_active_users,) — centered
            # Post-centering semantics: item_ratings > 0 means "rated above their own average".
            # mask counts similar users with positive preference signal for this item.
            # avg_neighbor_score is a centered residual (not an absolute star rating).
            mask               = (sim_row > 0) & (item_ratings > 0)
            similar_user_count = int(mask.sum())
            avg_neighbor_score = round(float(item_ratings[mask].mean()), 2) if similar_user_count > 0 else 0.0

            explanations.append({
                "product_id":   pid,
                "method":       "user_cf",
                "short_reason": "Recommended because users similar to you also liked this item.",
                "strength":     self._user_cf_strength(similar_user_count),
                "evidence": {
                    "similar_user_count": similar_user_count,
                    "avg_neighbor_score": avg_neighbor_score,
                    "score":              round(score, 4),
                },
            })
        result.explanations = explanations

    def _attach_explanations(self, user_id: str, results: dict) -> None:
        """Attach method-specific explanations to every MethodResult in results.

        INVARIANT: result.items is never modified.  After this call,
        len(result.explanations) == len(result.items) for every result.
        """
        self._expl_popularity(user_id, results["popularity"])
        self._expl_item_cf(user_id, results["item_cf"])
        self._expl_user_cf(user_id, results["user_cf"])

    # ── internals ─────────────────────────────────────────────────────────────

    def _load(self):
        """Load all R-generated CSV artifacts from MODEL_DIR."""
        # ── item-item similarity matrix (products × products) ─────────────────
        sim_df         = pd.read_csv(os.path.join(MODEL_DIR, "item_sim.csv"), index_col=0)
        self.item_ids  = list(sim_df.columns)
        self._item_idx = {pid: i for i, pid in enumerate(self.item_ids)}
        self._item_sim = sim_df.values.astype(np.float64)

        # ── long-format user ratings (UserId, ProductId, Rating) ──────────────
        self._user_ratings = pd.read_csv(
            os.path.join(MODEL_DIR, "user_ratings.csv"),
            dtype={"UserId": str, "ProductId": str},
        )

        # ── user-user similarity matrix (active users × active users) ──────────
        user_sim_df        = pd.read_csv(os.path.join(MODEL_DIR, "user_sim.csv"), index_col=0)
        self._user_ids_cf  = list(user_sim_df.columns)
        self._user_idx_cf  = {uid: i for i, uid in enumerate(self._user_ids_cf)}
        self._user_sim     = user_sim_df.values.astype(np.float64)

        # ── user-item matrix (active users × items) for user-CF scoring ───────
        # Pivot from long format; reindex columns to match item_ids order exactly
        pivot = self._user_ratings.pivot_table(
            index="UserId", columns="ProductId", values="Rating", fill_value=0.0
        )
        # Reindex to match item_ids order, fill missing products with 0
        pivot = pivot.reindex(columns=self.item_ids, fill_value=0.0)
        # Reindex rows to match user_sim row order
        pivot = pivot.reindex(self._user_ids_cf, fill_value=0.0)
        user_item_raw = pivot.values.astype(np.float64)  # (n_users, n_items)

        # Mean-center for user-CF scoring (mirrors engine.R USER_CF_MATRIX = R_centered).
        # user_sim was built on centered data; scoring must use the same representation.
        # Scores are CENTERED RESIDUAL RANKING SCORES only:
        #   positive → item expected above this user's average preference
        #   zero / negative → no positive CF signal (excluded from recommendations)
        # User means are NOT reintroduced before ranking — reintroduction would restore
        # the rating-scale bias that centering is designed to remove.
        _nonzero = user_item_raw != 0
        _counts  = _nonzero.sum(axis=1)
        _counts  = np.where(_counts == 0, 1, _counts)   # guard: all-zero user row
        _means   = user_item_raw.sum(axis=1) / _counts
        self._user_item_matrix = user_item_raw - np.outer(_means, np.ones(user_item_raw.shape[1])) * _nonzero

        # ── popular items fallback — top-20 pool, data-derived scores ─────────
        popular_df  = pd.read_csv(os.path.join(MODEL_DIR, "popular_items.csv"),
                                  dtype={"ProductId": str})
        max_n       = float(popular_df["n"].iloc[0]) if len(popular_df) > 0 else 1.0
        self._popular_items_scored = [
            (row["ProductId"], float(row["n"]) / max_n)
            for _, row in popular_df.iterrows()
        ]
        # Backward-compat attribute (first TOPK product IDs)
        self.popular_items = [pid for pid, _ in self._popular_items_scored[:TOPK]]
        self._popular_df   = popular_df  # kept for explanation lookup (columns: ProductId, n)

        # ── product names lookup ───────────────────────────────────────────────
        names_df = pd.read_csv(os.path.join(MODEL_DIR, "product_names.csv"),
                               dtype={"ProductId": str})
        # popular_items.csv (loaded above) covers pre-filter products that may not survive
        # k-core filtering and therefore won't appear in product_names.csv (post-filter).
        # Merge popular names first so product_names.csv wins on any overlap.
        pop_names = {str(row["ProductId"]): row["product_name"]
                     for _, row in popular_df.iterrows()
                     if pd.notna(row.get("product_name", ""))}
        self._product_names = {**pop_names, **dict(zip(names_df["ProductId"], names_df["product_name"]))}

        # ── all known user IDs (full dataset, pre-filter — for user_exists) ────
        users_df          = pd.read_csv(os.path.join(MODEL_DIR, "all_users.csv"),
                                        dtype={"UserId": str})
        self.all_user_ids = set(users_df["UserId"].str.strip())


def load_engine() -> RecommendationEngine:
    """Build model via engine.R if needed, then return a ready engine."""
    required = ["item_sim.csv", "user_sim.csv"]
    missing  = [f for f in required if not os.path.exists(os.path.join(MODEL_DIR, f))]
    if missing:
        print(f"Model artifacts missing ({', '.join(missing)}) — running engine.R …")
        result = subprocess.run(
            ["Rscript", ENGINE_R],
            capture_output=False,
            text=True,
        )
        if result.returncode != 0:
            raise RuntimeError("engine.R failed. Check Rscript output above.")
    return RecommendationEngine()
