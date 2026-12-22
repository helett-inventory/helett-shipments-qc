import { useEffect, useRef, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import { supabase } from '../lib/supabase'
import { startRealtime } from '../lib/realtime'
import { useNeeds } from '../hooks/useNeeds'
import { NeedsContext } from '../hooks/needsContext'
import { useScrollMemory } from '../hooks/useScrollMemory'
import { holdWho } from '../lib/format'
import { NavCount, NotificationBell } from './NeedsStrip'
import { Tip } from './ui'
import { MobileSearchButton, SearchOverlay } from './GlobalSearch'
import { OPEN_SEARCH } from './HeaderTools'
import { canSeeDashboard, isViewOnly } from '../lib/roles'
import type { Shipment } from '../types/db'

const ROLE_LABEL = { inventory: 'Inventory', qc: 'QC', wm: 'Warehouse manager', finance: 'Finance', marketplace: 'Marketplace', ceo: 'CEO' } as const
const titleOf = (p: { role: keyof typeof ROLE_LABEL; is_admin?: boolean; role_label?: string | null } | null) =>
  !p ? '' : p.is_admin ? 'Admin' : p.role_label || ROLE_LABEL[p.role]

function useOnline() {
  const [online, setOnline] = useState(navigator.onLine)
  useEffect(() => {
    const up = () => setOnline(true)
    const down = () => setOnline(false)
    window.addEventListener('online', up)
    window.addEventListener('offline', down)
    return () => {
      window.removeEventListener('online', up)
      window.removeEventListener('offline', down)
    }
  }, [])
  return online
}

// Live flag alert for Inventory: a scan mismatch puts a shipment on hold and
// this shows the moment the database row changes.
function useHoldAlerts(enabled: boolean) {
  const [alerts, setAlerts] = useState<Shipment[]>([])
  useEffect(() => {
    if (!enabled) return
    const channel = supabase
      .channel('hold-alerts')
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'shipments' }, (payload) => {
        const row = payload.new as Shipment
        if (row.on_hold) setAlerts((prev) => (prev.some((a) => a.id === row.id) ? prev : [...prev, row]))
      })
      .subscribe()
    return () => {
      supabase.removeChannel(channel)
    }
  }, [enabled])
  return { alerts, dismiss: (id: string) => setAlerts((prev) => prev.filter((a) => a.id !== id)) }
}

const IconBox = (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M21 8l-9-5-9 5 9 5 9-5z" />
    <path d="M3 8v8l9 5 9-5V8" />
    <path d="M12 13v8" />
  </svg>
)
const IconCheck = (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="5" y="4" width="14" height="17" rx="2" />
    <path d="M9 4h6v3H9z" />
    <path d="M9 14l2 2 4-4" />
  </svg>
)

const IconChart = (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 20V10" />
    <path d="M10 20V4" />
    <path d="M16 20v-7" />
    <path d="M22 20H2" />
  </svg>
)

const IconCal = (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="3" y="5" width="18" height="16" rx="2" />
    <path d="M3 10h18M8 3v4M16 3v4" />
  </svg>
)

const NAV = [
  { to: '/', label: 'Calendar', icon: IconCal, end: true },
  { to: '/shipments', label: 'Shipments', icon: IconBox, end: false },
  { to: '/qc', label: 'QC', icon: IconCheck, end: false },
  { to: '/dashboard', label: 'Dashboard', icon: IconChart, end: false }
]

export function AppShell() {
  const { profile, signOut } = useAuth()
  const online = useOnline()
  useEffect(() => startRealtime(), [])

  // Account menu (phones): closes on outside tap, Escape, or moving to another page.
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const { pathname } = useLocation()
  useEffect(() => setMenuOpen(false), [pathname])
  useEffect(() => {
    if (!menuOpen) return
    const onDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenuOpen(false)
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [menuOpen])
  const { alerts, dismiss } = useHoldAlerts(profile?.role === 'inventory' || !!profile?.is_admin)
  const needs = useNeeds()
  useScrollMemory()
  const [slim, setSlim] = useState(() => {
    try {
      return localStorage.getItem('helett.sidebar.slim') === '1'
    } catch {
      return false
    }
  })
  const toggleSlim = () =>
    setSlim((v) => {
      try {
        localStorage.setItem('helett.sidebar.slim', v ? '0' : '1')
      } catch {
        /* not remembered */
      }
      return !v
    })
  const navItems = NAV.filter((n) => !(isViewOnly(profile) && n.to !== '/' && n.to !== '/shipments') && (n.to !== '/dashboard' || canSeeDashboard(profile))) // view-only roles get Calendar and Shipments only
  // Search opens from the sidebar, the phone top bar, or the "/" and Ctrl/Cmd+K keys.
  const [searchOpen, setSearchOpen] = useState(false)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      const typing = !!t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))
      if ((e.key === '/' && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k')) {
        e.preventDefault()
        // never on top of a popup form: one Esc would close both and lose what was typed
        if (!document.querySelector('[aria-modal="true"]')) setSearchOpen(true)
      }
    }
    const onOpen = () => setSearchOpen(true)
    document.addEventListener('keydown', onKey)
    window.addEventListener(OPEN_SEARCH, onOpen)
    return () => {
      document.removeEventListener('keydown', onKey)
      window.removeEventListener(OPEN_SEARCH, onOpen)
    }
  }, [])
  const bellItems = [...needs.ships, ...needs.qc]
  const countFor = (to: string) => (to === '/shipments' ? needs.ships.length : to === '/qc' ? needs.qc.length : 0)

  return (
    <div className="min-h-screen print:block" style={{ ['--side' as string]: slim ? '72px' : '240px' }}>
      {/* desktop sidebar: full, or a slim icon rail (remembered).
          Every icon sits at the same x and every row at the same y in both states; only labels come and go. */}
      <aside
        className={`hidden lg:flex fixed inset-y-0 left-0 flex-col bg-surface border-r border-line no-print overflow-hidden transition-[width] duration-200 ${slim ? 'w-[72px]' : 'w-60'}`}
      >
        <div className="h-16 shrink-0 flex items-center gap-2 pl-4 pr-3">
          <Tip label={slim ? 'Expand sidebar' : 'Collapse sidebar'}>
            <button
              type="button"
              onClick={toggleSlim}
              aria-label={slim ? 'Expand sidebar' : 'Collapse sidebar'}
              className="w-10 h-10 shrink-0 rounded-lg text-muted hover:bg-canvas hover:text-ink flex items-center justify-center"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3" y="4" width="18" height="16" rx="2" />
                <path d="M9 4v16" />
                <path d={slim ? 'M13.5 10l2 2-2 2' : 'M15.5 10l-2 2 2 2'} />
              </svg>
            </button>
          </Tip>
          {!slim && <span className="font-semibold text-lg tracking-tight">Helett</span>}
        </div>

        <nav className="px-3 space-y-1.5" aria-label="Sections">
          {navItems.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.end}
              aria-label={n.label}
              className={({ isActive }) =>
                `relative flex items-center h-12 ${slim ? 'w-12 justify-center' : 'pl-[14px] gap-3'} rounded-full text-[15px] font-medium whitespace-nowrap transition-colors ${
                  isActive ? 'bg-ink text-white' : 'text-muted hover:bg-canvas hover:text-ink'
                }`
              }
            >
              {({ isActive }) => {
                const body = (
                  <>
                    {n.icon}
                    {!slim && n.label}
                    <NavCount n={countFor(n.to)} className={`${isActive ? 'text-white' : 'text-ink'} ${slim ? 'absolute top-[9px] right-[8px] !text-[10px]' : 'ml-auto mr-4'}`} />
                  </>
                )
                return slim ? <Tip label={n.label}><span className="contents">{body}</span></Tip> : body
              }}
            </NavLink>
          ))}
        </nav>

        <div className="mt-auto p-3 border-t border-line space-y-1.5">
          <div className="flex items-center gap-3 h-12 pl-1 min-w-0">
            <Tip label={`${profile?.name ?? ''}, ${titleOf(profile)}`}>
              <span className="w-10 h-10 shrink-0 rounded-full bg-[#f0f1f3] text-ink text-sm font-semibold flex items-center justify-center">
                {(profile?.name ?? '?').trim().charAt(0).toUpperCase()}
              </span>
            </Tip>
            {!slim && (
              <div className="min-w-0">
                <div className="text-sm font-medium truncate">{profile?.name}</div>
                <div className="text-[13px] text-muted">{titleOf(profile)}</div>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={signOut}
            aria-label="Sign out"
            className="w-full h-11 pl-[15px] gap-3 rounded-xl text-sm font-medium text-muted hover:bg-fail/10 hover:text-fail flex items-center whitespace-nowrap"
          >
            <svg className="shrink-0" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M9 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4" />
              <path d="M16 8l4 4-4 4M20 12H9" />
            </svg>
            {!slim && 'Sign out'}
          </button>
        </div>
      </aside>

      {/* mobile top bar */}
      <header
        className="lg:hidden sticky top-0 z-30 bg-surface border-b border-line no-print"
        style={{ paddingTop: 'env(safe-area-inset-top)' }}
      >
        <div className="px-4 h-14 flex items-center justify-between">
          <span className="font-semibold tracking-tight">Helett</span>
          <div className="flex items-center gap-1" ref={menuRef}>
            <NotificationBell items={bellItems} mobile />
            <MobileSearchButton onOpen={() => setSearchOpen(true)} />
            <span className="text-sm text-muted truncate max-w-[110px]">{profile?.name.split(' ')[0]}</span>
            <button
              type="button"
              aria-label="Account menu"
              aria-expanded={menuOpen}
              aria-controls="account-menu"
              onClick={() => setMenuOpen((o) => !o)}
              className="-mr-2 w-11 h-11 flex items-center justify-center rounded-lg text-ink hover:bg-canvas"
            >
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M4 7h16M4 12h16M4 17h16" />
              </svg>
            </button>
            {menuOpen && (
              <div
                id="account-menu"
                className="absolute right-3 top-[calc(100%-6px)] w-56 bg-surface rounded-xl shadow-lg ring-1 ring-black/5 p-3"
              >
                <div className="text-sm font-medium truncate">{profile?.name}</div>
                <div className="text-[13px] text-muted mb-3">{titleOf(profile)}</div>
                <button
                  type="button"
                  onClick={signOut}
                  className="w-full min-h-[44px] rounded-lg bg-fail text-white font-medium hover:bg-fail/90"
                >
                  Sign out
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      <div className="lg:pl-[var(--side)] transition-[padding] duration-200 print:pl-0">
        {!online && (
          <div role="alert" className="bg-fail text-white text-center text-sm py-2 px-4 no-print">
            You are offline. Helett needs a connection to save or scan.
          </div>
        )}

        {alerts.map((a) => (
          <div key={a.id} role="alert" className="bg-fail text-white px-4 lg:px-8 py-2 flex items-center justify-between gap-3 no-print">
            <span className="text-sm">
              <b>Flag:</b> {a.fba_id} is on hold. {a.hold_reason}
              {holdWho(a.hold_by, a.hold_at) && <span className="opacity-80"> {holdWho(a.hold_by, a.hold_at)}.</span>}
            </span>
            <NavLink to={`/shipments/${a.id}`} onClick={() => dismiss(a.id)} className="underline min-h-[44px] flex items-center shrink-0">
              Open
            </NavLink>
          </div>
        ))}

        <main className="pb-24 lg:pb-10 print:pb-0">
          <NeedsContext.Provider value={bellItems}>
            <Outlet />
          </NeedsContext.Provider>
        </main>
      </div>

      {searchOpen && <SearchOverlay viewOnly={isViewOnly(profile)} onClose={() => setSearchOpen(false)} />}

      {/* mobile tab bar */}
      <nav
        className="lg:hidden fixed bottom-0 inset-x-0 z-20 bg-surface border-t border-line grid no-print"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)', gridTemplateColumns: `repeat(${navItems.length}, minmax(0, 1fr))` }}
        aria-label="Sections"
      >
        {navItems.map((n) => (
          <NavLink
            key={n.to}
            to={n.to}
            end={n.end}
            className={({ isActive }) =>
              `flex flex-col items-center justify-center gap-1 min-h-[62px] text-[12px] font-medium ${isActive ? 'text-ink' : 'text-muted'}`
            }
          >
            {({ isActive }) => (
              <>
                <span className={`relative flex items-center justify-center h-8 w-16 gap-1 rounded-full transition-colors ${isActive ? 'bg-ink text-white' : ''}`}>
                  {n.icon}
                  <NavCount n={countFor(n.to)} className={isActive ? 'text-white' : 'text-ink'} />
                </span>
                {n.label}
              </>
            )}
          </NavLink>
        ))}
      </nav>
    </div>
  )
}
