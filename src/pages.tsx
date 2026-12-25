import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronRight, RefreshCw, Search } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  album,
  art,
  categories,
  songs,
  sources,
  stations,
  text,
  time,
  type Album,
  type Category,
  type Group,
  type Playlist,
  type Song,
  type Source,
} from './catalog'
import { artistAlbums, artistDetail, artistSongs, collection, recommended, search, station, trackInfo } from './music'
import { neteaseAlbum, neteaseSongs } from './netease'
import { resolveSource } from './source'
import { usePlayer } from './player'
import { useText } from './language'
import { PlatformMark } from './icons'
import { useLocalLikes } from './local-likes'
import { useSearchHistory } from './search-history'
import {
  Artists,
  Cover,
  Feedback,
  heartPlaylistName,
  link,
  LoginButton,
  playlistLink,
  TrackList,
  TrackSection,
  useAccount,
  useLikes,
  usePlaylists,
} from './shared'

function Playlists({ items }: { items: Playlist[] }) {
  const tr = useText()
  if (!items.length) return <p className="feedback">{tr('目前沒有歌單')}</p>
  return (
    <div className="grid">
      {items.map((p, i) => (
        <a className="tile" key={`${p.source ?? 'qq'}:${p.id}`} href={playlistLink(p)}>
          <Cover src={p.cover} eager={i < 4} mark={p.source ?? 'qq'} />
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
    queryFn: ({ pageParam, signal }) => recommended({ pageParam, signal }),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => {
      if (pages.length === 1) return last.next
      const previous = new Set(pages.slice(0, -1).flatMap((p) => p.items.map((item) => `${item.source ?? 'qq'}:${item.id}`)))
      return last.items.some((item) => !previous.has(`${item.source ?? 'qq'}:${item.id}`)) ? last.next : undefined
    },
  })
  const items = useMemo(
    () => [
      ...new Map(
        list.data?.pages.flatMap((p) => p.items.map((item) => [`${item.source ?? 'qq'}:${item.id}`, item] as const)),
      ).values(),
    ],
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
export function Radio({ group, source }: { group: Group; source?: Source }) {
  const tr = useText()
  const scope: Source | 'all' = source ?? 'all'
  const q = useInfiniteQuery({
    queryKey: ['radio', group, scope],
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) => station(group, pageParam, signal, scope),
    getNextPageParam: (last, _, n) => (last.more ? n + 1 : undefined),
  })
  const tracks = useMemo(() => q.data?.pages.flatMap((p) => p.tracks), [q.data])
  const continuation = q.hasNextPage && q.data ? { group, page: q.data.pages.length + 1, scope } : undefined
  const stationLink = (value?: Source) => `#${group}${value ? `?source=${value}` : ''}`
  return (
    <>
      <h1>{tr(stations[group])}</h1>
      <div className="filters source-filters">
        {([undefined, 'qq', 'netease'] as const).map((value) => (
          <a key={value ?? 'all'} className={scope === (value ?? 'all') ? 'active' : ''} href={stationLink(value)}>
            {value && <PlatformMark source={value} size={16} />}
            {tr(value ? sources[value] : '聚合')}
          </a>
        ))}
      </div>
      {tracks && <TrackSection tracks={tracks} source={continuation} />}
      {(q.isPending || q.error) && <Feedback error={q.error} retry={q.refetch} />}
      {q.hasNextPage && (
        <button className="more" disabled={q.isFetching} onClick={() => q.fetchNextPage()}>
          {tr('載入更多歌曲')}
        </button>
      )}
    </>
  )
}
// 我的歌單是兩個平台的集合，各自登入後才會帶回該平台的清單。
export function useLists() {
  const qq = usePlaylists('qq')
  const netease = usePlaylists('netease')
  const data = useMemo(() => {
    if (!qq.data && !netease.data) return undefined
    return [...(qq.data ?? []), ...(netease.data ?? [])]
  }, [qq.data, netease.data])
  return { data, error: qq.error ?? netease.error, refetch: () => Promise.all([qq.refetch(), netease.refetch()]) }
}
function LocalLikes() {
  const tr = useText()
  const items = useLocalLikes((s) => s.items)
  return (
    <>
      <h1>{tr('我喜歡')}</h1>
      {items.length ? (
        <TrackSection tracks={items} />
      ) : (
        <p className="feedback">{tr('還沒有喜歡的歌曲。按歌曲的紅心，把歌加入「資料庫（我喜歡）」。')}</p>
      )}
    </>
  )
}
function HeartTile({ source }: { source: Source }) {
  const tr = useText()
  const account = useAccount(source)
  const likes = useLikes(source)
  const name = account.data?.nickname || account.data?.nick || ''
  return (
    <a className="tile heart-tile" href={`#hearts?source=${source}`}>
      <Cover src={account.data?.avatarUrl ?? ''} mark={source} />
      <b>{tr(heartPlaylistName(name, source))}</b>
      <small>{likes.data ? `${likes.data.length} 首歌曲` : tr('紅心歌單')}</small>
    </a>
  )
}
function MyPlaylists() {
  const tr = useText()
  const qqAccount = useAccount('qq')
  const neteaseAccount = useAccount('netease')
  const lists = useLists()
  const [sort, setSort] = useState<'default' | 'name' | 'count'>('default')
  const sorted = useMemo(() => {
    const items = [...(lists.data ?? [])]
    if (sort === 'name') return items.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'))
    if (sort === 'count') return items.sort((a, b) => (b.count ?? 0) - (a.count ?? 0))
    return items
  }, [lists.data, sort])
  if (!qqAccount.data && !neteaseAccount.data) {
    return (
      <>
        <h1>{tr('我的歌單')}</h1>
        <div className="login-options">
          <LoginButton source="qq" />
          <LoginButton source="netease" />
        </div>
      </>
    )
  }
  return (
    <>
      <h1>{tr('我的歌單')}</h1>
      <div className="grid heart-grid">
        <HeartTile source="netease" />
        <HeartTile source="qq" />
      </div>
      <div className="filters">
        {(
          [
            ['default', '平台順序'],
            ['name', '名稱'],
            ['count', '歌曲數'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            className={sort === key ? 'active' : ''}
            aria-pressed={sort === key}
            onClick={() => setSort(key)}
          >
            {tr(label)}
          </button>
        ))}
      </div>
      {!lists.data ? <Feedback error={lists.error} retry={lists.refetch} /> : <Playlists items={sorted} />}
    </>
  )
}
export function Library({ liked }: { liked: boolean }) {
  return liked ? <LocalLikes /> : <MyPlaylists />
}
export function HeartPlaylist({ source }: { source: Source }) {
  const tr = useText()
  const account = useAccount(source)
  const likes = useLikes(source)
  const name = account.data?.nickname || account.data?.nick || ''
  return (
    <>
      <h1>{tr(heartPlaylistName(name, source))}</h1>
      {!account.data ? (
        <div className="login-options">
          <LoginButton source={source} />
        </div>
      ) : !likes.data ? (
        <Feedback error={likes.error} retry={likes.refetch} />
      ) : (
        <TrackSection tracks={likes.data} />
      )}
    </>
  )
}
export function SearchPage({
  keyword,
  category,
  source,
}: {
  keyword: string
  category: Category
  source?: Source
}) {
  const tr = useText()
  const history = useSearchHistory()
  const scope = source ?? 'all'
  useEffect(() => {
    if (keyword) useSearchHistory.getState().add(keyword, category)
  }, [keyword, category])
  const q = useInfiniteQuery({
    queryKey: ['search', keyword, category, scope],
    initialPageParam: { page: 1 },
    enabled: !!keyword,
    queryFn: ({ pageParam, signal }) => search(keyword, category, pageParam, 20, signal, scope),
    getNextPageParam: (last) =>
      last.more ? { page: last.next, ...(last.source === 'lite' && { source: 'lite' }) } : undefined,
  })
  const items = useMemo(() => q.data?.pages.flatMap((p) => p.items) || [], [q.data])
  const tracks = useMemo(() => (category === 'song' ? (items as Song[]) : []), [category, items])
  const end = useRef<HTMLDivElement>(null)
  const loadMore = useRef<() => void>(() => undefined)
  loadMore.current = () => {
    if (q.hasNextPage && !q.isFetchingNextPage && !q.isFetchNextPageError) void q.fetchNextPage()
  }
  useEffect(() => {
    const target = end.current
    const root = target?.closest('main')
    if (!target || !root) return
    const check = () => {
      if (root.scrollTop + root.clientHeight >= root.scrollHeight - 320) loadMore.current()
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) loadMore.current()
      },
      { root, rootMargin: '320px 0px' },
    )
    observer.observe(target)
    root.addEventListener('scroll', check, { passive: true })
    return () => {
      observer.disconnect()
      root.removeEventListener('scroll', check)
    }
  }, [items.length])
  const searchLink = (type: string, next?: Source) => {
    const params = new URLSearchParams({ keyword, type })
    if (next) params.set('source', next)
    return `#search?${params}`
  }
  return (
    <>
      <h1>{tr(keyword ? `「${keyword}」的搜尋結果` : '搜尋')}</h1>
      <div className="filters source-filters">
        {([undefined, 'qq', 'netease'] as const).map((value) => (
          <a
            key={value ?? 'all'}
            className={scope === (value ?? 'all') ? 'active' : ''}
            href={searchLink(category, value)}
          >
            {value && <PlatformMark source={value} size={16} />}
            {tr(value ? sources[value] : '聚合')}
          </a>
        ))}
      </div>
      <div className="filters">
        {Object.entries(categories).map(([type, title]) => (
          <a key={type} className={type === category ? 'active' : ''} href={searchLink(type, source)}>
            {tr(title)}
          </a>
        ))}
      </div>
      {!keyword ? (
        <>
          {history.items.length > 0 && (
            <section className="search-history">
              <h2>{tr('最近搜尋')}</h2>
              <div className="search-history-list">
                {history.items.map((item) => (
                  <span className="search-history-item" key={item.keyword}>
                    <a href={`#search?${new URLSearchParams({ keyword: item.keyword, type: item.type })}`}>
                      {item.keyword}
                    </a>
                    <button aria-label={tr('移除這筆搜尋紀錄')} onClick={() => history.remove(item.keyword)}>
                      ×
                    </button>
                  </span>
                ))}
              </div>
              <button className="search-history-clear" onClick={history.clear}>
                {tr('清除搜尋紀錄')}
              </button>
            </section>
          )}
          <p>{tr('輸入歌曲、專輯、歌手或歌單名稱。')}</p>
        </>
      ) : (
        <>
          {q.data &&
            (!items.length ? (
              <p>{tr(`找不到符合的${categories[category]}，請換個關鍵字。`)}</p>
            ) : category === 'song' ? (
              <TrackSection tracks={tracks} />
            ) : category === 'playlist' ? (
              <Playlists items={items as Playlist[]} />
            ) : (
              <div className="grid">
                {(items as Album[]).map((item) => {
                  const artist = category === 'singer'
                  return (
                    <a
                      key={`${item.source ?? 'qq'}:${item.mid}`}
                      className={'tile' + (artist ? ' round' : '')}
                      href={link(artist ? 'artist' : 'album', item.mid, item.name, '', item.source)}
                    >
                      <Cover src={('cover' in item ? item.cover : '') || art(item.mid, artist)} />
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
          <div ref={end} className="scroll-end" aria-hidden="true" />
        </>
      )}
    </>
  )
}
export function SearchBar({
  keyword,
  category,
  source,
}: {
  keyword: string
  category: string
  source?: Source
}) {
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
        const params = new URLSearchParams({ keyword: value, type: category })
        if (source) params.set('source', source)
        const target = '#search?' + params
        if (target !== location.hash) location.hash = target
        else void client.resetQueries({ queryKey: ['search', value, category, source ?? 'all'], exact: true })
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
export function RecordPage({
  kind,
  id,
  name,
  cover,
  source,
}: {
  kind: string
  id: string
  name: string
  cover: string
  source?: Source
}) {
  const tr = useText()
  const platform = resolveSource(id, source)
  const q = useQuery({
    queryKey: [kind, platform, id],
    queryFn: ({ signal }) => collection(kind, id, signal, platform),
  })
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
export function ArtistPage({ id, name, source }: { id: string; name: string; source?: Source }) {
  const tr = useText()
  const platform = resolveSource(id, source)
  const [showAlbums, setShowAlbums] = useState(false)
  const albums = useInfiniteQuery({
    queryKey: ['artist-albums', platform, id],
    initialPageParam: 0,
    enabled: showAlbums,
    queryFn: ({ pageParam, signal }) => artistAlbums(id, pageParam, signal, platform),
    getNextPageParam: (last) => (last.more ? (last.next as number) : undefined),
  })
  const bio = useQuery({
    queryKey: ['artist', platform, id],
    queryFn: ({ signal }) => artistDetail(id, signal, platform),
  })
  const q = useInfiniteQuery({
    queryKey: ['artist-songs', platform, id],
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) => artistSongs(id, pageParam, signal, platform),
    getNextPageParam: (last) => (last.more ? (last.next as number) : undefined),
  })
  const info = bio.data
  const tracks = useMemo(
    () =>
      q.data && (platform === 'netease' ? neteaseSongs : songs)(q.data.pages.flatMap((p) => p.songs)),
    [q.data, platform],
  )
  return (
    <>
      <header className="detail round">
        <Cover src={info?.cover || art(id, true)} eager />
        <div>
          <h1>{tr(text(info?.name) || name)}</h1>
          <small>{tr(info?.meta || '')}</small>
          <Description content={text(info?.desc)} />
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
                .map((raw) => (platform === 'netease' ? neteaseAlbum(raw) : album(raw)))
                .map((a) => (
                  <a className="tile" key={a.mid} href={link('album', a.mid, a.name, '', a.source)}>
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
export function SongPage({ id, source }: { id: string; source?: Source }) {
  const tr = useText()
  const platform = resolveSource(id, source)
  const local = usePlayer((s) => s.files.find((t) => t.mid === id))
  const gone = !local && id.startsWith('blob:')
  const q = useQuery({
    queryKey: ['song', platform, id],
    queryFn: ({ signal }) => trackInfo(id, signal, platform),
    enabled: !local && !gone,
  })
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
