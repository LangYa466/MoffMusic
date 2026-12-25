import {
  album,
  api,
  collection as qqCollection,
  library as qqLibrary,
  personal as qqPersonal,
  playlist,
  recommended as qqRecommended,
  singer,
  songs,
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

function qq<T extends { source?: Source }>(item: T) {
  return { ...item, source: 'qq' as const }
}
function interleave<T>(left: T[], right: T[]) {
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

// 搜尋集合：同時查兩個平台，再把結果交錯合併成同一份清單；scope 可限定單一平台。
export async function search(
  keyword: string,
  category: Category,
  params: { page: number; source?: string },
  limit: number,
  signal: AbortSignal,
  scope: Source | 'all' = 'all',
) {
  const qqSearch = async () => {
    const data = await api('/search', { keyword, type: category, ...params, limit }, undefined, signal)
    return {
      items: mappers[category].qq((data.items ?? []) as Raw[]),
      more: !!data.more,
      next: Number(data.next ?? 0),
      source: typeof data.source === 'string' ? data.source : undefined,
    }
  }
  const neteaseSearch = async () => {
    const data = await netease.search(keyword, category, params.page, limit, signal)
    return { items: mappers[category].netease(data.items as Raw[]), more: data.more, next: data.next }
  }
  if (scope === 'qq') {
    const a = await qqSearch()
    return { items: a.items, more: a.more, next: Math.max(params.page + 1, a.next), source: a.source }
  }
  if (scope === 'netease') {
    const b = await neteaseSearch()
    return { items: b.items, more: b.more, next: b.next, source: undefined }
  }
  const [left, right] = await Promise.allSettled([qqSearch(), neteaseSearch()])
  signal.throwIfAborted()
  if (left.status === 'rejected' && right.status === 'rejected') throw left.reason
  const a = left.status === 'fulfilled' ? left.value : undefined
  const b = right.status === 'fulfilled' ? right.value : undefined
  return {
    items: interleave(a?.items ?? [], b?.items ?? []),
    more: !!(a?.more || b?.more),
    next: Math.max(params.page + 1, a?.next || 0, b?.next || 0),
    source: a?.source,
  }
}

// 每日推薦 / 猜你喜歡 / 專屬雷達：與搜尋相同的來源切換，聚合時把兩個平台交錯合併。
export async function station(group: Group, page: number, signal: AbortSignal, scope: Source | 'all' = 'all') {
  if (scope === 'qq') return qqStation(group, page, signal)
  if (scope === 'netease') return netease.station(group, page, signal)
  const [left, right] = await Promise.allSettled([qqStation(group, page, signal), netease.station(group, page, signal)])
  signal.throwIfAborted()
  if (left.status === 'rejected' && right.status === 'rejected') throw left.reason
  const a = left.status === 'fulfilled' ? left.value : undefined
  const b = right.status === 'fulfilled' ? right.value : undefined
  return { tracks: interleave(a?.tracks ?? [], b?.tracks ?? []), more: !!(a?.more || b?.more) }
}

export async function collection(kind: string, id: string, signal: AbortSignal, source: Source) {
  if (source === 'netease') {
    if (kind === 'own') return { tracks: await personal(signal, id, 'netease'), cover: '', desc: '', name: '' }
    return netease.collection(kind, id, signal)
  }
  return qqCollection(kind, id, signal)
}

export async function library({ signal }: { signal: AbortSignal }, source: Source) {
  return source === 'netease' ? netease.library(signal) : (await qqLibrary({ signal })).map(qq)
}

export async function personal(signal: AbortSignal, tid?: string, source: Source = 'qq') {
  if (source === 'netease')
    return tid ? (await netease.collection('playlist', tid, signal)).tracks : netease.likes(signal)
  return (await qqPersonal(signal, tid)).map(qq)
}

// 今日歌單同樣取兩個平台的推薦清單，單一平台失敗時仍顯示另一邊。
export async function recommended({ pageParam, signal }: { pageParam: number; signal: AbortSignal }) {
  const [left, right] = await Promise.allSettled([
    qqRecommended({ pageParam, signal }),
    netease.recommend({ pageParam, signal }),
  ])
  signal.throwIfAborted()
  if (left.status === 'rejected' && right.status === 'rejected') throw left.reason
  const a = left.status === 'fulfilled' ? left.value : undefined
  const b = right.status === 'fulfilled' ? right.value : undefined
  return {
    items: interleave((a?.items ?? []).map(qq), b?.items ?? []),
    next: a?.next ?? b?.next,
  }
}

export async function trackInfo(id: string, signal: AbortSignal, source: Source) {
  return source === 'netease' ? netease.trackInfo(id, signal) : qqTrackInfo(id)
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
  return { items: (data.items ?? []) as Raw[], more: !!data.more, next: Number(data.next ?? page + 1) }
}

export async function artistSongs(id: string, page: number, signal: AbortSignal, source: Source) {
  if (source === 'netease') return netease.artistSongs(id, page, signal)
  const data = await api('/singer/songs', { mid: id, offset: page, limit: 30 }, undefined, signal)
  return { songs: (data.songs ?? []) as Raw[], more: !!data.more, next: Number(data.next ?? page + 1) }
}
