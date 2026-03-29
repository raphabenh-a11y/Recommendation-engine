import { useEffect, useRef, useState, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import MetricCard from '../components/MetricCard'
import StatCard from '../components/StatCard'

// ─────────────────────────────────────────────────────────────────────────────
// LOCAL UTILITIES
// ─────────────────────────────────────────────────────────────────────────────

function SectionWrapper({ id, children, maxWidth = '900px', scrollState }) {
  const cls = `pres-section-block relative z-10${scrollState ? ` pres-scroll-${scrollState}` : ''}`

  return (
    <section
      id={id}
      style={{ 
        height: '100vh', 
        overflow: 'hidden',
        textAlign: 'left',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center'
      }}
      className={cls}
    >
      <div className="mx-auto px-6" style={{ maxWidth, width: '100%', maxHeight: '100vh' }}>
        {children}
      </div>
    </section>
  )
}

function FadeUp({ children, delay = 0, duration = 0.45, className = '', style = {}, as: Tag = 'div' }) {
  const ref = useRef(null)
  const [vis, setVis] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const obs = new IntersectionObserver(
      ([e]) => { if (e.isIntersecting) { setVis(true); obs.disconnect() } },
      { threshold: 0.1 }
    )
    obs.observe(el)
    return () => obs.disconnect()
  }, [])
  return (
    <Tag
      ref={ref}
      className={className}
      style={{
        opacity: vis ? undefined : 0,
        animation: vis ? `cardIn ${duration}s ease both` : 'none',
        animationDelay: `${delay}s`,
        ...style,
      }}
    >
      {children}
    </Tag>
  )
}

function useCountUp(target, duration = 800, active = false) {
  const [value, setValue] = useState(0)
  useEffect(() => {
    if (!active) return
    let rafId
    const start = performance.now()
    function tick(now) {
      const p = Math.min((now - start) / duration, 1)
      const eased = 1 - Math.pow(1 - p, 3)
      setValue(Math.round(eased * target))
      if (p < 1) rafId = requestAnimationFrame(tick)
    }
    rafId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafId)
  }, [active, target, duration])
  return value
}

function useVisibility(threshold = 0.25) {
  const ref = useRef(null)
  const [vis, setVis] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const obs = new IntersectionObserver(
      ([e]) => { if (e.isIntersecting) { setVis(true); obs.disconnect() } },
      { threshold }
    )
    obs.observe(el)
    return () => obs.disconnect()
  }, [threshold])
  return [ref, vis]
}

function customSmoothScrollTo(targetY, duration) {
  const startY = window.scrollY
  const difference = targetY - startY
  const startTime = performance.now()

  function step(now) {
    const elapsed = now - startTime
    const progress = Math.min(elapsed / duration, 1)
    const ease = progress < 0.5 ? 4 * progress * progress * progress : 1 - Math.pow(-2 * progress + 2, 3) / 2
    window.scrollTo(0, startY + difference * ease)
    if (progress < 1) {
      if (window.__scrollRaf) cancelAnimationFrame(window.__scrollRaf)
      window.__scrollRaf = requestAnimationFrame(step)
    }
  }
  if (window.__scrollRaf) cancelAnimationFrame(window.__scrollRaf)
  window.__scrollRaf = requestAnimationFrame(step)
}

// ─────────────────────────────────────────────────────────────────────────────
// SCROLL TRANSITION SYSTEM
// ─────────────────────────────────────────────────────────────────────────────

const TALL_SECTION_IDS = [] // Retained for compatibility if needed elsewhere, though unused

function usePresentationScroll(sectionIds, onActiveChange) {
  const [states, setStates] = useState(() => {
    const init = {}
    sectionIds.forEach((id, i) => { init[id] = i === 0 ? 'active' : 'below' })
    return init
  })
  
  const activeIdxRef = useRef(0)
  const isTransitioningRef = useRef(false)
  const wheelAccumulatorRef = useRef(0)
  const lastWheelTimeRef = useRef(0)

  useEffect(() => {
    // We do NOT use overflow: hidden on the body because we need S18 to natively scroll.
    // We rely purely on e.preventDefault() for the controlled sections.
    
    const updateStates = (nextIdx, targetId) => {
      const newStates = {}
      sectionIds.forEach((id, i) => {
        if (i < nextIdx) newStates[id] = 'above'
        else if (i === nextIdx) newStates[id] = 'active'
        else newStates[id] = 'below'
      })
      setStates(newStates)
      onActiveChange(targetId)
    }

    const goToStep = (nextIdx) => {
      if (nextIdx < 0 || nextIdx >= sectionIds.length || nextIdx === activeIdxRef.current) return
      
      isTransitioningRef.current = true
      activeIdxRef.current = nextIdx
      const targetId = sectionIds[nextIdx]
      
      updateStates(nextIdx, targetId)

      const el = document.getElementById(targetId)
      if (el) {
        customSmoothScrollTo(el.offsetTop, 700)
      }

      setTimeout(() => {
        isTransitioningRef.current = false
      }, 750)
    }

    const handleWheel = (e) => {
      const now = Date.now()

      if (isTransitioningRef.current) {
        e.preventDefault()
        lastWheelTimeRef.current = now
        wheelAccumulatorRef.current = 0
        return
      }

      const currentId = sectionIds[activeIdxRef.current]
      const el = document.getElementById(currentId)

      if (currentId === 's18' && el) {
        // S18 is a tall native-scroll section. Check boundaries.
        const rect = el.getBoundingClientRect()
        const isAtTop = rect.top >= -5 // small buffer
        const isAtBottom = rect.bottom <= window.innerHeight + 5

        if ((e.deltaY < 0 && isAtTop) || (e.deltaY > 0 && isAtBottom)) {
          // We are trying to scroll past the boundaries of S18. Block native scroll and hijack.
          e.preventDefault()
        } else {
          // Inside S18 bounds, let the browser native scroll the 700vh area!
          return
        }
      } else {
        // Normal 100vh section: block ALL native wheel scroll
        e.preventDefault()
      }

      const timeSinceLast = now - lastWheelTimeRef.current
      lastWheelTimeRef.current = now

      if (timeSinceLast > 150) {
        wheelAccumulatorRef.current = 0
      }

      wheelAccumulatorRef.current += e.deltaY

      if (wheelAccumulatorRef.current > 100) {
        wheelAccumulatorRef.current = 0
        goToStep(activeIdxRef.current + 1)
      } else if (wheelAccumulatorRef.current < -100) {
        wheelAccumulatorRef.current = 0
        goToStep(activeIdxRef.current - 1)
      }
    }

    const handleKeyDown = (e) => {
      const currentId = sectionIds[activeIdxRef.current]
      
      // If we are in S18, let the browser normally scroll with keys (Space, Arrows)
      if (currentId === 's18') {
        const el = document.getElementById('s18')
        if (!el) return
        const rect = el.getBoundingClientRect()
        const isAtTop = rect.top >= -5
        const isAtBottom = rect.bottom <= window.innerHeight + 5

        const isUpKey = e.key === 'ArrowUp' || e.key === 'PageUp'
        const isDownKey = e.key === 'ArrowDown' || e.key === 'PageDown' || e.key === ' '

        if ((isUpKey && isAtTop) || (isDownKey && isAtBottom)) {
            e.preventDefault()
        } else {
            return // let native scroll
        }
      } else {
        // Normal sections: block keys that scroll and hijack
        if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', ' '].includes(e.key)) {
            e.preventDefault()
        }
      }

      if (isTransitioningRef.current) return

      if (e.key === 'ArrowDown' || e.key === 'PageDown' || e.key === ' ') {
        goToStep(activeIdxRef.current + 1)
      } else if (e.key === 'ArrowUp' || e.key === 'PageUp') {
        goToStep(activeIdxRef.current - 1)
      }
    }

    let touchStartY = 0
    const handleTouchStart = (e) => { touchStartY = e.touches[0].clientY }
    const handleTouchMove = (e) => {
      const currentId = sectionIds[activeIdxRef.current]
      if (currentId === 's18') {
        const el = document.getElementById('s18')
        if (el) {
          const rect = el.getBoundingClientRect()
          const isAtTop = rect.top >= -5
          const isAtBottom = rect.bottom <= window.innerHeight + 5
          const touchEndY = e.touches[0].clientY
          const diff = touchStartY - touchEndY // positive if dragging up (scrolling down)
          
          if ((diff < 0 && isAtTop) || (diff > 0 && isAtBottom)) {
             e.preventDefault()
          } else {
             return
          }
        }
      } else {
        e.preventDefault()
      }

      if (isTransitioningRef.current) return
      const touchEndY = e.touches[0].clientY
      const diff = touchStartY - touchEndY
      if (Math.abs(diff) > 40) {
        goToStep(activeIdxRef.current + Math.sign(diff))
        touchStartY = touchEndY
      }
    }

    window.addEventListener('wheel', handleWheel, { passive: false })
    window.addEventListener('keydown', handleKeyDown, { passive: false })
    window.addEventListener('touchstart', handleTouchStart, { passive: false })
    window.addEventListener('touchmove', handleTouchMove, { passive: false })

    window.__goToPresentationStep = (id) => {
      const targetIdx = sectionIds.indexOf(id)
      if (targetIdx !== -1 && !isTransitioningRef.current) {
        goToStep(targetIdx)
      }
    }

    let scrollTimeout = null
    const handleScroll = () => {
      if (scrollTimeout) clearTimeout(scrollTimeout)
      scrollTimeout = setTimeout(() => {
        if (isTransitioningRef.current) return
        
        // Find which section is closest
        let closestIdx = activeIdxRef.current
        let minDiff = Infinity

        sectionIds.forEach((id, idx) => {
          const el = document.getElementById(id)
          if (!el) return
          
          if (id === 's18') {
             const rect = el.getBoundingClientRect()
             if (rect.top <= 5 && rect.bottom >= window.innerHeight - 5) {
                closestIdx = idx
                minDiff = 0
             } else {
                const distToTop = Math.abs(rect.top)
                const distToBottom = Math.abs(rect.bottom - window.innerHeight)
                const dist = Math.min(distToTop, distToBottom)
                if (dist < minDiff) { minDiff = dist; closestIdx = idx }
             }
          } else {
             const dist = Math.abs(el.getBoundingClientRect().top)
             if (dist < minDiff) { minDiff = dist; closestIdx = idx }
          }
        })

        const activeId = sectionIds[closestIdx]
        const el = document.getElementById(activeId)
        
        if (activeId === 's18' && el) {
           const rect = el.getBoundingClientRect()
           if (rect.top <= 5 && rect.bottom >= window.innerHeight - 5) {
              if (activeIdxRef.current !== closestIdx) {
                 activeIdxRef.current = closestIdx
                 updateStates(closestIdx, activeId)
              }
              return
           }
        }

        if (el) {
          const rect = el.getBoundingClientRect()
          if (Math.abs(rect.top) > 2) {
             customSmoothScrollTo(el.offsetTop, 400)
          }
        }
        
        if (activeIdxRef.current !== closestIdx) {
           activeIdxRef.current = closestIdx
           updateStates(closestIdx, activeId)
        }
      }, 150)
    }
    window.addEventListener('scroll', handleScroll, { passive: true })

    // Restore correct position on mount or resize
    const handleResize = () => {
      const el = document.getElementById(sectionIds[activeIdxRef.current])
      if (el) window.scrollTo({ top: el.offsetTop, behavior: 'auto' })
    }
    window.addEventListener('resize', handleResize)

    // Initial positioning
    setTimeout(handleResize, 50) // Small delay allows paints to settle

    return () => {
      window.removeEventListener('wheel', handleWheel)
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('touchstart', handleTouchStart)
      window.removeEventListener('touchmove', handleTouchMove)
      window.removeEventListener('resize', handleResize)
      window.removeEventListener('scroll', handleScroll)
      if (scrollTimeout) clearTimeout(scrollTimeout)
      delete window.__goToPresentationStep
    }
  }, [sectionIds, onActiveChange])

  return states
}

function SlideLabel({ number, label }) {
  return (
    <div className="section-label" style={{ marginBottom: '1.2rem' }}>
      <span style={{
        fontFamily: 'Inter, sans-serif',
        fontSize: '0.62rem',
        fontWeight: 700,
        letterSpacing: '0.12em',
        color: '#4b5563',
        textTransform: 'uppercase',
      }}>
        {String(number).padStart(2, '0')} {label && `· ${label}`}
      </span>
    </div>
  )
}

function NavDots({ sections, activeId }) {
  function scrollTo(id) {
    if (window.__goToPresentationStep) {
      window.__goToPresentationStep(id)
    } else {
      document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' })
    }
  }
  return (
    <nav
      aria-label="Slide navigation"
      style={{
        position: 'fixed',
        right: '1.5rem',
        top: '50%',
        transform: 'translateY(-50%)',
        zIndex: 50,
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
        alignItems: 'center',
      }}
    >
      {sections.map(({ id, label }) => (
        <button
          key={id}
          title={label}
          aria-label={`Go to ${label}`}
          onClick={() => scrollTo(id)}
          className={`pres-dot${activeId === id ? ' active' : ''}`}
        />
      ))}
    </nav>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// SECTION COMPONENTS
// ─────────────────────────────────────────────────────────────────────────────

function S1Hero() {
  const [ref, vis] = useVisibility(0.3)
  const count285 = useCountUp(285, 900, vis)
  const count416 = useCountUp(416, 900, vis)
  const count3   = useCountUp(3,   600, vis)

  return (
    <div ref={ref} style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', minHeight: '100vh', paddingTop: '5rem', paddingBottom: '5rem' }}>
      <div style={{ maxWidth: 640 }}>
        <FadeUp delay={0} duration={0.7}>
          <p className="pres-eyebrow">Amazon Beauty · Recommendation System</p>
          <div className="section-divider" />
        </FadeUp>
        <FadeUp delay={0.3} duration={0.7}>
          <h1 className="pres-title" style={{ marginBottom: '1.4rem' }}>
            Building a Smarter<br />Beauty Recommender
          </h1>
        </FadeUp>
        <FadeUp delay={0.55} duration={0.7}>
          <p style={{
            fontFamily: 'Inter, sans-serif',
            fontSize: '1.05rem',
            lineHeight: 1.7,
            color: '#9ca3af',
            maxWidth: 520,
            marginBottom: '1.75rem',
          }}>
            From 14,552 reviews to personalized Top-5 recommendations — connecting the right product to the right customer, every time.
          </p>
        </FadeUp>
        <FadeUp delay={0.75} duration={0.7}>
          <p style={{
            fontFamily: 'Inter, sans-serif',
            fontSize: '0.73rem',
            color: '#6b7280',
            letterSpacing: '0.05em',
          }}>
            Raphael Benhamou / Malo Vieuxloup / Ruturaj Sonawane · March 2026 · Recommendation Systems
          </p>
        </FadeUp>
      </div>

      <FadeUp delay={0.95} duration={0.7} style={{ marginTop: '3.5rem' }}>
        <div style={{ display: 'flex', gap: '1.25rem', flexWrap: 'wrap' }}>
          {[
            { value: count285, label: 'Active Users', color: '#00f0ff' },
            { value: count416, label: 'Products',     color: '#8b5cf6' },
            { value: count3,   label: 'Models',       color: '#f472b6' },
          ].map(({ value, label, color }) => (
            <div key={label} style={{
              background: 'rgba(255,255,255,0.03)',
              border: '1px solid var(--border)',
              borderTop: `2px solid ${color}`,
              borderRadius: 16,
              padding: '1.4rem 2rem',
              minWidth: 150,
              boxShadow: `0 4px 24px ${color}18`,
            }}>
              <p style={{
                fontFamily: '"JetBrains Mono", monospace',
                fontSize: '3.2rem',
                fontWeight: 700,
                color,
                letterSpacing: '-0.04em',
                lineHeight: 1,
              }}>{value}</p>
              <p style={{
                fontFamily: 'Inter, sans-serif',
                fontSize: '0.68rem',
                color: '#6b7280',
                marginTop: '0.5rem',
                textTransform: 'uppercase',
                letterSpacing: '0.09em',
              }}>{label}</p>
            </div>
          ))}
        </div>
      </FadeUp>
    </div>
  )
}

function S2Business() {
  return (
    <>
      <SlideLabel number={2} label="Business Context" />
      <FadeUp delay={0}>
        <h2 className="pres-title" style={{ marginBottom: '1.25rem' }}>
          Recommendations Power Amazon's Revenue Engine
        </h2>
      </FadeUp>
      {/* Asymmetric layout: dominant stat left, two supporting stats stacked right */}
      <div style={{ display: 'grid', gridTemplateColumns: '1.7fr 1fr', gap: '1rem', marginBottom: '1.25rem', alignItems: 'stretch' }}>
        <FadeUp delay={0.15}>
          <div style={{
            background: 'rgba(0,240,255,0.04)',
            border: '1px solid rgba(0,240,255,0.18)',
            borderTop: '2px solid #00f0ff',
            borderRadius: 16,
            padding: '1.75rem 2rem',
            height: '100%',
            boxShadow: '0 4px 32px rgba(0,240,255,0.08)',
          }}>
            <p style={{
              fontFamily: '"JetBrains Mono", monospace',
              fontSize: '3.6rem',
              fontWeight: 700,
              color: '#00f0ff',
              letterSpacing: '-0.04em',
              lineHeight: 1,
              marginBottom: '0.4rem',
            }}>35%</p>
            <p style={{
              fontFamily: 'Inter, sans-serif',
              fontSize: '0.85rem',
              color: '#9ca3af',
              lineHeight: 1.5,
            }}>of Amazon's revenue is influenced by recommendations</p>
            <p style={{
              fontFamily: 'Inter, sans-serif',
              fontSize: '0.78rem',
              color: '#6b7280',
              fontStyle: 'italic',
              marginTop: '0.4rem',
            }}>≈ ~$251B based on Amazon FY2024 revenue</p>
            <p style={{
              fontFamily: 'Inter, sans-serif',
              fontSize: '0.70rem',
              color: '#4b5563',
              marginTop: '0.25rem',
            }}>McKinsey (widely cited) · Amazon disclosures</p>
          </div>
        </FadeUp>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          {/* Mechanism panel */}
          <FadeUp delay={0.3}>
            <div style={{
              background: 'rgba(255,255,255,0.03)',
              border: '1px solid var(--border)',
              borderTop: '2px solid #8b5cf6',
              borderRadius: 16,
              padding: '1.1rem 1.25rem',
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
            }}>
              <p style={{
                fontFamily: 'Inter, sans-serif',
                fontSize: '0.65rem',
                color: '#8b5cf6',
                textTransform: 'uppercase',
                letterSpacing: '0.1em',
                marginBottom: '0.6rem',
              }}>How recommendations create value</p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', flex: 1 }}>
                {[
                  { lever: 'Conversion rate',       desc: 'Users find relevant products faster' },
                  { lever: 'Average order value',    desc: 'Cross-sell exposure increases' },
                  { lever: 'Product discovery',      desc: 'Long-tail items surface to right users' },
                ].map(({ lever, desc }) => (
                  <div key={lever}>
                    <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.80rem', fontWeight: 600, color: '#e8eaed', marginBottom: '0.1rem' }}>
                      <span style={{ color: '#8b5cf6', marginRight: '0.4rem' }}>↑</span>{lever}
                    </p>
                    <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.75rem', color: '#9ca3af', marginLeft: '1.1rem', lineHeight: 1.3, margin: 0 }}>{desc}</p>
                  </div>
                ))}
              </div>
              <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.68rem', color: '#4b5563', marginTop: '0.6rem', marginBottom: 0 }}>Salesforce · McKinsey</p>
            </div>
          </FadeUp>
          {/* Project relevance card */}
          <FadeUp delay={0.45}>
            <div style={{
              background: 'rgba(255,255,255,0.03)',
              border: '1px solid var(--border)',
              borderTop: '2px solid #f472b6',
              borderRadius: 16,
              padding: '1.1rem 1.25rem',
              flex: 1,
            }}>
              <p style={{
                fontFamily: '"JetBrains Mono", monospace',
                fontSize: '2rem',
                fontWeight: 700,
                color: '#f472b6',
                letterSpacing: '-0.04em',
                marginBottom: '0.2rem',
              }}>1,179</p>
              <p style={{
                fontFamily: 'Inter, sans-serif',
                fontSize: '0.78rem',
                color: '#9ca3af',
                lineHeight: 1.4,
              }}>products in our catalog. Depth only creates value when the right item reaches the right user.</p>
              <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.68rem', color: '#4b5563', marginTop: '0.4rem' }}>Project data (post-filter, MIN=3)</p>
            </div>
          </FadeUp>
        </div>
      </div>
      <FadeUp delay={0.8}>
        <p style={{
          fontFamily: 'Inter, sans-serif',
          fontSize: '0.88rem',
          color: '#9ca3af',
          lineHeight: 1.5,
          marginTop: '0.75rem',
          paddingTop: '0.75rem',
          borderTop: '1px solid rgba(255,255,255,0.06)',
        }}>This is the problem we address: making the right products visible to the right users.</p>
      </FadeUp>
    </>
  )
}

function S3Problem() {
  const [numRef, numVis] = useVisibility(0.2)
  const bullets = [
    'Amazon loses revenue when users don\'t find relevant products within 5 seconds',
    '14,552 ratings across 6,990 users — but 99.98% of user-product pairs are silent',
    'Without recommendations, users default to top sellers → long-tail inventory becomes dead stock',
    'Every unmatched product is lost revenue and a frustrated customer',
  ]
  return (
    <>
      <SlideLabel number={3} label="The Problem" />
      <FadeUp delay={0}>
        <h2 className="pres-title" style={{ marginBottom: '0.75rem' }}>
          98% of the Catalog Is Invisible
        </h2>
      </FadeUp>
      <FadeUp delay={0.15}>
        <p style={{
          fontFamily: 'Inter, sans-serif',
          fontSize: '0.95rem',
          color: '#9ca3af',
          lineHeight: 1.65,
          marginBottom: '2rem',
          maxWidth: 580,
        }}>
          Without recommendations, users default to bestsellers — and the rest of the catalog simply doesn't exist
        </p>
      </FadeUp>
      {/* Split layout: bullets left, massive number right */}
      <div className="problem-split">
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
          {bullets.map((b, i) => (
            <FadeUp key={i} delay={0.3 + i * 0.15}>
              <div style={{
                display: 'flex',
                gap: '0.85rem',
                alignItems: 'flex-start',
                background: 'rgba(255,255,255,0.02)',
                border: '1px solid var(--border)',
                borderRadius: 12,
                padding: '0.85rem 1.1rem',
              }}>
                <span style={{ color: '#8b5cf6', flexShrink: 0, marginTop: 1, fontSize: '0.9rem' }}>→</span>
                <span style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.87rem', color: '#d1d5db', lineHeight: 1.55 }}>{b}</span>
              </div>
            </FadeUp>
          ))}
        </div>
        {/* Dominant 99.98% number */}
        <div ref={numRef} className="pres-stat-breathe" style={{
          background: 'rgba(139,92,246,0.05)',
          border: '1px solid rgba(139,92,246,0.2)',
          borderRadius: 20,
          padding: '2.5rem 2rem',
          textAlign: 'center',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
        }}>
          <p className="impact-number" style={{
            fontSize: 'clamp(4rem, 8vw, 6.5rem)',
            color: '#a78bfa',
            textShadow: numVis ? '0 0 50px rgba(139,92,246,0.45)' : 'none',
            transition: 'text-shadow 0.6s ease',
            opacity: numVis ? undefined : 0,
            animation: numVis ? 'numberReveal 0.6s cubic-bezier(0.34,1.56,0.64,1) both' : 'none',
          }}>99.98%</p>
          <p style={{
            fontFamily: 'Inter, sans-serif',
            fontSize: '0.8rem',
            color: '#6b7280',
            marginTop: '0.85rem',
            textTransform: 'uppercase',
            letterSpacing: '0.08em',
            lineHeight: 1.4,
          }}>of all user-product pairs<br />have zero interaction</p>
        </div>
      </div>
      <FadeUp delay={1.1}>
        <p style={{
          fontFamily: 'Inter, sans-serif',
          fontSize: '0.78rem',
          color: '#6b7280',
          marginTop: '0.5rem',
          lineHeight: 1.6,
        }}>
          35% of Amazon's revenue ($251B/yr) is driven by recommendations — yet 98% of the beauty catalog generates zero visibility without them.
        </p>
      </FadeUp>
    </>
  )
}

function S4Stakes() {
  return (
    <>
      <SlideLabel number={4} label="Stakes" />
      <FadeUp delay={0}>
        <h2 className="pres-title" style={{ marginBottom: '2.5rem' }}>
          The Revenue Cost of Invisible Inventory
        </h2>
      </FadeUp>
      {/* Asymmetric: 98% problem hero dominates left (3fr), two business consequence stats stack right (2fr) */}
      <div style={{ display: 'grid', gridTemplateColumns: '3fr 2fr', gap: '1.25rem', marginBottom: '1.5rem', alignItems: 'stretch' }}>

        {/* LEFT: Hero problem — 98% invisible */}
        <FadeUp delay={0.3}>
          <div style={{
            background: 'rgba(244,114,182,0.06)',
            border: '1px solid rgba(244,114,182,0.25)',
            borderRadius: 20,
            padding: '2rem 1.8rem',
            height: '100%',
            boxSizing: 'border-box',
            boxShadow: '0 0 48px rgba(244,114,182,0.18), 0 4px 32px rgba(244,114,182,0.10)',
            position: 'relative',
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
          }}>
            {/* Top gradient line */}
            <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 2, background: 'linear-gradient(90deg, #f472b6, transparent)' }} />
            {/* Icon + tag row */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '1rem' }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#f472b6" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{ opacity: 0.7 }}>
                <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/>
                <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/>
                <line x1="1" y1="1" x2="23" y2="23"/>
              </svg>
              <span style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.62rem', fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', background: 'rgba(244,114,182,0.1)', color: '#f472b6', border: '1px solid rgba(244,114,182,0.2)', padding: '2px 9px', borderRadius: 12 }}>Visibility Gap</span>
            </div>
            {/* Label */}
            <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.68rem', fontWeight: 600, letterSpacing: '0.08em', textTransform: 'uppercase', color: '#6b7280', marginBottom: '0.5rem', marginTop: 0 }}>
              of products are never seen
            </p>
            {/* Main value */}
            <p style={{ fontFamily: '"JetBrains Mono", ui-monospace, monospace', fontSize: '4rem', fontWeight: 700, color: '#f472b6', letterSpacing: '-0.04em', lineHeight: 1, marginBottom: '0.4rem', marginTop: 0 }}>
              98%
            </p>
            {/* Sub-line */}
            <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.8rem', color: '#4b5563', marginBottom: '1rem', marginTop: 0 }}>
              only{' '}
              <span style={{ fontFamily: '"JetBrains Mono", ui-monospace, monospace', fontSize: '0.85rem', color: '#374151' }}>~2%</span>
              {' '}of the catalog is visible to users
            </p>
            {/* Divider */}
            <div style={{ width: '2rem', height: 1, background: 'rgba(244,114,182,0.3)', marginBottom: '0.75rem' }} />
            {/* Consequence chain */}
            <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.78rem', color: '#9ca3af', lineHeight: 1.8, margin: 0 }}>
              Most products are never seen<br />
              <span style={{ color: '#6b7280' }}>→</span> unseen products cannot convert<br />
              <span style={{ color: '#6b7280' }}>→</span> no visibility means zero revenue
            </p>
          </div>
        </FadeUp>

        {/* RIGHT: Two business consequence cards */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>

          {/* Causal header */}
          <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.62rem', fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: '#4b5563', margin: 0, paddingBottom: '0.25rem' }}>
            When visibility improves:
          </p>

          {/* Revenue Lift */}
          <FadeUp delay={0.5}>
            <div style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid var(--border)', borderRadius: 20, padding: '1.4rem 1.2rem 1.2rem', position: 'relative', overflow: 'hidden' }}>
              <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 2, background: 'linear-gradient(90deg, #00f0ff, transparent)' }} />
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', marginBottom: '0.55rem' }}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#00f0ff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ opacity: 0.6 }}>
                  <line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/>
                </svg>
                <span style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.62rem', fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', background: 'rgba(0,240,255,0.1)', color: '#00f0ff', border: '1px solid rgba(0,240,255,0.2)', padding: '2px 9px', borderRadius: 12 }}>Revenue Lift</span>
              </div>
              <p style={{ fontFamily: '"JetBrains Mono", ui-monospace, monospace', fontSize: '2.2rem', fontWeight: 700, color: '#00f0ff', letterSpacing: '-0.04em', textAlign: 'center', margin: '0 0 0.3rem' }}>+25%</p>
              <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.68rem', color: '#6b7280', textAlign: 'center', lineHeight: 1.5, margin: 0 }}>
                Average order value increases when users receive relevant recommendations
              </p>
            </div>
          </FadeUp>

          {/* Order Share */}
          <FadeUp delay={0.7}>
            <div style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid var(--border)', borderRadius: 20, padding: '1.4rem 1.2rem 1.2rem', position: 'relative', overflow: 'hidden' }}>
              <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 2, background: 'linear-gradient(90deg, #8b5cf6, transparent)' }} />
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', marginBottom: '0.55rem' }}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#8b5cf6" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ opacity: 0.6 }}>
                  <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/>
                  <path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>
                </svg>
                <span style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.62rem', fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', background: 'rgba(139,92,246,0.1)', color: '#8b5cf6', border: '1px solid rgba(139,92,246,0.2)', padding: '2px 9px', borderRadius: 12 }}>Order Share</span>
              </div>
              <p style={{ fontFamily: '"JetBrains Mono", ui-monospace, monospace', fontSize: '2.2rem', fontWeight: 700, color: '#8b5cf6', letterSpacing: '-0.04em', textAlign: 'center', margin: '0 0 0.3rem' }}>26%</p>
              <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.68rem', color: '#6b7280', textAlign: 'center', lineHeight: 1.5, margin: 0 }}>
                Orders driven by recommendations from only 7% of traffic
              </p>
            </div>
          </FadeUp>

        </div>
      </div>

      {/* Bottom statement */}
      <FadeUp delay={1.0}>
        <p style={{
          fontFamily: 'Inter, sans-serif',
          fontSize: '0.83rem',
          color: '#9ca3af',
          lineHeight: 1.65,
          textAlign: 'center',
          borderTop: '1px solid rgba(244,114,182,0.1)',
          paddingTop: '1rem',
          margin: 0,
        }}>
          Inventory doesn't generate revenue — visibility does
        </p>
      </FadeUp>
    </>
  )
}

function S5Mission() {
  const pillars = [
    { color: '#00f0ff', title: 'PERSONALIZED', desc: 'Recommendations adapt to each user — even with minimal interaction data' },
    { color: '#8b5cf6', title: 'SCALABLE',      desc: 'Designed to operate reliably despite extreme sparsity and limited data' },
    { color: '#fbbf24', title: 'BUSINESS-READY', desc: 'Deployable system delivering real recommendations — not a theoretical model' },
  ]
  return (
    <>
      <SlideLabel number={5} label="Mission" />
      <FadeUp delay={0}>
        <h2 className="pres-title" style={{ marginBottom: '2rem' }}>One Problem. One Promise.</h2>
      </FadeUp>
      <FadeUp delay={0.2}>
        <div style={{
          background: 'rgba(255,255,255,0.025)',
          border: '1px solid rgba(255,255,255,0.12)',
          borderRadius: 20,
          padding: '2.25rem 2.5rem',
          textAlign: 'center',
          marginBottom: '2.5rem',
          boxShadow: '0 0 40px rgba(255,255,255,0.025)',
        }}>
          <p style={{
            fontFamily: 'Sora, sans-serif',
            fontWeight: 800,
            fontSize: 'clamp(1.2rem,2.5vw,1.65rem)',
            color: '#e8eaed',
            letterSpacing: '-0.02em',
            lineHeight: 1.3,
          }}>
            Which 5 beauty products should we recommend next?
          </p>
        </div>
      </FadeUp>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: '1.25rem' }}>
        {pillars.map(({ color, title, desc }, i) => (
          <FadeUp key={title} delay={0.4 + i * 0.15}>
            <div className="pres-pillar-card" style={{
              background: 'rgba(255,255,255,0.03)',
              borderTop: `2px solid ${color}`,
              borderRadius: 16,
              padding: '1.4rem',
              '--pillar-border-rest': `${color}22`,
              '--pillar-border-hover': `${color}55`,
              '--pillar-glow': `${color}44`,
            }}>
              <p style={{
                fontFamily: 'Sora, sans-serif',
                fontWeight: 800,
                fontSize: '0.72rem',
                color,
                letterSpacing: '0.12em',
                marginBottom: '0.65rem',
              }}>{title}</p>
              <p style={{
                fontFamily: 'Inter, sans-serif',
                fontSize: '0.83rem',
                color: '#c4c9d4',
                lineHeight: 1.55,
              }}>{desc}</p>
            </div>
          </FadeUp>
        ))}
      </div>
    </>
  )
}

function S6DataEnrichment() {
  const [hoveredIdx, setHoveredIdx] = useState(null)
  const steps = [
    {
      num: '01',
      title: 'Deduplication',
      accent: '#00f0ff',
      accentRgb: '0,240,255',
      reduced: true,
      problem: 'Multiple reviews per pair inflate interaction counts.',
      what: 'Latest rating kept per user–product pair.',
      impact: 'Clean signal — 14,552 from 20,000 raw.',
      param: 'Strategy: keep-latest',
    },
    {
      num: '02',
      title: 'Temporal Weighting',
      accent: '#8b5cf6',
      accentRgb: '139,92,246',
      reduced: false,
      problem: 'Old and recent reviews carried equal weight.',
      what: '3-yr half-life decay. 2020 review → 52% weight.',
      impact: 'Training signal reflects current behaviour.',
      param: 'T½ = 1,095 days · Variant A',
    },
    {
      num: '03',
      title: 'Sentiment Augmentation',
      accent: '#f472b6',
      accentRgb: '244,114,182',
      reduced: false,
      problem: 'Star ratings cannot distinguish tone.',
      what: '6,562-term lexicon adjusts ratings ±0.3 stars.',
      impact: 'EffectiveRating encodes what the reviewer meant.',
      param: 'α = 0.3 · 1,904 positive / 4,658 negative terms',
    },
  ]
  return (
    <>
      <SlideLabel number={6} label="Data Enrichment" />
      <FadeUp delay={0}>
        <h2 className="pres-title" style={{ marginBottom: '0.6rem' }}>
          The Signal Was Refined Before Training Could Begin
        </h2>
      </FadeUp>
      <FadeUp delay={0.08}>
        <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.85rem', color: '#6b7280', marginBottom: '1.25rem', lineHeight: 1.5 }}>
          Raw ratings carried noise. Three sequential steps changed the quality of what the model trained on.
        </p>
      </FadeUp>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 0 }}>
        {steps.map((step, i) => {
          const h = hoveredIdx === i
          const glowIntensity = step.reduced ? (h ? 0.28 : 0.16) : (h ? 0.48 : 0.36)
          const bgBase = step.reduced ? (h ? 0.04 : 0.02) : (h ? 0.07 : 0.04)
          const borderAlpha = step.reduced ? (h ? 0.22 : 0.12) : (h ? 0.42 : 0.2)
          const stripeAlpha = step.reduced ? (h ? 0.65 : 0.48) : (h ? 1.0 : 0.82)
          return (
            <div key={step.num}>
              <FadeUp delay={i * 0.18}>
                <div
                  onMouseEnter={() => setHoveredIdx(i)}
                  onMouseLeave={() => setHoveredIdx(null)}
                  style={{
                    background: `rgba(${step.accentRgb}, ${bgBase})`,
                    border: `1px solid rgba(${step.accentRgb}, ${borderAlpha})`,
                    borderLeft: `4px solid rgba(${step.accentRgb}, ${stripeAlpha})`,
                    boxShadow: `-4px 0 ${h ? '28px' : '18px'} rgba(${step.accentRgb}, ${glowIntensity})${h ? `, 0 4px 22px rgba(${step.accentRgb}, 0.08)` : ''}`,
                    borderRadius: 14,
                    padding: '1rem 1.25rem',
                    opacity: step.reduced ? 0.9 : 1,
                    transition: 'background 0.28s ease, border-color 0.28s ease, box-shadow 0.28s ease',
                    cursor: 'default',
                  }}
                >
                  {/* Header */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '0.5rem' }}>
                    <span style={{
                      fontFamily: 'JetBrains Mono, monospace',
                      fontSize: '0.7rem',
                      fontWeight: 700,
                      color: `rgba(${step.accentRgb}, ${step.reduced ? 0.5 : 0.75})`,
                      letterSpacing: '0.06em',
                    }}>{step.num}</span>
                    <p style={{
                      fontFamily: 'Sora, sans-serif',
                      fontWeight: 700,
                      fontSize: '0.95rem',
                      color: step.reduced ? `rgba(${step.accentRgb}, 0.72)` : step.accent,
                    }}>{step.title}</p>
                  </div>
                  {/* Body: 2-col desktop, stacked mobile */}
                  <div className="enrich-body">
                    {/* Problem */}
                    <div>
                      <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.6rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.1em', color: '#374151', marginBottom: '0.25rem' }}>Problem</p>
                      <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.8rem', color: '#6b7280', lineHeight: 1.4, margin: 0 }}>{step.problem}</p>
                    </div>
                    {/* Solution + Impact */}
                    <div>
                      <p style={{ fontFamily: 'Inter, sans-serif', fontWeight: 600, fontSize: '0.8rem', color: '#d1d5db', lineHeight: 1.4, marginBottom: '0.15rem' }}>{step.what}</p>
                      <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.77rem', color: '#9ca3af', lineHeight: 1.4, margin: 0 }}>{step.impact}</p>
                    </div>
                  </div>
                  {/* Param line */}
                  <div style={{ marginTop: '0.6rem', paddingTop: '0.5rem', borderTop: '1px solid rgba(255,255,255,0.04)' }}>
                    <p style={{ fontFamily: 'JetBrains Mono, monospace', fontSize: '0.68rem', color: '#374151', letterSpacing: '0.02em', margin: 0 }}>{step.param}</p>
                  </div>
                </div>
              </FadeUp>
              {i < steps.length - 1 && (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-start', padding: '0.15rem 1.8rem', opacity: 0.22 }}>
                  <span style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.7rem', color: '#00f0ff', lineHeight: 1 }}>↓</span>
                </div>
              )}
            </div>
          )
        })}
      </div>
      <FadeUp delay={0.8}>
        <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.82rem', color: '#4b5563', marginTop: '1rem', lineHeight: 1.5, fontStyle: 'italic', marginBottom: 0 }}>
          These steps didn't clean the data — they changed what the model was trained to learn from.
        </p>
      </FadeUp>
    </>
  )
}

function S7KCoreFilter() {
  const [flowRef, flowVis] = useVisibility(0.2)
  const countUsers        = useCountUp(1109, 1000, flowVis)
  const countProducts     = useCountUp(1179, 1000, flowVis)
  const countInteractions = useCountUp(3632, 1100, flowVis)

  const beforeStats = [
    { label: 'Users',    value: '6,990',  accent: 'pink'    },
    { label: 'Products', value: '8,518',  accent: 'violet'  },
    { label: 'Ratings',  value: '14,552', accent: 'cyan'    },
    { label: 'Sparsity', value: '99.98%', accent: 'emerald' },
  ]

  const zoneLabel = { fontFamily: 'Inter, sans-serif', fontSize: '0.62rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.1em', marginBottom: '0.5rem' }
  const zoneSummary = { fontFamily: 'JetBrains Mono, monospace', fontSize: '0.82rem', fontWeight: 700, letterSpacing: '-0.01em', marginBottom: '0.85rem' }

  const GateBox = ({ mobile = false }) => (
    <div style={{
      background: 'rgba(139,92,246,0.09)',
      border: '1.5px solid rgba(139,92,246,0.45)',
      borderRadius: 14,
      padding: mobile ? '1rem 1.2rem' : '1.5rem 1rem',
      textAlign: 'center',
      display: 'flex',
      flexDirection: mobile ? 'row' : 'column',
      alignItems: 'center',
      justifyContent: 'center',
      gap: '0.55rem',
      minHeight: mobile ? 'auto' : 170,
      boxShadow: '0 0 32px rgba(139,92,246,0.24), inset 0 0 20px rgba(139,92,246,0.06)',
      position: 'relative',
      overflow: 'hidden',
    }}>
      {/* Flow sweep strip */}
      <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: 2, overflow: 'hidden', borderRadius: '0 0 14px 14px' }}>
        <div style={{
          position: 'absolute',
          inset: 0,
          background: 'linear-gradient(90deg, transparent, rgba(139,92,246,0.6), transparent)',
          animation: 'flowRight 3s ease-in-out infinite',
        }} />
      </div>
      <p style={{ fontFamily: 'Sora, sans-serif', fontWeight: 700, fontSize: '0.88rem', color: '#8b5cf6', lineHeight: 1.3 }}>K-Core Filter</p>
      <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.72rem', color: '#6b7280', lineHeight: 1.5 }}>
        {mobile ? '≥3 ratings per user AND product' : <>≥3 ratings per<br />user AND product</>}
      </p>
      <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.65rem', color: '#9ca3af', marginTop: '0.4rem', lineHeight: 1.3 }}>
        Enables: Item-CF · User-CF
      </p>
    </div>
  )

  return (
    <>
      <SlideLabel number={7} label="K-Core Filter" />
      <FadeUp delay={0}>
        <h2 className="pres-title" style={{ marginBottom: '0.3rem', fontSize: 'clamp(1.5rem, 3.5vw, 2.2rem)' }}>
          The Dataset Was Too Sparse for Collaborative Filtering
        </h2>
      </FadeUp>
      <FadeUp delay={0.08}>
        <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.85rem', color: '#9ca3af', marginBottom: '1.2rem', lineHeight: 1.5 }}>
          Collaborative filtering requires shared interactions to calculate similarity. The raw dataset did not meet this bar.
        </p>
      </FadeUp>

      {/* visibility trigger wraps both desktop and mobile layouts */}
      <div ref={flowRef}>
        {/* ── DESKTOP: 3-zone horizontal flow ── */}
        <div
          className="kcore-flow-horizontal"
          style={{ gridTemplateColumns: '1fr 210px 1fr', gap: '1rem', alignItems: 'start', marginBottom: '1.2rem' }}
        >
          {/* Left zone — Before Filter */}
          <FadeUp delay={0}>
            <div style={{ opacity: 0.78 }}>
              <p style={{ ...zoneLabel, color: '#4b5563' }}>Before Filter</p>
              <p style={{ ...zoneSummary, color: '#6b7280' }}>6,990 users · 99.98% sparse</p>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.6rem' }}>
                {beforeStats.map(s => <StatCard key={s.label} {...s} />)}
              </div>
            </div>
          </FadeUp>

          {/* Center gate */}
          <FadeUp delay={0.3}>
            <GateBox />
          </FadeUp>

          {/* Right zone — CF-Ready Subset */}
          <FadeUp delay={0.55}>
            <div>
              <p style={{ ...zoneLabel, color: '#00f0ff' }}>CF-Ready Subset</p>
              <p style={{ ...zoneSummary, color: '#00f0ff' }}>
                {flowVis ? countUsers.toLocaleString() : '1,109'} users · interaction density viable
              </p>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.6rem' }}>
                <StatCard label="Users"        value={flowVis ? countUsers.toLocaleString()        : '1,109'} accent="cyan"    />
                <StatCard label="Products"     value={flowVis ? countProducts.toLocaleString()     : '1,179'} accent="violet"  />
                <StatCard label="Interactions" value={flowVis ? countInteractions.toLocaleString() : '3,632'} accent="pink"    />
                <StatCard label="Sparsity"     value="99.72%"                                                 accent="emerald" />
              </div>
            </div>
          </FadeUp>
        </div>

        {/* ── MOBILE: vertical stack ── */}
        <div className="kcore-flow-vertical" style={{ marginBottom: '1.5rem' }}>
          <FadeUp delay={0.1}>
            <div style={{ opacity: 0.82, marginBottom: '0.5rem' }}>
              <p style={{ ...zoneLabel, color: '#4b5563' }}>Before Filter</p>
              <p style={{ ...zoneSummary, color: '#6b7280' }}>6,990 users · 99.98% sparse</p>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: '0.6rem' }}>
                {beforeStats.map(s => <StatCard key={s.label} {...s} />)}
              </div>
            </div>
          </FadeUp>
          <FadeUp delay={0.3}>
            <div style={{ margin: '1rem 0' }}>
              <GateBox mobile />
            </div>
          </FadeUp>
          <FadeUp delay={0.5}>
            <div>
              <p style={{ ...zoneLabel, color: '#00f0ff' }}>CF-Ready Subset</p>
              <p style={{ ...zoneSummary, color: '#00f0ff' }}>
                {flowVis ? countUsers.toLocaleString() : '1,109'} users
              </p>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: '0.6rem' }}>
                <StatCard label="Users"        value={flowVis ? countUsers.toLocaleString()        : '1,109'} accent="cyan"    />
                <StatCard label="Products"     value={flowVis ? countProducts.toLocaleString()     : '1,179'} accent="violet"  />
                <StatCard label="Interactions" value={flowVis ? countInteractions.toLocaleString() : '3,632'} accent="pink"    />
                <StatCard label="Sparsity"     value="99.72%"                                                 accent="emerald" />
              </div>
            </div>
          </FadeUp>
        </div>
      </div>

      <FadeUp delay={0.65}>
        <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.7rem', color: '#6b7280', marginTop: '0.2rem', marginBottom: '0.75rem', lineHeight: 1.4 }}>
          * Popularity-based recommendations remain available as a fallback for excluded users.
        </p>
      </FadeUp>

      {/* Trade-off panels */}
      <div className="kcore-tradeoff" style={{ marginBottom: '1rem' }}>
        <FadeUp delay={0.7}>
          <div style={{
            background: 'rgba(255,255,255,0.02)',
            border: '1px solid rgba(255,255,255,0.07)',
            borderLeft: '3px solid rgba(244,114,182,0.38)',
            borderRadius: 12,
            padding: '1rem',
            height: '100%',
          }}>
            <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.62rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.1em', color: '#f472b6', marginBottom: '0.5rem' }}>The Trade</p>
            <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.8rem', color: '#9ca3af', lineHeight: 1.5, marginBottom: '0.4rem' }}>
              <strong>84% of users excluded.</strong> Kept only those with ≥3 interactions.
            </p>
            <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.76rem', color: '#6b7280', lineHeight: 1.5, fontStyle: 'italic', margin: 0 }}>
              ~25% of interactions kept (3,632), creating a dense, high-quality subset.
            </p>
          </div>
        </FadeUp>
        <FadeUp delay={0.82}>
          <div style={{
            background: 'rgba(0,240,255,0.03)',
            border: '1px solid rgba(0,240,255,0.12)',
            borderLeft: '3px solid rgba(0,240,255,0.45)',
            boxShadow: '-3px 0 14px rgba(0,240,255,0.2)',
            borderRadius: 12,
            padding: '1rem',
            height: '100%',
          }}>
            <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.62rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.1em', color: '#00f0ff', marginBottom: '0.5rem' }}>What Became Possible</p>
            <ul style={{ listStyle: 'none', display: 'flex', flexDirection: 'column', gap: '0.4rem', margin: 0, padding: 0 }}>
              {['Computable user similarity', 'Reliable item relationships', 'Viable collaborative filtering'].map(item => (
                <li key={item} style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.8rem', color: '#9ca3af', lineHeight: 1.4, display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
                  <span style={{ color: '#00f0ff', flexShrink: 0 }}>·</span>{item}
                </li>
              ))}
            </ul>
          </div>
        </FadeUp>
      </div>

      {/* Closing Statement */}
      <FadeUp delay={0.95}>
        <div style={{
          background: 'rgba(255,255,255,0.02)',
          borderLeft: '3px solid rgba(139,92,246,0.28)',
          borderRadius: 8,
          padding: '0.6rem 0.8rem',
        }}>
          <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.8rem', color: '#d1d5db', lineHeight: 1.5, margin: 0 }}>
            <strong>Density over breadth.</strong> A constrained dataset where every interaction carries weight outperforms a vast, sparse one.
          </p>
        </div>
      </FadeUp>
    </>
  )
}

function S7KCoreThreshold() {
  const [ref, vis] = useVisibility(0.2)

  const min2Metrics = [
    { label: 'Users retained',        value: '1,165',  sub: '+308.8%'          },
    { label: 'Interactions',          value: '4,646',  sub: '+186.8%'          },
    { label: 'Training signal floor', value: '≥ 1',    sub: 'many reduced to 1' },
    { label: 'Item-CF HitRate@5',     value: '0.0083', sub: '−66.2%'           },
    { label: 'Item-CF Coverage@5',    value: '63.46%', sub: '−27.5%'           },
    { label: 'Item overlap',          value: 'weak',   sub: 'similarity unstable' },
  ]

  const min3Metrics = [
    { label: 'Users retained',        value: '285',    sub: 'dense core'           },
    { label: 'Interactions',          value: '1,620',  sub: 'quality signal'       },
    { label: 'Training signal floor', value: '≥ 2',    sub: 'minimum viable signal' },
    { label: 'Item-CF HitRate@5',     value: '0.0246', sub: 'baseline'             },
    { label: 'Item-CF Coverage@5',    value: '87.50%', sub: 'reference'            },
    { label: 'Item overlap',          value: 'viable', sub: 'similarity computable' },
  ]

  return (
    <div ref={ref}>
      <SlideLabel number={8} label="Threshold" />
      <FadeUp delay={0}>
        <h2 className="pres-title" style={{ marginBottom: '0.3rem', fontSize: 'clamp(1.5rem, 3.5vw, 2.2rem)' }}>
          Selecting the K-Core Threshold
        </h2>
      </FadeUp>
      <FadeUp delay={0.08}>
        <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.85rem', color: '#9ca3af', marginBottom: '1rem', lineHeight: 1.5 }}>
          A controlled single-variable experiment compared threshold values on recommendation quality.
        </p>
      </FadeUp>

      {/* Two-column comparison */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.2rem', marginBottom: '1.2rem' }}>

        {/* Left — MIN=2, rejected, pink */}
        <div style={{
          opacity: vis ? undefined : 0,
          animation: vis ? 'slideFromLeft 0.45s ease both' : 'none',
          background: 'rgba(244,114,182,0.04)',
          border: '1px solid rgba(244,114,182,0.14)',
          borderLeft: '3px solid rgba(244,114,182,0.55)',
          borderRadius: 12,
          padding: '1rem',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.6rem',
        }}>
          {/* Header */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.2rem' }}>
            <span style={{ fontFamily: 'JetBrains Mono, monospace', fontWeight: 700, fontSize: '0.95rem', color: '#f472b6', letterSpacing: '-0.01em' }}>MIN = 2</span>
            <span style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.6rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', color: '#f472b6', background: 'rgba(244,114,182,0.12)', border: '1px solid rgba(244,114,182,0.3)', borderRadius: 4, padding: '0.15rem 0.45rem' }}>Wider Net</span>
          </div>

          {/* Metric rows */}
          {min2Metrics.map((m, i) => (
            <div key={m.label} style={{
              opacity: vis ? undefined : 0,
              animation: vis ? 'slideFromLeft 0.45s ease both' : 'none',
              animationDelay: `${0.08 + i * 0.07}s`,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'baseline',
              borderBottom: i < min2Metrics.length - 1 ? '1px solid rgba(244,114,182,0.08)' : 'none',
              paddingBottom: i < min2Metrics.length - 1 ? '0.45rem' : 0,
            }}>
              <span style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.75rem', color: '#9ca3af' }}>{m.label}</span>
              <span style={{ textAlign: 'right' }}>
                <span style={{ fontFamily: 'JetBrains Mono, monospace', fontWeight: 700, fontSize: '0.88rem', color: '#f472b6' }}>{m.value}</span>
                <span style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.65rem', color: '#6b7280', marginLeft: '0.3rem' }}>{m.sub}</span>
              </span>
            </div>
          ))}

          {/* Rejected badge */}
          <div style={{
            opacity: vis ? undefined : 0,
            animation: vis ? 'slideFromLeft 0.45s ease both' : 'none',
            animationDelay: '0.45s',
            marginTop: '0.3rem',
            display: 'flex',
            justifyContent: 'flex-end',
          }}>
            <span style={{
              fontFamily: 'Inter, sans-serif',
              fontSize: '0.6rem',
              fontWeight: 700,
              textTransform: 'uppercase',
              letterSpacing: '0.12em',
              color: '#f472b6',
              background: 'rgba(244,114,182,0.10)',
              border: '1px solid rgba(244,114,182,0.35)',
              borderRadius: 4,
              padding: '0.2rem 0.55rem',
            }}>Rejected</span>
          </div>
        </div>

        {/* Right — MIN=3, chosen, cyan */}
        <div style={{
          opacity: vis ? undefined : 0,
          animation: vis ? 'slideFromRight 0.45s ease both' : 'none',
          background: 'rgba(0,240,255,0.04)',
          border: '1px solid rgba(0,240,255,0.14)',
          borderLeft: '3px solid rgba(0,240,255,0.55)',
          boxShadow: '-3px 0 18px rgba(0,240,255,0.10)',
          borderRadius: 12,
          padding: '1rem',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.6rem',
        }}>
          {/* Header */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.2rem' }}>
            <span style={{ fontFamily: 'JetBrains Mono, monospace', fontWeight: 700, fontSize: '0.95rem', color: '#00f0ff', letterSpacing: '-0.01em' }}>MIN = 3</span>
            <span style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.6rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', color: '#00f0ff', background: 'rgba(0,240,255,0.08)', border: '1px solid rgba(0,240,255,0.3)', borderRadius: 4, padding: '0.15rem 0.45rem' }}>Chosen</span>
          </div>

          {/* Metric rows */}
          {min3Metrics.map((m, i) => (
            <div key={m.label} style={{
              opacity: vis ? undefined : 0,
              animation: vis ? 'slideFromRight 0.45s ease both' : 'none',
              animationDelay: `${0.08 + i * 0.07}s`,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'baseline',
              borderBottom: i < min3Metrics.length - 1 ? '1px solid rgba(0,240,255,0.08)' : 'none',
              paddingBottom: i < min3Metrics.length - 1 ? '0.45rem' : 0,
            }}>
              <span style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.75rem', color: '#9ca3af' }}>{m.label}</span>
              <span style={{ textAlign: 'right' }}>
                <span style={{ fontFamily: 'JetBrains Mono, monospace', fontWeight: 700, fontSize: '0.88rem', color: '#00f0ff' }}>{m.value}</span>
                <span style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.65rem', color: '#6b7280', marginLeft: '0.3rem' }}>{m.sub}</span>
              </span>
            </div>
          ))}

          {/* Selected badge */}
          <div style={{
            opacity: vis ? undefined : 0,
            animation: vis ? 'slideFromRight 0.45s ease both' : 'none',
            animationDelay: '0.45s',
            marginTop: '0.3rem',
            display: 'flex',
            justifyContent: 'flex-end',
          }}>
            <span style={{
              fontFamily: 'Inter, sans-serif',
              fontSize: '0.6rem',
              fontWeight: 700,
              textTransform: 'uppercase',
              letterSpacing: '0.12em',
              color: '#00f0ff',
              background: 'rgba(0,240,255,0.08)',
              border: '1px solid rgba(0,240,255,0.35)',
              borderRadius: 4,
              padding: '0.2rem 0.55rem',
              boxShadow: '0 0 12px rgba(0,240,255,0.25)',
            }}>Selected</span>
          </div>
        </div>
      </div>

      {/* Mechanism panel — the cascade effect */}
      <FadeUp delay={0.7}>
        <div style={{
          background: 'rgba(139,92,246,0.06)',
          border: '1px solid rgba(139,92,246,0.22)',
          borderLeft: '3px solid rgba(139,92,246,0.55)',
          borderRadius: 12,
          padding: '1rem',
          marginBottom: '0.85rem',
          position: 'relative',
          overflow: 'hidden',
        }}>
          {/* Animated sweep strip */}
          <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: 2, overflow: 'hidden', borderRadius: '0 0 12px 12px' }}>
            <div style={{
              position: 'absolute',
              inset: 0,
              background: 'linear-gradient(90deg, transparent, rgba(139,92,246,0.6), transparent)',
              animation: 'flowRight 3.5s ease-in-out infinite',
            }} />
          </div>
          <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.62rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.1em', color: '#8b5cf6', marginBottom: '0.5rem' }}>The Cascade Effect</p>
          <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.82rem', color: '#d1d5db', lineHeight: 1.6, margin: 0 }}>
            MIN=2 admits users with exactly 2 total ratings. After LOO holds one out for testing, many of these borderline users are left training on a{' '}
            <strong style={{ color: '#f472b6' }}>single interaction</strong>. With only one observed preference, similarity becomes weak and unstable: the model has too little signal to identify meaningful neighbors.
            The +186.8% data gain adds volume, but not usable depth. More rows, less signal.
          </p>
        </div>
      </FadeUp>

      {/* Verdict */}
      <FadeUp delay={0.9}>
        <div style={{
          background: 'rgba(255,255,255,0.02)',
          borderLeft: '3px solid rgba(139,92,246,0.28)',
          borderRadius: 8,
          padding: '0.6rem 0.8rem',
        }}>
          <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.8rem', color: '#d1d5db', lineHeight: 1.5, margin: 0 }}>
            <strong>MIN=3 retained.</strong> Collaborative filtering requires signal depth to compute meaningful similarity — not just row count. Every quality metric favored the denser, usable core.
          </p>
        </div>
      </FadeUp>
    </div>
  )
}

// STRONGER MOTION: Opposing slide-in for left/right columns
function S7TechConstraint() {
  const [ref, vis] = useVisibility(0.2)
  const leftItems = [
    '96% of users have fewer than 3 ratings → individual preferences cannot be inferred',
    'Interactions concentrate on a small fraction of items → most products never get exposure',
    'Over 98% of items receive no interactions → most of the catalog cannot surface',
    'Users must understand recommendations → opaque outputs are rejected',
  ]
  const rightItems = [
    '99.98% of user–item pairs have no interaction → most predictions lack signal',
    'Most users share no overlap → similarity cannot be computed reliably',
    'Only 285 active users → complex models overfit immediately',
    'Maximizing relevance and maximizing coverage are fundamentally opposed → any single objective sacrifices the other',
  ]
  return (
    <div ref={ref}>
      <SlideLabel number={9} label="Constraint" />
      <FadeUp delay={0}>
        <h2 className="pres-title" style={{ marginBottom: '2.5rem' }}>
          The Constraints That Shaped the Entire System
        </h2>
      </FadeUp>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.5rem' }}>
        <div>
          <div style={{
            opacity: vis ? undefined : 0,
            animation: vis ? 'slideFromLeft 0.4s ease both' : 'none',
            fontFamily: 'Inter, sans-serif',
            fontSize: '0.72rem',
            fontWeight: 700,
            textTransform: 'uppercase',
            letterSpacing: '0.1em',
            color: '#f472b6',
            marginBottom: '0.85rem',
            paddingBottom: '0.5rem',
            borderBottom: '1px solid rgba(244,114,182,0.25)',
          }}>User &amp; Business</div>
          {leftItems.map((text, i) => (
            <div key={i} style={{
              opacity: vis ? undefined : 0,
              animation: vis ? 'slideFromLeft 0.5s ease both' : 'none',
              animationDelay: `${0.05 + i * 0.12}s`,
              background: 'rgba(244,114,182,0.04)',
              border: '1px solid rgba(244,114,182,0.12)',
              borderLeft: '3px solid rgba(244,114,182,0.6)',
              borderRadius: 12,
              padding: '0.9rem 1rem',
              marginBottom: '0.6rem',
              fontFamily: 'Inter, sans-serif',
              fontSize: '0.82rem',
              color: '#d1d5db',
              lineHeight: 1.55,
            }}>{text}</div>
          ))}
        </div>
        <div>
          <div style={{
            opacity: vis ? undefined : 0,
            animation: vis ? 'slideFromRight 0.4s ease both' : 'none',
            fontFamily: 'Inter, sans-serif',
            fontSize: '0.72rem',
            fontWeight: 700,
            textTransform: 'uppercase',
            letterSpacing: '0.1em',
            color: '#00f0ff',
            marginBottom: '0.85rem',
            paddingBottom: '0.5rem',
            borderBottom: '1px solid rgba(0,240,255,0.25)',
          }}>Technical</div>
          {rightItems.map((text, i) => (
            <div key={i} style={{
              opacity: vis ? undefined : 0,
              animation: vis ? 'slideFromRight 0.5s ease both' : 'none',
              animationDelay: `${0.05 + i * 0.12}s`,
              background: 'rgba(0,240,255,0.04)',
              border: '1px solid rgba(0,240,255,0.12)',
              borderLeft: '3px solid rgba(0,240,255,0.6)',
              borderRadius: 12,
              padding: '0.9rem 1rem',
              marginBottom: '0.6rem',
              fontFamily: 'Inter, sans-serif',
              fontSize: '0.82rem',
              color: '#d1d5db',
              lineHeight: 1.55,
            }}>{text}</div>
          ))}
        </div>
      </div>
      <div style={{
        textAlign: 'center',
        marginTop: '2rem',
        fontFamily: 'Inter, sans-serif',
        fontSize: '0.9rem',
        fontStyle: 'italic',
        color: 'rgba(209,213,219,0.6)',
        letterSpacing: '0.02em',
        opacity: vis ? undefined : 0,
        animation: vis ? 'fadeInUp 0.5s ease both' : 'none',
        animationDelay: '0.7s',
      }}>
        This didn't suggest options — it eliminated them.
      </div>
    </div>
  )
}

function S8ThreeModels() {
  const rows = [
    {
      method: 'Popularity Baseline',
      how: 'Ranks products by temporal-weighted reach — the reliable default',
      role: 'Guarantees recommendations when no user data exists',
      limitation: 'Zero personalization; minimal catalog breadth',
      status: '—',
      color: '#9ca3af',
    },
    {
      method: 'Item-Based CF',
      how: 'Find products similar to what user liked',
      role: 'Drives relevance using learned item relationships',
      limitation: 'Needs ≥3 user ratings to activate',
      status: '✓',
      color: '#00f0ff',
      highlight: true,
    },
    {
      method: 'User-Based CF',
      how: 'Find similar users; recommend their picks',
      role: 'Expands recommendations through similar user patterns',
      limitation: 'Sparse at scale; higher compute overhead',
      status: '✓',
      color: '#8b5cf6',
    },
  ]
  return (
    <>
      <SlideLabel number={11} label="Decision" />
      <FadeUp delay={0}>
        <h2 className="pres-title" style={{ marginBottom: '2rem' }}>
          Three Models — One Deliberate Strategy
        </h2>
      </FadeUp>
      <FadeUp delay={0.1}>
        <div style={{
          display: 'grid',
          gridTemplateColumns: '170px 1fr 1fr 1fr 32px',
          gap: '0.75rem',
          padding: '0.5rem 1.4rem 0.75rem',
          fontFamily: 'Inter, sans-serif',
          fontSize: '0.6rem',
          fontWeight: 700,
          textTransform: 'uppercase',
          letterSpacing: '0.1em',
          color: '#6b7280',
          borderBottom: '1px solid rgba(255,255,255,0.08)',
          marginBottom: '0.5rem',
        }}>
          <span>Method</span><span>How It Works</span><span>Role</span><span>Limitation</span><span></span>
        </div>
      </FadeUp>
      {rows.map(({ method, how, role, limitation, status, color, highlight }, i) => (
        <FadeUp key={method} delay={0.2 + i * 0.2}>
          <div className="model-row" style={{
            display: 'grid',
            gridTemplateColumns: '170px 1fr 1fr 1fr 32px',
            gap: '1.5rem',
            padding: '1.35rem 1.4rem',
            marginBottom: '0.75rem',
            background: highlight
              ? 'rgba(0,240,255,0.06)'
              : 'rgba(255,255,255,0.035)',
            border: highlight
              ? '1px solid rgba(0,240,255,0.3)'
              : `1px solid rgba(255,255,255,0.07)`,
            borderLeft: `3px solid ${color}`,
            borderRadius: 14,
            alignItems: 'start',
            boxShadow: highlight
              ? '0 2px 24px rgba(0,240,255,0.08), inset 0 1px 0 rgba(255,255,255,0.05)'
              : 'inset 0 1px 0 rgba(255,255,255,0.04)',
          }}>
            <p style={{ fontFamily: 'Inter, sans-serif', fontWeight: 700, fontSize: '1rem', color, letterSpacing: '-0.01em' }}>{method}</p>
            <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.82rem', color: '#9ca3af', lineHeight: 1.55 }}>{how}</p>
            <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.82rem', color: '#c4b5fd', lineHeight: 1.55 }}>{role}</p>
            <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.82rem', color: '#6b7280', lineHeight: 1.55 }}>{limitation}</p>
            <p style={{ fontSize: '1rem', color: highlight ? '#34d399' : '#374151', textAlign: 'center', marginTop: '0.1rem' }}>{status}</p>
          </div>
        </FadeUp>
      ))}
      <FadeUp delay={0.85}>
        <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.82rem', color: '#6b7280', marginTop: '1rem', lineHeight: 1.65, fontStyle: 'italic' }}>
          Each method fills a distinct role. Item-CF is the workhorse. User-CF adds serendipity. Popularity is the cold-start safety net. The strategy is the system.
        </p>
      </FadeUp>
    </>
  )
}

function S9TradeOffs() {
  const tradeoffs = [
    {
      left: { label: 'Accuracy', color: '#f472b6' },
      right: { label: 'Diversity', color: '#8b5cf6' },
      body: 'Running Item-CF and User-CF in parallel sacrifices architectural simplicity to gain meaningful coverage across distinct taste profiles.',
      status: 'Balanced',
      statusColor: '#34d399',
    },
    {
      left: { label: 'Performance', color: '#00f0ff' },
      right: { label: 'Explainability', color: '#fbbf24' },
      body: 'Cosine similarity was chosen over matrix factorization because at this scale, auditability and user trust outweigh marginal score gains.',
      status: 'Explainability › Performance',
      statusColor: '#fbbf24',
    },
    {
      left: { label: 'Personalization', color: '#f472b6' },
      right: { label: 'Simplicity', color: '#34d399' },
      body: 'With 285 active users, deep learning introduces noise rather than signal — CF with cosine similarity is both sufficient and interpretable.',
      status: 'Right-sized model',
      statusColor: '#34d399',
    },
  ]
  return (
    <>
      <SlideLabel number={12} label="Trade-Off" />
      <FadeUp delay={0}>
        <h2 className="pres-title" style={{ marginBottom: '2.5rem' }}>
          Every Gain Came With a Deliberate Sacrifice
        </h2>
      </FadeUp>
      {tradeoffs.map(({ left, right, body, status, statusColor }, i) => (
        <FadeUp key={left.label} delay={0.1 + i * 0.25}>
          <div className="pres-duel-row" style={{
            background: 'rgba(255,255,255,0.018)',
            border: '1px solid rgba(255,255,255,0.07)',
            borderLeft: `3px solid ${left.color}`,
            borderRadius: 12,
            padding: '1.1rem 1.4rem',
            marginBottom: '0.85rem',
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', marginBottom: '0.55rem' }}>
              <span style={{ fontFamily: 'Sora, sans-serif', fontWeight: 800, fontSize: '1rem', color: left.color, letterSpacing: '-0.02em', whiteSpace: 'nowrap' }}>
                {left.label}
              </span>
              <span style={{ flex: '0 0 28px', height: '1px', background: 'rgba(255,255,255,0.12)', display: 'block' }} />
              <span style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.68rem', fontWeight: 600, color: '#4b5563', letterSpacing: '0.1em', textTransform: 'uppercase', whiteSpace: 'nowrap' }}>
                vs
              </span>
              <span style={{ flex: '0 0 28px', height: '1px', background: 'rgba(255,255,255,0.12)', display: 'block' }} />
              <span style={{ fontFamily: 'Sora, sans-serif', fontWeight: 800, fontSize: '1rem', color: right.color, letterSpacing: '-0.02em', whiteSpace: 'nowrap' }}>
                {right.label}
              </span>
              <span style={{ flex: 1 }} />
              <span style={{
                fontFamily: 'Inter, sans-serif',
                fontSize: '0.72rem',
                fontWeight: 700,
                color: statusColor,
                background: `${statusColor}1e`,
                border: `1px solid ${statusColor}40`,
                borderRadius: 20,
                padding: '4px 12px',
                whiteSpace: 'nowrap',
              }}>
                {status}
              </span>
            </div>
            <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.82rem', color: '#6b7280', lineHeight: 1.55, margin: 0 }}>
              {body}
            </p>
          </div>
        </FadeUp>
      ))}
    </>
  )
}

// Desktop node card
function PipelineNode({ label, sub, color, isActive, delay, visible }) {
  return (
    <div style={{
      opacity: visible ? undefined : 0,
      animation: visible ? `pipelineStepIn 0.4s ease both ${delay}s` : 'none',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      textAlign: 'center',
      flex: '1 1 0',
      minWidth: 0,
      position: 'relative',
      borderRadius: 18,
      padding: '1.25rem 0.6rem 1rem',
      overflow: 'hidden',
      background: isActive
        ? `radial-gradient(ellipse at top, ${color}25 0%, transparent 70%)`
        : 'transparent',
      border: isActive
        ? `1px solid ${color}66`
        : '1px solid rgba(255,255,255,0.05)',
      boxShadow: isActive ? `0 0 45px ${color}40, 0 0 15px ${color}20` : 'none',
      transform: isActive ? 'scale(1.05)' : 'scale(1)',
      transition: 'all 0.4s cubic-bezier(0.25, 1, 0.5, 1)',
    }}>
      {/* Breathing border overlay — Active only */}
      <div style={{
        position: 'absolute',
        inset: 0,
        opacity: isActive ? 1 : 0,
        transition: 'opacity 0.4s ease',
        pointerEvents: 'none',
      }}>
        <div style={{
          position: 'absolute',
          inset: 0,
          borderRadius: 18,
          border: `1px solid ${color}55`,
          animation: 'glowBreathe 2.8s ease-in-out infinite',
        }} />
      </div>

      {/* Top zone: fixed spacer ensures layout doesn't jump */}
      <div style={{ height: 20, display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 8, flexShrink: 0 }} />

      {/* Circle with pulsating ring for Active */}
      <div style={{ position: 'relative', width: 42, height: 42, flexShrink: 0, marginBottom: 12 }}>
        <div style={{
          position: 'absolute',
          inset: -4,
          opacity: isActive ? 1 : 0,
          transition: 'opacity 0.4s ease',
          pointerEvents: 'none',
        }}>
          <div style={{
            position: 'absolute',
            inset: 0,
            borderRadius: '50%',
            border: `2px solid ${color}`,
            animation: 'pulsateRing 2.2s ease-out infinite',
          }} />
        </div>

        <div style={{
          position: 'absolute',
          inset: 0,
          borderRadius: '50%',
          background: isActive
            ? `radial-gradient(circle at 38% 35%, #ffffff 0%, ${color}ee 30%, ${color}aa 70%, ${color}66 100%)`
            : `radial-gradient(circle at 38% 35%, ${color}bb 0%, ${color}55 100%)`,
          boxShadow: isActive
            ? `0 0 30px ${color}aa, 0 0 16px ${color}dd`
            : `0 0 8px ${color}55`,
          border: isActive ? `1.5px solid ${color}` : `1.5px solid ${color}aa`,
          zIndex: 1,
          transition: 'all 0.4s ease',
        }} />
      </div>

      <p style={{
        fontFamily: 'Sora, sans-serif',
        fontWeight: 700,
        fontSize: '0.75rem',
        color: isActive ? color : `${color}bb`,
        marginBottom: 4,
        lineHeight: 1.2,
        transition: 'color 0.4s ease',
      }}>{label}</p>
      <p style={{
        fontFamily: 'Inter, sans-serif',
        fontSize: '0.62rem',
        color: isActive ? '#8b93a0' : '#5b6270',
        lineHeight: 1.4,
        transition: 'color 0.4s ease',
      }}>{sub}</p>
    </div>
  )
}

// Desktop connector — animated subtly to support soft handoff
function PipelineConnector({ leftColor, rightColor, idx, visible, activeIndex }) {
  const isConnecting = idx === activeIndex
  return (
    <div style={{
      flex: '0 0 22px',
      height: 2,
      marginTop: 66,
      background: `linear-gradient(90deg, ${leftColor}40, ${rightColor}40)`,
      borderRadius: 2,
      overflow: 'hidden',
      position: 'relative',
      flexShrink: 0,
      opacity: visible ? 1 : 0,
      transition: `opacity 0.3s ease ${idx * 0.2 + 0.25}s`,
    }}>
      <div style={{
        position: 'absolute',
        inset: 0,
        background: 'linear-gradient(90deg, transparent, rgba(255,255,255,0.8), transparent)',
        opacity: isConnecting ? 1 : 0,
        animation: isConnecting ? 'flowRight 2s ease-in-out infinite' : 'none',
        transition: 'opacity 0.4s ease',
      }} />
    </div>
  )
}

// Rebuilt: narrative hierarchy — pipeline dominates, K-Core is the turning point
function S10Pipeline() {
  const [ref, vis] = useVisibility(0.15)
  const [activeIndex, setActiveIndex] = useState(0)

  useEffect(() => {
    if (!vis) return
    const interval = setInterval(() => {
      setActiveIndex(prev => (prev + 1) % 6)
    }, 3500) // Journey-paced, 3.5s per node
    return () => clearInterval(interval)
  }, [vis])

  const steps = [
    { label: 'Raw Data',      sub: '14,552 ratings',           color: '#6b7280' },
    { label: 'Enrichment',    sub: 'Sentiment + Temporal',     color: '#f472b6' },
    { label: 'K-Core Filter', sub: '285 users · 416 products', color: '#8b5cf6' },
    { label: 'Model Layer',   sub: 'Item-CF, User-CF, Pop.',   color: '#00f0ff' },
    { label: 'Evaluation',    sub: 'LOO CV · 3 seeds',         color: '#34d399' },
    { label: 'Serving Layer', sub: 'Flask API · React app',    color: '#fbbf24' },
  ]

  // (PipelineNode and PipelineConnector components have been moved to module scope to prevent unmounting on state changes)

  return (
    <div ref={ref}>
      <SlideLabel number={10} label="Decision" />
      <FadeUp delay={0}>
        <h2 className="pres-title" style={{ marginBottom: '2rem' }}>
          Every Pipeline Step Has a Business Justification
        </h2>
      </FadeUp>

      {/* Desktop: horizontal flow — flat siblings, no display:contents */}
      <div className="pipeline-horizontal" style={{ alignItems: 'flex-start', marginBottom: '1.75rem', gap: 0 }}>
        {steps.flatMap(({ label, sub, color }, i) => [
          <PipelineNode
            key={label}
            label={label}
            sub={sub}
            color={color}
            isActive={activeIndex === i}
            delay={i * 0.2}
            visible={vis}
          />,
          i < steps.length - 1 && (
            <PipelineConnector
              key={`conn-${i}`}
              leftColor={color}
              rightColor={steps[i + 1].color}
              idx={i}
              activeIndex={activeIndex}
              visible={vis}
            />
          ),
        ].filter(Boolean))}
      </div>

      {/* Mobile: vertical fallback */}
      <div className="pipeline-vertical" style={{ flexDirection: 'column', marginBottom: '1.75rem' }}>
        {steps.map(({ label, sub, color }, i) => {
          const isActive = activeIndex === i
          const dotSize = 14
          return (
            <div key={label}>
              <div style={{
                opacity: vis ? undefined : 0,
                animation: vis ? `pipelineStepIn 0.4s ease both ${i * 0.2}s` : 'none',
                display: 'flex',
                gap: '0.9rem',
                alignItems: 'center',
                background: isActive
                  ? `radial-gradient(ellipse at left, ${color}25 0%, transparent 60%)`
                  : 'rgba(255,255,255,0.018)',
                border: isActive
                  ? `1px solid ${color}77`
                  : `1px solid rgba(255,255,255,0.05)`,
                borderLeft: isActive
                  ? `4px solid ${color}`
                  : `2.5px solid ${color}aa`,
                borderRadius: 13,
                padding: '0.9rem 1rem',
                boxShadow: isActive ? `0 0 30px ${color}35` : 'none',
                transform: isActive ? 'scale(1.02) translateX(4px)' : 'scale(1) translateX(0)',
                transition: 'all 0.4s cubic-bezier(0.25, 1, 0.5, 1)',
                position: 'relative',
              }}>
                <div style={{ position: 'relative', width: dotSize, height: dotSize, flexShrink: 0 }}>
                  <div style={{
                    position: 'absolute',
                    inset: -3,
                    opacity: isActive ? 1 : 0,
                    transition: 'opacity 0.4s ease',
                    pointerEvents: 'none',
                  }}>
                    <div style={{
                      position: 'absolute',
                      inset: 0,
                      borderRadius: '50%',
                      border: `1.5px solid ${color}`,
                      animation: 'pulsateRing 2.2s ease-out infinite',
                    }} />
                  </div>
                  
                  <div style={{
                    position: 'absolute',
                    inset: 0,
                    borderRadius: '50%',
                    background: isActive ? `radial-gradient(circle, #ffffff 0%, ${color}dd 40%, ${color}88 100%)` : color,
                    boxShadow: isActive ? `0 0 20px ${color}cc, 0 0 8px ${color}` : `0 0 6px ${color}66`,
                    transition: 'all 0.4s ease',
                    zIndex: 1,
                  }} />
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <p style={{ fontFamily: 'Inter, sans-serif', fontWeight: 700, fontSize: '0.82rem', color: isActive ? color : `${color}bb`, lineHeight: 1.2, transition: 'color 0.4s ease' }}>{label}</p>
                  <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.68rem', color: isActive ? '#a0a7b5' : '#5b6270', marginTop: 3, lineHeight: 1.3, transition: 'color 0.4s ease' }}>{sub}</p>
                </div>
              </div>
              {i < steps.length - 1 && (
                <div style={{
                  width: 2,
                  height: 22,
                  background: activeIndex === i ? `linear-gradient(to bottom, ${color}88, ${steps[i+1].color}88)` : 'rgba(255,255,255,0.05)',
                  margin: '0 0 0 1.3rem',
                  transform: vis ? 'scaleY(1)' : 'scaleY(0)',
                  transformOrigin: 'top',
                  transition: `background 0.4s ease, transform 0.2s ease ${i * 0.2 + 0.2}s`,
                }} />
              )}
            </div>
          )
        })}
      </div>

      {/* Evidence band — compressed, secondary */}
      <FadeUp delay={1.4} duration={0.6}>
        <div style={{
          background: 'rgba(139,92,246,0.03)',
          border: '1px solid rgba(139,92,246,0.12)',
          borderRadius: 12,
          padding: '0.9rem 1.2rem',
        }}>
          <p style={{
            fontFamily: 'Inter, sans-serif',
            fontWeight: 600,
            fontSize: '0.68rem',
            color: 'rgba(139,92,246,0.6)',
            marginBottom: '0.6rem',
            letterSpacing: '0.02em',
          }}>The decision that changed everything — K-Core before LOO split</p>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '1.4rem', flexWrap: 'wrap' }}>
            <div>
              <p style={{
                fontFamily: '"JetBrains Mono", monospace',
                fontSize: '1.9rem',
                fontWeight: 700,
                color: '#ef4444',
                lineHeight: 1,
                opacity: vis ? undefined : 0,
                animation: vis ? 'numberReveal 0.6s ease both 1.5s' : 'none',
              }}>52.7%</p>
              <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.62rem', color: '#6b7280', marginTop: 4 }}>wrong order — invalid test cases</p>
            </div>
            <div style={{ width: 1, height: 36, background: 'rgba(255,255,255,0.08)', flexShrink: 0, marginTop: 2 }} />
            <div>
              <p style={{
                fontFamily: '"JetBrains Mono", monospace',
                fontSize: '1.9rem',
                fontWeight: 700,
                color: '#34d399',
                lineHeight: 1,
                opacity: vis ? undefined : 0,
                animation: vis ? 'numberReveal 0.6s ease both 1.7s' : 'none',
              }}>0</p>
              <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.62rem', color: '#6b7280', marginTop: 4 }}>correct order — all users evaluable</p>
            </div>
          </div>
          <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.72rem', color: '#9ca3af', fontWeight: 600, marginTop: '0.55rem' }}>
            Impact: Hit Rate +145%, NDCG +168%, Coverage +31.5% — without changing a single model
          </p>
        </div>
      </FadeUp>
    </div>
  )
}

function S11Metrics() {
  const cards = [
    {
      metric: 'Hit Rate@5',
      business: 'Did we surface something the user would actually click or buy?',
      how: '≥1 held-out item appears in the Top-5 recommendations',
      color: '#00f0ff',
    },
    {
      metric: 'NDCG@5',
      business: 'Are the best products ranked first — or buried at position 5?',
      how: 'Discount factor penalizes lower-ranked correct matches',
      color: '#8b5cf6',
    },
    {
      metric: 'Coverage@5',
      business: 'Are we surfacing the full catalog — or recycling the same top 10 bestsellers?',
      how: '% of all 416 products that appear in at least one Top-5 list',
      color: '#f472b6',
    },
  ]
  return (
    <>
      <SlideLabel number={13} label="Decision" />
      <FadeUp delay={0}>
        <h2 className="pres-title" style={{ marginBottom: '2.5rem' }}>
          We Chose Metrics That Answer Business Questions
        </h2>
      </FadeUp>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', marginBottom: '2rem' }}>
        {cards.map(({ metric, business, how, color }, i) => (
          <FadeUp key={metric} delay={0.15 + i * 0.2}>
            <div style={{
              display: 'grid',
              gridTemplateColumns: '150px 1fr 1fr',
              gap: '1.5rem',
              alignItems: 'center',
              background: 'rgba(255,255,255,0.025)',
              border: '1px solid var(--border)',
              borderLeft: `3px solid ${color}`,
              borderRadius: 14,
              padding: '1.2rem 1.4rem',
              boxShadow: `inset 3px 0 10px ${color}18`,
            }}>
              <p style={{ fontFamily: 'Sora, sans-serif', fontWeight: 800, fontSize: '1.05rem', color, lineHeight: 1.2 }}>{metric}</p>
              <div>
                <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.7rem', fontWeight: 700, color: '#4b5563', textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 5 }}>Business</p>
                <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.8rem', color: '#d1d5db', lineHeight: 1.5 }}>{business}</p>
              </div>
              <div>
                <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.7rem', fontWeight: 700, color: '#4b5563', textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 5 }}>How</p>
                <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.8rem', color: '#9ca3af', lineHeight: 1.5 }}>{how}</p>
              </div>
            </div>
          </FadeUp>
        ))}
      </div>
      <FadeUp delay={0.75}>
        <div style={{
          background: 'rgba(16,185,129,0.06)',
          border: '1px solid rgba(16,185,129,0.28)',
          borderLeft: '3px solid rgba(16,185,129,0.7)',
          borderRadius: 12,
          padding: '0.9rem 1.25rem',
          fontFamily: 'Inter, sans-serif',
          fontSize: '0.83rem',
          color: '#10b981',
          boxShadow: '0 2px 16px rgba(16,185,129,0.08)',
        }}>
          Protocol: LOO × 3 seeds (42, 123, 456) — no leakage, 0 invalid test cases.
        </div>
      </FadeUp>
    </>
  )
}

// HIGH INTENSITY: Massive bare numbers — no cards
function S12ResultsHeadline() {
  const [ref, vis] = useVisibility(0.3)
  const count62  = useCountUp(62,  1000, vis)
  const count47  = useCountUp(47,  1000, vis)

  const stats = [
    { value: `+${count62}%`, label: 'More Hits vs Popularity Baseline', color: '#00f0ff' },
    { value: `${count47}×`,  label: 'More Catalog Exposed',             color: '#34d399' },
    { value: '0',            label: 'Invalid Test Cases',               color: '#8b5cf6' },
  ]
  return (
    <div ref={ref} style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', minHeight: '100vh', paddingTop: '5rem', paddingBottom: '5rem' }}>
      <SlideLabel number={14} label="Result" />
      <FadeUp delay={0} duration={0.6}>
        <h2 className="pres-title" style={{ marginBottom: '0.75rem' }}>
          +62% More Hits.
        </h2>
        <h2 className="pres-title" style={{ marginBottom: '3.5rem' }}>
          47× More Catalog Exposed. Zero Compromises.
        </h2>
      </FadeUp>
      {/* Bare number strip — no card borders, numbers breathe */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 0 }}>
        {stats.map(({ value, label, color }, i) => (
          <div key={label} style={{
            textAlign: 'center',
            padding: '0 1.5rem',
            borderLeft: i > 0 ? '1px solid rgba(255,255,255,0.07)' : 'none',
          }}>
            <p className="impact-number" style={{
              fontSize: 'clamp(3.5rem, 7vw, 5.5rem)',
              color,
              textShadow: vis ? `0 0 40px ${color}55` : 'none',
              transition: 'text-shadow 0.6s ease',
              marginBottom: '0.75rem',
              opacity: vis ? undefined : 0,
              animation: vis ? `numberReveal 0.7s ease both ${i * 0.2}s` : 'none',
            }}>{value}</p>
            <p style={{
              fontFamily: 'Inter, sans-serif',
              fontSize: '0.75rem',
              color: '#6b7280',
              textTransform: 'uppercase',
              letterSpacing: '0.08em',
              lineHeight: 1.5,
            }}>{label}</p>
          </div>
        ))}
      </div>
    </div>
  )
}

// STRONGER MOTION: Bar growth animation
function S13ResultsComparison() {
  const [ref, vis] = useVisibility(0.2)

  const hrBars = [
    { label: 'Item-CF',    value: '2.46%', pct: 100, color: '#00f0ff', winner: true },
    { label: 'User-CF',    value: '~2.3%', pct: 93,  color: '#8b5cf6' },
    { label: 'Popularity', value: '~1.52%',pct: 62,  color: '#f472b6' },
  ]
  const covBars = [
    { label: 'Item-CF',    value: '87%',   pct: 100, color: '#00f0ff', winner: true },
    { label: 'User-CF',    value: '60%',   pct: 69,  color: '#8b5cf6' },
    { label: 'Popularity', value: '1.84%', pct: 2,   color: '#f472b6' },
  ]
  const ndcgBars = [
    { label: 'Item-CF',    value: '1.52%', pct: 100, color: '#00f0ff', winner: true },
    { label: 'User-CF',    value: '1.35%', pct: 89,  color: '#8b5cf6' },
    { label: 'Popularity', value: '0.89%', pct: 59,  color: '#f472b6' },
  ]

  function BarChart({ title, bars, baseDelay }) {
    return (
      <div>
        <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.78rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.1em', color: '#4b5563', marginBottom: '1.1rem' }}>{title}</p>
        {bars.map(({ label, value, pct, color, winner }, i) => (
          <FadeUp key={label} delay={baseDelay + i * 0.12}>
            <div style={{ marginBottom: '1rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <span style={{ fontFamily: 'Inter, sans-serif', fontWeight: 600, fontSize: '0.85rem', color }}>{label}</span>
                  {winner && <span className="winner-badge">Winner</span>}
                </div>
                <span style={{ fontFamily: '"JetBrains Mono", monospace', fontSize: '0.92rem', color: '#e8eaed' }}>{value}</span>
              </div>
              <div style={{ height: 10, background: 'rgba(255,255,255,0.06)', borderRadius: 6, overflow: 'hidden' }}>
                <div style={{
                  height: '100%',
                  background: winner ? `linear-gradient(90deg, ${color}, ${color}cc)` : color,
                  width: vis ? `${pct}%` : '0%',
                  transition: `width 1.3s cubic-bezier(0.22,0.61,0.36,1) ${baseDelay + i * 0.12 + 0.15}s`,
                  borderRadius: 6,
                  boxShadow: winner && vis ? `0 0 12px ${color}60` : 'none',
                  transitionProperty: 'width, box-shadow',
                }} />
              </div>
            </div>
          </FadeUp>
        ))}
      </div>
    )
  }

  return (
    <div ref={ref}>
      <SlideLabel number={14} label="Result" />
      <FadeUp delay={0}>
        <h2 className="pres-title" style={{ marginBottom: '2.5rem' }}>
          Model Comparison — By the Numbers
        </h2>
      </FadeUp>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '2rem' }}>
        <BarChart title="Hit Rate @ 5" bars={hrBars} baseDelay={0.15} />
        <BarChart title="Catalog Coverage @ 5" bars={covBars} baseDelay={0.3} />
        <BarChart title="Ranking Quality — NDCG @ 5" bars={ndcgBars} baseDelay={0.45} />
      </div>
      <FadeUp delay={1.0}>
        <div style={{
          marginTop: '2rem',
          background: 'rgba(0,240,255,0.04)',
          border: '1px solid rgba(0,240,255,0.18)',
          borderLeft: '3px solid rgba(0,240,255,0.65)',
          borderRadius: 12,
          padding: '1.1rem 1.4rem',
          fontFamily: 'Inter, sans-serif',
          fontSize: '0.85rem',
          color: '#d1d5db',
          lineHeight: 1.65,
        }}>
          Item-CF dominates on both dimensions: the best at surfacing what users actually want, and the best at exposing the full catalog. User-CF adds serendipity at a modest coverage cost. Popularity provides safe fallback coverage — nothing more.
        </div>
      </FadeUp>
    </div>
  )
}

function S13Implication() {
  const cards = [
    {
      color: '#00f0ff',
      title: 'Hit Rate: +62% vs Baseline',
      body: 'For every 100 users, 2-3 discover exactly what they\'d buy. At Amazon scale: hundreds of millions of incremental conversions per year.',
    },
    {
      color: '#fbbf24',
      title: 'Coverage: 87% — 47× More Catalog Utilized',
      body: '87% of products become discoverable — vs. 1.84% with popularity alone. Without CF, 98% of inventory generates zero revenue. That is a structural business failure.',
    },
    {
      color: '#8b5cf6',
      title: 'Cold-start handled via Popularity fallback',
      body: '96% of users have fewer than 3 ratings. All are routed to Popularity — zero broken sessions. Every user is served from their very first session. No cold-start gap.',
    },
    {
      color: '#34d399',
      title: 'NDCG 1.52% → best products ranked first',
      body: 'The right product surfaces at position 1, not buried at position 5. Higher ranking quality = higher first-click conversion. Position matters as much as relevance.',
    },
  ]
  return (
    <div>
      <SlideLabel number={15} label="Implication" />
      <FadeUp delay={0}>
        <h2 className="pres-title" style={{ marginBottom: '2.5rem' }}>
          Every Metric Has a Business Consequence
        </h2>
      </FadeUp>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.25rem', alignItems: 'stretch' }}>
        {cards.map(({ color, title, body }, i) => (
          <FadeUp key={title} delay={0.1 + i * 0.12}>
            <div className="pres-card-glow" style={{
              background: `rgba(${color === '#00f0ff' ? '0,240,255' : color === '#fbbf24' ? '251,191,36' : color === '#8b5cf6' ? '139,92,246' : '52,211,153'}, 0.05)`,
              border: `1px solid ${color}33`,
              borderLeft: `3px solid ${color}`,
              borderRadius: 12,
              padding: '1.5rem',
              height: '100%',
              '--pres-glow-radius': '14px',
            }}>
              <p style={{
                fontFamily: 'Inter, sans-serif',
                fontWeight: 700,
                fontSize: '0.95rem',
                color,
                marginBottom: '0.85rem',
                lineHeight: 1.3,
              }}>{title}</p>
              <p style={{
                fontFamily: 'Inter, sans-serif',
                fontSize: '0.85rem',
                color: '#9ca3af',
                lineHeight: 1.7,
              }}>{body}</p>
            </div>
          </FadeUp>
        ))}
      </div>
    </div>
  )
}

function S14LiveSystem({ onCTA }) {
  const bullets = [
    'Enter a real user ID',
    '3 recommendation models run instantly',
    'Results are ranked and explained side-by-side',
  ]
  return (
    <>
      <SlideLabel number={16} label="Live System" />
      <div className="pres-section-halo-cyan" style={{ display: 'flex', gap: '3rem', alignItems: 'flex-start' }}>
        {/* Left column — 40% */}
        <div style={{ flex: '0 0 40%', minWidth: 0 }}>
          <FadeUp delay={0}>
            <h2 className="pres-title" style={{ marginBottom: '1.25rem' }}>
              Real Users, Real Recommendations — In Production
            </h2>
          </FadeUp>
          <FadeUp delay={0.15}>
            <ul style={{ listStyle: 'none', padding: 0, margin: '0 0 1.25rem' }}>
              {bullets.map((b, i) => (
                <li key={i} style={{ display: 'flex', gap: '0.7rem', alignItems: 'flex-start', marginBottom: '0.65rem' }}>
                  <span style={{ color: '#00f0ff', marginTop: 3, flexShrink: 0, fontSize: '1rem', lineHeight: 1.4 }}>›</span>
                  <span style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.9rem', color: '#d1d5db', lineHeight: 1.55 }}>{b}</span>
                </li>
              ))}
            </ul>
          </FadeUp>
          <FadeUp delay={0.3}>
            <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.8rem', color: '#6b7280', lineHeight: 1.55, marginBottom: '2rem' }}>
              No cold start — new users get recommendations immediately.
            </p>
          </FadeUp>
          <FadeUp delay={0.4}>
            <div>
              <div style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.4rem',
                fontFamily: 'Inter, sans-serif',
                fontSize: '0.6rem',
                fontWeight: 700,
                color: '#34d399',
                background: 'rgba(52,211,153,0.1)',
                border: '1px solid rgba(52,211,153,0.2)',
                borderRadius: 20,
                padding: '3px 10px',
                marginBottom: '0.75rem',
                textTransform: 'uppercase',
                letterSpacing: '0.1em',
              }}>
                <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#34d399', display: 'inline-block' }} />
                Live Preview
              </div>
              <div>
                <button
                  onClick={() => onCTA('/')}
                  onMouseEnter={e => { e.currentTarget.style.transform = 'translateY(-2px) scale(1.03)'; e.currentTarget.style.boxShadow = '0 10px 36px rgba(0,240,255,0.35)' }}
                  onMouseLeave={e => { e.currentTarget.style.transform = 'translateY(0) scale(1)'; e.currentTarget.style.boxShadow = '0 4px 18px rgba(0,240,255,0.18)' }}
                  style={{
                    fontFamily: 'Inter, sans-serif',
                    fontSize: '1rem',
                    fontWeight: 700,
                    color: '#06060f',
                    background: 'linear-gradient(135deg, #00f0ff, #00c4cc)',
                    border: 'none',
                    borderRadius: 14,
                    padding: '1.1rem 2.5rem',
                    cursor: 'pointer',
                    transition: 'transform 0.2s ease, box-shadow 0.2s ease',
                    boxShadow: '0 4px 18px rgba(0,240,255,0.18)',
                    display: 'block',
                    width: '100%',
                  }}
                >
                  Open Live Recommender →
                </button>
              </div>
            </div>
          </FadeUp>
        </div>
        {/* Right column — 60% */}
        <FadeUp delay={0.2} style={{ flex: '0 0 calc(60% - 3rem)', minWidth: 0 }}>
          <div
            onMouseEnter={e => {
              e.currentTarget.style.transform = 'rotate(0deg) scale(1.02)'
              e.currentTarget.style.boxShadow = '0 0 60px rgba(0,240,255,0.22), 0 32px 80px rgba(0,0,0,0.6)'
            }}
            onMouseLeave={e => {
              e.currentTarget.style.transform = 'rotate(-1.5deg)'
              e.currentTarget.style.boxShadow = '0 0 40px rgba(0,240,255,0.12), 0 24px 64px rgba(0,0,0,0.55)'
            }}
            style={{
              borderRadius: 14,
              border: '1px solid rgba(0,240,255,0.22)',
              boxShadow: '0 0 40px rgba(0,240,255,0.12), 0 24px 64px rgba(0,0,0,0.55)',
              overflow: 'hidden',
              transform: 'rotate(-1.5deg)',
              transition: 'transform 0.35s ease, box-shadow 0.35s ease',
              cursor: 'pointer',
              height: 480,
            }}
            onClick={() => onCTA('/')}
          >
            <img
              src="/screenshots/recommender.png"
              alt="Live Recommender App"
              style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top', display: 'block' }}
            />
          </div>
        </FadeUp>
      </div>
    </>
  )
}

function S15Dashboard({ onCTA }) {
  const bullets = [
    'Compare recommendation methods side-by-side',
    'Track ranking quality (Hit Rate, NDCG)',
    'Validate data integrity (no invalid test cases)',
  ]
  return (
    <>
      <SlideLabel number={17} label="System Dashboard" />
      <div className="pres-section-halo-violet" style={{ display: 'flex', gap: '3rem', alignItems: 'flex-start' }}>
        {/* Left column — 40% */}
        <div style={{ flex: '0 0 40%', minWidth: 0 }}>
          <FadeUp delay={0}>
            <h2 className="pres-title" style={{ marginBottom: '1.25rem' }}>
              Built-in Evaluation Dashboard — Full Metric Visibility
            </h2>
          </FadeUp>
          <FadeUp delay={0.15}>
            <ul style={{ listStyle: 'none', padding: 0, margin: '0 0 1.25rem' }}>
              {bullets.map((b, i) => (
                <li key={i} style={{ display: 'flex', gap: '0.7rem', alignItems: 'flex-start', marginBottom: '0.65rem' }}>
                  <span style={{ color: '#8b5cf6', marginTop: 3, flexShrink: 0, fontSize: '1rem', lineHeight: 1.4 }}>›</span>
                  <span style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.9rem', color: '#d1d5db', lineHeight: 1.55 }}>{b}</span>
                </li>
              ))}
            </ul>
          </FadeUp>
          <FadeUp delay={0.3}>
            <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.8rem', color: '#6b7280', lineHeight: 1.55, marginBottom: '2rem' }}>
              All metrics are computed directly from the pipeline.
            </p>
          </FadeUp>
          <FadeUp delay={0.4}>
            <div>
              <div style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.4rem',
                fontFamily: 'Inter, sans-serif',
                fontSize: '0.6rem',
                fontWeight: 700,
                color: '#8b5cf6',
                background: 'rgba(139,92,246,0.1)',
                border: '1px solid rgba(139,92,246,0.22)',
                borderRadius: 20,
                padding: '3px 10px',
                marginBottom: '0.75rem',
                textTransform: 'uppercase',
                letterSpacing: '0.1em',
              }}>
                <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#8b5cf6', display: 'inline-block' }} />
                Live Preview
              </div>
              <div>
                <button
                  onClick={() => onCTA('/evaluation')}
                  onMouseEnter={e => { e.currentTarget.style.transform = 'translateY(-2px) scale(1.03)'; e.currentTarget.style.boxShadow = '0 10px 36px rgba(139,92,246,0.3)'; e.currentTarget.style.background = 'rgba(139,92,246,0.16)' }}
                  onMouseLeave={e => { e.currentTarget.style.transform = 'translateY(0) scale(1)'; e.currentTarget.style.boxShadow = '0 4px 18px rgba(139,92,246,0.14)'; e.currentTarget.style.background = 'rgba(139,92,246,0.09)' }}
                  style={{
                    fontFamily: 'Inter, sans-serif',
                    fontSize: '1rem',
                    fontWeight: 700,
                    color: '#c4b5fd',
                    background: 'rgba(139,92,246,0.09)',
                    border: '1px solid rgba(139,92,246,0.4)',
                    borderRadius: 14,
                    padding: '1.1rem 2.5rem',
                    cursor: 'pointer',
                    transition: 'transform 0.2s ease, box-shadow 0.2s ease, background 0.2s ease',
                    boxShadow: '0 4px 18px rgba(139,92,246,0.14)',
                    display: 'block',
                    width: '100%',
                  }}
                >
                  Open Evaluation Dashboard →
                </button>
              </div>
            </div>
          </FadeUp>
        </div>
        {/* Right column — 60% */}
        <FadeUp delay={0.2} style={{ flex: '0 0 calc(60% - 3rem)', minWidth: 0 }}>
          <div
            onMouseEnter={e => {
              e.currentTarget.style.transform = 'rotate(0deg) scale(1.02)'
              e.currentTarget.style.boxShadow = '0 0 60px rgba(139,92,246,0.22), 0 32px 80px rgba(0,0,0,0.6)'
            }}
            onMouseLeave={e => {
              e.currentTarget.style.transform = 'rotate(-1.5deg)'
              e.currentTarget.style.boxShadow = '0 0 40px rgba(139,92,246,0.12), 0 24px 64px rgba(0,0,0,0.55)'
            }}
            style={{
              borderRadius: 14,
              border: '1px solid rgba(139,92,246,0.22)',
              boxShadow: '0 0 40px rgba(139,92,246,0.12), 0 24px 64px rgba(0,0,0,0.55)',
              overflow: 'hidden',
              transform: 'rotate(-1.5deg)',
              transition: 'transform 0.35s ease, box-shadow 0.35s ease',
              cursor: 'pointer',
              height: 480,
            }}
            onClick={() => onCTA('/evaluation')}
          >
            <img
              src="/screenshots/evaluation.png"
              alt="Evaluation Dashboard"
              style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top', display: 'block' }}
            />
          </div>
        </FadeUp>
      </div>
    </>
  )
}

function S16TradeOffHonesty() {
  const limitations = [
    {
      tag: 'Offline Evaluation',
      title: 'Offline metrics are conservative in sparse data',
      body: 'Leave-one-out evaluation on sparse explicit ratings gives a lower-bound estimate of performance. Real-world behavior can be stronger, but is not measured here.',
      color: '#fbbf24',
    },
    {
      tag: 'Cold-Start Coverage',
      title: 'Most users cannot be personalized yet',
      body: '96% of users have fewer than 3 ratings, so collaborative personalization cannot activate for them. Coverage is maintained through fallback recommendations.',
      color: '#34d399',
    },
    {
      tag: 'Limited Signals',
      title: 'No behavioral feedback is used',
      body: 'The system relies on explicit ratings only. Clicks, views, and dwell time are not yet integrated, which limits signal volume and learning depth.',
      color: '#f472b6',
    },
    {
      tag: 'Operational Model',
      title: 'Updates require offline retraining',
      body: 'The current system is static once deployed. New data improves recommendations only after a manual retraining cycle.',
      color: '#8b5cf6',
    },
  ]
  return (
    <>
      <SlideLabel number={18} label="Limitations" />
      <FadeUp delay={0}>
        <h2 className="pres-title" style={{ marginBottom: '2.5rem' }}>Current Limitations</h2>
      </FadeUp>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
        {limitations.map(({ tag, title, body, color }, i) => (
          <FadeUp key={tag} delay={0.1 + i * 0.15}>
            <div style={{
              background: `rgba(255,255,255,0.025)`,
              border: '1px solid var(--border)',
              borderTop: `3px solid ${color}`,
              borderRadius: 14,
              padding: '1.2rem 1.35rem',
              height: '100%',
            }}>
              <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.7rem', fontWeight: 700, color, textTransform: 'uppercase', letterSpacing: '0.1em', marginBottom: '0.5rem' }}>{tag}</p>
              <p style={{ fontFamily: 'Inter, sans-serif', fontWeight: 700, fontSize: '0.9rem', color: '#e8eaed', marginBottom: '0.7rem', lineHeight: 1.4 }}>{title}</p>
              <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.8rem', color: '#9ca3af', lineHeight: 1.6 }}>{body}</p>
            </div>
          </FadeUp>
        ))}
      </div>
      <FadeUp delay={0.75}>
        <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.75rem', color: '#9ca3af', textAlign: 'center', marginTop: '2rem', letterSpacing: '0.05em' }}>These limits define the next phase of the system.</p>
      </FadeUp>
    </>
  )
}

// ─── S17 Decision Map ────────────────────────────────────────────────────────


const S17_NODES = [
  {
    id: 'implicit', step: 1,
    title: 'Implicit Feedback Integration',
    impact: 'Unlocks personalization for nearly all users',
    why: 'Highest ROI — no model rewrite required',
    rationale: 'Maximum reach with minimum investment — the definition of a Quick Win',
    feasibility: 'Easy', priority: 'HIGH', color: '#34d399',
    x: 22, y: 18,
  },
  {
    id: 'hybrid', step: 2,
    title: 'Hybrid CF + Content Filtering',
    impact: 'Solves cold-start for users and products simultaneously',
    why: 'Next step after stronger behavior signals are in place',
    rationale: 'High impact, but depends on implicit data — this comes second, not first',
    feasibility: 'Medium', priority: 'HIGH', color: '#34d399',
    x: 46, y: 24,
  },
  {
    id: 'svd', step: 3,
    title: 'Matrix Factorization (SVD / ALS)',
    impact: 'Raises the ranking ceiling once data density supports it',
    why: 'Justified only when active users exceed 10K',
    rationale: 'High potential but data-conditional — earns its position when scale arrives',
    feasibility: 'Hard', priority: 'MEDIUM', color: '#fbbf24',
    x: 76, y: 19,
  },
  {
    id: 'retraining', step: 4,
    title: 'Real-Time Retraining Pipeline',
    impact: 'Keeps recommendations current as behavior shifts',
    why: 'Critical at seasonal and trend-velocity scale',
    rationale: 'High effort for medium ROI — pays off once traffic and model are stable',
    feasibility: 'Hard', priority: 'MEDIUM', color: '#fbbf24',
    x: 72, y: 57,
  },
  {
    id: 'ab', step: 5,
    title: 'A/B Testing Framework',
    impact: 'Validates model selection with real business metrics',
    why: 'Meaningful only after the serving layer is stable',
    rationale: 'Low urgency now — LOO validation is sufficient, this closes the loop at scale',
    feasibility: 'Medium', priority: 'LOW', color: '#6b7280',
    x: 28, y: 63,
  },
]

function useMapScrollStep(outerRef, nSteps) {
  const [step, setStep] = useState(0)
  useEffect(() => {
    function update() {
      if (!outerRef.current) return
      const rect = outerRef.current.getBoundingClientRect()
      const h = outerRef.current.offsetHeight - window.innerHeight
      if (h <= 0) return
      const scrolled = Math.max(0, -rect.top)
      const progress = Math.min(1, scrolled / h)
      setStep(Math.min(nSteps - 1, Math.floor(progress * nSteps)))
    }
    window.addEventListener('scroll', update, { passive: true })
    update()
    return () => window.removeEventListener('scroll', update)
  }, [outerRef, nSteps])
  return step
}

function S17Roadmap() {
  const outerRef = useRef(null)
  const [sectionVisible, setSectionVisible] = useState(false)
  const [isMobile] = useState(() => typeof window !== 'undefined' ? window.innerWidth < 768 : false)
  
  const step = useMapScrollStep(outerRef, 7)
  const isOverview = step === 6

  useEffect(() => {
    const el = outerRef.current
    if (!el) return
    const obs = new IntersectionObserver(
      ([e]) => { if (e.isIntersecting) setSectionVisible(true) },
      { threshold: 0.02 } 
    )
    obs.observe(el)
    return () => obs.disconnect()
  }, [])

  const activeNode = step >= 1 && step <= 5 ? S17_NODES.find(n => n.step === step) : null
  const panX = activeNode ? (activeNode.x - 50) * -0.06 : 0
  const panY = activeNode ? (activeNode.y - 50) * -0.04 : 0

  function getNodeState(node) {
    if (isOverview) return 'overview'
    if (step === 0) return 'seed'
    if (node.step === step) return 'active'
    if (node.step < step) return 'visited'
    return 'pending'
  }

  // ── Mobile: vertical strategic timeline ──────────────────────────────────
  if (isMobile) {
    return (
      <div ref={outerRef} id="s18" style={{ minHeight: '100vh', padding: '5rem 1.5rem 4rem' }}>
        <SlideLabel number={19} label="Roadmap" />
        <FadeUp delay={0} duration={0.8}>
          <h2 className="pres-title" style={{ marginBottom: '2rem' }}>
            Prioritized by ROI: What Matters Next and Why
          </h2>
        </FadeUp>
        <div style={{ position: 'relative', paddingLeft: '2rem' }}>
          <div style={{
            position: 'absolute', left: 6, top: 8, bottom: 8,
            width: 1,
            background: 'linear-gradient(to bottom, #34d399 0%, #fbbf24 60%, #6b7280 100%)',
            opacity: 0.3,
          }} />
          {S17_NODES.map((node, ni) => (
            <div key={node.id} style={{
              position: 'relative', marginBottom: '1.5rem',
              opacity: 0,
              animation: sectionVisible ? `calmIn 0.7s ease both ${ni * 0.14}s` : 'none',
            }}>
              <div style={{
                position: 'absolute', left: -26, top: 7,
                width: 8, height: 8, borderRadius: '50%',
                background: node.color, boxShadow: `0 0 8px ${node.color}55`,
              }} />
              <div style={{
                background: 'rgba(255,255,255,0.025)',
                border: '1px solid rgba(255,255,255,0.06)',
                borderLeft: `3px solid ${node.color}`,
                borderRadius: 10, padding: '0.75rem 0.9rem',
              }}>
                <p style={{ fontFamily: 'Inter, sans-serif', fontWeight: 700, fontSize: '0.83rem', color: '#e8eaed', marginBottom: 5 }}>{node.title}</p>
                <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.71rem', color: '#9ca3af', lineHeight: 1.5, marginBottom: 3 }}>
                  <span style={{ color: node.color, opacity: 0.8, fontWeight: 600 }}>Impact · </span>{node.impact}
                </p>
                <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.71rem', color: '#9ca3af', lineHeight: 1.5, marginBottom: 8 }}>
                  <span style={{ color: node.color, opacity: 0.8, fontWeight: 600 }}>Why now · </span>{node.why}
                </p>
                <div style={{ display: 'flex', gap: 6 }}>
                  <span style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.6rem', fontWeight: 600, padding: '2px 7px', borderRadius: 999, background: 'rgba(255,255,255,0.06)', color: '#9ca3af', border: '1px solid rgba(255,255,255,0.1)' }}>{node.feasibility}</span>
                  <span style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.6rem', fontWeight: 700, padding: '2px 7px', borderRadius: 999, background: `${node.color}15`, color: node.color, border: `1px solid ${node.color}35` }}>{node.priority}</span>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    )
  }

  // ── Desktop: scroll-driven 2D decision matrix ─────────────────────────────
  return (
    <div ref={outerRef} id="s18" style={{ height: '700vh', position: 'relative' }}>
      <div style={{ position: 'sticky', top: 0, height: '100vh', overflow: 'hidden' }}>
        <div style={{
          maxWidth: 1100, margin: '0 auto', height: '100%',
          display: 'flex', flexDirection: 'column',
          padding: '1.4rem 2rem 1rem 4rem', boxSizing: 'border-box',
        }}>

          {/* ── Header ── */}
          <div style={{ flexShrink: 0, marginBottom: '0.55rem' }}>
            <SlideLabel number={19} label="Roadmap" />
            <h2 className="pres-title" style={{
              marginBottom: 0,
              opacity: sectionVisible ? undefined : 0,
              animation: sectionVisible ? 'cardIn 0.6s ease both' : 'none',
            }}>
              Prioritized by ROI: What Matters Next and Why
            </h2>
          </div>

          {/* ── Matrix area ── */}
          <div style={{ flex: 1, position: 'relative', minHeight: 0, marginLeft: 36 }}>

            {/* Ambient quadrant glow */}
            <div style={{
              position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 0,
              borderRadius: 12,
              background: activeNode
                ? `radial-gradient(ellipse 55% 55% at ${activeNode.x}% ${activeNode.y}%, ${activeNode.color}10 0%, transparent 60%)`
                : 'transparent',
              transition: 'background 1s ease',
            }} />

            {/* Camera pan wrapper */}
            <div style={{
              position: 'absolute', inset: 0, zIndex: 1,
              transform: `translate(${panX}vw, ${panY}vh)`,
              transition: 'transform 0.8s cubic-bezier(0.4, 0, 0.2, 1)',
            }}>

              {/* Matrix background + grid */}
              <div style={{
                position: 'absolute', inset: 0, borderRadius: 12,
                border: '1px solid rgba(255,255,255,0.06)',
                backgroundImage: [
                  'linear-gradient(rgba(255,255,255,0.018) 1px, transparent 1px)',
                  'linear-gradient(90deg, rgba(255,255,255,0.018) 1px, transparent 1px)',
                ].join(','),
                backgroundSize: '25% 25%',
                opacity: sectionVisible ? 1 : 0,
                transition: 'opacity 0.35s ease 0.05s',
              }} />

              {/* Center cross dividers */}
              <div style={{
                position: 'absolute', left: '50%', top: 0, bottom: 0, width: 1,
                background: 'rgba(255,255,255,0.07)',
                opacity: sectionVisible ? 1 : 0,
                transition: 'opacity 0.4s ease 0.1s',
              }} />
              <div style={{
                position: 'absolute', top: '50%', left: 0, right: 0, height: 1,
                background: 'rgba(255,255,255,0.07)',
                opacity: sectionVisible ? 1 : 0,
                transition: 'opacity 0.4s ease 0.1s',
              }} />

              {/* Quadrant labels */}
              {[
                { label: 'IMMEDIATE ROI',        left: '3%',  top: '6%' },
                { label: 'STRATEGIC INVESTMENT', left: '53%', top: '6%' },
                { label: 'CONDITIONAL VALUE',    left: '3%',  top: '54%' },
                { label: 'LATER · NOT YET',      left: '53%', top: '54%' },
              ].map(({ label, left, top }) => (
                <div key={label} style={{
                  position: 'absolute', left, top,
                  fontFamily: 'Inter, sans-serif', fontSize: '0.57rem', fontWeight: 700,
                  letterSpacing: '0.12em', textTransform: 'uppercase',
                  color: isOverview ? 'rgba(255,255,255,0.44)' : 'rgba(255,255,255,0.09)',
                  transition: 'color 0.7s ease',
                  pointerEvents: 'none',
                  opacity: sectionVisible ? 1 : 0,
                  animation: sectionVisible ? 'calmIn 0.5s ease both 0.2s' : 'none',
                }}>
                  {label}
                </div>
              ))}

              {/* One-time light sweep on step 0 */}
              {sectionVisible && step === 0 && (
                <div style={{
                  position: 'absolute', inset: 0, borderRadius: 12, pointerEvents: 'none', zIndex: 20,
                  background: 'linear-gradient(90deg, transparent 10%, rgba(255,255,255,0.02) 50%, transparent 90%)',
                  animation: 'lightSweep 0.9s ease forwards',
                  animationDelay: '0.85s',
                  overflow: 'hidden',
                }} />
              )}

              {/* ── Nodes ── */}
              {S17_NODES.map((node, ni) => {
                const nodeState = getNodeState(node)
                const isActive  = nodeState === 'active'
                const isVisited = nodeState === 'visited'
                const isSeed    = nodeState === 'seed'
                const isPending = nodeState === 'pending'
                const isOvr     = nodeState === 'overview'

                const dotSz = isOvr ? 14 : isActive ? 11 : isVisited ? 12 : 8
                const dotOp = isOvr ? 0.8 : isActive ? 1 : isVisited ? 0.6 : (isSeed || isPending) ? 0.22 : 0

                const openLeft = node.x > 55
                const openUp   = node.y > 55

                return (
                  <div key={node.id} style={{
                    position: 'absolute',
                    left: `${node.x}%`, top: `${node.y}%`,
                    transform: 'translate(-50%, -50%)',
                    zIndex: isActive ? 20 : 10,
                  }}>

                    {/* Expanded detail panel */}
                    <div style={{
                      position: 'absolute',
                      ...(openLeft ? { right: 18 } : { left: 18 }),
                      ...(openUp   ? { bottom: -4 } : { top: -8 }),
                      width: isActive ? 284 : 0,
                      opacity: isActive ? 1 : 0,
                      pointerEvents: isActive ? 'auto' : 'none',
                      background: 'rgba(10, 12, 20, 0.94)',
                      border: `1px solid ${node.color}40`,
                      borderLeft: `3px solid ${node.color}`,
                      borderRadius: 14,
                      padding: isActive ? '0.9rem 1rem 0.8rem' : '0',
                      overflow: 'hidden',
                      boxShadow: isActive ? `0 0 36px ${node.color}28, 0 0 90px ${node.color}14, inset 0 0 28px ${node.color}05` : 'none',
                      transition: 'opacity 0.5s cubic-bezier(0.4,0,0.2,1), width 0.5s cubic-bezier(0.4,0,0.2,1), padding 0.5s cubic-bezier(0.4,0,0.2,1)',
                      whiteSpace: 'normal', zIndex: 10,
                    }}>
                      {isActive && (
                        <div style={{ animation: 'cardIn 0.4s ease both 0.18s' }}>
                          <p style={{ fontFamily: 'Inter, sans-serif', fontWeight: 700, fontSize: '0.85rem', color: '#eef0f4', marginBottom: 7, lineHeight: 1.3 }}>
                            {node.title}
                          </p>
                          <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.71rem', color: '#9ca3af', lineHeight: 1.5, marginBottom: 4 }}>
                            <span style={{ color: node.color, opacity: 0.85, fontWeight: 600 }}>Impact · </span>{node.impact}
                          </p>
                          <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.71rem', color: '#9ca3af', lineHeight: 1.5, marginBottom: 4 }}>
                            <span style={{ color: node.color, opacity: 0.85, fontWeight: 600 }}>Why now · </span>{node.why}
                          </p>
                          <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.67rem', color: '#52586a', lineHeight: 1.45, marginBottom: 9, fontStyle: 'italic' }}>
                            <span style={{ color: node.color, opacity: 0.5, fontWeight: 600, fontStyle: 'normal' }}>Why here · </span>{node.rationale}
                          </p>
                          <div style={{ display: 'flex', gap: 6 }}>
                            <span style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.61rem', fontWeight: 600, padding: '2px 8px', borderRadius: 999, background: 'rgba(255,255,255,0.06)', color: '#9ca3af', border: '1px solid rgba(255,255,255,0.1)' }}>
                              {node.feasibility}
                            </span>
                            <span style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.61rem', fontWeight: 700, padding: '2px 8px', borderRadius: 999, background: `${node.color}14`, color: node.color, border: `1px solid ${node.color}35` }}>
                              {node.priority}
                            </span>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Node dot */}
                    <div style={{
                      width: dotSz, height: dotSz, borderRadius: '50%',
                      background: node.color,
                      opacity: sectionVisible ? dotOp : 0,
                      transform: sectionVisible ? 'scale(1)' : 'scale(0.3)',
                      boxShadow: isActive
                        ? `0 0 0 4px ${node.color}1e, 0 0 18px ${node.color}50, 0 0 38px ${node.color}28`
                        : isVisited || isOvr
                        ? `0 0 8px ${node.color}40`
                        : 'none',
                      transition: `opacity 0.45s ease ${sectionVisible ? 0.35 + ni * 0.06 : 0}s, transform 0.45s ease ${sectionVisible ? 0.3 + ni * 0.06 : 0}s, width 0.45s ease, height 0.45s ease, box-shadow 0.5s ease`,
                      position: 'relative', zIndex: 2, flexShrink: 0,
                    }} />

                    {/* Node label (visited / pending / overview) */}
                    {(isVisited || isOvr || (isPending && step > 0)) && (
                      <div style={{
                        position: 'absolute', top: '100%', left: '50%',
                        transform: 'translateX(-50%)', marginTop: 5,
                        textAlign: 'center', whiteSpace: 'nowrap',
                        fontFamily: 'Inter, sans-serif', fontSize: '0.59rem',
                        fontWeight: isOvr ? 600 : 500,
                        color: isOvr ? '#c0c5ce' : '#5c6370',
                        opacity: isOvr ? 0.85 : isVisited ? 0.55 : 0.3,
                        transition: 'all 0.5s ease',
                        pointerEvents: 'none', maxWidth: 88, lineHeight: 1.3,
                      }}>
                        {node.title.length > 22 ? node.title.slice(0, 21) + '…' : node.title}
                      </div>
                    )}

                    {/* Overview priority badge */}
                    {isOvr && (
                      <div style={{
                        position: 'absolute', top: 'calc(100% + 24px)', left: '50%',
                        transform: 'translateX(-50%)',
                        fontFamily: 'Inter, sans-serif', fontSize: '0.54rem', fontWeight: 700,
                        color: node.color, opacity: 0.6,
                        letterSpacing: '0.06em', whiteSpace: 'nowrap',
                      }}>
                        {node.priority}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>

            {/* Y-axis label (outside pan container) */}
            <div style={{
              position: 'absolute', left: -48, top: '50%',
              transform: 'translateY(-50%) rotate(-90deg)',
              fontFamily: 'Inter, sans-serif', fontSize: '0.58rem', fontWeight: 600,
              letterSpacing: '0.08em', color: '#3d4452', whiteSpace: 'nowrap',
              opacity: sectionVisible ? 1 : 0,
              transition: 'opacity 0.5s ease 0.3s', pointerEvents: 'none',
            }}>
              IMPACT ↑
            </div>

            {/* X-axis labels (outside pan container) */}
            <div style={{
              position: 'absolute', bottom: -22, left: 0, right: 0,
              display: 'flex', justifyContent: 'space-between',
              fontFamily: 'Inter, sans-serif', fontSize: '0.58rem', fontWeight: 600,
              letterSpacing: '0.08em', color: '#3d4452',
              opacity: sectionVisible ? 1 : 0,
              transition: 'opacity 0.5s ease 0.3s', pointerEvents: 'none',
            }}>
              <span>← EASIER</span>
              <span>HARDER →</span>
            </div>
          </div>

          {/* ── Bottom bar ── */}
          <div style={{
            flexShrink: 0, marginTop: '1.6rem', marginLeft: 36,
            display: 'flex', alignItems: 'center', justifyContent: 'space-between', minHeight: 32,
          }}>
            {/* Left: scroll hint / step counter / overview caption */}
            <div style={{ flex: 1, paddingRight: 16 }}>
              {step === 0 && sectionVisible && (
                <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.67rem', color: '#3d4452', margin: 0, animation: 'calmIn 0.5s ease both 1.1s', opacity: 0 }}>
                  Scroll to navigate the decision map
                </p>
              )}
              {step >= 1 && step <= 5 && (
                <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.67rem', color: '#3d4452', margin: 0 }}>
                  Initiative {step} of 5
                </p>
              )}
              {isOverview && (
                <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.72rem', color: '#9ca3af', lineHeight: 1.55, margin: 0, maxWidth: 520, animation: 'calmIn 0.6s ease both 0.3s', opacity: 0 }}>
                  High-impact, low-effort initiatives come first. Hard bets wait for data. Everything else waits for scale.
                </p>
              )}
            </div>

            {/* Right: 5 progress dots + overview legend */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexShrink: 0 }}>
              <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
                {S17_NODES.map(node => {
                  const filled = step >= node.step
                  return (
                    <div key={node.id} style={{
                      width: filled ? 8 : 5, height: filled ? 8 : 5,
                      borderRadius: '50%',
                      background: filled ? node.color : 'rgba(255,255,255,0.1)',
                      boxShadow: filled ? `0 0 6px ${node.color}50` : 'none',
                      transition: 'all 0.35s ease',
                    }} />
                  )
                })}
              </div>
              {isOverview && (
                <div style={{ display: 'flex', gap: 10, animation: 'calmIn 0.5s ease both 0.4s', opacity: 0 }}>
                  {[{ label: 'HIGH', color: '#34d399' }, { label: 'MED', color: '#fbbf24' }, { label: 'LOW', color: '#6b7280' }].map(({ label, color }) => (
                    <span key={label} style={{ display: 'flex', alignItems: 'center', gap: 4, fontFamily: 'Inter, sans-serif', fontSize: '0.59rem', color: '#9ca3af', opacity: 0.65 }}>
                      <span style={{ width: 6, height: 6, borderRadius: '50%', background: color, display: 'inline-block' }} />
                      {label}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function S18Closing() {
  const pillars = ['Real Data', 'Intentional Design', 'Business-First Metrics', 'Production Ready']
  const finalMetrics = [
    { value: '2.46%', label: 'Hit Rate@5 (CF Models)', color: '#00f0ff' },
    { value: '+62%',  label: 'vs Popularity Baseline', color: '#34d399' },
    { value: '87%',   label: 'Catalog Coverage',       color: '#8b5cf6' },
    { value: '0',     label: 'Invalid Test Cases',     color: '#f472b6' },
  ]
  return (
    <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', minHeight: '100vh', paddingTop: '6rem', paddingBottom: '6rem' }}>
      <SlideLabel number={20} label="Closing" />
      <FadeUp delay={0} duration={0.8}>
        <h2 className="pres-title" style={{ marginBottom: '2rem' }}>
          From Sparse Signals to<br />Smarter Recommendations
        </h2>
      </FadeUp>
      <FadeUp delay={0.25} duration={0.8}>
        <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', marginBottom: '2.5rem' }}>
          {pillars.map((p) => (
            <span key={p} style={{
              fontFamily: 'Inter, sans-serif',
              fontSize: '0.78rem',
              fontWeight: 600,
              color: '#c4c9d4',
              background: 'rgba(255,255,255,0.04)',
              border: '1px solid rgba(255,255,255,0.1)',
              borderRadius: 20,
              padding: '0.4rem 1rem',
            }}>{p}</span>
          ))}
        </div>
      </FadeUp>
      <FadeUp delay={0.45} duration={0.8}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: '1rem', marginBottom: '3rem' }}>
          {finalMetrics.map(({ value, label, color }) => (
            <div key={label} style={{
              background: 'rgba(255,255,255,0.03)',
              border: '1px solid var(--border)',
              borderTop: `2px solid ${color}`,
              borderRadius: 14,
              padding: '1.25rem 1rem',
              textAlign: 'center',
            }}>
              <p className="impact-number" style={{ fontSize: '2.4rem', color, textShadow: `0 0 24px ${color}40`, lineHeight: 1 }}>{value}</p>
              <p style={{ fontFamily: 'Inter, sans-serif', fontSize: '0.68rem', color: '#6b7280', marginTop: '0.5rem', textTransform: 'uppercase', letterSpacing: '0.07em', lineHeight: 1.4 }}>{label}</p>
            </div>
          ))}
        </div>
      </FadeUp>
      <FadeUp delay={0.6} duration={0.8}>
        <div style={{ height: 1, background: 'linear-gradient(90deg, rgba(139,92,246,0.5), transparent)', marginBottom: '2rem' }} />
      </FadeUp>
      <FadeUp delay={0.7} duration={0.8}>
        <div style={{
          borderLeft: '4px solid rgba(139,92,246,0.5)',
          paddingLeft: '1.4rem',
        }}>
          <p style={{
            fontFamily: 'Inter, sans-serif',
            fontSize: '0.95rem',
            color: '#c4c9d4',
            lineHeight: 1.7,
            fontStyle: 'italic',
          }}>
            "Every decision — from k-core filtering to evaluation pipeline order — was made for a reason. This system is simple by design, not by limitation."
          </p>
        </div>
      </FadeUp>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// SECTIONS REGISTRY
// ─────────────────────────────────────────────────────────────────────────────

const SECTIONS = [
  { id: 's1',  label: 'Hero' },
  { id: 's2',  label: 'Business Context' },
  { id: 's3',  label: 'The Problem' },
  { id: 's4',  label: 'Stakes' },
  { id: 's5',  label: 'Mission' },
  { id: 's6',  label: 'Data Enrichment' },
  { id: 's7',  label: 'K-Core Filter' },
  { id: 's7b', label: 'Threshold Choice' },
  { id: 's8',  label: 'Technical Constraints' },
  { id: 's9',  label: 'Pipeline Decision' },
  { id: 's10', label: 'Three Models' },
  { id: 's11', label: 'Trade-Offs' },
  { id: 's12', label: 'Metrics' },
  { id: 's13', label: 'Comparison' },
  { id: 's14', label: 'Implication' },
  { id: 's15', label: 'Live System' },
  { id: 's16', label: 'Dashboard' },
  { id: 's17', label: 'Trade-Off Honesty' },
  { id: 's18', label: 'Roadmap' },
  { id: 's19', label: 'Closing' },
]

// ─────────────────────────────────────────────────────────────────────────────
// PAGE ROOT
// ─────────────────────────────────────────────────────────────────────────────

export default function PresentationPage() {
  const [activeId, setActiveId] = useState('s1')
  const navigate = useNavigate()

  const handleActiveChange = useCallback((id) => setActiveId(id), [])
  const scrollStates = usePresentationScroll(SECTIONS.map(s => s.id), handleActiveChange)

  const handleCTA = useCallback((path) => {
    sessionStorage.setItem('presentationReturn', JSON.stringify({ sectionId: activeId }))
    navigate(path)
  }, [activeId, navigate])

  // Restore scroll position from hash or force top.
  // Must fire AFTER usePresentationScroll's 50ms init timeout so handleResize
  // doesn't override us. We use window.__goToPresentationStep (registered by
  // the scroll hook) so the active-section state and scroll position both update.
  useEffect(() => {
    const hash = window.location.hash.slice(1)
    if (!hash) {
      window.scrollTo(0, 0)
      return
    }
    const timer = setTimeout(() => {
      if (typeof window.__goToPresentationStep === 'function') {
        window.__goToPresentationStep(hash)
      }
    }, 60)
    return () => clearTimeout(timer)
  }, [])

  return (
    <>
      <NavDots sections={SECTIONS} activeId={activeId} />
      <SectionWrapper id="s1"  scrollState={scrollStates['s1']}><S1Hero /></SectionWrapper>
      <SectionWrapper id="s2"  scrollState={scrollStates['s2']}><S2Business /></SectionWrapper>
      <SectionWrapper id="s3"  scrollState={scrollStates['s3']} maxWidth="1100px"><S3Problem /></SectionWrapper>
      <SectionWrapper id="s4"  scrollState={scrollStates['s4']}><S4Stakes /></SectionWrapper>
      <SectionWrapper id="s5"  scrollState={scrollStates['s5']}><S5Mission /></SectionWrapper>
      <SectionWrapper id="s6"  scrollState={scrollStates['s6']} maxWidth="1100px"><S6DataEnrichment /></SectionWrapper>
      <SectionWrapper id="s7"  scrollState={scrollStates['s7']} maxWidth="1100px"><S7KCoreFilter /></SectionWrapper>
      <SectionWrapper id="s7b" scrollState={scrollStates['s7b']} maxWidth="1100px"><S7KCoreThreshold /></SectionWrapper>
      <SectionWrapper id="s8"  scrollState={scrollStates['s8']}><S7TechConstraint /></SectionWrapper>
      <SectionWrapper id="s9"  scrollState={scrollStates['s9']} maxWidth="1100px"><S10Pipeline /></SectionWrapper>
      <SectionWrapper id="s10" scrollState={scrollStates['s10']}><S8ThreeModels /></SectionWrapper>
      <SectionWrapper id="s11" scrollState={scrollStates['s11']}><S9TradeOffs /></SectionWrapper>
      <SectionWrapper id="s12" scrollState={scrollStates['s12']}><S11Metrics /></SectionWrapper>
      <SectionWrapper id="s13" scrollState={scrollStates['s13']}><S13ResultsComparison /></SectionWrapper>
      <SectionWrapper id="s14" scrollState={scrollStates['s14']} maxWidth="1100px"><S13Implication /></SectionWrapper>
      <SectionWrapper id="s15" scrollState={scrollStates['s15']} maxWidth="1200px"><S14LiveSystem onCTA={handleCTA} /></SectionWrapper>
      <SectionWrapper id="s16" scrollState={scrollStates['s16']} maxWidth="1200px"><S15Dashboard onCTA={handleCTA} /></SectionWrapper>
      <SectionWrapper id="s17" scrollState={scrollStates['s17']}><S16TradeOffHonesty /></SectionWrapper>
      <div className={`pres-section-tall${scrollStates['s18'] ? ` pres-scroll-${scrollStates['s18']}` : ''}`}>
        <S17Roadmap />
      </div>
      <SectionWrapper id="s19" scrollState={scrollStates['s19']}><S18Closing /></SectionWrapper>
    </>
  )
}


