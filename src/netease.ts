import { api, image, text, type Album, type Artist, type Group, type Playlist, type Song } from './catalog.ts'

type Raw = Record<string, any>

export function neteaseArtist(raw: Raw): Artist & { cover: string; artist: string } {
  return {
    mid: String(raw.id ?? ''),
    name: text(raw.name),
    cover: image(raw.picUrl || raw.img1v1Url),
    artist: '',
    source: 'netease',
  }
}

export function neteaseAlbum(raw: Raw, artist = ''): Album {
  return {
    mid: String(raw.id ?? ''),
    name: text(raw.name),
    cover: image(raw.picUrl || raw.blurPicUrl),
    artist: artist || text(raw.artist?.name || (raw.artists ?? []).map((a: Raw) => a.name).join('、')),
    source: 'netease',
  }
}

export function neteaseSong(raw: Raw): Song {
  const artists: (Artist & { cover: string })[] = (raw.ar ?? raw.artists ?? []).map(neteaseArtist)
  const fee = Number(raw.fee ?? raw.privilege?.fee ?? 0)
  return {
    id: Number(raw.id),
    mid: String(raw.id ?? ''),
    name: text(raw.name),
    artists,
    album: neteaseAlbum(raw.al ?? raw.album ?? {}, artists.map((a) => a.name).join('、')),
    duration: Math.round(Number(raw.dt ?? raw.duration ?? 0) / 1000),
    subtitle: text(raw.alia?.[0] ?? raw.alias?.[0] ?? ''),
    published: '',
    source: 'netease',
    ...(fee === 1 || fee === 4 ? { vip: true } : {}),
  }
}

export function neteaseSongs(data: Raw[]): Song[] {
  return data.map(neteaseSong).filter((s) => s.mid && s.name)
}

export function neteasePlaylist(raw: Raw, own = false): Playlist {
  return {
    id: String(raw.id ?? ''),
    name: text(raw.name),
    cover: image(raw.coverImgUrl || raw.picUrl),
    count: raw.trackCount ?? raw.playCount,
    owner: text(raw.creator?.nickname || raw.creator?.name),
    own,
    source: 'netease',
  }
}

export async function search(keyword: string, type: string, page: number, limit: number, signal: AbortSignal) {
  const data = await api('/netease/search', { keyword, type, page, limit }, undefined, signal)
  return { items: (data.items ?? []) as Raw[], more: !!data.more, next: Number(data.next ?? page + 1) }
}

export async function collection(kind: string, id: string, signal: AbortSignal) {
  const data = await api('/netease/collection', { kind: kind === 'own' ? 'playlist' : kind, id }, undefined, signal)
  return {
    tracks: neteaseSongs(data.tracks ?? []),
    name: text(data.name),
    cover: image(data.cover),
    desc: [data.published, data.company, data.description].map(text).filter(Boolean).join('\n'),
  }
}

export async function artistDetail(id: string, signal: AbortSignal) {
  const data = await api('/netease/collection', { kind: 'artist', id }, undefined, signal)
  return { name: text(data.name), cover: image(data.cover), desc: text(data.description), meta: text(data.meta) }
}

export async function artistAlbums(id: string, page: number, signal: AbortSignal) {
  const data = await api('/netease/artist-albums', { id, page }, undefined, signal)
  return { items: (data.items ?? []) as Raw[], more: !!data.more, next: Number(data.next ?? page + 1) }
}

export async function artistSongs(id: string, page: number, signal: AbortSignal) {
  const data = await api('/netease/artist-songs', { id, page }, undefined, signal)
  return { songs: (data.items ?? []) as Raw[], more: !!data.more, next: Number(data.next ?? page + 1) }
}

export async function library(signal: AbortSignal) {
  const data = await api('/netease/library', {}, undefined, signal)
  return ((data.playlists ?? []) as Raw[])
    .filter((p) => p.specialType !== 5)
    .map((p) => neteasePlaylist(p, p.subscribed !== true))
    .filter((p) => p.id)
}

export async function likes(signal: AbortSignal) {
  const data = await api('/netease/likes', {}, undefined, signal)
  return neteaseSongs(data.tracks ?? [])
}

export async function recommend({ pageParam, signal }: { pageParam: number; signal: AbortSignal }) {
  const data = await api('/netease/recommend', { page: pageParam }, undefined, signal)
  return {
    items: ((data.items ?? []) as Raw[]).map((p) => neteasePlaylist(p)),
    next: data.more ? Number(data.next) : undefined,
  }
}

export async function station(group: Group, page: number, signal: AbortSignal) {
  const data = await api('/netease/station', { group, page }, undefined, signal)
  return { tracks: neteaseSongs(data.tracks ?? []), more: !!data.more }
}

export async function trackInfo(id: string, signal: AbortSignal) {
  const data = await api('/netease/track', { id }, undefined, signal)
  if (!data.track) throw new Error('沒有可顯示的歌曲資料。')
  const fields: Record<string, string> = {}
  const alias = (data.track.alia ?? data.track.alias ?? []).map(text).filter(Boolean).join('、')
  if (alias) fields['別名'] = alias
  const published = data.track.al?.publishTime ? new Date(data.track.al.publishTime).toISOString().slice(0, 10) : ''
  if (published) fields['發行日期'] = published
  return { track: neteaseSong(data.track), fields }
}

export async function lyric(id: string, signal: AbortSignal) {
  const data = await api('/netease/lyric', { id }, undefined, signal)
  return {
    lrc: String(data.lrc || ''),
    yrc: String(data.yrc || ''),
    tlyric: String(data.tlyric || ''),
    romalrc: String(data.romalrc || ''),
  }
}

export async function account(signal: AbortSignal) {
  const data = await api('/netease/status', {}, undefined, signal)
  return data.profile ?? null
}
