/**
 * SkeletonCard — shimmer placeholder shown while recommendations are loading.
 */
export default function SkeletonCard() {
  return (
    <div
      className="rounded-2xl border p-[1.1rem_1.2rem] mb-[0.6rem] flex items-center gap-4"
      style={{
        background: 'rgba(255,255,255,0.025)',
        borderColor: 'rgba(255,255,255,0.05)',
      }}
    >
      {/* Rank badge placeholder */}
      <div className="skeleton-shimmer flex-shrink-0 w-9 h-9 rounded-[10px]" />

      {/* Text lines */}
      <div className="flex-1 space-y-[0.45rem]">
        <div className="skeleton-shimmer h-[9px] rounded-[6px] w-[60%]" />
        <div className="skeleton-shimmer h-[9px] rounded-[6px] w-[35%]" />
        <div className="skeleton-shimmer h-[3px] rounded-[6px] w-[80%] mt-[0.2rem]" />
      </div>
    </div>
  )
}
