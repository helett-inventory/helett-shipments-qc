import { usePageState } from '../lib/pageState'
import { pendingUnits } from '../lib/receiving'
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { isFinanceOnly, isViewOnly } from '../lib/roles'
import { useAuth } from '../auth/AuthProvider'
import { useLive } from '../hooks/useLive'
import { fetchAll, supabase } from '../lib/supabase'
import { needsAppointment, needsBoxLabels } from '../data/options'
import { changeDeadline, withinWatch } from '../lib/deadline'
import { DeadlineBadge } from '../components/DeadlineBadge'
import { SkuPicker, SkuTable, skuOptions } from '../components/SkuView'
import { SORTS, compareBy, type SortId } from '../lib/shipmentSort'
import { addDaysISO, fmtDate, fmtDateTime, fmtDayLong, todayISO } from '../lib/format'
import { G, Glyph, INK, BLUE, TEAL, AMBER, YELLOW, GREEN, DEEP_GREEN, RED, GREY } from '../components/statusIcons'
import { Chip, ModePill, Tip, Empty, ErrorBox, HoldStamp, ListHead, Loading, Page, StatusStamp } from '../components/ui'
import type { Dispatch, Shipment, ShipmentLine } from '../types/db'
import { CopyId } from '../components/CopyId'
import { ReceiveBar } from '../components/ReceiveBar'

type Row = Shipment & {
  shipment_lines: ShipmentLine[]
  dispatches: Pick<Dispatch, 'id' | 'wm_approved_at'>[]
  box_label_checks: { scanned: string | null }[]
}

type Filter = 'all' | 'deadline' | 'today' | 'tomorrow' | 'ready' | 'finished'

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'deadline', label: 'Deadline soon' },
  { id: 'today', label: 'Dispatch today' },
  { id: 'tomorrow', label: 'Dispatch tomorrow' },
  { id: 'ready', label: 'Ready to dispatch' },
  { id: 'finished', label: 'Finished' }
]

const isFinished = (s: Row) => s.status === 'Closed' || s.status === 'Cancelled'

// False when every line is cancelled or marked Not dispatched: there is nothing to send.
const hasActiveLine = (s: Row) => s.shipment_lines.some((l) => l.status !== 'Cancelled' && l.status !== 'Not Dispatched')

function matches(s: Row, f: Filter, today: string, tomorrow: string): boolean {
  switch (f) {
    case 'deadline':
      return withinWatch(changeDeadline(s))
    case 'today':
      return !isFinished(s) && s.dispatch_date === today
    case 'tomorrow':
      return !isFinished(s) && s.dispatch_date === tomorrow
    case 'ready':
      return (s.status === 'QC Done' || s.status === 'Partially Dispatched') && hasActiveLine(s)
    case 'finished':
      return isFinished(s)
    default:
      return true
  }
}

interface Group {
  key: string
  title: string
  note?: string
  tone?: 'fail'
  rows: Row[]
}

// Upcoming days first (soonest at the top), then overdue, then undated, then finished.
function buildGroups(rows: Row[], today: string, tomorrow: string, filter: Filter): Group[] {
  // Deadline view: one list, closest deadline first (already-passed ones at the very top).
  if (filter === 'deadline') {
    const when = (s: Row) => changeDeadline(s)?.getTime() ?? Infinity
    return rows.length ? [{ key: 'deadline', title: 'Closest deadline first', note: 'Cancel or reschedule before it passes', rows: [...rows].sort((a, b) => when(a) - when(b)) }] : []
  }
  const byApp = (a: Row, b: Row) => (a.appointment_at ?? '').localeCompare(b.appointment_at ?? '')
  const overdue: Row[] = []
  const days = new Map<string, Row[]>()
  const undated: Row[] = []
  const sentOpen: Row[] = [] // left the warehouse, waiting to be closed: not overdue
  const finished: Row[] = []
  for (const s of rows) {
    if (isFinished(s)) finished.push(s)
    else if (!s.dispatch_date) undated.push(s)
    else if (s.dispatch_date < today) (s.status === 'Dispatched' ? sentOpen : overdue).push(s)
    else days.set(s.dispatch_date, [...(days.get(s.dispatch_date) ?? []), s])
  }
  const out: Group[] = []
  for (const day of [...days.keys()].sort()) {
    out.push({
      key: day,
      title: day === today ? 'Today' : day === tomorrow ? 'Tomorrow' : fmtDayLong(day),
      note: day === today || day === tomorrow ? fmtDayLong(day) : undefined,
      rows: days.get(day)!.sort(byApp)
    })
  }
  if (overdue.length)
    out.push({
      key: 'overdue',
      title: 'Overdue',
      note: 'Dispatch date has passed',
      tone: 'fail',
      rows: overdue.sort((a, b) => (a.dispatch_date! < b.dispatch_date! ? -1 : 1))
    })
  if (sentOpen.length) out.push({ key: 'sent', title: 'Dispatched', note: 'Not closed yet', rows: sentOpen.sort((a, b) => b.dispatch_date!.localeCompare(a.dispatch_date!)) })
  if (undated.length) out.push({ key: 'none', title: 'No dispatch date', rows: undated.sort(byApp) })
  if (finished.length)
    out.push({
      key: 'finished',
      title: 'Finished',
      rows: finished.sort((a, b) => (b.dispatch_date ?? '').localeCompare(a.dispatch_date ?? ''))
    })
  return out
}

// Amazon receiving, per SKU line: a quiet indicator, not a warning.
// A three-light signal: QC, then Dispatch (labels, dispatch and the manager's final confirmation), then Amazon receiving.
// Only the step that needs attention is lit; finished steps are a quiet green tick, later steps stay dim.
type Slot = { state: 'done' | 'active' | 'idle'; glyph?: keyof typeof G; label: string; bg?: string }

function StatusIcons({
  status,
  hold,
  labelsPending,
  awaitingWm,
  lines
}: {
  status: string
  hold: boolean
  labelsPending: boolean
  awaitingWm: boolean
  lines: { status: string; unit_qty: number; received_qty?: number | null; receive_short_qty?: number | null }[]
}) {
  const holdChip = hold ? (
    <Tip label="On hold">
      <span role="img" aria-label="On hold" className="w-6 h-6 rounded-full flex items-center justify-center text-white shrink-0" style={{ background: RED }}>
        <Glyph glyph="pause" size={14} />
      </span>
    </Tip>
  ) : null

  if (status === 'Cancelled') {
    return (
      <span className="inline-flex items-center gap-1.5">
        {holdChip}
        <Tip label="Cancelled">
          <span role="img" aria-label="Cancelled" className="inline-flex items-center justify-center h-9 w-24 rounded-full text-white" style={{ background: GREY }}>
            <Glyph glyph="x" size={18} />
          </span>
        </Tip>
      </span>
    )
  }

  const qcDone = status !== 'Created' && status !== 'QC In Progress'
  const dispatched = status === 'Closed'
  const slots: Slot[] = []

  // 1. QC
  slots.push(
    qcDone
      ? { state: 'done', label: 'QC done' }
      : { state: 'active', glyph: 'clipCheck', label: status === 'QC In Progress' ? 'QC in progress' : 'QC pending' }
  )

  // 2. Dispatch, with the single action that is needed right now
  if (dispatched) slots.push({ state: 'done', label: 'Dispatched' })
  else if (lines.every((l) => l.status === 'Not Dispatched')) slots.push({ state: 'idle', glyph: 'truck', label: 'Marked not dispatched' })
  else if (!qcDone) slots.push({ state: 'idle', glyph: 'truck', label: 'Dispatch: after QC' })
  else if (awaitingWm) slots.push({ state: 'active', glyph: 'pen', label: 'Awaiting warehouse manager' })
  else if (labelsPending) slots.push({ state: 'active', glyph: 'tag', label: 'Box labels pending' })
  else slots.push({ state: 'active', glyph: 'truck', label: status === 'Partially Dispatched' ? 'Partially dispatched' : 'Ready to dispatch' })

  // 3. Amazon receiving, only once everything is dispatched and confirmed
  if (dispatched) {
    const pending = lines.reduce((n, l) => n + pendingUnits(l), 0)
    const short = lines.reduce((n, l) => n + (l.receive_short_qty ?? 0), 0)
    slots.push(
      pending > 0
        ? { state: 'active', glyph: 'clock', label: `Receiving pending: ${pending} units` }
        : { state: 'done', glyph: 'dbl', label: short > 0 ? `Receiving closed with ${short} short` : 'Received at Amazon' }
    )
  } else slots.push({ state: 'idle', glyph: 'clock', label: 'Receiving: after dispatch' })

  return (
    <span className="inline-flex items-center gap-1.5">
      {holdChip}
      <span className="inline-flex items-center justify-center gap-1.5 h-9 w-24 rounded-full bg-[#f0f1f3]">
        {slots.map((sl, k) => (
          <Tip key={k} label={sl.label}>
            <span
              role="img"
              aria-label={sl.label}
              className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 ${sl.state === 'active' ? 'bg-white text-ink shadow-[0_1px_2px_rgba(16,24,40,0.18)]' : sl.state === 'done' ? 'bg-ink text-white' : 'bg-[#e6e9ed] text-[#b4bbc4]'}`}
            >
              {sl.state === 'done' ? <Glyph glyph={sl.glyph ?? 'check'} size={sl.glyph === 'dbl' ? 14 : 13} /> : sl.glyph && <Glyph glyph={sl.glyph} size={14} />}
            </span>
          </Tip>
        ))}
      </span>
    </span>
  )
}

// fixed widths for the short, predictable columns; the SKU column takes everything that is left
const COLS = 'lg:grid-cols-[108px_112px_140px_88px_minmax(0,1fr)_190px_110px]'

export function Shipments() {
  const { profile } = useAuth()
  const { data, error, loading } = useLive<Row[]>(
    async () => {
      return fetchAll<Row>((a, b) =>
        supabase
          .from('shipments')
          .select('*, shipment_lines(*), dispatches(id, wm_approved_at), box_label_checks(scanned)')
          .order('created_at', { ascending: false })
          .order('id')
          .range(a, b)
      )
    },
    ['shipments', 'shipment_lines', 'dispatches', 'box_label_checks'],
    'shipments-list'
  )
  const fin = isViewOnly(profile)
  const isFinance = isFinanceOnly(profile)
  const showDeadlines = !(profile?.role === 'qc' && !profile.is_admin) && !fin // QC and Finance do not manage Amazon deadlines
  const filters = (showDeadlines ? FILTERS : FILTERS.filter((f) => f.id !== 'deadline')).filter((f) => !(fin && f.id === 'ready'))
  const [filter, setFilter] = usePageState<Filter>('shipments.filter', 'all')
  const [query, setQuery] = usePageState('shipments.query', '')

  const [skus, setSkus] = usePageState<string[]>('shipments.skus', [])
  const [sort, setSort] = usePageState<SortId>('shipments.sort', 'default')
  const bySku = skus.length > 0
  const options = useMemo(() => skuOptions(data ?? []), [data])

  const today = todayISO()
  const tomorrow = addDaysISO(1)

  const counts = useMemo(() => {
    const out = {} as Record<Filter, number>
    for (const f of FILTERS) out[f.id] = (data ?? []).filter((s) => matches(s, f.id, today, tomorrow)).length
    return out
  }, [data, today, tomorrow])

  // The tab and the search apply to both the usual list and the SKU view.
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return (data ?? [])
      .filter((s) => matches(s, filter, today, tomorrow))
      .filter(
        (s) =>
          !q ||
          [s.fba_id, s.warehouse, ...s.shipment_lines.map((l) => l.product_name)].some((v) => v.toLowerCase().includes(q))
      )
  }, [data, filter, query, today, tomorrow])
  const groups = useMemo<Group[]>(() => {
    if (sort === 'default') return buildGroups(visible, today, tomorrow, filter)
    // Any other order is one flat list, so the day groups do not get in its way.
    const key = (s: Row) => ({ ...s, units: s.shipment_lines.filter((l) => l.status !== 'Cancelled').reduce((n, l) => n + l.unit_qty, 0) })
    const rows = [...visible].sort((a, b) => compareBy(sort, key(a), key(b)))
    return rows.length ? [{ key: 'sorted', title: 'Sorted', note: SORTS.find((o) => o.id === sort)!.label, rows }] : []
  }, [visible, today, tomorrow, filter, sort])

  const needDecision = useMemo(() => (data ?? []).filter((s) => withinWatch(changeDeadline(s))).length, [data])

  const filterProps = {
    query,
    onQuery: setQuery,
    searchPlaceholder: 'Search FBA ID, product, warehouse',
    searchLabel: 'Search shipments',
    tabs: filters.map((f) => ({ id: f.id, label: f.label, count: counts[f.id] })),
    active: filter,
    onTab: (id: string) => setFilter(id as Filter),
    tabsLabel: 'Filter shipments'
  }

  return (
    <Page wide>
      <ListHead
        title="Shipments"
        action={
          (profile?.role === 'inventory' || !!profile?.is_admin) && (
            <Link to="/shipments/new" className="min-h-[44px] px-4 rounded-lg bg-ink text-white font-medium flex items-center">
              New shipment
            </Link>
          )
        }
        filter={filterProps}
        columns={
          !bySku && groups.length > 0 && (
          <div className="hidden lg:grid grid-cols-[152px_1fr] pt-1 pb-2 text-[13px] text-muted font-medium">
            <span />
            <div className={`grid ${COLS} gap-x-4 px-5`}>
              <span>Dispatch date</span>
              <span>Type</span>
              <span>Shipment</span>
              <span>FC</span>
              <span>Products</span>
              <span>Appointment</span>
              <span>{isFinance ? 'IRN' : 'Status'}</span>
            </div>
          </div>
      )
        }
      />

      {(profile?.role === 'inventory' || !!profile?.is_admin) && needDecision > 0 && filter !== 'deadline' && (
        <div role="alert" className="mb-4 rounded-lg bg-[#fdeedb] px-4 py-3 flex items-center justify-between gap-3 flex-wrap">
          <span className="text-[15px] font-medium text-warn">
            {needDecision} shipment{needDecision > 1 ? 's' : ''} need a decision in the next 48 hours: cancel or reschedule to protect account health.
          </span>
          <button type="button" onClick={() => setFilter('deadline')} className="min-h-[40px] px-4 rounded-lg bg-ink text-white text-sm font-medium">
            Show them
          </button>
        </div>
      )}
      {error && <ErrorBox message={error} />}
      {loading && !data && <Loading />}
      {data && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <SkuPicker options={options} picked={skus} onChange={setSkus} />
          <label className="flex items-center gap-2 text-sm text-muted">
            Sort by
            <select className="min-h-[44px] rounded-lg bg-surface shadow-card px-3 font-medium text-ink" value={sort} onChange={(e) => setSort(e.target.value as SortId)}>
              {SORTS.map((o) => (
                <option key={o.id} value={o.id}>
                  {bySku && o.id === 'default' ? 'Default' : o.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      {data && bySku && <SkuTable shipments={visible} picked={skus} viewOnly={fin} sort={sort} />}
      {data && !bySku && groups.length === 0 && <Empty>No shipments match.</Empty>}

      {!bySku && groups.length > 0 && (
        <div>

          <div key={filter} className="space-y-4 swap-in">
          {groups.map((g) => {
            const isDay = /^\d{4}-\d{2}-\d{2}$/.test(g.key)
            const [wd, dd, mon, yr] = isDay ? fmtDayLong(g.key).split(' ') : []
            const isToday = g.key === today
            const count = `${g.rows.length} shipment${g.rows.length > 1 ? 's' : ''}`
            return (
            <section key={g.key} aria-label={g.title} className="bg-surface shadow-card rounded-xl overflow-clip lg:grid lg:grid-cols-[152px_1fr]">
              {/* the date stays in view while its shipments scroll past: the whole bar on phones, the text inside the column on desktop */}
              <div
                className={`max-lg:sticky max-lg:top-[calc(3.5rem+var(--sticky-head,0px))] max-lg:z-10 ${
                  isToday ? 'bg-ink text-white' : 'bg-[#eef0f2]'
                }`}
              >
              <div className="px-4 lg:px-5 py-3 lg:py-5 flex items-baseline justify-between lg:block lg:sticky lg:top-[var(--sticky-head,0px)]">
                {isDay ? (
                  <div className="flex items-baseline gap-2.5 lg:block">
                    <div className="text-2xl lg:text-[40px] font-semibold leading-none tracking-tight">{dd}</div>
                    <div className={`lg:mt-1.5 text-sm ${isToday ? 'text-white/75' : 'text-muted'}`}>
                      {wd} · {mon} {yr}
                    </div>
                    {(g.key === today || g.key === tomorrow) && (
                      <div className={`text-sm font-semibold lg:mt-2 ${isToday ? 'text-white' : 'text-ink'}`}>{g.title}</div>
                    )}
                  </div>
                ) : (
                  <div>
                    <h2 className={`text-base font-semibold ${g.tone === 'fail' ? 'text-fail' : ''}`}>{g.title}</h2>
                    {g.note && <div className="text-sm text-muted mt-0.5">{g.note}</div>}
                  </div>
                )}
                <span className={`text-[13px] lg:block lg:mt-3 ${isToday ? 'text-white/75' : 'text-muted'}`}>{count}</span>
              </div>
              </div>
              <ul className="divide-y divide-line min-w-0">
                {g.rows.map((s) => {
                  const liveLines = s.shipment_lines.filter((l) => l.status !== 'Cancelled')
                  const shownLines = s.status === 'Cancelled' ? s.shipment_lines : liveLines // a cancelled shipment still lists its SKUs
                  const units = shownLines.reduce((n, l) => n + l.unit_qty, 0)
                  const shipped = s.dispatches.length > 0
                  const awaiting = s.dispatches.some((d) => !d.wm_approved_at)
                  return (
                    <li key={s.id}>
                      <Link
                        to={`/shipments/${s.id}`}
                        className={`flex flex-col gap-3 lg:grid ${COLS} lg:gap-x-4 px-4 lg:px-5 py-4 lg:py-5 lg:items-center hover:bg-canvas ${
                          s.on_hold ? 'bg-fail/[0.04]' : ''
                        }`}
                      >
                        <div className="flex items-center justify-between gap-3 lg:contents">
                          <div className="flex items-center lg:col-start-2 lg:row-start-1 lg:self-center">
                            <ModePill large mode={s.dispatch_mode} cancelled={s.status === 'Cancelled'} />
                          </div>
                          <div className="flex flex-wrap justify-end gap-1.5 lg:justify-start lg:col-start-7 lg:row-start-1">
                            {fin && !isFinance ? (
                              s.status === 'Cancelled' ? <StatusStamp status="Cancelled" /> : s.dispatches.length > 0 ? <StatusStamp status="Dispatched" /> : <Chip tone="gray">Not dispatched</Chip>
                            ) : fin ? (
                              <span className={`text-sm font-mono break-all ${s.irn ? 'font-medium' : 'text-muted font-sans'}`}>{s.irn || 'No IRN yet'}</span>
                            ) : (
                            <StatusIcons
                                status={s.status}
                                hold={s.on_hold}
                                labelsPending={(s.status === 'QC Done' || s.status === 'Partially Dispatched') && needsBoxLabels(s.dispatch_mode ?? '') && s.box_label_checks.some((c) => !c.scanned)}
                                awaitingWm={awaiting}
                                lines={liveLines}
                              />
                            )}
                            {!fin && s.status !== 'Cancelled' && s.dispatches.length > 0 && (
                              <ReceiveBar
                                got={liveLines.reduce((n, l) => n + (l.received_qty ?? 0), 0)}
                                units={liveLines.reduce((n, l) => n + l.unit_qty, 0)}
                                short={liveLines.reduce((n, l) => n + (l.receive_short_qty ?? 0), 0)}
                                className="w-full max-lg:basis-full"
                              />
                            )}
                          </div>
                        </div>

                        <div className="flex flex-col gap-1.5 lg:contents">
                          <div className={`font-mono font-normal break-all lg:col-start-3 lg:row-start-1 ${s.status === 'Cancelled' ? 'text-muted line-through' : ''}`}>{s.fba_id} <CopyId id={s.fba_id} /></div>
                          <div className="flex items-center gap-2 text-sm text-muted lg:text-ink lg:block lg:col-start-4 lg:row-start-1">
                            <span>{s.warehouse}</span>
                            {s.box_qty_total ? <span className="text-muted lg:block">{s.box_qty_total} {s.box_qty_total === 1 ? 'box' : 'boxes'}</span> : null}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm text-muted lg:contents">
                          <div className="lg:col-start-1 lg:row-start-1 lg:text-[15px]">
                            <span className="lg:hidden">Dispatch </span>
                            <span className="font-semibold text-ink">{s.dispatch_date ? fmtDate(s.dispatch_date) : '—'}</span>
                          </div>
                          <div className="max-lg:basis-full lg:col-start-6 lg:row-start-1">
                            {s.appointment_at ? (
                              <>
                                <span className="lg:hidden">Appt </span>
                                {fmtDateTime(s.appointment_at)}
                              </>
                            ) : needsAppointment(s.dispatch_mode ?? '') ? (
                              'No appointment'
                            ) : (
                              <span className="max-lg:hidden">—</span>
                            )}
                            {showDeadlines && (
                              <div className="mt-0.5">
                                <DeadlineBadge shipment={s} />
                              </div>
                            )}
                          </div>
                        </div>

                        {shownLines.length > 1 ? (
                          // several SKUs: each SKU is its own soft grey rounded rectangle (name, units, boxes), flowing side by side
                          <div className="min-w-0 lg:col-start-5 lg:row-start-1">
                            <ul className="flex flex-wrap gap-2">
                              {shownLines.map((l) => (
                                <li key={l.id} className={`rounded-xl bg-[#f0f1f3] px-3 py-2 text-sm leading-snug max-w-full ${s.status === 'Cancelled' ? 'text-muted' : ''}`}>
                                  <div className="font-medium break-words">{l.product_name}</div>
                                  <div className="mt-0.5 tabular-nums text-muted">
                                    {l.unit_qty} units{l.box_qty ? <span> · {l.box_qty} {l.box_qty === 1 ? 'box' : 'boxes'}</span> : null}
                                  </div>
                                </li>
                              ))}
                            </ul>
                            <div className="mt-2 text-[13px] text-muted tabular-nums">
                              {shownLines.length} SKUs · {units} units{s.box_qty_total ? <span> · {s.box_qty_total} boxes</span> : null}
                            </div>
                          </div>
                        ) : (
                          <div className={`text-sm min-w-0 lg:col-start-5 lg:row-start-1 ${s.status === 'Cancelled' ? 'text-muted' : ''}`}>
                            {shownLines[0]?.product_name}
                            <span className="text-muted"> · {shownLines[0]?.unit_qty} units</span>
                          </div>
                        )}
                      </Link>
                    </li>
                  )
                })}
              </ul>
            </section>
            )
          })}
          </div>
        </div>
      )}
    </Page>
  )
}
