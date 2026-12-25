import assert from 'node:assert/strict'
import test from 'node:test'
import { song } from '../src/catalog.ts'
import { createRoom, reportAction, resetRoom, useRoom } from '../src/listen.ts'
import { matchTrack } from '../src/room-match.ts'
import { neteaseSong } from '../src/netease.ts'

function cloud(id, name = 'Northern Lights') {
  return neteaseSong({ id, name, dt: 184000, ar: [{ name: 'June' }], al: { name: 'Sky' } })
}
const qq = { id: 21, mid: 'qq21', title: 'Northern Lights', singer: [{ name: 'June' }], interval: 184 }

function catalog(t, handle) {
  globalThis.location = { origin: 'http://localhost' }
  t.after(() => {
    resetRoom()
    delete globalThis.location
  })
  t.mock.method(globalThis, 'fetch', async (url, init) => Response.json(await handle(url, init)))
}

test('rejects partial titles, alternate recordings, artist substrings, missing credits and mismatched durations', async (t) => {
  catalog(t, () => ({
    items: [
      { ...qq, title: 'Lights' },
      { ...qq, title: 'Northern Lights (Live)' },
      { ...qq, subtitle: '伴奏' },
      { ...qq, singer: [{ name: 'Juneau' }] },
      { ...qq, singer: [] },
      { ...qq, interval: 194 },
      { ...qq, interval: 0 },
    ],
  }))
  assert.equal(await matchTrack(cloud(1), 'qq'), undefined)
})

test('declines ambiguous recordings unless the album identifies one, and keeps equal numeric IDs separate', async (t) => {
  const alternate = { ...qq, id: 22, mid: 'other', album: { name: 'Another' } }
  const paths = []
  catalog(t, (url) => {
    paths.push(url.pathname)
    if (url.pathname === '/api/netease/search')
      return { items: [{ id: 77, name: qq.title, artists: qq.singer, duration: 184000 }] }
    return { items: [alternate, paths.length === 1 ? qq : { ...qq, album: { name: 'SKY' } }] }
  })
  const track = cloud(21, 'Ｎorthern Lights')
  assert.equal(await matchTrack(track, 'qq'), undefined)
  const matched = await matchTrack(track, 'qq')
  assert.equal(matched.mid, 'qq21')
  assert.equal(matched.source, 'qq')
  assert.equal((await matchTrack(song(qq), 'netease')).mid, '77')
  assert.deepEqual(paths, ['/api/search', '/api/search', '/api/netease/search'])
  await assert.rejects(matchTrack(track, 'qq', AbortSignal.abort()), { name: 'AbortError' })
  assert.equal(await matchTrack({ ...track, local: { src: 'file:///local' } }, 'qq'), undefined)
})

test('creating a room sends only QQ IDs and preserves the selected occurrence', async (t) => {
  let body
  catalog(t, (url, init) => {
    if (url.pathname === '/api/search') return { items: [qq] }
    if (url.pathname === '/api/listen/create') body = JSON.parse(init.body)
    return { code: 0, data: { showID: 'mixed' } }
  })
  const track = cloud(52)
  const songs = [song({ id: 52 }), track, cloud(53), track]
  assert.equal(await createRoom({ songs, index: 3, playing: false }), true)
  assert.deepEqual(
    body.songInfos.map((s) => s.songID),
    [52, 21, 21],
  )
  assert.equal(body.songPlaying.songIndex, 2)
})

test('a late match cannot undo a subsequent room selection or restore a stale queue', async (t) => {
  const pending = Promise.withResolvers()
  const requests = []
  const signals = []
  catalog(t, (url, init) => {
    if (url.pathname === '/api/search') {
      signals.push(init.signal)
      return pending.promise
    }
    requests.push(JSON.parse(init.body))
    return { code: 0 }
  })
  const queue = [song({ id: 7 }), song({ id: 8 })]
  useRoom.setState({ joined: true, syncing: true, room: 'A', mediaVersion: 2, queue, queueIndex: 0, playing: queue[0] })
  reportAction({ type: 'queue', tracks: [...queue, cloud(63)], index: 0 })
  reportAction({ type: 'song', song: cloud(64) })
  reportAction({ type: 'song', song: queue[1], index: 1 })
  pending.resolve({ items: [qq] })
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(
    signals.map((signal) => signal.aborted),
    [true, true],
  )
  assert.deepEqual(
    requests.map((r) => r.songPlaying.songID),
    [8],
  )
  assert.equal(useRoom.getState().playing.id, 8)
})

test('a remote reorder during matching wins over the local queue snapshot', async (t) => {
  const pending = Promise.withResolvers()
  const paths = []
  catalog(t, (url) => {
    paths.push(url.pathname)
    return pending.promise
  })
  const queue = [song({ id: 7 }), song({ id: 8 }), song({ id: 9 })]
  useRoom.setState({ joined: true, syncing: true, room: 'B', mediaVersion: 2, queue, queueIndex: 0, playing: queue[0] })
  reportAction({ type: 'queue', tracks: [...queue, cloud(65)], index: 0 })
  useRoom.setState({ queue: [queue[0], queue[2], queue[1]], mediaVersion: 3 })
  pending.resolve({ items: [qq] })
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(paths, ['/api/search'])
  assert.deepEqual(
    useRoom.getState().queue.map((item) => item.id),
    [7, 9, 8],
  )
  assert.match(useRoom.getState().error, /重新選歌/)
})
