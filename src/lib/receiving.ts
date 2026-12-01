// Units still waiting on Amazon for a SKU line. Units closed as returned, rejected or cut short are no longer waiting.
export function pendingUnits(l: { unit_qty: number; received_qty?: number | null; receive_short_qty?: number | null }): number {
  return Math.max(0, l.unit_qty - (l.received_qty ?? 0) - (l.receive_short_qty ?? 0))
}

export const SHORT_TYPES = ['Returned', 'Rejected', 'Cut short'] as const
export type ShortType = (typeof SHORT_TYPES)[number]
