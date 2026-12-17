import { useCallback, useState } from 'react'

// Page choices (the day picked on the Calendar, list filters, sort order, search text) are kept here while the
// app is open, so going Back to a page shows it the way it was left. The store lives in memory only: opening the
// app or reloading starts from the defaults (today on the Calendar), and signing out clears it.
const store = new Map<string, unknown>()

export function clearPageState() {
  store.clear()
}

export function usePageState<T>(key: string, initial: T | (() => T)): [T, (v: T | ((prev: T) => T)) => void] {
  const [value, setValue] = useState<T>(() => (store.has(key) ? (store.get(key) as T) : typeof initial === 'function' ? (initial as () => T)() : initial))
  const set = useCallback(
    (v: T | ((prev: T) => T)) => {
      setValue((prev) => {
        const next = typeof v === 'function' ? (v as (p: T) => T)(prev) : v
        store.set(key, next)
        return next
      })
    },
    [key]
  )
  return [value, set]
}
