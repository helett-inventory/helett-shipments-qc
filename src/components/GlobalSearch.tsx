import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { cachedIndex, loadIndex, searchShipments, type SearchRow } from '../lib/searchIndex'
import { fmtDate } from '../lib/format'
import { errText } from '../lib/supabase'
import { ModePill, StatusStamp } from './ui'
import { CopyId } from './CopyId'

const SearchIcon = ({ size = 18 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.5-3.5" />
  </svg>
)

// The search field in the sidebar (full) or the icon in the slim rail. It only opens the search; typing happens in the panel.
export function SearchTrigger({ slim, onOpen }: { slim: boolean; onOpen: () => void }) {
  if (slim) {
    return (
      <button type="button" onClick={onOpen} aria-label="Search shipments" title="Search shipments" className="w-12 h-12 rounded-full text-muted hover:bg-canvas hover:text-ink flex items-center justify-center">
        <SearchIcon size={20} />
      </button>
    )
  }
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label="Search shipments"
      className="w-full h-11 pl-4 pr-3 rounded-full bg-surface shadow-card hover:bg-[#f0f1f3] text-muted text-[15px] flex items-center gap-3 whitespace-nowrap"
    >
      <SearchIcon />
      <span>Search shipments</span>
      <kbd className="ml-auto text-[12px] font-sans font-medium rounded-md bg-surface px-1.5 py-0.5 shadow-card">/</kbd>
    </button>
  )
}

export function MobileSearchButton({ onOpen }: { onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} aria-label="Search shipments" className="w-11 h-11 flex items-center justify-center rounded-lg text-ink hover:bg-canvas">
      <SearchIcon size={22} />
    </button>
  )
}

export function SearchOverlay({ onClose, viewOnly }: { onClose: () => void; viewOnly: boolean }) {
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState<SearchRow[] | null>(() => cachedIndex())
  const [error, setError] = useState<string | null>(null)
  const [active, setActive] = useState(0)
  const list = useRef<HTMLUListElement>(null)

  // Shows what it already has at once, then refreshes in the background so new shipments appear.
  useEffect(() => {
    let alive = true
    loadIndex()
      .then((rows) => alive && (setIndex(rows), setError(null)))
      .catch((e) => alive && setError(errText(e)))
    return () => {
      alive = false
    }
  }, [])

  // Escape closes; the page behind does not scroll while the search is open.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
    }
  }, [onClose])

  const hits = useMemo(() => (index ? searchShipments(index, query) : []), [index, query])
  useEffect(() => setActive(0), [query])
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [active])

  const open = (id: string) => {
    onClose()
    navigate(`/shipments/${id}`)
  }
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((a) => Math.min(hits.length - 1, a + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((a) => Math.max(0, a - 1))
    } else if (e.key === 'Enter' && hits[active]) {
      e.preventDefault()
      open(hits[active].row.id)
    }
  }

  const q = query.trim()
  return (
    <div className="fixed inset-0 z-[60] bg-ink/40 backdrop-blur-[2px] flex items-start justify-center px-4 pt-[12vh] no-print" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label="Search shipments" className="w-full max-w-[680px] bg-surface rounded-2xl shadow-[0_24px_60px_-12px_rgba(16,24,40,0.35)] ring-1 ring-black/5 overflow-hidden">
        {/* the app-wide blue focus box is turned off inside the field; the row's ink underline shows focus instead */}
        <div className="flex items-center gap-3 pl-5 pr-4 h-16 border-b border-line transition-shadow shadow-[inset_0_-2px_0_0_transparent] focus-within:shadow-[inset_0_-2px_0_0_#12161c]">
          <span className="text-muted shrink-0">
            <SearchIcon size={20} />
          </span>
          <input
            autoFocus
            type="text"
            inputMode="search"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            role="combobox"
            aria-expanded={hits.length > 0}
            aria-controls="search-results"
            aria-activedescendant={hits[active] ? `hit-${active}` : undefined}
            aria-label="Search shipments"
            placeholder="FBA ID, FC, product or SH number"
            className="flex-1 min-w-0 h-full bg-transparent text-[18px] tracking-tight focus-visible:!outline-none placeholder:text-muted/60"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
          />
          <button type="button" onClick={onClose} aria-label="Close search" className="shrink-0 text-[12px] font-medium text-muted rounded-md bg-canvas px-2 h-7 shadow-card hover:text-ink">
            Esc
          </button>
        </div>

        {error && <p className="px-5 py-5 text-sm text-fail">{error}</p>}
        {!error && !index && <p className="px-5 py-7 text-[15px] text-muted">Loading shipments…</p>}
        {index && !q && (
          <p className="px-5 py-7 text-[15px] text-muted leading-relaxed">
            Search by FBA ID, SH number, FC (like BLR4), type or product name. Add more words to narrow it down.
          </p>
        )}
        {index && q && hits.length === 0 && (
          <p className="px-5 py-7 text-[15px] text-muted leading-relaxed">
            No shipment matches <span className="text-ink font-medium">{q}</span>. Try part of the FBA ID, the FC code or the product name.
          </p>
        )}

        {hits.length > 0 && (
          <ul ref={list} id="search-results" role="listbox" aria-label="Matching shipments" className="max-h-[min(60vh,460px)] overflow-y-auto divide-y divide-line">
            {hits.map(({ row, product }, i) => (
              <li key={row.id} id={`hit-${i}`} data-i={i} role="option" aria-selected={i === active}>
                <button
                  type="button"
                  onClick={() => open(row.id)}
                  onMouseMove={() => setActive(i)}
                  className={`w-full text-left pl-5 pr-4 py-3.5 flex items-center gap-4 ${i === active ? 'bg-canvas' : ''}`}
                >
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline gap-2 min-w-0">
                      <span className="flex items-center gap-1 min-w-0"><span className="font-mono text-[15px] truncate">{row.fba_id}</span><CopyId id={row.fba_id} /></span>
                      <span className="text-[13px] text-muted shrink-0">{row.ref}</span>
                    </span>
                    <span className="block text-sm text-muted truncate mt-0.5">
                      {row.warehouse} · {product}
                    </span>
                  </span>
                  <span className="shrink-0 flex flex-col items-end gap-1.5">
                    <span className="flex items-center gap-1.5">
                      <ModePill mode={row.dispatch_mode} cancelled={row.status === 'Cancelled'} />
                      {!viewOnly && <StatusStamp status={row.status} />}
                    </span>
                    <span className="text-[13px] text-muted tabular-nums">{row.dispatch_date ? fmtDate(row.dispatch_date) : 'No dispatch date'}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
