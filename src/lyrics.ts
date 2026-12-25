import type { LyricLine } from '@applemusic-like-lyrics/core'
import { parseLrcLike, parseLys, parseQrc, parseYrc } from '@applemusic-like-lyrics/lyric'
import { TTMLParser, toAmllLyrics } from '@applemusic-like-lyrics/ttml'
import { api, text, type Song } from './catalog.ts'
import { lyric as neteaseLyric } from './netease.ts'

type TimedLine = { start: number; words: string }
export type LyricChoice = 'auto' | 'original' | number
export type LyricSheet = {
  lines: LyricLine[]
  plain: string
  source: 'AMLL' | 'QQ 音樂' | '網易雲音樂' | '本機'
  authors?: string
  choice: LyricChoice
}

// AMLL's word masks run on a 1x animation clock. Scale timestamps, not the audio clock.
export function displayLines(
  lines: LyricLine[],
  convert: (value: string) => string,
  rate: number,
  translation: boolean,
  romanization: boolean,
): LyricLine[] {
  const scale = (ms: number) => Math.round(ms / rate)
  return lines.map((line) => {
    // Resolve ambiguous characters in context, then restore the original syllable boundaries.
    const raw = line.words.map((w) => w.word).join('')
    const display = convert(raw)
    const chars = display !== raw && line.words.length > 1 ? Array.from(display) : null
    const aligned = chars && chars.length === Array.from(raw).length
    let cursor = 0
    const words = line.words.map((word) => {
      let value = word.word
      if (chars && aligned) {
        const end = cursor + Array.from(value).length
        value = chars.slice(cursor, end).join('')
        cursor = end
      } else if (display !== raw) value = line.words.length === 1 ? display : convert(value)
      if (rate === 1 && value === word.word && (romanization || !word.romanWord)) return word
      return {
        ...word,
        word: value,
        startTime: scale(word.startTime),
        endTime: scale(word.endTime),
        romanWord: romanization ? word.romanWord : '',
        ruby: word.ruby?.map((r) => ({ ...r, startTime: scale(r.startTime), endTime: scale(r.endTime) })),
      }
    })
    return {
      ...line,
      words,
      startTime: scale(line.startTime),
      endTime: scale(line.endTime),
      translatedLyric: translation ? convert(line.translatedLyric) : '',
      romanLyric: romanization ? line.romanLyric : '',
    }
  })
}

function validTime({ startTime, endTime }: { startTime: number; endTime: number }) {
  return Number.isSafeInteger(startTime) && startTime >= 0 && Number.isSafeInteger(endTime) && endTime >= startTime
}

function usable(line: LyricLine) {
  return (
    validTime(line) &&
    line.endTime > line.startTime &&
    line.words.some((word) => word.word.trim()) &&
    line.words.every((word) => validTime(word) && (!word.ruby || word.ruby.every(validTime)))
  )
}

type TimedSheet = Pick<LyricSheet, 'lines' | 'authors'>

function ttml(input: string): TimedSheet | undefined {
  if (!/<tt[\s>]/.test(input) || /<!DOCTYPE/i.test(input)) return
  const doc = new DOMParser().parseFromString(input, 'application/xml')
  if (doc.documentElement.localName !== 'tt' || doc.querySelector('parsererror')) return
  // AMLL requires an iTunes key even on ordinary TTML paragraphs.
  const namespace = 'http://music.apple.com/lyric-ttml-internal'
  let index = 0
  for (const paragraph of doc.getElementsByTagName('p')) {
    if (!paragraph.getAttributeNS(namespace, 'key'))
      paragraph.setAttributeNS(namespace, 'itunes:key', `moff-${++index}`)
  }
  // The upstream parser accepts seconds and clock times, but treats TTML milliseconds as zero.
  for (const element of doc.querySelectorAll('[begin$="ms"], [end$="ms"]')) {
    for (const key of ['begin', 'end']) {
      const value = element.getAttribute(key)
      if (value && /^\d+(?:\.\d+)?ms$/.test(value)) element.setAttribute(key, `${Number(value.slice(0, -2)) / 1000}s`)
    }
  }
  const result = TTMLParser.parse(input, { domParser: { parseFromString: () => doc } })
  const { lines } = toAmllLyrics(result, { translationLanguage: 'zh-Hans' })
  const valid = lines.filter(usable)
  if (valid.length) return { lines: valid, authors: result.metadata.authorNames?.join('、') }
}

function wordTimings(input: string, duration: number) {
  if (/<tt[\s>]/.test(input)) return ttml(input)?.lines ?? []
  let lines: LyricLine[]
  if (/^\s*\[\d+,\d+\]/m.test(input)) {
    const parse = /\(\d+,\d+,0\)/.test(input) ? parseYrc : parseQrc
    lines = parse(input)
  } else if (/^\s*\[\d+\].*\(\d+,\d+\)/m.test(input)) lines = parseLys(input)
  else if (/[\]>][^\r\n\[<]+[\[<]\d+:\d/.test(input)) lines = parseLrcLike(input).lines
  else return
  const offset = Number(input.match(/\[offset:\s*([+-]?\d+)\]/i)?.[1] || 0)
  for (const line of lines) {
    const end = duration > 0 ? Math.round(duration * 1000) : line.startTime - offset + 5000
    for (const part of [line, ...line.words]) {
      part.startTime = Math.max(0, part.startTime - offset)
      // An untimed last line in enhanced LRC ends at the parser's 999:59.999 sentinel.
      part.endTime = part.endTime === 59_999_999 ? end : Math.max(0, part.endTime - offset)
    }
  }
  return lines.filter(usable)
}

function timedLines(input: string) {
  const lines: TimedLine[] = []
  const offset = Number(input.match(/\[offset:\s*([+-]?\d+)\]/i)?.[1] || 0)
  const stamp = /\[(\d+):(\d{1,2})(?:[.:](\d+))?\]/g
  for (const line of input.split(/\r\n?|\n/)) {
    const words = text(line.replace(stamp, ''))
    for (const [, min, sec, ms] of line.matchAll(stamp)) {
      if (Number(sec) >= 60) continue
      const start = Number(min) * 60000 + Number(sec) * 1000 + Number((ms || '').padEnd(3, '0').slice(0, 3)) - offset
      if (Number.isSafeInteger(start)) lines.push({ start: Math.max(0, start), words })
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
  const timed = wordTimings(input, duration)
  const translations = auxiliaryLines(translation)
  if (timed?.length) {
    align(timed, translations, 'translatedLyric')
    align(timed, auxiliaryLines(romanization), 'romanLyric')
    return timed
  }
  const original = timed ? [] : timedLines(input)
  const lines = original.some((l) => l.words) ? original : translations
  const result: LyricLine[] = []
  for (const [index, { start: startTime, words }] of lines.entries()) {
    if (!words || (lines === translations && words === '//')) continue
    const endTime = Math.max(
      startTime + 1,
      lines[index + 1]?.start ??
        (Number.isFinite(duration) && duration > 0 ? Math.round(duration * 1000) : startTime + 5000),
    )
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

function uniqueStarts(lines: LyricLine[]) {
  const starts = new Map<string, number | null>()
  for (const line of lines) {
    if (line.isBG) continue
    const key = line.words
      .map((w) => w.word)
      .join('')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]/gu, '')
    if (key.length > 1) starts.set(key, starts.has(key) ? null : line.startTime)
  }
  return starts
}

// A title and artist can refer to several edits. Only shift a consistently aligned recording.
function alignRecording(lines: LyricLine[], original: LyricLine[]) {
  const reference = uniqueStarts(original)
  const offsets: number[] = []
  let first = Infinity
  let last = 0
  for (const [key, time] of uniqueStarts(lines)) {
    const target = reference.get(key)
    if (target == null || time == null) continue
    first = Math.min(first, time)
    last = Math.max(last, time)
    offsets.push(target - time)
  }
  const span = lines.at(-1)!.endTime - lines[0].startTime
  if (offsets.length < 3 || last - first < Math.max(15000, span / 2)) return false
  offsets.sort((a, b) => a - b)
  const shift = offsets[Math.floor(offsets.length / 2)]
  if (Math.abs(shift) > 5000 || offsets.some((offset) => Math.abs(offset - shift) > 750)) return false
  if (Math.abs(shift) < 100) return true
  function move(part: { startTime: number; endTime: number }) {
    part.startTime = Math.max(0, part.startTime + shift)
    part.endTime = Math.max(0, part.endTime + shift)
  }
  for (const line of lines) {
    move(line)
    for (const word of line.words) {
      move(word)
      word.ruby?.forEach(move)
    }
  }
  return lines.every(usable)
}

async function platformLyrics(track: Song, signal: AbortSignal, choice: LyricChoice): Promise<LyricSheet> {
  if (track.source === 'netease') {
    const { lrc, yrc, tlyric, romalrc } = await neteaseLyric(String(track.id), signal)
    signal.throwIfAborted()
    // Invalid YRC must not let a translation displace a usable original.
    const timed = yrc && wordTimings(yrc, track.duration)
    if (timed && timed.length) {
      align(timed, auxiliaryLines(tlyric), 'translatedLyric')
      align(timed, auxiliaryLines(romalrc), 'romanLyric')
      return { lines: timed, plain: '', source: '網易雲音樂', choice }
    }
    const lines = parseLyrics(lrc, tlyric, track.duration, romalrc)
    return { lines, plain: lines.length ? '' : text(lrc), source: '網易雲音樂', choice }
  }
  const { response } = await api('/getLyric', { songmid: track.mid, trans: 1 }, undefined, signal)
  const input = typeof response?.lyric === 'string' ? response.lyric : ''
  const lines = parseLyrics(input, response?.trans, track.duration, response?.roma)
  return { lines, plain: lines.length ? '' : text(input), source: 'QQ 音樂', choice }
}

export async function lyrics(
  track: Song,
  signal: AbortSignal,
  choice: LyricChoice = 'auto',
  onOriginal?: (sheet: LyricSheet) => void,
): Promise<LyricSheet> {
  signal.throwIfAborted()
  if (typeof choice === 'number' || (!track.local && choice === 'auto')) {
    const original = choice === 'auto' ? platformLyrics(track, signal, choice) : undefined
    let matching = true
    original?.then(
      (sheet) => {
        if (matching && !signal.aborted && (sheet.lines.length || sheet.plain)) onOriginal?.(sheet)
      },
      // Propagate the error only if we need the original below.
      () => undefined,
    )
    const params: Record<string, string | number> =
      typeof choice === 'number'
        ? { id: choice }
        : {
            mid: track.mid,
            ...(track.isrc && { isrc: track.isrc }),
            ...(track.artists?.[0]?.name && { title: track.name, artist: track.artists[0].name }),
          }
    if (track.local) params.source = 'local'
    else if (track.source === 'netease') params.source = 'netease'
    let sheet: TimedSheet | undefined
    let verifyTiming = false
    try {
      // Bound the whole automatic lookup, including mirrors and recording search.
      const lookup = choice === 'auto' ? AbortSignal.any([signal, AbortSignal.timeout(4000)]) : signal
      const data = await api('/lyrics/amll', params, undefined, lookup)
      signal.throwIfAborted()
      if (typeof data.ttml === 'string') sheet = ttml(data.ttml)
      verifyTiming = data.verifyTiming === true
    } catch (error) {
      signal.throwIfAborted()
      if (typeof choice === 'number') throw error
    } finally {
      matching = false
    }
    if (sheet && (choice !== 'auto' || sheet.lines.some((line) => !line.isBG && line.words.length > 1))) {
      const reference = verifyTiming ? await original : undefined
      signal.throwIfAborted()
      if (reference && !alignRecording(sheet.lines, reference.lines)) return reference
      if (!track.duration || sheet.lines.every((line) => line.endTime <= track.duration * 1000 + 2000)) {
        return { ...sheet, source: 'AMLL', plain: '', choice }
      }
    }
    if (original) return original
    throw new Error('這份歌詞沒有可用的時間軸，請選擇其他版本。')
  }
  if (track.local) {
    let plain = ''
    for (const file of track.local.sidecars ?? []) {
      if (file.size > 2 * 1024 * 1024) continue
      let input: string
      try {
        input = await file.text()
      } catch (error) {
        if (error instanceof DOMException) continue
        throw error
      }
      signal.throwIfAborted()
      if (/\.ttml$/i.test(file.name)) {
        const sheet = ttml(input)
        if (sheet) return { ...sheet, source: '本機', plain: '', choice }
        continue
      }
      const lines = parseLyrics(input, '', track.duration)
      if (lines.length) return { lines, source: '本機', plain: '', choice }
      if (/\.lrc$/i.test(file.name)) plain ||= text(input)
    }
    const input = track.local.lyric
    const lines = parseLyrics(input, '', track.duration)
    return { lines, plain: lines.length ? '' : plain || text(input), source: '本機', choice }
  }
  return platformLyrics(track, signal, choice)
}
