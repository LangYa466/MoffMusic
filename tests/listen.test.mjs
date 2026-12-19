import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { startServer } from '../server.mjs'
import { song } from '../src/catalog.ts'

const playingSongInfo = (over = {}) => ({
  playingSongInfo: {
    songID: 4830342,
    songType: 0,
    songDuration: 205,
    title: '十年',
    ...over,
  },
  playStatus: 1,
  songOffset: 42.5,
  songStartTime: 1,
  songPlayVersion: 3,
  ...(over.songPlayingInfo ? {} : {}),
})

test('room playback resolves the numeric songID into a playable mid', async (t) => {
  globalThis.location = { origin: 'http://127.0.0.1:5999' }
  t.after(() => {
    delete globalThis.location
  })
  const local = globalThis.fetch
  const ids = []
  globalThis.fetch = async (url) => {
    const path = new URL(url).pathname
    if (path.startsWith('/api/getSongInfo')) {
      ids.push(path)
      return Response.json({
        response: {
          songinfo: { data: { track_info: { mid: '001OyHbk2MSIi4', name: '十年', interval: 205, id: 4830342 } } },
        },
      })
    }
    if (path.startsWith('/api/listen/')) return Response.json({ code: 0, data: { songPlayingInfo: playingSongInfo() } })
    return local(url)
  }
  t.after(() => {
    globalThis.fetch = local
  })
  const { useRoom, joinRoom, expectedPosition, roomQueue } = await import('../src/listen.ts')
  await joinRoom('room-42')
  const state = useRoom.getState()
  assert.equal(state.joined, true)
  assert.equal(state.room, 'room-42')
  assert.equal(state.playing?.id, 4830342)
  assert.equal(state.playingFlag, true)
  assert.ok(Math.abs(state.offset - 42.5) < 1)
  // anchor arithmetic: position advances from the server offset while the host plays
  assert.ok(expectedPosition() >= 42.5)
  // queued songs map through the shared song() mapper
  assert.equal(roomQueue({ songList: [{ mid: 'abc', songname: '排隊歌', interval: 180 }] })[0]?.mid, 'abc')
  assert.deepEqual(song({ id: 1, title: 'x' }).mid, undefined)
  assert.equal(ids.length, 0, 'mid lookup happens lazily at playback, not on room state')
  const { leaveRoom } = await import('../src/listen.ts')
  leaveRoom()
  useRoom.setState({ room: null, joined: false, playing: null })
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
  const { joinRoom, leaveRoom, useRoom } = await import('../src/listen.ts')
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
  leaveRoom()
  useRoom.setState({ room: null, joined: false, error: '' })
})
