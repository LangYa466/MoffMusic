import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setImmediate as settle } from 'node:timers/promises'
import { startServer } from '../server.mjs'
import { song } from '../src/catalog.ts'
import {
  closeRoom,
  createRoom,
  expectedPosition,
  inviteLink,
  inviteShareText,
  joinRoom,
  refreshRoom,
  reportAction,
  resetRoom,
  roomQueue,
  useRoom,
} from '../src/listen.ts'

test.afterEach(resetRoom)

const playingSongInfo = (over = {}) => ({
  playingSongInfo: {
    songID: 4830342,
    songType: 0,
    songDuration: 205000,
    title: '十年',
    ...over,
  },
  playStatus: 1,
  songOffset: 42500,
  songStartTime: Date.now(),
  songPlayVersion: 3,
})

test('room state reads numeric IDs without prematurely resolving playback URLs', async (t) => {
  globalThis.location = { origin: 'http://127.0.0.1:5999' }
  t.after(() => {
    delete globalThis.location
  })
  const lookups = []
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (!url.pathname.startsWith('/api/listen/')) lookups.push(url.pathname)
    return Response.json({ code: 0, data: { songPlayingInfo: playingSongInfo() } })
  })
  await joinRoom('room-42')
  const state = useRoom.getState()
  assert.equal(state.joined, true)
  assert.equal(state.room, 'room-42')
  assert.equal(state.playing?.id, 4830342)
  assert.equal(state.playingFlag, true)
  assert.ok(Math.abs(state.offset - 42.5) < 1)
  assert.ok(expectedPosition() >= 42.5 && expectedPosition() < 44)
  // queued songs map through the shared song() mapper
  assert.equal(roomQueue({ songList: [{ mid: 'abc', songname: '排隊歌', interval: 180 }] })[0]?.mid, 'abc')
  assert.deepEqual(lookups, [], 'only the player should request catalog or stream data')
})

test('listen routes authenticate before proxying and require a room id', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'moff-listen-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const server = await startServer({ port: 0, directory })
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const origin = `http://127.0.0.1:${server.address().port}`
  const post = (path, cookie) =>
    fetch(origin + path, {
      method: 'POST',
      headers: { 'X-Moff': '1', 'Content-Type': 'application/json', ...(cookie && { Cookie: cookie }) },
      body: JSON.stringify({ showID: 'room-42' }),
    })
  const missing = await post('/api/listen/heartbeat')
  assert.equal(missing.status, 401)
  assert.equal((await missing.json()).code, 401)
  const broken = await post('/api/listen/heartbeat', 'qqmusic_session=not-a-token')
  assert.equal(broken.status, 401)
  const unknown = await fetch(origin + '/api/listen/nope', { method: 'POST', headers: { 'X-Moff': '1' }, body: '{}' })
  assert.equal(unknown.status, 404)
  // a well-formed sealed session reaches upstream; the fake upstream echoes the room id
  const { createRequire } = await import('node:module')
  const require = createRequire(import.meta.url)
  const base = require.resolve('@yakult-green-tea/qq-music-api/serverless').replace(/index\.js$/, '')
  const sealed = require(`${base}sealedSession.js`)
  const resolver = require(`${base}sealedResolver.js`)
  const secret = readFileSync(join(directory, 'key'), 'utf8')
  const credential = { musicid: '12345', str_musicid: '12345', musickey: 'k'.repeat(43), loginType: 6 }
  const token = await sealed.sealToken(
    {
      v: 2,
      iat: Date.now(),
      exp: Date.now() + 86400000,
      born: Date.now(),
      cred: resolver.toSealedCredential(credential),
    },
    sealed.SEALED_AUTH_PURPOSE,
    secret,
  )
  const realFetch = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    if (String(url).includes('musicu.fcg')) {
      const body = JSON.parse(init.body)
      return Response.json({ code: 0, req_0: { code: 0, data: { showID: body.req_0.param.showID } } })
    }
    return realFetch(url, init)
  }
  t.after(() => {
    globalThis.fetch = realFetch
  })
  const ok = await post('/api/listen/heartbeat', 'qqmusic_session=' + encodeURIComponent(token))
  const body = await ok.json()
  assert.equal(ok.status, 200)
  assert.equal(body.code, 0)
  assert.equal(body.data.showID, 'room-42')
  const noRoom = await fetch(origin + '/api/listen/heartbeat', {
    method: 'POST',
    headers: {
      'X-Moff': '1',
      'Content-Type': 'application/json',
      Cookie: 'qqmusic_session=' + encodeURIComponent(token),
    },
    body: '{}',
  })
  assert.equal(noRoom.status, 400)
})

test('joinRoom parses invite links, id/encuin pairs and bare ids', async (t) => {
  globalThis.location = { origin: 'http://127.0.0.1:5999' }
  t.after(() => {
    delete globalThis.location
  })
  const local = globalThis.fetch
  const entries = []
  globalThis.fetch = async (url, init) => {
    const path = new URL(url).pathname
    if (path === '/api/listen/entry') {
      entries.push(JSON.parse(init.body))
      return Response.json({ code: 0, data: {} })
    }
    return Response.json({ code: 0, data: {} })
  }
  t.after(() => {
    globalThis.fetch = local
  })
  await joinRoom(
    'https://i.y.qq.com/n3/wk_v20/entry/index/frame/listen_together/invitation?showID=room-1&fromEncryptedUin=abc',
  )
  assert.deepEqual(entries.at(-1), { showID: 'room-1', fromEncryptedUin: 'abc' })
  await joinRoom('https://i.y.qq.com/#/listen_together?showid=room-2&encUin=def')
  assert.deepEqual(entries.at(-1), { showID: 'room-2', fromEncryptedUin: 'def' })
  await joinRoom('room-3/enc-9')
  assert.deepEqual(entries.at(-1), { showID: 'room-3', fromEncryptedUin: 'enc-9' })
  await joinRoom('  room-4  ')
  assert.deepEqual(entries.at(-1), { showID: 'room-4' })
  await joinRoom('https://example.com/no-room-param')
  assert.equal(useRoom.getState().error.includes('無法從連結辨識房間 ID'), true)
})

test('room state anchors millisecond offsets at receipt, independent of the original song start', async (t) => {
  globalThis.location = { origin: 'http://127.0.0.1:5999' }
  t.after(() => {
    delete globalThis.location
  })
  const local = globalThis.fetch
  const now = Date.now()
  globalThis.fetch = async (url) => {
    const path = new URL(url).pathname
    if (path === '/api/listen/entry') {
      return Response.json({
        code: 0,
        data: {
          songPlayingInfo: {
            playingSongInfo: { songID: 4830342, songType: 0, songDuration: 205000, title: '十年' },
            playStatus: 1,
            songOffset: 42500,
            songStartTime: now - 60000,
          },
          songList: [],
          heartBeatInterval: 5,
        },
      })
    }
    return Response.json({ code: 0, data: {} })
  }
  t.after(() => {
    globalThis.fetch = local
  })
  await joinRoom('room-units')
  const state = useRoom.getState()
  assert.ok(Math.abs(state.offset - 42.5) < 0.01, 'millisecond songOffset converts to seconds')
  assert.ok(state.anchorAt >= now)
  assert.ok(expectedPosition() >= 42.5 && expectedPosition() < 43.5)
})

test('local playback actions report SongOper commands to the room', async (t) => {
  globalThis.location = { origin: 'http://127.0.0.1:5999' }
  t.after(() => {
    delete globalThis.location
  })
  const local = globalThis.fetch
  const oper = []
  globalThis.fetch = async (url, init) => {
    const path = new URL(url).pathname
    if (path === '/api/listen/entry') return Response.json({ code: 0, data: { songPlayingInfo: playingSongInfo() } })
    if (path === '/api/listen/songOper') {
      const body = JSON.parse(init.body)
      oper.push(body)
      const playStatus = body.cmd === 3 ? 0 : body.cmd === 2 ? 1 : playingSongInfo().playStatus
      return Response.json({ code: 0, data: { songPlayingInfo: { ...playingSongInfo(), playStatus } } })
    }
    return Response.json({ code: 0, data: {} })
  }
  t.after(() => {
    globalThis.fetch = local
  })
  await joinRoom('room-ops')
  reportAction({ type: 'pause' })
  await settle()
  assert.equal(oper.at(-1).cmd, 3)
  assert.equal(oper.at(-1).showID, 'room-ops')
  assert.equal(useRoom.getState().playingFlag, false)
  reportAction({ type: 'play' })
  await settle()
  assert.equal(oper.at(-1).cmd, 2)
  assert.equal(useRoom.getState().playingFlag, true)
  reportAction({ type: 'seek', position: 12.34 })
  await settle()
  assert.equal(oper.at(-1).cmd, 7)
  assert.equal(oper.at(-1).seekTime, 12340)
  reportAction({ type: 'song', song: song({ id: 777, mid: 'abc', title: '另一首' }) })
  await settle()
  assert.equal(oper.at(-1).cmd, 4)
  assert.deepEqual(oper.at(-1).songPlaying, { songID: 777, songType: 0 })
  reportAction({ type: 'mode', mode: '列表循環' })
  await settle()
  assert.equal(oper.at(-1).cmd, 6)
  assert.equal(oper.at(-1).playMode, 0)
})

async function sealedCookie(directory, extra = {}) {
  const { createRequire } = await import('node:module')
  const require = createRequire(import.meta.url)
  const base = require.resolve('@yakult-green-tea/qq-music-api/serverless').replace(/index\.js$/, '')
  const sealed = require(`${base}sealedSession.js`)
  const resolver = require(`${base}sealedResolver.js`)
  const secret = readFileSync(join(directory, 'key'), 'utf8')
  const credential = {
    musicid: '12345',
    str_musicid: '12345',
    musickey: 'k'.repeat(43),
    loginType: 6,
    ...extra,
  }
  const token = await sealed.sealToken(
    {
      v: 2,
      iat: Date.now(),
      exp: Date.now() + 86400000,
      born: Date.now(),
      cred: resolver.toSealedCredential(credential),
    },
    sealed.SEALED_AUTH_PURPOSE,
    secret,
  )
  return 'qqmusic_session=' + encodeURIComponent(token)
}

test('listen create, invite and resolve routes mirror the H5 invitation flow', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'moff-listen-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const server = await startServer({ port: 0, directory })
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const origin = `http://127.0.0.1:${server.address().port}`
  const cookie = await sealedCookie(directory, { encryptUin: 'ENC**' })
  const realFetch = globalThis.fetch
  const calls = []
  const agents = []
  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url))
    if (u.hostname === 'c6.y.qq.com') {
      agents.push(init?.headers?.['User-Agent'])
      return new Response(null, {
        status: 302,
        headers: {
          location:
            'https://i.y.qq.com/n2/m/share/listen_together/index.html?showid=SHOW-1&share_encrypt_uin=ENC%2A%2A&songid=560790447',
        },
      })
    }
    if (String(url).includes('musicu.fcg')) {
      const body = JSON.parse(init.body)
      calls.push(body)
      const method = body.req_0.method
      if (method === 'LongToShort') {
        return Response.json({
          code: 0,
          req_0: { code: 0, data: { shortUrl: 'https://c6.y.qq.com/base/fcgi-bin/u?__=abc' } },
        })
      }
      if (method === 'LightUGCRoomCreate') {
        return Response.json({
          code: 0,
          req_0: { code: 0, data: { entryInfo: { roomInfo: { showID: 'ROOM-NEW' }, users: [] } } },
        })
      }
      return Response.json({ code: 0, req_0: { code: 0, data: {} } })
    }
    return realFetch(url, init)
  }
  t.after(() => {
    globalThis.fetch = realFetch
  })
  const post = (path, body) =>
    fetch(origin + path, {
      method: 'POST',
      headers: { 'X-Moff': '1', 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(body),
    })

  // Pasted share text parses to the short URL, then the server follows the redirect with a desktop UA.
  const shared = await fetch(origin + '/api/listen/resolve', {
    method: 'POST',
    headers: { 'X-Moff': '1', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      text: '#QQ音乐# 快来跟我一起听《超主人公》 https://c6.y.qq.com/base/fcgi-bin/u?__=VFlR6QHOUAst @QQ音乐',
    }),
  })
  assert.equal(shared.status, 200)
  const sharedBody = await shared.json()
  assert.equal(sharedBody.data.showID, 'SHOW-1')
  assert.equal(sharedBody.data.fromEncryptedUin, 'ENC**')
  assert.match(agents[0], /Windows NT/)

  const long = await fetch(origin + '/api/listen/resolve', {
    method: 'POST',
    headers: { 'X-Moff': '1', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      text: 'https://i.y.qq.com/n2/m/share/listen_together/index.html?share_encrypt_uin=ENC%2A%2A&showid=LONG-1&songid=1',
    }),
  })
  assert.equal((await long.json()).data.showID, 'LONG-1')

  const foreign = await fetch(origin + '/api/listen/resolve', {
    method: 'POST',
    headers: { 'X-Moff': '1', 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: 'https://example.com/?showid=ROOM-1' }),
  })
  assert.equal(foreign.status, 400)

  // Create does not require showID; it forwards the H5 payload shape to LightUGCRoomCreate.
  const create = await post('/api/listen/create', {
    songInfos: [{ songID: 560790447, songType: 0, songIndex: 0 }],
    songPlaying: { songID: 560790447, songType: 0 },
    users: [],
    fromTag: 0,
  })
  assert.equal(create.status, 200)
  assert.equal((await create.json()).data.entryInfo.roomInfo.showID, 'ROOM-NEW')
  const createCall = calls.find((call) => call.req_0.method === 'LightUGCRoomCreate')
  assert.equal(createCall.req_0.module, 'music.lightUGCRoom.LightUGCRoomSvr')
  assert.equal(createCall.req_0.param.fromTag, 0)
  assert.deepEqual(createCall.req_0.param.songInfos, [{ songID: 560790447, songType: 0, songIndex: 0 }])

  // Invite builds the long invite URL, shortens it through LongToShort, and returns both.
  const invite = await post('/api/listen/invite', { showID: 'ROOM-NEW', songID: 560790447 })
  const inviteBody = await invite.json()
  assert.equal(invite.status, 200)
  assert.equal(inviteBody.data.url, 'https://c6.y.qq.com/base/fcgi-bin/u?__=abc')
  assert.match(inviteBody.data.longUrl, /share_encrypt_uin=ENC%2A%2A&showid=ROOM-NEW&songid=560790447/)
  const shortCall = calls.find((call) => call.req_0.method === 'LongToShort')
  assert.equal(shortCall.req_0.param.token, 'backdoor')
  assert.equal(shortCall.req_0.param.longUrl, inviteBody.data.longUrl)
})

test('createRoom sends the H5 payload shape, builds invite text, and closeRoom sends quit', async (t) => {
  globalThis.location = { origin: 'http://127.0.0.1:5999' }
  t.after(() => {
    delete globalThis.location
  })
  const local = globalThis.fetch
  const posts = []
  globalThis.fetch = async (url, init) => {
    const path = new URL(url).pathname
    if (path === '/api/listen/create') {
      posts.push({ path, body: JSON.parse(init.body) })
      return Response.json({
        code: 0,
        data: { entryInfo: { roomInfo: { showID: 'ROOM-9' }, users: [{ nick: 'me', encryptUin: 'ENC-9' }] } },
      })
    }
    if (path === '/api/listen/invite') {
      const body = JSON.parse(init.body)
      posts.push({ path, body })
      return Response.json({ code: 0, data: { url: 'https://c6.y.qq.com/base/fcgi-bin/u?__=xyz' } })
    }
    if (path === '/api/listen/quit') {
      posts.push({ path, body: JSON.parse(init.body) })
      return Response.json({ code: 0, data: {} })
    }
    if (path === '/api/listen/songOper') {
      const body = JSON.parse(init.body)
      posts.push({ path, body })
      return Response.json({
        code: 0,
        data: {
          songPlayingInfo: {
            playingSongInfo: { songID: 2, songType: 1, songDuration: 180000, title: 'B' },
            playStatus: 1,
            songOffset: body.cmd === 7 ? body.seekTime : 0,
            songStartTime: Date.now(),
          },
        },
      })
    }
    return Response.json({ code: 0, data: {} })
  }
  t.after(() => {
    globalThis.fetch = local
  })
  const tracks = [
    song({ id: 1, mid: 'a', title: 'A', interval: 200 }),
    song({ id: 2, mid: 'b', title: 'B', interval: 180 }),
  ]
  const ok = await createRoom({ songs: tracks, index: 1, position: 12.5, playing: true, mode: '列表循環' })
  assert.equal(ok, true)
  const createBody = posts.find((post) => post.path === '/api/listen/create').body
  assert.deepEqual(createBody.songInfos, [
    { songID: 1, songType: 0, songIndex: 0 },
    { songID: 2, songType: 0, songIndex: 1 },
  ])
  assert.equal(createBody.songPlaying.songID, 2)
  assert.equal(createBody.songPlaying.songIndex, 1)
  assert.equal(createBody.songPlaying.playStatus, 1)
  assert.equal(createBody.fromTag, 0)
  const state = useRoom.getState()
  assert.equal(state.room, 'ROOM-9')
  assert.equal(state.joined, true)
  assert.equal(state.owner, true)
  assert.equal(state.playing?.id, 2)
  assert.equal(state.queue.length, 2)

  const songOpers = posts.filter((post) => post.path === '/api/listen/songOper')
  assert.deepEqual(
    songOpers.map((post) => post.body),
    [
      { showID: 'ROOM-9', cmd: 2 },
      { showID: 'ROOM-9', cmd: 7, seekTime: 12500 },
    ],
  )
  assert.ok(Math.abs(useRoom.getState().offset - 12.5) < 0.01)

  const url = await inviteLink()
  assert.equal(url, 'https://c6.y.qq.com/base/fcgi-bin/u?__=xyz')
  assert.deepEqual(posts.find((post) => post.path === '/api/listen/invite').body, {
    showID: 'ROOM-9',
    songID: 2,
    encryptUin: 'ENC-9',
  })
  assert.equal(inviteShareText(), '#QQ音乐# 快来跟我一起听《B》 https://c6.y.qq.com/base/fcgi-bin/u?__=xyz @QQ音乐')

  await closeRoom()
  assert.deepEqual(posts.find((post) => post.path === '/api/listen/quit').body, { showID: 'ROOM-9' })
  assert.equal(useRoom.getState().joined, false)
  assert.equal(useRoom.getState().owner, false)
})

test('joinRoom resolves pasted share text through the server and parses share_encrypt_uin links directly', async (t) => {
  globalThis.location = { origin: 'http://127.0.0.1:5999' }
  t.after(() => {
    delete globalThis.location
  })
  const local = globalThis.fetch
  const resolves = []
  const entries = []
  globalThis.fetch = async (url, init) => {
    const path = new URL(url).pathname
    if (path === '/api/listen/resolve') {
      resolves.push(JSON.parse(init.body))
      return Response.json({ code: 0, data: { showID: 'SHOW-9', fromEncryptedUin: 'ENC**' } })
    }
    if (path === '/api/listen/entry') {
      entries.push(JSON.parse(init.body))
      return Response.json({ code: 0, data: {} })
    }
    return Response.json({ code: 0, data: {} })
  }
  t.after(() => {
    globalThis.fetch = local
  })
  await joinRoom('#QQ音乐# 快来跟我一起听《超主人公》 https://c6.y.qq.com/base/fcgi-bin/u?__=abc @QQ音乐')
  assert.equal(resolves.length, 1)
  assert.match(resolves[0].text, /c6\.y\.qq\.com\/base\/fcgi-bin\/u\?__=abc/)
  assert.deepEqual(entries.at(-1), { showID: 'SHOW-9', fromEncryptedUin: 'ENC**' })

  await joinRoom(
    'https://i.y.qq.com/n2/m/share/listen_together/index.html?ADTAG=cbshare&hosteuin=oink7enF7wCz7c%2A%2A&share_encrypt_uin=oink7enF7wCz7c%2A%2A&showid=LUGC002i2lKU4L5xxZ&songid=560790447',
  )
  assert.equal(resolves.length, 1, 'long invite links carry showid and need no redirect lookup')
  assert.deepEqual(entries.at(-1), {
    showID: 'LUGC002i2lKU4L5xxZ',
    fromEncryptedUin: 'oink7enF7wCz7c**',
  })
})

test('heartbeat songInfo payload updates playback, millisecond duration and members', async (t) => {
  globalThis.location = { origin: 'http://127.0.0.1:5999' }
  t.after(() => {
    delete globalThis.location
  })
  const local = globalThis.fetch
  const startTime = 1797765631618
  globalThis.fetch = async (url) => {
    const path = new URL(url).pathname
    if (path === '/api/listen/entry') {
      return Response.json({
        code: 0,
        data: {
          entryInfo: {
            roomInfo: { showID: 'ROOM-HB' },
            heartBeatInterval: 5,
            users: [{ encryptUin: 'me', nick: '狼牙' }],
          },
        },
      })
    }
    if (path === '/api/listen/heartbeat') {
      return Response.json({
        code: 0,
        data: {
          songInfo: {
            playingSongInfo: {
              songID: 560790447,
              songType: 1,
              songDuration: 180000,
              songIndex: 0,
              title: '超主人公',
            },
            playStatus: 0,
            songOffset: 0,
            songStartTime: startTime,
            songPlayVersion: 1,
          },
          songList: [{ songID: 560790447, songType: 1, songDuration: 180000, title: '超主人公' }],
          mediaVersion: 1,
          playMode: 0,
          users: [
            { encryptUin: 'me', nick: '狼牙' },
            { encryptUin: 'friend', nick: '朋友' },
          ],
        },
      })
    }
    return Response.json({ code: 0, data: {} })
  }
  t.after(() => {
    globalThis.fetch = local
  })
  await joinRoom('ROOM-HB')
  await settle()
  const state = useRoom.getState()
  assert.equal(state.playing?.id, 560790447)
  assert.equal(state.playing?.name, '超主人公')
  assert.equal(state.playing?.duration, 180, 'songDuration milliseconds convert to seconds')
  assert.equal(state.playingFlag, false)
  assert.equal(expectedPosition(), 0)
  assert.equal(state.members, 2)
  assert.equal(state.queue[0]?.id, 560790447)
  assert.equal(state.queue[0]?.name, '超主人公')
  assert.equal(state.queue[0]?.duration, 180)
})

test('listen routes reject malformed JSON and normalize invalid songID', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'moff-listen-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const server = await startServer({ port: 0, directory })
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const origin = `http://127.0.0.1:${server.address().port}`
  const cookie = await sealedCookie(directory, { encryptUin: 'ENC**' })
  const realFetch = globalThis.fetch
  let shortParam
  globalThis.fetch = async (url, init) => {
    if (String(url).includes('musicu.fcg')) {
      const body = JSON.parse(init.body)
      if (body.req_0.method === 'LongToShort') shortParam = body.req_0.param
      return Response.json({
        code: 0,
        req_0: { code: 0, data: { shortUrl: 'https://c6.y.qq.com/base/fcgi-bin/u?__=ok' } },
      })
    }
    return realFetch(url, init)
  }
  t.after(() => {
    globalThis.fetch = realFetch
  })

  const malformed = await fetch(origin + '/api/listen/resolve', {
    method: 'POST',
    headers: { 'X-Moff': '1', 'Content-Type': 'application/json' },
    body: '{',
  })
  assert.equal(malformed.status, 400)
  assert.equal((await malformed.json()).code, 400)

  const invite = await fetch(origin + '/api/listen/invite', {
    method: 'POST',
    headers: { 'X-Moff': '1', 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ showID: 'ROOM-1', songID: 'Infinity' }),
  })
  assert.equal(invite.status, 200)
  assert.match(shortParam.longUrl, /songid=0$/)
})

test('heartbeat login expiry stops polling and clears syncing', async (t) => {
  globalThis.location = { origin: 'http://127.0.0.1:5999' }
  t.after(() => {
    delete globalThis.location
  })
  const local = globalThis.fetch
  globalThis.fetch = async (url) => {
    const path = new URL(url).pathname
    if (path === '/api/listen/entry') {
      return Response.json({
        code: 0,
        data: { songPlayingInfo: { playingSongInfo: {}, playStatus: 0, songOffset: 0, songStartTime: 0 } },
      })
    }
    if (path === '/api/listen/heartbeat') {
      return Response.json({ code: 401, message: '登入狀態已失效，請重新登入' }, { status: 401 })
    }
    return Response.json({ code: 0, data: {} })
  }
  t.after(() => {
    globalThis.fetch = local
  })
  await joinRoom('ROOM-EXPIRED')
  await settle()
  const state = useRoom.getState()
  assert.equal(state.syncing, false)
  assert.equal(state.joined, false)
  assert.equal(state.needsLogin, true)
  assert.equal(state.error, '登入狀態已失效，請重新登入')
})

test('stale heartbeat response from a previous room is ignored', async (t) => {
  globalThis.location = { origin: 'http://127.0.0.1:5999' }
  t.after(() => {
    delete globalThis.location
  })
  const local = globalThis.fetch
  let resolveOldHeartbeat
  let markOldHeartbeatSent
  const oldHeartbeatSent = new Promise((resolve) => {
    markOldHeartbeatSent = resolve
  })
  const oldHeartbeat = new Promise((resolve) => {
    resolveOldHeartbeat = resolve
  })
  const roomInfo = (songID, title) => ({
    songPlayingInfo: {
      playingSongInfo: { songID, songType: 1, songDuration: 180000, title },
      playStatus: 0,
      songOffset: 0,
      songStartTime: Date.now(),
    },
  })
  globalThis.fetch = async (url, init) => {
    const path = new URL(url).pathname
    if (path === '/api/listen/entry') {
      const body = JSON.parse(init.body)
      return Response.json({
        code: 0,
        data: body.showID === 'room-A' ? roomInfo(100, 'A') : roomInfo(200, 'B'),
      })
    }
    if (path === '/api/listen/heartbeat') {
      const body = JSON.parse(init.body)
      if (body.showID === 'room-A') {
        markOldHeartbeatSent()
        return oldHeartbeat
      }
      return Response.json({ code: 0, data: {} })
    }
    return Response.json({ code: 0, data: {} })
  }
  t.after(() => {
    globalThis.fetch = local
  })
  await joinRoom('room-A')
  await oldHeartbeatSent
  await joinRoom('room-B')
  assert.equal(useRoom.getState().room, 'room-B')
  assert.equal(useRoom.getState().playing?.id, 200)
  resolveOldHeartbeat(Response.json({ code: 0, data: roomInfo(999, 'stale') }))
  await settle()
  assert.equal(useRoom.getState().room, 'room-B')
  assert.equal(useRoom.getState().playing?.id, 200)
})

function roomApi(t, handle) {
  globalThis.location = { origin: 'http://127.0.0.1:5999' }
  t.after(() => {
    delete globalThis.location
  })
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const response = await handle(url.pathname.split('/').at(-1), JSON.parse(init.body))
    return response instanceof Response ? response : Response.json({ code: 0, data: response ?? {} })
  })
}

test('creating a large mixed queue keeps the selected song inside the transmitted window', async (t) => {
  let payload
  roomApi(t, (action, body) => {
    if (action === 'create') {
      payload = body
      return { showID: 'large' }
    }
  })
  const songs = Array.from({ length: 1010 }, (_, index) => song({ id: index + 1, title: `Song ${index}` }))
  songs[1005].local = { src: 'file://local', lyric: '' }
  assert.equal(await createRoom({ songs, index: 1005 }), false)
  assert.equal(payload, undefined)
  assert.equal(await createRoom({ songs, index: 1008, playing: false }), true)
  assert.equal(payload.songInfos.length, 1000)
  assert.equal(payload.songInfos[payload.songPlaying.songIndex].songID, 1009)
  assert.ok(!payload.songInfos.some(({ songID }) => songID === 1006))
  assert.equal(useRoom.getState().queue[useRoom.getState().queueIndex].id, 1009)
})

test('an earlier heartbeat cannot rewind local controls, and drag seeks coalesce in order', async (t) => {
  const heartbeat = Promise.withResolvers()
  const first = Promise.withResolvers()
  const sent = []
  roomApi(t, (action, body) => {
    if (action === 'entry') return { songInfo: { ...playingSongInfo(), songStartTime: 0 } }
    if (action === 'heartbeat') return heartbeat.promise
    if (action === 'songOper') {
      sent.push(body)
      if (sent.length === 1) return first.promise
    }
  })
  await joinRoom('room')
  assert.ok(expectedPosition() >= 42.5 && expectedPosition() < 44)
  reportAction({ type: 'pause' }, 40)
  for (const position of [8, 10, 12.5]) reportAction({ type: 'seek', position })
  heartbeat.resolve({ songInfo: playingSongInfo() })
  await settle()
  assert.equal(useRoom.getState().playingFlag, false)
  assert.equal(expectedPosition(), 12.5)
  assert.deepEqual(
    sent.map((p) => p.cmd),
    [3],
  )
  first.resolve({ songPlayingInfo: playingSongInfo() })
  await settle()
  assert.deepEqual(
    sent.map((p) => p.cmd),
    [3, 7],
  )
  assert.equal(sent[1].seekTime, 12500)
  assert.equal(expectedPosition(), 12.5)
})

test('invite results cannot overwrite a newer song or a new visit to the same room', async (t) => {
  const stale = Promise.withResolvers()
  const oldAction = Promise.withResolvers()
  const requests = []
  roomApi(t, (action, body) => {
    if (action === 'entry')
      return {
        songInfo: playingSongInfo(),
        songList: [
          { songID: 4830342, title: '十年' },
          { songID: 2, title: '第二首' },
        ],
      }
    if (action === 'songOper') return oldAction.promise
    if (action === 'invite') {
      requests.push(body.songID)
      return requests.length === 1 ? stale.promise : { url: 'https://c6.y.qq.com/base/fcgi-bin/u?__=current' }
    }
  })
  await joinRoom('same')
  const one = inviteLink()
  const two = inviteLink()
  reportAction({ type: 'song', song: useRoom.getState().queue[1], index: 1 })
  assert.equal(useRoom.getState().queue.length, 2)
  assert.equal(useRoom.getState().queueIndex, 1)
  const current = await inviteLink()
  stale.resolve({ url: 'https://c6.y.qq.com/base/fcgi-bin/u?__=stale' })
  assert.deepEqual(await Promise.all([one, two]), ['', ''])
  assert.equal(useRoom.getState().invite, current)
  assert.deepEqual(requests, [4830342, 2])
  await closeRoom()
  await joinRoom('same')
  oldAction.resolve({ songInfo: playingSongInfo({ songID: 2 }) })
  await settle()
  assert.equal(useRoom.getState().playing.id, 4830342)
  assert.equal(useRoom.getState().invite, '')
})

test('a failed quit keeps the original room and permits retry', async (t) => {
  let attempts = 0
  roomApi(t, (action) => {
    if (action === 'quit' && ++attempts === 1) return Response.json({ message: '未能離開房間' }, { status: 502 })
  })
  await joinRoom('retry')
  await closeRoom()
  assert.equal(useRoom.getState().room, 'retry')
  assert.equal(useRoom.getState().error, '未能離開房間')
  await closeRoom()
  assert.equal(useRoom.getState().room, null)
  assert.equal(attempts, 2)
})

test('a denied track change restores the previous song without discarding the room queue', async (t) => {
  roomApi(t, (action) => {
    if (action === 'entry')
      return {
        songInfo: { ...playingSongInfo(), playStatus: 0 },
        songList: [
          { songID: 4830342, title: '十年' },
          { songID: 2, title: '第二首' },
        ],
      }
    if (action === 'songOper') return Response.json({ message: '房主已限制切歌' }, { status: 403 })
  })
  await joinRoom('denied')
  reportAction({ type: 'song', song: useRoom.getState().queue[1] })
  await settle()
  const state = useRoom.getState()
  assert.equal(state.playing.id, 4830342)
  assert.equal(state.queueIndex, 0)
  assert.equal(state.playingFlag, false)
  assert.equal(state.queue.length, 2)
  assert.equal(state.error, '房主已限制切歌')
})

test('simultaneous entry and creation send one request and reset invalidates an unfinished entry', async (t) => {
  const entry = Promise.withResolvers()
  const calls = []
  roomApi(t, (action) => {
    calls.push(action)
    if (action === 'entry') return entry.promise
  })
  const opening = joinRoom('first')
  await joinRoom('second')
  await createRoom({ songs: [song({ id: 77 })] })
  assert.deepEqual(calls, ['entry'])
  resetRoom()
  entry.resolve({ songInfo: playingSongInfo() })
  await opening
  assert.equal(useRoom.getState().joined, false)
  assert.equal(useRoom.getState().playing, null)
  assert.deepEqual(calls, ['entry'])
})

test('pause-only responses retain the current track and a partial room update cannot discard its details', async (t) => {
  let paused = false
  roomApi(t, (action) => {
    if (action === 'entry') return { songInfo: playingSongInfo({ mid: 'playing' }) }
    if (action === 'heartbeat' && paused) return { songInfo: { playStatus: 0, songOffset: 17500 } }
  })
  await joinRoom('partial')
  await settle()
  paused = true
  await refreshRoom()
  assert.equal(useRoom.getState().playing.mid, 'playing')
  assert.equal(useRoom.getState().playingFlag, false)
  assert.equal(expectedPosition(), 17.5)
})

test('HTTP 200 SongOper distinguishes success from business conflicts across QQ status formats', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'moff-listen-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const server = await startServer({ port: 0, directory })
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const cookie = await sealedCookie(directory)
  const local = globalThis.fetch
  const replies = [
    { code: 0, data: { retCode: 0, songPlayingInfo: playingSongInfo() } },
    { code: 0, data: { retCode: '0', songPlayingInfo: playingSongInfo() } },
    { code: 10003, data: {} },
    { code: 0, data: { retCode: 10003 } },
    { code: 0, data: { retCode: '10003' } },
  ]
  t.mock.method(globalThis, 'fetch', async () => Response.json({ code: 0, req_0: replies.shift() }))
  const operate = () =>
    local(`http://127.0.0.1:${server.address().port}/api/listen/songOper`, {
      method: 'POST',
      headers: { 'X-Moff': '1', 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ showID: 'room', cmd: 2 }),
    })
  for (const retCode of [0, '0']) {
    const response = await operate()
    assert.equal(response.status, 200, `retCode=${JSON.stringify(retCode)}`)
    assert.equal((await response.json()).data.songPlayingInfo.playStatus, 1)
  }
  for (const format of ['RPC code', 'numeric retCode', 'string retCode']) {
    const response = await operate()
    assert.equal(response.status, 409, format)
    const failure = await response.json()
    assert.equal(failure.code, 10003)
    assert.match(failure.message, /未接受/)
    assert.doesNotMatch(failure.message, /HTTP 200/)
  }
})

test('a minute paused at 0:58 resumes at 0:58 and fresh samples do not double count playback', async (t) => {
  const start = 1797945981000
  t.mock.timers.enable({ apis: ['Date'], now: start })
  let status = 0
  let version = 5
  let offset = 58000
  roomApi(t, (action, body) => {
    if (action === 'songOper') {
      status = body.cmd === 2 ? 1 : 0
      version++
    }
    return {
      songList: [{ songID: 4830342, title: '十年', songDuration: 205000 }],
      songInfo: {
        ...playingSongInfo(),
        songStartTime: start,
        songOffset: offset,
        playStatus: status,
        songPlayVersion: version,
      },
    }
  })
  await joinRoom('clock')
  await settle()
  t.mock.timers.tick(60000)
  assert.equal(expectedPosition(), 58)
  reportAction({ type: 'play' }, 58)
  await settle()
  assert.equal(expectedPosition(), 58)
  t.mock.timers.tick(1200)
  offset = 59200
  await refreshRoom()
  assert.equal(expectedPosition(), 59.2)
  reportAction({ type: 'pause' }, 59.2)
  await settle()
  status = 1
  offset = 119200
  version--
  await refreshRoom()
  assert.equal(useRoom.getState().playingFlag, false)
  assert.equal(expectedPosition(), 59.2)
  assert.equal(useRoom.getState().playing.duration, 205)
})

test('a background heartbeat keeps the rejected operation visible until the next successful control', async (t) => {
  const songList = [{ songID: 4830342 }, { songID: 2 }]
  let paused = false
  roomApi(t, (action, body) => {
    if (body.cmd === 4) return Response.json({ code: 10003, message: 'conflict' }, { status: 409 })
    if (body.cmd === 3) paused = true
    return { songList, songInfo: { ...playingSongInfo(), playStatus: paused ? 0 : 1 } }
  })
  await joinRoom('conflict')
  await settle()
  reportAction({ type: 'song', song: useRoom.getState().queue[1] })
  await settle()
  await refreshRoom()
  assert.equal(useRoom.getState().playing.id, 4830342)
  assert.match(useRoom.getState().error, /未接受這次操作/)
  reportAction({ type: 'pause' })
  await settle()
  assert.equal(useRoom.getState().playingFlag, false)
  assert.equal(useRoom.getState().error, '')
})

test('a guest loads the shared playlist, selects an indexed occurrence and recovers a concurrent advance', async (t) => {
  const commands = []
  let active = 0
  const titles = ['First', 'Second', 'First']
  const ids = [101, 102, 101]
  const info = () => playingSongInfo({ songID: ids[active], songIndex: active, title: titles[active], songType: 1 })
  roomApi(t, (action, body) => {
    if (action === 'entry') return { entryInfo: { heartBeatInterval: 30 } }
    if (action === 'heartbeat') return { songInfo: info(), mediaVersion: 8, users: [{ nick: 'Host' }] }
    commands.push(body)
    if (body.cmd === 0)
      return {
        roomMediaInfo: {
          songPlayingInfo: info(),
          playMode: 2,
          songRandomIndex: [0, 2, 1],
          mediaVersion: 8,
          songList: ids.map((songID, songIndex) => ({ songID, songIndex, songType: 1, title: titles[songIndex] })),
        },
      }
    active = 2
    return Response.json({ code: 10003, message: 'conflict' }, { status: 409 })
  })
  await joinRoom('guest')
  await settle()
  const room = useRoom.getState()
  assert.deepEqual(
    room.queue.map((s) => s.id),
    ids,
  )
  assert.equal(room.playMode, '隨機播放')
  assert.deepEqual(room.randomOrder, [0, 2, 1])
  reportAction({ type: 'song', song: room.queue[2], index: 2 })
  await settle()
  assert.deepEqual(
    commands.map((op) => op.cmd),
    [0, 4, 0],
  )
  assert.deepEqual(commands[1].songPlaying, { songID: 101, songType: 0, songIndex: 2 })
  assert.equal(useRoom.getState().queueIndex, 2)
  assert.equal(useRoom.getState().members, 1)
  assert.equal(useRoom.getState().joined, true)
})

test('catalog selections append to the versioned room list instead of selecting a nonexistent row', async (t) => {
  const commands = []
  roomApi(t, (action, body) => {
    if (action === 'entry')
      return { songInfo: playingSongInfo(), mediaVersion: 21, songList: [{ songID: 4830342, title: '十年' }] }
    if (action === 'songOper') {
      commands.push(body)
      return { songList: body.songList, mediaVersion: 22, songPlayingInfo: playingSongInfo(body.songPlaying) }
    }
  })
  await joinRoom('songs')
  await settle()
  reportAction({ type: 'song', song: song({ id: 7, mid: 'next', name: 'New' }) })
  await settle()
  assert.deepEqual(
    commands.map((item) => item.cmd),
    [1],
  )
  assert.equal(commands[0].mediaVersion, 21)
  assert.deepEqual(
    commands[0].songList.map((item) => item.songID),
    [4830342, 7],
  )
  assert.equal(useRoom.getState().mediaVersion, 22)
  assert.equal(useRoom.getState().queue[1].mid, 'next')
})

test('a stale selection is corrected once by ID after a reorder and resumes if QQ selected it paused', async (t) => {
  const commands = []
  const first = { songID: 4830342, title: '十年' }
  const second = { songID: 9, title: 'Other' }
  const reordered = [second, first]
  roomApi(t, (action, body) => {
    if (action === 'entry') return { songList: [first, second], mediaVersion: 1, songInfo: playingSongInfo() }
    if (action !== 'songOper') return {}
    commands.push(body)
    if (body.cmd === 0) return { songList: reordered, mediaVersion: 2, songPlayingInfo: playingSongInfo(first) }
    if (body.cmd === 4 && body.songPlaying.songIndex === 1) return Response.json({ code: 10003 }, { status: 409 })
    return { songPlayingInfo: { ...playingSongInfo(second), playStatus: body.cmd === 2 ? 1 : 0, songOffset: 0 } }
  })
  await joinRoom('reorder')
  await settle()
  reportAction({ type: 'song', song: useRoom.getState().queue[1], index: 1 })
  await settle()
  assert.deepEqual(
    commands.map((item) => item.cmd),
    [4, 0, 4, 2],
  )
  assert.equal(commands[2].songPlaying.songIndex, 0)
  assert.equal(useRoom.getState().playing.id, 9)
  assert.equal(useRoom.getState().playingFlag, true)
  assert.equal(useRoom.getState().queueIndex, 0)
})

test('room closure clears polling and membership without logging out', async (t) => {
  roomApi(t, (action) =>
    action === 'entry' ? { songInfo: playingSongInfo() } : Response.json({ code: 11001 }, { status: 410 }),
  )
  await joinRoom('closed')
  await settle()
  const state = useRoom.getState()
  assert.equal(state.joined, false)
  assert.equal(state.syncing, false)
  assert.equal(state.needsLogin, false)
  assert.match(state.error, /已結束/)
})
