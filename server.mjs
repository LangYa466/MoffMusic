import { randomBytes, randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { once } from 'node:events'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import express from 'express'
import { catalogPage } from './catalog-requests.mjs'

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
  '/search',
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
  quit: ['music.lightUGCRoom.LightUGCRoomSvr', 'LightUGCRoomQuit'],
  heartbeat: ['music.lightUGCRoom.LightUGCRoomSvr', 'LightUGCRoomHeartBeat'],
  songOper: ['music.lightUGCRoom.LightUGCRoomSongSvr', 'LightUGCRoomSongOper'],
  acceptSongOper: ['music.lightUGCRoom.LightUGCRoomSongSvr', 'LTAcceptRoomSongOper'],
}
const ltProtocol = (() => {
  const require = createRequire(import.meta.url)
  const base = require.resolve('@yakult-green-tea/qq-music-api/serverless').replace(/index\.js$/, '')
  return {
    musicu: require(`${base}../services/auth/musicuProtocol.js`),
    authHttp: require(`${base}../transport/fetchAuthHttpClient.js`),
    createResolver: require(`${base}sealedResolver.js`).createSealedSessionResolver,
  }
})()

async function listenTogether(req, res) {
  const action = ltModules[req.params.action]
  if (!action) return res.sendStatus(404)
  const cookie = req.headers.cookie || ''
  const token = /(?:^|;\s*)qqmusic_session=([^;]+)/.exec(cookie)?.[1] || ''
  if (!token) return res.status(401).json({ code: 401, message: '請先登入 QQ 音樂' })
  const secrets = { current: env.QQ_SESSION_SECRET, previous: process.env.QQ_SESSION_SECRET_PREVIOUS }
  let credential = null
  try {
    const session = await ltProtocol.createResolver({ secrets }).resolve(decodeURIComponent(token))
    credential = session?.credential ?? null
  } catch {
    credential = null
  }
  if (!credential) return res.status(401).json({ code: 401, message: '登入狀態已失效，請重新登入' })
  const param = { ...req.body, showID: String(req.body?.showID ?? '') }
  if (!param.showID) return res.status(400).json({ code: 400, message: '缺少房間 ID（showID）' })
  const [module, method] = action
  try {
    const data = await ltProtocol.musicu.callWebPlayerMusicu(
      ltProtocol.authHttp.createFetchAuthHttpClient(),
      `listen-together.${req.params.action}`,
      module,
      method,
      param,
      credential,
    )
    res.json({ code: 0, data })
  } catch (error) {
    const status = error?.httpStatus >= 400 && error.httpStatus < 500 ? error.httpStatus : 502
    res.status(status).json({ code: error?.upstreamCode ?? 502, message: error?.message ?? '一起聽要求失敗' })
  }
}
const app = express()
const audioSources = new Map()
let env
let desktopKey
let accountGeneration = 0
app.use((req, res, next) => {
  const port = req.socket.localPort
  if (![`localhost:${port}`, `127.0.0.1:${port}`].includes(req.headers.host)) return res.sendStatus(403)
  if (desktopKey && req.get('X-Moff-Desktop') !== desktopKey) return res.sendStatus(403)
  res.set('X-Frame-Options', 'DENY')
  res.set('Referrer-Policy', 'no-referrer')
  if (desktopKey)
    res.set(
      'Content-Security-Policy',
      "default-src 'self'; connect-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' https: blob: data:; media-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    )
  next()
})
app.use('/opencc', express.static(resolve(dirname(require.resolve('opencc-wasm')), '../data'), { maxAge: '1d' }))

const defaultStreamHost = 'dl.stream.qqmusic.qq.com'
const preferredStreamHost = 'sjy6.stream.qqmusic.qq.com'

function playbackUrl(entry, quality) {
  const delivered = entry.source?.quality
  if (entry.source?.kind === 'unknown' || entry.preview || delivered === 'preview') return null
  const expected = quality === 'best' ? entry.quality : quality
  if (expected && delivered && delivered !== expected) return null
  if (typeof entry.url !== 'string') return null
  const url = URL.parse(entry.url.replace(/^http:/, 'https:').replace(/^\/\//, 'https://'))
  if (
    !url ||
    url.protocol !== 'https:' ||
    url.port ||
    url.username ||
    url.password ||
    !/\.(qq\.com|gtimg\.cn|qqmusic\.com)$/.test(url.hostname)
  )
    return null
  return url
}

async function fetchAudio(source, range, signal) {
  const headers = { Referer: 'https://y.qq.com/', 'Accept-Encoding': 'identity' }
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

// The Web Audio API mutes cross-origin media without CORS. Only relay URLs returned by QQ.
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
app.use('/api', express.json({ limit: '4kb' }), (req, res, next) => {
  res.set('Cache-Control', 'private, no-store')
  if (req.get('X-Moff') !== '1' || (req.get('Origin') && req.get('Origin') !== `http://${req.headers.host}`)) {
    return res.sendStatus(403)
  }
  next()
})
app.get('/api/catalog/:kind/:id', catalogPage)
app.post('/api/listen/:action', listenTogether)
app.use('/api', async (req, res) => {
  const write = req.method === 'POST' && ['/user/song/like', '/login/refresh'].includes(req.path)
  if (!write && !(req.method === 'GET' && (reads.has(req.path) || detail.test(req.path)))) return res.sendStatus(404)
  const url = new URL(`http://127.0.0.1${req.url}`)
  url.searchParams.delete('cookie')
  const generation = accountGeneration
  const response = await handleRequest(
    new Request(url, {
      method: req.method,
      headers: { cookie: req.headers.cookie || '', 'content-type': 'application/json' },
      body: write ? JSON.stringify(req.body) : undefined,
    }),
    env,
    { qqRelay },
  )
  const cookie = response.headers.get('set-cookie')
  if (cookie) {
    if (req.path === '/logout' || req.path === '/login/qr/check') accountGeneration++
    res.set('Set-Cookie', cookie.replace('Path=/', 'Path=/api'))
  }
  const result = await response.json()
  if (req.path.startsWith('/getMusicPlay/') && response.ok) {
    const mid = req.path.split('/').at(-1)
    const entry = result.data?.playUrl?.[mid]
    if (entry?.url) {
      const streamUrl = playbackUrl(entry, url.searchParams.get('quality') || '128')
      if (!streamUrl) return res.sendStatus(502)
      const id = randomUUID()
      for (const [key, source] of audioSources) {
        if (source.expires <= Date.now() || audioSources.size >= 12) audioSources.delete(key)
      }
      audioSources.set(id, { url: streamUrl, expires: Date.now() + 2 * 60 * 60 * 1000 })
      entry.url = `/audio/${id}`
    }
  }
  if (req.path === '/logout') audioSources.clear()
  if (req.path === '/login/refresh') {
    const rotation = result.data
    if (rotation?.rotated && generation === accountGeneration) {
      res.cookie('qqmusic_session', rotation.token, {
        httpOnly: true,
        sameSite: 'lax',
        path: '/api',
        expires: new Date(rotation.expiresAt),
      })
    }
    return res.status(response.status).json({ code: result.code })
  }
  if (req.path === '/login/qr/check') return res.status(response.status).json({ code: result.code })
  res.status(response.status).json(result)
})
export async function startServer({ directory, port, key, dev = false }) {
  desktopKey = key
  env = { QQ_SESSION_SECRET: process.env.QQ_SESSION_SECRET || localKey(directory) }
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
