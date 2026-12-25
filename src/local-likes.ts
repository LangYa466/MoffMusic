import { create } from 'zustand'
import type { Song } from './catalog'

const KEY = 'moff.likes'

export function favoriteKey(track: Song) {
  return `${track.source ?? 'qq'}:${track.mid}`
}

function read(): Song[] {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(value) ? (value as Song[]) : []
  } catch {
    return []
  }
}

export const useLocalLikes = create<{ items: Song[]; toggle: (track: Song) => void }>((set) => ({
  items: read(),
  toggle: (track) =>
    set((state) => {
      const key = favoriteKey(track)
      const exists = state.items.some((item) => favoriteKey(item) === key)
      const items = exists ? state.items.filter((item) => favoriteKey(item) !== key) : [track, ...state.items]
      localStorage.setItem(KEY, JSON.stringify(items))
      return { items }
    }),
}))
