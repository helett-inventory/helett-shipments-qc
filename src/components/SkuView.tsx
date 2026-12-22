import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { fmtDate } from '../lib/format'
import { compareBy, type SortId } from '../lib/shipmentSort'
import { Chip, Empty, ModePill, StatusStamp, inputCls } from './ui'
import type { Shipment, ShipmentLine } from '../types/db'
import { CopyId } from './CopyId'

type Source = Shipment & { shipment_lines: ShipmentLine[]; dispatches: { id: string }[] }

export interface SkuOption {
  asin: string
  name: string
}

// Every product that appears on any shipment, for the dropdown.
export function skuOptions(shipments: Source[]): SkuOption[] {
  const names = new Map<string, string>()
  for (const s of shipments) for (const l of s.shipment_lines) names.set(l.asin, l.product_name)
  return [...names].map(([asin, name]) => ({ asin, name })).sort((a, b) => a.name.localeCompare(b.name))
}

// "All shipments" (nothing picked) shows the usual list; ticking products switches to one row per SKU line.
export function SkuPicker({ options, picked, onChange }: { options: SkuOption[]; picked: string[]; onChange: (asins: string[]) => void }) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const q = search.trim().toLowerCase()
  const shown = options.filter((o) => !q || o.name.toLowerCase().includes(q) || o.asin.toLowerCase().includes(q))
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const label = picked.length === 0 ? 'All shipments' : picked.length === 1 ? (options.find((o) => o.asin === picked[0])?.name ?? '1 SKU') : `${picked.length} SKUs`
  const toggle = (asin: string) => onChange(picked.includes(asin) ? picked.filter((a) => a !== asin) : [...picked, asin])
  // Clicking a name shows just that one and closes the list; ticking a box adds or removes it and keeps the list open.
  const only = (asins: string[]) => {
    onChange(asins)
    setOpen(false)
  }
  const row = 'flex items-stretch hover:bg-canvas text-sm'
  const tick = 'flex items-center justify-center w-11 shrink-0 cursor-pointer'
  const name = 'flex-1 min-w-0 min-h-[44px] pr-3 py-1.5 text-left break-words'

  return (
    <div ref={box} className="relative min-w-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setSearch('')
          setOpen((v) => !v)
        }}
        className="min-h-[44px] max-w-full px-4 rounded-lg bg-surface shadow-card font-medium flex items-center gap-2"
      >
        <span className="truncate">{label}</span>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {open && (
        <div className="absolute left-0 z-30 mt-1 w-80 max-w-[calc(100vw-2rem)] max-h-96 overflow-y-auto rounded-xl bg-surface border border-line shadow-lg pb-1">
          <div className="sticky top-0 bg-surface p-2 border-b border-line">
            <input type="search" autoFocus className={inputCls} placeholder="Search SKU or ASIN" aria-label="Search SKU or ASIN" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <div className={`${row} font-semibold border-b border-line`}>
            <label className={tick}>
              <input type="checkbox" aria-label="All shipments" className="w-4 h-4 accent-black" checked={picked.length === 0} onChange={() => onChange([])} />
            </label>
            <button type="button" className={`${name} font-semibold`} onClick={() => only([])}>
              All shipments
            </button>
          </div>
          {shown.length === 0 && <p className="px-3 py-3 text-sm text-muted">No SKU matches.</p>}
          {shown.map((o) => (
            <div key={o.asin} className={row}>
              <label className={tick}>
                <input type="checkbox" aria-label={`Add ${o.name}`} className="w-4 h-4 accent-black" checked={picked.includes(o.asin)} onChange={() => toggle(o.asin)} />
              </label>
              <button type="button" className={name} onClick={() => only([o.asin])}>
                {o.name}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

const COLS = 'lg:grid-cols-[110px_150px_70px_100px_minmax(0,1fr)_80px_70px_150px_170px]'

// One row per picked SKU line, in the page's "Sort by" order. Cancelled shipments and lines are left out; undated ones go last.
export function SkuTable({ shipments, picked, viewOnly, sort }: { shipments: Source[]; picked: string[]; viewOnly: boolean; sort: SortId }) {
  const rows = shipments
    .filter((s) => s.status !== 'Cancelled')
    .flatMap((s) => s.shipment_lines.filter((l) => l.status !== 'Cancelled' && picked.includes(l.asin)).map((l) => ({ s, l })))
    // 'default' here means latest dispatch date first
    .sort((a, b) => compareBy(sort, { ...a.s, units: a.l.unit_qty }, { ...b.s, units: b.l.unit_qty }))
  const units = rows.reduce((n, r) => n + r.l.unit_qty, 0)
  const boxes = rows.reduce((n, r) => n + (r.l.box_qty ?? 0), 0)

  if (rows.length === 0) return <Empty>No shipments carry the selected SKUs.</Empty>

  return (
    <section aria-label="Shipments by SKU" className="bg-surface shadow-card rounded-xl overflow-hidden">
      <div className="px-4 lg:px-5 py-3 border-b border-line">
        <span className="font-semibold tabular-nums">
          {units.toLocaleString()} units · {boxes.toLocaleString()} box{boxes === 1 ? '' : 'es'}
        </span>
      </div>
      <div className={`hidden lg:grid ${COLS} gap-x-4 px-5 py-2 text-[13px] text-muted font-medium border-b border-line`} aria-hidden="true">
        <span>Dispatch date</span>
        <span>Shipment</span>
        <span>FC</span>
        <span>Type</span>
        <span>SKU</span>
        <span className="text-right">Units</span>
        <span className="text-right">Boxes</span>
        <span>Received</span>
        <span>Status</span>
      </div>
      <ul className="divide-y divide-line">
        {rows.map(({ s, l }) => (
          <li key={l.id}>
            <Link to={`/shipments/${s.id}`} className={`flex flex-wrap items-center gap-x-3 gap-y-1 lg:grid ${COLS} lg:gap-x-4 px-4 lg:px-5 py-3 hover:bg-canvas text-sm`}>
              <span className="font-semibold">{s.dispatch_date ? fmtDate(s.dispatch_date) : '—'}</span>
              <span className="font-mono break-all">{s.fba_id} <CopyId id={s.fba_id} /></span>
              <span className="text-muted lg:text-ink">{s.warehouse}</span>
              <span>
                <ModePill mode={s.dispatch_mode} />
              </span>
              <span className="min-w-0 break-words max-lg:basis-full font-medium">{l.product_name}</span>
              <span className="tabular-nums lg:text-right">
                {l.unit_qty.toLocaleString()}
                <span className="lg:hidden text-muted"> units</span>
              </span>
              <span className="tabular-nums lg:text-right">
                {l.box_qty ?? '—'}
                <span className="lg:hidden text-muted"> boxes</span>
              </span>
              <span className="max-lg:basis-full">
                <ReceivedBar line={l} dispatched={s.dispatches.length > 0} viewOnly={viewOnly} />
              </span>
              <span>
                {viewOnly ? s.dispatches.length > 0 ? <StatusStamp status="Dispatched" /> : <Chip tone="gray">Not dispatched</Chip> : <StatusStamp status={l.status} />}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

// Amazon receiving for one SKU line: units received out of units sent, with the same thin bar as the Calendar.
function ReceivedBar({ line, dispatched, viewOnly }: { line: ShipmentLine; dispatched: boolean; viewOnly: boolean }) {
  if (viewOnly) return <span className="text-muted">—</span>
  if (!dispatched) return <span className="text-muted">Not dispatched</span>
  const got = line.received_qty ?? 0
  const short = line.receive_short_qty ?? 0
  const pct = line.unit_qty ? Math.min(100, (got / line.unit_qty) * 100) : 0
  return (
    <span className="block">
      <span className="flex items-center gap-2">
        <span className="h-1.5 flex-1 rounded-full bg-[#eef0f2] overflow-hidden min-w-[48px]" aria-hidden="true">
          <span className="block h-full rounded-full bg-ink" style={{ width: `${pct}%` }} />
        </span>
        <span className="tabular-nums text-[13px] shrink-0">
          {got.toLocaleString()} / {line.unit_qty.toLocaleString()}
        </span>
      </span>
      {short > 0 && (
        <span className="block text-[12px] text-muted mt-0.5">
          {line.receive_short_type} {short}
        </span>
      )}
    </span>
  )
}
