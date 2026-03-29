import { useNavigate } from 'react-router-dom'

export default function BackButton() {
  const navigate = useNavigate()
  const stored = sessionStorage.getItem('presentationReturn')
  if (!stored) return null

  const { sectionId } = JSON.parse(stored)

  function handleBack() {
    sessionStorage.removeItem('presentationReturn')
    navigate(`/presentation#${sectionId}`)
  }

  return (
    <button
      onClick={handleBack}
      onMouseEnter={e => { e.currentTarget.style.background = 'rgba(0,240,255,0.13)' }}
      onMouseLeave={e => { e.currentTarget.style.background = 'rgba(0,240,255,0.07)' }}
      style={{
        position: 'fixed',
        top: '1.2rem',
        left: '1.2rem',
        zIndex: 200,
        fontFamily: 'Inter, sans-serif',
        fontSize: '0.78rem',
        fontWeight: 600,
        letterSpacing: '0.04em',
        color: 'var(--accent-cyan)',
        background: 'rgba(0,240,255,0.07)',
        border: '1px solid rgba(0,240,255,0.2)',
        borderRadius: 20,
        padding: '0.45rem 1rem',
        cursor: 'pointer',
        backdropFilter: 'blur(12px)',
        transition: 'background 0.2s',
        display: 'flex',
        alignItems: 'center',
        gap: '0.4rem',
      }}
    >
      ← Back to Presentation
    </button>
  )
}
