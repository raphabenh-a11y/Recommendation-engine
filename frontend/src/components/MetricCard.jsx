/**
 * MetricCard — hero metric card for the evaluation page.
 * Features a top gradient border line and centered layout.
 *
 * Props:
 *   accent    "cyan" | "pink" | "violet"
 *   tag       string  — small badge text (e.g. "Item-CF", "Popularity")
 *   tagVariant "ours" | "base" | "rank"  — badge color scheme
 *   label     string  — metric name
 *   value     string  — formatted metric value
 *   std       string  — formatted ± std string
 */

const ACCENT_MAP = {
  cyan: {
    color: "#00f0ff",
    gradient: "linear-gradient(90deg, #00f0ff, transparent)",
  },
  pink: {
    color: "#f472b6",
    gradient: "linear-gradient(90deg, #f472b6, transparent)",
  },
  violet: {
    color: "#8b5cf6",
    gradient: "linear-gradient(90deg, #8b5cf6, transparent)",
  },
};

const TAG_MAP = {
  ours: {
    bg: "rgba(0,240,255,0.1)",
    color: "#00f0ff",
    border: "1px solid rgba(0,240,255,0.2)",
  },
  base: {
    bg: "rgba(244,114,182,0.1)",
    color: "#f472b6",
    border: "1px solid rgba(244,114,182,0.2)",
  },
  rank: {
    bg: "rgba(139,92,246,0.1)",
    color: "#8b5cf6",
    border: "1px solid rgba(139,92,246,0.2)",
  },
};

export default function MetricCard({
  accent = "cyan",
  tag,
  tagVariant = "ours",
  label,
  value,
  std,
}) {
  const a = ACCENT_MAP[accent] ?? ACCENT_MAP.cyan;
  const t = TAG_MAP[tagVariant] ?? TAG_MAP.ours;

  return (
    <div
      className="relative rounded-[20px] border text-center p-[1.4rem_1.2rem_1.2rem]
                 overflow-hidden transition-all duration-300
                 hover:bg-white/[0.055] hover:-translate-y-0.5"
      style={{
        background: "rgba(255,255,255,0.03)",
        borderColor: "var(--border)",
      }}
    >
      {/* Top gradient border line */}
      <div
        className="absolute top-0 left-0 right-0 h-[2px]"
        style={{ background: a.gradient }}
      />

      {/* Tag badge */}
      {tag && (
        <div
          className="inline-block px-[9px] py-[2px] rounded-[12px] mb-[0.55rem]
                     text-[0.62rem] font-bold uppercase tracking-[0.06em]"
          style={{
            fontFamily: "Inter, sans-serif",
            background: t.bg,
            color: t.color,
            border: t.border,
          }}
        >
          {tag}
        </div>
      )}

      <p
        className="text-[0.68rem] font-semibold uppercase tracking-[0.08em] text-[#6b7280] mb-[0.4rem]"
        style={{ fontFamily: "Inter, sans-serif" }}
      >
        {label}
      </p>
      <p
        className="text-[2.2rem] font-bold tracking-[-0.04em]"
        style={{
          fontFamily: '"JetBrains Mono", ui-monospace, monospace',
          color: a.color,
        }}
      >
        {value}
      </p>
      {std && (
        <p
          className="text-[0.68rem] text-[#4b5563] mt-[0.3rem]"
          style={{ fontFamily: '"JetBrains Mono", ui-monospace, monospace' }}
        >
          {std}
        </p>
      )}
    </div>
  );
}
