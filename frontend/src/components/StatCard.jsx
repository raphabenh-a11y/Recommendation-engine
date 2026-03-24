/**
 * StatCard — sidebar / dataset quality card with a colored left accent bar.
 *
 * Props:
 *   label   string  — uppercase label text
 *   value   string  — displayed value
 *   accent  "cyan" | "violet" | "pink" | "emerald"  (default "cyan")
 *   delta   string? — optional before→after subtitle
 */

const ACCENTS = {
  cyan:    '#00f0ff',
  violet:  '#8b5cf6',
  pink:    '#f472b6',
  emerald: '#34d399',
}

export default function StatCard({ label, value, accent = 'cyan', delta }) {
  const color = ACCENTS[accent] ?? ACCENTS.cyan

  return (
    <div
      className="relative rounded-[14px] border overflow-hidden px-4 py-3 pl-5
                 transition-all duration-300 hover:-translate-y-px cursor-default"
      style={{
        background: 'rgba(255,255,255,0.03)',
        borderColor: 'var(--border)',
      }}
    >
      {/* Left accent bar (replaces CSS ::before pseudo-element) */}
      <div
        className="absolute left-0 top-0 bottom-0 w-[3px] rounded-l-[3px]"
        style={{ background: color }}
      />

      <p
        className="text-[0.68rem] font-semibold uppercase tracking-[0.07em] text-gray-500 mb-1"
        style={{ fontFamily: 'Inter, sans-serif' }}
      >
        {label}
      </p>
      <p
        className="text-[1.25rem] font-medium tracking-tight"
        style={{ fontFamily: '"JetBrains Mono", ui-monospace, monospace', color }}
      >
        {value}
      </p>
      {delta && (
        <p className="text-[0.65rem] text-gray-500 mt-[2px]" style={{ fontFamily: 'Inter, sans-serif' }}>
          {delta}
        </p>
      )}
    </div>
  )
}
