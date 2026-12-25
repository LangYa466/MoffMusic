import assert from 'node:assert/strict'
import test from 'node:test'
import { moveAt, removeAt, step } from '../src/queue.ts'
import { parseLyrics } from '../src/lyrics.ts'
import {
  favoriteRequest,
  LoginRequired,
  PlaybackUnavailable,
  playlist,
  song,
  songKey,
  stream,
  time,
} from '../src/catalog.ts'

test('mixed queues keep matching IDs separate without duplicating legacy QQ tracks', () => {
  const qq = song({ id: 7, mid: '42' })
  const netease = { id: 42, mid: '42', source: 'netease' }
  assert.equal(songKey(qq), songKey({ ...qq, source: 'qq' }))
  assert.notEqual(songKey(qq), songKey(netease))
  assert.throws(() => favoriteRequest({ ...netease, id: 7 }, true), /識別碼/)
})

test('playback distinguishes full streams, previews and provider-specific login errors', async (t) => {
  globalThis.location = { origin: 'http://localhost:5173' }
  t.after(() => {
    delete globalThis.location
  })
  const signal = new AbortController().signal
  const qq = song({ id: 7, mid: '42', mediaMid: 'file' })
  const netease = { id: 42, mid: '42', source: 'netease' }
  const calls = []
  const full = { url: '/full' }
  const trial = { url: '/trial', preview: true, durationMs: 30000 }
  const responses = [full, { url: trial.url, source: { quality: 'preview', trial } }, full]
  t.mock.method(globalThis, 'fetch', async (url) => {
    calls.push(url.pathname)
    if (url.pathname === '/api/netease/url') {
      assert.equal(url.searchParams.get('id'), '42')
      return calls.length === 4 ? Response.json(trial) : new Response(null, { status: 401 })
    }
    assert.equal(url.pathname, '/api/getMusicPlay/42')
    assert.equal(url.searchParams.get('mediaId'), 'file')
    assert.equal(url.searchParams.get('preview'), calls.length === 1 ? null : '1')
    return Response.json({ data: { playUrl: { 42: responses.shift() } } })
  })
  assert.deepEqual(await stream({ local: { src: 'blob:local' } }, signal, 'best'), { url: 'blob:local' })
  assert.deepEqual(await stream(qq, signal, 'best'), full)
  assert.deepEqual(await stream(qq, signal, 'best', true), trial)
  await assert.rejects(stream(qq, signal, 'best', true), PlaybackUnavailable)
  assert.deepEqual(await stream(netease, signal, 'best'), trial)
  await assert.rejects(
    stream(netease, signal, 'best'),
    (error) => error instanceof LoginRequired && error.source === 'netease',
  )
  assert.equal(calls.length, 5)
})

const q = { tracks: ['first', 'second', 'third'], index: 2, history: [], mode: '列表循環' }
test('favorite and unfavorite use the catalog write code for search, playlist and legacy songs', () => {
  for (const raw of [
    { id: 718475, mid: '0027oMO61wWi55', type: 1 },
    { id: 618541950, mid: '001Byfpa2ZHg5G', type: 13 },
    { songid: '102174489', songmid: '003S1hgM2asCye', songtype: 0 },
    { songId: 102174489, songMid: '003S1hgM2asCye' },
  ]) {
    for (const liked of [true, false]) {
      assert.deepEqual(favoriteRequest(song(raw), liked), {
        song: { id: Number(raw.id ?? raw.songid ?? raw.songId), mid: raw.mid ?? raw.songmid ?? raw.songMid, type: 0 },
        liked,
      })
    }
  }
})
test('favorite rejects local or incomplete song identities before a write', () => {
  for (const raw of [{ mid: 'abc' }, { id: 1 }, { id: 1, mid: '' }, { id: 0, mid: 'abc' }, { id: 4, mid: 'bad mid' }]) {
    assert.throws(() => favoriteRequest(song(raw), true), /識別碼/)
  }
  assert.throws(() => favoriteRequest({ ...song({ id: 4, mid: 'abc' }), local: {} }, false), /識別碼/)
})
test('wrapped QQ tracks preserve the distinct song and media IDs', () => {
  const t = song({
    Track: {
      mid: 'TrackMid',
      id: 42,
      file: { media_mid: 'FileMid' },
      singer: [{ singerMid: 'SingerMid', singerName: 'Artist' }],
    },
  })
  assert.equal(t.mediaMid, 'FileMid')
  assert.equal(t.artists[0].mid, 'SingerMid')
  assert.equal(favoriteRequest(t, true).song.mid, 'TrackMid')
})
test('queue boundaries, manual skips and single-track repeat', () => {
  assert.equal(step(q, 1, true).index, 0)
  assert.equal(step({ ...q, index: 0 }, -1).index, 2)
  assert.equal(step({ ...q, mode: '順序播放' }, 1, true), null)
  const single = { ...q, mode: '單曲循環' }
  assert.equal(step(single, 1, true).index, 2)
  assert.equal(step(single, 1).index, 0)
  assert.equal(step({ ...q, tracks: [] }, -1), null)
})
test('shuffle avoids immediate repeats and previous restores the last track', () => {
  const shuffled = { ...q, shuffle: true }
  const next = step(shuffled, 1)
  assert.notEqual(next.index, 2)
  assert.equal(step({ ...shuffled, ...next }, -1).index, 2)
  assert.equal(step({ ...shuffled, mode: '單曲循環' }, 1, true).index, 2)
  assert.notEqual(step({ ...shuffled, mode: '單曲循環' }, 1).index, 2)
})
test('deleting earlier songs preserves the current song and removing the last one empties the player', () => {
  const moved = removeAt(q, 1)
  assert.equal(moved.tracks[moved.index], 'third')
  assert.equal(removeAt({ ...q, tracks: ['only'], index: 0 }, 0).index, -1)
})
test('queue edits preserve both the current song and shuffle history with duplicate entries', () => {
  const before = { ...q, tracks: ['a', 'b', 'a', 'c'], history: [0, 1, 3] }
  const after = moveAt(before, 2, -1)
  assert.deepEqual(after.tracks, ['a', 'a', 'b', 'c'])
  assert.equal(after.index, 1)
  assert.deepEqual(after.history, [0, 2, 3])
  assert.deepEqual(removeAt(after, 0).history, [1, 2])
  assert.equal(moveAt(before, 0, -1), before)
  assert.equal(moveAt(before, 3, 1), before)
})
test('translation alignment accepts small timing drift but never reuses a translated line', () => {
  const lines = parseLyrics('[00:01.01]a\n[00:01.08]b\n[00:05]c', '[00:01.02]甲\n[00:05.30]乙')
  assert.deepEqual(
    lines.map((l) => l.translatedLyric),
    ['甲', '', ''],
  )
})
test('lyrics handle offset, repeated timestamps, translations and instrumental gaps', () => {
  const lines = parseLyrics('[offset:100]\n[00:01.25][00:05.500]a\n[00:03.0]\n[00:08]b', '[00:01.15]甲', 12)
  assert.deepEqual(
    lines.map((l) => [l.startTime, l.endTime, l.translatedLyric]),
    [
      [1150, 2900, '甲'],
      [5400, 7900, ''],
      [7900, 12000, ''],
    ],
  )
  assert.equal(time(3601.5), '60:01')
})
test('both QQ song encodings retain navigable album and artist identifiers', () => {
  const old = song({
    songmid: 'a',
    songid: 1,
    songname: 'A',
    albummid: 'b',
    albumname: 'B',
    singer: [{ name: 'C', mid: 'c' }],
  })
  const modern = song({
    track: { mid: 'a', id: 1, title: 'A', album: { mid: 'b', name: 'B' }, singer: [{ name: 'C', mid: 'c' }] },
  })
  assert.deepEqual(old, modern)
  assert.equal(old.album.mid, 'b')
  assert.equal(old.artists[0].mid, 'c')
  assert.equal(playlist({ tid: 13, dirId: 3, dirName: 'Demo' }, true).own, true)
  assert.equal(playlist({ tid: 14, dirId: 202, name: 'Other' }, true).own, false)
})
