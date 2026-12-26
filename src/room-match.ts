import { NoContent, type Song, type Source } from './catalog.ts'
import { search } from './music.ts'

const cacheLifetime = 7 * 24 * 60 * 60 * 1000
const keywordLimit = 60
type SavedMatch = { expires: number; result: Song }
const matches = new Map<string, SavedMatch & { input: Song }>()
const limit = 400

function normalize(value: string) {
  return value.normalize('NFKC').toLowerCase().trim().replace(/\s+/g, ' ')
}

function credits(track: Song) {
  const names = track.artists.map((artist) => normalize(artist.name))
  return names.length && names.every(Boolean) ? JSON.stringify(names.sort()) : ''
}

function cached(track: Song, target: Source) {
  const entry = matches.get(`${target}:${track.id}`)
  if (!entry || entry.expires <= Date.now()) return undefined
  const { input, result } = entry
  if (
    track === input ||
    (track.mid === input.mid &&
      track.name === input.name &&
      track.subtitle === input.subtitle &&
      track.duration === input.duration &&
      track.album.name === input.album.name &&
      track.isrc === input.isrc &&
      credits(track) === credits(input))
  )
    return result
}

// Subtitles sometimes carry the edition instead of the title. Do not discard version tags.
const edition =
  /\b(live|remix|mix|instrumental|acoustic|cover|demo|remaster(?:ed)?|karaoke|edit|version)\b|伴奏|現場|现场|翻唱|純音樂|纯音乐|版/i

/** A false positive here can write a different recording into a user's library. */
export async function matchTrack(track: Song, target: Source, signal?: AbortSignal): Promise<Song | undefined> {
  signal?.throwIfAborted()
  if (track.local || !Number.isSafeInteger(track.id) || track.id <= 0) return undefined
  if (track.source === 'netease' && track.mid !== String(track.id)) return undefined
  if ((track.source ?? 'qq') === target) return track
  const known = cached(track, target)
  if (known) return known
  if (!normalize(track.name) || !credits(track) || !Number.isFinite(track.duration) || track.duration <= 0)
    return undefined

  // QQ limits the query to 60 UTF-16 units. Still compare the complete title and credits below.
  let keyword = `${track.name} ${track.artists[0].name}`
  if (target === 'qq' && keyword.length > keywordLimit) {
    keyword = track.name
      .slice(0, keywordLimit)
      .replace(/[\uD800-\uDBFF]$/, '')
      .trimEnd()
  }
  const { items } = await search(keyword, 'song', { [target]: 1 }, 20, signal ?? new AbortController().signal, target)
  signal?.throwIfAborted()
  const best = selectRecording(track, target, items as Song[])
  if (!best) return undefined
  const key = `${target}:${track.id}`
  matches.delete(key)
  if (matches.size >= limit) matches.delete(matches.keys().next().value!)
  matches.set(key, { input: track, result: best, expires: Date.now() + cacheLifetime })
  return best
}

function selectRecording(track: Song, target: Source, items: Song[]) {
  const title = normalize(track.name)
  const artists = credits(track)
  const album = normalize(track.album.name)
  const subtitle = normalize(track.subtitle)
  let best: Song | undefined
  let bestRank = -1
  let ambiguous = false
  for (const candidate of items) {
    if (
      (candidate.source ?? 'qq') !== target ||
      !Number.isSafeInteger(candidate.id) ||
      candidate.id <= 0 ||
      typeof candidate.mid !== 'string' ||
      !/^[A-Za-z0-9]{1,64}$/.test(candidate.mid) ||
      (target === 'netease' && candidate.mid !== String(candidate.id))
    )
      continue
    if (
      normalize(candidate.name) !== title ||
      credits(candidate) !== artists ||
      !Number.isFinite(candidate.duration) ||
      candidate.duration <= 0 ||
      Math.abs(candidate.duration - track.duration) > 3
    )
      continue
    const other = normalize(candidate.subtitle)
    if (other !== subtitle && (edition.test(other) || edition.test(subtitle))) continue
    if (track.isrc && candidate.isrc && candidate.isrc !== track.isrc) continue
    const otherAlbum = normalize(candidate.album.name)
    if (album !== otherAlbum && (edition.test(album) || edition.test(otherAlbum))) continue
    const rank = track.isrc && candidate.isrc === track.isrc ? 2 : album && otherAlbum === album ? 1 : 0
    if (rank > bestRank) {
      best = candidate
      bestRank = rank
      ambiguous = false
    } else if (rank === bestRank && candidate.id !== best?.id) ambiguous = true
  }
  return ambiguous ? undefined : best
}

// Only room imports use persisted matches. Library writes still require a live or in-session match.
const cacheKey = 'moff.room.qqMatches.v1'
const cacheLimit = 1000
const parallelSearches = 3

function readMatches() {
  const saved = new Map<string, SavedMatch>()
  if (typeof window === 'undefined') return saved
  try {
    const entries = JSON.parse(window.localStorage.getItem(cacheKey) ?? '[]')
    if (!Array.isArray(entries)) return saved
    const now = Date.now()
    for (const entry of entries.slice(-cacheLimit)) {
      if (!Array.isArray(entry)) continue
      const [key, value] = entry
      const raw = value?.result
      if (
        typeof key !== 'string' ||
        !Number.isFinite(value?.expires) ||
        value.expires <= now ||
        raw?.source !== 'qq' ||
        raw.local ||
        raw.songType !== undefined ||
        (raw.mediaMid !== undefined && typeof raw.mediaMid !== 'string') ||
        typeof raw.name !== 'string' ||
        typeof raw.subtitle !== 'string' ||
        typeof raw.album?.name !== 'string' ||
        typeof raw.album.cover !== 'string' ||
        typeof raw.album.mid !== 'string' ||
        !Array.isArray(raw.artists) ||
        !raw.artists.length ||
        !raw.artists.every((a: Song['artists'][number]) => typeof a?.name === 'string' && typeof a.mid === 'string')
      )
        continue
      saved.set(key, value)
    }
  } catch {
    // Storage may be unavailable; the catalog is authoritative.
  }
  return saved
}

/** Resolve the current song and its successors first, but fill the original slots, including duplicates. */
export async function matchRoomTracks(
  tracks: Song[],
  selected: number,
  signal: AbortSignal,
  progress: (done: number, available: number) => void,
) {
  const results: (Song | undefined)[] = tracks.slice()
  const pending = new Map<string, number[]>()
  const saved = readMatches()
  let done = 0
  let available = 0
  for (let step = 0; step < tracks.length; step++) {
    const i = (selected + step) % tracks.length
    const track = tracks[i]
    if (track.source === 'netease') {
      const key = JSON.stringify([
        track.id,
        track.mid,
        track.name,
        credits(track),
        track.duration,
        track.album.name,
        track.subtitle,
        track.isrc,
      ])
      const stored = saved.get(key)
      const known = cached(track, 'qq') ?? (stored && selectRecording(track, 'qq', [stored.result]))
      if (!known) {
        const positions = pending.get(key)
        if (positions) positions.push(i)
        else pending.set(key, [i])
        continue
      }
      results[i] = known
    }
    done++
    available++
  }
  progress(done, available)
  const jobs = pending.entries()
  let changed = false
  async function worker() {
    for (const [key, positions] of jobs) {
      signal.throwIfAborted()
      const match = await matchTrack(tracks[positions[0]], 'qq', signal).catch((error) => {
        if (error instanceof NoContent) return undefined
        throw error
      })
      signal.throwIfAborted()
      for (const index of positions) results[index] = match
      if (match) {
        available += positions.length
        if (saved.size >= cacheLimit) saved.delete(saved.keys().next().value!)
        saved.set(key, { expires: Date.now() + cacheLifetime, result: match })
        changed = true
      }
      done += positions.length
      progress(done, available)
    }
  }
  await Promise.all(Array.from({ length: Math.min(parallelSearches, pending.size) }, worker))
  signal.throwIfAborted()
  if (changed && typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(cacheKey, JSON.stringify([...saved]))
    } catch {
      // A full storage quota must not block playback.
    }
  }
  return results
}
