import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

const sdk = createRequire(import.meta.url)('@yakult-green-tea/qq-music-api/serverless')

test('relay keeps the selected QQ file and byte range across a CDN failure', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'moff-audio-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const path = '/M800songmedia.mp3?opaque=a%2Fb+c'
  const entry = {
    url: `http://first.stream.qqmusic.qq.com${path}`,
    quality: '320',
    source: { kind: 'full', quality: '320' },
  }
  t.mock.method(sdk, 'handleRequest', async () => Response.json({ data: { playUrl: { song: entry } } }))
  const { startServer } = await import('../server.mjs')
  const server = await startServer({ port: 0, directory })
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const origin = `http://127.0.0.1:${server.address().port}`
  const localFetch = globalThis.fetch
  const play = (quality) =>
    localFetch(`${origin}/api/getMusicPlay/song?quality=${quality}`, { headers: { 'X-Moff': '1' } })
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url: url.href, ...options })
    if (calls.length === 1) return new Response(null, { status: 503 })
    if (options.headers.Range === 'bytes=10-')
      return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */5' } })
    return new Response('xyz', {
      status: 206,
      headers: { 'Content-Type': 'audio/mpeg', 'Content-Range': 'bytes 2-4/5' },
    })
  })

  const result = await (await play('best')).json()
  const relay = result.data.playUrl.song.url
  assert.match(relay, /^\/audio\/[\da-f-]+$/)
  const seek = (Range) => localFetch(origin + relay, { headers: { 'Sec-Fetch-Site': 'same-origin', Range } })
  assert.equal((await seek('bytes=-')).status, 416)
  const response = await seek('bytes=2-')
  assert.equal(response.status, 206)
  assert.equal(response.headers.get('content-range'), 'bytes 2-4/5')
  assert.equal(await response.text(), 'xyz')
  assert.deepEqual(
    calls.map((call) => call.url),
    [`https://first.stream.qqmusic.qq.com${path}`, `https://dl.stream.qqmusic.qq.com${path}`],
  )
  for (const call of calls) {
    assert.equal(call.redirect, 'error')
    assert.deepEqual(call.headers, { Range: 'bytes=2-', Referer: 'https://y.qq.com/', 'Accept-Encoding': 'identity' })
  }
  const pastEnd = await seek('bytes=10-')
  assert.equal(pastEnd.status, 416)
  assert.equal(pastEnd.headers.get('content-range'), 'bytes */5')
  assert.equal(calls.length, 3)
  assert.equal(calls[2].url, calls[1].url)

  assert.equal((await play('flac')).status, 502)
  entry.source.kind = 'unknown'
  assert.equal((await play('320')).status, 502)
  entry.source.kind = 'full'
  entry.url = 'https://cdn.music.126.net/audio'
  assert.equal((await play('320')).status, 502)
  entry.url = 'https://first.stream.qqmusic.qq.com.invalid/audio'
  assert.equal((await play('320')).status, 502)
})
