"""
api.py — Flask REST API for the hybrid recommendation engine.

Routes:
  GET  /api/stats
  GET  /api/users
  GET  /api/recommend?user_id=X
  GET  /api/evaluation/results
  GET  /api/evaluation/comparison
  GET  /api/dataset-stats
  POST /api/evaluation/run          (blocking ~60s)
  GET  /api/rating-distribution

Development: Vite dev server (port 5173) proxies /api/* to this server (port 5001).
"""

import json
import os

import pandas as pd
from flask import Flask, jsonify, request
from flask_cors import CORS

from recommender import load_engine, MIN_USER_RATINGS, MIN_PRODUCT_RATINGS

# ── Paths ─────────────────────────────────────────────────────────────────────
BASE_DIR             = os.path.dirname(os.path.abspath(__file__))
MODEL_DIR            = os.path.join(BASE_DIR, "model")
EVAL_PATH            = os.path.join(MODEL_DIR, "eval_results.json")
DATASET_STATS_PATH   = os.path.join(MODEL_DIR, "dataset_stats.json")
EVAL_COMPARISON_PATH = os.path.join(MODEL_DIR, "evaluation_comparison.json")

# ── App ───────────────────────────────────────────────────────────────────────
app = Flask(__name__, static_folder=None)
CORS(app, resources={r"/api/*": {"origins": "*"}})  # needed for Vite dev proxy

# ── Engine singleton ──────────────────────────────────────────────────────────
_engine = None


def get_engine():
    global _engine
    if _engine is None:
        _engine = load_engine()
    return _engine


# Load at startup so the first request is not slow.
with app.app_context():
    get_engine()


# ── Helpers ───────────────────────────────────────────────────────────────────

def _method_result_to_dict(result, engine) -> dict:
    """Convert MethodResult dataclass to JSON-safe dict.

    MethodResult.items is a list of (str, float) tuples — JSON has no tuple type,
    so we convert to [[pid, score], ...]. Product names are resolved here to avoid
    a second round-trip from the frontend.
    """
    items = [[pid, float(score)] for pid, score in result.items]
    names = [engine.get_product_name(pid) for pid, _ in result.items]
    return {
        "method":       result.method,
        "label":        result.label,
        "available":    result.available,
        "reason":       result.reason,
        "items":        items,
        "names":        names,
        "explanations": result.explanations,
    }


def _api_error(message: str, status: int = 400):
    return jsonify({"error": message}), status


# ── API Routes ────────────────────────────────────────────────────────────────

@app.route("/api/stats")
def api_stats():
    """GET /api/stats → {users, products, interactions, sparsity, n_all_users,
    n_cf_eligible, and optionally prefilter_* fields if engine.R has been re-run}"""
    stats = get_engine().get_stats()
    stats["min_user_ratings"]    = MIN_USER_RATINGS
    stats["min_product_ratings"] = MIN_PRODUCT_RATINGS
    prefilter_path = os.path.join(MODEL_DIR, "prefilter_stats.json")
    if os.path.exists(prefilter_path):
        with open(prefilter_path) as f:
            pf = json.load(f)
        stats["prefilter_users"]        = pf["n_users"]
        stats["prefilter_products"]     = pf["n_products"]
        stats["prefilter_interactions"] = pf["n_ratings"]
        stats["prefilter_sparsity"]     = pf["sparsity"]
    return jsonify(stats)


@app.route("/api/users")
def api_users():
    """GET /api/users → {users: [sorted list of all user IDs]}"""
    engine = get_engine()
    return jsonify({"users": sorted(engine.all_user_ids)})


@app.route("/api/recommend")
def api_recommend():
    """GET /api/recommend?user_id=X

    Response:
      {
        "user_id": str,
        "exists":  bool,
        "results": {
          "popularity": MethodResultDict | null,
          "item_cf":    MethodResultDict | null,
          "user_cf":    MethodResultDict | null
        }
      }
    """
    user_id = request.args.get("user_id", "").strip()
    if not user_id:
        return _api_error("user_id query parameter is required")

    engine = get_engine()
    if not engine.user_exists(user_id):
        return jsonify({"user_id": user_id, "exists": False, "results": None})

    all_recs = engine.get_all_recommendations(user_id)
    return jsonify({
        "user_id": user_id,
        "exists":  True,
        "results": {k: _method_result_to_dict(v, engine) for k, v in all_recs.items()},
    })


@app.route("/api/evaluation/results")
def api_eval_results():
    """GET /api/evaluation/results → cached eval_results.json, or {available: false}"""
    if not os.path.exists(EVAL_PATH):
        return jsonify({"available": False})
    with open(EVAL_PATH) as f:
        data = json.load(f)
    data["available"] = True
    return jsonify(data)


@app.route("/api/dataset-stats")
def api_dataset_stats():
    """GET /api/dataset-stats → contents of model/dataset_stats.json, or {available: false}"""
    if not os.path.exists(DATASET_STATS_PATH):
        return jsonify({"available": False})
    with open(DATASET_STATS_PATH) as f:
        data = json.load(f)
    data["available"] = True
    return jsonify(data)


@app.route("/api/evaluation/comparison")
def api_eval_comparison():
    """GET /api/evaluation/comparison → contents of model/evaluation_comparison.json, or {available: false}"""
    if not os.path.exists(EVAL_COMPARISON_PATH):
        return jsonify({"available": False})
    with open(EVAL_COMPARISON_PATH) as f:
        data = json.load(f)
    data["available"] = True
    return jsonify(data)


@app.route("/api/evaluation/run", methods=["POST"])
def api_eval_run():
    """POST /api/evaluation/run

    Blocks for ~60 s while running Leave-One-Out evaluation, then saves and returns results.
    Optional JSON body: { k, seeds, n_neighbors, skip_impossible }
    """
    body            = request.get_json(silent=True) or {}
    k               = int(body.get("k", 5))
    seeds           = body.get("seeds", [42, 123, 456])
    n_neighbors     = int(body.get("n_neighbors", 50))
    skip_impossible = bool(body.get("skip_impossible", False))

    from evaluation import run_evaluation, save_results  # lazy import (slow module)
    results = run_evaluation(k=k, seeds=seeds, n_neighbors=n_neighbors,
                             skip_impossible=skip_impossible)
    save_results(results, EVAL_PATH)
    results["available"] = True
    return jsonify(results)


@app.route("/api/rating-distribution")
def api_rating_distribution():
    """GET /api/rating-distribution → {bins: [{rating, count}], n_total, mean, median}

    Bins EffectiveRating into 0.5-star buckets, mirroring the Altair histogram logic.
    """
    path = os.path.join(MODEL_DIR, "user_ratings.csv")
    df   = pd.read_csv(path)
    df["_bin"] = df["EffectiveRating"].round().clip(1, 5).astype(int)
    hist = (
        df["_bin"]
        .value_counts()
        .reset_index()
        .rename(columns={"_bin": "rating", "count": "count"})
        .sort_values("rating")
    )
    return jsonify({
        "bins":    hist.to_dict("records"),
        "n_total": int(len(df)),
        "mean":    round(float(df["EffectiveRating"].mean()), 4),
        "median":  round(float(df["EffectiveRating"].median()), 4),
    })


# ── Entry point ───────────────────────────────────────────────────────────────

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", 5001)), debug=True)
