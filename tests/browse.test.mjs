import assert from 'node:assert/strict'
import test from 'node:test'
import { collection, nextCursor, nextStationPage, recommended, search, station, uniqueItems } from '../src/music.ts'
import { neteasePlaylist } from '../src/netease.ts'

function routes(t, handler) {
  globalThis.location = { origin: 'https://example.invalid' }
  t.after(() => {
    delete globalThis.location
  })
  const calls = []
  t.mock.method(globalThis, 'fetch', async ({ pathname, searchParams }) => {
    calls.push([pathname, searchParams.get('page') ?? searchParams.get('offset'), searchParams.get('source')])
    const data = handler(pathname, calls.length)
    return data instanceof Response ? data : Response.json(data)
  })
  return calls
}

test('aggregate search keeps QQ lite ranking and advances independent cursors', async (t) => {
  const calls = routes(t, (path, n) =>
    path === '/api/search'
      ? { items: [{ id: 7, name: 'QQ' }], more: n === 1, next: 4, source: 'lite' }
      : { items: [{ id: n === 2 ? 7 : n, name: 'NetEase' }], more: n < 5, next: n === 2 ? 2 : 3 },
  )
  const run = (cursor) => search('test', 'playlist', cursor, 20, t.signal)
  const first = await run({ qq: 1, netease: 1 })
  const second = await run(first.cursor)
  const last = await run(second.cursor)
  assert.deepEqual(calls, [
    ['/api/search', '1', null],
    ['/api/netease/search', '1', null],
    ['/api/search', '4', 'lite'],
    ['/api/netease/search', '2', null],
    ['/api/netease/search', '3', null],
  ])
  assert.equal(last.more, false)
  assert.deepEqual(
    uniqueItems([first, second, last]).map((item) => [item.source, item.id]),
    [
      ['qq', '7'],
      ['netease', '7'],
      ['netease', '4'],
      ['netease', '5'],
    ],
  )
})

test('recommendations use QQ offsets and one-based NetEase pages, stopping exhausted sources', async (t) => {
  const calls = routes(t, (path, n) =>
    path === '/api/recommend/playlists'
      ? { playlists: [{ id: n, name: 'QQ' }], more: n === 1, next: 30 }
      : { items: [{ id: n, name: 'NetEase' }], more: n < 5, next: n === 2 ? 2 : 3 },
  )
  const run = (pageParam) => recommended({ pageParam, signal: t.signal })
  const first = await run({ qq: 0, netease: 1 })
  const second = await run(first.next)
  const last = await run(second.next)
  assert.deepEqual(
    calls.map(([, value]) => value),
    ['0', '1', '30', '2', '3'],
  )
  assert.equal(last.next, undefined)
})

test('partial station failures preserve playable results and identify the account to sign in', async (t) => {
  const calls = routes(t, (path) =>
    path === '/api/netease/station'
      ? new Response(null, { status: 401 })
      : { songs: [{ name: 'Track', mid: 'q' }], more: true },
  )
  const first = await station('radar', 1, t.signal)
  assert.equal(first.warning.source, 'netease')
  assert.equal(first.tracks[0].mid, 'q')
  await station('radar', 2, t.signal, first.nextScope)
  assert.equal(calls.filter(([path]) => path === '/api/netease/station').length, 1)
  await assert.rejects(station('radar', 1, t.signal, 'netease'), { source: 'netease' })
})

test('daily surfaces both guest login choices and still scopes single-provider failures', async (t) => {
  routes(t, () => new Response(null, { status: 401 }))
  await assert.rejects(station('daily', 1, t.signal), (error) => {
    assert.deepEqual(
      error.errors.map((failure) => failure.source),
      ['qq', 'netease'],
    )
    return true
  })
  await assert.rejects(station('daily', 1, t.signal, 'qq'), { source: 'qq' })
})

test('mixed radar stops repeated tracks per platform and sends only the advancing cursor', async (t) => {
  const calls = routes(t, (path, n) =>
    path === '/api/recommend/radar'
      ? { songs: [{ mid: '7', name: 'Radio' }], more: true }
      : { tracks: [{ id: n === 2 ? 7 : 8, name: 'FM' }], more: true },
  )
  const pages = []
  async function load({ page, scope }) {
    const { tracks, ...result } = await station('radar', page, t.signal, scope)
    pages.push({ items: tracks, ...result })
    return nextStationPage(pages.at(-1), pages)
  }
  const second = await load({ page: 1, scope: 'all' })
  const third = await load(second)
  assert.deepEqual(third, { page: 3, scope: 'netease' })
  assert.equal(await load(third), undefined)
  assert.deepEqual(calls.at(-1), ['/api/netease/station', '3', null])
  assert.deepEqual(
    uniqueItems(pages).map((item) => item.name),
    ['Radio', 'FM', 'FM'],
  )
})

test('guess continues QQ without repeating a finished NetEase batch', async (t) => {
  const calls = routes(t, (path) =>
    path === '/api/user/guess-you-like'
      ? { songs: [{ mid: 'a', name: 'Radio' }] }
      : { tracks: [{ id: 1, name: 'Batch' }], more: false },
  )
  const first = await station('guess', 1, t.signal)
  const second = await station('guess', 2, t.signal, first.nextScope)
  assert.equal(calls.length, 3)
  assert.deepEqual(
    second.tracks.map((track) => track.name),
    ['Radio'],
  )
})

test('empty or nonadvancing search pages terminate even when the upstream reports more', async (t) => {
  routes(t, (path) =>
    path === '/api/search'
      ? { items: [{ id: 1, name: 'A' }], more: true, next: 1 }
      : { items: [], more: true, next: 2 },
  )
  const result = await search('A', 'playlist', { qq: 1, netease: 1 }, 20, t.signal)
  assert.equal(result.more, false)
})

test('repeated recommendation pages stop only the provider with no new playlists', async (t) => {
  const calls = routes(t, (path, n) =>
    path === '/api/recommend/playlists'
      ? { playlists: [{ id: n, name: 'QQ' }], more: true, next: n * 30 }
      : { items: [{ id: 1, name: 'NetEase' }], more: true, next: n },
  )
  const first = await recommended({ pageParam: { qq: 0, netease: 1 }, signal: t.signal })
  const second = await recommended({ pageParam: first.next, signal: t.signal })
  const cursor = nextCursor(second.next, [first, second])
  const third = await recommended({ pageParam: cursor, signal: t.signal })
  assert.deepEqual(
    third.items.map((item) => item.id),
    ['5'],
  )
  assert.equal(calls.filter(([path]) => path === '/api/netease/recommend').length, 2)
})

test('an aborted aggregate query cannot publish a partial result', async (t) => {
  const controller = new AbortController()
  routes(t, () => {
    controller.abort()
    return { items: [{ id: 1, name: 'Playlist' }] }
  })
  await assert.rejects(search('A', 'playlist', { qq: 1, netease: 1 }, 20, controller.signal), { name: 'AbortError' })
})

test('numeric playlist IDs default to QQ; NetEase own playlists keep their metadata', async (t) => {
  const calls = routes(t, (path) =>
    path === '/api/catalog/playlist/42'
      ? { title: 'QQ', items: [{ mid: 'a', name: 'Track' }] }
      : { name: 'NetEase', description: 'Private', tracks: [] },
  )
  assert.equal((await collection('playlist', '42', t.signal)).name, 'QQ')
  assert.equal((await collection('own', '42', t.signal, 'netease')).desc, 'Private')
  assert.deepEqual(
    calls.map(([path]) => path),
    ['/api/catalog/playlist/42', '/api/netease/collection'],
  )
  assert.equal(neteasePlaylist({ id: 42, playCount: 999 }).count, undefined)
})

test('history restores valid scoped searches and remains usable when storage is unavailable', async (t) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: () =>
        JSON.stringify([
          { keyword: ' ', type: 'song' },
          { keyword: 'bad', type: 'fake' },
          { keyword: 'ok', type: 'album', source: 'netease' },
        ]),
      setItem() {
        throw new Error('Storage disabled')
      },
    },
  })
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    else delete globalThis.localStorage
  })
  const { useSearchHistory } = await import('../src/search-history.ts')
  const state = useSearchHistory.getState
  assert.deepEqual(state().items, [{ keyword: 'ok', type: 'album', source: 'netease' }])
  state().add(' ok ', 'song', 'qq')
  assert.deepEqual(state().items, [{ keyword: 'ok', type: 'song', source: 'qq' }])
  state().clear()
  assert.deepEqual(state().items, [])
})
