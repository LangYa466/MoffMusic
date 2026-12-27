export type Source = 'qq' | 'netease'
export const sources: Record<Source, string> = { qq: 'QQ 音樂', netease: '網易雲音樂' }
export function parseSource(raw: string | null): Source | undefined {
  return raw === 'qq' || raw === 'netease' ? raw : undefined
}
export type Artist = { mid: string; name: string; source?: Source }
export type Album = Artist & { cover: string; artist: string }
export type Song = {
  id: number
  mid: string
  mediaMid?: string
  isrc?: string
  name: string
  album: Album
  artists: Artist[]
  duration: number
  subtitle: string
  published: string
  source?: Source
  vip?: boolean
  local?: { src: string; lyric: string; sidecars?: File[] }
}
export function songKey(track: Song) {
  return !track.local && track.source === 'netease' ? `netease:${track.mid}` : track.mid
}
export type Playlist = {
  id: string
  name: string
  cover: string
  count?: number
  owner: string
  own: boolean
  writable?: boolean
  source?: Source
}
export type Group = 'daily' | 'guess' | 'radar'
export const stations = { daily: '每日推薦', guess: '猜你喜歡', radar: '專屬雷達' }
export const categories = { song: '歌曲', album: '專輯', singer: '歌手', playlist: '歌單' }
export type Category = keyof typeof categories

// QQ's legacy CGI and MusicU use different names for the same fields.
type Raw = Record<string, any>
export function text(input: unknown): string {
  if (typeof input !== 'string') return ''
  return input
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim()
}
export function image(url: unknown) {
  return typeof url === 'string' ? url.replace(/^http:/, 'https:').replace(/^\/\//, 'https://') : ''
}
export function art(mid: string, artist = false) {
  return mid ? `https://y.gtimg.cn/music/photo_new/T00${artist ? 1 : 2}R500x500M000${mid}.jpg` : ''
}
function artistCredit(raw: Raw, flat: boolean): Artist {
  // On a flattened credit, mid and name belong to the song or album.
  const mid = raw.singerMID || raw.singerMid || raw.singer_mid || raw.singermid
  const name = raw.singer_name || raw.singername
  return {
    mid: mid || (!flat && raw.mid) || '',
    name: text(name || (!flat && raw.name) || raw.singerName || (!flat && raw.title)),
  }
}
export function singer(raw: Raw): Artist {
  return artistCredit(raw, false)
}
function artists(item: Raw) {
  const list = item.singer ?? item.singers ?? item.singer_list
  if (Array.isArray(list)) {
    const credits: Artist[] = []
    for (const entry of list) {
      if (!entry) continue
      const artist = singer(entry)
      if (artist.name) credits.push(artist)
    }
    if (credits.length) return credits
  }
  if (!item.singer_name && !item.singername && !item.singerName) return []
  const credit = artistCredit(item, true)
  return credit.name ? [credit] : []
}
export function album(raw: Raw): Album {
  const a = raw.albumInfo || raw
  const mid = a.album_mid || a.albummid || a.albumMID || a.albumMid || a.mid || a.pmid || ''
  return {
    mid,
    name: text(a.album_name || a.albumname || a.name || a.title || a.albumName),
    cover: image(a.coverUrl || a.picUrl || a.picurl || a.albumPic || a.pic) || art(mid),
    artist:
      artists(a)
        .map((s) => s.name)
        .join('、') || text(a.singerName || a.artistName || a.artist || a.singer),
  }
}
export function song(raw: Raw): Song {
  const t = raw.songInfo || raw.track || raw.Track || raw.track_info || raw
  const record = album(t.album ?? {})
  if (!record.mid) {
    record.mid = t.albumMid || t.albummid || t.albumMID || ''
    record.cover ||= art(record.mid)
  }
  record.name ||= text(t.albumName || t.albumname)
  const pay = t.pay ?? raw.pay ?? {}
  // QQ also lists prices for free tracks. Legacy album results omit the underscores.
  const gated = Number(pay.pay_play ?? pay.payplay) === 1 && Number(pay.time_free ?? pay.timefree) !== 1
  return {
    mid: t.mid || t.songmid || t.songMid,
    id: Number(t.id || t.songid || t.songId),
    mediaMid: t.file?.media_mid || t.file?.mediaMid || t.media_mid || t.mediaMid || t.strMediaMid,
    isrc: typeof t.isrc === 'string' ? t.isrc.replaceAll('-', '').toUpperCase() : undefined,
    name: text(t.songname || t.title || t.name),
    artists: artists(t),
    album: record,
    duration: Number(t.interval || t.duration || 0),
    subtitle: text(t.subtitle || t.subTitle),
    published: text(t.time_public || t.pubtime),
    ...(gated ? { vip: true } : {}),
  }
}
export function songs(data: Raw[]): Song[] {
  const tracks: Song[] = []
  for (const raw of data) {
    if (!raw) continue
    const track = song(raw)
    if (track.mid && track.name) tracks.push(track)
  }
  return tracks
}
function directoryId(raw: Raw) {
  return Number(raw.dirId ?? raw.dirid ?? raw.basic?.dirId ?? raw.basic?.dirid)
}
export function playlist(raw: Raw, library = false): Playlist {
  const p = raw.basic || raw
  const dirId = directoryId(raw)
  const dirType = raw.dirType ?? raw.dirtype ?? p.dirType ?? p.dirtype
  const tid = raw.tid || p.tid
  const dirName = raw.dirName || raw.dirname || p.dirName || p.dirname
  const own = library && dirId > 0 && !!(dirName || (tid && dirId < 200))
  const creator = p.creator || p.creatorInfo || p.creator_info
  const count = Number(p.songNum ?? p.songnum ?? p.song_cnt ?? p.total_song_num ?? p.song_count)
  return {
    id: String(tid || p.dissid || p.dissId || p.disstid || p.dissid_str || p.id || ''),
    name: text(dirName || p.dissname || p.dissName || p.title || p.name || p.diss_name),
    count: Number.isSafeInteger(count) && count >= 0 ? count : undefined,
    cover: image(
      p.bigpicUrl ||
        p.picUrl ||
        p.picurl ||
        p.coverUrl ||
        p.logo ||
        p.imgurl ||
        p.imgUrl ||
        p.diss_cover ||
        p.cover?.default_url ||
        p.cover?.defaultUrl ||
        p.cover?.url ||
        p.cover,
    ),
    owner:
      text(p.creatorName || p.creator_name || p.host_nick || p.hostname || p.nick || p.nickname) ||
      text(creator?.name || creator?.nick || creator?.nickname || creator?.host_nick || creator?.hostname) ||
      text(creator) ||
      text(p.author),
    own,
    writable:
      own &&
      Number.isInteger(dirId) &&
      dirId < 200 &&
      Number.isSafeInteger(Number(tid)) &&
      Number(tid) > 0 &&
      (dirType === undefined || dirType === 0 || dirType === '0'),
  }
}
export function time(seconds: number) {
  const n = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0
  return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`
}

export class LoginRequired extends Error {
  readonly source: Source
  constructor(source: Source = 'qq') {
    super(`請登入 ${sources[source]}，或重新掃碼更新登入狀態。`)
    this.source = source
  }
}
export class RoomRequestError extends Error {
  readonly code: number
  constructor(code: number, message: string) {
    super(message)
    this.code = code
  }
}
export class NoContent extends Error {}
export function favoriteRequest({ id, mid, local, source }: Song, liked: boolean) {
  const platform = source ?? 'qq'
  if (
    local ||
    !Number.isSafeInteger(id) ||
    id <= 0 ||
    typeof mid !== 'string' ||
    (platform === 'netease' ? mid !== String(id) : !/^[A-Za-z0-9]{1,64}$/.test(mid))
  ) {
    throw new Error(`缺少有效的 ${sources[platform]}歌曲識別碼，無法變更喜歡狀態。`)
  }
  // QQ uses a fixed catalog write code, not the search or playlist result type.
  return { song: { id, mid, type: 0 }, liked }
}
export async function api(
  path: string,
  params: Record<string, string | number> = {},
  body?: object,
  signal?: AbortSignal,
): Promise<Raw> {
  const url = new URL('/api' + path, location.origin)
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value))
  const timeout = AbortSignal.timeout(25000)
  const response = await fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: { 'X-Moff': '1', ...(body && { 'Content-Type': 'application/json' }) },
    body: body ? JSON.stringify(body) : undefined,
    signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
  })
  const platform: Source = path.startsWith('/netease/') ? 'netease' : 'qq'
  const label = sources[platform]
  if (response.status === 401) throw new LoginRequired(platform)
  if (path.startsWith('/lyrics/') && !response.ok)
    throw new Error(response.status === 404 ? '這份歌詞已下架，請重新搜尋。' : '無法連線至 AMLL 歌詞庫，請稍後再試。')
  if (path === '/user/playlist/create' && !response.ok) {
    const failure = await response.json().catch(() => null)
    if (failure?.writeAttempted) throw new Error('無法確認歌單是否已建立，請先重新整理歌單，避免重複建立。')
    if (response.status === 400) throw new Error('歌單名稱須為 1 至 20 字，不能含控制字元。')
  }
  if (path === '/user/song/like' && response.status === 400) {
    throw new Error('QQ 音樂無法核對歌曲資料，請重新搜尋這首歌再試。')
  }
  if (response.status === 422) throw new NoContent(`${label}目前沒有提供這項內容。`)
  if (path === '/search' && response.status === 502) {
    const failure = await response.json().catch(() => null)
    if (failure?.upstreamCode === 2001) throw new Error('QQ 音樂暫時拒絕這次搜尋，請稍後再試。')
  }
  if (path.startsWith('/listen/') && !response.ok) {
    const failure = await response.json().catch(() => null)
    throw new RoomRequestError(failure?.code ?? response.status, failure?.message || '一起聽要求失敗，請稍後重試。')
  }
  if (!response.ok) {
    const failure = platform === 'netease' ? await response.json().catch(() => null) : null
    throw new Error(failure?.error || `${label}無法完成要求（${response.status}），請稍後重試。`)
  }
  return response.json()
}
export async function library({ signal }: { signal: AbortSignal }) {
  const items = new Map<string, Playlist>()
  let offset = 0
  while (true) {
    const data = await api('/user/playlist', { favoriteOffset: offset }, undefined, signal)
    for (const raw of data.playlist) {
      if (!raw || directoryId(raw) === 201) continue
      // QQ merges created and followed playlists on the first page. Both may have a dirId.
      const item = playlist(raw, raw.moffOwned === true)
      if (!item.id || !item.name) continue
      const previous = items.get(item.id)
      if (!previous || (!previous.writable && item.writable)) items.set(item.id, item)
    }
    if (!(data.nextFavoriteOffset > offset)) return [...items.values()]
    offset = data.nextFavoriteOffset
  }
}
function appendTracks(tracks: Song[], batch: Song[], offset: number) {
  if (batch.length && offset && batch.every((t, i) => t.mid === tracks[tracks.length - batch.length + i]?.mid)) {
    throw new Error('QQ 音樂重複傳回同一頁歌曲，請重新載入。')
  }
  // QQ can repeat the boundary track when the list changes between requests.
  const start = tracks.length && tracks.at(-1)?.mid === batch[0]?.mid ? 1 : 0
  for (let i = start; i < batch.length; i++) tracks.push(batch[i])
}
export async function personal(signal: AbortSignal, tid?: string) {
  const tracks: Song[] = []
  let offset = 0
  while (true) {
    const data = await api(
      tid ? '/user/playlist-detail' : '/user/liked-songs',
      {
        ...(tid && { tid }),
        offset,
        limit: 100,
      },
      undefined,
      signal,
    )
    appendTracks(tracks, songs(data.songs), offset)
    if (!data.more || !data.songs.length) return tracks
    offset += data.songs.length
  }
}
export async function recommended({ pageParam, signal }: { pageParam: number; signal: AbortSignal }) {
  const data = await api('/recommend/playlists', { limit: 30, offset: pageParam }, undefined, signal).catch((error) => {
    if (pageParam > 0 && error instanceof NoContent) return { playlists: [], more: false, next: undefined }
    throw error
  })
  const items = (data.playlists as Raw[]).map((p) => playlist(p))
  return { items, next: data.more ? (data.next as number) : undefined }
}
export async function station(group: Group, page: number, signal: AbortSignal) {
  const path = { daily: '/user/daily-songs', guess: '/user/guess-you-like', radar: '/recommend/radar' }[group]
  const data = await api(path, group === 'radar' ? { page } : {}, undefined, signal).catch((error) => {
    if (page > 1 && error instanceof NoContent) return { songs: [], more: false }
    throw error
  })
  const tracks = songs(data.songs)
  return { tracks, more: tracks.length > 0 && (group === 'guess' || (group === 'radar' && data.more === true)) }
}
async function catalogTracks(kind: 'album' | 'playlist', id: string, signal: AbortSignal) {
  const tracks: Song[] = []
  let offset = 0
  let first: Raw | undefined
  while (true) {
    const page = await api(`/catalog/${kind}/${id}`, { offset }, undefined, signal).catch((error) => {
      if (offset || kind !== 'playlist' || signal.aborted) throw error
      return undefined
    })
    if (!page) return undefined
    first ??= page
    appendTracks(tracks, songs(page.items), offset)
    if (!page.more || page.next <= offset)
      return { tracks, name: text(first.title), desc: text(first.desc), cover: image(first.cover) }
    offset = page.next
  }
}
export async function collection(kind: string, id: string, signal: AbortSignal) {
  if (kind === 'own') return { tracks: await personal(signal, id), cover: '', desc: '', name: '' }
  if (kind === 'playlist') {
    const list = await catalogTracks('playlist', id, signal)
    if (list?.tracks.length) return list
    // Some curated lists require the SDK's authenticated AI playlist reader.
    const { response } = await api('/getSongListDetail/' + id, {}, undefined, signal)
    const info = response?.cdlist?.[0]
    if (!info) throw new Error('無法取得曲目。請確認內容是否仍公開。')
    return {
      tracks: songs(info.songlist || []),
      name: text(info.dissname),
      cover: image(info.logo),
      desc: text(info.desc),
    }
  }
  const [list, details] = await Promise.allSettled([
    catalogTracks('album', id, signal),
    api('/getAlbumInfo', { albummid: id }, undefined, signal),
  ])
  signal.throwIfAborted()
  const info = details.status === 'fulfilled' ? details.value.response?.data : undefined
  if (list.status === 'rejected' && !info?.list?.length) throw list.reason
  const tracks = list.status === 'fulfilled' && list.value?.tracks.length ? list.value.tracks : songs(info?.list || [])
  return {
    tracks,
    name: text(info?.name) || tracks[0]?.album.name || '',
    cover: art(id),
    desc: [info?.aDate, info?.genre, info?.desc].map(text).filter(Boolean).join('\n'),
  }
}
export async function trackInfo(mid: string, signal?: AbortSignal) {
  const data = (await api('/getSongInfo/' + mid, {}, undefined, signal)).response?.songinfo?.data
  if (!data?.track_info) throw new Error('沒有可顯示的歌曲資料。')
  const fields: Record<string, string> = {}
  for (const item of Object.values(data.info || {}) as Raw[]) {
    const value = item.content
      ?.map((c: Raw) => text(c.value))
      .filter(Boolean)
      .join('、')
    if (item.title && value) fields[text(item.title)] = value
  }
  return { track: { ...song(data.track_info), source: 'qq' as const }, fields }
}
export class PlaybackUnavailable extends Error {}
export type Playback = { url: string; preview?: boolean; durationMs?: number }
export async function stream(track: Song, signal: AbortSignal, quality: string, preview = false): Promise<Playback> {
  signal.throwIfAborted()
  if (track.local) return { url: track.local.src }
  if (track.source === 'netease') {
    if (!Number.isSafeInteger(track.id) || track.id <= 0 || track.mid !== String(track.id))
      throw new Error('缺少有效的網易雲音樂歌曲識別碼。')
    const result = await api('/netease/url', { id: track.id, quality }, undefined, signal)
    if (!result.url) throw new PlaybackUnavailable('網易雲音樂未提供播放連結。請確認會員權限與地區限制。')
    return {
      url: result.url,
      ...(result.preview && { preview: true }),
      ...(result.durationMs && { durationMs: result.durationMs }),
    }
  }
  const result = await api(
    '/getMusicPlay/' + track.mid,
    {
      quality,
      ...(preview && { preview: 1 }),
      ...(track.mediaMid && { mediaId: track.mediaMid }),
    },
    undefined,
    signal,
  )
  const entry = result.data?.playUrl?.[track.mid]
  const trial = !!entry?.preview || entry?.source?.quality === 'preview'
  if (!entry?.url || trial !== preview)
    throw new PlaybackUnavailable('QQ 音樂未提供播放連結。請確認會員權限與地區限制。')
  return {
    url: image(entry.url),
    ...(trial && { preview: true }),
    ...(trial && entry.source?.trial?.durationMs && { durationMs: entry.source.trial.durationMs }),
  }
}
