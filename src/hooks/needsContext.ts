import { createContext } from 'react'
import type { Need } from './useNeeds'

// The to-do items are fetched once, by the app shell. Page headers read them from here.
export const NeedsContext = createContext<Need[]>([])
