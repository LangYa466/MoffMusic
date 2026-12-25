const service = 'https://api.amll.dev/v1/lyrics/'
const mirrors = [
  'https://api.amllhub.bikonoo.com/api/v1/lyrics/',
  'https://raw.githubusercontent.com/amll-dev/amll-ttml-db/refs/heads/main/',
]
const limit = 2 * 1024 * 1024
const validMid = (mid) => typeof mid === 'string' && /^[a-zA-Z0-9]{1,64}$/.test(mid)
const validNcm = (id) => typeof id === 'string' && /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id))
const platforms = {
  qq: { field: 'qqMusicId', folder: 'qq-lyrics', valid: validMid },
  netease: { field: 'ncmMusicId', folder: 'ncm-lyrics', valid: validNcm },
}

// Public sources never receive session cookies or desktop headers.
async function load(url, res, timeout) {
  if (res.destroyed) return
  const controller = new AbortController()
  const cancel = () => controller.abort()
  res.once('close', cancel)
  try {
    const response = await fetch(url, {
      redirect: 'error',
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(timeout)]),
    })
    if (!response.ok || Number(response.headers.get('content-length')) > limit) {
      await response.body?.cancel()
      return response.status === 404 ? null : undefined
    }
    const chunks = []
    let size = 0
    for await (const chunk of response.body) {
      size += chunk.length
      if (size > limit) return
      chunks.push(chunk)
    }
    return Buffer.concat(chunks, size)
  } catch (error) {
    if (error instanceof TypeError || error instanceof DOMException || error.code === 'ECONNRESET') return
    throw error
  } finally {
    res.off('close', cancel)
  }
}

async function lookup(method, params, res) {
  const data = await load(`${service}${method}?${new URLSearchParams(params)}`, res, method === 'search' ? 6000 : 2500)
  if (!data) return data
  try {
    const result = JSON.parse(data.toString())
    if (result?.status === 200) return result.data
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
  }
}

function isTtml(value) {
  return typeof value === 'string' && /<tt[\s>]/.test(value) && value.includes('</tt>')
}

function strings(values) {
  return Array.isArray(values) ? values.filter((value) => typeof value === 'string' && value.trim()) : []
}

function recordingIds(entry, source) {
  if (source === 'local') return [...recordingIds(entry, 'qq'), ...recordingIds(entry, 'netease')]
  const { field, valid } = platforms[source]
  return strings(entry?.[field + 's']).filter(valid)
}

function normalized(value) {
  return value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
}

function sameSong(entry, source, title, artist, isrc) {
  const codes = strings(entry.isrcs)
  return (
    recordingIds(entry, source).length > 0 &&
    (!isrc || !codes.length || codes.includes(isrc)) &&
    strings(entry.musicNames).some((name) => normalized(name) === normalized(title)) &&
    strings(entry.artistNames).some((name) => normalized(name) === normalized(artist))
  )
}

export async function amllLyrics(req, res) {
  const { mid, id, title, artist, source = 'qq' } = req.query
  if (typeof source !== 'string' || !(Object.hasOwn(platforms, source) || (source === 'local' && id !== undefined)))
    return res.sendStatus(400)
  const isrc =
    typeof req.query.isrc === 'string' && /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(req.query.isrc) ? req.query.isrc : undefined
  if (id !== undefined) {
    if (typeof id !== 'string' || !/^\d+$/.test(id) || !Number.isSafeInteger(Number(id))) return res.sendStatus(400)
    const entry = await lookup('get', { id }, res)
    if (entry?.id !== Number(id) || !isTtml(entry.lyrics)) return res.sendStatus(entry === null ? 404 : 502)
    if (!recordingIds(entry, source).length) return res.sendStatus(404)
    return res.json({ ttml: entry.lyrics })
  }
  const { field, folder, valid } = platforms[source]
  if (!valid(mid)) return res.sendStatus(400)
  let entry = await lookup('get', { [field]: mid }, res)
  if (recordingIds(entry, source).includes(mid) && isTtml(entry.lyrics)) return res.json({ ttml: entry.lyrics })
  if (entry !== null) {
    for (const base of mirrors) {
      if (res.destroyed) return
      const raw = await load(`${base}${folder}/${mid}.ttml`, res, 1500)
      const ttml = raw?.toString()
      if (isTtml(ttml)) return res.json({ ttml })
    }
  }
  if (!res.destroyed && isrc) {
    entry = await lookup('get', { isrc }, res)
    const ids = recordingIds(entry, source)
    if (ids.length && strings(entry.isrcs).includes(isrc) && isTtml(entry.lyrics))
      return res.json({ ttml: entry.lyrics, verifyTiming: !ids.includes(mid) })
  }
  if (
    !res.destroyed &&
    typeof title === 'string' &&
    title.trim() &&
    title.length <= 128 &&
    typeof artist === 'string' &&
    artist.trim()
  ) {
    const data = await lookup('search', { q: title, page: 1, pageSize: 20 }, res)
    const items = Array.isArray(data?.items)
      ? data.items.filter((item) => Number.isSafeInteger(item?.id) && recordingIds(item, source).length)
      : []
    const match =
      items.find((item) => recordingIds(item, source).includes(mid)) ??
      items.find((item) => sameSong(item, source, title, artist, isrc))
    if (match && !res.destroyed) {
      const candidate = await lookup('get', { id: match.id }, res)
      if (candidate?.id === match.id && isTtml(candidate.lyrics)) {
        if (recordingIds(candidate, source).includes(mid)) return res.json({ ttml: candidate.lyrics })
        if (sameSong(candidate, source, title, artist, isrc))
          return res.json({ ttml: candidate.lyrics, verifyTiming: true })
      }
    }
  }
  if (!res.destroyed) res.json({ ttml: null })
}

export async function amllSearch(req, res) {
  const { q, page = '1', source = 'qq' } = req.query
  if (typeof source !== 'string' || !(source === 'local' || Object.hasOwn(platforms, source)))
    return res.sendStatus(400)
  if (typeof q !== 'string' || !q.trim() || q.length > 128 || typeof page !== 'string' || !/^[1-9]\d{0,4}$/.test(page))
    return res.sendStatus(400)
  const data = await lookup('search', { q: q.trim(), page, pageSize: 20 }, res)
  if (!Array.isArray(data?.items)) return res.sendStatus(502)
  const items = data.items
    .filter((item) => Number.isSafeInteger(item?.id) && item.id >= 0 && recordingIds(item, source).length)
    .map((item) => ({
      id: item.id,
      title: strings(item.musicNames)[0] || '',
      artists: strings(item.artistNames).join('、'),
      album: strings(item.albumNames)[0] || '',
      authors: strings(item.authorUsernames).join('、'),
    }))
  res.json({ items, more: data.pagination?.hasMore === true })
}

// The QQ image CDN allows display but not WebGL texture reads across origins.
export async function albumArtwork(req, res) {
  const { mid } = req.params
  if (!validMid(mid)) return res.sendStatus(400)
  const jpg = await load(`https://y.gtimg.cn/music/photo_new/T002R500x500M000${mid}.jpg`, res, 5000)
  if (!jpg || jpg[0] !== 0xff || jpg[1] !== 0xd8) return res.sendStatus(404)
  res.set('Cache-Control', 'private, max-age=86400').type('image/jpeg').send(jpg)
}
