import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { createNetease } from '../netease-requests.mjs'
import { startServer } from '../server.mjs'

const profile = { userId: 17, nickname: 'Listener' }
const song = (id) => ({ id, name: `Song ${id}`, privateData: 'omit' })
function fixture(t, replies, record = null, memoryOnly = false) {
  const store = {
    load: async () => record,
    save: async (value) => {
      record = value
    },
    clear: async () => {
      record = null
    },
  }
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push(new URL(url).pathname)
    const next = replies.shift()
    if (typeof next === 'function') return next(options)
    return Response.json({ code: 200, ...next })
  })
  let changes = 0
  const handlers = createNetease({
    store: memoryOnly ? undefined : store,
    onAccountChange: () => {
      changes++
    },
  })
  async function request(handler, query = {}, body) {
    const res = {
      statusCode: 200,
      status(code) {
        this.statusCode = code
        return this
      },
      json(value) {
        this.body = value
      },
    }
    await handlers[handler]({ query, body }, res)
    return { status: res.statusCode, ...res.body }
  }
  return { request, calls, record: () => record, changes: () => changes, store }
}

const signedIn = { cookie: 'MUSIC_U=fixture', profile }
const approved = () => Response.json({ code: 803 }, { headers: { 'Set-Cookie': 'MUSIC_U=fixture; Max-Age=3600' } })

test('browser logins are isolated, and logout revokes only the matching account', async (t) => {
  const old = process.env.QQ_SESSION_SECRET
  process.env.QQ_SESSION_SECRET = randomUUID() + randomUUID()
  t.after(() => {
    if (old === undefined) delete process.env.QQ_SESSION_SECRET
    else process.env.QQ_SESSION_SECRET = old
  })
  const server = await startServer({ port: 0 })
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const base = `http://127.0.0.1:${server.address().port}/api/netease/`
  const local = globalThis.fetch
  const call = (path, cookie = '', method = 'GET') => local(base + path, { method, headers: { 'X-Moff': '1', cookie } })
  const replies = [{ unikey: 'key' }, approved, { profile }, { profile }]
  t.mock.method(globalThis, 'fetch', async () => {
    const next = replies.shift()
    return typeof next === 'function' ? next() : Response.json({ code: 200, ...next })
  })
  const login = await call('login/qr', '', 'POST')
  const cookie = login.headers.get('set-cookie').split(';')[0]
  assert.equal((await (await call('login/qr?key=key')).json()).code, 800)
  assert.equal((await (await call('login/qr?key=key', cookie)).json()).code, 803)
  assert.equal((await (await call('status')).json()).profile, null)
  await call('logout', '', 'POST')
  assert.equal((await (await call('status', cookie)).json()).profile.userId, profile.userId)
  await call('logout', cookie, 'POST')
  assert.equal((await (await call('status', cookie)).json()).profile, null)
})

test('a followed playlist is not writable and play count is not track count', async (t) => {
  const { request } = fixture(
    t,
    [
      {
        playlist: [
          { id: 1, name: 'Following', userId: 8, subscribed: false, playCount: 99 },
          { id: 2, name: 'Own', creator: { userId: profile.userId }, trackCount: 3 },
        ],
      },
    ],
    signedIn,
  )
  const { playlists } = await request('library')
  assert.deepEqual(
    playlists.map((p) => [p.own, p.trackCount]),
    [
      [false, undefined],
      [true, 3],
    ],
  )
})

test('rejects invalid input before contacting the provider', async (t) => {
  const { request, calls } = fixture(t, [])
  for (const name of ['collection', 'track', 'lyric', 'artistAlbums', 'artistSongs', 'url']) {
    for (const id of ['0', '1.2', '1e3', '9007199254740992', ['1']]) {
      assert.equal((await request(name, { id })).status, 400)
    }
  }
  assert.equal((await request('search', { keyword: 'query', page: '1.5' })).status, 400)
  assert.equal((await request('like', {}, { id: 1, liked: 'false' })).status, 400)
  assert.deepEqual(calls, [])
})

test('hydrates only missing playlist tracks, in trackIds order, without leaking nested provider data', async (t) => {
  const { request } = fixture(t, [
    { playlist: { name: 'List', trackIds: [3, 1, 2, 1].map((id) => ({ id })), tracks: [song(1)] } },
    { songs: [song(2), { ...song(3), artists: [{ id: 4, name: 'Artist', privateData: 'omit' }] }] },
  ])
  const { tracks } = await request('collection', { id: '99' })
  assert.deepEqual(
    tracks.map((track) => track.id),
    [3, 1, 2, 1],
  )
  assert.deepEqual(tracks[0].ar, [{ id: 4, name: 'Artist' }])
  assert.ok(!JSON.stringify(tracks).includes('omit'))
})

test('search uses counts or explicit continuation and stops on empty pages', async (t) => {
  const { request } = fixture(t, [
    { result: { songs: [song(1)], hasMore: true } },
    { result: { songs: [], songCount: 100 } },
    { result: { songs: [song(3)], songCount: 3 } },
  ])
  for (const page of [1, 2, 3]) {
    const data = await request('search', { page, limit: 1, keyword: 'a' })
    assert.equal(data.more, page === 1)
    assert.equal(data.next, page + 1)
  }
})

test('does not duplicate playlist or like writes after a provider failure', async (t) => {
  const { request, calls } = fixture(t, [{ code: 512 }, { code: -460 }], signedIn)
  assert.equal((await request('playlistTracks', {}, { id: 5, playlistId: 2 })).code, 512)
  assert.equal((await request('like', {}, { id: 5, liked: true })).code, -460)
  assert.equal(calls.length, 2)
})

test('expired and missing profiles are signed out, but transient failures do not discard the account', async (t) => {
  const { request, record } = fixture(t, [() => new Response('offline', { status: 503 }), { profile: null }], signedIn)
  assert.equal((await request('status')).status, 502)
  assert.equal(record(), signedIn)
  assert.equal((await request('status')).profile, null)
  assert.equal(record(), null)
  assert.equal((await request('library')).status, 401)
})

test('QR approval requires both a cookie and a profile before committing', async (t) => {
  const { request, record } = fixture(t, [
    { unikey: 'first' },
    { code: 803 },
    { unikey: 'second' },
    approved,
    { profile: null },
  ])
  for (const key of ['first', 'second']) {
    await request('qrCreate')
    const result = await request('qrCheck', { key })
    assert.notEqual(result.status, 200)
    assert.equal(record(), null)
  }
})

test('logout invalidates a QR check even if its profile request finishes later', async (t) => {
  const pending = Promise.withResolvers()
  const started = Promise.withResolvers()
  const { request, record } = fixture(t, [
    { unikey: 'key' },
    approved,
    () => {
      started.resolve()
      return pending.promise
    },
  ])
  await request('qrCreate')
  const check = request('qrCheck', { key: 'key' })
  await started.promise
  assert.equal(record(), null)
  await request('logout')
  pending.resolve(Response.json({ code: 200, profile }))
  assert.notEqual((await check).code, 803)
  assert.equal(record(), null)
  assert.equal((await request('status')).profile, null)
})

test('a new QR replaces the old one and a memory-only login can sign out', async (t) => {
  const { request, calls, changes } = fixture(
    t,
    [
      { unikey: 'old' },
      { unikey: 'new' },
      approved,
      { profile },
      { profile: { ...profile, phone: 'omit', nickname: 'Updated' } },
    ],
    null,
    true,
  )
  await request('qrCreate')
  await request('qrCreate')
  assert.equal((await request('qrCheck', { key: 'old' })).code, 800)
  assert.equal((await request('qrCheck', { key: 'new' })).code, 803)
  const status = await request('status', { retry: 1 })
  assert.deepEqual(status.profile, { userId: 17, nickname: 'Updated', avatarUrl: '' })
  assert.ok(status.warning)
  assert.equal(changes(), 1)
  await request('logout')
  assert.equal((await request('status')).profile, null)
  assert.equal(changes(), 2)
  assert.equal(calls.length, 5)
})

test('local expiry prevents authenticated requests without contacting the provider', async (t) => {
  const { request, calls, record } = fixture(t, [], { ...signedIn, expiresAt: 1 })
  assert.equal((await request('likes')).status, 401)
  assert.equal((await request('status')).profile, null)
  assert.equal(record(), null)
  assert.deepEqual(calls, [])
})

test('rejected authentication clears restored status immediately', async (t) => {
  const { request, calls, record, changes } = fixture(t, [{ code: 301 }], signedIn)
  assert.equal((await request('likes')).status, 401)
  assert.equal((await request('status')).profile, null)
  assert.equal(record(), null)
  assert.equal(calls.length, 1)
  assert.equal(changes(), 1)
})

test('a provider timeout does not poison the queue or expose transport details', async (t) => {
  const { request } = fixture(t, [
    () => {
      throw new DOMException('internal', 'TimeoutError')
    },
    { songs: [song(3)] },
  ])
  const error = await request('track', { id: 1 })
  assert.equal(error.status, 504)
  assert.ok(!error.error.includes('internal'))
  assert.equal((await request('track', { id: 3 })).track.id, 3)
})

test('secure storage failure switches to memory without retaining the old account', async (t) => {
  const { request, record, store } = fixture(t, [{ unikey: 'new' }, approved, { profile }, { profile }], {
    ...signedIn,
    profile: { userId: 99 },
  })
  store.save = async () => {
    throw new Error('Keyring unavailable')
  }
  await request('qrCreate')
  assert.equal((await request('qrCheck', { key: 'new' })).code, 803)
  assert.equal(record(), null)
  const status = await request('status')
  assert.equal(status.profile.userId, profile.userId)
  assert.ok(status.warning)
})

test('liked songs exclude unavailable and unrelated entries without reordering the library', async (t) => {
  const { request } = fixture(
    t,
    [{ ids: [5, '4', 3, -1, 'bad'] }, { songs: [song(3), song(99), null, song(5)] }],
    signedIn,
  )
  const { tracks } = await request('likes')
  assert.deepEqual(
    tracks.map((track) => track.id),
    [5, 3],
  )
})
