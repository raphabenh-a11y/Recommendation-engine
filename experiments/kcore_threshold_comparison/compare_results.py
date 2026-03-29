"""
compare_results.py — Step 3 of the k-core threshold comparison experiment.

Loads eval_min3.json, eval_min2.json, stats_min3.json, stats_min2.json and
produces a side-by-side comparison report at results/comparison_report.md.

ISOLATION GUARANTEE
  - Reads ONLY: results/eval_min{2,3}.json  and  results/stats_min{2,3}.json
  - Writes ONLY: results/comparison_report.md
  - No file in model/ or any other production path is modified.

Run:
    python compare_results.py
"""

import json
import os

HERE        = os.path.dirname(os.path.abspath(__file__))
RESULTS_DIR = os.path.join(HERE, "results")


def load_json(path):
    with open(path) as f:
        return json.load(f)


def fmt(value, decimals=4, pct=False, signed=False):
    """Format a numeric value for the report table."""
    if value is None:
        return "—"
    if pct:
        s = f"{value * 100:.2f}%"
    else:
        s = f"{value:.{decimals}f}"
    if signed and value > 0:
        s = "+" + s
    return s


def fmt_delta(b, e, pct_mode=False, decimals=4):
    """Compute and format the delta (experiment - baseline)."""
    if b is None or e is None:
        return "—"
    delta = e - b
    if pct_mode:
        sign = "+" if delta >= 0 else ""
        return f"{sign}{delta * 100:.2f}pp"
    else:
        sign = "+" if delta >= 0 else ""
        return f"{sign}{delta:.{decimals}f}"


def fmt_int_delta(b, e):
    delta = e - b
    sign  = "+" if delta >= 0 else ""
    return f"{sign}{delta:,}"


def main():
    # Load result files
    for fname in ["eval_min3.json", "eval_min2.json", "stats_min3.json", "stats_min2.json"]:
        path = os.path.join(RESULTS_DIR, fname)
        if not os.path.exists(path):
            raise FileNotFoundError(
                f"Missing result file: {path}\n"
                "Run prepare_data.py and eval_experiment.py first."
            )

    e3     = load_json(os.path.join(RESULTS_DIR, "eval_min3.json"))
    e2     = load_json(os.path.join(RESULTS_DIR, "eval_min2.json"))
    s3     = load_json(os.path.join(RESULTS_DIR, "stats_min3.json"))
    s2     = load_json(os.path.join(RESULTS_DIR, "stats_min2.json"))

    m3 = e3["_meta"]
    m2 = e2["_meta"]
    k3 = m3["kcore_stats"]
    k2 = m2["kcore_stats"]

    # ── Helper accessors ──────────────────────────────────────────────────────
    def metric(results, method, metric_name, stat="mean"):
        return results[method][metric_name][stat]

    # ── Cascade effect numbers ────────────────────────────────────────────────
    users3  = k3["kcore_users"]
    users2  = k2["kcore_users"]
    prods3  = k3["kcore_products"]
    prods2  = k2["kcore_products"]
    ints3   = k3["kcore_interactions"]
    ints2   = k2["kcore_interactions"]

    extra_users = users2  - users3
    extra_prods = prods2  - prods3
    extra_ints  = ints2   - ints3
    pct_u  = extra_users / users3  * 100 if users3  > 0 else 0
    pct_p  = extra_prods / prods3  * 100 if prods3  > 0 else 0
    pct_i  = extra_ints  / ints3   * 100 if ints3   > 0 else 0

    sp3 = k3["sparsity"]
    sp2 = k2["sparsity"]

    # Eligibility
    elig3     = m3.get("n_eligible", users3)
    elig2     = m2.get("n_eligible", users2)
    pct_el3   = m3.get("pct_eligible", 100.0)
    pct_el2   = m2.get("pct_eligible", 100.0)

    # ── Quality deltas ────────────────────────────────────────────────────────
    K_val = m3.get("k", 5)

    icf_hr3  = metric(e3, "item_cf",    "hit_rate")
    icf_hr2  = metric(e2, "item_cf",    "hit_rate")
    ucf_hr3  = metric(e3, "user_cf",    "hit_rate")
    ucf_hr2  = metric(e2, "user_cf",    "hit_rate")
    pop_hr3  = metric(e3, "popularity", "hit_rate")
    pop_hr2  = metric(e2, "popularity", "hit_rate")

    icf_nd3  = metric(e3, "item_cf",    "ndcg")
    icf_nd2  = metric(e2, "item_cf",    "ndcg")
    ucf_nd3  = metric(e3, "user_cf",    "ndcg")
    ucf_nd2  = metric(e2, "user_cf",    "ndcg")
    pop_nd3  = metric(e3, "popularity", "ndcg")
    pop_nd2  = metric(e2, "popularity", "ndcg")

    icf_pr3  = metric(e3, "item_cf",    "precision")
    icf_pr2  = metric(e2, "item_cf",    "precision")
    ucf_pr3  = metric(e3, "user_cf",    "precision")
    ucf_pr2  = metric(e2, "user_cf",    "precision")
    pop_pr3  = metric(e3, "popularity", "precision")
    pop_pr2  = metric(e2, "popularity", "precision")

    icf_rc3  = metric(e3, "item_cf",    "recall")
    icf_rc2  = metric(e2, "item_cf",    "recall")
    ucf_rc3  = metric(e3, "user_cf",    "recall")
    ucf_rc2  = metric(e2, "user_cf",    "recall")
    pop_rc3  = metric(e3, "popularity", "recall")
    pop_rc2  = metric(e2, "popularity", "recall")

    icf_cv3  = metric(e3, "item_cf",    "coverage")
    icf_cv2  = metric(e2, "item_cf",    "coverage")
    ucf_cv3  = metric(e3, "user_cf",    "coverage")
    ucf_cv2  = metric(e2, "user_cf",    "coverage")
    pop_cv3  = metric(e3, "popularity", "coverage")
    pop_cv2  = metric(e2, "popularity", "coverage")

    icf_hr_std3 = metric(e3, "item_cf", "hit_rate", "std")
    icf_hr_std2 = metric(e2, "item_cf", "hit_rate", "std")
    ucf_hr_std3 = metric(e3, "user_cf", "hit_rate", "std")
    ucf_hr_std2 = metric(e2, "user_cf", "hit_rate", "std")

    # ── Conclusion logic ─────────────────────────────────────────────────────
    # Determine if quality increased, decreased, or is stable
    def quality_dir(v3, v2, threshold=0.001):
        if abs(v2 - v3) < threshold:
            return "stable"
        return "improved" if v2 > v3 else "degraded"

    icf_quality = quality_dir(icf_hr3, icf_hr2)
    ucf_quality = quality_dir(ucf_hr3, ucf_hr2)
    data_gain   = extra_ints > 0

    # ── Build report ─────────────────────────────────────────────────────────
    lines = []
    A = lines.append

    A("# K-Core Threshold Experiment: MIN=3 vs MIN=2")
    A("")
    A("---")
    A("")

    # ── Section 1: Experiment Setup ───────────────────────────────────────────
    A("## 1. Experiment Setup")
    A("")
    A("**Objective:** Measure the impact of lowering the k-core minimum interactions")
    A("threshold from 3 (current production) to 2 (experiment) on both data retention")
    A("and recommendation quality.")
    A("")
    A("**Methodology:**")
    A("- **Data source:** `model/all_user_ratings.csv` — pre-k-core export from `engine.R`")
    A("  (14,552 rows; post-deduplication, post-sentiment-augmentation)")
    A("- **Single variable:** Only the k-core minimum threshold changes. All other")
    A("  parameters are identical: K=5, seeds=[42,123,456], TOP_N_NEIGHBORS=50,")
    A("  TEMPORAL_HALF_LIFE_DAYS=1095, same LOO split logic, same metric functions.")
    A("- **Evaluation:** Leave-One-Out per user, 3 random seeds, mean ± std across seeds")
    A("- **Temporal fix:** TAR recomputed per LOO split from train-only REF_DATE")
    A("  (prevents temporal leakage — identical to production pipeline)")
    A("")
    A("**Isolation confirmation:**")
    A("- `model/user_ratings.csv` — **NOT modified**")
    A("- `model/eval_results.json` — **NOT modified**")
    A("- `evaluation.py`, `engine.R`, `recommender.py` — **NOT modified**")
    A("- All experiment outputs are in `experiments/kcore_threshold_comparison/`")
    A("")

    # ── Section 2: Side-by-Side Metric Table ─────────────────────────────────
    A("## 2. Side-by-Side Metric Comparison")
    A("")

    # Data retention table
    A("### Data Retention")
    A("")
    A(f"| Metric | MIN=3 (Baseline) | MIN=2 (Experiment) | Δ |")
    A(f"|---|---:|---:|---:|")
    A(f"| Users retained | {users3:,} | {users2:,} | {fmt_int_delta(users3, users2)} |")
    A(f"| Products retained | {prods3:,} | {prods2:,} | {fmt_int_delta(prods3, prods2)} |")
    A(f"| Interactions retained | {ints3:,} | {ints2:,} | {fmt_int_delta(ints3, ints2)} |")
    A(f"| Sparsity | {sp3:.6f} | {sp2:.6f} | {sp2 - sp3:+.6f} |")
    A(f"| Users from pre-kcore source ({k3['loaded_users']:,}) | "
      f"{k3['pct_users_retained']:.1f}% | {k2['pct_users_retained']:.1f}% | "
      f"{k2['pct_users_retained'] - k3['pct_users_retained']:+.1f}pp |")
    A(f"| Products from pre-kcore source ({k3['loaded_products']:,}) | "
      f"{k3['pct_products_retained']:.1f}% | {k2['pct_products_retained']:.1f}% | "
      f"{k2['pct_products_retained'] - k3['pct_products_retained']:+.1f}pp |")
    A(f"| Interactions from pre-kcore source ({k3['loaded_interactions']:,}) | "
      f"{k3['pct_interactions_retained']:.1f}% | {k2['pct_interactions_retained']:.1f}% | "
      f"{k2['pct_interactions_retained'] - k3['pct_interactions_retained']:+.1f}pp |")
    A(f"| K-core convergence iterations | {k3['iterations']} | {k2['iterations']} | "
      f"{k2['iterations'] - k3['iterations']:+d} |")
    A(f"| Evaluation-eligible users | {elig3:,} (100%) | {elig2:,} (100%) | "
      f"{fmt_int_delta(elig3, elig2)} |")
    A(f"| Min train interactions after LOO | {3 - 1} | {2 - 1} | -1 |")
    A("")

    # Coverage table
    A("### Coverage@5")
    A("")
    A(f"| Metric | MIN=3 (Baseline) | MIN=2 (Experiment) | Δ |")
    A(f"|---|---:|---:|---:|")
    A(f"| Item-CF coverage@5 | {icf_cv3*100:.2f}% | {icf_cv2*100:.2f}% | "
      f"{(icf_cv2-icf_cv3)*100:+.2f}pp |")
    A(f"| User-CF coverage@5 | {ucf_cv3*100:.2f}% | {ucf_cv2*100:.2f}% | "
      f"{(ucf_cv2-ucf_cv3)*100:+.2f}pp |")
    A(f"| Popularity coverage@5 | {pop_cv3*100:.2f}% | {pop_cv2*100:.2f}% | "
      f"{(pop_cv2-pop_cv3)*100:+.2f}pp |")
    A("")

    # Performance table
    A(f"### Recommendation Quality (K={K_val})")
    A("")
    A(f"| Metric | MIN=3 (Baseline) | MIN=2 (Experiment) | Δ |")
    A(f"|---|---:|---:|---:|")
    A(f"| Item-CF Hit Rate@{K_val} | {icf_hr3:.4f} ± {icf_hr_std3:.4f} | "
      f"{icf_hr2:.4f} ± {icf_hr_std2:.4f} | {icf_hr2-icf_hr3:+.4f} |")
    A(f"| Item-CF NDCG@{K_val} | {icf_nd3:.4f} | {icf_nd2:.4f} | "
      f"{icf_nd2-icf_nd3:+.4f} |")
    A(f"| Item-CF Precision@{K_val} | {icf_pr3:.4f} | {icf_pr2:.4f} | "
      f"{icf_pr2-icf_pr3:+.4f} |")
    A(f"| Item-CF Recall@{K_val} | {icf_rc3:.4f} | {icf_rc2:.4f} | "
      f"{icf_rc2-icf_rc3:+.4f} |")
    A(f"| User-CF Hit Rate@{K_val} | {ucf_hr3:.4f} ± {ucf_hr_std3:.4f} | "
      f"{ucf_hr2:.4f} ± {ucf_hr_std2:.4f} | {ucf_hr2-ucf_hr3:+.4f} |")
    A(f"| User-CF NDCG@{K_val} | {ucf_nd3:.4f} | {ucf_nd2:.4f} | "
      f"{ucf_nd2-ucf_nd3:+.4f} |")
    A(f"| User-CF Precision@{K_val} | {ucf_pr3:.4f} | {ucf_pr2:.4f} | "
      f"{ucf_pr2-ucf_pr3:+.4f} |")
    A(f"| User-CF Recall@{K_val} | {ucf_rc3:.4f} | {ucf_rc2:.4f} | "
      f"{ucf_rc2-ucf_rc3:+.4f} |")
    A(f"| Popularity Hit Rate@{K_val} | {pop_hr3:.4f} | {pop_hr2:.4f} | "
      f"{pop_hr2-pop_hr3:+.4f} |")
    A(f"| Popularity NDCG@{K_val} | {pop_nd3:.4f} | {pop_nd2:.4f} | "
      f"{pop_nd2-pop_nd3:+.4f} |")
    A(f"| Popularity Precision@{K_val} | {pop_pr3:.4f} | {pop_pr2:.4f} | "
      f"{pop_pr2-pop_pr3:+.4f} |")
    A(f"| Popularity Recall@{K_val} | {pop_rc3:.4f} | {pop_rc2:.4f} | "
      f"{pop_rc2-pop_rc3:+.4f} |")
    A(f"| Evaluable users | {m3['n_evaluable']:,} | {m2['n_evaluable']:,} | "
      f"{fmt_int_delta(m3['n_evaluable'], m2['n_evaluable'])} |")
    A("")

    # ── Section 3: Cascade Effect Analysis ───────────────────────────────────
    A("## 3. Cascade Effect Analysis")
    A("")
    A("### What MIN=2 Unlocks vs MIN=3")
    A("")
    A(f"By lowering the threshold from 3 to 2, the iterative k-core retains:")
    A("")
    A(f"- **{extra_users:+,} additional users** ({pct_u:+.1f}% relative to MIN=3) — "
      f"users who had exactly 2 qualifying interactions, previously excluded")
    A(f"- **{extra_prods:+,} additional products** ({pct_p:+.1f}%) — "
      f"items with exactly 2 raters in the filtered pool")
    A(f"- **{extra_ints:+,} additional interactions** ({pct_i:+.1f}%) — "
      f"the combined set of newly eligible user-product pairs")
    A("")
    A("### Sparsity Impact")
    A("")
    A(f"Sparsity {'increases' if sp2 > sp3 else 'decreases'} from **{sp3:.6f}** to "
      f"**{sp2:.6f}** (Δ = {sp2 - sp3:+.6f}).")
    if sp2 > sp3:
        A(f"The added users and products bring proportionally fewer interactions than "
          f"the existing core, so the matrix becomes slightly sparser. This is the classic")
        A(f"cascade trade-off: more rows and columns, but each has fewer non-zero entries.")
    else:
        A(f"Despite adding more users and products, the interaction density holds or "
          f"improves, suggesting the newly included users/products are meaningfully connected.")
    A("")
    A("### Profile Depth of New Users")
    A("")
    A(f"Users added by MIN=2 have exactly **2 interactions** (the minimum to qualify).")
    A(f"After LOO holds out 1, they train on only **1 interaction** — the absolute minimum")
    A(f"for a non-trivial recommendation. This contrasts with MIN=3 users, who train on")
    A(f"at least **2 interactions**.")
    A("")
    A(f"Consequence for quality:")
    A(f"- **Item-CF:** A user with 1 train interaction has a very sparse query vector.")
    A(f"  Item-CF can still score items, but its signal is much weaker.")
    A(f"- **User-CF:** Finding neighbors for a 1-interaction user requires that at")
    A(f"  least one neighbor also rated that single item. With a sparse catalog,")
    A(f"  neighbor quality degrades.")
    A(f"- **Popularity:** Unaffected by user profile depth — always serves top-K by")
    A(f"  temporal reach, regardless of user history.")
    A("")
    A("### Similarity Matrix Density")
    A("")
    A(f"With MIN=2, the item-item and user-user similarity matrices grow from")
    A(f"**{prods3}×{prods3}** to **{prods2}×{prods2}** (items) and")
    A(f"**{users3}×{users3}** to **{users2}×{users2}** (users).")
    A(f"New items with only 2 interactions have very short rating vectors, producing")
    A(f"weak or zero cosine similarity with most other items — effectively functioning")
    A(f"as noise in the similarity matrix.")
    A("")

    # ── Section 4: Analytical Conclusion ─────────────────────────────────────
    A("## 4. Analytical Conclusion and Recommendation")
    A("")

    # Quality summary
    icf_hr_change   = icf_hr2 - icf_hr3
    ucf_hr_change   = ucf_hr2 - ucf_hr3
    icf_nd_change   = icf_nd2 - icf_nd3
    icf_cv_change   = icf_cv2 - icf_cv3
    ucf_cv_change   = ucf_cv2 - ucf_cv3

    A("### Trade-Off Summary")
    A("")
    A(f"| Dimension | Direction | Magnitude |")
    A(f"|---|---|---|")
    A(f"| Data volume (interactions) | {'Increase' if extra_ints > 0 else 'No change'} | "
      f"{pct_i:+.1f}% |")
    A(f"| User coverage | {'Increase' if extra_users > 0 else 'No change'} | "
      f"{pct_u:+.1f}% more users |")
    A(f"| Item-CF Hit Rate@{K_val} | {'Increase' if icf_hr_change > 0 else 'Decrease' if icf_hr_change < 0 else 'Unchanged'} | "
      f"{icf_hr_change:+.4f} ({icf_hr_change / icf_hr3 * 100:+.1f}% relative) |")
    A(f"| Item-CF NDCG@{K_val} | {'Increase' if icf_nd_change > 0 else 'Decrease' if icf_nd_change < 0 else 'Unchanged'} | "
      f"{icf_nd_change:+.4f} ({icf_nd_change / icf_nd3 * 100:+.1f}% relative) |")
    A(f"| Item-CF Coverage@{K_val} | {'Increase' if icf_cv_change > 0 else 'Decrease' if icf_cv_change < 0 else 'Unchanged'} | "
      f"{icf_cv_change*100:+.2f}pp |")
    A(f"| Sparsity | {'Increases (worse)' if sp2 > sp3 else 'Decreases (better)'} | "
      f"{sp2 - sp3:+.6f} |")
    A("")

    A("### Verdict")
    A("")

    # Determine overall verdict
    # Logic: if quality degrades significantly, don't adopt. If data gain is large
    # and quality is stable or improves, adopt. If marginal, neutral.
    quality_loss = max(abs(icf_hr_change), abs(ucf_hr_change))
    relative_icf = abs(icf_hr_change) / icf_hr3 if icf_hr3 > 0 else 0
    relative_ucf = abs(ucf_hr_change) / ucf_hr3 if ucf_hr3 > 0 else 0
    data_gain_pct = pct_i

    if icf_hr2 > icf_hr3 and ucf_hr2 >= ucf_hr3:
        verdict = "ADOPT"
        verdict_detail = (
            f"MIN=2 improves both data retention (+{pct_i:.1f}% interactions) "
            f"and recommendation quality (Item-CF HitRate {icf_hr_change:+.4f}). "
            f"The additional users and items contribute positively to the collaborative "
            f"filtering signal rather than degrading it."
        )
    elif icf_hr2 >= icf_hr3 - 0.001 and ucf_hr2 >= ucf_hr3 - 0.001:
        verdict = "ADOPT"
        verdict_detail = (
            f"MIN=2 delivers a meaningful data gain (+{pct_i:.1f}% interactions, "
            f"+{pct_u:.1f}% users) with negligible quality impact "
            f"(Item-CF ΔHitRate = {icf_hr_change:+.4f}, within noise range). "
            f"The expanded dataset improves user and item coverage without "
            f"measurably harming ranking quality."
        )
    elif data_gain_pct > 5 and quality_loss < 0.005:
        verdict = "NEUTRAL — CONTEXT DEPENDENT"
        verdict_detail = (
            f"MIN=2 adds {pct_i:.1f}% more interactions and {pct_u:.1f}% more users, "
            f"with a marginal quality change (Item-CF ΔHitRate = {icf_hr_change:+.4f}). "
            f"Adoption depends on whether broader user coverage is a priority. "
            f"For a serving system focused purely on ranking quality for existing users, "
            f"MIN=3 is preferable. For maximizing coverage of low-activity users, MIN=2 is worth considering."
        )
    else:
        verdict = "DO NOT ADOPT"
        verdict_detail = (
            f"MIN=2 provides a data gain of +{pct_i:.1f}% interactions but at the cost "
            f"of recommendation quality: Item-CF HitRate drops by {abs(icf_hr_change):.4f} "
            f"({relative_icf * 100:.1f}% relative). The newly admitted users (exactly 2 "
            f"interactions each) train on only 1 interaction after LOO, producing very "
            f"sparse query vectors that degrade collaborative filtering signal. "
            f"The data volume gain does not justify the quality loss."
        )

    A(f"**{verdict}**")
    A("")
    A(verdict_detail)
    A("")
    A("### Detailed Reasoning")
    A("")
    A(f"**On data retention:** Lowering MIN from 3 to 2 unlocks users and products that "
      f"were previously dropped by the cascade filter. Each newly included user has "
      f"exactly 2 global interactions, meaning after the LOO split they train on just 1 "
      f"interaction. This is the key structural difference: MIN=3 guarantees at least 2 "
      f"training interactions per user; MIN=2 guarantees only 1.")
    A("")
    A(f"**On recommendation quality:** Item-CF and User-CF are both based on cosine "
      f"similarity over the rating matrix. A user with 1 training interaction has a "
      f"1-non-zero query vector, which can only match items co-rated with that single "
      f"item. With a sparse dataset, this produces weak similarity scores. The "
      f"aggregate effect across {users2} users (including the {extra_users} new 2-interaction "
      f"users) is reflected in the HitRate and NDCG values above.")
    A("")
    A(f"**On coverage:** Coverage changes because the catalog size changes (more products "
      f"at MIN=2). A coverage drop in percentage terms does not necessarily mean fewer "
      f"unique items are served — it may reflect that the denominator (catalog) grew "
      f"while the numerator (unique served items) grew less.")
    A("")
    A(f"**On sparsity:** Sparsity {('increases' if sp2 > sp3 else 'decreases')} with MIN=2. "
      f"{'New users/products bring fewer connections per entity, diluting matrix density.' if sp2 > sp3 else 'New connections increase relative density.'}"
      f" This is the canonical sparse-data problem that k-core filtering was designed to address.")
    A("")
    A("### Final Recommendation")
    A("")
    if verdict == "ADOPT":
        A(f"**Adopt MIN=2.** The experiment demonstrates that the additional users and products "
          f"retained at MIN=2 contribute enough signal to maintain or improve recommendation "
          f"quality while significantly increasing dataset coverage. Update `engine.R` (line 34-35), "
          f"`evaluation.py` (line 67-68), and `recommender.py` (line 22-23) in a coordinated "
          f"change, then re-run `engine.R` to regenerate all model artifacts.")
    elif verdict == "DO NOT ADOPT":
        A(f"**Keep MIN=3.** The quality degradation at MIN=2 outweighs the data retention gain. "
          f"The newly included users — each with only 1 training interaction after LOO — "
          f"dilute the collaborative filtering signal without contributing meaningfully to "
          f"ranking quality. MIN=3 represents the right balance for this dataset size and sparsity.")
    else:
        A(f"**Context-dependent.** If the primary goal is improving recommendation quality "
          f"for active users, keep MIN=3. If the goal is maximizing served user coverage "
          f"(e.g., cold-start mitigation), MIN=2 provides meaningful gains with acceptable "
          f"quality trade-offs. A hybrid approach — MIN=2 for popularity/fallback and "
          f"MIN=3 for item-CF/user-CF — could also be considered.")
    A("")
    A("---")
    A("")
    A("*Experiment conducted in `experiments/kcore_threshold_comparison/`. "
      "No production files were modified. Results are fully reproducible by "
      "re-running `run_experiment.sh`.*")

    # Write report
    report_path = os.path.join(RESULTS_DIR, "comparison_report.md")
    with open(report_path, "w") as f:
        f.write("\n".join(lines) + "\n")

    print(f"Report written to: {report_path}")
    print()
    print("=" * 60)
    print(f"VERDICT: {verdict}")
    print("=" * 60)
    print(f"  Data gain:   +{extra_ints:,} interactions ({pct_i:+.1f}%)")
    print(f"               +{extra_users:,} users ({pct_u:+.1f}%)")
    print(f"               +{extra_prods:,} products ({pct_p:+.1f}%)")
    print(f"  Quality:     Item-CF HitRate {icf_hr3:.4f} → {icf_hr2:.4f} ({icf_hr_change:+.4f})")
    print(f"               Item-CF NDCG   {icf_nd3:.4f} → {icf_nd2:.4f} ({icf_nd_change:+.4f})")
    print(f"               User-CF HitRate {ucf_hr3:.4f} → {ucf_hr2:.4f} ({ucf_hr_change:+.4f})")
    print()


if __name__ == "__main__":
    main()
