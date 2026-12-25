import {
  album,
  api,
  collection as qqCollection,
  library as qqLibrary,
  LoginRequired,
  personal as qqPersonal,
  playlist,
  recommended as qqRecommended,
  singer,
  songs,
  sources,
  station as qqStation,
  text,
  trackInfo as qqTrackInfo,
  type Album,
  type Artist,
  type Category,
  type Group,
  type Playlist,
  type Song,
  type Source,
} from './catalog.ts'
import * as netease from './netease.ts'

type Raw = Record<string, any>
export type SearchItem = Song | Album | Artist | Playlist
type Scope = Source | 'all'
export type Cursor = { qq?: number; netease?: number; source?: string }

function itemKey(item: SearchItem) {
  const id = 'mid' in item ? item.mid : item.id
  return id && item.name ? `${item.source ?? 'qq'}:${id}` : ''
}

export function uniqueItems<T extends SearchItem>(pages: { items: T[] }[]) {
  const seen = new Set<string>()
  const result: T[] = []
  for (const page of pages) {
    for (const item of page.items) {
      const key = itemKey(item)
      if (!key || seen.has(key)) continue
      seen.add(key)
      result.push(item)
    }
  }
  return result
}

// Stop a repeating provider without cutting off the other platform's results.
export function nextCursor<T extends { items: SearchItem[] }>(cursor: Cursor | undefined, pages: T[]) {
  if (!cursor || pages.length < 2) return cursor
  const previous = new Set<string>()
  for (let i = 0; i < pages.length - 1; i++) {
    for (const item of pages[i].items) previous.add(itemKey(item))
  }
  const next = { ...cursor }
  for (const platform of ['qq', 'netease'] as const) {
    if (
      next[platform] !== undefined &&
      !pages[pages.length - 1].items.some((item) => (item.source ?? 'qq') === platform && !previous.has(itemKey(item)))
    )
      delete next[platform]
  }
  return next.qq !== undefined || next.netease !== undefined ? next : undefined
}

async function combine<T, U>(
  left: Promise<T> | undefined,
  right: Promise<U> | undefined,
  signal: AbortSignal,
  reportBoth = false,
) {
  const [a, b] = await Promise.allSettled([left, right])
  signal.throwIfAborted()
  if (reportBoth && a.status === 'rejected' && b.status === 'rejected') {
    throw new AggregateError([a.reason, b.reason], '兩個音樂平台都無法載入推薦。')
  }
  if (a.status === 'rejected' && (!right || b.status === 'rejected')) throw a.reason
  if (b.status === 'rejected' && !left) throw b.reason
  const failed = a.status === 'rejected' ? 'qq' : b.status === 'rejected' ? 'netease' : undefined
  const error = a.status === 'rejected' ? a.reason : b.status === 'rejected' ? b.reason : undefined
  return {
    a: a.status === 'fulfilled' ? a.value : undefined,
    b: b.status === 'fulfilled' ? b.value : undefined,
    warning: !failed ? undefined : error instanceof LoginRequired ? error : new Error(`${sources[failed]}載入失敗。`),
  }
}

function advance(current: number | undefined, next: number | undefined, items?: SearchItem[]) {
  return current !== undefined &&
    next !== undefined &&
    Number.isSafeInteger(next) &&
    next > current &&
    items?.some(itemKey)
    ? next
    : undefined
}

function qq<T extends { source?: Source }>(item: T) {
  return { ...item, source: 'qq' as const }
}
function interleave<T>(left: T[], right: T[]) {
  if (!left.length) return right
  if (!right.length) return left
  const merged: T[] = []
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    if (i < left.length) merged.push(left[i])
    if (i < right.length) merged.push(right[i])
  }
  return merged
}
const mappers: Record<Category, { qq: (raw: Raw[]) => SearchItem[]; netease: (raw: Raw[]) => SearchItem[] }> = {
  song: { qq: (raw) => songs(raw).map(qq), netease: netease.neteaseSongs },
  album: { qq: (raw) => raw.map((r) => qq(album(r))), netease: (raw) => raw.map((r) => netease.neteaseAlbum(r)) },
  singer: { qq: (raw) => raw.map((r) => qq(singer(r))), netease: (raw) => raw.map((r) => netease.neteaseArtist(r)) },
  playlist: {
    qq: (raw) => raw.map((r) => qq(playlist(r))),
    netease: (raw) => raw.map((r) => netease.neteasePlaylist(r)),
  },
}

// QQ can skip pages or switch to lite rankings. Never forward those cursors to NetEase.
export async function search(
  keyword: string,
  category: Category,
  pages: Cursor,
  limit: number,
  signal: AbortSignal,
  scope: Scope = 'all',
) {
  const qqSearch = async (page: number) => {
    const data = await api(
      '/search',
      { keyword, type: category, page, limit, ...(pages.source === 'lite' && { source: 'lite' }) },
      undefined,
      signal,
    )
    return {
      items: mappers[category].qq((data.items ?? []) as Raw[]),
      more: !!data.more,
      next: Number(data.next ?? page + 1),
      source: data.source === 'lite' || pages.source === 'lite' ? 'lite' : undefined,
    }
  }
  const neteaseSearch = async (page: number) => {
    const data = await netease.search(keyword, category, page, limit, signal)
    return { items: mappers[category].netease(data.items as Raw[]), more: data.more, next: data.next }
  }
  const { a, b, warning } = await combine(
    scope !== 'netease' && pages.qq !== undefined ? qqSearch(pages.qq) : undefined,
    scope !== 'qq' && pages.netease !== undefined ? neteaseSearch(pages.netease) : undefined,
    signal,
  )
  const qqNext = a?.more ? advance(pages.qq, a.next, a.items) : undefined
  const neteaseNext = b?.more ? advance(pages.netease, b.next, b.items) : undefined
  const more = qqNext !== undefined || neteaseNext !== undefined
  return {
    items: interleave(a?.items ?? [], b?.items ?? []),
    warning,
    more,
    cursor: more ? { qq: qqNext, netease: neteaseNext, source: a?.source } : undefined,
  }
}

export async function station(group: Group, page: number, signal: AbortSignal, scope: Scope = 'all') {
  const { a, b, warning } = await combine(
    scope !== 'netease' ? qqStation(group, page, signal) : undefined,
    scope !== 'qq' ? netease.station(group, page, signal) : undefined,
    signal,
    true,
  )
  const nextScope: Scope = a?.more && b?.more ? 'all' : a?.more ? 'qq' : b?.more ? 'netease' : scope
  return {
    tracks: interleave(a?.tracks ?? [], b?.tracks ?? []),
    more: !!(a?.more || b?.more),
    nextScope,
    warning,
    alternative: b?.alternative,
    emptyDaily: group === 'daily' && b?.tracks.length === 0,
  }
}

type StationPage = { more: boolean; nextScope: Scope; items: Song[]; warning?: Error }

export function nextStationPage(last: StationPage, pages: StationPage[]) {
  if (!last.more) return
  const page = pages.length + 1
  const cursor = nextCursor(
    { qq: last.nextScope === 'netease' ? undefined : page, netease: last.nextScope === 'qq' ? undefined : page },
    pages,
  )
  if (!cursor) return
  const scope: Scope = cursor.qq && cursor.netease ? 'all' : cursor.qq ? 'qq' : 'netease'
  return { page, scope }
}

export async function collection(kind: string, id: string, signal: AbortSignal, source: Source = 'qq') {
  if (source === 'netease') return netease.collection(kind, id, signal)
  return qqCollection(kind, id, signal)
}

export async function library({ signal }: { signal: AbortSignal }, source: Source) {
  return source === 'netease' ? netease.library(signal) : (await qqLibrary({ signal })).map(qq)
}

export async function personal(signal: AbortSignal, source: Source) {
  return source === 'netease' ? netease.likes(signal) : (await qqPersonal(signal)).map(qq)
}

// QQ recommends by offset; NetEase recommends by one-based page number.
export async function recommended({ pageParam: pages, signal }: { pageParam: Cursor; signal: AbortSignal }) {
  const { a, b, warning } = await combine(
    pages.qq !== undefined ? qqRecommended({ pageParam: pages.qq, signal }) : undefined,
    pages.netease !== undefined ? netease.recommend({ pageParam: pages.netease, signal }) : undefined,
    signal,
    true,
  )
  const qqNext = advance(pages.qq, a?.next, a?.items)
  const neteaseNext = advance(pages.netease, b?.next, b?.items)
  return {
    items: interleave((a?.items ?? []).map(qq), b?.items ?? []),
    warning,
    next: qqNext !== undefined || neteaseNext !== undefined ? { qq: qqNext, netease: neteaseNext } : undefined,
  }
}

export async function trackInfo(id: string, signal: AbortSignal, source: Source) {
  return source === 'netease' ? netease.trackInfo(id, signal) : qqTrackInfo(id, signal)
}

export async function artistDetail(id: string, signal: AbortSignal, source: Source) {
  if (source === 'netease') return netease.artistDetail(id, signal)
  const singer = (await api('/singer/detail', { mid: id }, undefined, signal)).singer
  return {
    name: text(singer?.name),
    cover: '',
    desc: text(singer?.desc || singer?.wiki),
    meta: [singer?.foreignName, singer?.birthday].map(text).filter(Boolean).join(' / '),
  }
}

export async function artistAlbums(id: string, page: number, signal: AbortSignal, source: Source) {
  if (source === 'netease') return netease.artistAlbums(id, page, signal)
  const data = await api('/catalog/artist-albums/' + id, { offset: page }, undefined, signal)
  const items = (data.items ?? []) as Raw[]
  return { items, more: !!data.more, next: Number(data.next ?? page + items.length) }
}

export async function artistSongs(id: string, page: number, signal: AbortSignal, source: Source) {
  if (source === 'netease') return netease.artistSongs(id, page, signal)
  const data = await api('/singer/songs', { mid: id, offset: page, limit: 30 }, undefined, signal)
  const tracks = (data.songs ?? []) as Raw[]
  return { songs: tracks, more: !!data.more, next: Number(data.next ?? page + tracks.length) }
}
