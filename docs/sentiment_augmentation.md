# Sentiment Augmentation

**Date introduced:** 2026-03-22
**Pipeline step:** 4.5
**Files modified:** `engine.R`, `evaluation.py`
**Files created:** `extract_lexicons.py`, `lexicons/positive_words.txt`, `lexicons/negative_words.txt`

---

## 1. Overview and Motivation

The dataset contains a `Reviews` column (free-text review text) alongside star ratings (1–5), but the original pipeline ignored it. Two items with identical star ratings but clearly opposite review text were treated as equivalent signals in the user-item matrix.

Sentiment augmentation corrects this by computing a lexicon-based sentiment score from the review text and nudging the effective rating toward the text's polarity before the user-item matrix is built:

```
EffectiveRating = clamp(Rating + 0.1 × sentiment_score, 1, 5)
```

Stars remain the dominant signal. The maximum adjustment is ±0.1 stars. Polarity is never flipped.

---

## 2. Lexicon Sources

| Lexicon | Source PDF | Words |
|---|---|---|
| Positive | `Positive word.pdf` | 1,904 |
| Negative | `Negative words.pdf` | 4,658 |

Both PDFs are from the same course e-learning platform. Both were processed with the same extraction method (`extract_lexicons.py`) producing identical-quality word lists.

Words in each lexicon: one per line, sorted alphabetically, all lowercase.

---

## 3. PDF Extraction

### Why the negative PDF required a different approach

Both PDFs are Chrome/Skia Print-to-PDF outputs (renderer version m144) — the same format. The difference is page count:

- `Positive word.pdf`: 30 pages — within the Read tool's 10-page vision limit → directly readable
- `Negative words.pdf`: 70 pages — exceeds the limit → requires poppler/pdftoppm, which is not installed

This is a **pure missing-dependency issue**, not a formatting, OCR, scan, or encoding problem. Both PDFs embed text as Unicode glyph IDs via a ToUnicode CMap — not rasterized images. The underlying text is equally accessible in both files using pure Python.

### Skia glyph encoding

Both PDFs use the same Skia font glyph encoding:

- Glyph IDs `0x0044`–`0x005D` → Unicode `'a'`–`'z'`
- Special characters: `0x000E` → `':'`, `0x0010` → `'-'`, `0x0015` → `'2'`
- Text stored as hex strings: `<0044004500510052...> Tj`

The ToUnicode CMap is embedded in a zlib-compressed stream within the PDF binary.

### extract_lexicons.py

`extract_lexicons.py` is a standalone pure-Python-stdlib script (zlib, re, os — no external dependencies):

1. Read raw PDF bytes.
2. Find all zlib-compressed streams.
3. Locate the first stream containing both `beginbfrange` and `beginbfchar` (the word-list font's ToUnicode CMap). **Stop after the first match** — each PDF has two CMaps (word-list font and browser UI font). Merging both causes character collisions.
4. Parse `bfchar` and `bfrange` entries to build a glyph-to-character map.
5. For each stream, find `<hexdata> Tj` operators, decode hex strings using the glyph map.
6. Filter tokens: `^[a-z][a-z\-]*$` with length ≥ 2.
7. Write sorted unique word list.

**To re-run extraction** (if source PDFs change):
```bash
python3 extract_lexicons.py
```

---

## 4. Sentiment Formula

### Chosen formula

```
sentiment_score = tanh((pos_hits − neg_hits) / sqrt(total_tokens))
```

where:
- `pos_hits` = count of tokens matching the positive word list (exact lowercase, bag-of-words)
- `neg_hits` = count of tokens matching the negative word list
- `total_tokens` = count of alphabetic tokens after tokenisation
- `tanh()` bounds the output to (−1, 1)

### Formula comparison

| Property | `tanh(pos − neg)` | `tanh((pos − neg) / sqrt(total_tokens))` |
|---|---|---|
| Length sensitivity | Length-blind | Length-normalised (density) |
| Long review, weak net signal (e.g. 6 pos, 4 neg in 200 tokens) | `tanh(2) = 0.96` — near-maximal | `tanh(2/√200) ≈ tanh(0.14) = 0.14` — appropriately moderate |
| Short, intense review ("absolutely perfect") | Same score as long review with same net count | Higher score (higher density) |
| Methodological basis | None for preferring raw count | Sub-linear normalization; cf. BM25 TF sub-linear scaling |

### Why the density formula was chosen

Amazon reviews vary enormously in length (5 to 500+ words). Without length normalisation, verbose reviewers with weak net sentiment accumulate large raw hit counts and receive near-maximal scores, over-representing verbosity and diluting the primacy of the star rating. The `sqrt` normalisation measures *how consistently sentiment-charged the text is* relative to its length — a more defensible signal for a conservative augmentation.

### Parameter: alpha = 0.5

```
EffectiveRating = clamp(Rating + 0.1 × sentiment_score, 1, 5)
```

With alpha = 0.1:
- Maximum adjustment: ±0.1 stars
- Star rating remains dominant (range 1–5; sentiment shifts within ±0.1)
- A 1-star review with strong positive text → at most 1.1 stars (polarity never flipped)
- `tanh(0) = 0` → neutral reviews produce no adjustment

---

## 5. Tokenisation

1. Coerce to character (`as.character`) — guards against Excel list-column
2. `tolower(review_text)` — case normalisation
3. `strsplit(..., "[^a-z]+")` — split on any non-alphabetic character
4. Drop empty tokens
5. `%in%` set lookup against POSITIVE_WORDS / NEGATIVE_WORDS — exact whole-word match

**Hyphen handling:** Hyphens split compounds. `"well-designed"` → tokens `"well"` and `"designed"`, each matched independently.

**Repeated words:** Counted multiple times (bag-of-words). A review that says "great great great" contributes 3 positive hits.

---

## 6. Missing Review Handling

If `Reviews` is `NA`, empty, or contains only non-alphabetic characters:

```
EffectiveRating = Rating   (passthrough — no adjustment)
```

These reviews are logged in Step 4.5 as `Reviews missing/empty`.

---

## 7. Calibration Diagnostics

Step 4.5 logs a calibration table showing whether the sentiment signal is well-behaved. Expected behavior on Amazon product reviews:

| Star | Expected mean_score |
|---|---|
| 1 | Negative (< 0) |
| 2 | Slightly negative or near zero |
| 3 | Near zero or small positive |
| 4 | Positive |
| 5 | Strongly positive |

**Observed calibration (2026-03-22 run on this dataset):**

```
Rating  n        mean_score   median_score  pos%    neu%    neg%
1       1064     -0.0477      +0.0000       33.0    25.8    41.2
2       713      +0.1173      +0.1177       53.5    22.8    23.7
3       1385     +0.2265      +0.2330       69.6    18.1    12.3
4       2533     +0.3800      +0.4150       85.4    9.5     5.1
5       8844     +0.4532      +0.4900       89.2    8.0     2.8
```

Mean sentiment score increases monotonically with star rating. The signal is appropriately calibrated.

The 1-star mean is −0.048 rather than strongly negative because some 1-star reviews contain positive language ("good packaging") alongside negative content ("terrible product"), and because the lexicons lack negation handling (see Limitations).

### What the Step 4.5 log reports

- Reviews present / missing (coverage)
- Total and average positive / negative token hits (lexicon activity)
- Review composition: positive-only / negative-only / both / neither
- Calibration table by star rating
- Mean and max absolute effective rating shift

---

## 8. Pipeline Integration

### Position

Step 4.5 runs **after** Step 4 (deduplication) and **before** Step 5 (all_users capture). This means:

- Sentiment operates on the canonical (latest) review per (UserId, ProductId) pair
- `EffectiveRating` is present in `data` for all downstream steps

### Intermediate column lifecycle

| Column | Created | Dropped |
|---|---|---|
| `pos_hits` | Step 4.5 | End of Step 4.5 |
| `neg_hits` | Step 4.5 | End of Step 4.5 |
| `total_tokens` | Step 4.5 | End of Step 4.5 |
| `sentiment_score` | Step 4.5 | End of Step 4.5 |
| `Reviews` | Step 2 (coerced) | End of Step 4.5 |
| `EffectiveRating` | Step 4.5 | Step 11 (`select(Rating = EffectiveRating)`) |

### Step 11 change

Step 11 selects `Rating = EffectiveRating` when building the user-item matrix:

```r
user_item_df <- data_filtered %>%
  select(UserId, ProductId, Rating = EffectiveRating) %>%
  ...
```

The column is renamed to `Rating` at this point, preserving artifact schema compatibility.

---

## 9. Artifact Impact

| Artifact | Schema change | Value change |
|---|---|---|
| `user_ratings.csv` | None — still `UserId, ProductId, Rating` | Yes — `Rating` now contains `EffectiveRating` |
| `item_sim.csv` | None | Yes — similarity computed on augmented ratings |
| `user_sim.csv` | None | Yes — similarity computed on augmented ratings |
| `popular_items.csv` | None | No — popularity is `n_distinct(UserId)`, unaffected |
| `product_names.csv` | None | No |
| `all_users.csv` | None | No |

`recommender.py` and `app.py` require no changes — they are schema-bound and load `Rating` as a float.

---

## 10. Popularity

Popularity is computed as `n_distinct(UserId)` per product in Step 7. This is a **count**, not a rating aggregate. Sentiment augmentation has no effect on popularity scores or the `popular_items.csv` artifact.

---

## 11. Evaluation Scope and Limits

The LOO evaluation in `evaluation.py` measures **ranking-recovery**: whether the held-out item appears in the top-K recommendation list when the model is trained on the remaining interactions.

### What this evaluation measures

- Whether sentiment-augmented ratings produce a better collaborative filtering ranking signal than raw star ratings.
- Relative improvement in HitRate@K, NDCG@K, and Coverage@K across seeds.

### What this evaluation does NOT measure

- Whether `EffectiveRating` values faithfully represent the textual sentiment of each review.
- Whether users would prefer sentiment-augmented recommendations over the baseline in a live setting.
- Absolute recommendation quality — only relative change in ranking signal.

### Relevance definition

Relevance in LOO evaluation is **ProductId match only** — not rating value comparison. `true_rating` in `test_dict` is the `EffectiveRating` value from `user_ratings.csv`, but it is never used in metric computation.

Sentiment augmentation changes the training signal (effective rating values in the user-item matrix), not the relevance definition. An improvement in HitRate@K indicates better ranking — not that the sentiment scoring is accurate.

---

## 12. Tuning Guide

### Changing alpha

Edit the constant in `engine.R`:
```r
SENTIMENT_ALPHA <- 0.5  # increase for stronger sentiment influence, decrease for weaker
```

Range guidance:
- `0.0` — disables sentiment augmentation entirely
- `0.1` — default (max ±0.1 stars; stars dominant)
- `1.0` — max ±1.0 stars; more aggressive but stars still set rough magnitude
- `> 1.0` — not recommended; could shift 3-star reviews near 1 or 5

### Extending lexicons

Add words to `lexicons/positive_words.txt` or `lexicons/negative_words.txt` (one per line, lowercase). The files are plain text; no code changes needed. Re-run `engine.R` to rebuild artifacts.

### Re-running extraction

If source PDFs change, re-run:
```bash
python3 extract_lexicons.py
```
Then re-run `Rscript engine.R` to rebuild all artifacts.

---

## 13. Limitations

1. **No negation handling.** "Not bad" scores 'bad' as negative. "Absolutely not recommended" scores 'recommended' as positive. Negation handling adds substantial complexity and error cases; the conservative alpha mitigates the impact.

2. **Hyphen splitting.** "Well-designed" → "well" + "designed". Both tokens are matched independently. This is a minor edge case.

3. **Latest-review-only.** Deduplication (Step 4) keeps the most recent review per (UserId, ProductId) pair. Multiple reviews over time are not averaged. This is consistent with the overall deduplication policy.

4. **Bag-of-words.** Word order and context are ignored. "This product is not good" and "This product is good" produce different counts, but the presence of "good" in both is scored as a positive hit.

5. **Lexicon coverage.** Domain-specific product review vocabulary may not be fully covered by the general-purpose word lists. The calibration diagnostics (Section 7) are the primary tool for detecting coverage gaps.
