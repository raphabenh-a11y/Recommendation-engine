# Change Log

---

### [2026-03-24] — Evaluation Pipeline Fix: Iterative K-Core Before Train/Test Split

**What was changed**

`engine.R` (Step 8):
- Replaced single-pass sequential filter (products then users, once) with iterative k-core using `repeat { ... if (nrow(data_filtered) == prev_n) break }` convergence loop
- Each iteration removes products with < MIN_PRODUCT_RATINGS interactions, then users with < MIN_USER_RATINGS interactions; repeats until no rows are removed in a full pass
- Added `kcore_iter` counter and per-iteration `cat()` logging; convergence message logged at end
- **engine.R must be re-run to regenerate k-core stable artifacts after this change**

`evaluation.py`:
- Added `kcore_filter(df, min_user, min_item)` function: iterative k-core using `while True` / `break` convergence pattern; returns `(filtered_df, stats_dict)`; `stats_dict` carries loaded_*/kcore_* counts and pct_retained fields for all three dimensions
- `build_train_artifacts()`: removed 4-line `MIN_PRODUCT_RATINGS` filter block (re-applying this filter after LOO split was the proximate cause of invalid test cases); replaced with `filtered_train = train_df.copy()` and explanatory comment
- `loo_split()`: added zero-training-interactions guard using `collections.Counter`; after initial random hold-out, detects items where `holdout_count >= total_item_count` (all raters chose same hold-out item) and reassigns one victim user to hold out a different item; repeats up to 200 iterations until stable
- `evaluate_one_seed()`: added two-part post-split assertion — (1) item check: raises `AssertionError` if any held-out item is absent from the training catalog; (2) user history check: warns if min train history after LOO < MIN_USER_RATINGS − 1; simplified per-user loop by removing `is_impossible` branching (dead code after k-core); updated `_meta` with `invalid_test_cases: 0`, `invalid_pct: 0.0`, `kcore_applied: True`
- `run_evaluation()`: loads old `eval_results.json` as baseline before overwriting; calls `kcore_filter()` before seeds loop; updated `_meta` with `kcore_stats`; calls `_save_dataset_stats()` and `_save_evaluation_comparison()` at end
- Added `_save_dataset_stats()`: writes `model/dataset_stats.json` with four stages — `engine_export` (loaded from user_ratings.csv), `eval_kcore` (after safety check), `split` (averaged over seeds), `validation` (passed/failed + invalid_test_cases)
- Added `_save_evaluation_comparison()`: writes `model/evaluation_comparison.json`; loads old baseline and records per-method HR/NDCG/Coverage old vs new deltas; uses `is not None` check (not truthiness) to avoid `None` delta when value is exactly 0.0

`api.py`:
- Added `DATASET_STATS_PATH` and `EVAL_COMPARISON_PATH` path constants
- Added `GET /api/dataset-stats` route: returns `model/dataset_stats.json` contents + `available: True`, or `{available: False}` if missing
- Added `GET /api/evaluation/comparison` route: returns `model/evaluation_comparison.json` contents + `available: True`, or `{available: False}` if missing

`frontend/src/pages/EvaluationPage.jsx`:
- Added `const [datasetStats, setDatasetStats] = useState(null)` and fetch of `/api/dataset-stats` in `useEffect`
- Section 03 Step 3 card: description updated to "Iterative k-core filtering keeps only users and products with at least 3 interactions, repeating until the dataset is stable."; helper text is dynamic — shows `eval_kcore` retention stats from `datasetStats` when available
- Section 04 completely replaced: removed old "impossible test cases" display (pink 52.7% figure); replaced with 3-card structure — cyan "How we test recommendations", purple "Stable dataset guarantee" (iterative k-core explanation), green "Validation result" (shows "0% invalid test cases" with user/seed count from datasetStats)

**Why it was changed**

**Root cause**: `evaluation.py`'s `build_train_artifacts()` re-applied `MIN_PRODUCT_RATINGS ≥ 3` to the training partition only, after the LOO split. Products with exactly 3 global interactions lose 1 interaction to the test set → only 2 remain in training → product filtered out of training catalog → held-out item absent from training catalog → test case counted as a zero-hit regardless of model quality. This is an invalid test case (pipeline error), not a valid miss (model outcome). Before the fix, 264 of 501 test cases (52.7%) were invalid, inflating zero-hit rates and causing HR@5 and NDCG to be materially understated.

Additionally, engine.R's single-pass filter was not k-core stable: removing users can drop products below MIN, and vice versa. The exported dataset did not simultaneously satisfy both constraints.

**Terminology** (kept strictly separate throughout code and documentation):
- **Invalid test case**: held-out item absent from the training catalog — pipeline error
- **Valid miss**: held-out item present in training catalog, not ranked in top-K — model outcome

**Threshold alignment**: `engine.R` and `evaluation.py` `MIN_USER_RATINGS` / `MIN_PRODUCT_RATINGS` **must remain in sync**. If they diverge, evaluation.py's k-core safety check will remove rows (not converge in 1 iteration), producing a different catalog than what production serves. The `dataset_stats.json` `engine_export` vs `eval_kcore` interaction counts serve as the alignment check.

**Impact on system**

Dataset size at MIN=3 after true iterative k-core (engine.R converged in 10 iterations):

| Stage | Users | Products | Interactions |
|-------|-------|----------|-------------|
| Post-dedup (pre-filter) | 6,990 | 8,518 | 14,552 |
| Old single-pass MIN=3 | 1,109 | 1,179 | 3,632 |
| New iterative k-core MIN=3 | 285 | 416 | 1,620 |

The dataset reduction is expected and correct — the old single-pass was not k-core stable.

Metric improvement after removing invalid test cases:

| Method | Metric | Old (flawed) | New (corrected) | Delta |
|--------|--------|-------------|----------------|-------|
| item-CF | HR@5 | 0.0100 | 0.0246 | +0.0146 (+146%) |
| item-CF | NDCG@5 | 0.0057 | 0.0152 | +0.009 |
| item-CF | Coverage | 0.663 | 0.873 | +0.210 |
| user-CF | HR@5 | 0.0113 | 0.0246 | +0.013 |
| user-CF | Coverage | 0.441 | 0.600 | +0.159 |
| popularity | HR@5 | 0.0047 | 0.0152 | +0.011 |

The ~2× HR@5 improvement removes ~52.7% zero-inflation from invalid cases — not a model quality change.

Invalid test cases: 264 / 501 (52.7%) → **0 / 285 (0%)**.

**Files modified**
- `engine.R` — Step 8: single-pass → iterative k-core
- `evaluation.py` — `kcore_filter()` (new), `loo_split()` (zero-training guard), `build_train_artifacts()` (remove secondary filter), `evaluate_one_seed()` (post-split assertion, simplified loop), `run_evaluation()` (k-core before split), `_save_dataset_stats()` (new), `_save_evaluation_comparison()` (new)
- `api.py` — 2 new routes: `/api/dataset-stats`, `/api/evaluation/comparison`
- `frontend/src/pages/EvaluationPage.jsx` — `datasetStats` state/fetch, Section 03 Step 3, Section 04 replaced
- `docs/change_log.md` — this entry

**Files created**
- `model/dataset_stats.json` — pipeline stage stats (engine_export, eval_kcore, split, validation)
- `model/evaluation_comparison.json` — old vs new metric comparison with deltas

---

### [2026-03-22] — Preprocessing Improvements: CF Centering, Evaluation Alignment, Sparsity Diagnostics

**What was changed**

`engine.R`:
- `MIN_USER_RATINGS` raised from `3L` to `5L` (provisional — validate from sparsity diagnostics)
- `MIN_PRODUCT_RATINGS` raised from `3L` to `5L` (same rationale)
- `SENTIMENT_ALPHA` raised from `0.1` to `0.3` (experimental default — makes sentiment testable; not validated optimal)
- Added temporal evaluation grid comment block (T1–T6 configuration table) above temporal constants
- Step 11 `user_item_df` expanded: now carries `EffectiveRating` and `Timestamp` alongside `Rating`; NA Timestamps filled with `REF_DATE` (consistent with age_days=0 assignment in Step 4.6)
- After R_matrix construction: added user mean-centering block producing `R_centered`; introduced `ITEM_CF_MATRIX` (= R_centered, controllable for comparison) and `USER_CF_MATRIX` (= R_centered, mandatory)
- Step 12: item-item similarity now computed on `t(ITEM_CF_MATRIX)` instead of `t(R_matrix)`
- Step 13: user-user similarity now computed on `USER_CF_MATRIX` instead of `R_matrix`
- Step 16: added sparsity diagnostics block (matrix dimensions, density %, ratings-per-user/product quantiles, fraction of users/products at MIN floor)
- `user_ratings.csv` schema extended: `UserId, ProductId, Rating, EffectiveRating, Timestamp` (additive — no consumer breaks)

`evaluation.py`:
- `MIN_USER_RATINGS` raised from `3` to `5`; `MIN_ITEM_RATINGS` raised from `3` to `5`
- Added `TEMPORAL_HALF_LIFE_DAYS = 1095` constant
- `load_ratings()`: now reads `EffectiveRating` and `Timestamp` columns; parses Timestamp as datetime
- `build_train_artifacts()`: complete rewrite of matrix/popularity section:
  - **Temporal leakage fix**: recomputes `time_weight` using `max(train_df.Timestamp)` as REF_DATE per LOO split; recomputes TAR from `EffectiveRating` — held-out test timestamps no longer influence train temporal weights
  - **Popularity fix**: `sum(time_weight)` per product (exact production formula with `TEMPORAL_POP_BETA=0`) replaces raw count `groupby().size()`
  - **Mean-centering**: user mean subtracted from non-zero entries before cosine similarity; matches engine.R `R_centered` representation
- `item_cf_top_k()`: mean-centers user_vec before scoring; fixes zero-check from `sum()==0` to `not nonzero.any()`
- `user_cf_top_k()`: `rated_mask` changed from `(train_matrix > 0)` to `(train_matrix != 0)` — correct for centered matrix where below-average ratings are negative

`recommender.py`:
- `MIN_USER_RATINGS` raised from `3` to `5`
- `_load()`: user_item_matrix is now mean-centered after pivot construction (matches engine.R `USER_CF_MATRIX = R_centered`)
- `_item_cf_recs()`: user_vec is mean-centered before scoring (matches centered `item_sim` representation)
- `_expl_popularity()`: `pop_n` dict renamed to `pop_reach` (float); `"interaction_count"` evidence field renamed to `"recency_reach"` — reflects that `n` is now a float recency-weighted reach score, not a raw count
- Cold-start reason strings now use `f"Fewer than {MIN_USER_RATINGS} ratings ..."` (parameterized)

**Why it was changed**

1. **CF mean-centering**: cosine similarity on raw [1–5] ratings encodes rating scale bias — generous raters appear similar to other generous raters independent of taste. Mean-centering removes this systematic distortion. Mandatory for user-CF; applied to item-CF for consistency (both use `R_centered`).

2. **Evaluation popularity fix**: production popularity uses `sum(time_weight)` (engine.R lines 484-488); evaluation previously used raw count. Evaluation metrics for the popularity method were measuring a different baseline than what production serves. Now aligned.

3. **Temporal leakage fix**: `user_ratings.csv` stored TAR values computed with `REF_DATE = max(full_dataset_timestamps)`. When evaluation held out a test item, that item's timestamp still influenced REF_DATE and thus all training TAR values — a mild form of future leakage. Fixed by recomputing per LOO split using train-only timestamps.

4. **Sparsity diagnostics**: at MIN=3, density was ~0.28% with mean 3.27 ratings/user — near-zero CF signal. Diagnostics now logged at every engine.R run to inform threshold tuning.

5. **MIN threshold raise**: users with ≥3 ratings contribute 3-entry vectors in a high-dimensional space — very noisy for cosine similarity. Raised to MIN=5 as provisional improvement.

**Impact on system**

- `user_ratings.csv`: schema extended to 5 columns (backward compatible — existing consumers ignore extra columns)
- `item_sim.csv`, `user_sim.csv`: recomputed from centered ratings — similarity values will differ from previous run; products/users axes unchanged
- Observed post-run at MIN=5: 294 active users, 347 active products, 1,122 ratings, density 1.10% (improved from ~0.28% at MIN=3)
- User mean range at MIN=5: [1.920, 4.793] — confirms meaningful rating-scale variation that centering removes
- Evaluation output at MIN=5 (3 seeds): HitRate@5 ≈ 0.0122; n_evaluable=18/82 (78% impossible rate due to LOO+MIN=5 interaction — see threshold note below)

**Threshold note (important)**

At MIN=5 with this dataset, the LOO split creates a 78% impossible rate: most products barely survive the ≥5 threshold, so holding out 1 interaction drops them below MIN_ITEM_RATINGS in the train split. This inflates zero-hit metrics and makes LOO evaluation with count_impossible=False nearly uninterpretable. If evaluation validity is critical, reconsider MIN=4 or use `skip_impossible=True`. The MIN=5 setting is provisional; check sparsity diagnostics output and re-evaluate.

**Before vs After (key metrics)**

| Metric | Before (MIN=3) | After (MIN=5) |
|---|---|---|
| Active users | ~1,109 | 294 |
| Active products | ~1,179 | 347 |
| Ratings | ~3,632 | 1,122 |
| Matrix density | ~0.28% | 1.10% |
| CF centering | None (raw TAR) | User mean-centered |
| Evaluation popularity | Raw count | sum(time_weight) |
| Temporal leakage | Mild (global REF_DATE) | Fixed (train-only REF_DATE) |

**Files modified**
- `engine.R` — constants, Steps 11–13, Step 16, comment corrections
- `evaluation.py` — constants, `load_ratings`, `build_train_artifacts`, `item_cf_top_k`, `user_cf_top_k`, format output, module docstring
- `recommender.py` — MIN constant, `_load` (centering), `_item_cf_recs` (query centering), `_expl_popularity` (pop_n → pop_reach), reason strings
- `docs/change_log.md` — this entry

---

This file tracks all modifications made to the codebase with precise technical detail.
Each entry covers one logical change block: what changed, why, and what the impact is.

---

### [2026-03-22] — Sentiment Augmentation: Reduce SENTIMENT_ALPHA to 0.1

**What was changed**
- Changed `SENTIMENT_ALPHA <- 0.5` to `SENTIMENT_ALPHA <- 0.1` in the constants block of `engine.R`
- Updated inline comment on the constant: `alpha=0.1 → max adjustment is ±0.1 stars; stars remain dominant`
- Updated all documentation references from ±0.5 to ±0.1: `docs/sentiment_augmentation.md` (formula, magnitude statement, worked example, range guidance), `evaluation.py` (module docstring formula), and this change log

**Why it was changed**
- Alpha = 0.5 was judged too aggressive relative to the raw star signal; a 0.5-star swing from sentiment alone is a meaningful fraction of the 1–5 range
- Reducing to 0.1 makes sentiment act as a light, conservative correction rather than a strong adjustment, reducing noise risk from imperfect lexicon matching
- The augmentation becomes more defensible: it nudges the training signal rather than reshaping it

**Impact on system**
- Maximum `EffectiveRating` shift: ±0.1 stars (previously ±0.5)
- `EffectiveRating` will remain very close to `Rating` in all cases; mean absolute shift will be well below 0.061 (previous run value)
- Diagnostic output will confirm: `Max absolute shift: ... (max possible: 0.1000 = alpha)`
- All output CSVs must be regenerated by re-running `engine.R`

**Before vs After**
- `SENTIMENT_ALPHA`: was `0.5` → now `0.1`
- Max `EffectiveRating` adjustment: was ±0.5 stars → now ±0.1 stars
- Augmentation character: was moderate adjustment → now light correction

---

### [2026-03-22] — Preprocessing Overhaul: Rigorous Data Cleaning Pipeline

**What was changed**
- Added named constants block at top of `engine.R`: `MIN_USER_RATINGS=3`, `MIN_PRODUCT_RATINGS=3`, `RATING_MIN=1`, `RATING_MAX=5`, `POPULARITY_TOP_N=20`
- Replaced single-line NA drop with three-stage rating validation: (a) missing `UserId`/`ProductId`, (b) NA `Rating` (catches non-numeric values coerced by `as.numeric`), (c) rating outside `[1, 5]`; each stage logged separately
- Added explicit deduplication of `(UserId, ProductId)` pairs using `arrange(desc(Timestamp)) %>% group_by() %>% slice(1L)` — runs before all downstream computation; logs total pairs removed and count of groups that had at least one NA timestamp
- Moved `all_users` capture from before deduplication to after deduplication and before activity filters
- Added product name normalisation: builds `product_name_map` by selecting the longest non-empty trimmed name per `ProductId` via `which.max(nchar(product_name))` (heuristic: longest = most complete); products with no valid name are removed from `data` and excluded from all downstream exports
- Changed popularity computation from `n = n()` to `n = n_distinct(UserId)` — column name `n` preserved for `recommender.py` compatibility
- Activity filters now reference named constants (`MIN_USER_RATINGS`, `MIN_PRODUCT_RATINGS`) instead of inline literals; both set to `3` to align with `evaluation.py MIN_ITEM_RATINGS = 3`
- Added four pipeline viability guards after activity filtering: hard `stop()` if `data_filtered`, active users, active products, or `popular_items` are empty
- Added four consistency assertions before artifact export: products in `item_sim_matrix` ⊆ `product_names`; users in `user_ratings` ⊆ `all_users`; no IEEE NaN in similarity matrices (`is.nan()`); no NA in `user_ratings_long` or `product_names` (`anyNA()`)
- Replaced sparse final `cat` block with structured preprocessing summary log covering all 11 pipeline counters

**Why it was changed**
- Duplicate `(UserId, ProductId)` rows were silently included in popularity counts (`n()` on pre-dedup data), inflating popularity scores for products with repeat interactions
- Deduplication via `summarise(mean)` only ran during matrix construction — `all_users`, popularity baseline, and activity filters all operated on the raw, potentially dirty dataset
- No rating range enforcement meant out-of-bounds values (e.g. `0`, `6`) could enter the model without any log or rejection
- `distinct(ProductId, product_name)` on raw data can return multiple rows per product if naming is inconsistent across rows, producing a non-unique `product_names.csv` and corrupting the display layer
- Popularity computed before deduplication counted repeated interactions as separate user signals, biasing the cold-start fallback toward products with many duplicate entries
- No consistency checks before export meant a pipeline bug could produce corrupt artifacts that load silently and produce incorrect recommendations
- Hardcoded `>=3` literals for activity thresholds diverged from `recommender.py` and `evaluation.py` with no documentation

**Impact on system**
- `popular_items.csv`: `n` now reflects genuine unique-user reach; values are equal to or lower than before
- `all_users.csv`: reflects the true post-dedup user population; cold-start users are correctly identified by `recommender.py`'s `user_exists()` and `is_cold_start()`
- `product_names.csv`: guaranteed to have exactly one name per `ProductId`; no null or empty names
- `user_ratings.csv`: guaranteed no duplicate `(UserId, ProductId)` pairs
- `evaluation.py` and `engine.R` share the same product activity threshold (`3`), ensuring the evaluation catalog matches the production catalog exactly — LOO metrics are valid across the full product set
- Pipeline now fails loudly with a descriptive error on any data integrity issue, rather than silently producing corrupt artifacts

**Before vs After**
- Popularity `n` column: was `n()` on raw rows (could include duplicates) → now `n_distinct(UserId)` on deduplicated data (strict unique rater count)
- Deduplication: was implicit `mean()` during matrix build only → now explicit `slice(1L)` on latest timestamp before any downstream step
- `all_users` population: was captured before deduplication (could include phantom users from duplicate rows) → now captured after deduplication
- Product names: was `distinct(ProductId, product_name)` on raw data (potentially multiple rows per product) → now one canonical name per product enforced upstream

**Files modified**
- `engine.R` — full pipeline rewrite
- `docs/change_log.md` — this file (created)

---

### [2026-03-22] — Sentiment Augmentation: Lexicon-Based EffectiveRating

**What was changed**
- Added `SENTIMENT_ALPHA <- 0.1` constant to the constants block in `engine.R`
- Added `data$Reviews <- as.character(data$Reviews)` coercion in Step 2 (guards against Excel list-column)
- Added lexicon loading block after Step 1: reads `lexicons/positive_words.txt` (1,904 words) and `lexicons/negative_words.txt` (4,658 words) via `readLines()`; stops with a descriptive error if files are missing
- Added `compute_sentiment_stats()` function: returns named list `{pos_hits, neg_hits, total_tokens, sentiment_score}` per review; formula: `tanh((pos_hits − neg_hits) / sqrt(total_tokens))`; all fields `NA` for missing/empty/non-alphabetic reviews (passthrough)
- Added Step 4.5 between Steps 4 and 5: runs `lapply(data$Reviews, compute_sentiment_stats, ...)`, stores four intermediate columns (`pos_hits`, `neg_hits`, `total_tokens`, `sentiment_score`), computes `EffectiveRating = clamp(Rating + 0.1 × sentiment_score, 1, 5)`, logs full calibration diagnostics, drops all intermediate columns and `Reviews` before downstream steps
- Changed Step 11 `select()` from `select(UserId, ProductId, Rating)` to `select(UserId, ProductId, Rating = EffectiveRating)` — artifact schema preserved, values changed
- Added 10 sentiment counters to the Step 16 preprocessing summary log
- Added comments-only changes to `evaluation.py`: module docstring (scope and limits of LOO evaluation with EffectiveRating), `loo_split` docstring note, inline comment in `evaluate_one_seed` above `relevant = {test_item}`, inline comment in `build_train_artifacts`
- Created `extract_lexicons.py`: standalone pure-Python-stdlib script (zlib, re, os) that decodes Skia glyph CMaps from both PDFs and writes word lists; no external dependencies
- Created `lexicons/positive_words.txt` and `lexicons/negative_words.txt` (output of `extract_lexicons.py`)
- Created `docs/sentiment_augmentation.md`: full technical documentation

**Why it was changed**
- The `Reviews` column was present in the dataset but entirely ignored by the pipeline; two (UserId, ProductId) pairs with identical star ratings but opposite review polarity were treated as equivalent signals in the user-item matrix
- A conservative, deterministic, lexicon-based approach was chosen over ML/NLP models to remain interpretable and auditable
- The `sqrt(total_tokens)` length normalisation was chosen over the simpler `tanh(pos − neg)` formula because Amazon reviews vary enormously in length; without normalisation, verbose reviewers with weak net sentiment receive near-maximal scores, over-representing verbosity
- Lexicons were extracted from the provided course PDFs using a pure Python CMap decoder rather than a curated fallback list, ensuring both lexicons have the same source quality and extraction method; the negative PDF (70 pages) required Python CMap decoding because the Read tool's 10-page PDF vision limit excluded it

**Impact on system**
- `user_ratings.csv`: `Rating` column now contains `EffectiveRating` values; schema (`UserId`, `ProductId`, `Rating`) is unchanged
- `item_sim.csv`, `user_sim.csv`: similarity matrices recomputed on augmented rating values; product/user ID axes unchanged
- `popular_items.csv`, `product_names.csv`, `all_users.csv`: unaffected — popularity is count-based (`n_distinct(UserId)`), not rating-based
- `recommender.py`, `app.py`: no changes required — schema-compatible
- Calibration confirmed on this dataset (2026-03-22): mean sentiment score increases monotonically from −0.048 (1-star) to +0.453 (5-star); mean absolute rating shift = 0.061; max = 0.477 (≤ 0.5 = alpha)

**Before vs After**
- `user_ratings.csv` Rating values: were raw star ratings (integer 1–5) → now `EffectiveRating` (float, clamped to [1, 5], sentiment-adjusted by up to ±0.1)
- `Reviews` column: was loaded but unused throughout pipeline → now consumed in Step 4.5 and dropped
- Step 11 `select()`: was `select(UserId, ProductId, Rating)` → now `select(UserId, ProductId, Rating = EffectiveRating)`
- Step 16 summary log: was 11 counters → now 21 counters (added 10 sentiment diagnostic lines)

**Files modified**
- `engine.R` — Steps 2, 4.5 (new), 11, 16; constants block; lexicon loading; `compute_sentiment_stats` function
- `evaluation.py` — comments only; no logic changes
- `docs/change_log.md` — this entry

**Files created**
- `extract_lexicons.py` — one-time PDF extraction script
- `lexicons/positive_words.txt` — 1,904 words from `Positive word.pdf`
- `lexicons/negative_words.txt` — 4,658 words from `Negative words.pdf`
- `docs/sentiment_augmentation.md` — full technical documentation
