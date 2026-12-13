import assert from 'node:assert/strict'
import test from 'node:test'
import { parseLyrics } from '../src/lyrics.ts'

test('QQ translation placeholders preserve the positions of rounded lines', () => {
  const translation = Buffer.from('[00:01]//\n[00:05]重複').toString('base64')
  const lines = parseLyrics('[00:01.4]a\n[00:03]\n[00:05.4]b', translation, 8, '[00:05.4]bee')
  assert.deepEqual(
    lines.map((l) => [l.endTime, l.translatedLyric, l.romanLyric]),
    [
      [3000, '', ''],
      [8000, '重複', 'bee'],
    ],
  )
})

test('a partial translation uses the closest timestamp only once', () => {
  const lines = parseLyrics('[00:01]a\n[00:01.05]b\n[00:03]c', '[00:01.05]乙')
  assert.deepEqual(
    lines.map((l) => l.translatedLyric),
    ['', '乙', ''],
  )
})

test('blank and unrelated translations do not shift the remaining lines', () => {
  const lines = parseLyrics('[00:01]a\n[00:03]b', '[00:01]\n[00:03]乙\n[00:08]丙')
  assert.deepEqual(
    lines.map((l) => l.translatedLyric),
    ['', '乙'],
  )
})

test('a translation can stand alone without displaying provider placeholders', () => {
  const lines = parseLyrics('', '[00:01]你好\n[00:02]//', 5)
  assert.deepEqual(
    lines.map((l) => [l.words[0].word, l.endTime, l.translatedLyric]),
    [['你好', 2000, '']],
  )
})

test('invalid auxiliary data cannot hide the original lyric', () => {
  const lines = parseLyrics('[00:02]a', { invalid: true }, 4, 'YWJ==')
  assert.equal(lines[0].words[0].word, 'a')
  assert.equal(lines[0].romanLyric, '')
})
