import type { LyricLine } from '@applemusic-like-lyrics/core'
import { api, text, type Song } from './catalog.ts'

type TimedLine = { start: number; words: string }

function timedLines(input: string) {
  const lines: TimedLine[] = []
  const offset = Number(input.match(/\[offset:([+-]?\d+)\]/i)?.[1] || 0)
  const stamp = /\[(\d+):(\d{1,2})(?:[.:](\d+))?\]/g
  for (const line of input.split(/\r\n?|\n/)) {
    const words = text(line.replace(stamp, ''))
    for (const [, min, sec, ms] of line.matchAll(stamp)) {
      if (Number(sec) >= 60) continue
      const start = Number(min) * 60000 + Number(sec) * 1000 + Number((ms || '').padEnd(3, '0').slice(0, 3)) - offset
      lines.push({ start: Math.max(0, start), words })
    }
  }
  return lines.sort((a, b) => a.start - b.start)
}

// /getLyric decodes the original only. Auxiliary LRC can still be base64 UTF-8.
function auxiliaryLines(value: unknown) {
  if (typeof value !== 'string' || !value) return []
  if (value.includes('[')) return timedLines(value)
  let decoded: string
  try {
    const bytes = Uint8Array.from(atob(value), (c) => c.charCodeAt(0))
    decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch (error) {
    if (error instanceof TypeError || (error instanceof DOMException && error.name === 'InvalidCharacterError'))
      return []
    throw error
  }
  return timedLines(decoded)
}

function align(lines: LyricLine[], auxiliary: TimedLine[], field: 'translatedLyric' | 'romanLyric') {
  if (!auxiliary.length) return
  const entries = auxiliary.filter((l) => l.words)
  // Only allow rounding drift when the whole stream agrees in order and timing.
  const ordered =
    entries.length === lines.length && entries.every((entry, i) => Math.abs(entry.start - lines[i].startTime) <= 500)
  let cursor = 0
  for (const [index, line] of lines.entries()) {
    if (!ordered) {
      while (cursor < entries.length && entries[cursor].start < line.startTime - 80) cursor++
      if (cursor === entries.length) break
      let distance = Math.abs(entries[cursor].start - line.startTime)
      while (cursor + 1 < entries.length) {
        const candidate = Math.abs(entries[cursor + 1].start - line.startTime)
        if (candidate >= distance) break
        distance = candidate
        cursor++
      }
      const next = lines[index + 1]
      if (distance > 80 || (next && Math.abs(entries[cursor].start - next.startTime) < distance)) continue
    }
    const { words } = entries[cursor++]
    if (words !== '//') line[field] = words
  }
}

export function parseLyrics(
  input: string,
  translation: unknown = '',
  duration = 0,
  romanization: unknown = '',
): LyricLine[] {
  const original = timedLines(input)
  const translations = auxiliaryLines(translation)
  const lines = original.some((l) => l.words) ? original : translations
  const result: LyricLine[] = []
  for (const [index, { start: startTime, words }] of lines.entries()) {
    if (!words || (lines === translations && words === '//')) continue
    const endTime = Math.max(startTime + 1, lines[index + 1]?.start ?? (duration * 1000 || startTime + 5000))
    result.push({
      startTime,
      endTime,
      words: [{ word: words, startTime, endTime }],
      translatedLyric: '',
      romanLyric: '',
      isBG: false,
      isDuet: false,
    })
  }
  if (lines === original) {
    align(result, translations, 'translatedLyric')
    align(result, auxiliaryLines(romanization), 'romanLyric')
  }
  return result
}

export async function lyrics(track: Song, signal: AbortSignal) {
  let input = track.local?.lyric || ''
  let translation, romanization
  if (!track.local) {
    const { response } = await api('/getLyric', { songmid: track.mid, trans: 1 }, undefined, signal)
    input = typeof response?.lyric === 'string' ? response.lyric : ''
    translation = response?.trans
    romanization = response?.roma
  }
  const lines = parseLyrics(input, translation, track.duration, romanization)
  return { lines, plain: lines.length ? '' : text(input) }
}
