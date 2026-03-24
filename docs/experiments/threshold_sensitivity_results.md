# Threshold Sensitivity Experiment

Generated: 2026-03-22 22:00 UTC

## 1. Experiment Configuration

- Thresholds tested: [5, 4, 3]
- Metrics at K=5
- Seeds: [42, 123, 456]
- Impossible-item policy: count as miss (skip_impossible=False)
- Temporal half-life: 1095 days (3 yr)

## 2. Dataset Impact

| Threshold | Users | Products | Interactions | Sparsity | Density |
|:---------:|------:|--------:|-------------:|--------:|-------:|
| MIN=5 | 294 | 347 | 1,122 | 98.90% | 1.0998% |
| MIN=4 | 502 | 637 | 2,028 | 99.37% | 0.6342% |
| MIN=3 | 1,109 | 1,179 | 3,632 | 99.72% | 0.2778% |

## 3. Evaluability

| Threshold | Total Users | Evaluable | Impossible | Impossible Rate |
|:---------:|------------:|----------:|-----------:|:--------------:|
| MIN=5 | 82 | 18 | 64 | 78.05% |
| MIN=4 | 210 | 57 | 153 | 72.86% |
| MIN=3 | 501 | 237 | 264 | 52.69% |

> **Impossible** = held-out item falls below MIN_PRODUCT_RATINGS in the train split. When skip_impossible=False these are treated as misses (hit=0), depressing all metrics.

## 4. Evaluation Performance

### HitRate@5

| Threshold | Item-CF (mean±std) | User-CF (mean±std) | Popularity (mean±std) |
|:---------:|:-----------------:|:-----------------:|:--------------------:|
| MIN=5 | 0.0122 ± 0.0000 | 0.0122 ± 0.0122 | 0.0122 ± 0.0122 |
| MIN=4 | 0.0095 ± 0.0048 | 0.0127 ± 0.0099 | 0.0048 ± 0.0082 |
| MIN=3 | 0.0100 ± 0.0020 | 0.0113 ± 0.0046 | 0.0047 ± 0.0030 |

### NDCG@5

| Threshold | Item-CF (mean±std) | User-CF (mean±std) | Popularity (mean±std) |
|:---------:|:-----------------:|:-----------------:|:--------------------:|
| MIN=5 | 0.0055 ± 0.0005 | 0.0062 ± 0.0056 | 0.0057 ± 0.0063 |
| MIN=4 | 0.0067 ± 0.0019 | 0.0108 ± 0.0068 | 0.0021 ± 0.0036 |
| MIN=3 | 0.0057 ± 0.0004 | 0.0066 ± 0.0023 | 0.0026 ± 0.0019 |

### Coverage@5

| Threshold | Item-CF (mean±std) | User-CF (mean±std) | Popularity (mean±std) |
|:---------:|:-----------------:|:-----------------:|:--------------------:|
| MIN=5 | 0.6842 ± 0.0751 | 0.5363 ± 0.0307 | 0.1115 ± 0.0121 |
| MIN=4 | 0.6535 ± 0.0201 | 0.5160 ± 0.0172 | 0.0323 ± 0.0022 |
| MIN=3 | 0.6632 ± 0.0044 | 0.4413 ± 0.0164 | 0.0124 ± 0.0002 |

## 5. Interpretation

### Dataset scale
Lowering from MIN=5 to MIN=3 adds **815 users** (+277%) and **2,510 interactions** (+224%).

### Evaluability
The impossible rate drops from **78.0%** (MIN=5) to **52.7%** (MIN=3). Evaluable users: MIN=5=18, MIN=3=237. A high impossible rate at MIN=5 means most evaluation cases are trivially penalised (the held-out item has < MIN products-support in the train set), making the MIN=5 metrics artificially low.

### Signal quality vs. evaluability trade-off
Item-CF HitRate@5 falls from 0.0122 (MIN=5) to 0.0100 (MIN=3). Coverage changes from 0.684 to 0.663. Interpret HitRate comparisons cautiously: with skip_impossible=False, a lower impossible rate at MIN=3 naturally inflates or deflates measured hit-rate depending on how many newly-evaluable users are also correctly hit.

## 6. Recommendation

**Decision criterion:** prefer the threshold with the best balance of signal quality (HitRate, NDCG), evaluability (low impossible rate), coverage, and retained dataset size.

Factors to weigh:
- If the impossible rate at MIN=5 remains above ~50%, the evaluation is not measuring recommender quality — it is measuring the artefact of the threshold. In that case, lowering the threshold is justified.
- If HitRate / NDCG collapse at MIN=3 relative to MIN=4, MIN=4 may be the sweet spot — more data, better evaluability, no signal loss.
- Coverage should not drop sharply; a lower threshold generally widens coverage.

> **Next step:** review the tables above, then update `MIN_USER_RATINGS` / `MIN_PRODUCT_RATINGS` in all three files (engine.R, evaluation.py, recommender.py) to the chosen value, re-run `Rscript engine.R`, and commit.
