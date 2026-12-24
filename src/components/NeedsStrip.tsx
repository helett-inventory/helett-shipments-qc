import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, useLocation } from 'react-router-dom'
import { fmtDate, todayISO } from '../lib/format'
import { NEED_LABEL, type Need, type NeedKind } from '../hooks/useNeeds'
import { CopyId } from './CopyId'
import { ReceiveBar } from './ReceiveBar'

// Most pressing first.
const ORDER: NeedKind[] = ['invoice', 'hold', 'approve', 'labels', 'dispatch', 'recheck', 'qc', 'review', 'receive']

// Quick filters in the panel. The last one picked is remembered on this device.
const FILTERS: { id: string; label: string; kinds: NeedKind[] }[] = [
  { id: 'dispatch', label: 'Ready to dispatch', kinds: ['dispatch'] },
  { id: 'qc', label: 'QC to do', kinds: ['qc', 'recheck'] },
  { id: 'receive', label: 'Receiving pending', kinds: ['receive'] }
]
const FILTER_KEY = 'helett.needs.filter'
function savedFilter(): string {
  try {
    return localStorage.getItem(FILTER_KEY) ?? 'all'
  } catch {
    return 'all'
  }
}

// Whole days from the dispatch date to today (positive = in the past).
const daysSince = (iso: string) =>
  Math.round((Date.parse(todayISO() + 'T00:00:00Z') - Date.parse(iso.slice(0, 10) + 'T00:00:00Z')) / 86400000)

function sinceText(n: number): string {
  if (n === 0) return 'Today'
  const u = Math.abs(n) === 1 ? 'day' : 'days'
  return n > 0 ? `${n} ${u} ago` : `in ${-n} ${u}`
}

// The chip turns black when it is time to act: a dispatch due today or late, or Amazon receiving open for 5+ days.
function isUrgent(kind: NeedKind, n: number) {
  if (kind === 'receive') return n >= 5
  if (kind === 'dispatch' || kind === 'labels' || kind === 'approve' || kind === 'invoice') return n >= 0
  return false
}

const Bell = (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M6 9a6 6 0 0 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9z" />
    <path d="M10 20a2 2 0 0 0 4 0" />
  </svg>
)

function When({ need }: { need: Need }) {
  if (!need.date) return <span className="text-[13px] text-muted">No dispatch date</span>
  const n = daysSince(need.date)
  const urgent = isUrgent(need.kind, n)
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap">
      <span className="text-[13px] text-muted">{fmtDate(need.date)}</span>
      <span className={`h-7 px-2.5 rounded-full text-[13px] font-semibold flex items-center ${urgent ? 'bg-ink text-white' : 'bg-[#f0f1f3] text-ink'}`}>
        {sinceText(n)}
      </span>
    </span>
  )
}

// The bell: your own to-do alerts in a panel that opens beside it. Items are grouped by what has to be done,
// most pressing group first and the oldest item first inside each group. Picking one opens it and closes the panel.
export function NotificationBell({ items, mobile = false }: { items: Need[]; mobile?: boolean }) {
  const [open, setOpen] = useState(false)
  const [filter, setFilter] = useState(savedFilter)
  const pickFilter = (id: string) => {
    setFilter(id)
    try {
      localStorage.setItem(FILTER_KEY, id)
    } catch {
      /* private mode */
    }
  }
  const wrap = useRef<HTMLSpanElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState<{ top: number; right: number } | null>(null) // where the desktop panel hangs: just under the bell
  const toggle = () => {
    if (!open && wrap.current && !mobile) {
      const r = wrap.current.getBoundingClientRect()
      setAt({ top: r.bottom + 10, right: Math.max(16, window.innerWidth - r.right) })
    }
    setOpen((o) => !o)
  }
  const { pathname } = useLocation()
  useEffect(() => setOpen(false), [pathname])
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent | TouchEvent) => {
      const t = e.target as Node
      if (wrap.current?.contains(t) || panel.current?.contains(t)) return
      setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('touchstart', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('touchstart', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const groups = ORDER.map((k) => ({
    kind: k,
    rows: items.filter((i) => i.kind === k).sort((x, y) => (x.date ?? '9999').localeCompare(y.date ?? '9999'))
  })).filter((g) => g.rows.length > 0)
  // Only filters with something in them are offered, plus the remembered one so it can be seen and switched off.
  const chips = FILTERS.map((f) => ({ ...f, n: items.filter((i) => f.kinds.includes(i.kind)).length })).filter((f) => f.n > 0 || f.id === filter)
  const active = chips.find((f) => f.id === filter)
  const shown = active ? groups.filter((g) => active.kinds.includes(g.kind)) : groups
  const size = mobile ? 'w-11 h-11 -mr-1' : 'w-11 h-11'

  return (
    <span ref={wrap} className="relative inline-flex shrink-0">
      <button
        type="button"
        onClick={toggle}
        aria-label={items.length ? `Notifications, ${items.length} waiting` : 'Notifications'}
        aria-expanded={open}
        title="Notifications"
        className={`${size} relative ${mobile ? 'rounded-full' : 'rounded-lg'} flex items-center justify-center ${open ? 'bg-ink text-white' : mobile ? 'text-ink hover:bg-canvas' : 'bg-surface shadow-card text-ink hover:bg-[#f0f1f3]'}`}
      >
        {Bell}
        {items.length > 0 && (
          <span className="absolute top-0.5 right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-ink text-white ring-2 ring-surface text-[11px] font-semibold flex items-center justify-center tabular-nums">
            {items.length > 99 ? '99+' : items.length}
          </span>
        )}
      </button>

      {open &&
        createPortal(
        <div
          ref={panel}
          role="dialog"
          aria-label="Notifications"
          className={`fixed z-50 bg-surface rounded-2xl shadow-[0_24px_60px_-12px_rgba(16,24,40,0.35)] ring-1 ring-black/5 overflow-y-auto overscroll-contain ${
            mobile ? 'inset-x-3 top-[calc(env(safe-area-inset-top)+60px)] max-h-[calc(100vh-env(safe-area-inset-top)-140px)]' : 'w-[min(560px,calc(100vw-var(--side)-48px))]'
          }`}
          style={mobile || !at ? undefined : { top: at.top, right: at.right, maxHeight: `calc(100vh - ${at.top + 16}px)` }}
        >
          <div className="sticky top-0 bg-surface border-b border-line">
            <div className="px-5 h-14 flex items-center justify-between">
              <h2 className="text-[17px] font-semibold">Waiting on you</h2>
              <span className="text-sm text-muted">{items.length === 0 ? 'All clear' : `${items.length} to do`}</span>
            </div>
            {chips.length > 0 && (
              <div className="px-5 pb-3 flex flex-wrap gap-2" role="group" aria-label="Filter">
                {[{ id: 'all', label: 'All', n: items.length }, ...chips].map((f) => {
                  const on = f.id === (active?.id ?? 'all')
                  return (
                    <button
                      key={f.id}
                      type="button"
                      aria-pressed={on}
                      onClick={() => pickFilter(f.id)}
                      className={`h-9 px-3 rounded-full text-[13px] font-semibold ${on ? 'bg-ink text-white' : 'bg-[#f0f1f3] text-ink hover:bg-[#e6e8eb]'}`}
                    >
                      {f.label} <span className="tabular-nums opacity-70">{f.n}</span>
                    </button>
                  )
                })}
              </div>
            )}
          </div>
          {shown.length === 0 ? (
            <p className="px-5 py-8 text-[15px] text-muted">{active ? `Nothing under ${active.label} right now.` : 'Nothing is waiting on you right now.'}</p>
          ) : (
            shown.map((g) => (
              <section key={g.kind} aria-label={NEED_LABEL[g.kind]}>
                <h3 className="px-5 pt-4 pb-1.5 flex items-center gap-2 text-[15px] font-semibold">
                  {NEED_LABEL[g.kind]}
                  <span className="min-w-6 h-6 px-1.5 rounded-full bg-[#f0f1f3] text-[13px] font-semibold flex items-center justify-center">{g.rows.length}</span>
                </h3>
                <ul className="divide-y divide-line">
                  {g.rows.map((n) => (
                    <li key={n.key}>
                      <Link to={n.to} onClick={() => setOpen(false)} className="block px-5 py-3 hover:bg-canvas">
                        <span className="flex items-baseline justify-between gap-3">
                          <span className="flex items-center gap-1 min-w-0"><span className="font-mono text-[15px] truncate">{n.title}</span><CopyId id={n.title} /></span>
                          <When need={n} />
                        </span>
                        <span className="block text-sm mt-0.5">
                          <span className="text-muted">{n.fc}</span>
                          {n.boxes ? <b className="font-semibold ml-2 whitespace-nowrap">{n.boxes} {n.boxes === 1 ? 'box' : 'boxes'}</b> : null}
                        </span>
                        {n.products.slice(0, 2).map((pr, i) => (
                          <span key={i} className="block text-sm truncate">
                            {pr}
                          </span>
                        ))}
                        {n.products.length > 2 && <span className="block text-[13px] text-muted">+{n.products.length - 2} more</span>}
                        {n.note && <span className="block text-sm text-muted truncate">{n.note}</span>}
                        {n.received && n.kind !== 'invoice' && <ReceiveBar got={n.received.got} units={n.received.units} short={n.received.short} className="mt-1.5" />}
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            ))
          )}
          <div className="h-2" />
        </div>,
        document.body
      )}
    </span>
  )
}

// The count on a nav item: just bold numerals, no bubble. They sit like a superscript beside the icon and take
// the colour the caller gives them (white on the black active tab, ink elsewhere), so nothing overlaps or needs an outline.
export function NavCount({ n, className = '' }: { n: number; className?: string }) {
  if (n <= 0) return null
  return (
    <span aria-label={`${n} waiting`} className={`text-[11px] font-bold leading-none tabular-nums ${className}`}>
      {n > 99 ? '99+' : n}
    </span>
  )
}
