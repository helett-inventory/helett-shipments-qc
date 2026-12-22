import { useContext } from 'react'
import { NeedsContext } from '../hooks/needsContext'
import { NotificationBell } from './NeedsStrip'

// Search and notifications for the top right of every desktop page header, to the left of the page's own buttons
// (like New shipment). Phones have the same two in their top bar. The search panel itself lives in the app shell.
export const OPEN_SEARCH = 'helett:open-search'

export function HeaderTools() {
  const items = useContext(NeedsContext)
  return (
    <div className="hidden lg:flex items-center gap-2 no-print">
      <button
        type="button"
        onClick={() => window.dispatchEvent(new Event(OPEN_SEARCH))}
        aria-label="Search shipments"
        className="h-11 w-[220px] xl:w-[280px] pl-4 pr-3 rounded-lg bg-surface shadow-card hover:bg-[#f0f1f3] text-muted text-[15px] flex items-center gap-3 whitespace-nowrap"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
        <span>Search shipments</span>
        <kbd className="ml-auto text-[12px] font-sans font-medium rounded-md bg-canvas px-1.5 py-0.5">/</kbd>
      </button>
      <NotificationBell items={items} />
    </div>
  )
}
