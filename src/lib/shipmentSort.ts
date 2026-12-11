// "Sort by" choices on the Shipments page. 'default' keeps the usual day groups (upcoming first).
export const SORTS = [
  { id: 'default', label: 'Upcoming first' },
  { id: 'dateDesc', label: 'Dispatch date: latest first' },
  { id: 'dateAsc', label: 'Dispatch date: oldest first' },
  { id: 'appointment', label: 'Appointment: soonest first' },
  { id: 'units', label: 'Units: high to low' },
  { id: 'created', label: 'Newest added' }
] as const
export type SortId = (typeof SORTS)[number]['id']

export interface Sortable {
  dispatch_date: string | null
  appointment_at: string | null
  created_at: string
  units: number
}

// Rows with no date go last in either direction.
function byText(a: string | null, b: string | null, dir: 1 | -1): number {
  if (!a || !b) return a ? -1 : b ? 1 : 0
  return a.localeCompare(b) * dir
}

export function compareBy(sort: SortId, a: Sortable, b: Sortable): number {
  switch (sort) {
    case 'dateAsc':
      return byText(a.dispatch_date, b.dispatch_date, 1)
    case 'appointment':
      return byText(a.appointment_at, b.appointment_at, 1)
    case 'units':
      return b.units - a.units
    case 'created':
      return byText(a.created_at, b.created_at, -1)
    default: // latest dispatch date first
      return byText(a.dispatch_date, b.dispatch_date, -1)
  }
}
