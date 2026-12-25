import { randomInt } from 'node:crypto'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

// The pinned SDK only exposes Lite search and lacks some catalog routes.
const require = createRequire(import.meta.url)
const root = join(dirname(require.resolve('@yakult-green-tea/qq-music-api/package.json')), 'dist/src')
const { createSessionMusicuClient } = require(join(root, 'services/recommend/sessionMusicu.js'))
const { failureResult, okResult } = require(join(root, 'services/recommend/newRouteResult.js'))
const { keywordOf, searchTypeOf, searchResult } = require(join(root, 'services/search/search.js'))
const { credentialMusicId } = require(join(root, 'services/auth/androidDevice.js'))
const { credentialCookieHeader } = require(join(root, 'services/auth/musicuProtocol.js'))
const { WEB_PLAYER_HEADERS, webGtkOf } = require(join(root, 'protocol/clientProfiles.js'))
const { QqApiError } = require(join(root, 'protocol/errors.js'))
const { createMusicuClient } = require(join(root, 'protocol/musicu.js'))
const { createFetchTransport } = require(join(root, 'transport/fetch.js'))

const albumPageSize = 12
const searchTypes = { song: 0, singer: 1, album: 2, playlist: 3 }

function desktopSearchClient({ credential, device }) {
  return createMusicuClient({
    http: createFetchTransport(),
    comm: {
      ct: 19,
      cv: 2201,
      chid: '0',
      uin: credential ? credentialMusicId(credential) : '0',
      g_tk: webGtkOf(credential?.musickey ?? ''),
      ...(credential && { guid: device.openUdid, tmeLoginType: credential.loginType }),
    },
    headers: {
      ...WEB_PLAYER_HEADERS,
      Referer: 'https://y.qq.com/portal/player.html',
      ...(credential && { Cookie: credentialCookieHeader(credential) }),
    },
  })
}

// Lyrune's search ID reserves the low 32 bits for milliseconds since UTC midnight.
function searchId() {
  const high = BigInt(randomInt(1, 21)) << 54n
  const middle = BigInt(randomInt(0, 2 ** 22 + 1)) << 32n
  return String(high + middle + BigInt(Date.now() % 86_400_000))
}

async function searchPage({ type, keyword, page, limit }, auth, signal) {
  // Mobile song search returns empty pages without an account.
  const mobile = type === 'song' && !!auth.credential
  const client = mobile ? createSessionMusicuClient(auth) : desktopSearchClient(auth)
  const data = await client.execute(
    {
      module: 'music.search.SearchCgiService',
      method: mobile ? 'DoSearchForQQMusicMobile' : 'DoSearchForQQMusicDesktop',
      param: {
        searchid: searchId(),
        query: keyword,
        search_type: searchTypes[type],
        num_per_page: limit,
        page_num: page,
        grp: mobile ? 1 : 0,
        ...(mobile && { highlight: 1, selectors: {}, vec_selectors: [] }),
      },
      readOnly: true,
      operation: 'search',
    },
    { signal },
  )
  const category = type === 'playlist' ? 'songlist' : type
  const items = mobile ? data?.body?.item_song : data?.body?.[category]?.list
  const meta = data?.meta
  if (Number(data?.code ?? 0) !== 0 || !Array.isArray(items)) {
    throw new QqApiError('invalid-response')
  }
  for (const item of items) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new QqApiError('invalid-response')
    // QQ reports ordinary recordings as type 1 on mobile, but playback expects 0.
    if (mobile && (item.type === 1 || item.type === '1')) item.type = 0
  }
  // Mobile can return a false empty first page even with estimate_sum = 0.
  if (mobile && page === 1 && !items.length) return null
  const next = Number(meta?.nextpage ?? meta?.nextPage)
  const more = items.length > 0 && Number.isSafeInteger(next) && next > page
  return { items, total: meta?.sum, more, next: more ? next : 0 }
}

export async function catalogSearch(query, auth, signal) {
  try {
    const keyword = keywordOf(query.keyword)
    const type = searchTypeOf(query.type)
    const page = Number(query.page ?? 1)
    const limit = Number(query.limit ?? 10)
    if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(limit) || limit < 1)
      throw new QqApiError('input')
    const params = { keyword, type, page, limit: Math.min(limit, 20) }
    // Never mix rankings from different search services in a paginated list.
    if (page === 1 || query.source !== 'lite') {
      try {
        const result = await searchPage(params, auth, signal)
        if (result) return okResult({ type, page, limit: params.limit, ...result })
      } catch (error) {
        if (page !== 1 || error.upstreamCode !== 2001) throw error
      }
    }
    signal.throwIfAborted()
    const result = await searchResult(params, null, {
      fetcher: (url, init) => fetch(url, { ...init, signal: AbortSignal.any([signal, init.signal]) }),
    })
    if (result.status === 200) result.body.source = 'lite'
    return result
  } catch (error) {
    return failureResult('search', error)
  }
}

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

// MusicU can wrap the list and its metadata in a result object.
function findPage(data, key) {
  // A list nested inside a recommendation or a track is not the requested page.
  for (const page of [data, data.result, data.data, data.data?.result, data.result?.data]) {
    if (!page || typeof page !== 'object' || Array.isArray(page)) continue
    for (const name in page) {
      if (key.test(name) && Array.isArray(page[name])) return { items: page[name], page }
    }
  }
}

function hasMore(page, data, next) {
  const flag = page.hasmore ?? page.has_more ?? page.hasMore ?? data.hasmore ?? data.has_more ?? data.hasMore
  if (typeof flag === 'boolean') return flag
  if (typeof flag === 'number') return flag > 0
  if (flag === '1' || flag === 'true' || flag === 'TRUE') return true
  if (flag === '0' || flag === 'false' || flag === 'FALSE') return false
  const total = page.total_song_num ?? page.totalNum ?? page.total_num ?? page.total
  return next < Number(total ?? data.total_song_num ?? data.totalNum ?? data.total_num ?? data.total)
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
    const found = findPage(data, albums ? /^album_?list$/i : /^song_?list$/i)
    if (!found) throw new QqApiError('invalid-response')
    const { page } = found
    const rows = albums && found.items.length > albumPageSize ? found.items.slice(0, albumPageSize) : found.items
    const next = offset + rows.length
    const more = rows.length > 0 && hasMore(page, data, next)
    const info = page.dirinfo ?? data.dirinfo ?? page.info ?? data.info
    return res.json({
      items: albums ? rows.filter(Boolean) : rows,
      next,
      more,
      title: info?.title || info?.dirname || info?.dirName || info?.dissname || info?.name,
      cover: info?.bigpicUrl || info?.picurl || info?.picUrl || info?.coverUrl || info?.logo,
      desc: info?.desc || info?.description,
    })
  } catch (error) {
    const result = failureResult(`catalog.${kind}`, error)
    return res.status(result.status).json(result.body)
  }
}
