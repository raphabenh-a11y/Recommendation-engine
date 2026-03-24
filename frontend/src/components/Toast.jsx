import { useEffect, useState } from 'react'

/**
 * Toast — fixed bottom-right slide-up notification.
 *
 * Props:
 *   message  string    — text to display
 *   onDone   function? — called after the toast auto-dismisses
 */
export default function Toast({ message, onDone }) {
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    const showTimer = setTimeout(() => setVisible(true), 350)
    const hideTimer = setTimeout(() => {
      setVisible(false)
      setTimeout(() => onDone?.(), 400) // wait for fade-out before unmounting
    }, 3200)
    return () => {
      clearTimeout(showTimer)
      clearTimeout(hideTimer)
    }
  }, [])

  return (
    <div
      className="fixed bottom-8 right-8 pointer-events-none flex items-center
                 gap-[9px] px-5 py-3 rounded-[14px] text-[0.82rem] text-[#e8eaed]"
      style={{
        fontFamily: 'Inter, sans-serif',
        background: 'rgba(3,0,20,0.95)',
        border: '1px solid rgba(0,240,255,0.2)',
        backdropFilter: 'blur(20px)',
        transform: visible ? 'translateY(0)' : 'translateY(80px)',
        opacity: visible ? 1 : 0,
        transition: 'transform 0.4s cubic-bezier(0.22,0.61,0.36,1), opacity 0.4s ease',
        zIndex: 9999,
      }}
    >
      <span style={{ color: 'var(--accent-cyan)', fontSize: '1rem' }}>✓</span>
      <span>{message}</span>
    </div>
  )
}
