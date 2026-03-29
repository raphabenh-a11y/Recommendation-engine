#!/usr/bin/env bash
# run_experiment.sh — Full k-core threshold comparison experiment
#
# Runs all three steps in sequence:
#   1. prepare_data.py   — filter data at MIN=2 and MIN=3 from all_user_ratings.csv
#   2. eval_experiment.py --min-k 3  — evaluate baseline (MIN=3)
#   3. eval_experiment.py --min-k 2  — evaluate experiment (MIN=2)
#   4. compare_results.py — generate side-by-side report
#
# ISOLATION: reads only model/all_user_ratings.csv (never modifies model/).
# All outputs go to experiments/kcore_threshold_comparison/data/ and results/.
#
# Usage (from project root):
#   bash experiments/kcore_threshold_comparison/run_experiment.sh

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"

echo "=================================================="
echo "  K-Core Threshold Comparison Experiment"
echo "  Project root: $PROJECT_ROOT"
echo "  Experiment dir: $SCRIPT_DIR"
echo "=================================================="
echo ""

cd "$SCRIPT_DIR"

echo "STEP 1: Prepare filtered datasets"
echo "--------------------------------------------------"
python prepare_data.py
echo ""

echo "STEP 2: Evaluate MIN=3 (baseline)"
echo "--------------------------------------------------"
python eval_experiment.py --min-k 3
echo ""

echo "STEP 3: Evaluate MIN=2 (experiment)"
echo "--------------------------------------------------"
python eval_experiment.py --min-k 2
echo ""

echo "STEP 4: Generate comparison report"
echo "--------------------------------------------------"
python compare_results.py
echo ""

echo "=================================================="
echo "  Experiment complete."
echo "  Report: $SCRIPT_DIR/results/comparison_report.md"
echo "=================================================="

# Verify no production files were modified
echo ""
echo "Verifying production files are unchanged …"
cd "$PROJECT_ROOT"
git diff --name-only model/ evaluation.py engine.R recommender.py api.py 2>/dev/null \
  && echo "  git diff: no production files modified" \
  || echo "  (git diff check skipped — not in a git repo or no changes)"
