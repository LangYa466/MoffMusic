import type { Song, Source } from './catalog.ts'
import { search } from './music.ts'

// Keep only validated matches from this session. Old persisted guesses were keyed by ID alone.
const matches = new Map<string, { input: Song; result: Song }>()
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
  if (!entry) return undefined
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

export function cachedRoomTrack(track: Song): Song | undefined {
  if (track.local || track.source !== 'netease') return undefined
  return cached(track, 'qq')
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
  const title = normalize(track.name)
  const artists = credits(track)
  if (!title || !artists || !Number.isFinite(track.duration) || track.duration <= 0) return undefined

  const keyword = `${track.name} ${track.artists[0].name}`
  const { items } = await search(keyword, 'song', { [target]: 1 }, 20, signal ?? new AbortController().signal, target)
  signal?.throwIfAborted()
  const album = normalize(track.album.name)
  const subtitle = normalize(track.subtitle)
  let best: Song | undefined
  let bestRank = -1
  let ambiguous = false
  for (const candidate of items as Song[]) {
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
  if (!best || ambiguous) return undefined
  if (matches.size >= limit) matches.delete(matches.keys().next().value!)
  matches.set(`${target}:${track.id}`, { input: track, result: best })
  return best
}
