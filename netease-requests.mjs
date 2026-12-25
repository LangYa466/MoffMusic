import { setTimeout as wait } from 'node:timers/promises'
import { randomBytes, randomInt } from 'node:crypto'
import { createNeteaseAccount } from './netease-account.mjs'
import { eapiParams, weapiParams } from './netease-crypto.mjs'

const HOST = 'https://interface.music.163.com'
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Safari/537.36 Chrome/91.0.4472.164 NeteaseMusicDesktop/3.0.18.203152'
const REFERER = 'https://music.163.com/'
const WEB_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
const DAILY = 'v3/discovery/recommend/songs'
const PRIVATE_RADAR = 3136952023
const PACE = 320
const device = {
  os: 'pc',
  osver: 'Microsoft-Windows-10-Professional-build-19045-64bit',
  appver: '3.1.17.204416',
  channel: 'netease',
  deviceId: randomBytes(8).toString('hex'),
}
const searchTypes = { song: 1, album: 10, singer: 100, playlist: 1000 }
const searchFields = { song: 'songs', album: 'albums', singer: 'artists', playlist: 'playlists' }
const searchCounts = { song: 'songCount', album: 'albumCount', singer: 'artistCount', playlist: 'playlistCount' }
const levels = { best: 'lossless', 128: 'standard', 320: 'exhigh', flac: 'lossless' }

export class NeteaseError extends Error {
  constructor(code, message) {
    super(message || `網易雲音樂無法完成要求（${code}）。`)
    this.code = code
  }
}

function anonymousCookie() {
  const now = Date.now()
  return {
    os: device.os,
    appver: device.appver,
    osver: device.osver,
    deviceId: device.deviceId,
    channel: device.channel,
    __remember_me: 'true',
    ntes_kaola_ad: '1',
    _ntes_nuid: randomBytes(8).toString('hex'),
    _ntes_nnid: `${randomBytes(8).toString('hex')},${now}`,
    WNMCID: `${randomBytes(2).toString('hex').slice(0, 3)}.${now}.01.0`,
    WEVNSM: '1.0.0',
    NMTID: randomBytes(8).toString('hex'),
  }
}

function header(musicU) {
  const now = Date.now()
  return {
    osver: device.osver,
    deviceId: device.deviceId,
    os: device.os,
    appver: device.appver,
    versioncode: '140',
    mobilename: '',
    buildver: String(now).slice(0, 10),
    resolution: '1920x1080',
    __csrf: '',
    channel: device.channel,
    requestId: `${now}_${String(randomInt(0, 1000)).padStart(4, '0')}`,
    ...(musicU && { MUSIC_U: musicU }),
  }
}

function positive(value) {
  if (typeof value === 'string' && /^[1-9]\d*$/.test(value)) value = Number(value)
  return Number.isSafeInteger(value) && value > 0 ? value : undefined
}

function requiredId(value) {
  const id = positive(value)
  if (!id) throw new NeteaseError(400, '缺少有效的網易雲音樂識別碼。')
  return id
}

function pagination(query, limit) {
  const page = positive(query.page ?? 1)
  if (!page || !limit || page * limit > 2147483647) throw new NeteaseError(400, '網易雲音樂分頁參數無效。')
  return { limit, offset: (page - 1) * limit, next: page + 1 }
}

function invalidResponse() {
  throw new NeteaseError(502, '網易雲音樂回傳的資料格式不正確。')
}

function list(value) {
  return Array.isArray(value) ? value : invalidResponse()
}

function text(value) {
  return typeof value === 'string' ? value : ''
}

function date(value) {
  if (!Number.isFinite(value) || !value) return ''
  // NetEase release dates are calendar days in UTC+8, regardless of the server's time zone.
  const local = new Date(value + 8 * 3600000)
  const year = local.getUTCFullYear()
  return year >= 1800 && year <= 9999 ? local.toISOString().slice(0, 10) : ''
}

function artist(item) {
  const picUrl = text(item.img1v1Url) || text(item.picUrl)
  return { id: positive(item.id), name: text(item.name), ...(picUrl && { picUrl }) }
}

function album(item) {
  const name =
    (Array.isArray(item.artists)
      ? item.artists
          .map((a) => text(a?.name).trim())
          .filter(Boolean)
          .join('、')
      : '') || text(item.artist?.name)
  return {
    id: positive(item.id),
    name: text(item.name),
    picUrl: text(item.picUrl || item.blurPicUrl),
    ...(name && { artist: { name } }),
    ...(Number.isFinite(item.publishTime) && item.publishTime !== 0 && { publishTime: item.publishTime }),
  }
}

function song(item, parentAlbum) {
  const artists = item.ar ?? item.artists
  const aliases = item.alia ?? item.alias
  const rawAlbum = item.al ?? item.album
  const record = rawAlbum ? album(rawAlbum) : parentAlbum
  if (parentAlbum && rawAlbum && (!record.id || record.id === parentAlbum.id)) {
    record.id ??= parentAlbum.id
    record.name ||= parentAlbum.name
    record.picUrl ||= parentAlbum.picUrl
    record.artist ??= parentAlbum.artist
    record.publishTime ??= parentAlbum.publishTime
  }
  const duration = item.dt ?? item.duration
  const published = date(item.publishTime) || date(record?.publishTime)
  return {
    id: positive(item.id),
    name: text(item.name),
    ar: Array.isArray(artists) ? artists.filter((a) => text(a?.name).trim()).map(artist) : [],
    ...(text(item.isrc) && { isrc: item.isrc }),
    ...(record && { al: record }),
    ...(published && { published }),
    ...(Array.isArray(aliases) && { alia: aliases.filter((a) => text(a).trim()) }),
    dt: Number.isFinite(duration) && duration > 0 ? duration : 0,
    fee: Number(item.fee ?? item.privilege?.fee) || 0,
  }
}

function playlist(item) {
  const count = item.trackCount
  return {
    id: positive(item.id),
    name: text(item.name),
    coverImgUrl: text(item.coverImgUrl || item.picUrl),
    ...(Number.isFinite(count) && { trackCount: count }),
    creator: { nickname: text(item.creator?.nickname || item.creator?.name) },
    specialType: Number(item.specialType) || 0,
  }
}

const formats = { song, album, singer: artist, playlist }
function items(raw, format) {
  return list(raw)
    .filter((item) => positive(item?.id) && text(item.name).trim())
    .map((item) => format(item))
}

function catalogPage(raw, format, { offset, limit, next }, more, total) {
  const rows = raw ?? (total === 0 || more === false ? [] : undefined)
  const found = items(rows, format)
  if (typeof more !== 'boolean') more = Number.isFinite(total) ? offset + rows.length < total : rows.length === limit
  return { items: found, more: found.length > 0 && more, next }
}

function publicProfile(info) {
  const userId = positive(info?.userId)
  if (!userId) return null
  const profile = { userId, nickname: text(info.nickname), avatarUrl: text(info.avatarUrl) }
  for (const key of ['level', 'listenSongs', 'playlistCount', 'followeds', 'follows']) {
    if (Number.isFinite(info[key])) profile[key] = info[key]
  }
  return profile
}

function loginRecord(lines) {
  const line = lines.find((value) => value.startsWith('MUSIC_U='))
  if (!line) return null
  const [cookie] = line.split(';', 1)
  if (!/^MUSIC_U=[^;\s]+$/.test(cookie)) return null
  const seconds = line.match(/;\s*max-age=(-?\d+)/i)?.[1]
  const expiresAt = seconds ? Date.now() + Number(seconds) * 1000 : Date.parse(line.match(/;\s*expires=([^;]+)/i)?.[1])
  if (expiresAt <= Date.now()) return null
  const csrf = lines.find((value) => value.startsWith('__csrf='))?.match(/^__csrf=([\w-]+)(?:;|$)/)?.[1]
  return { cookie, ...(csrf && { csrf }), ...(Number.isFinite(expiresAt) && { expiresAt }) }
}

async function send(path, payload, method, session, signal) {
  const web = method === 'weapi'
  const deviceCookie = anonymousCookie()
  if (path === DAILY) deviceCookie.os = 'ios'
  const pairs = Object.entries(deviceCookie).map(([key, value]) => key + '=' + value)
  if (session) pairs.push(session.cookie)
  const musicU = session?.cookie.slice('MUSIC_U='.length) ?? ''
  const body =
    method === 'eapi'
      ? new URLSearchParams({ params: eapiParams(`/api/${path}`, { ...payload, header: header(musicU) }) })
      : new URLSearchParams(weapiParams({ ...payload, csrf_token: session?.csrf ?? '', e_r: false }))
  if (web && session?.csrf) pairs.push(`__csrf=${session.csrf}`)
  const response = await fetch(new URL(`/${method}/${path}`, web ? REFERER : HOST).href, {
    method: 'POST',
    headers: {
      'User-Agent': web ? WEB_AGENT : USER_AGENT,
      Referer: REFERER,
      Cookie: pairs.join('; '),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body,
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
  })
  if (response.status === 401) throw new NeteaseError(301)
  const data = await response.json().catch((error) => {
    if (error.name === 'SyntaxError') invalidResponse()
    throw error
  })
  if (typeof data?.code === 'string' && /^-?\d+$/.test(data.code)) data.code = Number(data.code)
  if (!Number.isSafeInteger(data?.code)) invalidResponse()
  if (data.code === 301 || data.code === 401) throw new NeteaseError(301)
  const qr = path === 'login/qrcode/client/login'
  if (!response.ok || (qr ? ![800, 801, 802, 803].includes(data.code) : data.code !== 200)) {
    throw new NeteaseError(response.ok ? data.code : response.status, text(data.message) || text(data.msg))
  }
  if (qr && data.code === 803) return { code: 803, record: loginRecord(response.headers.getSetCookie()) }
  return data
}

// Pace request starts, not completions: slow catalog calls must not block playback or QR polling.
function scheduler() {
  let queue = Promise.resolve()
  let next = 0
  return (signal) => {
    const slot = queue.then(async () => {
      signal.throwIfAborted()
      const delay = next - performance.now()
      if (delay > 0) await wait(delay, undefined, { signal })
      next = performance.now() + PACE
    })
    queue = slot.catch(() => {})
    return slot
  }
}

function route(handler) {
  return async (req, res) => {
    const closed = new AbortController()
    const cancel = () => closed.abort()
    res.once?.('close', cancel)
    const signal = AbortSignal.any([closed.signal, AbortSignal.timeout(23000)])
    try {
      const result = await handler(req, signal)
      if (!res.destroyed) res.json(result)
    } catch (error) {
      if (res.destroyed) return
      if (signal.aborted || error.name === 'TimeoutError')
        return res.status(504).json({ error: '網易雲音樂連線逾時，請稍後再試。' })
      if (!(error instanceof NeteaseError))
        return res.status(502).json({ error: '網易雲音樂暫時無法使用，請稍後再試。' })
      const { code } = error
      if (code === 301) return res.status(401).json({ error: '請登入網易雲音樂，或重新掃碼更新登入狀態。', code })
      res.status([400, 404, 409, 429].includes(code) ? code : 502).json({ error: error.message, code })
    } finally {
      res.off?.('close', cancel)
    }
  }
}

async function songs(call, ids, known = []) {
  const byId = new Map(known.map((track) => [track.id, track]))
  const missing = [...new Set(ids.filter((id) => !byId.has(id)))]
  for (let index = 0; index < missing.length; index += 500) {
    const chunk = missing.slice(index, index + 500)
    const data = await call('v3/song/detail', { c: JSON.stringify(chunk.map((id) => ({ id }))) })
    for (const track of items(data.songs, song)) byId.set(track.id, track)
  }
  return ids.map((id) => byId.get(id)).filter(Boolean)
}

async function dailyPlaylists(call) {
  const data = await call('v1/discovery/recommend/resource', {}, 'weapi')
  const lists = data.recommend === null ? [] : items(data.recommend, playlist)
  return lists.filter((p) => p.id !== PRIVATE_RADAR && !/雷[达達]/.test(p.name))
}

async function playlistTracks(call, id, limit) {
  const { playlist: info } = await call('v6/playlist/detail', { id, n: limit ?? 100000, s: 0 })
  if (!info || (!Array.isArray(info.tracks) && !Array.isArray(info.trackIds))) invalidResponse()
  const known = items(info.tracks ?? [], song)
  const ids = list(info.trackIds ?? [])
    .map((t) => positive(t?.id ?? t))
    .filter(Boolean)
  if (!limit && info.trackCount > Math.max(ids.length, known.length))
    throw new NeteaseError(502, '網易雲音樂未提供完整歌單，請稍後再試。')
  let ordered = known
  if (ids.length && ids.length >= known.length) ordered = await songs(call, limit ? ids.slice(0, limit) : ids, known)
  return {
    name: text(info.name),
    cover: text(info.coverImgUrl),
    description: text(info.description),
    tracks: limit && ordered.length > limit ? ordered.slice(0, limit) : ordered,
  }
}

export function createNetease({ store, relay, onAccountChange }) {
  const account = createNeteaseAccount(store, onAccountChange)
  const schedule = scheduler()
  let attempt

  function endpoint(handler) {
    return route(async (req, signal) => {
      const session = await account.load()
      async function ensureCurrent() {
        if (session !== (await account.load())) throw new NeteaseError(409, '網易雲音樂帳號已變更，請重新整理。')
      }
      async function call(path, payload, method = 'eapi') {
        await schedule(signal)
        await ensureCurrent()
        try {
          const data = await send(path, payload, method, session, signal)
          await ensureCurrent()
          return data
        } catch (error) {
          if (session && error instanceof NeteaseError && error.code === 301) await account.clear(session)
          throw error
        }
      }
      return handler(req, call, positive(session?.profile?.userId), session)
    })
  }

  const status = endpoint(async (_, call, uid, session) => {
    let profile = null
    if (session) {
      try {
        const data = await call('w/nuser/account/get', {})
        if (!Object.hasOwn(data, 'profile') && data.account !== null) invalidResponse()
        profile = publicProfile(data.profile)
        if (!profile || (uid && profile.userId !== uid)) {
          profile = null
          await account.clear(session)
        } else session.profile = profile
      } catch (error) {
        if (!(error instanceof NeteaseError && error.code === 301)) throw error
      }
    }
    return { profile, ...(account.warning && { warning: account.warning }) }
  })

  return {
    search: endpoint(async ({ query }, call) => {
      const kind = query.type ?? 'song'
      const keyword = text(query.keyword).trim()
      if (typeof kind !== 'string' || !Object.hasOwn(searchTypes, kind) || !keyword)
        throw new NeteaseError(400, '請提供有效的搜尋類型和關鍵字。')
      const page = pagination(query, Math.min(50, positive(query.limit ?? 30)))
      const { limit, offset } = page
      const data = await call('cloudsearch/pc', { s: keyword, type: searchTypes[kind], limit, offset, total: true })
      const result = data.result
      if (!result || typeof result !== 'object') invalidResponse()
      return catalogPage(result[searchFields[kind]], formats[kind], page, result.hasMore, result[searchCounts[kind]])
    }),

    collection: endpoint(async ({ query }, call) => {
      const kind = query.kind ?? 'playlist'
      const id = requiredId(query.id)
      if (kind === 'album') {
        const data = await call(`v1/album/${id}`, {})
        const info = data.album
        if (!text(info?.name).trim()) invalidResponse()
        const parent = album(info)
        parent.id ??= id
        return {
          name: parent.name,
          cover: parent.picUrl,
          description: text(info.description),
          published: date(info.publishTime),
          company: text(info.company),
          tracks: items(data.songs, (item) => song(item, parent)),
        }
      }
      if (kind === 'artist') {
        const data = await call(`v1/artist/${id}`, {})
        const info = data.artist
        if (!text(info?.name).trim()) invalidResponse()
        const aliases = Array.isArray(info.alias) ? info.alias : []
        return {
          name: text(info.name),
          cover: artist(info).picUrl || '',
          description: text(info.briefDesc || info.description),
          meta: [info.trans, ...aliases].map(text).filter(Boolean).join(' / '),
        }
      }
      if (kind !== 'playlist') throw new NeteaseError(400, '未知的網易雲音樂收藏類型。')
      return playlistTracks(call, id)
    }),

    artistAlbums: endpoint(async ({ query }, call) => {
      const id = requiredId(query.id)
      const page = pagination(query, 24)
      const { limit, offset } = page
      const data = await call(`artist/albums/${id}`, { limit, offset, total: true })
      return catalogPage(data.hotAlbums, album, page, data.more, data.artist?.albumSize)
    }),

    artistSongs: endpoint(async ({ query }, call) => {
      const id = requiredId(query.id)
      const page = pagination(query, 50)
      const data = await call('v1/artist/songs', {
        id,
        private_cloud: 'true',
        work_type: 1,
        order: 'hot',
        offset: page.offset,
        limit: page.limit,
      })
      return catalogPage(data.songs, song, page, data.more, data.total)
    }),

    track: endpoint(async ({ query }, call) => {
      const [track] = await songs(call, [requiredId(query.id)])
      if (!track) throw new NeteaseError(404, '找不到這首網易雲音樂歌曲。')
      return { track }
    }),

    url: endpoint(async ({ query }, call) => {
      const id = requiredId(query.id)
      const quality = query.quality ?? 'best'
      const level = Object.hasOwn(levels, quality) ? levels[quality] : levels.best
      const data = await call('song/enhance/player/url/v1', { ids: JSON.stringify([id]), level, encodeType: 'flac' })
      const entry = list(data.data).find((item) => positive(item?.id) === id)
      if (!text(entry?.url)) throw new NeteaseError(404, '網易雲音樂未提供這首歌的播放連結。')
      const trial = entry.freeTrialInfo
      const duration = trial?.end - (trial?.start ?? 0)
      return {
        url: relay(entry.url),
        ...(trial && { preview: true }),
        ...(Number.isFinite(duration) && duration > 0 && { durationMs: duration * 1000 }),
      }
    }),

    lyric: endpoint(async ({ query }, call) => {
      const id = requiredId(query.id)
      const data = await call('song/lyric/v1', { id, cp: false, tv: 0, lv: 0, rv: 0, kv: 0, yv: 0, ytv: 0, yrv: 0 })
      const yrc = text(data.yrc?.lyric)
      return {
        lrc: text(data.lrc?.lyric),
        yrc,
        tlyric: (yrc && text(data.ytlrc?.lyric)) || text(data.tlyric?.lyric),
        romalrc: (yrc && text(data.yromalrc?.lyric)) || text(data.romalrc?.lyric),
      }
    }),

    status,

    profile: endpoint(async (_, call, uid) => {
      if (!uid) throw new NeteaseError(301)
      const data = await call(`v1/user/detail/${uid}`, {}, 'weapi')
      const profile = publicProfile({ ...data.profile, level: data.level, listenSongs: data.listenSongs })
      if (profile?.userId !== uid) invalidResponse()
      return { profile }
    }),

    qrCreate: route(async (_, signal) => {
      const current = {}
      attempt = current
      await schedule(signal)
      const data = await send('login/qrcode/unikey', { type: 3 }, 'eapi', null, signal)
      if (attempt !== current) throw new NeteaseError(409, '登入要求已失效，請更新 QR Code。')
      if (!text(data.unikey)) throw new NeteaseError(502, '無法取得網易雲音樂登入 QR Code。')
      current.key = data.unikey
      current.expiresAt = Date.now() + 5 * 60000
      return { key: current.key, url: 'https://music.163.com/login?codekey=' + encodeURIComponent(current.key) }
    }),

    qrCheck: route(async ({ query }, signal) => {
      const key = text(query.key)
      if (!key) throw new NeteaseError(400, '缺少登入 QR Code 識別碼。')
      const current = attempt
      const active = () =>
        current === attempt && current?.key === key && current.expiresAt > Date.now() && !signal.aborted
      if (!active()) return { code: 800 }
      if (current.checking) throw new NeteaseError(409, '正在確認登入，請稍候。')
      current.checking = true
      try {
        await schedule(signal)
        if (!active()) return { code: 800 }
        const { code, record } = await send('login/qrcode/client/login', { key, type: 3 }, 'eapi', null, signal)
        if (!active()) return { code: 800 }
        if (code === 801 || code === 802) return { code }
        if (code === 800) {
          attempt = undefined
          return { code }
        }
        if (!record) throw new NeteaseError(502, '未取得有效的登入資料，請重新掃碼。')
        await schedule(signal)
        if (!active()) return { code: 800 }
        const data = await send('w/nuser/account/get', {}, 'eapi', record, signal)
        if (!active()) return { code: 800 }
        record.profile = publicProfile(data.profile)
        if (!record.profile) throw new NeteaseError(502, '無法取得網易雲音樂帳號資料，請重新掃碼。')
        if (!(await account.save(record, active)) || !active()) return { code: 800 }
        attempt = undefined
        return { code: 803 }
      } catch (error) {
        if (attempt === current) attempt = undefined
        throw error
      } finally {
        current.checking = false
      }
    }),

    logout: route(async () => {
      attempt = undefined
      try {
        await account.clear()
      } catch {
        throw new NeteaseError(502, '無法清除儲存的網易雲音樂登入資料，請再次登出。')
      }
      return { code: 200 }
    }),

    library: endpoint(async (_, call, uid) => {
      if (!uid) throw new NeteaseError(301)
      const playlists = new Map()
      let offset = 0
      for (;;) {
        const data = await call('user/playlist', { uid, limit: 1000, offset, includeVideo: true })
        const before = playlists.size
        for (const item of items(data.playlist, (raw) => {
          const owner = positive(raw.userId) ?? positive(raw.creator?.userId)
          return { ...playlist(raw), own: owner ? owner === uid : raw.subscribed === false }
        }))
          playlists.set(item.id, item)
        if (!data.more) break
        if (playlists.size === before) invalidResponse()
        offset += data.playlist.length
      }
      return { playlists: [...playlists.values()] }
    }),

    likes: endpoint(async (_, call, uid) => {
      if (!uid) throw new NeteaseError(301)
      const data = await call('song/like/get', { uid })
      const ids = list(data.ids).map(positive).filter(Boolean)
      return { tracks: await songs(call, ids) }
    }),

    like: endpoint(async ({ body }, call, uid) => {
      const id = requiredId(body?.id)
      const liked = body?.liked
      if (typeof liked !== 'boolean') throw new NeteaseError(400, '請指定是否喜歡這首歌。')
      if (!uid) throw new NeteaseError(301)
      await call('song/like', { trackId: String(id), userid: String(uid), like: String(liked) }, 'weapi')
      return { liked }
    }),

    playlistTracks: endpoint(async ({ body }, call, uid) => {
      const id = requiredId(body?.id)
      const playlistId = requiredId(body?.playlistId)
      if (!uid) throw new NeteaseError(301)
      const data = await call(
        'playlist/manipulate/tracks',
        { op: 'add', pid: playlistId, imme: 'true', trackIds: JSON.stringify([String(id)]) },
        'weapi',
      )
      return { code: 200, added: data.count == null || data.count > 0 }
    }),

    recommend: endpoint(async ({ query }, call, uid) => {
      // Personalized playlists are a single batch, not an offset-based feed.
      const { limit, offset } = pagination(query, 30)
      if (offset) return { items: [], more: false }
      if (uid) {
        const lists = await dailyPlaylists(call)
        if (lists.length) return { items: lists, more: false }
      }
      const data = await call('personalized/playlist', { limit, total: true, n: 1000 }, 'weapi')
      return { items: items(data.result, playlist), more: false }
    }),

    station: endpoint(async ({ query }, call, uid) => {
      const group = query.group ?? 'daily'
      const { offset } = pagination(query, 30)
      if (group === 'daily' || group === 'guess') {
        if (offset) return { tracks: [], more: false }
        if (group === 'daily') {
          if (!uid) throw new NeteaseError(301)
          const data = await call(DAILY, {}, 'weapi')
          // Some accounts receive a successful null batch, not a malformed song list.
          const empty = data.data === null || data.data?.dailySongs === null
          const raw = data.data?.dailySongs ?? data.recommend ?? (empty ? [] : undefined)
          const tracks = items(raw, song)
          if (tracks.length) return { tracks, more: false }
          for (const alternative of await dailyPlaylists(call)) {
            if (alternative.trackCount === 0) continue
            try {
              const batch = await playlistTracks(call, alternative.id, 30)
              if (batch.tracks.length) return { tracks: batch.tracks, alternative, more: false }
            } catch (error) {
              if (!(error instanceof NeteaseError && error.code === 404)) throw error
            }
          }
          return { tracks: [], more: false }
        }
        const data = await call('personalized/newsong', { type: 'recommend', limit: 30, areaId: 0 }, 'weapi')
        return {
          tracks: items(
            list(data.result).map((item) => item?.song ?? item),
            song,
          ),
          more: false,
        }
      }
      if (group === 'radar') {
        if (!uid) throw new NeteaseError(301)
        const data = await call('v1/radio/get', {}, 'weapi')
        const tracks = data.data === null ? [] : items(data.data, song)
        if (!offset && !tracks.length) {
          const radar = await playlistTracks(call, PRIVATE_RADAR)
          return { tracks: radar.tracks, more: false }
        }
        return { tracks, more: tracks.length > 0 }
      }
      throw new NeteaseError(400, '未知的網易雲音樂推薦類型。')
    }),
  }
}
