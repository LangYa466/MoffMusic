import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

// The pinned SDK lacks public routes for these collections and ID-only song lookups.
const require = createRequire(import.meta.url)
const root = dirname(require.resolve('@yakult-green-tea/qq-music-api/package.json'))
const { createSessionMusicuClient } = require(join(root, 'dist/src/services/recommend/sessionMusicu.js'))
const { failureResult } = require(join(root, 'dist/src/services/recommend/newRouteResult.js'))
const { QqApiError } = require(join(root, 'dist/src/protocol/errors.js'))

const albumPageSize = 12

function request(kind, id, offset) {
  if (kind === 'song')
    return {
      module: 'music.pf_song_detail_svr',
      method: 'get_song_detail_yqq',
      // QQ prioritizes song_mid over song_id, even for a placeholder MID.
      param: { song_type: 0, song_id: Number(id) },
    }
  if (kind === 'artist-albums')
    return {
      module: 'music.musichallAlbum.AlbumListServer',
      method: 'GetAlbumList',
      param: { singerMid: id, begin: offset, number: albumPageSize, order: 1 },
    }
  if (kind === 'album')
    return {
      module: 'music.musichallAlbum.AlbumSongList',
      method: 'GetAlbumSongList',
      param: { albumMid: id, begin: offset, num: 100, order: 2 },
    }
  return {
    module: 'music.srfDissInfo.DissInfo',
    method: 'CgiGetDiss',
    param: {
      disstid: Number(id),
      dirid: 0,
      tag: 1,
      song_begin: offset,
      song_num: 100,
      userinfo: 1,
      orderlist: 1,
      onlysonglist: 0,
    },
  }
}

export async function catalogPage(req, res) {
  const { kind, id } = req.params
  const offset = Number(req.query.offset ?? 0)
  const numeric = kind === 'playlist' || kind === 'song'
  const validId = numeric ? /^[1-9]\d{0,14}$/.test(id) : /^[A-Za-z0-9]{1,64}$/.test(id)
  if (
    !['album', 'playlist', 'artist-albums', 'song'].includes(kind) ||
    !validId ||
    !Number.isSafeInteger(offset) ||
    offset < 0
  ) {
    return res.status(400).json({ code: 400 })
  }
  try {
    const data = await createSessionMusicuClient(null).execute({
      ...request(kind, id, offset),
      readOnly: true,
      operation: `catalog.${kind}`,
      decode(value) {
        if (!value || (value.code != null && value.code !== 0)) throw new QqApiError('invalid-response')
        return value
      },
    })
    if (kind === 'song') {
      const track = data.track_info
      if (!track?.mid) throw new QqApiError('not-found')
      if (Number(track.id) !== Number(id)) throw new QqApiError('invalid-response')
      return res.json({ track })
    }
    const albums = kind === 'artist-albums'
    let items = albums ? (data.albumList ?? data.album_list) : (data.songlist ?? data.songList ?? data.song_list)
    if (!Array.isArray(items)) throw new QqApiError('invalid-response')
    if (albums && items.length > albumPageSize) items = items.slice(0, albumPageSize)
    const next = offset + items.length
    const total = Number(data.total_song_num ?? data.totalNum ?? data.total_num ?? data.total)
    const flag = data.hasmore ?? data.has_more ?? data.hasMore
    const more = items.length > 0 && (flag == null ? next < total : Number(flag) === 1)
    const info = data.dirinfo
    return res.json({
      items,
      next,
      more,
      title: info?.title || info?.dirname,
      cover: info?.picurl || info?.picUrl,
      desc: info?.desc,
    })
  } catch (error) {
    const result = failureResult(`catalog.${kind}`, error)
    return res.status(result.status).json(result.body)
  }
}
