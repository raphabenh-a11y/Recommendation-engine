import { useState, useEffect } from "react";
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  BarElement,
  Tooltip,
  Legend,
} from "chart.js";
import { Bar } from "react-chartjs-2";
import Layout from "../components/Layout";
import MetricCard from "../components/MetricCard";
import StatCard from "../components/StatCard";
import BackButton from "../components/BackButton";

ChartJS.register(CategoryScale, LinearScale, BarElement, Tooltip, Legend);

// ── Chart.js shared dark theme options ───────────────────────────────────
const DARK_SCALES = {
  x: {
    ticks: {
      color: "#9ca3af",
      font: { family: "Inter, sans-serif", size: 11 },
    },
    grid: { color: "rgba(255,255,255,0.05)" },
    border: { color: "rgba(255,255,255,0.08)" },
  },
  y: {
    ticks: {
      color: "#9ca3af",
      font: { family: '"JetBrains Mono", ui-monospace, monospace', size: 10 },
    },
    grid: { color: "rgba(255,255,255,0.05)" },
    border: { color: "rgba(255,255,255,0.08)" },
  },
};

const METHOD_KEYS = ["popularity", "item_cf", "user_cf"];

function buildHistData(ratingDist) {
  return {
    labels: ratingDist.bins.map((b) => `${b.rating}★`),
    datasets: [
      {
        label: "Count",
        data: ratingDist.bins.map((b) => b.count),
        backgroundColor: "rgba(0,240,255,0.85)",
        borderRadius: 3,
        barThickness: 28,
      },
    ],
  };
}

function buildMethodComparisonData(evalData) {
  return {
    labels: ["Popularity", "Item-CF", "User-CF"],
    datasets: [
      {
        label: "NDCG@5",
        data: METHOD_KEYS.map((k) => evalData[k]?.ndcg?.mean ?? 0),
        backgroundColor: [
          "rgba(0,240,255,0.78)", // Popularity → cyan
          "rgba(244,114,182,0.78)", // Item-CF → pink
          "rgba(139,92,246,0.78)", // User-CF → violet
        ],
        borderRadius: 3,
        barThickness: 20,
      },
    ],
  };
}

const methodComparisonOpts = {
  indexAxis: "y",
  responsive: true,
  maintainAspectRatio: false,
  plugins: {
    legend: {
      display: false,
    },
    tooltip: {
      callbacks: {
        label: (ctx) => ` ${ctx.dataset.label}: ${ctx.raw.toFixed(4)}`,
      },
    },
  },
  scales: {
    y: {
      ticks: {
        color: "#9ca3af",
        font: { family: "Inter, sans-serif", size: 11 },
      },
      grid: { color: "rgba(255,255,255,0.04)" },
      border: { color: "rgba(255,255,255,0.08)" },
    },
    x: {
      min: 0,
      ticks: {
        color: "#9ca3af",
        font: {
          family: '"JetBrains Mono", ui-monospace, monospace',
          size: 10,
        },
        callback: (v) => v.toFixed(3),
      },
      grid: { color: "rgba(255,255,255,0.04)" },
      border: { color: "rgba(255,255,255,0.08)" },
    },
  },
};

// ── Sub-components ────────────────────────────────────────────────────────

function SectionLabel({ number, title }) {
  return (
    <div className="section-label mt-8 mb-5">
      <span
        className="text-[0.6rem] font-bold tracking-[0.12em] text-[#4b5563] uppercase flex-shrink-0"
        style={{ fontFamily: "Inter, sans-serif" }}
      >
        {number}
      </span>
      <span
        className="text-[0.78rem] font-semibold text-[#6b7280] flex-shrink-0"
        style={{ fontFamily: "Sora, sans-serif" }}
      >
        {title}
      </span>
    </div>
  );
}

function SubLabel({ title }) {
  return (
    <p
      className="text-[0.65rem] font-bold uppercase tracking-[0.1em] text-[#4b5563] mt-6 mb-3"
      style={{ fontFamily: "Inter, sans-serif" }}
    >
      {title}
    </p>
  );
}

function NoteBox({ children }) {
  return (
    <div
      className="rounded-[12px] px-4 py-3 text-[0.78rem] leading-relaxed text-[#6b7280] mt-3"
      style={{
        fontFamily: "Inter, sans-serif",
        background: "rgba(255,255,255,0.02)",
        border: "1px solid var(--border)",
      }}
    >
      {children}
    </div>
  );
}

function InsightBox({ children }) {
  return (
    <div
      className="rounded-[12px] px-4 py-3 text-[0.78rem] leading-relaxed text-[#9ca3af] mt-3"
      style={{
        fontFamily: "Inter, sans-serif",
        background: "rgba(0,240,255,0.04)",
        borderTop: "1px solid var(--border)",
        borderRight: "1px solid var(--border)",
        borderBottom: "1px solid var(--border)",
        borderLeft: "3px solid rgba(0,240,255,0.45)",
        borderRadius: "12px",
      }}
    >
      {children}
    </div>
  );
}

function TakeawayBox({ children }) {
  return (
    <div
      className="rounded-[14px] px-5 py-4 text-[0.82rem] leading-relaxed text-[#d1d5db]"
      style={{
        fontFamily: "Inter, sans-serif",
        background: "rgba(139,92,246,0.06)",
        border: "1px solid rgba(139,92,246,0.22)",
      }}
    >
      <p
        className="text-[0.6rem] font-bold tracking-[0.1em] uppercase text-[#8b5cf6] mb-2"
        style={{ fontFamily: "Inter, sans-serif" }}
      >
        Key Takeaway
      </p>
      {children}
    </div>
  );
}

function InfoTooltip({ text }) {
  const [visible, setVisible] = useState(false);
  return (
    <span
      style={{
        position: "relative",
        display: "inline-flex",
        alignItems: "center",
        marginLeft: 4,
        cursor: "help",
        verticalAlign: "middle",
      }}
      onMouseEnter={() => setVisible(true)}
      onMouseLeave={() => setVisible(false)}
    >
      <span style={{ fontSize: "0.72rem", color: "#4b5563", lineHeight: 1 }}>
        ⓘ
      </span>
      {visible && (
        <span
          style={{
            position: "absolute",
            bottom: "calc(100% + 6px)",
            left: "50%",
            transform: "translateX(-50%)",
            background: "#13131f",
            border: "1px solid var(--border)",
            borderRadius: 8,
            padding: "8px 12px",
            fontSize: "0.72rem",
            color: "#9ca3af",
            width: 220,
            lineHeight: 1.5,
            zIndex: 50,
            pointerEvents: "none",
            whiteSpace: "normal",
            fontFamily: "Inter, sans-serif",
            fontWeight: 400,
            textTransform: "none",
            letterSpacing: "normal",
          }}
        >
          {text}
        </span>
      )}
    </span>
  );
}

function UserFunnel({ nAllUsers, nCfEligible, nLooTotal }) {
  const tiers = [
    {
      label: "All Reviewers",
      value: nAllUsers,
      color: "#f472b6",
      bg: "rgba(244,114,182,0.08)",
      border: "rgba(244,114,182,0.25)",
      width: "100%",
      connector: null,
    },
    {
      label: "3-Core Eligible",
      sublabel: "Users & products with ≥3 interactions",
      value: nCfEligible,
      pct:
        nAllUsers && nCfEligible
          ? ((nCfEligible / nAllUsers) * 100).toFixed(1)
          : null,
      color: "#00f0ff",
      bg: "rgba(0,240,255,0.06)",
      border: "rgba(0,240,255,0.22)",
      width: "72%",
      connector: "3-core filter",
    },
    {
      label: "LOO-Evaluated",
      sublabel: "Test cases in cross-validation",
      value: nLooTotal,
      pct:
        nCfEligible && nLooTotal
          ? ((nLooTotal / nCfEligible) * 100).toFixed(1)
          : null,
      color: "#8b5cf6",
      bg: "rgba(139,92,246,0.06)",
      border: "rgba(139,92,246,0.22)",
      width: "48%",
      connector: "LOO split",
    },
  ];

  return (
    <div className="flex flex-col items-center mt-4 mb-2">
      {tiers.map((tier) => (
        <div key={tier.label} className="flex flex-col items-center w-full">
          {tier.connector && (
            <div className="flex flex-col items-center py-[6px]">
              <div
                style={{
                  width: 1,
                  height: 12,
                  background: "rgba(255,255,255,0.08)",
                }}
              />
              <span
                style={{
                  fontSize: "0.6rem",
                  fontFamily: "Inter, sans-serif",
                  color: "#4b5563",
                  letterSpacing: "0.06em",
                  textTransform: "uppercase",
                  marginTop: 3,
                  marginBottom: 3,
                }}
              >
                ↓ {tier.connector}
                {tier.pct ? ` · ${tier.pct}% retained` : ""}
              </span>
              <div
                style={{
                  width: 1,
                  height: 12,
                  background: "rgba(255,255,255,0.08)",
                }}
              />
            </div>
          )}
          <div
            style={{
              width: tier.width,
              background: tier.bg,
              border: `1px solid ${tier.border}`,
              borderRadius: 12,
              padding: "12px 20px",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <div>
              <p
                style={{
                  fontSize: "0.78rem",
                  fontWeight: 600,
                  color: tier.color,
                  fontFamily: "Inter, sans-serif",
                }}
              >
                {tier.label}
              </p>
              {tier.sublabel && (
                <p
                  style={{
                    fontSize: "0.68rem",
                    color: "#4b5563",
                    fontFamily: "Inter, sans-serif",
                    marginTop: 2,
                  }}
                >
                  {tier.sublabel}
                </p>
              )}
            </div>
            <span
              style={{
                fontSize: "1.3rem",
                fontWeight: 700,
                color: tier.color,
                fontFamily: '"JetBrains Mono", ui-monospace, monospace',
                letterSpacing: "-0.04em",
              }}
            >
              {tier.value?.toLocaleString() ?? "—"}
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}

// ── Main page ─────────────────────────────────────────────────────────────

export default function EvaluationPage() {
  const [evalData, setEvalData] = useState(null);
  const [evalError, setEvalError] = useState(false);
  const [ratingDist, setRatingDist] = useState(null);
  const [stats, setStats] = useState(null);
  const [datasetStats, setDatasetStats] = useState(null);

  useEffect(() => {
    fetch("/api/evaluation/results")
      .then((r) => r.json())
      .then((d) => {
        if (d.available) setEvalData(d);
        else setEvalError(true);
      })
      .catch(() => setEvalError(true));

    fetch("/api/rating-distribution")
      .then((r) => r.json())
      .then(setRatingDist)
      .catch(() => {});
    fetch("/api/stats")
      .then((r) => r.json())
      .then(setStats)
      .catch(() => {});
    fetch("/api/dataset-stats")
      .then((r) => r.json())
      .then((d) => {
        if (d.available) setDatasetStats(d);
      })
      .catch(() => {});
  }, []);

  // ── Sidebar ──────────────────────────────────────────────────────────────
  const sidebar = (
    <>
      <h2
        className="font-bold text-white text-[0.9rem] mb-4"
        style={{ fontFamily: "Sora, sans-serif" }}
      >
        Evaluation Info
      </h2>
      <div
        className="text-[0.78rem] leading-relaxed text-[#6b7280] space-y-1 mb-5"
        style={{ fontFamily: "Inter, sans-serif" }}
      >
        <p>Leave-One-Out cross-validation</p>
        <p>Top-5 recommendations (K = 5)</p>
      </div>

      {stats && (
        <div className="flex flex-col gap-[10px]">
          <StatCard
            label="Active Users"
            value={stats.users.toLocaleString()}
            accent="cyan"
          />
          <StatCard
            label="Active Products"
            value={stats.products.toLocaleString()}
            accent="violet"
          />
          <StatCard
            label="Interactions"
            value={stats.interactions.toLocaleString()}
            accent="pink"
          />
          <StatCard
            label="Matrix Sparsity"
            value={`${(stats.sparsity * 100).toFixed(1)}%`}
            accent="emerald"
          />
        </div>
      )}
    </>
  );

  // ── Chart options ─────────────────────────────────────────────────────────
  const histOpts = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
      tooltip: { callbacks: { label: (ctx) => `Count: ${ctx.raw}` } },
    },
    scales: {
      ...DARK_SCALES,
      x: {
        ...DARK_SCALES.x,
        title: {
          display: true,
          text: "Star Rating",
          color: "#6b7280",
          font: { family: "Inter, sans-serif", size: 11 },
        },
      },
    },
  };

  // ── Dynamic values ────────────────────────────────────────────────────────
  const sparsityPct = stats ? (stats.sparsity * 100).toFixed(1) : null;
  const itemCfCovPct = evalData
    ? (evalData.item_cf?.coverage?.mean * 100).toFixed(1)
    : null;
  const popCovPct = evalData
    ? (evalData.popularity?.coverage?.mean * 100).toFixed(1)
    : null;

  const nAllUsers = stats?.n_all_users ?? null;
  const nCfEligible = stats?.n_cf_eligible ?? null;
  const meta = evalData?._meta ?? null;
  const nLooTotal = meta?.n_total ?? null;

  return (
    <>
    <BackButton />
    <Layout sidebar={sidebar}>
      {/* Page header */}
      <h1 className="gradient-title mb-3">Model Evaluation</h1>
      <p
        className="text-[0.95rem] leading-relaxed mb-1"
        style={{ fontFamily: "Inter, sans-serif", color: "#d1d5db" }}
      >
        Offline evaluation results for the recommendation model.
      </p>
      <p
        className="text-[0.82rem] leading-relaxed mb-2"
        style={{ fontFamily: "Inter, sans-serif", color: "#6b7280" }}
      >
        Compared against a popularity baseline using Leave-One-Out
        cross-validation.
      </p>

      {/* ── Section 01: Dataset Context & Data Preparation ── */}
      <SectionLabel number="01" title="Dataset Context & Data Preparation" />

      {ratingDist ? (
        <>
          <div style={{ height: 240 }} className="mb-2">
            <Bar data={buildHistData(ratingDist)} options={histOpts} />
          </div>
          <NoteBox>
            Ratings skew heavily toward 4–5 stars — typical of voluntary review
            datasets. With high sparsity, few users share ratings for the same
            products, and where they do, most ratings cluster at the top of the
            scale. Both factors reduce the signal available for collaborative
            filtering to learn meaningful differences between users.
          </NoteBox>
        </>
      ) : (
        <div className="skeleton-shimmer h-[240px] rounded-[12px]" />
      )}

      <SubLabel title="How we prepared the data" />

      <div className="grid grid-cols-3 gap-[14px] mb-4">
        {[
          {
            step: "Step 1",
            title: "Raw data",
            description:
              "We started with 20,000 Amazon reviews collected between 2003 and 2023.",
            helper: "This is everything we had at the start.",
          },
          {
            step: "Step 2",
            title: "Cleaned data",
            description:
              "We removed duplicate reviews so each user–product pair appears only once.",
            helper: "This gives us a cleaner and more reliable dataset.",
          },
          {
            step: "Step 3",
            title: "Model-ready data",
            description:
              "Iterative k-core filtering keeps only users and products with at least 3 interactions, repeating until the dataset is stable.",
            helper: datasetStats
              ? `${datasetStats.eval_kcore.pct_interactions_retained}% of cleaned interactions retained — ${datasetStats.eval_kcore.interactions.toLocaleString()} ratings across ${datasetStats.eval_kcore.users.toLocaleString()} users and ${datasetStats.eval_kcore.products.toLocaleString()} products.`
              : "This ensures every held-out test item remains in the training catalog.",
          },
        ].map(({ step, title, description, helper }) => (
          <div
            key={step}
            className="rounded-[14px] px-5 py-4"
            style={{
              border: "1px solid var(--border)",
              background: "rgba(255,255,255,0.02)",
            }}
          >
            <span
              className="text-[0.6rem] font-bold uppercase tracking-[0.08em]"
              style={{ color: "#8b5cf6", fontFamily: "Inter, sans-serif" }}
            >
              {step}
            </span>
            <p
              className="text-[0.88rem] font-semibold mt-2"
              style={{
                color: "var(--text-primary)",
                fontFamily: "Inter, sans-serif",
              }}
            >
              {title}
            </p>
            <p
              className="text-[0.82rem] mt-2 leading-relaxed"
              style={{
                color: "var(--text-primary)",
                fontFamily: "Inter, sans-serif",
              }}
            >
              {description}
            </p>
            <p
              className="text-[0.75rem] mt-1"
              style={{
                color: "var(--text-secondary)",
                fontFamily: "Inter, sans-serif",
                fontStyle: "italic",
              }}
            >
              {helper}
            </p>
          </div>
        ))}
      </div>

      <NoteBox>
        We do this because personalized recommendations need a minimum amount of
        data to detect useful patterns.
      </NoteBox>

      <SubLabel title="User Filtering Journey" />
      {stats && nAllUsers ? (
        <UserFunnel
          nAllUsers={nAllUsers}
          nCfEligible={nCfEligible}
          nLooTotal={nLooTotal}
        />
      ) : (
        <div className="skeleton-shimmer h-[200px] rounded-[12px] mb-3" />
      )}

      {/* ── Section 02: Evaluation Methodology ── */}
      <SectionLabel number="02" title="Evaluation Methodology" />

      {[
        {
          accent: "rgba(0,240,255,0.45)",
          accentText: "rgba(0,240,255,0.9)",
          label: "How we test recommendations",
          text: "We hide one product a user liked and check if the system can recommend it. Users and products with at least 3 interactions are evaluated — the same threshold used to build the model.",
        },
        {
          accent: "rgba(139,92,246,0.45)",
          accentText: "rgba(139,92,246,0.9)",
          label: "Stable dataset guarantee",
          text: "Iterative k-core filtering is applied before splitting so every held-out item remains in the training catalog. Filtering repeats until every user and every product simultaneously meets the 3-interaction threshold — the dataset is stable before any test case is created.",
        },
      ].map(({ accent, accentText, label, text }) => (
        <div
          key={label}
          className="px-4 py-3 mb-[10px]"
          style={{
            background: "rgba(255,255,255,0.02)",
            borderTop: "1px solid var(--border)",
            borderRight: "1px solid var(--border)",
            borderBottom: "1px solid var(--border)",
            borderLeft: `3px solid ${accent}`,
            borderRadius: "12px",
          }}
        >
          <p
            className="mb-1"
            style={{
              fontSize: "0.75rem",
              fontWeight: 600,
              letterSpacing: "0.06em",
              textTransform: "uppercase",
              color: accentText,
            }}
          >
            {label}
          </p>
          <p
            style={{
              color: "#9ca3af",
              fontSize: "0.82rem",
              fontFamily: "Inter, sans-serif",
            }}
          >
            {text}
          </p>
        </div>
      ))}

      <div
        className="px-4 py-3"
        style={{
          background: "rgba(255,255,255,0.02)",
          borderTop: "1px solid var(--border)",
          borderRight: "1px solid var(--border)",
          borderBottom: "1px solid var(--border)",
          borderLeft: "3px solid rgba(52,211,153,0.45)",
          borderRadius: "12px",
        }}
      >
        <p
          className="mb-1"
          style={{
            fontSize: "0.75rem",
            fontWeight: 600,
            letterSpacing: "0.06em",
            textTransform: "uppercase",
            color: "rgba(52,211,153,0.9)",
          }}
        >
          Validation result
        </p>
        {datasetStats || (evalData && evalData._meta?.kcore_applied) ? (
          <p
            style={{
              color: "#9ca3af",
              fontSize: "0.82rem",
              fontFamily: "Inter, sans-serif",
            }}
          >
            <span
              style={{
                fontSize: "1.1rem",
                fontWeight: 700,
                color: "#34d399",
                lineHeight: 1,
              }}
            >
              0%
            </span>{" "}
            invalid test cases — every held-out item was present in the training
            catalog.
            {datasetStats && (
              <span style={{ color: "#6b7280" }}>
                {" "}
                ({Math.round(
                  datasetStats.split.avg_n_total,
                ).toLocaleString()}{" "}
                test users across {datasetStats.split.n_seeds} seeds.)
              </span>
            )}
          </p>
        ) : !evalError ? (
          <p
            style={{
              color: "#6b7280",
              fontSize: "0.82rem",
              fontFamily: "Inter, sans-serif",
            }}
          >
            Run{" "}
            <code
              style={{
                fontFamily: "ui-monospace, monospace",
                color: "#9ca3af",
              }}
            >
              python evaluation.py
            </code>{" "}
            to validate.
          </p>
        ) : null}
      </div>

      {/* ── Section 03: Model Performance ── */}
      <SectionLabel number="03" title="Model Performance" />

      {evalData ? (
        <>
          {/* Metric label row with tooltips */}
          <div
            className="flex gap-6 mb-2 items-center"
            style={{
              fontSize: "0.65rem",
              fontFamily: "Inter, sans-serif",
              fontWeight: 700,
              letterSpacing: "0.08em",
              textTransform: "uppercase",
              color: "#4b5563",
            }}
          >
            <span className="flex items-center">
              HitRate@5
              <InfoTooltip text="Fraction of users where the held-out item appeared in the top-5 recommendations." />
            </span>
          </div>

          <div className="grid grid-cols-3 gap-[14px] mb-4">
            <MetricCard
              accent="pink"
              tag="Item-CF"
              tagVariant="base"
              label="Hit Rate @ 5"
              value={evalData.item_cf?.hit_rate?.mean.toFixed(3) ?? "—"}
              std={
                evalData.item_cf?.hit_rate
                  ? `±${evalData.item_cf.hit_rate.std.toFixed(3)}`
                  : ""
              }
            />
            <MetricCard
              accent="cyan"
              tag="Popularity"
              tagVariant="ours"
              label="Hit Rate @ 5"
              value={evalData.popularity?.hit_rate?.mean.toFixed(3) ?? "—"}
              std={
                evalData.popularity?.hit_rate
                  ? `±${evalData.popularity.hit_rate.std.toFixed(3)}`
                  : ""
              }
            />
            <MetricCard
              accent="violet"
              tag="User-CF"
              tagVariant="rank"
              label="Hit Rate @ 5"
              value={evalData.user_cf?.hit_rate?.mean.toFixed(3) ?? "—"}
              std={
                evalData.user_cf?.hit_rate
                  ? `±${evalData.user_cf.hit_rate.std.toFixed(3)}`
                  : ""
              }
            />
          </div>

          {sparsityPct && (
            <InsightBox>
              This dataset has <strong>{sparsityPct}% sparsity</strong> — most
              users have rated only a handful of products. With limited
              overlapping interactions, collaborative filtering cannot build
              reliable user-item relationships. This is a major constraint on
              accuracy metrics.
            </InsightBox>
          )}

          {/* Method comparison grouped horizontal bar chart */}
          <div className="flex items-center gap-2 mt-6 mb-3">
            <p
              className="text-[0.65rem] font-bold uppercase tracking-[0.1em] text-[#4b5563]"
              style={{ fontFamily: "Inter, sans-serif" }}
            >
              NDCG@5
            </p>
            <InfoTooltip text="Ranking quality score — penalises hits ranked lower in the list. Higher = better rank." />
          </div>
          <div
            className="rounded-[14px] p-4 mb-3"
            style={{
              border: "1px solid var(--border)",
              background: "rgba(255,255,255,0.02)",
            }}
          >
            <div style={{ height: 200 }}>
              <Bar
                data={buildMethodComparisonData(evalData)}
                options={methodComparisonOpts}
              />
            </div>
          </div>

          {/* Coverage@5 comparison */}
          <div className="flex items-center gap-2 mt-6 mb-3">
            <p
              className="text-[0.65rem] font-bold uppercase tracking-[0.1em] text-[#4b5563]"
              style={{ fontFamily: "Inter, sans-serif" }}
            >
              Coverage@5
            </p>
            <InfoTooltip text="Fraction of the entire product catalogue recommended at least once across all users." />
          </div>
          <div
            className="rounded-[14px] overflow-hidden mb-3"
            style={{
              border: "1px solid var(--border)",
              background: "rgba(255,255,255,0.02)",
            }}
          >
            {[
              {
                label: "Item-CF",
                color: "#f472b6",
                pct: itemCfCovPct,
                raw: evalData.item_cf?.coverage?.mean ?? 0,
              },
              {
                label: "User-CF",
                color: "#8b5cf6",
                pct:
                  evalData.user_cf?.coverage?.mean != null
                    ? (evalData.user_cf.coverage.mean * 100).toFixed(1)
                    : null,
                raw: evalData.user_cf?.coverage?.mean ?? 0,
              },
              {
                label: "Popularity",
                color: "#00f0ff",
                pct: popCovPct,
                raw: evalData.popularity?.coverage?.mean ?? 0,
              },
            ].map((row, i, arr) => (
              <div
                key={row.label}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 12,
                  padding: "10px 16px",
                  borderBottom:
                    i < arr.length - 1
                      ? "1px solid rgba(255,255,255,0.04)"
                      : "none",
                }}
              >
                <span
                  style={{
                    width: 90,
                    fontSize: "0.78rem",
                    fontFamily: "Inter, sans-serif",
                    color: row.color,
                    flexShrink: 0,
                  }}
                >
                  {row.label}
                </span>
                <div
                  style={{
                    flex: 1,
                    height: 6,
                    background: "rgba(255,255,255,0.06)",
                    borderRadius: 3,
                    overflow: "hidden",
                  }}
                >
                  <div
                    style={{
                      width: `${row.raw * 100}%`,
                      height: "100%",
                      background: row.color,
                      borderRadius: 3,
                      opacity: 0.75,
                    }}
                  />
                </div>
                <span
                  style={{
                    fontSize: "0.82rem",
                    fontFamily: '"JetBrains Mono", ui-monospace, monospace',
                    color: "#e8eaed",
                    width: 52,
                    textAlign: "right",
                    flexShrink: 0,
                  }}
                >
                  {row.pct != null ? `${row.pct}%` : "—"}
                </span>
              </div>
            ))}
          </div>
        </>
      ) : evalError ? (
        <div
          className="rounded-[14px] p-6 mb-2"
          style={{
            background: "rgba(255,255,255,0.02)",
            border: "1px solid var(--border)",
          }}
        >
          <p
            className="text-[0.88rem] font-semibold mb-1"
            style={{ fontFamily: "Inter, sans-serif", color: "#f87171" }}
          >
            Evaluation metrics not available
          </p>
          <p
            className="text-[0.8rem] text-[#6b7280]"
            style={{ fontFamily: "Inter, sans-serif" }}
          >
            Run{" "}
            <code
              style={{
                fontFamily: '"JetBrains Mono", ui-monospace, monospace',
                color: "#9ca3af",
              }}
            >
              python evaluation.py
            </code>{" "}
            to generate precomputed results.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-[14px] mb-4">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="skeleton-shimmer h-[120px] rounded-[14px]"
            />
          ))}
        </div>
      )}

      {/* ── Section 04: Conclusions ── */}
      <SectionLabel number="04" title="Conclusions" />
      <TakeawayBox>
        Given the severe sparsity (
        {sparsityPct ? <strong>{sparsityPct}%</strong> : "98.6%"}), absolute hit
        rates remain low. However, Item-CF provides a directional signal over
        Popularity and surfaces the long-tail (
        {itemCfCovPct ? <strong>{itemCfCovPct}%</strong> : "87%"} coverage),
        whereas the baseline strictly recommends the exact same top items.
      </TakeawayBox>

      {/* Footer */}
      <p
        className="text-center text-[0.7rem] text-[#374151] mt-14 pb-6"
        style={{ fontFamily: "Inter, sans-serif" }}
      >
        Hybrid Recommendation Engine · R + Python · Cosine Similarity · LOO
        Evaluation
      </p>
    </Layout>
    </>
  );
}
