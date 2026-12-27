import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { createDesktopAccount } from '../desktop-account.mjs'
import { startServer } from '../server.mjs'
import { playlist } from '../src/catalog.ts'

const require = createRequire(import.meta.url)
const sdk = dirname(require.resolve('@yakult-green-tea/qq-music-api/serverless'))
const { createSealedSessionResolver } = require(join(sdk, 'sealedResolver.js'))
const operations = require(join(sdk, 'qrOperations.js'))
const day = 86400000
const send = globalThis.fetch

function account(expiresAt, id = '12345') {
  return {
    credential: { musicid: id, musickey: 'old-access', loginType: 6, nickname: 'Guest', encryptUin: 'public-id' },
    renewal: { refresh_key: 'old-refresh', refresh_token: 'old-renewal' },
    expiresAt,
  }
}

function memory(saved = null) {
  return {
    saved,
    async load() {
      return structuredClone(this.saved)
    },
    async save(record) {
      this.saved = structuredClone(record)
    },
    async clear() {
      this.saved = null
    },
  }
}

function instance(t, store, clock = Date.now) {
  const secrets = { current: randomUUID() }
  const events = []
  const session = createDesktopAccount({ store, secrets, changed: (signedOut) => events.push(signedOut), now: clock })
  t.after(() => session.close())
  return { session, events, resolver: createSealedSessionResolver({ secrets, now: clock }) }
}

function issue(resolver, record) {
  return resolver.issue({ credential: { ...record.credential, ...record.renewal }, expiresAt: record.expiresAt })
}

function reply(data, code = 0) {
  return Response.json({ code: 0, req_0: { code, data } })
}

function renewed(time, id = '12345') {
  return {
    musicid: id,
    musickey: 'new-access',
    refresh_token: 'new-renewal',
    musickeyCreateTime: Math.floor(time / 1000),
    keyExpiresIn: 259200,
  }
}

async function server(t, store) {
  const directory = mkdtempSync(join(tmpdir(), 'moff-account-'))
  const key = store && randomUUID()
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const server = await startServer({ directory, port: 0, key, accountStore: store })
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const origin = `http://127.0.0.1:${server.address().port}`
  const current = process.env.QQ_SESSION_SECRET || readFileSync(join(directory, 'key'), 'utf8')
  const resolver = createSealedSessionResolver({ secrets: { current } })
  const call = (path, { cookie, body, headers } = {}) =>
    send(`${origin}/api/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        'X-Moff': '1',
        'Content-Type': 'application/json',
        ...(key && { 'X-Moff-Desktop': key }),
        ...(cookie && { cookie }),
        ...headers,
      },
      body: JSON.stringify(body),
    })
  return { call, resolver }
}

function qr(t, token) {
  // Keep the real SDK's QR response, cookie serialization and sealed session checks.
  t.mock.method(operations, 'createServerlessQrOperations', () => ({
    createSession: async () => 'fixture',
    checkQr: async () => ({ code: 803, cookie: `qqmusic_session=${await token}` }),
    cancelSession: async () => {},
  }))
}

test('QQ only offers created folders for writes even when followed folders share their directory number', async (t) => {
  const { call, resolver } = await server(t)
  const cookie = `qqmusic_session=${await issue(resolver, account(Date.now() + day))}`
  const mine = { tid: 42, dirId: 3, dirName: 'Mine', dirType: 0 }
  const followed = { ...mine, tid: 43, dirName: 'Another account' }
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const { method } = JSON.parse(init.body).req_0
    if (method === 'GetPlaylistByUin') return reply({ v_playlist: [mine] })
    assert.equal(method, 'CgiGetPlaylistFavInfo')
    return reply({ v_list: [followed], total: 1, hasMore: false })
  })
  const result = await (await call('user/playlist', { cookie })).json()
  const lists = result.playlist.map((raw) => playlist(raw, raw.moffOwned === true))
  assert.deepEqual(
    lists.map((item) => [item.name, item.writable]),
    [
      ['Mine', true],
      ['Another account', false],
    ],
  )
})

test('QQ creates only a named playlist and checks the folder before adding a track', async (t) => {
  const { call, resolver } = await server(t)
  const cookie = `qqmusic_session=${await issue(resolver, account(Date.now() + day))}`
  const create = 'user/playlist/create'
  const list = { tid: 42, dirId: 3, dirName: 'Evening', dirType: 0 }
  const changes = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const { method, param } = JSON.parse(init.body).req_0
    if (method === 'GetPlaylistByUin') return reply({ v_playlist: [list] })
    changes.push([method, param])
    return reply({ retCode: 0, result: list })
  })
  assert.equal((await call(create, { body: { name: 'Evening' } })).status, 401)
  assert.equal((await call(create, { cookie, body: { name: ' ' } })).status, 400)
  assert.equal((await call('user/playlist/delete', { cookie, body: { tid: 42 } })).status, 404)
  const result = await (await call(create, { cookie, body: { name: 'Evening' } })).json()
  assert.deepEqual([result.tid, result.name, result.verified], [42, 'Evening', true])
  const body = { op: 'add', tid: '42', songs: [{ id: 123, type: 0 }] }
  assert.equal((await (await call('user/playlist/tracks', { cookie, body })).json()).changed, true)
  assert.deepEqual(changes, [
    ['AddPlaylist', { dirName: 'Evening' }],
    ['AddSonglist', { dirId: 3, v_songInfo: [{ songId: 123, songType: 0 }] }],
  ])
})

test('desktop QR login moves renewal material into native storage, not the HTTP response', async (t) => {
  const store = memory()
  const { call, resolver } = await server(t, store)
  const record = account(Date.now() + 3 * day)
  const token = await issue(resolver, record)
  qr(t, token)
  t.mock.method(globalThis, 'fetch', async () => reply({}))
  await call('login/qr/key?channel=qqmusic')
  const confirmation = await call('login/qr/check?key=fixture')
  assert.deepEqual(await confirmation.json(), { code: 803 })
  assert.doesNotMatch(confirmation.headers.get('set-cookie') || '', /qqmusic_session=\w/)
  assert.deepEqual(store.saved, record)
  const status = await (await call('login/status')).json()
  assert.equal(status.data.profile.nickname, 'Guest')
  assert.doesNotMatch(JSON.stringify(status), /old-|musickey|refresh_token|encryptUin/)
  assert.equal((await call('login/status', { headers: { 'X-Moff-Desktop': 'wrong' } })).status, 403)
  assert.equal((await call('logout')).status, 200)
  assert.equal(store.saved, null)
  assert.equal((await call('login/refresh', { body: {} })).status, 401)
  assert.equal((await (await call('login/qr/check?key=fixture')).json()).code, 800)
  assert.equal(store.saved, null)
})

test('a canceled QR exchange cannot install a late login', async (t) => {
  const store = memory()
  const { call, resolver } = await server(t, store)
  const pending = Promise.withResolvers()
  const entered = Promise.withResolvers()
  t.mock.method(operations, 'createServerlessQrOperations', () => ({
    createSession: async () => 'cancel-me',
    async checkQr() {
      entered.resolve()
      return { code: 803, cookie: `qqmusic_session=${await pending.promise}` }
    },
    cancelSession: async () => {},
  }))
  await call('login/qr/key?channel=wechat')
  const checking = call('login/qr/check?key=cancel-me')
  await entered.promise
  await call('login/qr/cancel?key=cancel-me')
  pending.resolve(await issue(resolver, account(Date.now() + day)))
  assert.equal((await (await checking).json()).code, 800)
  assert.equal(store.saved, null)
})

test('web login cookie matches the grant instead of expiring after one day', async (t) => {
  const { call, resolver } = await server(t)
  const record = account(Date.now() + 3 * day)
  qr(t, await issue(resolver, record))
  const result = await call('login/qr/check?key=fixture')
  const cookie = result.headers.get('set-cookie')
  assert.match(cookie, /HttpOnly/)
  assert.match(cookie, /Path=\/api/)
  assert.match(cookie, /SameSite=Lax/i)
  assert.ok(cookie.includes(new Date(record.expiresAt).toUTCString()))
  assert.deepEqual(await result.json(), { code: 803 })
})

test('desktop and web login expose the current nickname and avatar without unrelated personal information', async (t) => {
  const record = account(Date.now() + day, '1234567890123456789')
  const data = { info: { nick: 'Current', logo: '//example.org/logo.jpg', email: 'omit', phone: 'omit' } }
  t.mock.method(globalThis, 'fetch', async () => reply(data))
  for (const store of [memory(record), undefined]) {
    const { call, resolver } = await server(t, store)
    const cookie = store ? undefined : `qqmusic_session=${await issue(resolver, record)}`
    const response = await (await call('login/status', { cookie })).json()
    assert.deepEqual(response.data.profile, {
      musicid: record.credential.musicid,
      str_musicid: record.credential.musicid,
      nickname: 'Current',
      nick: 'Current',
      avatarUrl: 'https://example.org/logo.jpg',
    })
  }
})

test('QQ shows the listening badge, membership level and public ID independently of legacy flags', async (t) => {
  const { call } = await server(t, memory(account(Date.now() + day)))
  const info = {
    BaseInfo: { IsHost: 1, EncryptedUin: 'public-id', Name: 'Summer', Avatar: 'http://example.org/avatar' },
    ID: 'sunrise',
    FollowNum: { Num: 0 },
    FansNum: { Num: '7' },
    NewIconInfo: { iconlist: [{ Helptxt: '会员等级7级' }, { Helptxt: '听歌等级4级' }] },
  }
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({
      code: 0,
      req_0: { code: 0, data: { userinfo: { music_level: 5 }, identity: { level: 7 } } },
      req_1: { code: 0, data: { Info: info } },
    }),
  )
  const result = await (await call('user/profile')).json()
  assert.deepEqual(result.profile, {
    str_musicid: '12345',
    publicId: 'sunrise',
    nickname: 'Summer',
    avatarUrl: 'https://example.org/avatar',
    listeningLevel: 4,
    vipLevel: 7,
    follows: 0,
    followeds: 7,
  })
  info.BaseInfo.EncryptedUin = 'not-this-user'
  const partial = await (await call('user/profile')).json()
  assert.equal(partial.partial, true)
  assert.deepEqual(partial.profile, { str_musicid: '12345', level: 5, vipLevel: 7 })
  await call('logout')
  assert.equal((await call('user/profile')).status, 401)
})

test('migrates a valid desktop login once and uses it without a cookie after a day', async (t) => {
  const store = memory()
  const { call, resolver } = await server(t, store)
  const record = account(Date.now() + 3 * day)
  const cookie = `qqmusic_session=${await issue(resolver, record)}`
  const requests = []
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    requests.push(JSON.parse(init.body).req_0.method)
    return reply({})
  })
  const migrated = await call('login/status', { cookie })
  assert.match(migrated.headers.get('set-cookie'), /Expires=Thu, 01 Jan 1970/)
  assert.equal((await migrated.json()).data.profile.str_musicid, '12345')
  assert.deepEqual(store.saved, record)
  const { session } = instance(t, store, () => Date.now() + day + 1)
  await session.initialize()
  const access = await session.access()
  assert.equal(access.credential.musicid, '12345')
  assert.equal(access.credential.refresh_key, undefined)
  assert.deepEqual(requests, ['GetLoginUserInfo'])
  await call('logout')
  assert.equal((await (await call('login/status', { cookie })).json()).data.profile, undefined)
  assert.equal(store.saved, null)
})

test('an expired or invalid legacy cookie cannot be restored or renewed', async (t) => {
  for (const invalid of [false, true]) {
    const store = memory()
    const { session, resolver } = instance(t, store)
    await session.initialize(invalid ? 'invalid' : await issue(resolver, account(Date.now() - 1)))
    assert.equal(await session.access(), null)
    assert.equal(store.saved, null)
  }
})

test('a locked keyring is retried without deleting stored data or impersonating a guest', async (t) => {
  const store = memory(account(Date.now() + day))
  const { session } = instance(t, store)
  t.mock.method(
    store,
    'load',
    async () => {
      throw new Error('private-data')
    },
    { times: 1 },
  )
  await session.initialize()
  const problem = await session.status(null)
  assert.equal(problem.retryable, true)
  assert.match(problem.warning, /金鑰圈/)
  assert.ok(store.saved)
  await session.initialize(undefined, true)
  assert.equal((await session.access()).credential.nickname, 'Guest')
})

test('unavailable secure storage retains the current login in memory and never revives a previous account', async (t) => {
  const store = memory(account(Date.now() + day, '888'))
  const { session, resolver } = instance(t, store)
  await session.initialize()
  const save = t.mock.method(store, 'save', async () => {
    throw new Error('locked')
  })
  t.mock.method(globalThis, 'fetch', async () => reply({}))
  const record = account(Date.now() + day)
  await session.login(await issue(resolver, record), () => true)
  const status = await session.status(await session.access())
  assert.equal(status.profile.str_musicid, '12345')
  assert.match(status.warning, /儲存/)
  assert.equal(store.saved, null)
  save.mock.restore()
  assert.equal((await session.status(await session.access())).warning, undefined)
  assert.deepEqual(store.saved, record)
})

test('concurrent requests share one renewal five minutes before expiry and persist a rotated grant', async (t) => {
  let time = Math.floor(Date.now() / 1000) * 1000
  const record = account(time + 300001)
  const store = memory(record)
  const { session, resolver } = instance(t, store, () => time)
  const calls = []
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    calls.push(JSON.parse(init.body).req_0)
    return reply(renewed(time))
  })
  await session.initialize()
  assert.equal((await session.access()).credential.musickey, 'old-access')
  assert.equal(calls.length, 0)
  time++
  const results = await Promise.all(Array.from({ length: 8 }, () => session.access()))
  assert.equal(calls.length, 1)
  assert.equal(calls[0].method, 'Login')
  assert.equal(calls[0].param.refresh_key, 'old-refresh')
  assert.ok(results.every((item) => item.credential.musickey === 'new-access'))
  assert.equal(store.saved.renewal.refresh_token, 'new-renewal')
  assert.equal(store.saved.renewal.refresh_key, 'old-refresh')
  assert.equal(store.saved.credential.encryptUin, 'public-id')
  assert.equal(store.saved.expiresAt, time - 1 + 3 * day)
  assert.deepEqual((await resolver.desktopSession(results[0].token)).renewal, {})
})

test('a dormant desktop can renew an expired grant before an authenticated request', async (t) => {
  const store = memory(account(Date.now() - 35 * day))
  const { call } = await server(t, store)
  const calls = []
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    const { req_0, comm } = JSON.parse(init.body)
    calls.push([req_0.method, comm.authst])
    if (req_0.method === 'Login') return reply(renewed(Date.now()))
    return reply({})
  })
  const status = await (await call('login/status')).json()
  assert.equal(status.data.profile.nickname, 'Guest')
  assert.deepEqual(calls, [
    ['Login', 'old-access'],
    ['GetLoginUserInfo', 'new-access'],
  ])
  assert.equal((await call('login/refresh', { body: {} })).status, 200)
  assert.equal(calls.length, 2)
})

test('QQ Connect and WeChat renew through their own channels and preserve long account ids', async (t) => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    const { req_0, comm } = JSON.parse(init.body)
    calls.push([req_0, comm])
    return reply(renewed(Date.now(), comm.qq))
  })
  for (const loginType of [2, 1]) {
    const record = account(Date.now() - 1, loginType === 2 ? '12345' : '0')
    if (loginType === 1) record.credential.str_musicid = '1234567890123456789'
    record.credential.loginType = loginType
    Object.assign(record.renewal, { openid: 'id', access_token: 'access', unionid: 'union' })
    const { session } = instance(t, memory(record))
    await session.initialize()
    assert.equal((await session.access()).credential.musickey, 'new-access')
  }
  assert.equal(calls[0][0].method, 'QQLogin')
  assert.equal(calls[0][0].param.access_token, 'access')
  assert.equal(calls[0][1].tmeLoginType, 2)
  assert.equal(calls[1][0].param.str_musicid, '1234567890123456789')
  assert.equal(calls[1][0].param.loginMode, 2)
  assert.equal(calls[1][1].tmeLoginType, 1)
})

test('temporary outages and invalid replies keep the old account without sending expired credentials', async (t) => {
  const record = account(Date.now() - day)
  const store = memory(record)
  const { call } = await server(t, store)
  const replies = [
    () => {
      throw new Error('network')
    },
    () => reply({}, 2001),
    () => reply(renewed(Date.now(), '222')),
    () => reply(renewed(Date.now())),
    () => reply({}),
  ]
  const methods = []
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    methods.push(JSON.parse(init.body).req_0.method)
    return replies.shift()()
  })
  const failed = await (await call('login/status')).json()
  assert.equal(failed.data.profile.nickname, 'Guest')
  assert.equal(failed.data.retryable, true)
  assert.equal((await call('user/liked-songs')).status, 503)
  assert.deepEqual(methods, ['Login'])
  for (let i = 0; i < 2; i++) {
    assert.equal((await call('login/refresh', { body: { retry: true } })).status, 503)
    assert.deepEqual(store.saved, record)
  }
  const recovered = await (await call('login/status?retry=1')).json()
  assert.equal(recovered.data.warning, undefined)
  assert.equal(recovered.data.profile.nickname, 'Guest')
  assert.deepEqual(methods, ['Login', 'Login', 'Login', 'Login', 'GetLoginUserInfo'])
})

test('only an explicit grant rejection clears the account, not a profile timeout', async (t) => {
  const store = memory(account(Date.now() + day))
  const { session, events } = instance(t, store)
  await session.initialize()
  const access = await session.access()
  const results = [
    () => {
      throw new TypeError('network')
    },
    () => reply({}, 104401),
  ]
  t.mock.method(globalThis, 'fetch', async () => results.shift()())
  const offline = await session.status(access)
  assert.equal(offline.profile.str_musicid, '12345')
  assert.equal(offline.retryable, true)
  assert.ok(store.saved)
  const rejected = await session.status(access)
  assert.equal(rejected.profile, undefined)
  assert.match(rejected.warning, /失效/)
  assert.equal(store.saved, null)
  assert.deepEqual(events, [true])
})

test('logout and a new sign-in invalidate delayed renewals even for the same user', async (t) => {
  const store = memory(account(Date.now() - 100))
  const { session, resolver } = instance(t, store)
  const late = Promise.withResolvers()
  const entered = Promise.withResolvers()
  t.mock.method(globalThis, 'fetch', () => {
    entered.resolve()
    return late.promise
  })
  await session.initialize()
  const waiting = session.access()
  await entered.promise
  await session.signOut()
  const next = account(Date.now() + day)
  next.credential.musickey = 'second-login'
  await session.login(await issue(resolver, next), () => true)
  late.resolve(reply(renewed(Date.now())))
  assert.equal(await waiting, null)
  assert.deepEqual(store.saved, next)
  assert.equal((await session.access()).credential.musickey, 'second-login')
})

test('logout waits for pending storage writes and cannot leave a login on disk', async (t) => {
  const store = memory()
  const { session, resolver } = instance(t, store)
  await session.initialize()
  const writing = Promise.withResolvers()
  const finish = Promise.withResolvers()
  store.save = async (record) => {
    writing.resolve()
    await finish.promise
    store.saved = record
  }
  const storing = session.login(await issue(resolver, account(Date.now() + day)), () => true)
  await writing.promise
  const signingOut = session.signOut()
  const draining = session.close()
  finish.resolve()
  await draining
  assert.equal(store.saved, null)
  assert.equal(await storing, false)
  await signingOut
})

test('an expired non-renewable login or an explicit renewal rejection requires sign-in', async (t) => {
  const calls = t.mock.method(globalThis, 'fetch', async () => reply({}, 104400))
  for (const canRenew of [true, false]) {
    const record = account(Date.now() - 1)
    if (!canRenew) record.renewal = {}
    const store = memory(record)
    const { session, events } = instance(t, store)
    await session.initialize()
    assert.equal(await session.access(), null)
    assert.equal(store.saved, null)
    assert.deepEqual(events, [true])
  }
  assert.equal(calls.mock.callCount(), 1)
})

test('an older rejected profile lookup cannot remove a newer login', async (t) => {
  const store = memory(account(Date.now() + day))
  const { session, resolver } = instance(t, store)
  const delayed = Promise.withResolvers()
  t.mock.method(globalThis, 'fetch', () => delayed.promise)
  await session.initialize()
  const old = session.status(await session.access())
  const replacement = account(Date.now() + day, '67890')
  await session.login(await issue(resolver, replacement), () => true)
  delayed.resolve(reply({}, 1000))
  assert.equal((await old).profile.str_musicid, '67890')
  assert.deepEqual(store.saved, replacement)
})
