import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronRight, RefreshCw, Search } from 'lucide-react'
import { useMemo, useState } from 'react'
import {
  album,
  api,
  art,
  categories,
  collection,
  library,
  playlist,
  recommended,
  singer,
  songs,
  station,
  stations,
  text,
  time,
  trackInfo,
  type Category,
  type Group,
  type Playlist,
} from './catalog'
import { usePlayer } from './player'
import { useText } from './language'
import {
  Artists,
  Cover,
  Feedback,
  link,
  LoginButton,
  playlistLink,
  TrackList,
  TrackSection,
  useAccount,
  useLibraryLikes,
} from './shared'

function Playlists({ items }: { items: Playlist[] }) {
  const tr = useText()
  if (!items.length) return <p className="feedback">{tr('目前沒有歌單')}</p>
  return (
    <div className="grid">
      {items.map((p, i) => (
        <a className="tile" key={p.id} href={playlistLink(p)}>
          <Cover src={p.cover} eager={i < 4} />
          <b>{tr(p.name)}</b>
          <small>{tr(p.owner) || (p.count != null ? `${p.count} 首歌曲` : '')}</small>
        </a>
      ))}
    </div>
  )
}
function StationArt({ kind }: { kind: string }) {
  const today = new Date()
  return (
    <svg className="station-art" viewBox="0 0 220 150" aria-hidden="true" fill="none" stroke="currentColor">
      {kind === 'daily' ? (
        <g transform="rotate(12 136 78)">
          <rect x="73" y="25" width="118" height="117" rx="12" fill="currentColor" opacity=".24" />
          <rect x="78" y="18" width="118" height="117" rx="12" fill="currentColor" opacity=".52" />
          <rect x="83" y="11" width="118" height="117" rx="12" fill="currentColor" />
          <path d="M104 30H180" stroke="#bb2850" strokeWidth="3" strokeLinecap="round" />
          <text
            x="142"
            y="106"
            textAnchor="middle"
            fill="#bb2850"
            stroke="none"
            fontWeight="750"
            fontSize="83"
            letterSpacing="-5"
          >
            {today.getDate()}
          </text>
        </g>
      ) : kind === 'guess' ? (
        <g transform="rotate(-12 130 75)">
          {Array.from({ length: 24 }, (_, i) => {
            const x = (i / 23) * 2 - 1
            const top = 47 - 35 * Math.sqrt(Math.max(0, 1 - (Math.abs(x) * 2 - 1) ** 2))
            const bottom = 139 - 83 * Math.abs(x) ** 1.32
            return <path key={i} d={`M${54 + i * 7} ${top}V${bottom}`} strokeWidth="4" strokeLinecap="round" />
          })}
        </g>
      ) : (
        <g transform="translate(143 71)">
          {[18, 35, 52, 69, 86, 103].map((r) => (
            <circle key={r} r={r} strokeWidth="1.8" opacity={1 - r / 145} />
          ))}
          <path d="M0 0L60 -84M0 0L92 -46" strokeWidth="2" />
          <path d="M0 0L60 -84A103 103 0 0 1 92 -46Z" fill="currentColor" opacity=".3" />
          <circle r="8" fill="currentColor" />
          <circle cx="-28" cy="-44" r="6" fill="currentColor" />
          <circle cx="47" cy="50" r="5" fill="currentColor" />
        </g>
      )}
    </svg>
  )
}
export function Today({ home = false }: { home?: boolean }) {
  const tr = useText()
  const list = useInfiniteQuery({
    queryKey: ['today'],
    queryFn: recommended,
    initialPageParam: 0,
    getNextPageParam: (last, pages) => {
      if (pages.length === 1) return last.next
      const previous = new Set(pages.slice(0, -1).flatMap((p) => p.items.map((item) => item.id)))
      return last.items.some((item) => !previous.has(item.id)) ? last.next : undefined
    },
  })
  const items = useMemo(
    () => [...new Map(list.data?.pages.flatMap((p) => p.items.map((item) => [item.id, item] as const))).values()],
    [list.data],
  )
  return (
    <>
      {home && (
        <>
          <h1>{tr('首頁')}</h1>
          <div className="stations">
            {Object.entries(stations).map(([kind, title]) => (
              <a key={kind} href={'#' + kind} className={'station ' + kind}>
                <StationArt kind={kind} />
                <strong>{tr(title)}</strong>
              </a>
            ))}
          </div>
        </>
      )}
      <div className="line">
        <h2>
          <a href="#today">
            {tr('今日歌單')} {home && <ChevronRight size={20} />}
          </a>
        </h2>
        <button title={tr('更新歌單')} disabled={list.isFetching} onClick={() => list.refetch()}>
          <RefreshCw size={18} />
        </button>
      </div>
      {list.data && <Playlists items={items} />}
      {list.hasNextPage && (
        <button className="more" disabled={list.isFetching} onClick={() => list.fetchNextPage()}>
          {tr('載入更多歌單')}
        </button>
      )}
      {list.isPending && (
        <div className="grid loading" role="status" aria-label={tr('載入歌單')}>
          {Array.from({ length: 8 }, (_, i) => (
            <span className="art" key={i} />
          ))}
        </div>
      )}
      {list.error && <Feedback error={list.error} retry={list.refetch} />}
    </>
  )
}
export function Radio({ group }: { group: Group }) {
  const tr = useText()
  const q = useInfiniteQuery({
    queryKey: ['radio', group],
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) => station(group, pageParam, signal),
    getNextPageParam: (last, _, n) => (last.more ? n + 1 : undefined),
  })
  const tracks = useMemo(() => q.data?.pages.flatMap((p) => p.tracks), [q.data])
  const source = q.hasNextPage && q.data ? { group, page: q.data.pages.length + 1 } : undefined
  return (
    <>
      <h1>{tr(stations[group])}</h1>
      {tracks && <TrackSection tracks={tracks} source={source} />}
      {(q.isPending || q.error) && <Feedback error={q.error} retry={q.refetch} />}
      {q.hasNextPage && (
        <button className="more" disabled={q.isFetching} onClick={() => q.fetchNextPage()}>
          {tr('載入更多歌曲')}
        </button>
      )}
    </>
  )
}
export function useLists() {
  const account = useAccount()
  return useQuery({ queryKey: ['library'], queryFn: library, enabled: !!account.data })
}
export function Library({ liked }: { liked: boolean }) {
  const tr = useText()
  const account = useAccount()
  const likes = useLibraryLikes()
  const lists = useLists()
  const q = liked ? likes : lists
  return (
    <>
      <h1>{tr(liked ? '我喜歡' : '我的歌單')}</h1>
      {!account.data ? (
        <LoginButton />
      ) : !q.data ? (
        <Feedback error={q.error} retry={q.refetch} />
      ) : liked ? (
        <TrackSection tracks={likes.data!} />
      ) : (
        <Playlists items={lists.data!} />
      )}
    </>
  )
}
export function SearchPage({ keyword, category }: { keyword: string; category: Category }) {
  const tr = useText()
  const q = useInfiniteQuery({
    queryKey: ['search', keyword, category],
    initialPageParam: { page: 1 },
    enabled: !!keyword,
    queryFn: ({ pageParam, signal }) =>
      api('/search', { keyword, type: category, ...pageParam, limit: 20 }, undefined, signal),
    getNextPageParam: (last) =>
      last.more ? { page: last.next as number, ...(last.source === 'lite' && { source: 'lite' }) } : undefined,
  })
  const items = useMemo(() => q.data?.pages.flatMap((p) => p.items) || [], [q.data])
  const results = useMemo(() => (category === 'song' ? songs(items) : []), [category, items])
  return (
    <>
      <h1>{tr(keyword ? `「${keyword}」的搜尋結果` : '搜尋')}</h1>
      <div className="filters">
        {Object.entries(categories).map(([type, title]) => (
          <a
            key={type}
            className={type === category ? 'active' : ''}
            href={`#search?${new URLSearchParams({ keyword, type })}`}
          >
            {tr(title)}
          </a>
        ))}
      </div>
      {!keyword ? (
        <p>{tr('輸入歌曲、專輯、歌手或歌單名稱。')}</p>
      ) : (
        <>
          {q.data &&
            (!items.length ? (
              <p>{tr(`找不到符合的${categories[category]}，請換個關鍵字。`)}</p>
            ) : category === 'song' ? (
              <TrackSection tracks={results} />
            ) : category === 'playlist' ? (
              <Playlists items={items.map((p) => playlist(p))} />
            ) : (
              <div className="grid">
                {items.map((raw) => {
                  const artist = category === 'singer'
                  const item = artist ? { ...singer(raw), artist: '', cover: '' } : album(raw)
                  return (
                    <a
                      key={item.mid}
                      className={'tile' + (artist ? ' round' : '')}
                      href={link(artist ? 'artist' : 'album', item.mid, item.name)}
                    >
                      <Cover src={item.cover || art(item.mid, artist)} />
                      <b>{tr(item.name)}</b>
                      {!artist && <small>{tr(item.artist)}</small>}
                    </a>
                  )
                })}
              </div>
            ))}
          {(q.isPending || q.error) && (
            <Feedback error={q.error} retry={q.isFetchNextPageError ? q.fetchNextPage : q.refetch} />
          )}
          {q.hasNextPage && !q.isFetchNextPageError && (
            <button className="more" disabled={q.isFetching} onClick={() => q.fetchNextPage()}>
              {tr('載入更多')}
            </button>
          )}
        </>
      )}
    </>
  )
}
export function SearchBar({ keyword, category }: { keyword: string; category: string }) {
  const tr = useText()
  const client = useQueryClient()
  const [query, setQuery] = useState(keyword)
  return (
    <form
      className="search"
      onSubmit={(e) => {
        e.preventDefault()
        const value = query.trim()
        if (!value) return
        const target = '#search?' + new URLSearchParams({ keyword: value, type: category })
        if (target !== location.hash) location.hash = target
        else void client.resetQueries({ queryKey: ['search', value, category], exact: true })
      }}
    >
      <Search size={17} />
      <input
        type="search"
        aria-label={tr('搜尋')}
        placeholder={tr('搜尋歌曲、歌手、專輯')}
        value={query}
        maxLength={60}
        enterKeyHint="search"
        onChange={(e) => setQuery(e.target.value)}
      />
      {!query && <kbd>{navigator.platform.startsWith('Mac') ? '⌘ K' : 'Ctrl K'}</kbd>}
    </form>
  )
}
function Description({ content }: { content: string }) {
  const tr = useText()
  const [expanded, setExpanded] = useState(false)
  if (!content) return null
  const expandable = content.length > 80 || content.split('\n').length > 3
  return (
    <div className="description">
      <p className={expanded || !expandable ? '' : 'clamped'}>{tr(content)}</p>
      {expandable && (
        <button aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {tr(expanded ? '收起' : '顯示更多')}
        </button>
      )}
    </div>
  )
}
export function RecordPage({ kind, id, name, cover }: { kind: string; id: string; name: string; cover: string }) {
  const tr = useText()
  const q = useQuery({ queryKey: [kind, id], queryFn: ({ signal }) => collection(kind, id, signal) })
  if (!q.data) return <Feedback error={q.error} retry={q.refetch} />
  const { tracks, desc } = q.data
  return (
    <>
      <header className="detail">
        <Cover src={q.data.cover || cover || tracks[0]?.album.cover} eager />
        <div>
          <h1>{tr(q.data.name || name)}</h1>
          {kind === 'album' && tracks.length > 0 && <Artists list={tracks[0].artists} />}
          <Description content={desc} />
        </div>
      </header>
      <TrackSection tracks={tracks} album={kind === 'album'} />
    </>
  )
}
export function ArtistPage({ id, name }: { id: string; name: string }) {
  const tr = useText()
  const [showAlbums, setShowAlbums] = useState(false)
  const albums = useInfiniteQuery({
    queryKey: ['artist-albums', id],
    initialPageParam: 0,
    enabled: showAlbums,
    queryFn: ({ pageParam, signal }) => api('/catalog/artist-albums/' + id, { offset: pageParam }, undefined, signal),
    getNextPageParam: (last) => (last.more ? (last.next as number) : undefined),
  })
  const bio = useQuery({
    queryKey: ['artist', id],
    queryFn: async ({ signal }) => (await api('/singer/detail', { mid: id }, undefined, signal)).singer,
  })
  const q = useInfiniteQuery({
    queryKey: ['artist-songs', id],
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) =>
      api('/singer/songs', { mid: id, offset: pageParam, limit: 30 }, undefined, signal),
    getNextPageParam: (last) => (last.more ? (last.next as number) : undefined),
  })
  const info = bio.data
  const tracks = useMemo(() => q.data && songs(q.data.pages.flatMap((p) => p.songs)), [q.data])
  return (
    <>
      <header className="detail round">
        <Cover src={art(id, true)} eager />
        <div>
          <h1>{tr(text(info?.name) || name)}</h1>
          <small>{tr([info?.foreignName, info?.birthday].filter(Boolean).join(' / '))}</small>
          <Description content={text(info?.desc || info?.wiki)} />
          {bio.error && <button onClick={() => bio.refetch()}>{tr('重新載入歌手介紹')}</button>}
        </div>
      </header>
      <div className="filters">
        <button className={showAlbums ? '' : 'active'} aria-pressed={!showAlbums} onClick={() => setShowAlbums(false)}>
          歌曲
        </button>
        <button className={showAlbums ? 'active' : ''} aria-pressed={showAlbums} onClick={() => setShowAlbums(true)}>
          {tr('專輯')}
        </button>
      </div>
      {showAlbums ? (
        <>
          {!albums.data && <Feedback error={albums.error} retry={albums.refetch} />}
          {albums.data && (
            <div className="grid">
              {albums.data.pages
                .flatMap((p) => p.items)
                .map(album)
                .map((a) => (
                  <a className="tile" key={a.mid} href={link('album', a.mid, a.name)}>
                    <Cover src={a.cover} />
                    <b>{tr(a.name)}</b>
                    <small>{tr(a.artist || info?.name || name)}</small>
                  </a>
                ))}
            </div>
          )}
          {albums.data && !albums.data.pages[0].items.length && <p className="feedback">{tr('目前沒有專輯')}</p>}
          {albums.hasNextPage && (
            <button className="more" disabled={albums.isFetching} onClick={() => albums.fetchNextPage()}>
              {tr('載入更多專輯')}
            </button>
          )}
        </>
      ) : (
        <>
          {tracks && <TrackSection tracks={tracks} />}
          {(q.error || q.isPending) && <Feedback error={q.error} retry={q.refetch} />}
          {q.hasNextPage && (
            <button className="more" disabled={q.isFetching} onClick={() => q.fetchNextPage()}>
              {tr('載入更多歌曲')}
            </button>
          )}
        </>
      )}
    </>
  )
}
export function SongPage({ id }: { id: string }) {
  const tr = useText()
  const local = usePlayer((s) => s.files.find((t) => t.mid === id))
  const gone = !local && id.startsWith('blob:')
  const q = useQuery({ queryKey: ['song', id], queryFn: () => trackInfo(id), enabled: !local && !gone })
  if (gone)
    return (
      <p>
        {tr('這首歌已不在本機清單中。')}
        <a className="action" href="#local">
          {tr('重新開啟本機音樂')}
        </a>
      </p>
    )
  const t = local || q.data?.track
  if (!t) return <Feedback error={q.error} retry={q.refetch} />
  return (
    <>
      <header className="detail">
        <Cover src={t.album.cover} />
        <div>
          <h1>{tr(t.name)}</h1>
          <Artists list={t.artists} />
          <p>{tr(t.subtitle)}</p>
        </div>
      </header>
      <TrackList tracks={[t]} />
      <h2>{tr('歌曲介紹')}</h2>
      <dl>
        {Object.entries({ 專輯: t.album.name, 發行日期: t.published, 時長: time(t.duration), ...q.data?.fields })
          .filter(([, v]) => v)
          .map(([key, v]) => (
            <div key={key}>
              <dt>{tr(key)}</dt>
              <dd>{tr(v)}</dd>
            </div>
          ))}
      </dl>
    </>
  )
}
