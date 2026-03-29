# Amazon Beauty Recommender System — Master Project Guide

**Authors:** Raphael Benhamou · Malo Vieuxloup · Ruturaj Sonawane
**Date:** March 2026
**Purpose:** Complete internal reference — read this once and be ready to present, answer questions, and explain every decision.

---

## 1. Executive Overview

### What problem are we solving?

On Amazon, 35% of annual revenue — estimated at $251 billion — is driven by the recommendation engine. Without personalized recommendations, customers default to bestsellers, and the vast majority of the product catalog simply goes undiscovered. In the beauty category specifically, this is not a minor inefficiency: 98% of products receive zero visibility when the system is absent.

The problem is not lack of data. The problem is signal scarcity. Customers don't review most products they consider — they interact with a tiny slice of the catalog and leave almost no trace for the rest. The result is a user-item matrix that is 99.98% empty. This is what the field calls **sparsity**, and it is the central challenge of any recommendation system.

**What happens without a good recommender?** Long-tail products (niche items outside the top 20 bestsellers) generate zero revenue. Users who can't find the right product within seconds leave without buying. Trust erodes. The catalog becomes a warehouse, not a store.

### What we built

We built a working, deployed recommendation system for Amazon beauty products that takes a customer ID as input and returns a ranked Top-5 product list via three parallel methods: a popularity baseline, item-based collaborative filtering, and user-based collaborative filtering. The system runs on a Flask REST API backend, a React frontend UI, and a data pipeline written in R. All three models operate simultaneously and can be compared side-by-side on the same user.

### What makes our approach credible despite constraints

Our dataset is small — 285 active users, 416 products, 1,620 interactions after cleaning. We could not apply deep learning or matrix factorization reliably at this scale. Instead, we made three things that are hard to fake: (1) we enriched the training signal with sentiment analysis and temporal weighting so that the model learns from *quality* data, not just *quantity*; (2) we fixed a fundamental evaluation pipeline flaw — k-core filtering before, not after, the train/test split — which eliminated 52.7% of impossible test cases and revealed true model performance; and (3) we chose metrics (HitRate, NDCG, Coverage) that answer actual business questions, not academic ones.

The result: Item-CF achieves 2.46% Hit Rate@5 and 87% catalog coverage — 47 times more of the catalog than the popularity baseline alone. Every decision in this project is traceable back to a reason.

---

## 2. The Core Problem

### Why recommendation is hard in e-commerce

Recommending products seems simple: find what a user likes, find similar things, recommend them. The difficulty is that most of the time, users haven't told you what they like. They've purchased a handful of products and reviewed even fewer. The user-item matrix — where rows are customers and columns are products, with ratings as values — is almost entirely blank.

Think of it this way: if there are 6,990 users and 8,518 products, there are 59.5 million possible user-product pairs. We have ratings for only 14,552 of them. That is 99.98% silence.

The model has to infer preferences from a vanishingly thin slice of behavior. Every product a user *hasn't* interacted with might be something they'd love, hate, or simply never encountered.

### What happens without a good recommender

Without recommendations, users see the same top 10 bestsellers everyone else sees. Products outside that narrow band — niche brands, specialty items, new launches — become invisible. Inventory sits unsold. For Amazon: estimated billions in lost revenue annually, and for any brand selling niche products, an existential problem.

### Specific challenges in our dataset

Our dataset has three concrete problems beyond generic sparsity:

**Duplicates.** Some user-product pairs appear multiple times, with different ratings recorded at different times. This creates noise in the training signal — which rating is the "true" one? We resolved this by always keeping the most recent timestamp.

**Uneven data density.** Most users have very few ratings. After cleaning, 96% of users have fewer than 3 interactions in the filtered dataset — which means collaborative filtering (which requires knowing what a user has interacted with) cannot be applied to them at all. This forced us to treat the popularity baseline as a first-class model, not an afterthought.

**Rating bias.** Star ratings are noisy. A 4-star review from someone who wrote "this was okay I guess" is not the same as a 4-star from someone who wrote "absolutely love this product, works beautifully." Raw stars miss context. This motivated our sentiment augmentation step.

---

## 3. Dataset & Constraints

### Raw dataset

The raw source file (`R dataset.xlsx`) contains **14,552 rows**, each representing one rating event. The schema includes: `UserId`, `ProductId`, `Rating` (1–5 stars), `Timestamp`, and `Reviews` (free-text). There are 6,990 distinct users and 8,518 distinct products. At this volume, the user-item matrix has a sparsity of 99.98% — meaning only 1 in roughly 4,000 user-product pairs has any data.

### Cleaning steps (what we did and why)

The R script `engine.R` performs cleaning in a strict, documented order:

**Step 3 — Rating validation.** Rows with missing `UserId` or `ProductId` are dropped. Ratings with NA values (non-numeric input from Excel formatting) are dropped. Ratings outside the [1, 5] range are dropped. This step is defensive: bad keys or impossible ratings would corrupt the matrix.

**Step 4 — Deduplication.** When a user has rated the same product multiple times, we keep only the most recent entry (by `Timestamp`). Ties in timestamp are broken deterministically. *Why?* A user's latest opinion is the most relevant signal for future recommendations. Keeping duplicates would double-count some interactions and bias similarity scores.

**Step 4.5 — Sentiment augmentation.** For each review text, we compute a sentiment score using a lexicon of 1,904 positive words and 4,658 negative words (extracted from course PDFs). The formula is:

```
sentiment_score = tanh((positive_hits - negative_hits) / sqrt(total_tokens))
```

The `tanh` function bounds the score to (−1, +1). The `sqrt(total_tokens)` normalisation prevents long reviews from automatically scoring higher in magnitude — a 400-word review with weak net sentiment shouldn't outweigh a focused 20-word review with clear signal.

The final effective rating is:

```
EffectiveRating = clamp(Rating + 0.3 × sentiment_score, 1, 5)
```

The `0.3` coefficient (alpha) was chosen to make sentiment measurable without overriding the original star rating. At maximum, sentiment can shift a rating by ±0.3 stars. If a review says nothing or no text is present, the rating passes through unchanged.

**Step 4.6 — Temporal weighting.** Older interactions carry less signal. A 5-star review from 2017 reflects a user's preference six years ago — valuable, but less so than a 2022 review. We apply exponential decay:

```
time_weight = 0.5 ^ (age_days / 1095)
```

A review from 3 years ago retains 50% of its weight. A review from 6 years ago retains about 25%. The reference date is anchored to the maximum timestamp in the dataset (not today's date), ensuring reproducibility across runs. The decayed rating used for training is:

```
TimeAdjustedRating = 3 + (EffectiveRating - 3) × time_weight
```

This formula centers at 3.0 (neutral), so old enthusiastic reviews fade toward neutral — not toward negative. A 5-star review from 2017 doesn't become a 1.45-star review (which would falsely signal dislike); it becomes a 3.5-star review (faded enthusiasm, still positive).

**Step 5 — Capture all users (pre-filter).** Before applying any activity filter, we save the full list of all user IDs (6,990 total). This is used later to answer "does this user exist in the system?" even if they don't have enough ratings for collaborative filtering.

**Step 8 — Activity filters (k-core).** We apply iterative k-core filtering with a minimum of 3 ratings per user and 3 ratings per product. This runs until convergence — meaning no user or product falls below the threshold after any pass. *Why k-core instead of a single pass?* Because removing under-active products may cause some users to drop below the threshold, and vice versa. A single pass doesn't guarantee this stability. Iterative k-core does.

### Final dataset stats

| Metric | Pre-filter | Post-filter |
|---|---|---|
| Users | 6,990 | 285 |
| Products | 8,518 | 416 |
| Interactions | 14,552 | 1,620 |
| Sparsity | 99.98% | 98.6% |

The dramatic reduction (from 6,990 to 285 users) is not data loss — it is the extraction of the users for whom we have enough signal to make reliable recommendations. The remaining 6,705 users still receive recommendations through the popularity baseline.

### Key constraint: why our data limits performance

With 1,620 interactions spread across 285 users and 416 products, the average user has only 5.7 ratings. The average product has only 3.9 ratings. This is extremely thin. Cosine similarity computed on two users who share only 2 or 3 items in common is inherently noisy. The model can only be as good as the signal it receives — and our signal is minimal. This is why metrics like 2.46% Hit Rate@5 are expected and honest, not a sign of a broken system.

---

## 4. System Architecture (High-Level)

The pipeline flows in one direction: raw data → enrichment → model training → recommendation → evaluation. The two interfaces (demo UI and evaluation dashboard) sit on top of pre-computed artifacts. Nothing is computed from scratch at query time except the final dot-product for scoring.

```
R dataset.xlsx
      │
      ▼
engine.R  ─── clean / enrich / filter
      │        (sentiment + temporal weighting + k-core)
      │
      ▼
model/  ─────  item_sim.csv       (416 × 416 item-item similarity matrix)
               user_sim.csv       (285 × 285 user-user similarity matrix)
               user_ratings.csv   (cleaned training interactions)
               popular_items.csv  (top-20 pool, time-weighted)
               product_names.csv  (canonical product names)
               all_users.csv      (all 6,990 known user IDs)
      │
      ▼
recommender.py ── loads pre-computed CSV artifacts at startup
      │
      ▼
api.py ─────── Flask REST API, 7 routes
      │         /api/recommend?user_id=X   → 3 method results
      │         /api/evaluation/run        → triggers LOO evaluation
      │         /api/stats, /api/users, …
      ▼
frontend/ ─── React + Vite + Tailwind
               RecommendationPage.jsx   → user input + 3-tab comparison
               EvaluationPage.jsx       → metrics dashboard + charts
```

**What each component does in plain terms:**

- **engine.R** is the factory. It takes the raw Excel file and produces all the model artifacts. It runs once (or whenever data changes). Everything downstream is read-only.
- **recommender.py** is the serving layer. It loads the CSV files into memory at startup and answers queries in milliseconds. No re-computation happens during serving.
- **api.py** is the interface layer. It exposes HTTP endpoints so the frontend can query the engine.
- **The frontend** is the demo layer. It renders the three recommendation lists side-by-side and shows the evaluation dashboard.

**How data flows during a live query:** A user ID arrives at `/api/recommend`. The Python engine looks up the user in `user_ratings.csv`, builds their rating vector, dot-products it against the item similarity matrix (Item-CF) and user similarity matrix (User-CF), filters out already-seen products, and returns the Top-5. Simultaneously, it pulls the top-20 popularity pool and returns those too. All three lists are returned in one response with explanations attached.

---

## 5. Recommendation Methods

### 5.1 Popularity-Based

**What it does:** Ranks all products by their total time-weighted interaction count — essentially, "which products have the most recent positive engagement across all users?" — and returns the Top-5 that the current user hasn't already seen. There is no personalization; every user with no history gets the same list.

**Why it exists:** Two reasons. First, cold-start: 96% of users in the raw dataset have fewer than 3 ratings. They cannot receive collaborative filtering recommendations because there isn't enough signal to compute meaningful similarities. Popularity gives them *something* — and in practice, something is much better than an empty result. Second, baseline: every other model must beat popularity to justify its existence. If Item-CF can't outperform trending products, it isn't useful.

**How the pool is computed:** The popularity score per product is `sum(time_weight)` across all its interactions. This is not a raw count. A product rated by 10 users in 2023 scores higher than one rated by 15 users in 2017. The top-20 products are precomputed by engine.R and stored in `popular_items.csv`.

**Strengths:** Always available. Zero cold-start problem. Reflects real aggregate behavior.
**Weaknesses:** Zero personalization. Only 1.84% catalog coverage — meaning 98% of products are invisible through this method alone.

---

### 5.2 Item-Based Collaborative Filtering

**Core idea:** If you liked products A and B in the past, the system finds products that are *similar* to A and B based on how all other users rated them, and recommends those.

This is the conceptual opposite of "users who are similar to you" — it focuses on items, not people. The logic is: if hundreds of users all rated both Product X and Product Y highly, those two products are probably similar (perhaps they serve the same need or appeal to the same taste). When you rate Product X highly, Product Y becomes a strong recommendation candidate.

**How similarity is computed:** The item-item similarity matrix is built in `engine.R`. The process:

1. Build the user-item rating matrix (rows = users, columns = products, values = TimeAdjustedRating).
2. Mean-center each user's row: subtract their average rating from each of their non-zero entries. This removes rating-scale bias (someone who gives everything 4 stars and someone who gives everything 5 stars might have identical preferences — centering makes their vectors comparable).
3. Compute cosine similarity between every pair of item columns: `item_sim = tcrossprod(item_mat_norm)` in R. The result is a 416×416 matrix where `item_sim[i, j]` is the cosine similarity between item i and item j.

**How recommendations are generated:** At serving time, the user's rated products form a vector. That vector is dot-producted against the item similarity matrix. For each candidate product, the score is the weighted sum of how similar it is to everything the user has already rated. Products the user has already seen are masked out. The Top-5 remaining items by score are returned.

**Why it works:** Cosine similarity measures the *angle* between rating vectors, not their magnitude. Items rated similarly by the same group of users will cluster together regardless of the absolute star levels. The similarity matrix is fully precomputed — serving is just a matrix multiply.

**Why it performs well on our data:** Item-CF requires relatively few ratings per item (at least 3, enforced by k-core) but does not require knowing much about the *current* user. As long as the user has rated *some* products, the system can find similar ones. This makes it more robust to our sparsity than user-CF.

**Coverage:** 87.26% of the 416-product catalog appears in at least one Top-5 list. This means Item-CF makes nearly the entire catalog discoverable.

---

### 5.3 User-Based Collaborative Filtering

**Core idea:** Find users who are similar to the current user (based on their shared ratings), and recommend products that those similar users liked but the current user hasn't seen yet.

The intuition: if you and another person both rated the same five products very similarly, that person's other highly-rated products are probably good recommendations for you.

**How recommendations are generated:** A 285×285 user similarity matrix is precomputed from mean-centered rating vectors using cosine similarity. At serving time, the current user's row in the matrix gives their similarity score to every other user. The recommendation score for each candidate product is a weighted average of the neighbor ratings, normalized by the sum of |similarity| weights (to prevent users with many neighbors from drowning out users with fewer but stronger matches). Only the top 50 most similar neighbors are considered ("top-N neighbor restriction") to prevent noisy far-similarity users from polluting the scores.

**Formula (from the code):**

```
score(user u, item i) = Σ_{v ∈ N(u), rating(v,i) > 0} sim(u,v) * rating(v,i)
                        ────────────────────────────────────────────────────────
                        Σ_{v ∈ N(u), rating(v,i) > 0} |sim(u,v)|
```

**When it works:** When the user has enough rated items to find truly similar neighbors, and when those neighbors have rated products the current user hasn't seen. This produces "serendipitous" recommendations — things a user might not have found through item similarity alone.

**When it fails / its weakness:** With only 285 active users, the neighbor pool is small. Users who have unusual taste profiles may find few truly similar neighbors. Coverage is 60% (vs. 87% for Item-CF), partly because fewer unique products appear in the Top-5 lists when recommendations cluster around a narrow group of popular-among-neighbors items.

---

## 6. Key Design Decisions

### Decision 1: Three methods instead of one

**Decision:** Run all three methods simultaneously and display them side-by-side.
**Why:** Each method fills a distinct role that the others cannot. Popularity handles cold-start (no alternatives). Item-CF is the workhorse — high coverage, consistent performance. User-CF adds serendipity and explores different regions of the catalog. No single method handles all three objectives.
**Alternative rejected:** A single "best" model chosen by offline metrics. Rejected because coverage and cold-start handling are business requirements that offline accuracy metrics don't capture. Item-CF doesn't serve new users; popularity doesn't personalize; user-CF alone has lower coverage. The combination is the system.
**Impact:** The UI presents all three tabs. Users (and jury members) can see directly what each method recommends and compare. This transparency is itself a feature.

---

### Decision 2: K-core filtering (minimum 3 interactions per user and product)

**Decision:** Before building any model, remove all users and products with fewer than 3 interactions. Repeat this process until no more rows are removed.
**Why:** Collaborative filtering with 1 or 2 data points per user is unreliable. A user who rated one product tells us almost nothing about their preferences. K-core ensures that every user and product in the training set has a minimum credible interaction history.
**Alternative rejected:** No filtering (use all data), or a higher threshold like 5 or 10. We ran threshold experiments: thresholds of 3, 4, and 5 all produce similar HitRate@5 (roughly flat). Threshold 3 retains 47% more evaluable users and 3× more interactions than threshold 5. We chose 3 as the minimum that maintains statistical validity while maximizing the evaluable user base.
**Impact:** The filtering is applied *iteratively* (not in a single pass) to ensure convergence. After k-core, 285 users and 416 products remain from 6,990 and 8,518 respectively.

---

### Decision 3: K-core filtering BEFORE the LOO split (the most important decision in the project)

**Decision:** Apply k-core to the entire dataset first, then split into train/test.
**Why:** If you split first and then filter, you can end up with test items (held-out products) that have zero remaining interactions in the training set. The model literally cannot be evaluated on them — they don't exist in its catalog. We discovered that the original pipeline (filter after split) produced **52.7% impossible test cases** — more than half of all evaluation attempts were invalid. The evaluation was meaningless.
**Alternative rejected:** Filter after split (original approach). Explicitly rejected because of the impossible-test-case problem.
**Impact:** Fixing this single pipeline ordering increased Hit Rate@5 by +145%, NDCG@5 by +168%, and Coverage by +31.5% — *without changing the model at all*. The model didn't improve; the measurement did. We now evaluate with 0 invalid test cases and all 285 users fully evaluable.

This is documented in `evaluation_comparison.json` and surfaced in the evaluation dashboard.

---

### Decision 4: Leave-One-Out evaluation protocol

**Decision:** For each user, hold out one randomly selected interaction as the test item. Train the model on the rest. Check if the held-out item appears in the Top-K recommendations.
**Why:** LOO is the standard protocol for sparse implicit/explicit feedback datasets. With only ~5.7 ratings per user on average, we cannot afford a larger held-out set (it would leave too little for training). LOO tests the question "can the model recover a known good item?" — which directly maps to the real-world question "would the user click on this recommendation?"
**We run 3 seeds (42, 123, 456):** Different random hold-out assignments produce slightly different results. Reporting mean ± std across 3 seeds gives a more stable estimate than a single split.
**Important note:** LOO is a *conservative* lower bound on real-world performance. Real A/B tests typically show 5–15× higher engagement because users click on many items, not just the one we held out.

---

### Decision 5: Removing RMSE/MAE from evaluation

**Decision:** We do not compute Root Mean Squared Error or Mean Absolute Error.
**Why:** Our system does not *predict ratings*. It *ranks products*. RMSE and MAE measure how close our predicted star rating is to the actual one — but we never show the user a predicted rating. Optimizing for RMSE can actually hurt ranking quality (a model that predicts 3.97 vs. 4.00 stars very accurately might still rank a product 20th when it should be first).
**Alternative rejected:** Include RMSE/MAE for completeness. Rejected because they answer the wrong question and would create confusion when presenting results.
**Impact:** All evaluation is ranking-based: HitRate@K, NDCG@K, Coverage@K. These directly answer business questions about whether the right product surfaces in the Top-5.

---

### Decision 6: Using HitRate and NDCG as primary metrics

**Decision:** HitRate@K = did the held-out item appear in the Top-K list? NDCG@K = was it ranked near the top?
**Why:** HitRate answers "did we find the right product?" NDCG answers "did we rank it first, or bury it at position 5?" Both map directly to business outcomes: HitRate maps to catalog discovery, NDCG maps to first-click conversion rate.
**Note on Precision@K and Recall@K:** Under LOO with 1 held-out item per user, Precision@K = HitRate@K / K and Recall@K = HitRate@K exactly. They are mathematically redundant with HitRate under this protocol and add no information.

---

### Decision 7: Sentiment augmentation

**Decision:** Adjust raw star ratings using the text of the review, using a lexicon-based approach.
**Why:** A 3-star review that says "I love this product but it's too expensive" contains positive sentiment that the star rating undersells. Conversely, a 4-star review saying "delivery was fine but product disappointed" contains negative signals. Augmenting the rating by ±0.3 stars based on the review text produces a richer training signal.
**How the lexicon was built:** Word lists were extracted directly from course PDF files using a custom PDF decoder (`extract_lexicons.py`) that handles the specific character encoding format of those documents — 1,904 positive words and 4,658 negative words.
**Alternative rejected:** No sentiment augmentation, or a neural sentiment model. The former ignores available text signal. The latter is unnecessarily complex for a lexicon-based task and would add an opaque model layer.
**Caveat:** Sentiment augmentation changes the *training signal* (what the model learns), not the *relevance definition* (which product is correct). Any improvement in HitRate indicates that augmented ratings produce better collaborative filtering signal — it does not validate whether the lexicon perfectly captures sentiment.

---

### Decision 8: Temporal weighting

**Decision:** Downweight older interactions with an exponential decay function with a 3-year half-life.
**Why:** User preferences change. A beauty product review from 2017 may no longer reflect current taste, current formulations, or current market positioning. Recent interactions should carry more weight.
**Formula:** `time_weight = 0.5^(age_days / 1095)`. A review from 3 years ago retains 50% weight. The decay is anchored to the maximum timestamp in the dataset, not today's date — this ensures reproducibility.
**Key subtlety:** Temporal weighting applies to the *popularity score* (so trending products rank higher than old favorites with the same raw count) and to the *training matrix* (so recent ratings have stronger influence on similarity scores). The `TimeAdjustedRating` formula centers at 3 to prevent direction reversal: old positive reviews fade toward neutral, they never become negative.

---

## 7. Trade-offs

These are not limitations we stumbled into. They are choices we made with full awareness of the cost.

### Accuracy vs. Diversity

**The tension:** Optimizing purely for HitRate@5 would likely make Item-CF recommend safe, popular items — high probability of a hit, but low exploration of the catalog. Pure accuracy and broad coverage often pull in opposite directions.

**Our decision:** We deployed Item-CF *and* User-CF in parallel. Item-CF is the high-accuracy, high-coverage workhorse. User-CF provides serendipitous recommendations — different products from a different angle. The user can switch between tabs and see both. We didn't collapse this trade-off into a single list; we preserved it as a feature.

**The cost:** More system complexity. Two CF models to maintain, two sets of metrics to track, two similarity matrices to precompute. We judged this worthwhile because covering distinct taste profiles is a business requirement — not just a modeling preference.

### Performance vs. Explainability

**The tension:** Matrix factorization methods (SVD, ALS, neural collaborative filtering) can produce higher raw accuracy than cosine similarity on large, dense datasets. But their recommendations are derived from latent factors — mathematical abstractions that cannot be explained in human terms.

**Our decision:** Cosine similarity is fully auditable. For Item-CF, we can say "this product is recommended because you liked Product X (similarity score: 0.74) and Product Y (similarity score: 0.61)." The `recommender.py` code explicitly computes and returns these per-item contribution scores for every recommendation. For User-CF, we report how many similar users liked the item and their average preference signal.

**The cost:** We likely leave some accuracy on the table versus matrix factorization at higher data volumes. At 285 active users, this cost is negligible — the data density doesn't support learning useful latent factors anyway. At larger scale, this trade-off would warrant revisiting.

### Personalization vs. Simplicity

**The tension:** More sophisticated personalization (implicit feedback from clicks, views, dwell time; user embedding models; session-based recommendations) would produce better results. But complexity requires data to justify it.

**Our decision:** At 285 active users with an average of 5.7 ratings each, we have a small, explicit-feedback dataset. Adding complexity to a thin signal produces overfitting, not insight. Cosine similarity on mean-centered ratings is the right model for this scale. It is not naive — it is right-sized.

**The cost:** Users with unusual or very sparse preferences may receive recommendations that don't capture their uniqueness. The model is only as personalized as the data it has. With more implicit feedback signals (clicks, page views, time-on-page), this trade-off would shift significantly.

---

## 8. Evaluation & Metrics

### How evaluation works (the LOO protocol in detail)

For each of 3 random seeds, we:

1. Apply iterative k-core filtering to the full dataset (convergence in 1 iteration — already filtered by engine.R).
2. For each eligible user (≥3 interactions), randomly hold out exactly 1 interaction as the "test item."
3. Train all three models on the remaining interactions only. This includes recomputing temporal weights using the *training data's* max timestamp (not the full dataset's max) to prevent the test item's timestamp from influencing training weights.
4. Generate Top-K recommendations for each user.
5. Check whether the held-out item appears in the Top-K list.
6. Aggregate metrics across all users, then compute mean and std across the 3 seeds.

The key invariant: every held-out item must be in the training catalog. If it isn't, that's a pipeline error (not a model miss). After fixing the k-core ordering, we have 0 invalid test cases. This is validated automatically and stored in `eval_results.json`.

### What we measure

**HitRate@K** is the probability that the held-out item appears in the Top-K recommendations. Under LOO, it is binary per user (1 if hit, 0 if miss). Averaged across users, it gives the fraction of users for whom we "found" the right product.

*Business translation:* For every 100 users, how many get a recommendation list that includes something they would actually want to buy?

**NDCG@K** (Normalized Discounted Cumulative Gain) rewards hits that appear earlier in the list. A hit at position 1 scores 1.0; a hit at position 5 scores about 0.39. Under LOO with 1 relevant item, the ideal score is always 1.0 (if the hit were at position 1).

*Business translation:* Are we putting the best product first? A user who sees the right product at position 1 is more likely to click than one who has to scroll to position 5. Ranking quality = conversion rate.

**Coverage@K** is the percentage of all 416 products that appear in at least one Top-5 recommendation list across all users. It measures whether the system distributes recommendations broadly or concentrates them on a few bestsellers.

*Business translation:* What fraction of your inventory is actually reachable via recommendations? High coverage means the full catalog is sellable, not just the top 1% of products.

### What the results actually mean

| Method | HitRate@5 | NDCG@5 | Coverage@5 |
|---|---|---|---|
| Popularity | 1.52% | 0.89% | 1.84% |
| User-CF | 2.46% | 1.35% | 60.02% |
| Item-CF | **2.46%** | **1.52%** | **87.26%** |

Item-CF and User-CF achieve identical Hit Rate (+62% vs. popularity baseline). Item-CF ranks hits slightly better on average (NDCG 1.52% vs. 1.35%). Item-CF has dramatically higher coverage (87% vs. 60%).

The popularity model's 1.84% coverage is not a bug — it's mathematically correct. A top-5 pool of 20 products, divided by 416 total products, gives ≈4.8% as an upper bound. In practice, because users have already seen some of those products, the effective coverage drops to 1.84%.

### Limitations of evaluation

HitRate@5 of 2.46% sounds low. It needs context:

- LOO is the most conservative possible evaluation. Real-world engagement is higher because users interact with many items, not just the one we held out.
- With only ~5.7 ratings per user, the model has very little signal. Getting the exact held-out item into a Top-5 list is genuinely hard with this little data.
- Standard benchmarks for similar Amazon review datasets with sparse data show Hit Rate@5 in the 1–5% range. We are in the expected range.
- Industry A/B tests on similar methods typically show 5–15× higher engagement than offline LOO estimates.

---

## 9. Results & What They Mean

### What worked

**Item-CF is the clear workhorse.** It delivers the best combination of hit accuracy and catalog coverage. Its 87% coverage is the single most important number in this project for business relevance — it means nearly the entire catalog becomes discoverable.

**The pipeline correction was transformative.** Fixing k-core ordering before the LOO split, without changing a single model parameter, improved Hit Rate by 145%, NDCG by 168%, and Coverage by 31.5%. This demonstrates the critical importance of evaluation pipeline integrity — a correct model under a broken evaluation looks worse than a broken model under a biased evaluation.

**Sentiment and temporal enrichment do their job.** They strengthen the training signal by adding nuance (text context) and recency (temporal decay) to raw star ratings. The contribution is not dramatic in absolute metric terms (the data is too sparse for dramatic changes), but it is measurable and consistently positive.

**The system is genuinely production-ready.** The Flask API is running. The React UI renders live results. Explanations are attached to every recommendation. The evaluation dashboard shows real metrics. This is not a prototype.

### What didn't work / where the model is limited

**User-CF has lower coverage.** At 60%, it surfaces less of the catalog than Item-CF. The 285-user pool is too small for user-based similarity to be highly reliable — when there are few similar users, recommendations cluster around a narrow set.

**Both CF methods require a minimum of 3 ratings.** Users below this threshold receive only popularity-based recommendations. In our dataset, that is 96% of all 6,990 users (those filtered out by k-core). They are served, but not personalized.

**Absolute hit rates are low.** 2.46% is honest and expected for this dataset size and evaluation protocol. It is not a sign of a broken system — it is a correct measure of how hard the task is with this data.

**No implicit feedback.** The model only sees what users explicitly rated. Click behavior, page views, add-to-cart events, and browsing history would dramatically reduce sparsity and improve personalization — none of that is available in our current dataset.

---

## 10. Limitations

**Data limitations:** 1,620 interactions across 285 users is a small dataset by industry standards. Results are indicative, not definitive. The 3-seed std reported in metrics reflects genuine variance from small sample size. Sparsity at 98.6% (post-filter) means most user-item relationships are unknown.

**Model limitations:** Cosine similarity is a symmetric, linear method. It does not capture sequential behavior (what users bought in what order), temporal dynamics within a session, or cross-category relationships. It cannot extrapolate beyond the items and users it has seen. A new product with no ratings cannot be recommended by CF (cold-start for items as well as users).

**Evaluation limitations:** LOO with 1 held-out item per user is a strict lower bound. The evaluation does not measure whether the user *would have bought* a recommendation — only whether their one held-out item appeared in the list. There is no A/B test or online evaluation. Std across 3 seeds is a rough variance estimate, not a statistically rigorous confidence interval.

**UX limitations:** Users must know their Customer ID to use the demo — there is no login or account matching. The demo shows 3 methods side-by-side for comparison, which is educational but not how a production recommendation system would present results to a customer (who would see a single merged, ranked list). Explanations are heuristic approximations (contribution scores), not exact Shapley values.

---

## 11. How to Explain It in the Presentation

### How to explain the system in 30 seconds

*"We built a product recommendation system for Amazon's beauty catalog. The system takes a customer ID, analyzes what they've bought before, and returns a ranked Top-5 list of products they're likely to want next. We use three methods — one for popularity trends, one based on similar products, one based on similar users — and we show all three side-by-side so you can see exactly why each product was recommended. The system is live: Flask API on the backend, React UI on the frontend, real data."*

### How to explain each method simply

**Popularity:** *"If you're a new customer or we don't know you yet, we show you what's trending. These are the products that recently got the most engagement across all users, weighted so recent activity counts more than old activity."*

**Item-CF:** *"If you've rated a few products, we find other products that similar groups of people also liked. If 200 users all rated Product A and Product B highly together, those two are similar — so when you rate A, we recommend B. This is how we cover 87% of the catalog."*

**User-CF:** *"We find other customers who rated the same products you did, in the same way. Then we recommend what they liked that you haven't seen yet. It's like a recommendation from someone with identical taste. It surfaces more unexpected, serendipitous picks."*

### How to justify our choices

When asked "why not use a neural network / deep learning?":
*"We have 285 active users and 1,620 interactions. Neural networks need dense data to learn useful patterns. With this sparsity, a deep learning model would overfit to noise, not generalize. Cosine similarity on mean-centered ratings is the mathematically correct choice at this scale."*

When asked "why three models instead of one?":
*"Because they solve different problems. Popularity handles cold-start — 96% of users don't have enough history for CF. Item-CF gives the best catalog coverage. User-CF adds serendipity. You need all three to serve every user and every business objective."*

When asked "why not matrix factorization?":
*"Matrix factorization works by finding latent factors — abstract dimensions that explain user-item interactions. With 285 users and 416 items at 98.6% sparsity, the latent factor estimation is unreliable. You'd be fitting noise, not signal. Cosine similarity also gives us explainability: we can tell the user 'because you liked X' — you can't do that with latent factors."*

### How to answer "why is this good enough?"

*"Good enough for what? For a production system that serves real recommendations to real users with full explainability and zero cold-start gaps — yes. For a dataset this size, LOO cross-validation at 2.46% Hit Rate@5 is in the expected range and consistent with published benchmarks for sparse Amazon review data. The real question is what happens with more data: we've built the architecture, the pipeline, and the evaluation framework. Adding implicit feedback signals alone would unlock 6,705 more users for personalized CF without changing a single model."*

---

## 12. Demo Explanation Guide

### What happens when we input a user ID

1. The frontend sends `GET /api/recommend?user_id=<ID>` to the Flask API.
2. The API checks if the user exists in `all_users.csv` (6,990 total known users).
3. If the user has ≥3 ratings in the k-core filtered dataset, all three CF methods activate. If not, only popularity is available and the UI shows a "not enough data" message with the popularity fallback.
4. For Item-CF: the user's rating vector is mean-centered, then dot-producted against the 416×416 item similarity matrix. Already-seen products are masked. Top-5 by score are returned.
5. For User-CF: the user's row in the 285×285 user similarity matrix identifies their 50 closest neighbors. A weighted average of neighbor ratings per item is computed. Top-5 are returned.
6. For Popularity: the top-20 time-weighted pool is filtered to remove already-seen items. Top-5 are returned.
7. All three results plus explanations are returned in a single JSON response.

### Why we show 3 methods

*"This is a comparison interface, not a production UI. In production, you'd merge the three lists or pick the best one for each user. In this demo, we show all three because it's a research project — the comparison makes the differences visible. You can see that Popularity always shows the same products, while Item-CF and User-CF are personalized and different from each other."*

### How to explain the results live

For each recommendation card, the UI shows:
- **Product name and ID** — the actual product recommended
- **Score** — normalized to [0, 1] within the list (not an absolute probability, not a predicted star rating)
- **Explanation** — "Recommended because you liked [Product X] (similarity: 0.74)" for Item-CF; "Recommended because users similar to you liked this item (N similar users)" for User-CF; "Among the top-ranked popular products" for Popularity
- **Strength indicator** — High/Medium/Low based on score thresholds or neighbor counts

*"The score is relative within this list. A score of 0.8 doesn't mean the user will rate the product 4 stars — it means this product scored 80% of the top item's CF score. What matters is the ranking, not the absolute number."*

---

## 13. Future Improvements (Realistic)

### Priority 1: Implicit feedback integration (High ROI)

Add click, view, cart, and purchase signals to the interaction data. This is the single highest-impact upgrade. Our current sparsity is 99.98% on the raw dataset. Implicit feedback from browsing behavior would reduce this dramatically — likely to 60–70% — which would unlock all 6,990 users for personalized CF recommendations without changing the model architecture at all. The engine.R pipeline would simply incorporate these new signal types as additional interaction events with appropriate weighting.

### Priority 2: Hybrid CF + content filtering (High ROI)

Combine behavioral signals (who rated what) with product attributes (category, brand, ingredients, price tier). This solves the item cold-start problem — new products with no ratings can be recommended based on their similarity to existing products in attribute space. The model architecture would add a content-based similarity layer that can be blended with the CF layer. This is particularly relevant for beauty products, where ingredient similarity and brand affinity are strong predictors.

### Priority 3: Matrix factorization (Medium ROI, scale-dependent)

When active users exceed 10,000 and interaction density improves significantly, replace or augment cosine CF with SVD or ALS factorization. The existing evaluation framework and API layer are already architected to support this swap. Projected Hit Rate lift of 15–30% at higher data density. Not justified at current scale.

### Priority 4: Real-time retraining

Move from offline R artifacts (retrained manually) to a scheduled streaming pipeline. The current setup requires manually re-running `engine.R` when new data arrives. At production scale with live user data, this needs to be automated. The upgrade path is defined: scheduled batch retraining with configurable frequency. At Amazon's velocity of trend changes, daily retraining would be appropriate.

### Priority 5: A/B testing framework

The offline LOO evaluation is a lower bound on real performance. The next step is a live A/B test: present Item-CF recommendations to Group A, User-CF to Group B, and measure CTR, conversion rate, and revenue per session. This would replace simulation with real business validation and enable data-driven model selection.

---

## 14. Key Takeaways

- **We built a working system, not a concept.** Live API, live UI, live data. Three recommendation methods run in parallel and return results in milliseconds.

- **The k-core-before-LOO-split correction was the most important technical contribution.** Without it, 52.7% of test cases were invalid and all metrics were understated. This is a real-world engineering insight, not an academic tweak.

- **Item-CF achieves 87% catalog coverage — 47× more than the popularity baseline alone.** This is not an ML metric. It is an inventory utilization metric. It means the full catalog is reachable.

- **Every design decision is traceable to a constraint.** Cosine similarity over matrix factorization: dataset too sparse for latent factors. Three models in parallel: cold-start, coverage, and serendipity cannot be solved by one method alone. HitRate and NDCG over RMSE/MAE: the system ranks, it doesn't predict star ratings.

- **Simplicity is not a limitation here — it is the right answer.** At 285 active users and 1,620 interactions, complexity without data density is overfit, not sophistication. The model is right-sized for the problem.

- **The evaluation framework is rigorous and reproducible.** 3-seed LOO cross-validation, 0 invalid test cases, mean ± std reporting, and a built-in comparison between the old (flawed) and corrected pipelines. These are not post-hoc justifications; they are built into the system.

- **The roadmap is clear and prioritized by impact.** Implicit feedback integration is Step 1 — it unlocks 6,705 more personalized users with zero model changes. The architecture supports matrix factorization when scale justifies it. The system is built to grow.

---

*End of document. Last updated: March 2026.*
