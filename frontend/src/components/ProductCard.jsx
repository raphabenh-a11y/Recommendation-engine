/**
 * ProductCard — recommendation result card.
 *
 * Features:
 * - Rank badge (top-3 get colored gradients)
 * - Score bar with gradient per method
 * - Collapsible explanation block with method chip + strength tag
 * - Rotating conic-gradient glow border on hover (via .product-card CSS class)
 * - Staggered cardIn entrance animation
 *
 * Props:
 *   rank         number    — 1-based rank
 *   productId    string
 *   productName  string
 *   score        number    — 0–1
 *   method       "popularity" | "item_cf" | "user_cf"
 *   explanation  object | null  — from API explanations array
 */

const RANK_STYLES = {
  1: {
    background: "linear-gradient(135deg, #00f0ff, #00c4cc)",
    color: "#06060f",
    boxShadow: "0 0 28px rgba(0,240,255,0.2)",
    border: "none",
  },
  2: {
    background: "linear-gradient(135deg, #8b5cf6, #7c3aed)",
    color: "#fff",
    boxShadow: "0 0 28px rgba(139,92,246,0.22)",
    border: "none",
  },
  3: {
    background: "linear-gradient(135deg, #f472b6, #ec4899)",
    color: "#fff",
    border: "none",
  },
};
const RANK_DEFAULT = {
  background: "rgba(255,255,255,0.03)",
  color: "#4b5563",
  border: "1px solid var(--border)",
};

const BAR_GRADIENTS = {
  popularity: "linear-gradient(90deg, #f472b6, #ec4899)",
  item_cf: "linear-gradient(90deg, #00f0ff, #8b5cf6)",
  user_cf: "linear-gradient(90deg, #8b5cf6, #7c3aed)",
};

const CHIP_STYLES = {
  popularity: {
    bg: "rgba(244,114,182,0.12)",
    color: "#f472b6",
    border: "1px solid rgba(244,114,182,0.22)",
  },
  item_cf: {
    bg: "rgba(0,240,255,0.08)",
    color: "#00f0ff",
    border: "1px solid rgba(0,240,255,0.2)",
  },
  user_cf: {
    bg: "rgba(139,92,246,0.10)",
    color: "#8b5cf6",
    border: "1px solid rgba(139,92,246,0.22)",
  },
};
const CHIP_LABELS = {
  popularity: "Trending",
  item_cf: "Item-CF",
  user_cf: "User-CF",
};

const SCORE_COLORS = {
  high: "#34d399",
  medium: "#fbbf24",
  low: "#f87171",
};

export default function ProductCard({
  rank,
  productId,
  productName,
  score,
  method,
  explanation,
}) {
  const rankStyle = RANK_STYLES[rank] ?? RANK_DEFAULT;
  const isPopularity = method === "popularity";
  const pct = Math.round(score * 100);
  const barWidth = Math.max(6, pct);
  const scoreColor =
    pct >= 70
      ? SCORE_COLORS.high
      : pct >= 40
        ? SCORE_COLORS.medium
        : SCORE_COLORS.low;

  return (
    <div
      className="product-card rounded-2xl border mb-[0.6rem] flex items-start gap-4
                 transition-all duration-300 cursor-default
                 hover:bg-white/[0.055] hover:translate-x-[4px] p-[1.1rem_1.2rem]"
      style={{
        background: "rgba(255,255,255,0.03)",
        borderColor: "var(--border)",
        animation: "cardIn 0.45s ease both",
        animationDelay: `${(rank - 1) * 0.05}s`,
      }}
    >
      {/* Rank badge */}
      <div
        className="flex-shrink-0 w-9 h-9 rounded-[10px] flex items-center justify-center
                   font-bold text-[0.8rem] transition-transform duration-300 hover:scale-110 mt-[2px]"
        style={{
          fontFamily: '"JetBrains Mono", ui-monospace, monospace',
          ...rankStyle,
        }}
      >
        {rank}
      </div>

      {/* Card body */}
      <div className="flex-1 min-w-0">
        {productName && (
          <p
            className="font-semibold text-[0.92rem] text-[#e8eaed] mb-[3px] leading-snug"
            style={{ fontFamily: "Inter, sans-serif" }}
          >
            {productName}
          </p>
        )}
        <p
          className="text-[0.7rem] text-[#374151] tracking-[0.02em]"
          style={{ fontFamily: '"JetBrains Mono", ui-monospace, monospace' }}
        >
          {productId}
        </p>

        {/* Score bar */}
        {
          <div className="flex items-center gap-[0.6rem] mt-[0.5rem]">
            <div className="flex-1 h-[3px] rounded bg-white/[0.06] overflow-hidden">
              <div
                className="h-full rounded"
                style={{
                  width: `${barWidth}%`,
                  background: BAR_GRADIENTS[method],
                }}
              />
            </div>
            <span
              className="text-[0.68rem] whitespace-nowrap flex-shrink-0"
              style={{
                fontFamily: '"JetBrains Mono", ui-monospace, monospace',
              }}
            >
              <span style={{ color: "#4b5563" }}>relative score</span>
              <span style={{ color: scoreColor }}> · {pct}%</span>
            </span>
          </div>
        }

        {/* Explanation block */}
        {explanation ? (
          <ExplanationBlock explanation={explanation} method={method} />
        ) : (
          <p
            className="text-[0.68rem] italic mt-[0.45rem]"
            style={{ fontFamily: "Inter, sans-serif", color: "#4b5563" }}
          >
            Popular catalog item — shown as fallback, not personalized.
          </p>
        )}
      </div>
    </div>
  );
}

// ── Explanation block ──────────────────────────────────────────────────────

function ExplanationBlock({ explanation, method }) {
  const chip = CHIP_STYLES[method] ?? CHIP_STYLES.item_cf;
  const chipLbl = CHIP_LABELS[method];
  const evidence = explanation.evidence ?? {};

  return (
    <div className="mt-[0.55rem]">
      {explanation.short_reason && (
        <p
          className="text-[0.72rem] italic text-[#9ca3af] leading-relaxed mb-[0.4rem]"
          style={{ fontFamily: "Inter, sans-serif" }}
        >
          {explanation.short_reason}
        </p>
      )}

      {/* Method chip + strength tag */}
      <div className="flex items-center gap-[0.35rem] mb-[0.4rem] flex-wrap">
        <span
          className="text-[0.6rem] font-bold uppercase tracking-[0.07em] px-[0.42rem] py-[0.1rem] rounded-[4px]"
          style={{
            background: chip.bg,
            color: chip.color,
            border: chip.border,
            fontFamily: "Inter, sans-serif",
          }}
        >
          {chipLbl}
        </span>
      </div>

      {/* Collapsible evidence */}
      <details
        className="rounded-[9px] overflow-hidden"
        style={{
          border: "1px solid rgba(255,255,255,0.05)",
          background: "rgba(255,255,255,0.015)",
        }}
      >
        <summary
          className="cursor-pointer px-[0.7rem] py-[0.38rem] text-[0.68rem] font-medium
                     text-[#4b5563] tracking-[0.02em] flex items-center gap-[0.4rem]
                     select-none hover:text-[#9ca3af] transition-colors duration-200"
          style={{ fontFamily: "Inter, sans-serif" }}
        >
          <span>Why this recommendation?</span>
        </summary>
        <div
          className="px-[0.7rem] pt-[0.45rem] pb-[0.55rem]"
          style={{ borderTop: "1px solid rgba(255,255,255,0.04)" }}
        >
          <EvidenceRows evidence={evidence} method={method} />
        </div>
      </details>
    </div>
  );
}

function EvidenceRows({ evidence, method }) {
  if (method === "popularity") {
    return (
      <div>
        <EvidenceRow
          label="Popularity rank"
          value={`#${evidence.popularity_rank ?? "—"}`}
        />
        <EvidenceRow
          label="Recency-weighted reach"
          value={(evidence.recency_reach ?? 0).toFixed(2)}
        />
        <EvidenceRow label="Pool size" value={evidence.pool_size ?? "—"} />
      </div>
    );
  }

  if (method === "item_cf") {
    const contribs = evidence.top_contributing_items ?? [];
    return (
      <div>
        <EvidenceRow
          label="Items from your history"
          value={evidence.n_supporting_items ?? 0}
        />
        {contribs.map((c, i) => (
          <div key={i}>
            <EvidenceRow
              label="Similarity"
              value={c.similarity != null ? c.similarity.toFixed(3) : "—"}
            />
            <div
              className="text-[0.66rem] italic text-[#6b7280] ml-2 pl-[0.45rem] my-[0.08rem]"
              style={{
                fontFamily: "Inter, sans-serif",
                borderLeft: "2px solid rgba(0,240,255,0.15)",
              }}
            >
              {c.product_name || c.product_id}
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (method === "user_cf") {
    return (
      <div>
        <EvidenceRow
          label="Similar customers"
          value={evidence.similar_user_count ?? 0}
        />
        <EvidenceRow
          label="Avg. rating by neighbours"
          value={`${(evidence.avg_neighbor_score ?? 0).toFixed(1)} / 5`}
        />
      </div>
    );
  }

  return null;
}

function EvidenceRow({ label, value }) {
  return (
    <div
      className="flex justify-between items-baseline py-[0.16rem]"
      style={{ borderBottom: "1px solid rgba(255,255,255,0.03)" }}
    >
      <span
        className="text-[0.65rem] font-medium text-[#4b5563] flex-shrink-0 pr-2"
        style={{ fontFamily: "Inter, sans-serif" }}
      >
        {label}
      </span>
      <span
        className="text-[0.65rem] text-[#9ca3af] text-right"
        style={{ fontFamily: '"JetBrains Mono", ui-monospace, monospace' }}
      >
        {value}
      </span>
    </div>
  );
}
