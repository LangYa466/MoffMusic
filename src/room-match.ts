import { api, songs, type Song } from './catalog.ts'

// QQ 音樂的一起聽房間只認 QQ 音樂的 songID，網易雲歌曲必須先配對到 QQ 音樂的對應版本。
const STORAGE_KEY = 'moff.room.match'
const STORAGE_LIMIT = 400

type Matches = Record<string, Song>
let cached: Matches | undefined

function storage(): Storage | undefined {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}

function matches(): Matches {
  if (cached) return cached
  cached = {}
  try {
    const value = JSON.parse(storage()?.getItem(STORAGE_KEY) ?? '{}')
    if (value && typeof value === 'object' && !Array.isArray(value)) cached = value as Matches
  } catch {
    // 損壞的快取直接重建即可。
  }
  return cached
}

function remember(id: number, track: Song) {
  const data = matches()
  data[String(id)] = track
  const keys = Object.keys(data)
  for (const key of keys.slice(0, Math.max(0, keys.length - STORAGE_LIMIT))) delete data[key]
  try {
    storage()?.setItem(STORAGE_KEY, JSON.stringify(data))
  } catch {
    // 儲存空間不足或隱私模式只會失去快取。
  }
}

function normalize(value: string) {
  return value.toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '')
}

function bare(value: string) {
  return normalize(value.replace(/[（(【\[][^）)】\]]*[）)】\]]/g, ''))
}

function score(candidate: Song, target: Song): number {
  const want = normalize(target.name)
  const have = normalize(candidate.name)
  if (!want || !have) return -Infinity
  let points = 0
  if (want === have) points = 70
  else if (bare(target.name) && bare(target.name) === bare(candidate.name)) points = 50
  else if (want.includes(have) || have.includes(want)) points = 25
  else return -Infinity
  const names = target.artists.map((artist) => bare(artist.name)).filter(Boolean)
  if (names.length) {
    const other = candidate.artists.map((artist) => bare(artist.name))
    const shared = names.filter((name) =>
      other.some((value) => value && (value === name || value.includes(name) || name.includes(value))),
    ).length
    if (!shared) return -Infinity
    points += Math.min(shared, 3) * 12
  }
  if (target.duration > 0 && candidate.duration > 0) {
    const diff = Math.abs(target.duration - candidate.duration)
    if (diff > 8) return -Infinity
    points += diff <= 1 ? 30 : diff <= 3 ? 20 : diff <= 6 ? 10 : 0
  }
  return points
}

/** 已配對並快取的 QQ 音樂版本。 */
export function cachedRoomTrack(track: Song | undefined): Song | undefined {
  if (!track || track.local || track.source !== 'netease') return undefined
  return matches()[String(track.id)]
}

/** QQ 音樂歌曲原樣通過；網易雲歌曲依歌名、歌手與時長配對 QQ 音樂的對應版本。 */
export async function resolveRoomTrack(track: Song | undefined, signal?: AbortSignal): Promise<Song | undefined> {
  if (!track || track.local) return undefined
  if (track.source !== 'netease') return track
  const known = cachedRoomTrack(track)
  if (known) return known
  const keyword = [track.name, track.artists[0]?.name].filter(Boolean).join(' ').trim()
  if (!keyword) return undefined
  const data = await api('/search', { keyword, type: 'song', page: 1, limit: 20 }, undefined, signal)
  let best: Song | undefined
  let bestScore = -Infinity
  for (const candidate of songs((data.items ?? []) as Record<string, unknown>[])) {
    if (!Number.isSafeInteger(candidate.id) || candidate.id <= 0 || !candidate.mid) continue
    const value = score(candidate, track)
    if (value > bestScore) {
      best = candidate
      bestScore = value
    }
  }
  if (!best) return undefined
  const matched: Song = { ...best, source: 'qq' }
  remember(track.id, matched)
  return matched
}
