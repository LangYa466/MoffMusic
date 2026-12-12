import type { LyricLine } from '@applemusic-like-lyrics/core'
import { api, text, type Song } from './catalog.ts'

function timedLines(input: string) {
  const lines: { start: number; words: string }[] = []
  const offset = Number(input.match(/\[offset:([+-]?\d+)\]/i)?.[1] || 0)
  const stamp = /\[(\d+):(\d{1,2})(?:[.:](\d+))?\]/g
  for (const line of input.split(/\r?\n/)) {
    const words = text(line.replace(stamp, ''))
    for (const [, min, sec, ms] of line.matchAll(stamp)) {
      const start = Number(min) * 60000 + Number(sec) * 1000 + Number((ms || '').padEnd(3, '0').slice(0, 3)) - offset
      lines.push({ start: Math.max(0, start), words })
    }
  }
  return lines.sort((a, b) => a.start - b.start)
}

export function parseLyrics(input: string, translation = '', duration = 0): LyricLine[] {
  const lines = timedLines(input)
  const translations = timedLines(translation).filter(l => l.words)
  let cursor = 0
  const result: LyricLine[] = []
  for (const [index, { start: startTime, words }] of lines.entries()) {
    if (!words) continue
    while (cursor < translations.length && translations[cursor].start < startTime - 80) cursor++
    const translated = translations[cursor]
    const translatedLyric = translated && Math.abs(translated.start - startTime) <= 80 ? translations[cursor++].words : ''
    const endTime = Math.max(startTime + 1, lines[index + 1]?.start ?? (duration * 1000 || startTime + 5000))
    result.push({ startTime, endTime, words: [{ word: words, startTime, endTime }],
      translatedLyric, romanLyric: '', isBG: false, isDuet: false })
  }
  return result
}

export async function lyrics(track: Song, signal: AbortSignal) {
  let input = track.local?.lyric || ''
  let translation = ''
  if (!track.local) {
    const { response } = await api('/getLyric', { songmid: track.mid, trans: 1 }, undefined, signal)
    input = response?.lyric || ''
    translation = response?.trans || ''
    if (translation && translation.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(translation)) {
      translation = new TextDecoder().decode(Uint8Array.from(atob(translation), c => c.charCodeAt(0)))
    }
  }
  const lines = parseLyrics(input, translation, track.duration)
  return { lines, plain: lines.length ? '' : text(input) }
}
