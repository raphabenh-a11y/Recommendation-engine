import { NavLink } from 'react-router-dom'

/**
 * Layout — shared page shell with sidebar nav + main content area.
 *
 * Props:
 *   sidebar    ReactNode  — content rendered inside the sidebar below the nav
 *   children   ReactNode  — main page content
 */
export default function Layout({ sidebar, children }) {
  const navLinkClass = ({ isActive }) =>
    `text-[0.82rem] font-medium px-3 py-2 rounded-lg transition-colors duration-150 block ` +
    (isActive
      ? 'text-[#e8eaed] bg-white/[0.07]'
      : 'text-[#6b7280] hover:text-[#9ca3af] hover:bg-white/[0.04]')

  return (
    <div className="flex min-h-screen relative z-10">
      {/* ── Sidebar ── */}
      <aside
        className="w-64 flex-shrink-0 sticky top-0 h-screen overflow-y-auto"
        style={{
          background: 'rgba(3,0,20,0.82)',
          backdropFilter: 'blur(24px)',
          borderRight: '1px solid var(--border)',
        }}
      >
        <div className="p-7 pt-8 flex flex-col h-full">
          {/* Nav links */}
          <nav className="mb-7 flex flex-col gap-1" style={{ fontFamily: 'Inter, sans-serif' }}>
            <NavLink to="/presentation" className={navLinkClass}>
              Presentation
            </NavLink>
            <NavLink to="/" end className={navLinkClass}>
              Recommendations
            </NavLink>
            <NavLink to="/evaluation" className={navLinkClass}>
              Model Evaluation
            </NavLink>
          </nav>

          {/* Sidebar slot */}
          <div className="flex-1">{sidebar}</div>
        </div>
      </aside>

      {/* ── Main ── */}
      <main className="flex-1 min-w-0 px-10 py-14 max-w-[800px]">
        {children}
      </main>
    </div>
  )
}
