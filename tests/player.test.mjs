import assert from 'node:assert/strict'
import test from 'node:test'
import { moveAt, removeAt, step } from '../src/queue.ts'
import { parseLyrics } from '../src/lyrics.ts'
import { playlist, song, time } from '../src/catalog.ts'

const q = { tracks: ['first', 'second', 'third'], index: 2, history: [], mode: '列表循環' }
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
  assert.deepEqual(lines.map(l => l.translatedLyric), ['甲', '', ''])
})
test('lyrics handle offset, repeated timestamps, translations and instrumental gaps', () => {
  const lines = parseLyrics('[offset:100]\n[00:01.25][00:05.500]a\n[00:03.0]\n[00:08]b', '[00:01.15]甲', 12)
  assert.deepEqual(lines.map(l => [l.startTime, l.endTime, l.translatedLyric]), [[1150,2900,'甲'],[5400,7900,''],[7900,12000,'']])
  assert.equal(time(3601.5), '60:01')
})
test('both QQ song encodings retain navigable album and artist identifiers', () => {
  const old = song({ songmid: 'a', songid: 1, songname: 'A', albummid: 'b', albumname: 'B', singer: [{ name: 'C', mid: 'c' }] })
  const modern = song({ track: { mid: 'a', id: 1, title: 'A', album: { mid: 'b', name: 'B' }, singer: [{ name: 'C', mid: 'c' }] } })
  assert.deepEqual(old, modern)
  assert.equal(old.album.mid, 'b')
  assert.equal(old.artists[0].mid, 'c')
  assert.equal(playlist({ tid: 13, dirId: 3, dirName: 'Demo' }, true).own, true)
  assert.equal(playlist({ tid: 14, dirId: 202, name: 'Other' }, true).own, false)
})
