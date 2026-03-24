#!/usr/bin/env Rscript
# engine.R — Build recommendation model artifacts from the R pipeline.
#
# Implements a rigorous data cleaning + preprocessing pipeline:
#   1.  Load data
#   2.  Type coercions
#   3.  Rating validation (missing keys, NA ratings, out-of-range [1–5])
#   4.  Explicit deduplication — keep latest Timestamp per (UserId, ProductId)
#   4.5 Sentiment augmentation — compute EffectiveRating from Reviews (lexicon-based)
#   4.6 Temporal weighting     — compute age_days, time_weight, TimeAdjustedRating (variant A or B)
#   5.  Capture all_users (post-dedup, pre-activity-filter)
#   6.  Product name normalisation — one canonical name per ProductId (longest wins)
#   7.  Popularity baseline      — MOVED after Step 4.6; n = sum(time_weight)*(1+beta*(mean(TAR)-3))
#   8.  Activity filters — active users (>=MIN_USER_RATINGS) and products (>=MIN_PRODUCT_RATINGS)
#   9.  Pipeline viability checks
#  10.  Product names export prep
#  11.  Build user-item matrix
#  12.  Item-item cosine similarity via tcrossprod(item_mat_norm)
#  13.  User-user cosine similarity via tcrossprod(user_mat_norm)
#  14.  Dataset consistency checks (hard stop on failure)
#  15.  Save all artifacts to model/
#  16.  Preprocessing summary log
#
# Run with:  Rscript engine.R

suppressPackageStartupMessages({
  library(readxl)
  library(dplyr)
  library(tidyr)
})

# ── Constants ──────────────────────────────────────────────────────────────────
# Single source of truth for all preprocessing thresholds.
MIN_USER_RATINGS    <- 3L   # Chosen value (threshold experiment 2026-03-22): HR@5 flat across
                             # threshold 3/4/5 (min-support threshold — distinct from top-K recs);
                             # threshold=3 gives 13× more evaluable users (47% vs 22%) and
                             # 3× more interactions. Must stay aligned with recommender.py and
                             # evaluation.py constants.
MIN_PRODUCT_RATINGS <- 3L   # Mirrors evaluation.py MIN_PRODUCT_RATINGS — ensures production catalog
                             # matches evaluation catalog exactly.
RATING_MIN          <- 1.0  # minimum valid rating value
RATING_MAX          <- 5.0  # maximum valid rating value
POPULARITY_TOP_N    <- 20L  # number of items in the popular_items pool
SENTIMENT_ALPHA     <- 0.3  # EXPERIMENTAL DEFAULT: raised from 0.1 (was cosmetic at ±0.1 star max).
                             # 0.3 makes sentiment large enough to measure in evaluation metrics.
                             # Not a validated optimal value — run evaluation to confirm impact.
                             # Revert to 0.0 if evaluation shows no improvement over star-only baseline.
                             # formula: EffectiveRating = clamp(Rating + alpha * score, 1, 5)
                             #          score = tanh((pos_hits - neg_hits) / sqrt(total_tokens))

# ── Temporal weighting constants ───────────────────────────────────────────────
# To run temporal evaluation grid T1–T6, change the three constants below,
# re-run Rscript engine.R, then re-run python evaluation.py.
# Record HitRate@10 and NDCG@10 for each configuration:
#
#  Config  HALF_LIFE  VARIANT  BETA   Description
#  T1      730        "A"      0.0    Short decay — higher recency weight
#  T2      1095       "A"      0.0    Current default (3-yr half-life)
#  T3      1460       "A"      0.0    Longer decay — less recency weight
#  T4      1825       "A"      0.0    5-yr half-life (near-flat temporal signal)
#  T5      1095       "B"      0.0    Bounded decay (floor at w=0.5)
#  T6      1095       "A"      0.1    Quality nudge: ±10% on mean TAR
#
TEMPORAL_HALF_LIFE_DAYS <- 1095L  # exponential decay half-life: w = 0.5^(age_days / half_life)
                                   # calibrated to p50 age_days in deduplicated dataset (~3 yr)
                                   # 2020 reviews → w≈0.52; 2017 reviews → w≈0.29
TEMPORAL_TAR_VARIANT    <- "A"    # TimeAdjustedRating formula variant:
                                   #   "A" = full decay:   3 + (EffectiveRating - 3) * w
                                   #   "B" = bounded decay: 3 + (EffectiveRating - 3) * pmax(w, 0.5)
                                   # Variant B preserves ≥50% signal strength for all reviews
TEMPORAL_POP_BETA       <- 0.0    # quality nudge in popularity (0.0 = pure recency reach):
                                   #   n = sum(w) * (1 + beta * (mean(TAR) - 3))
                                   # 0.0: n = sum(time_weight)  (reach-only, default)
                                   # 0.1: ±10% quality nudge on recency-weighted reach

cat("=== Building recommendation model (R engine) ===\n\n")

# ── 1. Load data ───────────────────────────────────────────────────────────────
script_dir <- dirname(normalizePath(commandArgs(trailingOnly = FALSE)[grep("--file=", commandArgs(trailingOnly = FALSE))[1]], mustWork = FALSE))
if (is.na(script_dir) || script_dir == "") script_dir <- getwd()

data_path <- file.path(script_dir, "R dataset.xlsx")
if (!file.exists(data_path)) stop("Cannot find 'R dataset.xlsx' next to engine.R")

cat("Loading data from:", data_path, "\n")
data <- read_excel(data_path)
n_initial <- nrow(data)
cat("Initial rows loaded:", n_initial, "\n\n")

# ── Load sentiment lexicons ─────────────────────────────────────────────────────
# Lexicons extracted from course PDFs using extract_lexicons.py (pure Python stdlib).
# Run extract_lexicons.py once to regenerate these files if the source PDFs change.
lexicons_dir <- file.path(script_dir, "lexicons")
if (!dir.exists(lexicons_dir) ||
    !file.exists(file.path(lexicons_dir, "positive_words.txt")) ||
    !file.exists(file.path(lexicons_dir, "negative_words.txt"))) {
  stop(paste("Lexicon files not found in:", lexicons_dir,
             "\nRun: python3 extract_lexicons.py"))
}
POSITIVE_WORDS <- readLines(file.path(lexicons_dir, "positive_words.txt"), warn = FALSE)
NEGATIVE_WORDS <- readLines(file.path(lexicons_dir, "negative_words.txt"), warn = FALSE)
cat(sprintf("Loaded lexicons: %d positive words, %d negative words\n\n",
            length(POSITIVE_WORDS), length(NEGATIVE_WORDS)))

# ── compute_sentiment_stats ──────────────────────────────────────────────────────
# Returns a named list: pos_hits, neg_hits, total_tokens, sentiment_score.
# All fields are NA_integer_/NA_real_ for missing or empty reviews (passthrough).
#
# Formula: sentiment_score = tanh((pos_hits - neg_hits) / sqrt(total_tokens))
#   pos_hits     = count of tokens matching POSITIVE_WORDS (exact lowercase, bag-of-words)
#   neg_hits     = count of tokens matching NEGATIVE_WORDS (exact lowercase, bag-of-words)
#   total_tokens = count of alphabetic tokens after splitting on [^a-z]+
#   tanh()       = bounds output to (-1, 1); sqrt normalisation penalises length inflation
#                  (longer reviews should not automatically score higher in magnitude)
#
# Formula choice: tanh((pos-neg)/sqrt(total_tokens)) vs tanh(pos-neg)
#   The sqrt-normalised formula measures sentiment DENSITY not raw hit count.
#   Amazon reviews vary from ~5 to 500+ words; without normalisation a verbose
#   reviewer with weak net signal (e.g. 6 pos, 4 neg in 200 tokens) gets
#   tanh(2)=0.96 — near-maximal — misrepresenting a mildly positive long review.
#   sqrt normalisation (sub-linear, cf. BM25 TF) gives proportional scores.
#
# Edge cases:
#   - NA / empty / whitespace-only review  → all fields NA (passthrough)
#   - review with zero alphabetic tokens   → pos=neg=total=0, sentiment_score=NA (passthrough)
#   - single-token review                  → sqrt(1)=1, reduces to tanh(pos-neg)
#
# Tokenisation: tolower → strsplit("[^a-z]+") → drop empty strings → %in% set match.
# Whole-word only. Hyphenated compounds ("well-designed") split at the hyphen into
# separate tokens ("well", "designed"), each matched independently.
#
compute_sentiment_stats <- function(review_text, pos_words, neg_words) {
  if (is.na(review_text) || nchar(trimws(review_text)) == 0L) {
    return(list(pos_hits = NA_integer_, neg_hits = NA_integer_,
                total_tokens = NA_integer_, sentiment_score = NA_real_))
  }
  tokens <- unlist(strsplit(tolower(review_text), "[^a-z]+"))
  tokens <- tokens[nchar(tokens) > 0L]
  if (length(tokens) == 0L) {
    return(list(pos_hits = 0L, neg_hits = 0L,
                total_tokens = 0L, sentiment_score = NA_real_))
  }
  ph <- as.integer(sum(tokens %in% pos_words))
  nh <- as.integer(sum(tokens %in% neg_words))
  tt <- as.integer(length(tokens))
  sc <- tanh((ph - nh) / sqrt(tt))
  list(pos_hits = ph, neg_hits = nh, total_tokens = tt, sentiment_score = sc)
}

# ── 2. Type coercions ──────────────────────────────────────────────────────────
# Note: as.numeric() silently coerces non-numeric strings to NA (with a warning).
# Those NAs are captured and counted in Step 3b below.
data$Timestamp <- as.POSIXct(data$Timestamp, format = "%d/%m/%Y %H:%M:%S")
data$UserId    <- as.character(data$UserId)
data$ProductId <- as.character(data$ProductId)
data$Rating    <- suppressWarnings(as.numeric(data$Rating))
data$Reviews   <- as.character(data$Reviews)  # guard against list-column from Excel

# ── 3. Rating validation ───────────────────────────────────────────────────────
cat("--- Step 3: Rating validation ---\n")

# 3a. Remove rows with missing key identifiers (UserId or ProductId)
n_before_key_filter    <- nrow(data)
data                   <- data[!is.na(data$UserId) & !is.na(data$ProductId), ]
n_removed_missing_keys <- n_before_key_filter - nrow(data)

# 3b. Remove rows with NA rating (originally non-numeric or truly missing)
n_before_na_rating  <- nrow(data)
data                <- data[!is.na(data$Rating), ]
n_removed_na_rating <- n_before_na_rating - nrow(data)

# 3c. Remove rows with out-of-range rating (outside [RATING_MIN, RATING_MAX])
n_before_range         <- nrow(data)
data                   <- data[data$Rating >= RATING_MIN & data$Rating <= RATING_MAX, ]
n_removed_out_of_range <- n_before_range - nrow(data)

cat(sprintf("  Rows removed (missing UserId/ProductId): %d\n", n_removed_missing_keys))
cat(sprintf("  Rows removed (NA rating):                %d\n", n_removed_na_rating))
cat(sprintf("  Rows removed (out-of-range [%g, %g]):    %d\n",
            RATING_MIN, RATING_MAX, n_removed_out_of_range))
cat(sprintf("  Rows remaining after validation:         %d\n\n", nrow(data)))

# ── 4. Explicit deduplication of (UserId, ProductId) pairs ────────────────────
# Deduplication rule: keep latest Timestamp (deterministic; NA Timestamps treated as oldest).
# dplyr's desc() places NA last when sorting descending, so valid timestamps always win.
cat("--- Step 4: Deduplication ---\n")

# Count duplicate groups that have at least one missing Timestamp (informational).
n_dup_groups_na_ts <- data %>%
  group_by(UserId, ProductId) %>%
  summarise(is_dup = n() > 1L, has_na_ts = any(is.na(Timestamp)), .groups = "drop") %>%
  filter(is_dup & has_na_ts) %>%
  nrow()

n_before_dedup <- nrow(data)
data <- data %>%
  arrange(UserId, ProductId, desc(Timestamp)) %>%
  group_by(UserId, ProductId) %>%
  slice(1L) %>%
  ungroup()
n_removed_duplicates <- n_before_dedup - nrow(data)

cat(sprintf("  Duplicate (user, product) pairs removed:   %d\n", n_removed_duplicates))
cat(sprintf("  — of which: groups with NA timestamp:      %d\n", n_dup_groups_na_ts))
cat(sprintf("  Rows remaining after deduplication:        %d\n\n", nrow(data)))

# ── 4.5 Sentiment augmentation ──────────────────────────────────────────────────
# Computes EffectiveRating = clamp(Rating + SENTIMENT_ALPHA * score, 1, 5)
#   where score = tanh((pos_hits - neg_hits) / sqrt(total_tokens))
# Missing/empty reviews → passthrough (EffectiveRating == Rating, no adjustment).
# Intermediate columns (pos_hits, neg_hits, total_tokens, sentiment_score) are stored
# temporarily for calibration diagnostics and then dropped before downstream steps.
# Popularity (Step 7) uses sum(time_weight); EffectiveRating feeds into TimeAdjustedRating
# which is used in the optional quality nudge term (TEMPORAL_POP_BETA * mean(TAR)).
# With TEMPORAL_POP_BETA=0.0 (default), popularity = sum(time_weight) — not affected by ratings.
cat("--- Step 4.5: Sentiment augmentation ---\n")

n_reviews_total   <- nrow(data)
n_reviews_present <- sum(!is.na(data$Reviews) & nchar(trimws(data$Reviews)) > 0)
n_reviews_missing <- n_reviews_total - n_reviews_present

stats_raw <- lapply(data$Reviews, compute_sentiment_stats,
                    pos_words = POSITIVE_WORDS, neg_words = NEGATIVE_WORDS)

data$pos_hits        <- vapply(stats_raw, `[[`, integer(1), "pos_hits")
data$neg_hits        <- vapply(stats_raw, `[[`, integer(1), "neg_hits")
data$total_tokens    <- vapply(stats_raw, `[[`, integer(1), "total_tokens")
data$sentiment_score <- vapply(stats_raw, `[[`, double(1),  "sentiment_score")

data$EffectiveRating <- ifelse(
  is.na(data$sentiment_score),
  data$Rating,
  pmax(RATING_MIN, pmin(RATING_MAX,
       data$Rating + SENTIMENT_ALPHA * data$sentiment_score))
)

# ── Calibration diagnostics ─────────────────────────────────────────────────────
has_review   <- !is.na(data$pos_hits)
n_has_review <- sum(has_review)

total_pos_hits     <- sum(data$pos_hits[has_review])
total_neg_hits     <- sum(data$neg_hits[has_review])
avg_pos_per_review <- total_pos_hits / n_has_review
avg_neg_per_review <- total_neg_hits / n_has_review

n_pos_only <- sum(has_review & data$pos_hits > 0  & data$neg_hits == 0, na.rm = TRUE)
n_neg_only <- sum(has_review & data$pos_hits == 0 & data$neg_hits > 0,  na.rm = TRUE)
n_both     <- sum(has_review & data$pos_hits > 0  & data$neg_hits > 0,  na.rm = TRUE)
n_no_hits  <- sum(has_review & data$pos_hits == 0 & data$neg_hits == 0, na.rm = TRUE)

diag_tbl <- data[has_review, ] %>%
  group_by(Rating) %>%
  summarise(
    n            = n(),
    mean_score   = mean(sentiment_score,      na.rm = TRUE),
    median_score = median(sentiment_score,    na.rm = TRUE),
    n_positive   = sum(sentiment_score > 0,   na.rm = TRUE),
    n_neutral    = sum(sentiment_score == 0,  na.rm = TRUE),
    n_negative   = sum(sentiment_score < 0,   na.rm = TRUE),
    pct_positive = mean(sentiment_score > 0,  na.rm = TRUE) * 100,
    pct_neutral  = mean(sentiment_score == 0, na.rm = TRUE) * 100,
    pct_negative = mean(sentiment_score < 0,  na.rm = TRUE) * 100,
    .groups = "drop"
  )

rating_shifts  <- abs(data$EffectiveRating - data$Rating)
mean_abs_shift <- mean(rating_shifts)
max_abs_shift  <- max(rating_shifts)

non_na_scores <- data$sentiment_score[has_review & !is.na(data$sentiment_score)]
n_positive    <- sum(non_na_scores > 0)
n_negative    <- sum(non_na_scores < 0)
n_neutral     <- sum(non_na_scores == 0)

cat(sprintf("  Reviews present (non-empty):    %d\n",   n_reviews_present))
cat(sprintf("  Reviews missing/empty:          %d\n",   n_reviews_missing))
cat(sprintf("  Formula: tanh((pos-neg)/sqrt(total_tokens))\n\n"))

cat("  Lexicon hit statistics (non-empty reviews):\n")
cat(sprintf("    Total positive token hits:    %d\n",   total_pos_hits))
cat(sprintf("    Total negative token hits:    %d\n",   total_neg_hits))
cat(sprintf("    Avg positive hits per review: %.2f\n", avg_pos_per_review))
cat(sprintf("    Avg negative hits per review: %.2f\n", avg_neg_per_review))
cat("\n")

cat("  Review composition (non-empty reviews):\n")
cat(sprintf("    Positive hits only:           %d (%.1f%%)\n",
            n_pos_only, n_pos_only / n_has_review * 100))
cat(sprintf("    Negative hits only:           %d (%.1f%%)\n",
            n_neg_only, n_neg_only / n_has_review * 100))
cat(sprintf("    Both positive and negative:   %d (%.1f%%)\n",
            n_both,     n_both     / n_has_review * 100))
cat(sprintf("    No lexicon hits:              %d (%.1f%%)\n",
            n_no_hits,  n_no_hits  / n_has_review * 100))
cat("\n")

cat("  Calibration — sentiment score by original star rating:\n")
cat(sprintf("  %-6s %-7s %-11s %-13s %-6s %-6s %-6s\n",
            "Rating", "n", "mean_score", "median_score", "pos%", "neu%", "neg%"))
for (i in seq_len(nrow(diag_tbl))) {
  r <- diag_tbl[i, ]
  cat(sprintf("  %-6d %-7d %+-11.4f %+-13.4f %-6.1f %-6.1f %-6.1f\n",
              r$Rating, r$n, r$mean_score, r$median_score,
              r$pct_positive, r$pct_neutral, r$pct_negative))
}
cat("\n")

cat("  Effective rating shift:\n")
cat(sprintf("    Mean absolute shift:  %.4f\n", mean_abs_shift))
cat(sprintf("    Max absolute shift:   %.4f (max possible: %.4f = alpha)\n\n",
            max_abs_shift, SENTIMENT_ALPHA))

# Drop helper columns and Reviews — no longer needed downstream
data$pos_hits        <- NULL
data$neg_hits        <- NULL
data$total_tokens    <- NULL
data$sentiment_score <- NULL
data$Reviews         <- NULL

# ── 4.6 Temporal weighting ─────────────────────────────────────────────────────
# Computes age_days, time_weight, and TimeAdjustedRating.
#
# Reference date: max(Timestamp) in the post-dedup dataset (data-anchored).
#   Using max(Timestamp) ensures reproducibility: two runs on the same input produce
#   identical age_days values regardless of when the script is executed.
#   Using Sys.time() would silently shift weights every day without any data change,
#   making artifact comparisons across runs unreliable.
#   When retraining on new data, max(Timestamp) updates automatically to the new horizon.
#
# Decay: time_weight = 0.5 ^ (age_days / TEMPORAL_HALF_LIFE_DAYS)
#   Exponential decay: weight is 1.0 at age=0, 0.5 at half-life, asymptotically → 0.
#   Always positive — no review is fully zeroed out.
#   NA Timestamp rows (single-occurrence with missing timestamp): assigned age_days = 0,
#   giving time_weight = 1.0. Unknown age is not penalised.
#
# Scoring (two variants — selected by TEMPORAL_TAR_VARIANT):
#   Variant A (full decay):    TAR = 3 + (EffectiveRating - 3) * time_weight
#   Variant B (bounded decay): TAR = 3 + (EffectiveRating - 3) * pmax(time_weight, 0.5)
#
#   Both use neutral-centering at 3.0 (not direct multiplication).
#   Direct multiplication (ER * w) is rejected: a 5-star 2017 review at HL=1095 would
#   become 5*0.29=1.45, treating it as "dislikes product" rather than "faded enthusiasm."
#   Neutral-centering preserves directional signal: old 5-star → TAR approaches 3 from
#   above; old 1-star → TAR approaches 3 from below. Direction is never inverted.
#   Mathematical guarantee: TAR ∈ [1,5] for ER ∈ [1,5] and w ∈ (0,1]. pmax/pmin guards
#   are defensive only (floating-point and NA edge cases).
#
# Applied AFTER deduplication (Step 4): each (user, product) pair has exactly one row.
# Applied AFTER sentiment (Step 4.5): operates on EffectiveRating, not raw Rating.
# Applied BEFORE popularity (Step 7) and matrix construction (Step 11).
#
cat("--- Step 4.6: Temporal weighting ---\n")

REF_DATE <- max(data$Timestamp, na.rm = TRUE)
cat(sprintf("  Reference date (max Timestamp):  %s\n", format(REF_DATE)))
cat(sprintf("  Half-life:                       %d days (%.1f years)\n",
            TEMPORAL_HALF_LIFE_DAYS, TEMPORAL_HALF_LIFE_DAYS / 365.25))
cat(sprintf("  TAR variant:                     %s\n", TEMPORAL_TAR_VARIANT))
cat(sprintf("  Popularity beta:                 %.2f\n\n", TEMPORAL_POP_BETA))

# Compute age in days from reference date; clamp negative values (floating-point rounding)
data$age_days <- as.numeric(difftime(REF_DATE, data$Timestamp, units = "days"))
data$age_days <- pmax(0, data$age_days)

# NA Timestamp rows: assign age_days = 0 → time_weight = 1.0 (no penalty for unknown age)
n_na_timestamp_post_dedup <- sum(is.na(data$age_days))
if (n_na_timestamp_post_dedup > 0) {
  data$age_days[is.na(data$age_days)] <- 0
  cat(sprintf("  NA timestamps post-dedup (assigned age=0, w=1.0): %d\n\n",
              n_na_timestamp_post_dedup))
}

data$time_weight <- 0.5 ^ (data$age_days / TEMPORAL_HALF_LIFE_DAYS)

# Compute both TAR variants; select active one based on TEMPORAL_TAR_VARIANT
data$TimeAdjustedRating_A <- pmax(RATING_MIN, pmin(RATING_MAX,
  3.0 + (data$EffectiveRating - 3.0) * data$time_weight
))

time_weight_bounded        <- pmax(data$time_weight, 0.5)
data$TimeAdjustedRating_B  <- pmax(RATING_MIN, pmin(RATING_MAX,
  3.0 + (data$EffectiveRating - 3.0) * time_weight_bounded
))

data$TimeAdjustedRating <- if (TEMPORAL_TAR_VARIANT == "B") {
  data$TimeAdjustedRating_B
} else {
  data$TimeAdjustedRating_A
}

# ── Temporal weighting diagnostics ──────────────────────────────────────────────
age_q  <- quantile(data$age_days,   probs = c(0, 0.25, 0.50, 0.75, 0.90, 1.0), na.rm = TRUE)
tw_q   <- quantile(data$time_weight, probs = c(0, 0.25, 0.50, 0.75, 0.90, 1.0), na.rm = TRUE)
delta  <- data$TimeAdjustedRating - data$EffectiveRating
dlt_q  <- quantile(delta, probs = c(0, 0.25, 0.50, 0.75, 1.0), na.rm = TRUE)

cat("  age_days distribution (min / p25 / p50 / p75 / p90 / max):\n")
cat(sprintf("    %.0f / %.0f / %.0f / %.0f / %.0f / %.0f\n",
            age_q[1], age_q[2], age_q[3], age_q[4], age_q[5], age_q[6]))

cat("  time_weight distribution (min / p25 / p50 / p75 / p90 / max):\n")
cat(sprintf("    %.3f / %.3f / %.3f / %.3f / %.3f / %.3f\n",
            tw_q[1], tw_q[2], tw_q[3], tw_q[4], tw_q[5], tw_q[6]))

cat("  delta (TAR - EffectiveRating) distribution (min / p25 / p50 / p75 / max):\n")
cat(sprintf("    %.3f / %.3f / %.3f / %.3f / %.3f\n",
            dlt_q[1], dlt_q[2], dlt_q[3], dlt_q[4], dlt_q[5]))
cat(sprintf("  Mean absolute delta:  %.4f\n", mean(abs(delta), na.rm = TRUE)))
cat(sprintf("  Max absolute delta:   %.4f\n", max(abs(delta), na.rm = TRUE)))

# Invasiveness: share of rows where |delta| exceeds thresholds
n_total_tw <- nrow(data)
cat(sprintf("  Invasiveness — share of rows with |delta| > 0.25: %.1f%% (%d)\n",
            100 * mean(abs(delta) > 0.25, na.rm = TRUE),
            sum(abs(delta) > 0.25, na.rm = TRUE)))
cat(sprintf("                                         > 0.50: %.1f%% (%d)\n",
            100 * mean(abs(delta) > 0.50, na.rm = TRUE),
            sum(abs(delta) > 0.50, na.rm = TRUE)))
cat(sprintf("                                         > 1.00: %.1f%% (%d)\n\n",
            100 * mean(abs(delta) > 1.00, na.rm = TRUE),
            sum(abs(delta) > 1.00, na.rm = TRUE)))

# Variant A vs B comparison (always logged, regardless of active variant)
delta_B <- data$TimeAdjustedRating_B - data$EffectiveRating
cat(sprintf("  Variant A mean|delta|: %.4f  |  Variant B mean|delta|: %.4f\n",
            mean(abs(delta), na.rm = TRUE),
            mean(abs(delta_B), na.rm = TRUE)))
cat(sprintf("  (Variant B compresses at most to w=0.5; Variant A allows full decay)\n\n"))

# Drop intermediate variant columns (active variant retained as TimeAdjustedRating)
data$TimeAdjustedRating_A <- NULL
data$TimeAdjustedRating_B <- NULL

# ── 5. Capture all users (post-dedup, pre-activity-filter) ────────────────────
# Captured here so that recommender.py's user_exists() / is_cold_start() correctly
# identifies users who are known but below the activity threshold (cold-start path).
all_users <- data.frame(UserId = unique(data$UserId), stringsAsFactors = FALSE)
cat("Total unique users (pre-activity-filter):", nrow(all_users), "\n\n")

# Capture pre-filter matrix dimensions for sparsity reporting.
# "Pre-filter" = post-dedup, before Step 8 activity filtering.
# These values are written to model/prefilter_stats.json in Step 15.
prefilter_n_users    <- nrow(all_users)
prefilter_n_products <- length(unique(data$ProductId))
prefilter_n_ratings  <- nrow(data)
prefilter_sparsity   <- 1 - prefilter_n_ratings / (prefilter_n_users * prefilter_n_products)

# ── 6. Product name normalisation ─────────────────────────────────────────────
# Enforce exactly one canonical name per ProductId.
# Heuristic: the longest non-empty trimmed name is selected as canonical.
# Rationale: longer strings are assumed to be more complete (handles source truncation).
# This cannot recover truly missing data — it only selects the best available value.
#
# Products with no recoverable display name are excluded from the serving/export catalog.
cat("--- Step 6: Product name normalisation ---\n")

n_products_before_name <- length(unique(data$ProductId))

product_name_map <- data %>%
  filter(!is.na(product_name) & nchar(trimws(product_name)) > 0) %>%
  group_by(ProductId) %>%
  summarise(
    product_name = product_name[which.max(nchar(product_name))],
    .groups = "drop"
  )

data <- data %>%
  filter(ProductId %in% product_name_map$ProductId) %>%
  select(-product_name) %>%
  left_join(product_name_map, by = "ProductId")

n_products_removed_no_name <- n_products_before_name - length(unique(data$ProductId))

cat(sprintf("  Products removed (no recoverable display name): %d\n", n_products_removed_no_name))
cat(sprintf("  Products remaining:                             %d\n\n",
            length(unique(data$ProductId))))

# ── 7. Popularity baseline (post-dedup, post-temporal-weighting, pre-activity-filter) ──
# MOVED after Step 4.6 so that popularity uses TimeAdjustedRating and time_weight.
#
# Formula: n = sum(time_weight) * (1 + TEMPORAL_POP_BETA * (mean(TimeAdjustedRating) - 3))
#
#   sum(time_weight) = recency-weighted unique-rater count (reach).
#     Each rater's contribution is proportional to the recency of their review.
#     A product with 26 raters from 2014 scores lower than 14 raters from 2022
#     because the recent raters carry higher time_weight.
#
#   (1 + TEMPORAL_POP_BETA * (mean(TAR) - 3)) = optional quality nudge.
#     When TEMPORAL_POP_BETA = 0.0 (default): n = sum(time_weight). Pure reach.
#     When TEMPORAL_POP_BETA > 0: quality acts as a ±(beta * 2) relative nudge.
#     E.g. TEMPORAL_POP_BETA=0.1 with mean(TAR)=4.5: multiplier = 1 + 0.1*(1.5) = 1.15.
#     This keeps quality as a modifier, not a dominant factor.
#     "Popular" should mean "many recent raters", not "high quality among few."
#
#   Why not raw n_distinct(UserId)?
#     Raw count is temporally blind: old catalog items with many historical raters
#     outrank newer items currently being well-received. Recency-weighted reach
#     surfaces products that are currently attracting user engagement.
#
# Column name "n" preserved for compatibility with recommender.py:
#   recommender.py reads n as float(row["n"]) and computes score = n / max_n.
#   The .astype(int) at line 265 is only for explanation display (truncation OK).
#
cat("--- Step 7: Popularity baseline (temporal) ---\n")

product_popularity <- data %>%
  group_by(ProductId) %>%
  summarise(
    product_name = dplyr::first(product_name),   # canonical name (normalised in Step 6)
    n = sum(time_weight) *
        (1 + TEMPORAL_POP_BETA * (mean(TimeAdjustedRating, na.rm = TRUE) - 3)),
    .groups = "drop"
  ) %>%
  arrange(desc(n))

popular_items <- head(product_popularity, POPULARITY_TOP_N)
cat(sprintf("  Top %d popular products (recency-weighted reach, beta=%.2f)\n",
            POPULARITY_TOP_N, TEMPORAL_POP_BETA))
cat(sprintf("  Most popular: '%s' with n=%.3f\n\n",
            popular_items$product_name[1], popular_items$n[1]))

# ── 8. Iterative k-core filtering ─────────────────────────────────────────────
# Single-pass filtering is NOT k-core stable: removing low-activity users can
# drop products below MIN_PRODUCT_RATINGS, and vice versa. Iterating until
# convergence guarantees both constraints hold simultaneously.
#
# evaluation.py applies the same iterative k-core before LOO splitting,
# using the same MIN_USER_RATINGS and MIN_PRODUCT_RATINGS values. The engine.R
# and evaluation.py thresholds MUST remain in sync — mismatches produce catalog
# drift between production serving and evaluation.
cat("--- Step 8: Iterative k-core filtering ---\n")

n_users_before_filter    <- length(unique(data$UserId))
n_products_before_filter <- length(unique(data$ProductId))

kcore_iter    <- 0L
data_filtered <- data

repeat {
  prev_n     <- nrow(data_filtered)
  kcore_iter <- kcore_iter + 1L

  active_products <- data_filtered %>%
    count(ProductId) %>%
    filter(n >= MIN_PRODUCT_RATINGS) %>%
    pull(ProductId)
  data_filtered <- data_filtered %>%
    filter(ProductId %in% active_products)

  active_users <- data_filtered %>%
    count(UserId) %>%
    filter(n >= MIN_USER_RATINGS) %>%
    pull(UserId)
  data_filtered <- data_filtered %>%
    filter(UserId %in% active_users)

  cat(sprintf("  k-core iter %d: %d users, %d products, %d ratings\n",
              kcore_iter,
              length(unique(data_filtered$UserId)),
              length(unique(data_filtered$ProductId)),
              nrow(data_filtered)))

  if (nrow(data_filtered) == prev_n) break  # convergence: no rows removed
}
cat(sprintf("  k-core converged in %d iteration(s)\n\n", kcore_iter))

n_users_removed    <- n_users_before_filter    - length(unique(data_filtered$UserId))
n_products_removed <- n_products_before_filter - length(unique(data_filtered$ProductId))

cat(sprintf("  Users removed (< %d ratings):    %d\n", MIN_USER_RATINGS,    n_users_removed))
cat(sprintf("  Products removed (< %d ratings): %d\n", MIN_PRODUCT_RATINGS, n_products_removed))
cat(sprintf("  Users remaining:    %d\n", length(unique(data_filtered$UserId))))
cat(sprintf("  Products remaining: %d\n", length(unique(data_filtered$ProductId))))
cat(sprintf("  Ratings remaining:  %d\n\n", nrow(data_filtered)))

# ── 9. Pipeline viability checks ──────────────────────────────────────────────
# Hard stops before building matrices — catching empty datasets early prevents
# silent downstream failures (e.g. 0×0 similarity matrices, empty CSVs).
if (nrow(data_filtered) == 0)
  stop("PIPELINE ERROR: No rows remain after activity filtering. Check thresholds and source data.")
if (length(unique(data_filtered$UserId)) == 0)
  stop("PIPELINE ERROR: No active users remain after filtering.")
if (length(unique(data_filtered$ProductId)) == 0)
  stop("PIPELINE ERROR: No active products remain after filtering.")
if (nrow(popular_items) == 0)
  stop("PIPELINE ERROR: popular_items is empty. Cannot build cold-start fallback.")

# ── 10. Product names export prep ─────────────────────────────────────────────
# Step 6 already enforces exactly one canonical name per ProductId.
# distinct() here is a defensive guard against any join artefacts only.
product_names <- data_filtered %>%
  distinct(ProductId, product_name)

# ── 11. Build user-item matrix ─────────────────────────────────────────────────
# Data is already deduplicated (Step 4). The group_by + mean is a no-op safety
# guard — included for defensive correctness and to produce user_ratings_long.
cat("--- Step 11: Building user-item matrix ---\n")

# Rating = TimeAdjustedRating: temporally-weighted, neutral-centered, clamped to [1,5].
#   Formula (Variant A): 3 + (EffectiveRating - 3) * time_weight
#   Formula (Variant B): 3 + (EffectiveRating - 3) * pmax(time_weight, 0.5)
#   Active variant controlled by TEMPORAL_TAR_VARIANT constant.
# Column exported as "Rating" to preserve artifact schema backward compatibility.
#
# user_ratings.csv schema (extended):
#   UserId, ProductId, Rating (=TAR, for serving), EffectiveRating, Timestamp
#   EffectiveRating and Timestamp are added so evaluation.py can recompute temporal
#   weights from train-only REF_DATE per LOO split, eliminating temporal leakage.
#   recommender.py reads only UserId/ProductId/Rating — unaffected by extra columns.
user_item_df <- data_filtered %>%
  select(UserId, ProductId, Rating = TimeAdjustedRating, EffectiveRating, Timestamp) %>%
  group_by(UserId, ProductId) %>%
  summarise(
    Rating          = mean(Rating),
    EffectiveRating = mean(EffectiveRating),
    Timestamp       = max(Timestamp),
    .groups = "drop"
  )

# Fill any NA Timestamps (rows with missing source timestamps, assigned age_days=0 in Step 4.6)
# with REF_DATE. This ensures evaluation.py sees age_days=0 (time_weight=1.0) for these rows,
# consistent with how engine.R treated them. Prevents NA values in the exported artifact.
user_item_df$Timestamp[is.na(user_item_df$Timestamp)] <- REF_DATE

user_ratings_long <- user_item_df

user_item_wide <- user_item_df %>%
  select(UserId, ProductId, Rating) %>%
  pivot_wider(
    names_from  = ProductId,
    values_from = Rating,
    values_fill = 0
  )

user_ids_model <- user_item_wide$UserId
item_ids       <- colnames(user_item_wide)[-1]

R_matrix <- as.matrix(user_item_wide[, -1])
rownames(R_matrix) <- user_ids_model

# ── User mean-centering (for CF similarity computation only) ──────────────────
# user-CF centering: MANDATORY.
#   Cosine similarity on raw user vectors encodes rating scale (generous raters
#   appear similar to generous raters regardless of taste). Mean-centering over
#   known entries removes this systematic bias so similarity reflects actual
#   preference alignment.
#
# item-CF centering: MODELING CHOICE (using same centered matrix for consistency).
#   Centering removes per-user scale bias from item community profiles. The
#   alternative (raw R_matrix) encodes absolute preference level per item, which
#   is also defensible. Both produce valid similarity measures.
#   To compare uncentered item-CF: change ITEM_CF_MATRIX <- R_matrix below.
#
# Missing entries remain 0 (absence-of-rating, not below-average preference).
# The centering formula: R_centered[i,j] = R_matrix[i,j] - user_mean[i]
#                        if R_matrix[i,j] != 0, else 0.
known_mask     <- (R_matrix != 0)
nonzero_n      <- rowSums(known_mask)
nonzero_n[nonzero_n == 0] <- 1L           # guard: all-zero user row → mean = 0, no change
user_means_vec <- rowSums(R_matrix) / nonzero_n
R_centered     <- sweep(R_matrix, 1L, user_means_vec, FUN = "-") * known_mask

# R_matrix       → user_ratings.csv export (original TAR values, used for serving)
# R_centered     → cosine similarity source for both item-CF and user-CF
# ITEM_CF_MATRIX → set to R_matrix to run an uncentered item-CF comparison experiment
ITEM_CF_MATRIX <- R_centered
USER_CF_MATRIX <- R_centered   # mandatory; do not change to R_matrix

cat("User-item matrix:", nrow(R_matrix), "users x", ncol(R_matrix), "products\n")
cat(sprintf("  User mean (min/median/max): %.3f / %.3f / %.3f\n\n",
            min(user_means_vec), median(user_means_vec), max(user_means_vec)))

# ── 12. Item-item cosine similarity ───────────────────────────────────────────
# Uses ITEM_CF_MATRIX (= R_centered by default — user-mean-centered ratings).
# Change ITEM_CF_MATRIX <- R_matrix above to compare uncentered item-CF.
cat("--- Step 12: Item-item cosine similarity ---\n")

item_matrix <- t(ITEM_CF_MATRIX)                      # items x users (centered)
item_norms  <- sqrt(rowSums(item_matrix^2))
item_norms[item_norms == 0] <- 1e-10                  # avoid div-by-zero for zero-vector items
item_mat_norm   <- item_matrix / item_norms
item_sim_matrix <- tcrossprod(item_mat_norm)          # items x items cosine similarity

rownames(item_sim_matrix) <- item_ids
colnames(item_sim_matrix) <- item_ids

cat("Self-similarity of first product:", round(item_sim_matrix[1, 1], 4),
    "(should be ~1)\n\n")

# ── 13. User-user cosine similarity ───────────────────────────────────────────
# Uses USER_CF_MATRIX (= R_centered — mandatory; removes rating-scale bias).
cat("--- Step 13: User-user cosine similarity ---\n")

user_norms <- sqrt(rowSums(USER_CF_MATRIX^2))
user_norms[user_norms == 0] <- 1e-10                  # avoid div-by-zero for zero-rating users
user_mat_norm   <- USER_CF_MATRIX / user_norms        # users x items, L2-normalised rows (centered)
user_sim_matrix <- tcrossprod(user_mat_norm)          # users x users cosine similarity

rownames(user_sim_matrix) <- user_ids_model
colnames(user_sim_matrix) <- user_ids_model

cat("Self-similarity of first user:", round(user_sim_matrix[1, 1], 4),
    "(should be ~1)\n\n")

# ── 14. Dataset consistency checks (hard stop on failure) ─────────────────────
# These assertions verify referential integrity across all artifacts before export.
# Any failure indicates a structural pipeline bug — stop() prevents deploying a
# silently broken model.
cat("--- Step 14: Consistency checks ---\n")

# 14a. All products in item_sim_matrix must exist in product_names
sim_product_ids     <- rownames(item_sim_matrix)
missing_from_names  <- setdiff(sim_product_ids, product_names$ProductId)
if (length(missing_from_names) > 0) {
  stop(sprintf(
    "CONSISTENCY ERROR: %d product(s) in item_sim_matrix not found in product_names: %s",
    length(missing_from_names),
    paste(head(missing_from_names, 5), collapse = ", ")
  ))
}

# 14b. All users in user_ratings must exist in all_users
ratings_user_ids      <- unique(user_ratings_long$UserId)
missing_from_all_users <- setdiff(ratings_user_ids, all_users$UserId)
if (length(missing_from_all_users) > 0) {
  stop(sprintf(
    "CONSISTENCY ERROR: %d user(s) in user_ratings not found in all_users: %s",
    length(missing_from_all_users),
    paste(head(missing_from_all_users, 5), collapse = ", ")
  ))
}

# 14c. No IEEE NaN in similarity matrices
# is.nan() detects IEEE floating-point NaN (from div-by-zero); distinct from NA.
if (any(is.nan(item_sim_matrix))) {
  stop("CONSISTENCY ERROR: NaN values detected in item_sim_matrix")
}
if (any(is.nan(user_sim_matrix))) {
  stop("CONSISTENCY ERROR: NaN values detected in user_sim_matrix")
}

# 14d. No NA values in exported data frames
if (anyNA(user_ratings_long)) {
  stop("CONSISTENCY ERROR: NA values detected in user_ratings_long")
}
if (anyNA(product_names)) {
  stop("CONSISTENCY ERROR: NA values detected in product_names")
}

cat("  All consistency checks passed.\n\n")

# ── 15. Save artifacts ─────────────────────────────────────────────────────────
model_dir <- file.path(script_dir, "model")
dir.create(model_dir, showWarnings = FALSE, recursive = TRUE)

write.csv(item_sim_matrix,   file.path(model_dir, "item_sim.csv"))
write.csv(user_sim_matrix,   file.path(model_dir, "user_sim.csv"))
write.csv(user_ratings_long, file.path(model_dir, "user_ratings.csv"),  row.names = FALSE)
write.csv(popular_items,     file.path(model_dir, "popular_items.csv"), row.names = FALSE)
write.csv(product_names,     file.path(model_dir, "product_names.csv"), row.names = FALSE)
write.csv(all_users,         file.path(model_dir, "all_users.csv"),     row.names = FALSE)
writeLines(
  sprintf('{"n_users":%d,"n_products":%d,"n_ratings":%d,"sparsity":%.15g}',
          prefilter_n_users, prefilter_n_products, prefilter_n_ratings, prefilter_sparsity),
  file.path(model_dir, "prefilter_stats.json")
)

cat("Artifacts saved to:", model_dir, "\n")
cat("  item_sim.csv       —", ncol(item_sim_matrix), "x", nrow(item_sim_matrix), "item similarity matrix\n")
cat("  user_sim.csv       —", ncol(user_sim_matrix), "x", nrow(user_sim_matrix), "user similarity matrix\n")
cat("  user_ratings.csv   —", nrow(user_ratings_long), "user-product ratings\n")
cat("  popular_items.csv  —", nrow(popular_items), "popular products\n")
cat("  product_names.csv  —", nrow(product_names), "product name mappings\n")
cat("  all_users.csv      —", nrow(all_users), "user IDs\n")
cat("  prefilter_stats.json — pre-filter matrix dims for sparsity reporting\n\n")

# ── 16. Preprocessing summary ──────────────────────────────────────────────────
cat("=== Preprocessing Summary ===\n")
cat(sprintf("  Initial rows loaded:                          %d\n", n_initial))
cat(sprintf("  Rows removed (missing UserId/ProductId):      %d\n", n_removed_missing_keys))
cat(sprintf("  Rows removed (NA rating):                     %d\n", n_removed_na_rating))
cat(sprintf("  Rows removed (out-of-range rating [%g-%g]):   %d\n",
            RATING_MIN, RATING_MAX, n_removed_out_of_range))
cat(sprintf("  Duplicate (user, product) pairs removed:      %d\n", n_removed_duplicates))
cat(sprintf("    — of which: groups with NA timestamp:       %d\n", n_dup_groups_na_ts))
cat(sprintf("  Reviews present (non-empty):                  %d\n",   n_reviews_present))
cat(sprintf("  Reviews missing/empty (passthrough):          %d\n",   n_reviews_missing))
cat(sprintf("  Total positive token hits:                    %d\n",   total_pos_hits))
cat(sprintf("  Total negative token hits:                    %d\n",   total_neg_hits))
cat(sprintf("  Avg positive hits per review:                 %.2f\n", avg_pos_per_review))
cat(sprintf("  Avg negative hits per review:                 %.2f\n", avg_neg_per_review))
cat(sprintf("  Review composition (pos/neg/both/none):       %d/%d/%d/%d\n",
            n_pos_only, n_neg_only, n_both, n_no_hits))
cat(sprintf("  Overall sentiment pos/neutral/neg:            %d/%d/%d\n",
            n_positive, n_neutral, n_negative))
cat(sprintf("  Mean absolute effective rating shift:         %.4f\n", mean_abs_shift))
cat(sprintf("  Max absolute effective rating shift:          %.4f\n", max_abs_shift))
cat(sprintf("  ── Temporal weighting ──\n"))
cat(sprintf("  Reference date (max Timestamp):               %s\n", format(REF_DATE)))
cat(sprintf("  Half-life:                                    %d days (%.1f yr)\n",
            TEMPORAL_HALF_LIFE_DAYS, TEMPORAL_HALF_LIFE_DAYS / 365.25))
cat(sprintf("  TAR variant:                                  %s\n", TEMPORAL_TAR_VARIANT))
cat(sprintf("  Popularity beta:                              %.2f\n", TEMPORAL_POP_BETA))
cat(sprintf("  NA timestamps post-dedup (w=1.0):             %d\n", n_na_timestamp_post_dedup))
cat(sprintf("  time_weight (p25/p50/p75/max):                %.3f / %.3f / %.3f / %.3f\n",
            tw_q[2], tw_q[3], tw_q[4], tw_q[6]))
cat(sprintf("  TAR delta mean|delta| / max|delta|:           %.4f / %.4f\n",
            mean(abs(delta), na.rm = TRUE), max(abs(delta), na.rm = TRUE)))
cat(sprintf("  Invasiveness |delta|>0.25 / >0.50 / >1.00:   %.1f%% / %.1f%% / %.1f%%\n",
            100 * mean(abs(delta) > 0.25, na.rm = TRUE),
            100 * mean(abs(delta) > 0.50, na.rm = TRUE),
            100 * mean(abs(delta) > 1.00, na.rm = TRUE)))
cat(sprintf("  ────────────────────────\n"))
cat(sprintf("  Products removed (no recoverable name):       %d\n", n_products_removed_no_name))
cat(sprintf("  Users removed (low activity < %d):            %d\n",
            MIN_USER_RATINGS, n_users_removed))
cat(sprintf("  Products removed (low activity < %d):         %d\n",
            MIN_PRODUCT_RATINGS, n_products_removed))
cat(sprintf("  Final dataset size (unique pairs):            %d\n", nrow(user_ratings_long)))
cat(sprintf("  Final users in model:                         %d\n", nrow(R_matrix)))
cat(sprintf("  Final products in model:                      %d\n", ncol(R_matrix)))

# ── Sparsity diagnostics ──────────────────────────────────────────────────────
# These metrics inform whether MIN threshold choices are appropriate for CF.
# Key questions: Is density high enough for CF to find overlapping users?
# What fraction of users are at exactly the MIN floor (minimal signal vectors)?
n_active_u  <- nrow(R_matrix)
n_active_p  <- ncol(R_matrix)
n_obs       <- nrow(user_ratings_long)
n_cells     <- n_active_u * n_active_p
density_pct <- 100 * n_obs / n_cells

ratings_per_user    <- data_filtered %>% count(UserId)    %>% pull(n)
ratings_per_product <- data_filtered %>% count(ProductId) %>% pull(n)
rpu_q <- quantile(ratings_per_user,    probs = c(0.25, 0.50, 0.75, 0.90), na.rm = TRUE)
rpp_q <- quantile(ratings_per_product, probs = c(0.25, 0.50, 0.75, 0.90), na.rm = TRUE)

n_users_at_min    <- sum(ratings_per_user    == MIN_USER_RATINGS)
n_products_at_min <- sum(ratings_per_product == MIN_PRODUCT_RATINGS)
pct_users_at_min    <- 100 * n_users_at_min    / n_active_u
pct_products_at_min <- 100 * n_products_at_min / n_active_p

cat(sprintf("  ── Sparsity ──\n"))
cat(sprintf("  Matrix dimensions:    %d users × %d products\n", n_active_u, n_active_p))
cat(sprintf("  Observed ratings:     %d\n",    n_obs))
cat(sprintf("  Matrix cells:         %d\n",    n_cells))
cat(sprintf("  Density:              %.4f%%\n", density_pct))
cat(sprintf("  Ratings/user  — min:%d  p25:%.0f  p50:%.0f  p75:%.0f  p90:%.0f  max:%d\n",
            min(ratings_per_user), rpu_q[1], rpu_q[2], rpu_q[3], rpu_q[4],
            max(ratings_per_user)))
cat(sprintf("  Ratings/product — min:%d  p25:%.0f  p50:%.0f  p75:%.0f  p90:%.0f  max:%d\n",
            min(ratings_per_product), rpp_q[1], rpp_q[2], rpp_q[3], rpp_q[4],
            max(ratings_per_product)))
cat(sprintf("  Users  at MIN floor (%d): %d / %d  (%.1f%%) — fraction with minimal CF vectors\n",
            MIN_USER_RATINGS, n_users_at_min, n_active_u, pct_users_at_min))
cat(sprintf("  Products at MIN floor (%d): %d / %d  (%.1f%%)\n",
            MIN_PRODUCT_RATINGS, n_products_at_min, n_active_p, pct_products_at_min))
cat(sprintf("  Threshold guidance: if >50%% of users are at MIN floor,\n"))
cat(sprintf("    consider raising MIN_USER_RATINGS. If density < 0.5%%,\n"))
cat(sprintf("    CF quality is likely limited by sparsity.\n"))
cat("=============================\n\n")

cat("=== R model build complete ===\n")
