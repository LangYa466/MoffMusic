import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

// The pinned SDK has no public routes for these MusicU collections.
const require = createRequire(import.meta.url)
const root = dirname(require.resolve('@yakult-green-tea/qq-music-api/package.json'))
const { createSessionMusicuClient } = require(join(root, 'dist/src/services/recommend/sessionMusicu.js'))
const { failureResult } = require(join(root, 'dist/src/services/recommend/newRouteResult.js'))
const { QqApiError } = require(join(root, 'dist/src/protocol/errors.js'))

function request(kind, id, offset) {
  if (kind === 'artist-albums') return {
    module: 'music.musichallAlbum.AlbumListServer', method: 'GetAlbumList',
    param: { singerMid: id, begin: offset, number: 12, order: 1 },
  }
  if (kind === 'album') return {
    module: 'music.musichallAlbum.AlbumSongList', method: 'GetAlbumSongList',
    param: { albumMid: id, begin: offset, num: 100, order: 2 },
  }
  return {
    module: 'music.srfDissInfo.DissInfo', method: 'CgiGetDiss',
    param: { disstid: Number(id), dirid: 0, tag: 1, song_begin: offset, song_num: 100, userinfo: 1, orderlist: 1, onlysonglist: 0 },
  }
}

export async function catalogPage(req, res) {
  const { kind, id } = req.params
  const offset = Number(req.query.offset ?? 0)
  const validId = kind === 'playlist' ? /^[1-9]\d{0,14}$/.test(id) : /^[A-Za-z0-9]{1,64}$/.test(id)
  if (!['album', 'playlist', 'artist-albums'].includes(kind) || !validId || !Number.isSafeInteger(offset) || offset < 0) {
    return res.status(400).json({ code: 400 })
  }
  try {
    const data = await createSessionMusicuClient(null).execute({
      ...request(kind, id, offset), readOnly: true, operation: `catalog.${kind}`,
      decode(value) {
        if (!value || (value.code != null && value.code !== 0)) throw new QqApiError('invalid-response')
        return value
      },
    })
    const items = kind === 'playlist' ? data.songlist : kind === 'album' ? data.songList : data.albumList
    if (!Array.isArray(items)) throw new QqApiError('invalid-response')
    const next = offset + items.length
    const total = Number(data.total_song_num ?? data.totalNum ?? data.total)
    const more = items.length > 0 && (Number.isFinite(total) ? next < total : !!data.hasmore)
    const info = data.dirinfo
    return res.json({ items, next, more, title: info?.title, cover: info?.picurl, desc: info?.desc })
  } catch (error) {
    const result = failureResult(`catalog.${kind}`, error)
    return res.status(result.status).json(result.body)
  }
}
