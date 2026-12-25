import { create } from 'zustand'
import { categories, parseSource, type Category, type Source } from './catalog.ts'

export type SearchHistoryItem = { keyword: string; type: Category; source?: Source }

const KEY = 'moff.search-history'
const LIMIT = 12

function read(): SearchHistoryItem[] {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    if (!Array.isArray(value)) return []
    const items: SearchHistoryItem[] = []
    for (const item of value) {
      if (typeof item?.keyword !== 'string' || typeof item.type !== 'string' || !Object.hasOwn(categories, item.type))
        continue
      const keyword = item.keyword.trim()
      if (!keyword || keyword.length > 60 || items.some((entry) => entry.keyword === keyword)) continue
      items.push({ keyword, type: item.type, source: parseSource(item.source) })
      if (items.length === LIMIT) break
    }
    return items
  } catch {
    return []
  }
}

function save(items: SearchHistoryItem[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(items))
  } catch {
    // Keep in-memory history usable when browser storage is unavailable.
  }
  return items
}

export const useSearchHistory = create<{
  items: SearchHistoryItem[]
  add: (keyword: string, type: Category, source?: Source) => void
  remove: (keyword: string) => void
  clear: () => void
}>((set) => ({
  items: read(),
  add: (keyword, type, source) =>
    set((state) => {
      const trimmed = keyword.trim()
      const first = state.items[0]
      if (
        !trimmed ||
        trimmed.length > 60 ||
        (first?.keyword === trimmed && first.type === type && first.source === source)
      )
        return state
      const items = save(
        [{ keyword: trimmed, type, source }, ...state.items.filter((item) => item.keyword !== trimmed)].slice(0, LIMIT),
      )
      return { items }
    }),
  remove: (keyword) => set((state) => ({ items: save(state.items.filter((item) => item.keyword !== keyword)) })),
  clear: () => set({ items: save([]) }),
}))
