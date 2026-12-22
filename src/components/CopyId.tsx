import { useState } from 'react'

// Icon-only copy of one FBA shipment ID. It often sits inside a clickable row, so it is a span acting as a button
// (a button may not live inside a link or another button) and it keeps the click from opening the row.
export function CopyId({ id, className = '' }: { id: string; className?: string }) {
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle')

  async function copy(e: React.SyntheticEvent) {
    e.preventDefault()
    e.stopPropagation()
    try {
      await navigator.clipboard.writeText(id)
      setState('done')
    } catch {
      setState('failed')
    }
    window.setTimeout(() => setState('idle'), 1500)
  }

  const label = state === 'done' ? 'Copied' : state === 'failed' ? 'Copy failed' : `Copy ${id}`
  return (
    <span
      role="button"
      tabIndex={0}
      title={label}
      aria-label={label}
      onClick={copy}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && copy(e)}
      className={`inline-flex shrink-0 items-center justify-center align-middle w-7 h-7 -my-1 rounded-md cursor-pointer no-print ${
        state === 'done' ? 'text-ok' : state === 'failed' ? 'text-fail' : 'text-muted hover:text-ink hover:bg-black/[0.06]'
      } ${className}`}
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {state === 'done' ? (
          <path d="M5 12.5 10 17.5 19 7" />
        ) : (
          <>
            <rect x="9" y="9" width="11" height="11" rx="2" />
            <path d="M5 15V6a2 2 0 0 1 2-2h9" />
          </>
        )}
      </svg>
    </span>
  )
}
