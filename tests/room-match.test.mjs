import assert from 'node:assert/strict'
import test from 'node:test'
import { song } from '../src/catalog.ts'
import {
  cancelPlaylist,
  confirmPlaylist,
  createRoom,
  preparePlaylist,
  reportAction,
  resetRoom,
  useRoom,
} from '../src/listen.ts'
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
  const searches = []
  catalog(t, (url, init) => {
    if (url.pathname === '/api/search') {
      const keyword = url.searchParams.get('keyword')
      searches.push(keyword)
      if (keyword === 'Dawn June') return { items: [{ ...qq, id: 22, mid: 'qq22', title: 'Dawn' }] }
      return { items: [qq] }
    }
    if (url.pathname === '/api/listen/create') body = JSON.parse(init.body)
    return { code: 0, data: { showID: 'mixed' } }
  })
  const track = cloud(52)
  const songs = [song({ id: 52 }), track, cloud(53, 'Dawn'), cloud(54, 'Missing'), track]
  assert.equal(await createRoom({ songs, index: 4, playing: false }), true)
  assert.deepEqual(
    body.songInfos.map((s) => s.songID),
    [52, 21, 22, 21],
  )
  assert.equal(body.songPlaying.songIndex, 3)
  assert.equal(searches.filter((q) => q === 'Northern Lights June').length, 1)
  assert.equal(useRoom.getState().playlist.available, 4)
})

function enterRoom() {
  const queue = [song({ id: 7 }), song({ id: 8 })]
  useRoom.setState({ joined: true, syncing: true, room: 'A', mediaVersion: 2, queue, queueIndex: 0, playing: queue[0] })
  return queue
}

test('room creation skips an unavailable current recording without carrying its position to the next song', async (t) => {
  let payload
  catalog(t, (url, init) => {
    if (url.pathname === '/api/search') return { items: [qq] }
    if (url.pathname === '/api/listen/create') payload = JSON.parse(init.body)
    return { code: 0, data: { showID: 'next' } }
  })
  const songs = [song({ id: 7 }), cloud(72, 'Unknown'), cloud(73)]
  assert.equal(await createRoom({ songs, index: 1, position: 123, playing: false }), true)
  assert.equal(payload.songPlaying.songID, 21)
  assert.equal(payload.songPlaying.songIndex, 1)
  assert.equal(payload.songPlaying.songOffset, 0)
})

test('playlist replacement preserves input order despite late matches and resumes a paused room only after confirmation', async (t) => {
  const delayed = Promise.withResolvers()
  const writes = []
  catalog(t, (url, init) => {
    if (url.pathname === '/api/search')
      return url.searchParams.get('keyword') === 'Northern Lights June' ? delayed.promise : { items: [] }
    const body = JSON.parse(init.body)
    writes.push(body)
    return { code: 0, data: body.cmd === 1 ? { mediaVersion: 3, songList: body.songList } : {} }
  })
  const previous = enterRoom()
  const pending = preparePlaylist([cloud(80, 'Missing'), cloud(81), previous[1], cloud(81)], true)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(useRoom.getState().playlist.done, 2)
  delayed.resolve({ items: [qq] })
  await pending
  assert.equal(writes.length, 0)
  assert.equal(useRoom.getState().queue, previous)
  confirmPlaylist()
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(
    writes[0].songList.map((track) => track.songID),
    [21, 8, 21],
  )
  assert.deepEqual(writes[0].songList[writes[0].songPlaying.songIndex], writes[0].songPlaying)
  assert.equal(writes[0].mediaVersion, 2)
  assert.equal(writes.filter((body) => body.cmd === 1).length, 1)
  assert.ok(writes.some((body) => body.cmd === 2))
  assert.ok(writes.some((body) => body.cmd === 6 && body.playMode === 2))
  assert.equal(useRoom.getState().playingFlag, true)
})

test('unmatched, cancelled and superseded playlists leave the shared list alone', async (t) => {
  const delayed = Promise.withResolvers()
  const writes = []
  catalog(t, (url, init) => {
    if (url.pathname !== '/api/search') writes.push(init.body)
    return url.searchParams.get('keyword') === 'Delayed June' ? delayed.promise : { items: [qq] }
  })
  const original = enterRoom()
  await preparePlaylist([cloud(82, 'Unknown'), { ...original[0], local: {} }], false)
  confirmPlaylist()
  assert.match(useRoom.getState().playlist.message, /沒有.*一起聽/)
  const pending = preparePlaylist([cloud(83, 'Delayed')], false)
  cancelPlaylist()
  delayed.resolve({ items: [{ ...qq, title: 'Delayed' }] })
  await pending
  confirmPlaylist()
  assert.equal(useRoom.getState().queue, original)
  await preparePlaylist([cloud(84)], false)
  useRoom.setState({ queue: original.toReversed(), mediaVersion: 3 })
  confirmPlaylist()
  assert.match(useRoom.getState().playlist.message, /歌單已更新/)
  assert.deepEqual(writes, [])
  assert.equal(useRoom.getState().queue[0].id, 8)
})

test('a cancelled creation cannot submit a late playlist or interrupt a later creation', async (t) => {
  const pending = Promise.withResolvers()
  const creates = []
  catalog(t, (url, init) => {
    if (url.pathname === '/api/search') return pending.promise
    if (url.pathname === '/api/listen/create') creates.push(JSON.parse(init.body).songPlaying.songID)
    return { code: 0, data: { showID: 'other' } }
  })
  const first = createRoom({ songs: [cloud(91)] })
  cancelPlaylist()
  assert.equal(await createRoom({ songs: [song({ id: 11 })], playing: false }), true)
  pending.resolve({ items: [qq] })
  assert.equal(await first, false)
  assert.deepEqual(creates, [11])
})

test('a long title uses a valid QQ query but still requires the complete recording title', async (t) => {
  const prefix = 'Long '.repeat(11)
  const title = `${prefix}𠮷𠮷𠮷 mix`
  const calls = []
  catalog(t, (url) => {
    calls.push(url.searchParams.get('keyword'))
    return {
      items: [
        { ...qq, title: prefix.trim() },
        { ...qq, id: 22, mid: 'qq22', title },
      ],
    }
  })
  const queue = enterRoom()
  await preparePlaylist([cloud(96, title), queue[0]], false)
  assert.equal(calls.length, 1)
  assert.ok(calls[0].length <= 60 && title.startsWith(calls[0]) && calls[0].startsWith('Long '))
  assert.deepEqual(
    useRoom.getState().playlist.tracks.map((track) => track.id),
    [22, 7],
  )
})

test('a pause during a shuffled import supersedes autoplay but keeps the requested mode', async (t) => {
  const ack = Promise.withResolvers()
  const calls = []
  catalog(t, (_, init) => {
    const body = JSON.parse(init.body)
    calls.push(body)
    if (body.cmd === 1) return ack.promise
    return { code: 0 }
  })
  enterRoom()
  useRoom.setState({ playMode: '列表循環' })
  await preparePlaylist([song({ id: 12 }), song({ id: 13 })], true)
  confirmPlaylist()
  reportAction({ type: 'pause' }, 0.4)
  const chosen = calls[0].songPlaying
  ack.resolve({
    code: 0,
    data: {
      mediaVersion: 3,
      songList: calls[0].songList,
      playMode: 0,
      songInfo: { playingSongInfo: { ...chosen, songID: String(chosen.songID) }, playStatus: 0, songOffset: 0 },
    },
  })
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(
    calls.map((body) => body.cmd),
    [1, 3, 6],
  )
  assert.equal(calls[2].playMode, 2)
  assert.equal(useRoom.getState().playingFlag, false)
  assert.equal(useRoom.getState().playMode, '隨機播放')
  assert.equal(useRoom.getState().mediaVersion, 3)
})

test('a rejected mode change keeps the accepted playlist and actual transport state', async (t) => {
  const calls = []
  catalog(t, (_, init) => {
    const body = JSON.parse(init.body)
    calls.push(body.cmd)
    if (body.cmd === 1)
      return {
        code: 0,
        data: {
          songInfo: { playingSongInfo: body.songPlaying, playStatus: 0, songOffset: 0 },
          mediaVersion: 3,
          songList: body.songList,
          playMode: 0,
        },
      }
    if (body.cmd === 2) return { code: 0, data: { songPlayingInfo: { playStatus: 1, songOffset: 300 } } }
    return { code: 403, message: '不允許變更播放模式' }
  })
  enterRoom()
  useRoom.setState({ playMode: '列表循環' })
  await preparePlaylist([song({ id: 12 })], true)
  confirmPlaylist()
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(calls, [1, 2, 6])
  const state = useRoom.getState()
  assert.equal(state.playMode, '列表循環')
  assert.equal(state.playing.id, 12)
  assert.equal(state.queue[0].id, 12)
  assert.equal(state.mediaVersion, 3)
  assert.equal(state.playingFlag, true)
  assert.equal(state.offset, 0.3)
  assert.match(state.error, /不允許/)
})

test('a rejected playlist cannot survive a conflict snapshot containing only the old playing song', async (t) => {
  catalog(t, (_, init) =>
    JSON.parse(init.body).cmd === 1
      ? { code: 10003 }
      : {
          code: 0,
          data: { songInfo: { playingSongInfo: { songID: 7, songIndex: 0 }, playStatus: 1 } },
        },
  )
  const previous = enterRoom()
  await preparePlaylist([song({ id: 12 })], false)
  confirmPlaylist()
  await new Promise((resolve) => setImmediate(resolve))
  const state = useRoom.getState()
  assert.deepEqual(state.queue, previous)
  assert.equal(state.queueIndex, 0)
  assert.equal(state.playing.id, 7)
  assert.match(state.error, /未接受/)
})

test('a different accepted queue stops the follow-up controls and respects the server order', async (t) => {
  const calls = []
  catalog(t, (_, init) => {
    calls.push(JSON.parse(init.body).cmd)
    return {
      code: 0,
      data: {
        songInfo: { playingSongInfo: { songID: 12, songIndex: 0 }, playStatus: 0 },
        mediaVersion: 3,
        songList: [{ songID: 12 }, { songID: 41 }],
        playMode: 0,
      },
    }
  })
  enterRoom()
  await preparePlaylist([song({ id: 12 }), song({ id: 13 })], false)
  confirmPlaylist()
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(calls, [1])
  const state = useRoom.getState()
  assert.equal(state.playingFlag, false)
  assert.deepEqual(
    state.queue.map((song) => song.id),
    [12, 41],
  )
  assert.match(state.error, /重新同步/)
})

test('an edit arriving during bulk matching prevents even an obsolete preview', async (t) => {
  const response = Promise.withResolvers()
  catalog(t, () => response.promise)
  const original = enterRoom()
  const matching = preparePlaylist([cloud(98)], false)
  useRoom.setState({ mediaVersion: 3, queue: original.toReversed() })
  response.resolve({ items: [qq] })
  await matching
  const state = useRoom.getState()
  assert.equal(state.playlist.phase, 'failed')
  assert.match(state.playlist.message, /房間歌單已更新/)
  assert.equal(state.queue[0].id, 8)
})

test('an acknowledgement without an echoed list keeps the accepted queue version after a failed play', async (t) => {
  const calls = []
  catalog(t, (_, init) => {
    const body = JSON.parse(init.body)
    calls.push(body.cmd)
    if (body.cmd === 1)
      return {
        code: 0,
        data: {
          mediaVersion: '3',
          songList: [],
          playMode: 0,
          songInfo: { playingSongInfo: { songID: '12', songIndex: '0' }, playStatus: '0' },
        },
      }
    return { code: 403, message: '無法開始播放' }
  })
  enterRoom()
  await preparePlaylist([song({ id: 12 })], false)
  confirmPlaylist()
  await new Promise((resolve) => setImmediate(resolve))
  const state = useRoom.getState()
  assert.deepEqual(calls, [1, 2])
  assert.equal(state.queue[0].id, 12)
  assert.equal(state.queueIndex, 0)
  assert.equal(state.mediaVersion, 3)
  assert.equal(state.playingFlag, false)
  assert.match(state.error, /無法開始播放/)
})

test('a room closed while accepting a replacement receives no further controls', async (t) => {
  const calls = []
  catalog(t, (_, init) => {
    calls.push(JSON.parse(init.body).cmd)
    return { code: 0, data: { roomInfo: { closeTime: 1 } } }
  })
  enterRoom()
  await preparePlaylist([song({ id: 12 })], true)
  confirmPlaylist()
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(calls, [1])
  assert.equal(useRoom.getState().joined, false)
  assert.match(useRoom.getState().error, /已結束/)
})

test('room matching expires old recordings even when the app has stayed open', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1800000000000 })
  const track = cloud(97)
  let current = qq
  catalog(t, () => ({ items: [current] }))
  enterRoom()
  await preparePlaylist([track], false)
  assert.equal(useRoom.getState().playlist.tracks[0].id, 21)
  t.mock.timers.tick(7 * 24 * 60 * 60 * 1000)
  current = { ...qq, id: 22, mid: 'qq22' }
  await preparePlaylist([track], false)
  assert.equal(useRoom.getState().playlist.tracks[0].id, 22)
})

test('an unavailable catalog entry is skipped without dropping later songs', async (t) => {
  t.after(resetRoom)
  globalThis.location = { origin: 'http://localhost' }
  t.after(() => {
    delete globalThis.location
  })
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 422 }))
  const original = enterRoom()
  await preparePlaylist([cloud(901), original[0]], false)
  const { playlist, queue } = useRoom.getState()
  assert.equal(playlist.phase, 'preview')
  assert.deepEqual(playlist.tracks, [original[0]])
  assert.equal(queue, original)
})

test('a catalog outage does not replace a room with a partial list and allows a retry', async (t) => {
  let offline = true
  const posts = []
  catalog(t, (url, init) => {
    if (url.pathname === '/api/search') {
      if (offline) throw new TypeError('Offline')
      return { items: [qq] }
    }
    posts.push(JSON.parse(init.body))
    return { code: 10003 }
  })
  const queue = enterRoom()
  const mix = [queue[1], cloud(92)]
  await preparePlaylist(mix, false)
  confirmPlaylist()
  assert.equal(useRoom.getState().playlist.phase, 'failed')
  assert.deepEqual(posts, [])
  offline = false
  await preparePlaylist(mix, false)
  confirmPlaylist()
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(
    posts.map((body) => body.cmd),
    [1, 0],
  )
  assert.equal(useRoom.getState().queue, queue)
  assert.equal(useRoom.getState().playingFlag, false)
})

test('bulk searches stay bounded and stop on room reset even if the old catalog replies later', async (t) => {
  const delayed = Promise.withResolvers()
  const signals = []
  catalog(t, (url, init) => {
    signals.push(init.signal)
    return delayed.promise
  })
  enterRoom()
  const importing = preparePlaylist(
    Array.from({ length: 40 }, (_, i) => cloud(200 + i, `Song ${i}`)),
    false,
  )
  assert.ok(signals.length > 0 && signals.length <= 3)
  const count = signals.length
  resetRoom()
  enterRoom()
  delayed.resolve({ items: [] })
  await importing
  assert.ok(signals.every((signal) => signal.aborted))
  assert.equal(signals.length, count)
  assert.equal(useRoom.getState().playlist, null)
})

test('creating a room uses the current playback position after matching, not the position at click time', async (t) => {
  let payload
  catalog(t, (url, init) => {
    if (url.pathname === '/api/search') return { items: [qq] }
    if (url.pathname === '/api/listen/create') payload = JSON.parse(init.body)
    return { code: 0, data: { showID: 'late' } }
  })
  const songs = [cloud(95), song({ id: 96 })]
  const playback = () => ({ tracks: songs, index: 1, position: 37.5, playing: false })
  await createRoom({ songs, index: 0, position: 12, playing: true, playback })
  assert.equal(payload.songPlaying.songID, 96)
  assert.equal(payload.songPlaying.songOffset, 37500)
  assert.equal(payload.songPlaying.playStatus, 0)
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
