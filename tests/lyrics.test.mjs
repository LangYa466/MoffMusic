import assert from 'node:assert/strict'
import test from 'node:test'
import { displayLines, lyrics, parseLyrics } from '../src/lyrics.ts'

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

test('invalid cue times cannot break valid lines and a final unbounded cue follows the offset', () => {
  const plain = parseLyrics(`[${'9'.repeat(350)}:00]invalid\n[00:04]valid`, '', Infinity)
  assert.deepEqual(
    plain.map((line) => [line.startTime, line.endTime]),
    [[4000, 9000]],
  )
  const enhanced = parseLyrics('[offset:250]\n[00:01]A[00:02]B[00:03]\n[00:04]C')
  assert.deepEqual(
    enhanced.map((line) => [line.startTime, line.endTime]),
    [
      [750, 2750],
      [3750, 8750],
    ],
  )
})

test('word formats retain syllables, pauses, offsets and translations without inferring word timing from plain LRC', () => {
  for (const input of [
    '[1000,1500]甲(1000,300)乙(1600,900)',
    '[offset: 300]\n[1300,1500]甲(1300,300)乙(1900,900)',
    '[offset:-200]\n[800,1500](800,300,0)甲(1400,900,0)乙',
    '[1000,1500](1000,300,0)甲(1600,900,0)乙',
    '[0]甲(1000,300)乙(1600,900)',
    '[00:01.00]<00:01.00>甲<00:01.30><00:01.60>乙<00:02.50>',
    '[offset:300]\n[00:01.30]甲[00:01.60][00:01.90]乙[00:02.80]',
  ]) {
    const [line] = parseLyrics(input, '[00:01]AB', 20)
    assert.deepEqual(
      line.words.map((w) => [w.word, w.startTime, w.endTime]),
      [
        ['甲', 1000, 1300],
        ['乙', 1600, 2500],
      ],
      input,
    )
    assert.equal(line.translatedLyric, 'AB')
  }
  assert.deepEqual(parseLyrics('[00:01]甲乙', '', 3)[0].words, [{ word: '甲乙', startTime: 1000, endTime: 3000 }])
})

test('conversion sees adjacent syllables and preserves Unicode boundaries and source times across playback speeds', () => {
  const lines = parseLyrics('[1200,1800]头(1200,500)发(1700,500)𠮷(2200,800)')
  lines[0].words[0].romanWord = 'tou'
  lines[0].translatedLyric = '软件'
  lines[0].romanLyric = 'test'
  const convert = (text) => text.replace('头发', '頭髮').replace('软件', '軟件')
  const [display] = displayLines(lines, convert, 2, true, false)
  assert.deepEqual(
    display.words.map((w) => [w.word, w.startTime, w.endTime]),
    [
      ['頭', 600, 850],
      ['髮', 850, 1100],
      ['𠮷', 1100, 1500],
    ],
  )
  assert.equal(display.translatedLyric, '軟件')
  assert.equal(display.romanLyric, '')
  assert.equal(display.words[0].romanWord, '')
  const [original] = displayLines(lines, (s) => s, 1, false, true)
  assert.equal(original.words[0].romanWord, 'tou')
  assert.equal(original.words[1].word, '发')
  assert.equal(original.translatedLyric, '')
  assert.equal(original.endTime, 3000)
})

test('local lyrics stay offline even when the first sidecar is unusable', async (t) => {
  const network = t.mock.method(globalThis, 'fetch', () => {
    throw new Error('unexpected request')
  })
  const local = { lyric: 'embedded', sidecars: [new File(['invalid'], 'a.ttml'), new File(['[00:01]local'], 'a.lrc')] }
  const sheet = await lyrics({ mid: 'blob:local', local }, new AbortController().signal)
  assert.equal(sheet.lines[0].words[0].word, 'local')
  assert.equal(network.mock.callCount(), 0)
})

test('NetEase keeps LRC when YRC and AMLL fail and skips third parties in original-only mode', async (t) => {
  globalThis.location = { origin: 'http://localhost:5173' }
  t.after(() => {
    delete globalThis.location
  })
  const track = { source: 'netease', id: 42, mid: '42', duration: 5 }
  const signal = new AbortController().signal
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url) => {
    requests.push(url.pathname + url.search)
    if (url.pathname === '/api/lyrics/amll') return new Response(null, { status: 404 })
    return Response.json({
      yrc: 'invalid',
      lrc: '[00:01]original',
      tlyric: '[00:01]translated',
      romalrc: '[00:01]roman',
    })
  })
  for (const choice of ['auto', 'original']) {
    const sheet = await lyrics(track, signal, choice)
    assert.equal(sheet.source, '網易雲音樂')
    const [line] = sheet.lines
    assert.equal(line.words[0].word, 'original')
    assert.equal(line.translatedLyric, 'translated')
    assert.equal(line.romanLyric, 'roman')
  }
  await assert.rejects(lyrics(track, signal, 11), /已下架/)
  assert.deepEqual(requests, [
    '/api/netease/lyric?id=42',
    '/api/lyrics/amll?mid=42&source=netease',
    '/api/netease/lyric?id=42',
    '/api/lyrics/amll?id=11&source=netease',
  ])
})

test('a slow AMLL lookup does not block NetEase YRC, translation or romanization', async (t) => {
  globalThis.location = { origin: 'http://localhost:5173' }
  t.after(() => {
    delete globalThis.location
  })
  const pending = Promise.withResolvers()
  const preview = Promise.withResolvers()
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url.pathname === '/api/lyrics/amll') return pending.promise
    return Response.json({ yrc: '[1000,1500](1000,300,0)甲(1600,900,0)乙', tlyric: '[00:01]AB', romalrc: '[00:01]abc' })
  })
  const lookup = lyrics({ source: 'netease', mid: '9', id: 9, duration: 3 }, t.signal, 'auto', preview.resolve)
  const first = await preview.promise
  pending.resolve(Response.json({ ttml: null }))
  assert.equal(await lookup, first)
  assert.deepEqual(
    first.lines[0].words.map((w) => w.startTime),
    [1000, 1600],
  )
  assert.equal(first.lines[0].translatedLyric, 'AB')
  assert.equal(first.lines[0].romanLyric, 'abc')
})

test('missing or malformed AMLL data reuses the original and a track change suppresses late previews', async (t) => {
  globalThis.location = { origin: 'http://localhost:5173' }
  t.after(() => {
    delete globalThis.location
  })
  const track = { mid: 'TrackMid', mediaMid: 'FileMid', duration: 5 }
  let fallback = 0
  const request = new AbortController()
  const attempts = [null, 'malformed']
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url.pathname === '/api/lyrics/amll') {
      assert.equal(url.searchParams.get('mid'), 'TrackMid')
      if (!attempts.length) request.abort()
      return Response.json({ ttml: attempts.shift() })
    }
    assert.equal(url.pathname, '/api/getLyric')
    fallback++
    return Response.json({ response: { lyric: '[00:00]local fallback', trans: '[00:00]翻譯' } })
  })
  for (let i = 0; i < 2; i++) {
    const sheet = await lyrics(track, request.signal)
    assert.equal(sheet.source, 'QQ 音樂')
    assert.equal(sheet.lines[0].translatedLyric, '翻譯')
  }
  const preview = t.mock.fn()
  await assert.rejects(lyrics(track, request.signal, 'auto', preview), { name: 'AbortError' })
  assert.equal(preview.mock.callCount(), 0)
  assert.equal(fallback, 3)
})

test('a stalled third-party lookup leaves the QQ fallback signal usable', async (t) => {
  globalThis.location = { origin: 'http://localhost:5173' }
  t.after(() => {
    delete globalThis.location
  })
  const deadline = new AbortController()
  let lookupSignal
  t.mock.method(AbortSignal, 'timeout', (ms) => (ms === 4000 ? deadline.signal : new AbortController().signal))
  t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
    if (url.pathname === '/api/lyrics/amll') {
      lookupSignal = signal
      deadline.abort(new DOMException('Timed out', 'TimeoutError'))
      signal.throwIfAborted()
    }
    signal.throwIfAborted()
    return Response.json({ response: { lyric: '[00:02]Original' } })
  })
  const sheet = await lyrics({ mid: 'Recording', duration: 8 }, new AbortController().signal)
  assert.equal(lookupSignal.reason.name, 'TimeoutError')
  assert.equal(sheet.lines[0].words[0].word, 'Original')
})
