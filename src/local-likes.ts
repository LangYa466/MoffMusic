import { create } from 'zustand'
import { songKey, type Song } from './catalog'

const KEY = 'moff.likes'

function read(): Song[] {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    if (!Array.isArray(value)) return []
    const items: Song[] = []
    for (const song of value) {
      if (!song?.mid || typeof song.name !== 'string' || !song.album || !Array.isArray(song.artists) || song.local)
        continue
      // Older QQ entries have no provider. A numeric MID alone is not a NetEase identifier.
      song.source ??= song.album.source ?? song.artists[0]?.source ?? 'qq'
      if (song.source === 'netease' ? song.mid === String(song.id) : song.source === 'qq') items.push(song)
    }
    return items
  } catch {
    return []
  }
}

export const useLocalLikes = create<{ items: Song[]; toggle: (track: Song) => boolean }>((set, get) => ({
  items: read(),
  toggle(track) {
    const previous = get().items
    const key = songKey(track)
    const items = previous.filter((item) => songKey(item) !== key)
    if (items.length === previous.length) items.unshift(track)
    try {
      localStorage.setItem(KEY, JSON.stringify(items))
    } catch {
      return false
    }
    set({ items })
    return true
  },
}))
