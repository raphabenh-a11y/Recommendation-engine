#!/usr/bin/env Rscript
# engine.R — Build recommendation model artifacts from the R pipeline.
#
# Implements the full algorithm from recommender.Rmd:
#   1. Load & clean data
#   2. Popularity baseline (full dataset)
#   3. Filter active users (>=3 ratings) AND active products (>=3 ratings)
#   4. Average duplicate user-product ratings
#   5. Build user-item matrix
#   6. Compute item-item cosine similarity via tcrossprod(item_mat_norm)
#   7. Save all artifacts to model/
#
# Run with:  Rscript engine.R

suppressPackageStartupMessages({
  library(readxl)
  library(dplyr)
  library(tidyr)
})

cat("=== Building recommendation model (R engine) ===\n\n")

# ── 1. Load data ──────────────────────────────────────────────────────────────
script_dir <- dirname(normalizePath(commandArgs(trailingOnly = FALSE)[grep("--file=", commandArgs(trailingOnly = FALSE))[1]], mustWork = FALSE))
if (is.na(script_dir) || script_dir == "") script_dir <- getwd()

data_path <- file.path(script_dir, "R dataset.xlsx")
if (!file.exists(data_path)) stop("Cannot find 'R dataset.xlsx' next to engine.R")

cat("Loading data from:", data_path, "\n")
data <- read_excel(data_path)
cat("Dataset dimensions:", nrow(data), "rows x", ncol(data), "cols\n\n")

# ── 2. Clean types (from recommender.Rmd clean_data chunk) ────────────────────
data$Timestamp <- as.POSIXct(data$Timestamp, format = "%d/%m/%Y %H:%M:%S")
data$UserId    <- as.character(data$UserId)
data$ProductId <- as.character(data$ProductId)
data$Rating    <- as.numeric(data$Rating)

# Drop rows with missing keys
data <- data[!is.na(data$UserId) & !is.na(data$ProductId) & !is.na(data$Rating), ]

cat("After cleaning:\n")
cat("  Unique users:   ", length(unique(data$UserId)), "\n")
cat("  Unique products:", length(unique(data$ProductId)), "\n")
cat("  Total ratings:  ", nrow(data), "\n\n")

# ── 3. Capture all users BEFORE filtering (for user_exists check) ─────────────
all_users <- data.frame(UserId = unique(data$UserId), stringsAsFactors = FALSE)

# ── 4. Popularity baseline (full dataset, before filtering) ───────────────────
product_popularity <- data %>%
  group_by(ProductId) %>%
  summarise(
    product_name = dplyr::first(product_name),
    n            = n(),
    .groups      = "drop"
  ) %>%
  arrange(desc(n))

popular_items <- head(product_popularity, 20)
cat("Top 20 popular products (head shown):\n")
print(head(popular_items, 5) %>% select(ProductId, product_name, n))
cat("\n")

# ── 5. Filter active users (>=3) and active products (>=3) ────────────────────
# Exactly as in recommender.Rmd data_prep chunk
active_users <- data %>%
  count(UserId) %>%
  filter(n >= 3) %>%
  pull(UserId)

active_products <- data %>%
  count(ProductId) %>%
  filter(n >= 3) %>%
  pull(ProductId)

data_filtered <- data %>%
  filter(UserId %in% active_users, ProductId %in% active_products)

cat("After filtering (>=3 ratings for both users and products):\n")
cat("  Users:   ", length(unique(data_filtered$UserId)), "\n")
cat("  Products:", length(unique(data_filtered$ProductId)), "\n")
cat("  Ratings: ", nrow(data_filtered), "\n\n")

# Product name lookup (from filtered data)
product_names <- data_filtered %>%
  distinct(ProductId, product_name)

# ── 6. Build user-item matrix (average duplicate ratings) ─────────────────────
# Exactly as in recommender.Rmd user_item_matrix chunk
user_item_df <- data_filtered %>%
  select(UserId, ProductId, Rating) %>%
  group_by(UserId, ProductId) %>%
  summarise(Rating = mean(Rating), .groups = "drop")

# Save long-format ratings (used by Python for user vectors)
user_ratings_long <- user_item_df

user_item_wide <- user_item_df %>%
  pivot_wider(
    names_from  = ProductId,
    values_from = Rating,
    values_fill = 0
  )

user_ids_model <- user_item_wide$UserId
item_ids       <- colnames(user_item_wide)[-1]

R_matrix <- as.matrix(user_item_wide[, -1])
rownames(R_matrix) <- user_ids_model

cat("User-item matrix:", nrow(R_matrix), "users x", ncol(R_matrix), "products\n\n")

# ── 7. Item-item cosine similarity (from recommender.Rmd cosine_similarity) ───
item_matrix <- t(R_matrix)                            # items x users
item_norms  <- sqrt(rowSums(item_matrix^2))
item_norms[item_norms == 0] <- 1e-10                  # avoid div-by-zero
item_mat_norm   <- item_matrix / item_norms
item_sim_matrix <- tcrossprod(item_mat_norm)          # items x items

rownames(item_sim_matrix) <- item_ids
colnames(item_sim_matrix) <- item_ids

# Quick sanity check
cat("Self-similarity of first product:", round(item_sim_matrix[1, 1], 4),
    "(should be ~1)\n\n")

# ── 7b. User-user cosine similarity ───────────────────────────────────────────
# Symmetric counterpart to item-CF: normalise user rows of R_matrix, then
# tcrossprod gives cosine similarity between every pair of active users.
user_norms <- sqrt(rowSums(R_matrix^2))
user_norms[user_norms == 0] <- 1e-10          # avoid div-by-zero for zero-rating users
user_mat_norm   <- R_matrix / user_norms       # users × items, L2-normalised rows
user_sim_matrix <- tcrossprod(user_mat_norm)   # users × users cosine similarity

rownames(user_sim_matrix) <- user_ids_model
colnames(user_sim_matrix) <- user_ids_model

cat("Self-similarity of first user:", round(user_sim_matrix[1, 1], 4),
    "(should be ~1)\n\n")

# ── 8. Save artifacts ─────────────────────────────────────────────────────────
model_dir <- file.path(script_dir, "model")
dir.create(model_dir, showWarnings = FALSE, recursive = TRUE)

write.csv(item_sim_matrix,  file.path(model_dir, "item_sim.csv"))
write.csv(user_sim_matrix,  file.path(model_dir, "user_sim.csv"))
write.csv(user_ratings_long, file.path(model_dir, "user_ratings.csv"),  row.names = FALSE)
write.csv(popular_items,     file.path(model_dir, "popular_items.csv"), row.names = FALSE)
write.csv(product_names,     file.path(model_dir, "product_names.csv"), row.names = FALSE)
write.csv(all_users,         file.path(model_dir, "all_users.csv"),     row.names = FALSE)

cat("Artifacts saved to:", model_dir, "\n")
cat("  item_sim.csv       —", ncol(item_sim_matrix), "x", nrow(item_sim_matrix), "item similarity matrix\n")
cat("  user_sim.csv       —", ncol(user_sim_matrix), "x", nrow(user_sim_matrix), "user similarity matrix\n")
cat("  user_ratings.csv   —", nrow(user_ratings_long), "user-product ratings\n")
cat("  popular_items.csv  —", nrow(popular_items), "popular products\n")
cat("  product_names.csv  —", nrow(product_names), "product name mappings\n")
cat("  all_users.csv      —", nrow(all_users), "user IDs\n\n")
cat("=== R model build complete ===\n")
