import { fetchAll, supabase } from './supabase'

// What the search box looks through: one light row per shipment, loaded when the search opens and reused for a minute.
export interface SearchRow {
  id: string
  ref: string
  fba_id: string
  warehouse: string
  dispatch_date: string | null
  dispatch_mode: string | null
  status: string
  irn: string | null
  shipment_lines: { asin: string; product_name: string; status: string }[]
}

const FRESH_MS = 60_000
let rows: SearchRow[] | null = null
let loadedAt = 0
let inflight: Promise<SearchRow[]> | null = null
let generation = 0 // a request started before a change or sign-out must not refill the index

// Something changed: the next search reads again (the old rows stay on screen meanwhile).
export function staleSearchIndex() {
  generation++
  loadedAt = 0
  inflight = null
}

export function clearSearchIndex() {
  staleSearchIndex()
  rows = null
}

export function cachedIndex(): SearchRow[] | null {
  return rows
}

export async function loadIndex(): Promise<SearchRow[]> {
  if (rows && Date.now() - loadedAt < FRESH_MS) return rows
  if (inflight) return inflight
  const started = generation
  const request = fetchAll<SearchRow>((a, b) =>
    supabase
      .from('shipments')
      .select('id, ref, fba_id, warehouse, dispatch_date, dispatch_mode, status, irn, shipment_lines(asin, product_name, status)')
      .order('created_at', { ascending: false })
      .order('id')
      .range(a, b)
  )
    .then((data) => {
      if (started === generation) {
        rows = data
        loadedAt = Date.now()
      }
      return data
    })
    .finally(() => {
      if (inflight === request) inflight = null
    })
  inflight = request
  return request
}

export interface SearchHit {
  row: SearchRow
  product: string // the product that matched, or a summary when the match was on the shipment itself
}

// Every word typed must appear somewhere in the shipment (ID, SH number, FC, type, IRN, product, ASIN).
// FBA ID matches come first, then newest dispatch date.
export function searchShipments(index: SearchRow[], query: string, limit = 8): SearchHit[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  const hits: { hit: SearchHit; score: number }[] = []
  for (const row of index) {
    const lines = row.shipment_lines.filter((l) => l.status !== 'Cancelled')
    const head = [row.fba_id, row.ref, row.warehouse, row.dispatch_mode ?? '', row.irn ?? ''].join(' ').toLowerCase()
    const body = lines.map((l) => `${l.product_name} ${l.asin}`.toLowerCase())
    const all = head + ' ' + body.join(' ')
    if (!words.every((w) => all.includes(w))) continue
    const fba = row.fba_id.toLowerCase()
    const score = fba.startsWith(words[0]) ? 0 : fba.includes(words[0]) || row.ref.toLowerCase().includes(words[0]) ? 1 : row.warehouse.toLowerCase() === words[0] ? 2 : 3
    const matched = lines.find((l, i) => words.some((w) => body[i].includes(w) && !head.includes(w)))
    const product = matched ? matched.product_name : lines.length === 1 ? lines[0].product_name : `${lines.length} SKUs`
    hits.push({ hit: { row, product }, score })
  }
  hits.sort((a, b) => a.score - b.score || (b.hit.row.dispatch_date ?? '').localeCompare(a.hit.row.dispatch_date ?? ''))
  return hits.slice(0, limit).map((h) => h.hit)
}
