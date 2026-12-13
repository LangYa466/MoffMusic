import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { startServer } from '../server.mjs'
import { api, album, collection, library, playlist, recommended, song, station } from '../src/catalog.ts'

test('legacy and nested metadata retain usable links and media identifiers', () => {
  const track = song({ Track: { mid: 'track', media_mid: 'file', album: { title: 'Record' }, albumMid: 'album' } })
  assert.equal(track.mediaMid, 'file')
  assert.equal(track.album.mid, 'album')
  assert.match(track.album.cover, /album\.jpg/)
  assert.equal(album({ albumInfo: { pmid: 'record', artistName: 'Band' } }).artist, 'Band')
  assert.equal(album({ pmid: 'record' }).mid, 'record')
  const list = playlist({ dissId: 42, dissName: 'List', imgUrl: '//example.com/list' })
  assert.deepEqual([list.id, list.name, list.cover], ['42', 'List', 'https://example.com/list'])
})

test('catalog pages follow upstream cursors even when entries are skipped', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'moff-catalog-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const server = await startServer({ port: 0, directory })
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const origin = `http://127.0.0.1:${server.address().port}`
  globalThis.location = { origin }
  t.after(() => {
    delete globalThis.location
  })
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
    DoSearchForQQMusicLite: ({ page_num }) => ({
      body: { item_song: [track] },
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
            { tid: 4, dirid: 201, dirname: 'Likes' },
            { tid: 5, dirid: 3, dirname: 'Private' },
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
