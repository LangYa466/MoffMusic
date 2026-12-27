import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronRight, RefreshCw, Search } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  album,
  art,
  categories,
  LoginRequired,
  songs,
  sources,
  stations,
  time,
  type Album,
  type Category,
  type Group,
  type Playlist,
  type Song,
  type Source,
} from './catalog'
import {
  artistAlbums,
  artistDetail,
  artistSongs,
  collection,
  recommended,
  search,
  station,
  trackInfo,
  uniqueItems,
  nextCursor,
  nextStationPage,
  type Cursor,
} from './music'
import { neteaseAlbum, neteaseSongs } from './netease'
import { LoginButton, useAccount, useLikes, usePlaylists } from './accounts'
import { heartPlaylistName } from './favorites'
import { usePlayer } from './player'
import { useText } from './language'
import { PlatformMark } from './icons'
import { useLocalLikes } from './local-likes'
import { platforms } from './source'
import { useSearchHistory } from './search-history'
import { Artists, Cover, Feedback, link, playlistLink, TrackList, TrackSection } from './shared'

function SourceFilters({ source, href }: { source?: Source; href: (value?: Source) => string }) {
  const tr = useText()
  return (
    <div className="filters source-filters" role="group" aria-label={tr('音樂來源')}>
      {([undefined, 'qq', 'netease'] as const).map((value) => (
        <a
          key={value ?? 'all'}
          className={source === value ? 'active' : ''}
          aria-current={source === value ? 'true' : undefined}
          href={href(value)}
        >
          {value && <PlatformMark source={value} size={16} />}
          {tr(value ? sources[value] : '聚合')}
        </a>
      ))}
    </div>
  )
}

function Playlists({ items }: { items: Playlist[] }) {
  const tr = useText()
  if (!items.length) return <p className="feedback">{tr('目前沒有歌單')}</p>
  return (
    <div className="grid">
      {items.map((p, i) => (
        <a
          className="tile"
          key={`${p.source ?? 'qq'}:${p.id}`}
          href={playlistLink(p)}
          aria-label={tr(`${p.name}，${sources[p.source ?? 'qq']}`)}
        >
          <Cover src={p.cover} eager={i < 4} mark={p.source ?? 'qq'} />
          <b>{tr(p.name)}</b>
          <small>{p.count != null ? tr(`${p.count} 首歌曲${p.owner ? `，${p.owner}` : ''}`) : tr(p.owner)}</small>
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
function useRecommendationDay() {
  const [day, setDay] = useState(() => new Date().toDateString())
  useEffect(() => {
    const now = new Date()
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
    const update = () => setDay(new Date().toDateString())
    const timer = window.setTimeout(update, midnight.getTime() - now.getTime())
    window.addEventListener('focus', update)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('focus', update)
    }
  }, [day])
  return day
}

function RecommendationError({ error, retry }: { error: Error; retry: () => void }) {
  if (!(error instanceof AggregateError) || !error.errors.some((failure) => failure instanceof LoginRequired)) {
    return <Feedback error={error} retry={retry} />
  }
  return error.errors.map((failure, i) => <Feedback key={i} error={failure} retry={retry} />)
}

export function Today({ home = false }: { home?: boolean }) {
  const tr = useText()
  const day = useRecommendationDay()
  const list = useInfiniteQuery({
    queryKey: ['today', day],
    queryFn: ({ pageParam, signal }) => recommended({ pageParam, signal }),
    initialPageParam: { qq: 0, netease: 1 } as Cursor,
    getNextPageParam: (last, pages) => nextCursor(last.next, pages),
  })
  const items = useMemo(() => list.data && uniqueItems(list.data.pages), [list.data])
  const warning = list.data?.pages.find((page) => page.warning)?.warning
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
        {home ? (
          <h2>
            <a href="#today">
              {tr('今日歌單')} <ChevronRight size={20} />
            </a>
          </h2>
        ) : (
          <h1>{tr('今日歌單')}</h1>
        )}
        <button
          aria-label={tr('更新歌單')}
          title={tr('更新歌單')}
          disabled={list.isFetching}
          onClick={() => list.refetch()}
        >
          <RefreshCw size={18} />
        </button>
      </div>
      {warning && <Feedback partial error={warning} retry={list.refetch} />}
      {items && (!warning || items.length > 0) && <Playlists items={items} />}
      {list.hasNextPage && !list.isFetchNextPageError && (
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
      {list.error && (
        <RecommendationError error={list.error} retry={list.isFetchNextPageError ? list.fetchNextPage : list.refetch} />
      )}
    </>
  )
}
export function Radio({ group, source }: { group: Group; source?: Source }) {
  const tr = useText()
  const client = useQueryClient()
  const day = useRecommendationDay()
  const scope: Source | 'all' = source ?? 'all'
  const q = useInfiniteQuery({
    queryKey: ['radio', group, scope, group === 'daily' ? day : undefined],
    initialPageParam: { page: 1, scope },
    queryFn: async ({ pageParam, signal }) => {
      const { tracks, ...result } = await station(group, pageParam.page, signal, pageParam.scope)
      return { ...result, items: tracks }
    },
    getNextPageParam: nextStationPage,
  })
  const tracks = useMemo(() => q.data && uniqueItems(q.data.pages), [q.data])
  const warning = q.data?.pages.find((page) => page.warning)?.warning
  const first = q.data?.pages[0]
  const alternative = first?.alternative
  const continuation = useMemo(() => {
    if (!q.data) return
    const { pages } = q.data
    const next = nextStationPage(pages.at(-1)!, pages)
    if (next) return { group, ...next }
  }, [group, q.data])
  const stationLink = (value?: Source) => `#${group}${value ? `?source=${value}` : ''}`
  const refresh = () => client.invalidateQueries({ queryKey: ['radio', group] })
  return (
    <>
      <div className="line">
        <h1>{tr(stations[group])}</h1>
        <button aria-label={tr('更新推薦')} title={tr('更新推薦')} disabled={q.isFetching} onClick={refresh}>
          <RefreshCw size={18} />
        </button>
      </div>
      <SourceFilters source={source} href={stationLink} />
      {warning && <Feedback partial error={warning} retry={refresh} />}
      {alternative && (
        <div className="feedback partial" role="status">
          <p>
            {tr('網易雲音樂今天沒有提供每日歌曲，改用今日推薦歌單')}
            <a className="station-alternative" href={playlistLink(alternative)}>
              {tr(`「${alternative.name}」`)}
            </a>
          </p>
        </div>
      )}
      {first?.emptyDaily && (
        <p className="feedback partial" role="status">
          {tr('網易雲音樂今天尚未提供每日推薦，稍後可按「更新推薦」再試。')}
        </p>
      )}
      {tracks && tracks.length > 0 && <TrackSection tracks={tracks} source={continuation} />}
      {tracks?.length === 0 && !first?.emptyDaily && !warning && !q.error && (
        <p className="feedback">{tr('目前沒有歌曲')}</p>
      )}
      {q.isPending && <Feedback error={null} />}
      {q.error && <RecommendationError error={q.error} retry={q.isFetchNextPageError ? q.fetchNextPage : refresh} />}
      {q.hasNextPage && !q.isFetchNextPageError && (
        <button className="more" disabled={q.isFetching} onClick={() => q.fetchNextPage()}>
          {tr('載入更多歌曲')}
        </button>
      )}
    </>
  )
}
function LikedSongs({ source, local }: { source?: Source; local: boolean }) {
  const tr = useText()
  const qq = useAccount('qq')
  const cloud = useAccount('netease')
  const saved = useLocalLikes((s) => s.items)
  const [preferred] = useState(() => {
    const { tracks, index } = usePlayer.getState()
    const track = tracks[index]
    return track && !track.local ? (track.source ?? 'qq') : undefined
  })
  const loggedIn = platforms.filter((platform) => (platform === 'qq' ? qq.id : cloud.id))
  const device = local || !loggedIn.length
  const available = device
    ? platforms.filter((platform) => saved.some((s) => (s.source ?? 'qq') === platform))
    : loggedIn
  const choice = source ?? preferred ?? (device ? saved[0]?.source : undefined) ?? 'qq'
  const selected = available.includes(choice) ? choice : available[0]
  const items = useMemo(
    () => (device ? saved.filter((s) => (s.source ?? 'qq') === selected) : []),
    [device, saved, selected],
  )
  if (!local && !loggedIn.length && (qq.isPending || cloud.isPending)) return <Feedback error={null} />
  return (
    <>
      <div className="line likes-heading">
        <h1>{tr(local ? '本機收藏' : '我喜歡')}</h1>
        {!!loggedIn.length && <a href={local ? '#likes' : '#likes?local=1'}>{tr(local ? '我喜歡' : '本機收藏')}</a>}
      </div>
      {available.length > 1 ? (
        <div className="filters source-filters" role="group" aria-label={tr('音樂來源')}>
          {available.map((platform) => (
            <a
              key={platform}
              href={`#likes?${device ? 'local=1&' : ''}source=${platform}`}
              className={selected === platform ? 'active' : ''}
              aria-current={selected === platform || undefined}
            >
              <PlatformMark source={platform} size={16} />
              {tr(sources[platform])}
            </a>
          ))}
        </div>
      ) : (
        selected && (
          <div className="likes-provider">
            <PlatformMark source={selected} size={16} />
            {tr(sources[selected])}
          </div>
        )
      )}
      {device ? (
        <>
          <p>{tr('只儲存在這台裝置，不會同步到平台的紅心歌單。')}</p>
          {items.length ? (
            <TrackSection tracks={items} />
          ) : (
            <p className="feedback">{tr('按歌曲旁的紅心，選擇「本機收藏」來儲存歌曲。')}</p>
          )}
        </>
      ) : (
        <HeartTracks key={selected} source={selected} />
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
  const qq = usePlaylists('qq')
  const netease = usePlaylists('netease')
  const [sort, setSort] = useState<'default' | 'name' | 'count'>('default')
  const qqLists = qqAccount.data ? qq.data : undefined
  const neteaseLists = neteaseAccount.data ? netease.data : undefined
  const sorted = useMemo(() => {
    const items = uniqueItems([{ items: qqLists ?? [] }, { items: neteaseLists ?? [] }])
    if (sort === 'name') {
      const collator = new Intl.Collator('zh-Hant', { numeric: true })
      items.sort((a, b) => collator.compare(tr(a.name), tr(b.name)))
    }
    if (sort === 'count') items.sort((a, b) => (b.count ?? -1) - (a.count ?? -1))
    return items
  }, [qqLists, neteaseLists, sort, tr])
  const loading = (qqAccount.data && qq.isPending) || (neteaseAccount.data && netease.isPending)
  return (
    <>
      <h1>{tr('我的歌單')}</h1>
      {(!qqAccount.data || !neteaseAccount.data) && (
        <div className="login-options">
          {!qqAccount.data && <LoginButton source="qq" />}
          {!neteaseAccount.data && <LoginButton source="netease" />}
        </div>
      )}
      {(qqAccount.data || neteaseAccount.data) && (
        <div className="grid heart-grid">
          {qqAccount.data && <HeartTile source="qq" />}
          {neteaseAccount.data && <HeartTile source="netease" />}
        </div>
      )}
      {sorted.length > 1 && (
        <div className="filters" role="group" aria-label={tr('歌單排序')}>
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
      )}
      {qqAccount.data && qq.error && <Feedback error={qq.error} retry={qq.refetch} />}
      {neteaseAccount.data && netease.error && <Feedback error={netease.error} retry={netease.refetch} />}
      {(sorted.length > 0 ||
        (!loading &&
          !qqAccount.isPending &&
          !neteaseAccount.isPending &&
          !qq.error &&
          !netease.error &&
          (qqLists || neteaseLists))) && <Playlists items={sorted} />}
      {loading && <Feedback error={null} />}
    </>
  )
}
export function Library({ liked, source, local }: { liked: boolean; source?: Source; local: boolean }) {
  return liked ? <LikedSongs source={source} local={local} /> : <MyPlaylists />
}
function HeartTracks({ source }: { source: Source }) {
  const likes = useLikes(source)
  if (!likes.data) return <Feedback error={likes.error} retry={likes.refetch} />
  return (
    <>
      {likes.error && <Feedback error={likes.error} retry={likes.refetch} />}
      <TrackSection tracks={likes.data} />
    </>
  )
}
export function HeartPlaylist({ source }: { source: Source }) {
  const tr = useText()
  const account = useAccount(source)
  const name = account.data?.nickname || account.data?.nick || ''
  return (
    <>
      <h1>{tr(heartPlaylistName(name, source))}</h1>
      {!account.data ? (
        <div className="login-options">
          <LoginButton source={source} />
        </div>
      ) : (
        <HeartTracks source={source} />
      )}
    </>
  )
}
function searchLink(keyword: string, type: string, source?: Source) {
  const params = new URLSearchParams({ keyword, type })
  if (source) params.set('source', source)
  return '#search?' + params
}

export function SearchPage({
  keyword: rawKeyword,
  category,
  source,
}: {
  keyword: string
  category: Category
  source?: Source
}) {
  const tr = useText()
  const keyword = rawKeyword.trim()
  const history = useSearchHistory()
  const scope = source ?? 'all'
  useEffect(() => {
    if (keyword) useSearchHistory.getState().add(keyword, category, source)
  }, [keyword, category, source])
  const q = useInfiniteQuery({
    queryKey: ['search', keyword, category, scope],
    initialPageParam: { qq: 1, netease: 1 } as Cursor,
    enabled: !!keyword,
    queryFn: ({ pageParam, signal }) => search(keyword, category, pageParam, 20, signal, scope),
    getNextPageParam: (last, pages) => nextCursor(last.cursor, pages),
  })
  const items = useMemo(() => (q.data ? uniqueItems(q.data.pages) : []), [q.data])
  const warning = q.data?.pages.find((page) => page.warning)?.warning
  const end = useRef<HTMLDivElement>(null)
  const { fetchNextPage } = q
  const autoLoad = q.hasNextPage && !q.isFetching && !q.error
  useEffect(() => {
    const target = end.current
    const root = target?.closest('main')
    if (!autoLoad || !target || !root) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void fetchNextPage({ cancelRefetch: false })
      },
      { root, rootMargin: '320px 0px' },
    )
    observer.observe(target)
    return () => observer.disconnect()
  }, [autoLoad, fetchNextPage, keyword, category, scope, items.length])
  return (
    <>
      <h1>{tr(keyword ? `「${keyword}」的搜尋結果` : '搜尋')}</h1>
      <SourceFilters source={source} href={(value) => searchLink(keyword, category, value)} />
      <div className="filters" role="group" aria-label={tr('搜尋類別')}>
        {Object.entries(categories).map(([type, title]) => (
          <a
            key={type}
            className={type === category ? 'active' : ''}
            aria-current={type === category ? 'true' : undefined}
            href={searchLink(keyword, type, source)}
          >
            {tr(title)}
          </a>
        ))}
      </div>
      {!keyword ? (
        <>
          {history.items.length > 0 && (
            <section className="search-history" aria-labelledby="search-history-title">
              <h2 id="search-history-title">{tr('最近搜尋')}</h2>
              <div className="search-history-list">
                {history.items.map((item) => {
                  const platform = source ?? item.source
                  const label = tr(
                    `${item.keyword}，${categories[item.type]}，${platform ? sources[platform] : '聚合'}`,
                  )
                  return (
                    <span className="search-history-item" key={item.keyword}>
                      <a href={searchLink(item.keyword, item.type, platform)} title={label} aria-label={label}>
                        {platform && <PlatformMark source={platform} size={14} />}
                        {item.keyword}
                      </a>
                      <button
                        aria-label={tr(`移除搜尋紀錄「${item.keyword}」`)}
                        onClick={() => history.remove(item.keyword)}
                      >
                        ×
                      </button>
                    </span>
                  )
                })}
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
          {warning && <Feedback partial error={warning} retry={q.refetch} />}
          {q.data &&
            !(warning && !items.length) &&
            (!items.length ? (
              <p className="feedback" role="status">
                {tr(`找不到符合的${categories[category]}，請換個關鍵字。`)}
              </p>
            ) : category === 'song' ? (
              <TrackSection tracks={items as Song[]} />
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
                      aria-label={tr(`${item.name}，${sources[item.source ?? 'qq']}`)}
                      href={link(artist ? 'artist' : 'album', item.mid, item.name, '', item.source)}
                    >
                      <Cover
                        src={item.cover || (item.source === 'netease' ? '' : art(item.mid, artist))}
                        mark={item.source ?? 'qq'}
                      />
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
            <button className="more" disabled={q.isFetching} onClick={() => q.fetchNextPage({ cancelRefetch: false })}>
              {tr(q.isFetchingNextPage ? '載入中…' : '載入更多')}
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
  category: rawCategory,
  source,
}: {
  keyword: string
  category: string
  source?: Source
}) {
  const tr = useText()
  const client = useQueryClient()
  const category = Object.hasOwn(categories, rawCategory) ? rawCategory : 'song'
  const [query, setQuery] = useState(keyword)
  return (
    <form
      className="search"
      onSubmit={(e) => {
        e.preventDefault()
        const value = query.trim()
        if (window.MoffAndroid) e.currentTarget.querySelector('input')?.blur()
        if (!value) {
          location.hash = searchLink('', category, source)
          return
        }
        const target = searchLink(value, category, source)
        if (target !== location.hash) location.hash = target
        else void client.resetQueries({ queryKey: ['search', value, category, source ?? 'all'], exact: true })
      }}
    >
      <Search size={17} />
      <input
        type="search"
        aria-label={tr('搜尋')}
        placeholder={tr('搜尋歌曲、歌手、專輯或歌單')}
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
  const platform = source ?? 'qq'
  const account = useAccount(platform)
  const own = kind === 'own'
  // NetEase radar playlists use the same public ID for different listeners.
  const personalized = platform === 'netease' && kind === 'playlist'
  const q = useQuery({
    queryKey: own || personalized ? [kind, platform, id, account.id] : [kind, platform, id],
    enabled: own ? !!account.data : !personalized || !account.isPending,
    queryFn: ({ signal }) => collection(kind, id, signal, platform),
  })
  if (own && !account.data)
    return (
      <div className="login-options">
        <LoginButton source={platform} />
      </div>
    )
  if (!q.data) return <Feedback error={q.error} retry={q.refetch} />
  const { tracks, desc } = q.data
  return (
    <>
      <header className="detail">
        <Cover src={q.data.cover || cover || tracks[0]?.album.cover} mark={platform} eager />
        <div>
          <h1>{tr(q.data.name || name || (kind === 'album' ? '專輯' : '歌單'))}</h1>
          {kind === 'album' && tracks.length > 0 && <Artists list={tracks[0].artists} />}
          <Description content={desc} />
        </div>
      </header>
      {q.error && <Feedback error={q.error} retry={q.refetch} />}
      <TrackSection tracks={tracks} album={kind === 'album'} />
    </>
  )
}
export function ArtistPage({ id, name, source }: { id: string; name: string; source?: Source }) {
  const tr = useText()
  const platform = source ?? 'qq'
  const [showAlbums, setShowAlbums] = useState(false)
  const first = platform === 'netease' ? 1 : 0
  const albums = useInfiniteQuery({
    queryKey: ['artist-albums', platform, id],
    initialPageParam: first,
    enabled: showAlbums,
    queryFn: async ({ pageParam, signal }) => {
      const page = await artistAlbums(id, pageParam, signal, platform)
      const items = page.items.map((raw) => (platform === 'netease' ? neteaseAlbum(raw) : album(raw)))
      return { items, next: page.more && items.length && page.next > pageParam ? page.next : undefined }
    },
    getNextPageParam: (last) => last.next,
  })
  const bio = useQuery({
    queryKey: ['artist', platform, id],
    queryFn: ({ signal }) => artistDetail(id, signal, platform),
  })
  const q = useInfiniteQuery({
    queryKey: ['artist-songs', platform, id],
    initialPageParam: first,
    enabled: !showAlbums,
    queryFn: async ({ pageParam, signal }) => {
      const page = await artistSongs(id, pageParam, signal, platform)
      const items = (platform === 'netease' ? neteaseSongs : songs)(page.songs)
      return { items, next: page.more && items.length && page.next > pageParam ? page.next : undefined }
    },
    getNextPageParam: (last) => last.next,
  })
  const info = bio.data
  const tracks = useMemo(() => q.data && uniqueItems(q.data.pages), [q.data])
  const records = useMemo(() => albums.data && uniqueItems(albums.data.pages), [albums.data])
  return (
    <>
      <header className="detail round">
        <Cover src={info?.cover || (platform === 'qq' ? art(id, true) : '')} eager />
        <div>
          <h1>{tr(info?.name || name || '歌手')}</h1>
          <small>{tr([sources[platform], info?.meta].filter(Boolean).join(' / '))}</small>
          <Description content={info?.desc || ''} />
          {bio.error && <button onClick={() => bio.refetch()}>{tr('重新載入歌手介紹')}</button>}
        </div>
      </header>
      <div className="filters">
        <button className={showAlbums ? '' : 'active'} aria-pressed={!showAlbums} onClick={() => setShowAlbums(false)}>
          {tr('歌曲')}
        </button>
        <button className={showAlbums ? 'active' : ''} aria-pressed={showAlbums} onClick={() => setShowAlbums(true)}>
          {tr('專輯')}
        </button>
      </div>
      {showAlbums ? (
        <>
          {(albums.error || albums.isPending) && (
            <Feedback
              error={albums.error}
              retry={albums.isFetchNextPageError ? albums.fetchNextPage : albums.refetch}
            />
          )}
          {records && records.length > 0 && (
            <div className="grid">
              {records.map((a) => (
                <a className="tile" key={a.mid} href={link('album', a.mid, a.name, '', platform)}>
                  <Cover src={a.cover} />
                  <b>{tr(a.name)}</b>
                  <small>{tr(a.artist || info?.name || name)}</small>
                </a>
              ))}
            </div>
          )}
          {records && !records.length && <p className="feedback">{tr('目前沒有專輯')}</p>}
          {albums.hasNextPage && !albums.isFetchNextPageError && (
            <button className="more" disabled={albums.isFetching} onClick={() => albums.fetchNextPage()}>
              {tr('載入更多專輯')}
            </button>
          )}
        </>
      ) : (
        <>
          {tracks && <TrackSection tracks={tracks} />}
          {(q.error || q.isPending) && (
            <Feedback error={q.error} retry={q.isFetchNextPageError ? q.fetchNextPage : q.refetch} />
          )}
          {q.hasNextPage && !q.isFetchNextPageError && (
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
  const platform = source ?? 'qq'
  const local = usePlayer((s) => (id.startsWith('blob:') ? s.files.find((t) => t.mid === id) : undefined))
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
        <Cover src={t.album.cover} mark={local ? undefined : platform} />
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
