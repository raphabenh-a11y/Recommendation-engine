# K-Core Threshold Experiment: MIN=3 vs MIN=2

---

## 1. Experiment Setup

**Objective:** Measure the impact of lowering the k-core minimum interactions
threshold from 3 (current production) to 2 (experiment) on both data retention
and recommendation quality.

**Methodology:**
- **Data source:** `model/all_user_ratings.csv` — pre-k-core export from `engine.R`
  (14,552 rows; post-deduplication, post-sentiment-augmentation)
- **Single variable:** Only the k-core minimum threshold changes. All other
  parameters are identical: K=5, seeds=[42,123,456], TOP_N_NEIGHBORS=50,
  TEMPORAL_HALF_LIFE_DAYS=1095, same LOO split logic, same metric functions.
- **Evaluation:** Leave-One-Out per user, 3 random seeds, mean ± std across seeds
- **Temporal fix:** TAR recomputed per LOO split from train-only REF_DATE
  (prevents temporal leakage — identical to production pipeline)

**Isolation confirmation:**
- `model/user_ratings.csv` — **NOT modified**
- `model/eval_results.json` — **NOT modified**
- `evaluation.py`, `engine.R`, `recommender.py` — **NOT modified**
- All experiment outputs are in `experiments/kcore_threshold_comparison/`

## 2. Side-by-Side Metric Comparison

### Data Retention

| Metric | MIN=3 (Baseline) | MIN=2 (Experiment) | Δ |
|---|---:|---:|---:|
| Users retained | 285 | 1,165 | +880 |
| Products retained | 416 | 1,394 | +978 |
| Interactions retained | 1,620 | 4,646 | +3,026 |
| Sparsity | 0.986336 | 0.997139 | +0.010803 |
| Users from pre-kcore source (285) | 100.0% | 100.0% | +0.0pp |
| Products from pre-kcore source (416) | 100.0% | 100.0% | +0.0pp |
| Interactions from pre-kcore source (1,620) | 100.0% | 100.0% | +0.0pp |
| K-core convergence iterations | 1 | 1 | +0 |
| Evaluation-eligible users | 285 (100%) | 1,165 (100%) | +880 |
| Min train interactions after LOO | 2 | 1 | -1 |

### Coverage@5

| Metric | MIN=3 (Baseline) | MIN=2 (Experiment) | Δ |
|---|---:|---:|---:|
| Item-CF coverage@5 | 87.50% | 63.46% | -24.04pp |
| User-CF coverage@5 | 61.70% | 37.69% | -24.01pp |
| Popularity coverage@5 | 1.84% | 0.50% | -1.34pp |

### Recommendation Quality (K=5)

| Metric | MIN=3 (Baseline) | MIN=2 (Experiment) | Δ |
|---|---:|---:|---:|
| Item-CF Hit Rate@5 | 0.0246 ± 0.0070 | 0.0083 ± 0.0005 | -0.0163 |
| Item-CF NDCG@5 | 0.0152 | 0.0050 | -0.0102 |
| Item-CF Precision@5 | 0.0049 | 0.0017 | -0.0033 |
| Item-CF Recall@5 | 0.0246 | 0.0083 | -0.0163 |
| User-CF Hit Rate@5 | 0.0234 ± 0.0073 | 0.0072 ± 0.0018 | -0.0162 |
| User-CF NDCG@5 | 0.0130 | 0.0044 | -0.0086 |
| User-CF Precision@5 | 0.0047 | 0.0014 | -0.0032 |
| User-CF Recall@5 | 0.0234 | 0.0072 | -0.0162 |
| Popularity Hit Rate@5 | 0.0152 | 0.0029 | -0.0123 |
| Popularity NDCG@5 | 0.0089 | 0.0018 | -0.0071 |
| Popularity Precision@5 | 0.0030 | 0.0006 | -0.0025 |
| Popularity Recall@5 | 0.0152 | 0.0029 | -0.0123 |
| Evaluable users | 285 | 1,165 | +880 |

## 3. Cascade Effect Analysis

### What MIN=2 Unlocks vs MIN=3

By lowering the threshold from 3 to 2, the iterative k-core retains:

- **+880 additional users** (+308.8% relative to MIN=3) — users who had exactly 2 qualifying interactions, previously excluded
- **+978 additional products** (+235.1%) — items with exactly 2 raters in the filtered pool
- **+3,026 additional interactions** (+186.8%) — the combined set of newly eligible user-product pairs

### Sparsity Impact

Sparsity increases from **0.986336** to **0.997139** (Δ = +0.010803).
The added users and products bring proportionally fewer interactions than the existing core, so the matrix becomes slightly sparser. This is the classic
cascade trade-off: more rows and columns, but each has fewer non-zero entries.

### Profile Depth of New Users

Users added by MIN=2 have exactly **2 interactions** (the minimum to qualify).
After LOO holds out 1, they train on only **1 interaction** — the absolute minimum
for a non-trivial recommendation. This contrasts with MIN=3 users, who train on
at least **2 interactions**.

Consequence for quality:
- **Item-CF:** A user with 1 train interaction has a very sparse query vector.
  Item-CF can still score items, but its signal is much weaker.
- **User-CF:** Finding neighbors for a 1-interaction user requires that at
  least one neighbor also rated that single item. With a sparse catalog,
  neighbor quality degrades.
- **Popularity:** Unaffected by user profile depth — always serves top-K by
  temporal reach, regardless of user history.

### Similarity Matrix Density

With MIN=2, the item-item and user-user similarity matrices grow from
**416×416** to **1394×1394** (items) and
**285×285** to **1165×1165** (users).
New items with only 2 interactions have very short rating vectors, producing
weak or zero cosine similarity with most other items — effectively functioning
as noise in the similarity matrix.

## 4. Analytical Conclusion and Recommendation

### Trade-Off Summary

| Dimension | Direction | Magnitude |
|---|---|---|
| Data volume (interactions) | Increase | +186.8% |
| User coverage | Increase | +308.8% more users |
| Item-CF Hit Rate@5 | Decrease | -0.0163 (-66.2% relative) |
| Item-CF NDCG@5 | Decrease | -0.0102 (-67.1% relative) |
| Item-CF Coverage@5 | Decrease | -24.04pp |
| Sparsity | Increases (worse) | +0.010803 |

### Verdict

**DO NOT ADOPT**

MIN=2 provides a data gain of +186.8% interactions but at the cost of recommendation quality: Item-CF HitRate drops by 0.0163 (66.2% relative). The newly admitted users (exactly 2 interactions each) train on only 1 interaction after LOO, producing very sparse query vectors that degrade collaborative filtering signal. The data volume gain does not justify the quality loss.

### Detailed Reasoning

**On data retention:** Lowering MIN from 3 to 2 unlocks users and products that were previously dropped by the cascade filter. Each newly included user has exactly 2 global interactions, meaning after the LOO split they train on just 1 interaction. This is the key structural difference: MIN=3 guarantees at least 2 training interactions per user; MIN=2 guarantees only 1.

**On recommendation quality:** Item-CF and User-CF are both based on cosine similarity over the rating matrix. A user with 1 training interaction has a 1-non-zero query vector, which can only match items co-rated with that single item. With a sparse dataset, this produces weak similarity scores. The aggregate effect across 1165 users (including the 880 new 2-interaction users) is reflected in the HitRate and NDCG values above.

**On coverage:** Coverage changes because the catalog size changes (more products at MIN=2). A coverage drop in percentage terms does not necessarily mean fewer unique items are served — it may reflect that the denominator (catalog) grew while the numerator (unique served items) grew less.

**On sparsity:** Sparsity increases with MIN=2. New users/products bring fewer connections per entity, diluting matrix density. This is the canonical sparse-data problem that k-core filtering was designed to address.

### Final Recommendation

**Keep MIN=3.** The quality degradation at MIN=2 outweighs the data retention gain. The newly included users — each with only 1 training interaction after LOO — dilute the collaborative filtering signal without contributing meaningfully to ranking quality. MIN=3 represents the right balance for this dataset size and sparsity.

---

*Experiment conducted in `experiments/kcore_threshold_comparison/`. No production files were modified. Results are fully reproducible by re-running `run_experiment.sh`.*
