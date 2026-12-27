import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { startServer } from '../server.mjs'
import { api, album, collection, library, playlist, recommended, singer, song, station } from '../src/catalog.ts'

test('legacy and nested metadata retain usable links and media identifiers', () => {
  const track = song({ Track: { mid: 'track', media_mid: 'file', album: { title: 'Record' }, albumMid: 'album' } })
  assert.equal(track.mediaMid, 'file')
  assert.equal(track.album.mid, 'album')
  assert.match(track.album.cover, /album\.jpg/)
  assert.equal(album({ albumInfo: { pmid: 'record', artistName: 'Band' } }).artist, 'Band')
  assert.equal(album({ albummid: 'record', name: 'Album', singer: '<em>Band</em>' }).artist, 'Band')
  assert.equal(album({ pmid: 'record' }).mid, 'record')
  const list = playlist({ dissId: 42, dissName: 'List', imgUrl: '//example.com/list' })
  assert.deepEqual([list.id, list.name, list.cover], ['42', 'List', 'https://example.com/list'])
})

test('QQ library folders can be readable without accepting playlist writes', () => {
  const list = { dirId: 1, dirName: 'Mine', tid: 17 }
  assert.equal(playlist(list, true).writable, true)
  assert.equal(playlist({ ...list, dirId: 199, dirType: 0 }, true).writable, true)
  for (const data of [
    { ...list, dirId: 200 },
    { ...list, dirType: 1 },
    { dirname: 'Other', dirid: 202 },
  ]) {
    const item = playlist(data, true)
    assert.equal(item.own, true)
    assert.equal(item.writable, false)
  }
  assert.equal(playlist(list).writable, false)
})

test('QQ names and links survive sparse artist credits and alternate playlist owner fields', () => {
  const track = song({ mid: 'song', title: 'Track', singer: [null, { singerMid: 'artist', singerName: 'Artist' }] })
  assert.deepEqual(track.artists, [{ mid: 'artist', name: 'Artist' }])
  assert.deepEqual(song({ mid: 'song', title: 'Track', singerName: 'Artist' }).artists, [{ mid: '', name: 'Artist' }])
  const list = playlist({ creator_info: { nickname: '<em>Owner</em>' }, song_count: '22' })
  assert.deepEqual([list.owner, list.count], ['Owner', 22])
  assert.equal(playlist({ host_nick: 'Host' }).owner, 'Host')
})

test('QQ keeps the owned folder metadata and never promotes a followed page to a write target', async (t) => {
  await catalogServer(t)
  t.mock.method(globalThis, 'fetch', async (url) =>
    Response.json(
      url.searchParams.get('favoriteOffset') === '0'
        ? {
            playlist: [
              { tid: 17, name: 'Public' },
              { tid: 17, dirId: 2, basic: { name: 'Private' }, moffOwned: true },
              { tid: 20, dirId: 2, dirName: 'Followed on first page' },
              { tid: 18, dirId: 201, basic: { name: 'Heart' } },
            ],
            nextFavoriteOffset: 1,
          }
        : { playlist: [{ tid: 19, dirId: 3, dirName: 'Followed' }] },
    ),
  )
  const lists = await library({ signal: AbortSignal.timeout(5000) })
  assert.deepEqual(
    lists.map(({ id, name, writable }) => [id, name, writable]),
    [
      ['17', 'Private', true],
      ['20', 'Followed on first page', false],
      ['19', 'Followed', false],
    ],
  )
})

async function catalogServer(t) {
  const directory = mkdtempSync(join(tmpdir(), 'moff-catalog-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const server = await startServer({ port: 0, directory })
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const origin = `http://127.0.0.1:${server.address().port}`
  globalThis.location = { origin }
  t.after(() => {
    delete globalThis.location
  })
  return { origin, directory }
}

test('AMLL lookup uses the song MID, then ISRC on misses, and the TTML mirror on outages', async (t) => {
  const { origin } = await catalogServer(t)
  const local = globalThis.fetch
  const calls = []
  const ttml = '<tt><body><p begin="0s" end="1s">Test</p></body></tt>'
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url.origin === origin) return local(url, init)
    const upstream = new URL(url)
    calls.push(upstream.host + upstream.pathname + upstream.search)
    assert.equal(new Headers(init.headers).has('cookie'), false)
    if (upstream.host === 'api.amllhub.bikonoo.com') return new Response(ttml)
    if (upstream.searchParams.has('isrc'))
      return Response.json({ status: 200, data: { qqMusicIds: ['other'], isrcs: ['TWXYZ2600001'], lyrics: ttml } })
    if (upstream.searchParams.get('qqMusicId') === 'found')
      return Response.json({ status: 200, data: { qqMusicIds: ['found'], lyrics: ttml } })
    return new Response(null, { status: upstream.searchParams.get('qqMusicId') === 'missing' ? 404 : 502 })
  })
  const path = '/lyrics/amll'
  assert.equal((await api(path, { mid: 'found' })).ttml, ttml)
  assert.equal((await api(path, { mid: 'missing' })).ttml, null)
  assert.deepEqual(await api(path, { mid: 'missing', isrc: 'TWXYZ2600001' }), { ttml, verifyTiming: true })
  assert.equal((await api(path, { mid: 'offline' })).ttml, ttml)
  await assert.rejects(api(path, { mid: 'not a MID' }))
  assert.deepEqual(calls, [
    'api.amll.dev/v1/lyrics/get?qqMusicId=found',
    'api.amll.dev/v1/lyrics/get?qqMusicId=missing',
    'api.amll.dev/v1/lyrics/get?qqMusicId=missing',
    'api.amll.dev/v1/lyrics/get?isrc=TWXYZ2600001',
    'api.amll.dev/v1/lyrics/get?qqMusicId=offline',
    'api.amllhub.bikonoo.com/api/v1/lyrics/qq-lyrics/offline.ttml',
  ])
})

test('an incomplete mirror cannot hide the original TTML file or substitute a different recording', async (t) => {
  const { origin } = await catalogServer(t)
  const local = globalThis.fetch
  const original = '<tt><body><p begin="1s" end="4s">A</p></body></tt>'
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url.origin === origin) return local(url, init)
    const upstream = new URL(url)
    if (upstream.host === 'api.amll.dev')
      return Response.json({ status: 200, data: { qqMusicIds: 'SimilarMID', lyrics: '<tt>Other</tt>' } })
    if (upstream.host === 'api.amllhub.bikonoo.com') return new Response(null, { status: 404 })
    assert.equal(
      upstream.href,
      'https://raw.githubusercontent.com/amll-dev/amll-ttml-db/refs/heads/main/qq-lyrics/MID.ttml',
    )
    return new Response(original)
  })
  assert.equal((await api('/lyrics/amll', { mid: 'MID' })).ttml, original)
})

test('lyric picker preserves the recording, credits and pagination and rejects mismatched versions', async (t) => {
  const { origin } = await catalogServer(t)
  const local = globalThis.fetch
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url.origin === origin) return local(url, init)
    const { searchParams } = new URL(url)
    if (searchParams.has('id')) return Response.json({ status: 200, data: { id: 25, lyrics: '<tt></tt>' } })
    assert.equal(searchParams.get('q'), '甲 & 乙')
    assert.equal(searchParams.get('page'), '2')
    return Response.json({
      status: 200,
      data: {
        items: [
          {
            id: 23,
            qqMusicIds: ['qqMID'],
            musicNames: ['題名'],
            artistNames: ['A', 'B'],
            albumNames: ['Album'],
            authorUsernames: ['Author'],
          },
          { id: 24, qqMusicIds: ['qqMID2'], musicNames: [null, '副題'], artistNames: 'invalid', albumNames: [{}] },
          { id: 25, appleMusicIds: ['1234'], musicNames: ['Other'] },
          { id: 26, qqMusicIds: [''], musicNames: ['Missing'] },
        ],
        pagination: { hasMore: true },
      },
    })
  })
  assert.deepEqual(await api('/lyrics/search', { q: '甲 & 乙', page: 2 }), {
    items: [
      { id: 23, title: '題名', artists: 'A、B', album: 'Album', authors: 'Author' },
      { id: 24, title: '副題', artists: '', album: '', authors: '' },
    ],
    more: true,
  })
  await assert.rejects(api('/lyrics/amll', { id: 24 }))
  await assert.rejects(api('/lyrics/amll', { id: 25 }))
  await assert.rejects(api('/lyrics/search', { q: ' ' }))
})

test('automatic search rejects namesakes and requires timing checks for alternate QQ recordings', async (t) => {
  const { origin } = await catalogServer(t)
  const local = globalThis.fetch
  const recording = { mid: '004ewwlC2ertsX', title: 'Running Up That Hill', artist: 'Meg Myers' }
  const items = [
    { id: 1, qqMusicIds: ['004NQoQa1L4lTL'], musicNames: [recording.title], artistNames: ['Kate Bush'] },
    { id: 2, qqMusicIds: [], musicNames: [recording.title], artistNames: [recording.artist] },
  ]
  const ttml = '<tt><body/></tt>'
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url.origin === origin) return local(url, init)
    const { searchParams } = new URL(url)
    if (searchParams.has('q')) return Response.json({ status: 200, data: { items } })
    if (searchParams.has('id')) {
      const item = items.find((item) => item.id === Number(searchParams.get('id')))
      return Response.json({ status: 200, data: { ...item, lyrics: ttml } })
    }
    return new Response(null, { status: 404 })
  })
  assert.deepEqual(await api('/lyrics/amll', recording), { ttml: null })
  items.push({ id: 3, qqMusicIds: ['alternate'], musicNames: [recording.title], artistNames: ['MEG MYERS'] })
  assert.deepEqual(await api('/lyrics/amll', recording), { ttml, verifyTiming: true })
  items.push({ id: 4, qqMusicIds: [recording.mid] })
  assert.deepEqual(await api('/lyrics/amll', recording), { ttml })
})

test('AMLL keeps NetEase exact IDs, alternate timings and manual editions separate from QQ', async (t) => {
  const { origin } = await catalogServer(t)
  const local = globalThis.fetch
  const calls = []
  const cloud = { id: 2, ncmMusicIds: ['42'], artistNames: ['North'], musicNames: ['Sample'], lyrics: '<tt>cloud</tt>' }
  const qq = { ...cloud, id: 1, ncmMusicIds: [], qqMusicIds: ['42'], lyrics: '<tt>qq</tt>' }
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url.origin === origin) return local(url, init)
    const upstream = new URL(url)
    calls.push(upstream.pathname + upstream.search)
    const params = upstream.searchParams
    if (params.has('q')) return Response.json({ status: 200, data: { items: [qq, cloud] } })
    if (params.get('ncmMusicId') === '77') return new Response(null, { status: 404 })
    if (params.get('ncmMusicId') === '88') return new Response(null, { status: 503 })
    if (upstream.pathname.endsWith('/ncm-lyrics/88.ttml')) return new Response('<tt>mirror</tt>')
    return Response.json({ status: 200, data: params.has('qqMusicId') || params.get('id') === '1' ? qq : cloud })
  })
  const source = 'netease'
  assert.equal((await api('/lyrics/amll', { mid: '42', source })).ttml, cloud.lyrics)
  assert.equal(calls[0], '/v1/lyrics/get?ncmMusicId=42')
  assert.equal((await api('/lyrics/amll', { mid: '42' })).ttml, qq.lyrics)
  assert.equal((await api('/lyrics/amll', { mid: '88', source })).ttml, '<tt>mirror</tt>')
  assert.deepEqual(await api('/lyrics/amll', { mid: '77', source, title: 'Sample', artist: 'North' }), {
    ttml: cloud.lyrics,
    verifyTiming: true,
  })
  assert.deepEqual(
    (await api('/lyrics/search', { q: 'Sample', source })).items.map((i) => i.id),
    [2],
  )
  assert.deepEqual(
    (await api('/lyrics/search', { q: 'Sample', source: 'local' })).items.map((i) => i.id),
    [1, 2],
  )
  assert.equal((await api('/lyrics/amll', { id: 2, source })).ttml, cloud.lyrics)
  await assert.rejects(api('/lyrics/amll', { id: 1, source }), /已下架/)
  await assert.rejects(api('/lyrics/amll', { mid: 'qqMid', source }))
  await assert.rejects(api('/lyrics/amll', { mid: '42', source: 'unsupported' }))
})

test('room IDs resolve the exact recording and media file without a placeholder MID', async (t) => {
  const { origin } = await catalogServer(t)
  const local = globalThis.fetch
  const track = { id: 98149, mid: '00433DrP4D7ijF', title: 'You Raise Me Up', file: { media_mid: '000qY2Hj2grUjV' } }
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url.origin === origin) return local(url, init)
    const { param } = JSON.parse(init.body).req_0
    if ('song_mid' in param) return Response.json({ code: 0, req_0: { code: 404, data: {} } })
    const track_info = param.song_id === 98150 ? { id: 0, mid: '' } : track
    return Response.json({ code: 0, req_0: { code: 0, data: { track_info } } })
  })
  const resolved = song(await api('/catalog/song/98149'))
  assert.equal(resolved.mid, track.mid)
  assert.equal(resolved.mediaMid, track.file.media_mid)
  const lookup = (id) => local(`${origin}/api/catalog/song/${id}`, { headers: { 'X-Moff': '1' } })
  assert.equal((await lookup('invalid')).status, 400)
  assert.equal((await lookup(98150)).status, 422)
  assert.equal((await lookup(98151)).status, 502, 'never play a different recording')
})

test('signed-in search handles mobile song highlights and desktop category links', async (t) => {
  const { origin, directory } = await catalogServer(t)
  const require = createRequire(import.meta.url)
  const root = dirname(require.resolve('@yakult-green-tea/qq-music-api/serverless'))
  const { createSealedSessionResolver } = require(join(root, 'sealedResolver.js'))
  const current = process.env.QQ_SESSION_SECRET || readFileSync(join(directory, 'key'), 'utf8')
  const token = await createSealedSessionResolver({ secrets: { current } }).issue({
    credential: { musicid: '12345', musickey: 'k'.repeat(43), loginType: 6 },
    expiresAt: Date.now() + 60000,
  })
  const local = globalThis.fetch
  const track = {
    id: 12,
    mid: 'track',
    type: 1,
    title: '<em>星空</em>',
    singer: [{ mid: 'artist', name: '樂團' }],
    file: { media_mid: 'file' },
  }
  const categories = [
    { item_song: [track, { ...track, mid: 'ordinary', type: '1' }, { ...track, mid: 'special', type: 13 }] },
    { singer: { list: [{ singerMID: 'artist', singerName: '<em>樂團</em>' }] } },
    { album: { list: [{ albumMID: 'record', albumName: '星空', singerName: '樂團' }] } },
    { songlist: { list: [{ dissid: '321', dissname: '星空', creator: { name: '歌迷' } }] } },
  ]
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url.origin === origin) {
      return local(url, { ...init, headers: { ...init.headers, Cookie: `qqmusic_session=${token}` } })
    }
    const { comm, req_0: request } = JSON.parse(init.body)
    const { search_type: type, searchid, query, page_num: page } = request.param
    if (query === 'Westlife') {
      const lite = request.method === 'DoSearchForQQMusicLite'
      const item_song = lite ? [{ mid: 'westlife', title: 'You Raise Me Up' }] : []
      const data = { body: { item_song }, meta: { nextpage: -1, estimate_sum: 0 } }
      return Response.json({ code: 0, req_0: { code: 0, data } })
    }
    const mobile = type === 0
    if (
      !init.headers.Cookie ||
      comm.ct !== (mobile ? 11 : 19) ||
      request.method !== (mobile ? 'DoSearchForQQMusicMobile' : 'DoSearchForQQMusicDesktop') ||
      !/^\d{17,18}$/.test(searchid) ||
      query !== '星空'
    ) {
      return Response.json({ code: 0, req_0: { code: 2001 } })
    }
    const body = page === 1 ? categories[type] : { item_song: [] }
    return Response.json({ code: 0, req_0: { code: 0, data: { body, meta: { nextpage: '3' } } } })
  })
  const search = (type, page = 1) => api('/search', { keyword: ' 星空 ', type, page })
  const first = await search('song')
  const hit = song(first.items[0])
  assert.deepEqual([hit.name, hit.mid, hit.mediaMid, hit.artists[0].mid], ['星空', 'track', 'file', 'artist'])
  assert.deepEqual(
    first.items.map((item) => item.type),
    [0, 0, 13],
  )
  assert.equal(first.next, 3)
  const last = await search('song', first.next)
  assert.deepEqual([last.items, last.more], [[], false])
  assert.deepEqual(singer((await search('singer')).items[0]), { mid: 'artist', name: '樂團' })
  const record = album((await search('album')).items[0])
  assert.deepEqual([record.mid, record.artist], ['record', '樂團'])
  const list = playlist((await search('playlist')).items[0])
  assert.deepEqual([list.id, list.owner], ['321', '歌迷'])
  const recovered = await api('/search', { keyword: 'Westlife' })
  assert.equal(recovered.items[0].title, 'You Raise Me Up')
})

test('search switches only a rejected first page to Lite and keeps subsequent results in order', async (t) => {
  const { origin } = await catalogServer(t)
  const local = globalThis.fetch
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url.origin === origin) return local(url, init)
    const { method, param } = JSON.parse(init.body).req_0
    const page = param.page_num
    const lite = method === 'DoSearchForQQMusicLite'
    if (!lite && (page === 1 || param.query === 'Other')) return Response.json({ code: 0, req_0: { code: 2001 } })
    const body = lite
      ? { item_song: [{ mid: `hit${page}`, title: 'Song' }] }
      : { song: { list: [{ mid: 'hit1', title: 'Different ranking' }] } }
    const data = { body, meta: { nextPage: 2 } }
    return Response.json({ code: 0, req_0: { code: 0, data } })
  })
  const first = await api('/search', { keyword: 'Song' })
  const second = await api('/search', { keyword: 'Song', page: first.next, source: first.source })
  assert.deepEqual([first.items[0].mid, second.items[0].mid, second.more], ['hit1', 'hit2', false])
  await assert.rejects(api('/search', { keyword: 'Other', page: 2 }), /暫時拒絕這次搜尋/)
})

test('empty results, malformed responses and invalid search terms remain distinct', async (t) => {
  const { origin } = await catalogServer(t)
  const local = globalThis.fetch
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url.origin === origin) return local(url, init)
    const { query } = JSON.parse(init.body).req_0.param
    const data = { body: { album: { list: query === 'Empty' ? [] : null } }, meta: { nextpage: 2 } }
    return Response.json({ code: 0, req_0: { code: 0, data } })
  })
  const result = await api('/search', { keyword: 'Empty', type: 'album' })
  assert.deepEqual([result.items, result.more], [[], false])
  await assert.rejects(api('/search', { keyword: 'Malformed', type: 'album' }), /502/)
  await assert.rejects(api('/search', { keyword: '   ' }), /400/)
  await assert.rejects(api('/search', { keyword: 'Song', type: 'unknown' }), /400/)
})

test('catalog pages follow upstream cursors even when entries are skipped', async (t) => {
  const { origin } = await catalogServer(t)
  const local = globalThis.fetch
  const signal = AbortSignal.timeout(5000)
  const track = { mid: 'abc', name: 'Song' }
  const list = { Playlist: { basic: { dissId: '45', dissName: 'List' } } }
  const fixture = {
    GetRecommendFeed: ({ From }) => ({ List: [list, {}], FromLimit: 4, HasMore: From ? 1 : true }),
    CgiGetDiss: ({ song_begin }) =>
      song_begin === 0
        ? { songlist: [track], hasmore: 1 }
        : { songlist: [track, { mid: 'next', title: 'Next' }], hasmore: 0 },
    GetSingerSongList: () => ({ song_list: [{}, { track }], total_num: 3 }),
    DoSearchForQQMusicDesktop: ({ page_num }) => ({
      body: { song: { list: [track] } },
      meta: { nextPage: page_num === 1 ? 3 : 0 },
    }),
    GetAlbumList: () => ({ album_list: Array.from({ length: 13 }, (_, id) => ({ id })), total_num: 15 }),
    GetAlbumSongList: ({ begin }) =>
      begin === 0
        ? { song_list: [{}, track], total_num: 3 }
        : { songList: [{ mid: String(begin), name: 'Last' }], has_more: '0', total: 4 },
    GetRadarSong: ({ Page }) => ({ vecSongs: Page === 2 ? [] : [{ track }], has_more: 1 }),
  }
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url.origin === origin) {
      if (url.pathname === '/api/getAlbumInfo') return Response.json({ response: { data: { name: 'Record' } } })
      if (url.pathname === '/api/user/playlist')
        return Response.json({
          playlist: [
            null,
            { tid: 5, dirid: 3, dirname: ' ' },
            { tid: 4, dirid: 201, dirname: 'Likes' },
            { tid: 5, dirid: 3, dirname: 'Private', moffOwned: true },
            { tid: 5, name: 'Public' },
          ],
        })
      return local(url, init)
    }
    const { method, param } = JSON.parse(init.body).req_0
    return Response.json({ code: 0, req_0: { code: 0, data: fixture[method](param) } })
  })
  const first = await recommended({ pageParam: 0, signal })
  assert.equal(first.next, 2)
  assert.deepEqual(
    first.items.map((item) => item.name),
    ['List'],
  )
  assert.equal((await recommended({ pageParam: first.next, signal })).next, undefined)
  assert.deepEqual(
    (await collection('playlist', '45', signal)).tracks.map((t) => t.mid),
    ['abc', 'next'],
  )
  const singer = await api('/singer/songs', { mid: 'band' })
  assert.deepEqual([singer.songs, singer.next, singer.more], [[track], 2, true])
  const search = await api('/search', { keyword: 'Song' })
  assert.equal(search.next, 3)
  assert.equal((await api('/search', { keyword: 'Song', page: search.next })).more, false)
  const albums = await api('/catalog/artist-albums/band')
  assert.deepEqual([albums.items.at(-1).id, albums.next, albums.more], [11, 12, true])
  const record = await collection('album', 'abc', signal)
  assert.deepEqual(
    record.tracks.map((item) => item.mid),
    ['abc', '2'],
  )
  assert.equal((await station('radar', 1, signal)).more, true)
  assert.deepEqual(await station('radar', 2, signal), { tracks: [], more: false })
  assert.equal((await station('radar', 100, signal)).more, false)
  assert.deepEqual(
    (await library({ signal })).map((p) => [p.name, p.own]),
    [['Private', true]],
  )
})

test('QQ collection cursors count unavailable rows and preserve wrapped playlist details', async (t) => {
  const { origin } = await catalogServer(t)
  const local = globalThis.fetch
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url.origin === origin) return local(url, init)
    const { method, param } = JSON.parse(init.body).req_0
    const data =
      method === 'GetAlbumList'
        ? { result: { AlbumList: [null, { albumMid: 'album' }] }, total: 3 }
        : param.song_begin === 0
          ? {
              result: {
                info: { dirName: 'List', bigpicUrl: '//example.test/list', description: 'About' },
                SongList: [null, { songInfo: { mid: 'first', title: 'First' } }, {}],
              },
              has_more: 'true',
            }
          : { songlist: [{ mid: String(param.song_begin), title: 'Last' }], hasmore: 'false', total: 9 }
    return Response.json({ code: 0, req_0: { code: 0, data } })
  })
  const result = await collection('playlist', '42', AbortSignal.timeout(5000))
  assert.deepEqual(
    result.tracks.map((track) => track.mid),
    ['first', '3'],
  )
  assert.deepEqual([result.name, result.cover, result.desc], ['List', 'https://example.test/list', 'About'])
  const albums = await api('/catalog/artist-albums/artist')
  assert.deepEqual([albums.items[0].albumMid, albums.next, albums.more], ['album', 2, true])
})

test('only a later empty QQ recommendation page ends pagination silently', async (t) => {
  await catalogServer(t)
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 422 }))
  const signal = AbortSignal.timeout(5000)
  await assert.rejects(recommended({ pageParam: 0, signal }), /目前沒有提供/)
  assert.deepEqual(await recommended({ pageParam: 30, signal }), { items: [], next: undefined })
})
