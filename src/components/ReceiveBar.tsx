// Small Amazon receiving progress: units received out of units sent on the shipment.
export function ReceiveBar({ got, units, short = 0, className = '' }: { got: number; units: number; short?: number; className?: string }) {
  const pct = units ? Math.min(100, (got / units) * 100) : 0
  return (
    <span className={`flex flex-wrap items-center gap-x-2 ${className}`}>
      <span className="h-1.5 flex-1 min-w-[40px] rounded-full bg-[#e6e8eb] overflow-hidden" aria-hidden="true">
        <span className="block h-full rounded-full bg-ink" style={{ width: `${pct}%` }} />
      </span>
      <span className="shrink-0 text-[12px] text-muted tabular-nums">
        {got.toLocaleString()} / {units.toLocaleString()} received
      </span>
      {short > 0 && <span className="basis-full text-[12px] text-muted">{short.toLocaleString()} closed short</span>}
    </span>
  )
}
