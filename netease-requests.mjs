import { randomBytes, randomInt } from 'node:crypto'
import { createNeteaseAccount } from './netease-account.mjs'
import { eapiParams, weapiParams } from './netease-crypto.mjs'

const HOST = 'https://interface.music.163.com'
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Safari/537.36 Chrome/91.0.4472.164 NeteaseMusicDesktop/3.0.18.203152'
const REFERER = 'https://music.163.com/'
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
const levels = { best: 'lossless', '128': 'standard', '320': 'exhigh', flac: 'lossless' }

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export class NeteaseError extends Error {
  constructor(code, message) {
    super(message || `網易雲音樂無法完成要求（${code}）。`)
    this.code = code
  }
}

let queue = Promise.resolve()
function scheduled(task) {
  const result = queue.then(task, task)
  queue = result.then(
    () => wait(PACE),
    () => wait(PACE),
  )
  return result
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

async function send(path, payload, { method = 'eapi', cookie = '', musicU = '' } = {}) {
  const body =
    method === 'eapi'
      ? new URLSearchParams({ params: eapiParams(`/api/${path}`, { ...payload, header: header(musicU) }) })
      : new URLSearchParams(weapiParams(payload))
  const response = await fetch(`${HOST}/${method}/${path}`, {
    method: 'POST',
    headers: {
      'User-Agent': USER_AGENT,
      Referer: REFERER,
      Cookie: cookie,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body,
  })
  const data = await response.json().catch(() => null)
  if (!data) throw new NeteaseError(response.status, `網易雲音樂暫時無法使用（${response.status}）。`)
  return { data, setCookie: response.headers.getSetCookie?.() ?? [] }
}

function route(handler) {
  return async (req, res) => {
    try {
      res.json(await handler(req))
    } catch (error) {
      const code = error instanceof NeteaseError ? error.code : 0
      if (code === 301) return res.status(401).json({ error: '請登入網易雲音樂，或重新掃碼更新登入狀態。', code })
      res.status(502).json({ error: error.message || '網易雲音樂暫時無法使用。', code })
    }
  }
}

export function createNetease({ store, relay }) {
  const account = createNeteaseAccount(store)

  async function credentials() {
    const session = await account.load()
    const pairs = Object.entries(anonymousCookie()).map(([key, value]) => `${key}=${value}`)
    if (session?.cookie) pairs.push(session.cookie)
    return {
      cookie: pairs.join('; '),
      musicU: session?.cookie?.match(/MUSIC_U=([^;]+)/)?.[1] ?? '',
    }
  }

  async function call(path, payload, method = 'eapi') {
    for (let attempt = 0; ; attempt += 1) {
      const options = { ...(await credentials()), method }
      const { data } = await scheduled(() => send(path, payload, options))
      if (attempt < 2 && [400, -460, -462].includes(data.code)) {
        await wait(1200 * (attempt + 1))
        continue
      }
      if (data.code !== 200) throw new NeteaseError(data.code, data.message || data.msg)
      return data
    }
  }

  async function songs(ids) {
    const result = []
    for (let index = 0; index < ids.length; index += 200) {
      const chunk = ids.slice(index, index + 200)
      const data = await call('v3/song/detail', { c: JSON.stringify(chunk.map((id) => ({ id, v: 0 }))) })
      result.push(...(data.songs ?? []))
    }
    return result
  }

  const profileFields = [
    'userId',
    'nickname',
    'avatarUrl',
    'vipType',
    'level',
    'listenSongs',
    'playlistCount',
    'followeds',
    'follows',
    'gender',
    'province',
    'city',
    'signature',
    'createTime',
  ]
  function publicProfile(info) {
    if (!info) return null
    return Object.fromEntries(
      profileFields.flatMap((key) => {
        const value = info[key]
        return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
          ? [[key, value]]
          : []
      }),
    )
  }

  async function profile() {
    const data = await call('w/nuser/account/get', {})
    return publicProfile(data.profile)
  }

  const handlers = {
    search: route(async ({ query }) => {
      const type = String(query.type || 'song')
      const kind = Object.hasOwn(searchTypes, type) ? type : 'song'
      const page = Math.max(1, Number(query.page) || 1)
      const limit = Math.min(50, Math.max(1, Number(query.limit) || 30))
      const offset = (page - 1) * limit
      const data = await call('cloudsearch/pc', {
        s: String(query.keyword || ''),
        type: searchTypes[kind],
        limit,
        offset,
      })
      const result = data.result ?? {}
      const items = result[searchFields[kind]] ?? []
      const total = Number(result[searchCounts[kind]] ?? 0)
      return { items, total, more: offset + items.length < total, next: page + 1 }
    }),

    collection: route(async ({ query }) => {
      const kind = String(query.kind || 'playlist')
      const id = Number(query.id)
      if (!Number.isSafeInteger(id) || id <= 0) throw new NeteaseError(400, '缺少有效的網易雲音樂識別碼。')
      if (kind === 'album') {
        const data = await call(`v1/album/${id}`, {})
        const album = data.album ?? {}
        return {
          name: album.name || '',
          cover: album.picUrl || album.pic || '',
          description: album.description || '',
          published: album.publishTime ? new Date(album.publishTime).toISOString().slice(0, 10) : '',
          company: album.company || '',
          artist: album.artist?.name || '',
          tracks: data.songs ?? [],
          total: data.songs?.length ?? 0,
        }
      }
      if (kind === 'artist') {
        const data = await call(`v1/artist/${id}`, {})
        const artist = data.artist ?? {}
        return {
          name: artist.name || '',
          cover: artist.picUrl || artist.img1v1Url || '',
          description: artist.briefDesc || artist.description || '',
          meta: [artist.trans, ...(artist.alias ?? [])].filter(Boolean).join(' / '),
          tracks: data.hotSongs ?? [],
          total: data.hotSongs?.length ?? 0,
        }
      }
      const data = await call('v6/playlist/detail', { id, n: 1000, s: 0 })
      const playlist = data.playlist ?? {}
      let tracks = playlist.tracks ?? []
      if (!tracks.length && playlist.trackIds?.length) tracks = await songs(playlist.trackIds.map((t) => t.id))
      return {
        name: playlist.name || '',
        cover: playlist.coverImgUrl || '',
        description: playlist.description || '',
        owner: playlist.creator?.nickname || '',
        total: playlist.trackCount ?? tracks.length,
        tracks,
      }
    }),

    artistAlbums: route(async ({ query }) => {
      const id = Number(query.id)
      const page = Math.max(1, Number(query.page) || 1)
      const limit = 24
      const data = await call(`artist/albums/${id}`, { limit, offset: (page - 1) * limit, total: true })
      return { items: data.hotAlbums ?? [], more: !!data.more, next: page + 1 }
    }),

    artistSongs: route(async ({ query }) => {
      const id = Number(query.id)
      const page = Math.max(1, Number(query.page) || 1)
      const limit = 50
      const data = await call('v1/artist/songs', {
        id,
        private_cloud: 'true',
        work_type: 1,
        order: 'hot',
        offset: (page - 1) * limit,
        limit,
      })
      return { items: data.songs ?? [], more: !!data.more, next: page + 1 }
    }),

    track: route(async ({ query }) => {
      const id = Number(query.id)
      const [track] = await songs([id])
      if (!track) throw new NeteaseError(404, '找不到這首網易雲音樂歌曲。')
      return { track }
    }),

    url: route(async ({ query }) => {
      const id = Number(query.id)
      const level = levels[String(query.quality || 'best')] ?? 'lossless'
      const data = await call('song/enhance/player/url/v1', {
        ids: `[${id}]`,
        level,
        encodeType: 'flac',
      })
      const entry = data.data?.[0]
      if (!entry?.url) throw new NeteaseError(404, '網易雲音樂未提供這首歌的播放連結。')
      const trial = entry.freeTrialInfo
      return {
        url: relay(entry.url, REFERER),
        level: entry.level || '',
        type: entry.type || '',
        ...(trial && { preview: true, durationMs: Number(trial.end) * 1000 }),
      }
    }),

    lyric: route(async ({ query }) => {
      const id = Number(query.id)
      const data = await call('song/lyric', { id, cp: false, tv: 0, lv: 0, rv: 0, kv: 0, yv: 0, ytv: 0, yrv: 0 })
      return {
        lrc: data.lrc?.lyric || '',
        yrc: data.yrc?.lyric || '',
        tlyric: data.tlyric?.lyric || '',
        romalrc: data.romalrc?.lyric || '',
      }
    }),

    status: route(async () => {
      const session = await account.load()
      return { profile: session?.profile ?? null }
    }),

    detail: route(async () => {
      const data = await call('w/nuser/account/get', {})
      return { profile: publicProfile(data.profile) }
    }),

    qrCreate: route(async () => {
      const data = await call('login/qrcode/unikey', { type: 3 })
      if (!data.unikey) throw new NeteaseError(500, '無法取得網易雲音樂登入 QR Code。')
      return { key: data.unikey, url: `https://music.163.com/login?codekey=${data.unikey}` }
    }),

    qrCheck: route(async ({ query }) => {
      const key = String(query.key || '')
      if (!key) throw new NeteaseError(400, '缺少登入 QR Code 識別碼。')
      const options = await credentials()
      const { data, setCookie } = await scheduled(() =>
        send('login/qrcode/client/login', { key, type: 3 }, options),
      )
      if (data.code === 803) {
        const musicU = setCookie.map((line) => line.split(';')[0]).find((pair) => pair.startsWith('MUSIC_U='))
        if (musicU) {
          await account.save(musicU, null)
          await account.save(musicU, await profile())
        }
      }
      return { code: data.code ?? 0, message: data.message || data.msg || '' }
    }),

    logout: route(async () => {
      await account.clear()
      return { code: 200 }
    }),

    library: route(async () => {
      const session = await account.load()
      const uid = session?.profile?.userId
      if (!uid) throw new NeteaseError(301)
      const data = await call('user/playlist', { uid, limit: 1000, offset: 0 })
      return { playlists: data.playlist ?? [] }
    }),

    likes: route(async () => {
      const session = await account.load()
      const uid = session?.profile?.userId
      if (!uid) throw new NeteaseError(301)
      const data = await call('song/like/get', { uid })
      const ids = (data.ids ?? []).filter((id) => Number.isSafeInteger(id) && id > 0)
      return { tracks: ids.length ? await songs(ids) : [] }
    }),

    like: route(async ({ body }) => {
      const id = Number(body?.id)
      const liked = !!body?.liked
      if (!Number.isSafeInteger(id) || id <= 0) throw new NeteaseError(400, '缺少有效的網易雲音樂歌曲識別碼。')
      const data = await call('radio/like', { alg: 'itembased', trackId: id, like: liked, time: 3 }, 'weapi')
      return { liked: data.data === undefined ? liked : !!data.data }
    }),

    playlistTracks: route(async ({ body }) => {
      const id = Number(body?.id)
      const playlistId = Number(body?.playlistId)
      if (!Number.isSafeInteger(id) || id <= 0) throw new NeteaseError(400, '缺少有效的網易雲音樂歌曲識別碼。')
      if (!Number.isSafeInteger(playlistId) || playlistId <= 0)
        throw new NeteaseError(400, '缺少有效的網易雲音樂歌單識別碼。')
      const track = String(id)
      const add = (tracks) =>
        call('playlist/manipulate/tracks', {
          op: 'add',
          pid: playlistId,
          imme: 'true',
          trackIds: JSON.stringify(tracks),
        })
      try {
        await add([track])
      } catch (error) {
        if (!(error instanceof NeteaseError)) throw error
        if (error.code === 401) throw new NeteaseError(301)
        // 網易雲偶爾會回 512，官方 App 會把同一首歌重送一次。
        if (error.code !== 512) throw error
        await add([track, track])
      }
      return { code: 200, added: true }
    }),

    recommend: route(async ({ query }) => {
      const page = Math.max(1, Number(query.page) || 1)
      const limit = 30
      const data = await call('personalized/playlist', { limit, offset: (page - 1) * limit })
      const items = data.result ?? []
      return { items, more: !!data.more, next: page + 1 }
    }),

    station: route(async ({ query }) => {
      const group = String(query.group || 'daily')
      const page = Math.max(1, Number(query.page) || 1)
      if (group === 'daily') {
        if (page > 1) return { tracks: [], more: false }
        const data = await call('v3/discovery/recommend/songs', {}, 'weapi')
        return { tracks: data.data?.dailySongs ?? [], more: false }
      }
      if (group === 'guess') {
        if (page > 1) return { tracks: [], more: false }
        const data = await call('personalized/newsong', { type: 'recommend', limit: 30, areaId: 0 }, 'weapi')
        return { tracks: (data.result ?? []).map((item) => item.song ?? item).filter((track) => track?.id), more: false }
      }
      if (group === 'radar') {
        const tracks = []
        for (let i = 0; i < 3; i += 1) {
          const data = await call('v1/radio/get', {}, 'weapi')
          tracks.push(...(data.data ?? []))
        }
        return { tracks, more: tracks.length > 0 }
      }
      throw new NeteaseError(400, '未知的網易雲音樂推薦類型。')
    }),
  }

  return handlers
}
