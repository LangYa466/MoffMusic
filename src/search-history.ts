import { create } from 'zustand'
import type { Category } from './catalog'

export type SearchHistoryItem = { keyword: string; type: Category }

const KEY = 'moff.search-history'
const LIMIT = 12

function read(): SearchHistoryItem[] {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(value)
      ? value.filter((item): item is SearchHistoryItem => !!item && typeof item.keyword === 'string' && typeof item.type === 'string')
      : []
  } catch {
    return []
  }
}

function save(items: SearchHistoryItem[]) {
  localStorage.setItem(KEY, JSON.stringify(items))
  return items
}

export const useSearchHistory = create<{
  items: SearchHistoryItem[]
  add: (keyword: string, type: Category) => void
  remove: (keyword: string) => void
  clear: () => void
}>((set) => ({
  items: read(),
  add: (keyword, type) =>
    set((state) => {
      const trimmed = keyword.trim()
      if (!trimmed) return state
      const items = save([{ keyword: trimmed, type }, ...state.items.filter((item) => item.keyword !== trimmed)].slice(0, LIMIT))
      return { items }
    }),
  remove: (keyword) => set((state) => ({ items: save(state.items.filter((item) => item.keyword !== keyword)) })),
  clear: () => set({ items: save([]) }),
}))
