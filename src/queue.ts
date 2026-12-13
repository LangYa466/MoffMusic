import type { Song } from './catalog.ts'

export const modes = ['順序播放', '列表循環', '單曲循環'] as const
export type Mode = (typeof modes)[number]
export type Queue = { tracks: Song[]; index: number; mode: Mode; shuffle: boolean; history: number[] }

export function step(queue: Queue, direction: 1 | -1, ended = false) {
  const { tracks, index, mode, history } = queue
  if (!tracks.length) return null
  if (ended && mode === '單曲循環') return { index, history }
  if (queue.shuffle && tracks.length > 1) {
    if (direction === -1 && history.length) return { index: history.at(-1)!, history: history.slice(0, -1) }
    const offset = 1 + Math.floor(Math.random() * (tracks.length - 1))
    return { index: (index + offset) % tracks.length, history: [...history.slice(-99), index] }
  }
  if (ended && mode === '順序播放' && index === tracks.length - 1) return null
  return { index: (index + direction + tracks.length) % tracks.length, history: [] }
}

export function removeAt(queue: Queue, position: number) {
  const tracks = queue.tracks.filter((_, i) => i !== position)
  const index = position < queue.index ? queue.index - 1 : Math.min(queue.index, tracks.length - 1)
  const history = queue.history.filter((i) => i !== position).map((i) => (i > position ? i - 1 : i))
  return { tracks, index, history }
}

export function moveAt(queue: Queue, from: number, direction: 1 | -1) {
  const to = from + direction
  if (!queue.tracks[from] || !queue.tracks[to]) return queue
  const tracks = queue.tracks.slice()
  ;[tracks[from], tracks[to]] = [tracks[to], tracks[from]]
  const remap = (i: number) => (i === from ? to : i === to ? from : i)
  return { tracks, index: remap(queue.index), history: queue.history.map(remap) }
}
