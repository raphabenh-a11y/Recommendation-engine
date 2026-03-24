/**
 * Background — fixed full-screen layer with animated blobs, grid overlay, and scan line.
 * Rendered once in App.jsx, outside the page routes.
 */
export default function Background() {
  return (
    <>
      {/* Animated blobs */}
      <div
        className="fixed inset-0 z-0 overflow-hidden pointer-events-none"
        style={{ background: '#030014' }}
      >
        {/* Blob 1 — violet, top-left, 14s */}
        <div
          className="absolute rounded-full"
          style={{
            width: '65vw',
            height: '65vw',
            background: 'radial-gradient(circle, rgba(139,92,246,0.6) 0%, transparent 70%)',
            top: '-20%',
            left: '-20%',
            filter: 'blur(90px)',
            animation: 'blob1 14s ease-in-out infinite',
          }}
        />
        {/* Blob 2 — deep purple, bottom-right, 17s */}
        <div
          className="absolute rounded-full"
          style={{
            width: '55vw',
            height: '55vw',
            background: 'radial-gradient(circle, rgba(76,29,149,0.7) 0%, transparent 70%)',
            bottom: '-20%',
            right: '-20%',
            filter: 'blur(90px)',
            animation: 'blob2 17s ease-in-out infinite',
          }}
        />
        {/* Blob 3 — cyan center, 11s */}
        <div
          className="absolute rounded-full"
          style={{
            width: '45vw',
            height: '45vw',
            background: 'radial-gradient(circle, rgba(0,240,255,0.05) 0%, transparent 70%)',
            top: '35%',
            left: '35%',
            filter: 'blur(90px)',
            animation: 'blob3 11s ease-in-out infinite',
          }}
        />
        {/* Blob 4 — light violet, top-right, 20s reversed */}
        <div
          className="absolute rounded-full"
          style={{
            width: '38vw',
            height: '38vw',
            background: 'radial-gradient(circle, rgba(167,139,250,0.3) 0%, transparent 70%)',
            top: '5%',
            right: '5%',
            filter: 'blur(90px)',
            animation: 'blob1 20s ease-in-out infinite reverse',
          }}
        />
      </div>

      {/* Grid overlay */}
      <div
        className="fixed inset-0 z-0 pointer-events-none"
        style={{
          backgroundImage: `
            linear-gradient(rgba(0,240,255,0.018) 1px, transparent 1px),
            linear-gradient(90deg, rgba(0,240,255,0.018) 1px, transparent 1px)
          `,
          backgroundSize: '60px 60px',
          maskImage: 'radial-gradient(ellipse at 50% 50%, black 20%, transparent 80%)',
          WebkitMaskImage: 'radial-gradient(ellipse at 50% 50%, black 20%, transparent 80%)',
        }}
      />

      {/* Scan line */}
      <div
        className="fixed left-0 right-0 pointer-events-none"
        style={{
          top: 0,
          height: '2px',
          opacity: 0.2,
          background:
            'linear-gradient(90deg, transparent, rgba(0,240,255,0.5), transparent)',
          animation: 'scanDown 10s linear infinite',
          zIndex: 100,
        }}
      />
    </>
  )
}
