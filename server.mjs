import { randomBytes, randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { once } from 'node:events'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import express from 'express'
import { createDesktopAccount, qqAccountDetails, qqProfile } from './desktop-account.mjs'
import { catalogPage, catalogSearch } from './catalog-requests.mjs'
import { albumArtwork, amllLyrics, amllSearch } from './lyric-requests.mjs'
import { createNetease } from './netease-requests.mjs'
import {
  InvitationError,
  isInviteUrl,
  parseInvitation,
  parseInviteUrl,
  validInviter,
  validRoomID,
} from './listen-links.mjs'

const require = createRequire(import.meta.url)
const { handleRequest } = require('@yakult-green-tea/qq-music-api/serverless')
const { createMqttListenOver } = require('@yakult-green-tea/qq-music-api/mqtt')

const listen = createMqttListenOver(
  (url, protocol, events) =>
    new Promise((resolve, reject) => {
      const socket = new WebSocket(url, protocol)
      socket.binaryType = 'arraybuffer'
      const timeout = setTimeout(() => socket.close(), 12000)
      socket.onopen = () => {
        clearTimeout(timeout)
        resolve(socket)
      }
      socket.onmessage = (event) => events.message(new Uint8Array(event.data))
      socket.onerror = (event) => {
        reject(event.error)
        if (socket.readyState === WebSocket.OPEN) events.error(event.error)
      }
      socket.onclose = () => {
        clearTimeout(timeout)
        reject(new Error('Connection closed'))
        events.close()
      }
    }),
)

const codes = new Map()
const qqRelay = {
  async open(id, image, ttl) {
    if (codes.has(id)) return codes.get(id).listener.ready
    const events = []
    const listener = listen(id, (event) => events.push(event), ttl)
    const timer = setTimeout(() => qqRelay.close(id), ttl).unref()
    codes.set(id, { image, listener, events, timer })
    try {
      await listener.ready
    } catch (error) {
      await qqRelay.close(id)
      throw error
    }
  },
  async image(id) {
    return codes.get(id).image
  },
  async poll(id) {
    return codes.get(id).events
  },
  async close(id) {
    const slot = codes.get(id)
    if (!slot) return
    clearTimeout(slot.timer)
    slot.listener.close()
    codes.delete(id)
  },
}

function localKey(directory) {
  mkdirSync(directory, { mode: 0o700, recursive: true })
  const file = resolve(directory, 'key')
  try {
    writeFileSync(file, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 })
  } catch (err) {
    if (err.code !== 'EEXIST') throw err
  }
  return readFileSync(file, 'utf8')
}

const root = dirname(fileURLToPath(import.meta.url))
const reads = new Set([
  '/recommend/playlists',
  '/recommend/radar',
  '/user/daily-songs',
  '/user/guess-you-like',
  '/user/playlist',
  '/user/playlist-detail',
  '/user/liked-songs',
  '/singer/songs',
  '/singer/detail',
  '/getAlbumInfo',
  '/getLyric',
  '/login/status',
  '/login/qr/key',
  '/login/qr/create',
  '/login/qr/check',
  '/login/qr/cancel',
  '/logout',
])
const detail = /^\/(getSongInfo|getMusicPlay|getSongListDetail)\/[A-Za-z0-9]*\/?[A-Za-z0-9]*$/

// 一起聽（listen together）room calls, relayed to musicu.fcg with the logged-in credential.
// Method names and request/response shapes come from QQMusic PC 22.92 (see QQMusicAPI/REVERSE_NOTES.md).
const ltModules = {
  entry: ['music.lightUGCRoom.LightUGCRoomSvr', 'LightUGCRoomEntry'],
  create: ['music.lightUGCRoom.LightUGCRoomSvr', 'LightUGCRoomCreate'],
  quit: ['music.lightUGCRoom.LightUGCRoomSvr', 'LightUGCRoomQuit'],
  heartbeat: ['music.lightUGCRoom.LightUGCRoomSvr', 'LightUGCRoomHeartBeat'],
  songOper: ['music.lightUGCRoom.LightUGCRoomSongSvr', 'LightUGCRoomSongOper'],
  acceptSongOper: ['music.lightUGCRoom.LightUGCRoomSongSvr', 'LTAcceptRoomSongOper'],
}
const ltProtocol = (() => {
  const require = createRequire(import.meta.url)
  const base = require.resolve('@yakult-green-tea/qq-music-api/serverless').replace(/index\.js$/, '')
  return {
    anonymousMusicPlay: require(`${base}../routes/operations/getMusicPlay.js`).getMusicPlay,
    musicu: require(`${base}../services/auth/musicuProtocol.js`),
    authHttp: require(`${base}../transport/fetchAuthHttpClient.js`),
    createResolver: require(`${base}sealedResolver.js`).createSealedSessionResolver,
    tokenFromCookieString: require(`${base}../routes/sessionToken.js`).tokenFromCookieString,
  }
})()

const PC_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

async function credentialOf(req) {
  if (desktopAccount) return req.accountAccess ?? { missing: true, credential: null }
  const cookie = req.headers.cookie || ''
  const token = /(?:^|;\s*)qqmusic_session=([^;]+)/.exec(cookie)?.[1] || ''
  if (!token) return { missing: true, credential: null }
  try {
    const session = await resolver.resolve(decodeURIComponent(token))
    return { missing: false, credential: session?.credential ?? null, device: session?.device }
  } catch {
    return { missing: false, credential: null }
  }
}

function unauthorized(res, auth) {
  return res.status(401).json({ code: 401, message: auth.missing ? '請先登入 QQ 音樂' : '登入狀態已失效，請重新登入' })
}

async function musicuCall(action, module, method, param, credential) {
  return ltProtocol.musicu.callWebPlayerMusicu(
    ltProtocol.authHttp.createFetchAuthHttpClient(action === 'heartbeat' ? { budgetMs: 3500 } : {}),
    `listen-together.${action}`,
    module,
    method,
    param,
    credential,
  )
}

async function resolveListenLink(req, res) {
  let signal
  try {
    let current = parseInvitation(req.body?.text ?? req.body?.url)
    const visited = new Set()
    while (current instanceof URL) {
      if (visited.size >= 6 || visited.has(current.href)) {
        throw new InvitationError('邀請連結轉址次數過多，請改用房間 ID。')
      }
      visited.add(current.href)
      // One deadline for the whole chain, shorter than the client's 25-second timeout.
      signal ??= AbortSignal.timeout(16000)
      const response = await fetch(current, {
        redirect: 'manual',
        headers: { 'User-Agent': PC_USER_AGENT, Accept: 'text/html,application/xhtml+xml' },
        signal,
      })
      await response.body?.cancel()
      const location = response.headers.get('location')
      if (![301, 302, 303, 307, 308].includes(response.status) || !location) {
        throw new InvitationError('連結裡沒有房間 ID，請確認邀請是否已過期或改用房間 ID。')
      }
      current = parseInviteUrl(location, current)
    }
    return res.json({ code: 0, data: current })
  } catch (error) {
    if (error instanceof InvitationError) return res.status(400).json({ code: 400, message: error.message })
    if (signal?.aborted) return res.status(504).json({ code: 504, message: '解析邀請逾時，請改用房間 ID。' })
    return res.status(502).json({ code: 502, message: '無法解析邀請連結，請稍後重試或改用房間 ID。' })
  }
}

async function listenInvite(req, res) {
  const auth = await credentialOf(req)
  if (!auth.credential) return unauthorized(res, auth)
  const showID = req.body?.showID
  if (!validRoomID(showID)) return res.status(400).json({ code: 400, message: '缺少有效的房間 ID（showID）' })
  const provided = req.body?.encryptUin
  if (provided !== undefined && !validInviter(provided)) {
    return res.status(400).json({ code: 400, message: '邀請人識別碼不正確，請重新加入房間。' })
  }
  const encryptUin = provided ?? auth.credential.encryptUin
  if (!validInviter(encryptUin)) return res.status(502).json({ code: 502, message: '登入資料缺少有效的分享識別。' })
  const rawSongID = Number(req.body?.songID)
  const songID = Number.isFinite(rawSongID) && rawSongID > 0 ? Math.trunc(rawSongID) : 0
  const shareUin = encodeURIComponent(encryptUin).replace(/\*/g, '%2A')
  const longUrl =
    'https://i.y.qq.com/n2/m/share/listen_together/index.html' +
    `?share_encrypt_uin=${shareUin}&showid=${encodeURIComponent(showID)}&songid=${songID}`
  let url = longUrl
  try {
    const data = await musicuCall(
      'longToShort',
      'music.shortUrl.sUrl',
      'LongToShort',
      { longUrl, token: 'backdoor', expire: 864000 },
      auth.credential,
    )
    if (isInviteUrl(data?.shortUrl)) url = data.shortUrl
  } catch {
    // Short links are optional; the long URL opens the same invite page.
  }
  res.json({ code: 0, data: { url, longUrl, showID, encryptUin } })
}

async function listenTogether(req, res) {
  if (!Object.hasOwn(ltModules, req.params.action)) return res.sendStatus(404)
  const action = ltModules[req.params.action]
  const auth = await credentialOf(req)
  if (!auth.credential) return unauthorized(res, auth)
  const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {}
  if (req.params.action !== 'create' && !validRoomID(body.showID)) {
    return res.status(400).json({ code: 400, message: '缺少有效的房間 ID（showID）' })
  }
  if (req.params.action === 'entry' && body.fromEncryptedUin !== undefined && !validInviter(body.fromEncryptedUin)) {
    return res.status(400).json({ code: 400, message: '邀請人識別碼不正確，請重新複製邀請連結。' })
  }
  const [module, method] = action
  try {
    const data = await musicuCall(req.params.action, module, method, body, auth.credential)
    if (Number(data.retCode))
      throw new ltProtocol.musicu.QqProtocolError(req.params.action, Number(data.retCode), 0, 200)
    res.json({ code: 0, data })
  } catch (error) {
    const code = error.upstreamCode
    if ([1000, 104400, 104401].includes(code)) {
      await desktopAccount?.check(auth)
      return unauthorized(res, auth)
    }
    if (code === 11001 || (code === 11000 && req.params.action === 'heartbeat'))
      return res.status(410).json({ code, message: '一起聽已結束或你已離開房間。' })
    if (code === 10003) return res.status(409).json({ code, message: 'QQ 音樂未接受這次操作，請確認房間狀態後重試。' })
    const status = error?.httpStatus >= 400 && error.httpStatus < 500 ? error.httpStatus : 502
    res.status(status).json({ code: code ?? status, message: '一起聽要求失敗，請稍後重試。' })
  }
}
const app = express()
const audioSources = new Map()
let env
let desktopKey
let desktopAccount
let resolver
let qrAttempt
let accountGeneration = 0
let netease
const neteaseRoute = (name) => (req, res) => netease(req, res, name)

function neteaseClients(desktop, store) {
  function client() {
    const owner = {}
    return createNetease({
      store,
      onAccountChange: () => clearAudio(owner),
      relay(link) {
        const url = audioUrl(link, 'netease')
        if (!url) throw new Error('Invalid NetEase media URL')
        return relayAudio(url, 'netease', owner)
      },
    })
  }
  const shared = client()
  if (desktop) return (req, res, name) => shared[name](req, res)

  // The local web server can serve multiple browser profiles. Only QR creation starts a login.
  const profiles = new Map()
  const cookie = { httpOnly: true, sameSite: 'strict', path: '/api/netease' }
  return (req, res, name) => {
    let id = /(?:^|;\s*)moff_cloud=([^;]+)/.exec(req.headers.cookie || '')?.[1]
    let current = profiles.get(id)
    if (name === 'qrCreate' && !current) {
      if (profiles.size >= 32) profiles.delete(profiles.keys().next().value)
      id = randomUUID()
      current = client()
      profiles.set(id, current)
      res.cookie('moff_cloud', id, cookie)
    }
    if (name === 'logout') {
      profiles.delete(id)
      res.clearCookie('moff_cloud', cookie)
    }
    return (current ?? shared)[name](req, res)
  }
}
app.use((req, res, next) => {
  const port = req.socket.localPort
  if (![`localhost:${port}`, `127.0.0.1:${port}`].includes(req.headers.host)) return res.sendStatus(403)
  if (desktopKey) {
    // Android WebView cannot attach custom headers to subresources or POST bodies.
    const key =
      process.platform === 'android'
        ? /(?:^|;\s*)moff_app=([^;]+)/.exec(req.headers.cookie || '')?.[1]
        : req.get('X-Moff-Desktop')
    if (key !== desktopKey) return res.sendStatus(403)
  }
  res.set('X-Frame-Options', 'DENY')
  res.set('Referrer-Policy', 'no-referrer')
  if (desktopKey)
    res.set(
      'Content-Security-Policy',
      "default-src 'self'; connect-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' https: blob: data:; media-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; frame-src 'none'; form-action 'self'",
    )
  next()
})
app.use('/opencc', express.static(resolve(dirname(require.resolve('opencc-wasm')), '../data'), { maxAge: '1d' }))
app.get('/artwork/:mid', albumArtwork)

const defaultStreamHost = 'dl.stream.qqmusic.qq.com'
const preferredStreamHost = 'sjy6.stream.qqmusic.qq.com'
const audioHosts = { qq: /\.(qq\.com|gtimg\.cn|qqmusic\.com)$/, netease: /\.music\.126\.net$/ }

function audioUrl(value, platform) {
  if (typeof value !== 'string') return null
  const url = URL.parse(value.replace(/^http:/, 'https:').replace(/^\/\//, 'https://'))
  if (
    !url ||
    url.protocol !== 'https:' ||
    url.port ||
    url.username ||
    url.password ||
    !audioHosts[platform].test(url.hostname)
  )
    return null
  return url
}

function playbackUrl(entry, quality) {
  const delivered = entry.source?.quality
  if (entry.source?.kind === 'unknown' || entry.preview || delivered === 'preview') return null
  const expected = quality === 'best' ? entry.quality : quality
  if (expected && delivered && delivered !== expected) return null
  return audioUrl(entry.url, 'qq')
}

function previewUrl(entry) {
  if (entry.source?.kind === 'unknown') return null
  if (!entry.preview && entry.source?.quality !== 'preview') return null
  return audioUrl(entry.url, 'qq')
}

// The SDK's serverless entry requires login even for public previews.
function anonymousPreview(mid, url) {
  return ltProtocol.anonymousMusicPlay({
    params: { songmid: mid },
    queryRaw: (key) => (key === 'preview' ? '1' : (url.searchParams.get(key) ?? undefined)),
    runtime: 'node',
  })
}

function clearAudio(owner) {
  for (const [key, source] of audioSources) {
    if (source.owner === owner) audioSources.delete(key)
  }
}

function relayAudio(url, platform, owner = platform) {
  const id = randomUUID()
  for (const [key, source] of audioSources) {
    if (source.expires <= Date.now() || audioSources.size >= 12) audioSources.delete(key)
  }
  audioSources.set(id, { url, platform, owner, expires: Date.now() + 2 * 60 * 60 * 1000 })
  return `/audio/${id}`
}

async function fetchAudio(source, range, signal) {
  const headers = {
    Referer: source.platform === 'netease' ? 'https://music.163.com/' : 'https://y.qq.com/',
    'Accept-Encoding': 'identity',
  }
  if (range) headers.Range = range
  let url = source.url
  for (let attempt = 0; ; attempt++) {
    // Bound time to response headers, not the lifetime of a playing track.
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 5000)
    let response
    try {
      response = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.any([signal, controller.signal]) })
    } catch (err) {
      if (signal.aborted || attempt) throw err
    } finally {
      clearTimeout(timer)
    }
    if (response) {
      const type = response.headers.get('content-type') || ''
      const encoding = response.headers.get('content-encoding')
      if (
        (response.status === 200 || response.status === 206) &&
        response.body &&
        !/^(text\/|application\/json)/i.test(type) &&
        (!encoding || encoding.toLowerCase() === 'identity')
      ) {
        source.url = url
        return response
      }
      await response.body?.cancel()
      if (response.status === 416) return response
      if (response.status >= 400 && response.status < 500) return null
    }
    // Retry only QQ stream nodes, keeping the SDK-issued path and query intact.
    if (attempt || !/\.(qqmusic\.qq\.com|tc\.qq\.com)$/.test(url.hostname)) return null
    url = new URL(url)
    url.hostname = url.hostname === defaultStreamHost ? preferredStreamHost : defaultStreamHost
  }
}

// Web Audio mutes cross-origin media without CORS. Only relay provider-issued URLs.
app.get('/audio/:id', async (req, res) => {
  res.set({ 'Cache-Control': 'private, no-store', 'Cross-Origin-Resource-Policy': 'same-origin' })
  if (req.get('Sec-Fetch-Site') !== 'same-origin') return res.sendStatus(403)
  const source = audioSources.get(req.params.id)
  if (!source || source.expires < Date.now()) return res.sendStatus(410)
  const range = req.get('Range')
  if (range && !/^bytes=(?:\d+-\d*|-\d+)$/.test(range)) return res.sendStatus(416)
  const controller = new AbortController()
  res.once('close', () => controller.abort())
  try {
    const upstream = await fetchAudio(source, range, controller.signal)
    if (!upstream) return res.sendStatus(502)
    if (upstream.status === 416) {
      const size = upstream.headers.get('content-range')
      if (size) res.set('Content-Range', size)
      return res.sendStatus(416)
    }
    for (const key of ['content-length', 'content-range', 'accept-ranges']) {
      const value = upstream.headers.get(key)
      if (value) res.set(key, value)
    }
    const type = upstream.headers.get('content-type') || ''
    res.set('Content-Type', type.startsWith('audio/') ? type : 'application/octet-stream')
    res.set('X-Content-Type-Options', 'nosniff')
    res.status(upstream.status)
    await pipeline(Readable.fromWeb(upstream.body), res)
  } catch {
    if (!res.headersSent && !res.destroyed) res.sendStatus(502)
    else res.destroy()
  }
})
app.use('/api', express.json({ limit: '128kb' }), (req, res, next) => {
  res.set('Cache-Control', 'private, no-store')
  if (req.get('X-Moff') !== '1' || (req.get('Origin') && req.get('Origin') !== `http://${req.headers.host}`)) {
    return res.sendStatus(403)
  }
  next()
})
app.get('/api/catalog/:kind/:id', catalogPage)
app.get('/api/lyrics/amll', amllLyrics)
app.get('/api/lyrics/search', amllSearch)
app.get('/api/netease/search', neteaseRoute('search'))
app.get('/api/netease/collection', neteaseRoute('collection'))
app.get('/api/netease/artist-albums', neteaseRoute('artistAlbums'))
app.get('/api/netease/artist-songs', neteaseRoute('artistSongs'))
app.get('/api/netease/track', neteaseRoute('track'))
app.get('/api/netease/url', neteaseRoute('url'))
app.get('/api/netease/lyric', neteaseRoute('lyric'))
app.get('/api/netease/status', neteaseRoute('status'))
app.get('/api/netease/profile', neteaseRoute('profile'))
app.get('/api/netease/library', neteaseRoute('library'))
app.get('/api/netease/likes', neteaseRoute('likes'))
app.get('/api/netease/recommend', neteaseRoute('recommend'))
app.get('/api/netease/station', neteaseRoute('station'))
app.post('/api/netease/login/qr', neteaseRoute('qrCreate'))
app.get('/api/netease/login/qr', neteaseRoute('qrCheck'))
app.post('/api/netease/logout', neteaseRoute('logout'))
app.post('/api/netease/like', neteaseRoute('like'))
app.post('/api/netease/playlist/tracks', neteaseRoute('playlistTracks'))
app.post('/api/listen/resolve', resolveListenLink)
app.use('/api', async (req, res, next) => {
  if (!desktopAccount) return next()
  const legacy = ltProtocol.tokenFromCookieString(req.headers.cookie || '')
  const status = req.path === '/login/status' && req.method === 'GET'
  const restored = await desktopAccount.initialize(legacy, status)
  if (legacy && restored) res.clearCookie('qqmusic_session', { path: '/api' })
  if (req.path === '/logout' && req.method === 'GET') {
    qrAttempt = undefined
    accountGeneration++
    clearAudio('qq')
    if (legacy && !restored) res.clearCookie('qqmusic_session', { path: '/api' })
    await desktopAccount.signOut()
    return res.json({ code: 200 })
  }
  if (req.path.startsWith('/login/qr/')) return next()
  const generation = accountGeneration
  const retry = (status && req.query.retry === '1') || (req.path === '/login/refresh' && req.body?.retry === true)
  const access = await desktopAccount.access(retry)
  if (status) return res.json({ code: 200, data: await desktopAccount.status(access) })
  if (req.path === '/login/refresh' && req.method === 'POST' && !access && !desktopAccount.pending) {
    return unauthorized(res, { missing: true })
  }
  if (generation !== accountGeneration || (!access && desktopAccount.pending)) {
    return res.status(503).json({ code: 503, message: '暫時無法確認登入狀態，請稍後再試。' })
  }
  if (req.path === '/login/refresh' && req.method === 'POST') {
    return res.json({ code: 200 })
  }
  req.accountAccess = access
  next()
})
app.get('/api/user/profile', async (req, res) => {
  const generation = accountGeneration
  const auth = await credentialOf(req)
  if (!auth.credential) return unauthorized(res, auth)
  const controller = new AbortController()
  res.once('close', () => controller.abort())
  const details = await qqAccountDetails(auth, controller.signal)
  if (desktopAccount && generation !== accountGeneration) return res.status(409).json({ code: 409 })
  if (!res.destroyed) res.json(details)
})
app.get('/api/search', async (req, res) => {
  const controller = new AbortController()
  res.once('close', () => controller.abort())
  const result = await catalogSearch(req.query, await credentialOf(req), controller.signal)
  if (result.status === 401) await desktopAccount?.check(req.accountAccess)
  if (!res.destroyed) res.status(result.status).set(result.headers).json(result.body)
})
app.post('/api/listen/invite', listenInvite)
app.post('/api/listen/:action', listenTogether)
function setSessionCookie(res, token, expiresAt) {
  res.cookie('qqmusic_session', token, { httpOnly: true, sameSite: 'lax', path: '/api', expires: new Date(expiresAt) })
}
app.use('/api', async (req, res) => {
  const write =
    req.method === 'POST' &&
    ['/user/song/like', '/user/playlist/create', '/user/playlist/tracks', '/login/refresh'].includes(req.path)
  if (!write && !(req.method === 'GET' && (reads.has(req.path) || detail.test(req.path)))) return res.sendStatus(404)
  if (req.path === '/user/playlist/tracks' && (req.body?.op !== 'add' || req.body?.songs?.length !== 1)) {
    return res.status(400).json({ code: 400, message: '請選擇一首歌曲加入歌單。' })
  }
  const url = new URL(`http://127.0.0.1${req.url}`)
  url.searchParams.delete('cookie')
  const generation = accountGeneration
  const key = url.searchParams.get('key')
  const checking = req.path === '/login/qr/check'
  if (desktopAccount) {
    if (req.path === '/login/qr/key') qrAttempt = {}
    if (req.path === '/login/qr/cancel' && qrAttempt?.key === key) qrAttempt = undefined
    if (checking && (!key || qrAttempt?.key !== key)) return res.json({ code: 800 })
  }
  const attempt = qrAttempt
  const headers = { 'content-type': 'application/json' }
  if (!desktopAccount) headers.cookie = req.headers.cookie || ''
  else if (req.accountAccess) headers['x-qq-session'] = req.accountAccess.token
  const response = await handleRequest(
    new Request(url, {
      method: req.method,
      headers,
      body: write ? JSON.stringify(req.body) : undefined,
    }),
    env,
    { qqRelay },
  )
  const cookie = response.headers.get('set-cookie')
  const result = await response.json()
  if (req.path === '/login/status' && result.data?.profile) result.data.profile = qqProfile(result.data.profile)
  if (desktopAccount && req.path === '/login/qr/key' && attempt === qrAttempt) attempt.key = result.data?.unikey
  if (checking) {
    if (result.code !== 803) return res.status(response.status).json({ code: result.code })
    const token = ltProtocol.tokenFromCookieString(cookie || '')
    if (!token) return res.status(502).json({ code: 502 })
    if (desktopAccount) {
      const accepted = await desktopAccount.login(token, () => attempt === qrAttempt && !res.destroyed)
      if (!accepted) return res.json({ code: 800 })
      if (qrAttempt === attempt) qrAttempt = undefined
      res.clearCookie('qqmusic_session', { path: '/api' })
    } else {
      const session = await resolver.lookup(token)
      if (!session || generation !== accountGeneration) return res.json({ code: 800 })
      setSessionCookie(res, token, session.expiresAt)
    }
    accountGeneration++
    clearAudio('qq')
    return res.json({ code: 803 })
  }
  if (req.path === '/logout') {
    accountGeneration++
    res.clearCookie('qqmusic_session', { path: '/api' })
    clearAudio('qq')
  }
  if (response.status === 401) await desktopAccount?.check(req.accountAccess)
  if (desktopAccount && req.accountAccess && generation !== accountGeneration)
    return res.status(409).json({ code: 409 })
  const mid = req.path.startsWith('/getMusicPlay/') ? req.path.split('/').at(-1) : ''
  const preview = ['1', 'true'].includes(url.searchParams.get('preview') ?? '')
  let status = response.status
  let body = result
  if (mid && preview && status === 401) {
    const anonymous = await anonymousPreview(mid, url).catch(() => null)
    if (anonymous) ({ status, body } = anonymous)
  }
  if (mid && status === 200) {
    const entry = body.data?.playUrl?.[mid]
    if (entry?.url) {
      const streamUrl = preview ? previewUrl(entry) : playbackUrl(entry, url.searchParams.get('quality') || '128')
      if (!streamUrl) return res.sendStatus(502)
      entry.url = relayAudio(streamUrl, 'qq')
    }
  }
  if (req.path === '/login/refresh') {
    const rotation = result.data
    if (rotation?.rotated && generation === accountGeneration) {
      setSessionCookie(res, rotation.token, rotation.expiresAt)
    }
    return res.status(response.status).json({ code: result.code })
  }
  res.status(status).json(body)
})
app.use('/api', (error, req, res, next) => {
  if (res.headersSent) return next(error)
  if (error?.type === 'entity.too.large') return res.status(413).json({ code: 413, message: '請求內容過大。' })
  if (error?.type === 'entity.parse.failed') return res.status(400).json({ code: 400, message: '請求格式不正確。' })
  res.status(502).json({ code: 502, message: '伺服器內部錯誤，請稍後重試。' })
})
export async function startServer({ directory, port, key, dev = false, accountStore, neteaseStore, onAccountChange }) {
  if ((accountStore || neteaseStore) && !key) throw new Error('Desktop authentication required for the account store')
  desktopKey = key
  const secrets = {
    current: process.env.QQ_SESSION_SECRET || localKey(directory),
    previous: process.env.QQ_SESSION_SECRET_PREVIOUS,
  }
  env = { QQ_SESSION_SECRET: secrets.current, QQ_SESSION_SECRET_PREVIOUS: secrets.previous }
  resolver = ltProtocol.createResolver({ secrets })
  qrAttempt = undefined
  desktopAccount =
    accountStore &&
    createDesktopAccount({
      store: accountStore,
      secrets,
      changed: (signedOut) => {
        if (signedOut) {
          accountGeneration++
          clearAudio('qq')
        }
        onAccountChange?.()
      },
    })
  netease = neteaseClients(!!key, neteaseStore)
  if (dev) {
    const { createServer } = await import('vite')
    const vite = await createServer({
      server: {
        middlewareMode: true,
        fs: { deny: ['**/.auth-state/**', '**/test-results/**', '**/.env*', '**/.git/**'] },
      },
    })
    app.use(vite.middlewares)
  } else {
    app.use(express.static(resolve(root, 'dist')))
  }
  const server = app.listen(port, '127.0.0.1')
  if (desktopAccount) {
    server.closeAccount = desktopAccount.close
    server.once('close', desktopAccount.close)
  }
  await once(server, 'listening')
  return server
}
if (!process.versions.electron && process.argv[1] === fileURLToPath(import.meta.url)) {
  const server = await startServer({
    directory: resolve(root, '.auth-state'),
    port: Number(process.env.PORT || 5173),
    dev: process.argv.includes('--dev'),
  })
  console.log(`MoffMusic http://127.0.0.1:${server.address().port}`)
}
