import { useMutation, useMutationState, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, ChevronUp, Info, ListEnd, ListPlus, LoaderCircle, Music2, Search, X } from 'lucide-react'
import {
  createContext,
  Fragment,
  memo,
  useContext,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { Glyph } from './icons'
import { useRoom } from './listen'
import { api, favoriteRequest, LoginRequired, personal, time, type Artist, type Playlist, type Song } from './catalog'
import { enqueue, move, play, remove, setShuffle, usePlayer, type StationSource } from './player'
import { useText } from './language'

export function link(kind: string, id: string, name = '', cover = '') {
  return `#${kind}?${new URLSearchParams({ id, name, cover })}`
}
export function playlistLink(p: Playlist) {
  return link(p.own ? 'own' : 'playlist', p.id, p.name, p.cover)
}
export function Cover({ src, eager = false }: { src: string; eager?: boolean }) {
  const [failed, setFailed] = useState('')
  return (
    <span className="art">
      {src && failed !== src ? (
        <img src={src} loading={eager ? 'eager' : 'lazy'} decoding="async" alt="" onError={() => setFailed(src)} />
      ) : (
        <Music2 size="42%" />
      )}
    </span>
  )
}
export function Artists({ list }: { list: Artist[] }) {
  const tr = useText()
  return (
    <span className="artists">
      {list.map((a, i) => (
        <Fragment key={i}>
          {i > 0 && '、'}
          {a.mid ? <a href={link('artist', a.mid, a.name)}>{tr(a.name)}</a> : tr(a.name)}
        </Fragment>
      ))}
    </span>
  )
}
type AccountStatus = {
  profile: { str_musicid?: string; musicid?: number; nickname?: string; nick?: string } | null
  warning?: string
  retryable?: boolean
}
export function useAccount() {
  const retry = useRef(false)
  const query = useQuery({
    queryKey: ['account'],
    queryFn: async ({ signal }): Promise<AccountStatus> => {
      try {
        const params = retry.current ? { retry: 1 } : undefined
        retry.current = false
        const { data } = await api('/login/status', params, undefined, signal)
        return { profile: data.profile ?? null, warning: data.warning, retryable: data.retryable }
      } catch (error) {
        if (error instanceof LoginRequired) return { profile: null }
        throw error
      }
    },
    networkMode: 'always',
    refetchOnReconnect: false,
    staleTime: 5 * 60_000,
  })
  return {
    ...query,
    data: query.data?.profile,
    warning: query.data?.warning,
    retryable: query.data?.retryable,
    retry() {
      retry.current = true
      return query.refetch()
    },
  }
}
export function useLibraryLikes() {
  const account = useAccount()
  return useQuery({
    queryKey: ['likes'],
    queryFn: ({ signal }) => personal(signal),
    enabled: !!account.data,
    staleTime: 120000,
  })
}
export function LoginButton() {
  const tr = useText()
  const account = useAccount()
  if (!account.data && (account.isPending || (account.isError && account.isFetching))) {
    return <span role="status">{tr('正在確認登入狀態…')}</span>
  }
  if (!account.data && account.isError) {
    return <button onClick={() => account.refetch()}>{tr('再試一次')}</button>
  }
  return (
    <button className="accent" onClick={() => usePlayer.setState({ panel: 'login' })}>
      {tr('登入 QQ 音樂')}
    </button>
  )
}
export function Feedback({ error, retry }: { error: Error | null; retry?: () => void }) {
  const tr = useText()
  return (
    <div className="feedback" role="status">
      {error ? (
        <>
          <p>{tr(error.message)}</p>
          {error instanceof LoginRequired ? (
            <LoginButton />
          ) : (
            retry && <button onClick={retry}>{tr('再試一次')}</button>
          )}
        </>
      ) : (
        tr('載入中…')
      )}
    </div>
  )
}
const Favorites = createContext<{
  ids: Set<string>
  pending: Set<string>
  loading: boolean
  change: (track: Song) => void
} | null>(null)

export function FavoritesProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient()
  const account = useAccount()
  const likes = useLibraryLikes()
  const current = () => client.getQueryData<AccountStatus>(['account'])?.profile === account.data
  const [confirmed, setConfirmed] = useState<{ account: unknown; ids: Set<string> }>()
  const ids = useMemo(
    () =>
      account.data && likes.data
        ? new Set(likes.data.map((t) => t.mid))
        : confirmed && confirmed.account === account.data
          ? confirmed.ids
          : new Set<string>(),
    [likes.data, confirmed, account.data],
  )
  const pendingMids = useMutationState({
    filters: { mutationKey: ['favorite'], status: 'pending' },
    select: (m) => (m.state.variables as Song).mid,
  })
  const pending = useMemo(() => new Set(pendingMids), [pendingMids])
  const mutation = useMutation({
    mutationKey: ['favorite'],
    retry: false,
    mutationFn: async (track: Song) => {
      const request = favoriteRequest(track, !ids.has(track.mid))
      if (!current()) throw new LoginRequired()
      const result = await api('/user/song/like', {}, request)
      if (result.liked !== request.liked) throw new Error('未能確認收藏狀態。')
      return request.liked
    },
    onSuccess: async (liked, track) => {
      if (!current()) return
      await client.cancelQueries({ queryKey: ['likes'] })
      if (!current()) return
      if (client.getQueryData(['likes'])) {
        client.setQueryData<Song[]>(['likes'], (old = []) => {
          const others = old.filter((t) => t.mid !== track.mid)
          return liked ? [track, ...others] : others
        })
      } else {
        setConfirmed((previous) => {
          const next = new Set(previous?.account === account.data ? previous?.ids : [])
          if (liked) next.add(track.mid)
          else next.delete(track.mid)
          return { account: account.data, ids: next }
        })
        void client.invalidateQueries({ queryKey: ['likes'] })
      }
      usePlayer.setState({ notice: liked ? '已加入「我喜歡」' : '已取消喜歡' })
    },
    onError(error) {
      if (!current()) return
      if (error instanceof LoginRequired) usePlayer.setState({ panel: 'login' })
      else usePlayer.setState({ notice: error.message })
      void client.invalidateQueries({ queryKey: ['likes'] })
    },
  })
  return (
    <Favorites.Provider
      value={{
        ids,
        pending,
        loading: account.isPending,
        change(track) {
          if (!account.data && account.isError) void account.refetch()
          else if (!account.data || likes.error instanceof LoginRequired) usePlayer.setState({ panel: 'login' })
          else if (!pending.has(track.mid)) mutation.mutate(track)
        },
      }}
    >
      {children}
    </Favorites.Provider>
  )
}
export function Like({ track }: { track: Song }) {
  const tr = useText()
  const favorites = useContext(Favorites)!
  if (track.local || !track.mid) return null
  const liked = favorites.ids.has(track.mid)
  const saving = favorites.pending.has(track.mid)
  const busy = saving || favorites.loading
  const label = tr(busy ? '正在同步喜歡狀態' : liked ? '取消喜歡' : '喜歡')
  return (
    <button
      title={label}
      aria-label={label}
      aria-pressed={liked}
      aria-busy={busy}
      className={liked ? 'favorite liked' : 'favorite'}
      disabled={busy}
      onClick={() => favorites.change(track)}
    >
      {saving ? <LoaderCircle className="busy-icon" size={18} /> : <Glyph name="favorite" size={18} filled={liked} />}
    </button>
  )
}
function TrackActions({ track }: { track: Song }) {
  const tr = useText()
  const menu = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const id = useId()
  function open(last: boolean, keyboard: boolean) {
    const el = menu.current!
    const bounds = trigger.current!.getBoundingClientRect()
    if (el.matches(':popover-open')) return el.hidePopover()
    el.showPopover()
    const below = bounds.bottom + el.offsetHeight + 12 < innerHeight
    el.style.setProperty('--origin-y', below ? 'top' : 'bottom')
    el.style.left = `${Math.max(8, bounds.right - el.offsetWidth)}px`
    el.style.top = `${below ? bounds.bottom + 4 : Math.max(8, bounds.top - el.offsetHeight - 4)}px`
    if (keyboard)
      el.querySelector<HTMLElement>(last ? ':scope > :last-child' : 'button')?.focus({ preventScroll: true })
  }
  return (
    <>
      <button
        title={tr('更多操作')}
        className="row-menu"
        aria-controls={id}
        aria-expanded={false}
        aria-haspopup="menu"
        ref={trigger}
        onClick={(e) => open(false, !e.detail)}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
          e.preventDefault()
          open(e.key === 'ArrowUp', true)
        }}
      >
        <Glyph name="more" size={18} />
      </button>
      <div
        id={id}
        ref={menu}
        role="menu"
        aria-label={tr(track.name)}
        popover="auto"
        className="song-actions"
        onToggle={(e) => {
          trigger.current?.setAttribute('aria-expanded', String(e.newState === 'open'))
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            menu.current?.hidePopover()
            trigger.current?.focus({ preventScroll: true })
          }
          if (e.key === 'Tab') {
            menu.current?.hidePopover()
            trigger.current?.focus({ preventScroll: true })
          }
          if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
            e.preventDefault()
            const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('button,a'))
            const current = items.indexOf(document.activeElement as HTMLElement)
            const index =
              e.key === 'Home'
                ? 0
                : e.key === 'End'
                  ? items.length - 1
                  : (current + (e.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length
            items[index].focus({ preventScroll: true })
          }
        }}
        onClick={() => {
          menu.current?.hidePopover()
          trigger.current?.focus({ preventScroll: true })
        }}
      >
        <button role="menuitem" onClick={() => enqueue(track, true)}>
          <ListPlus size={18} />
          {tr('下一首播放')}
        </button>
        <button role="menuitem" onClick={() => enqueue(track, false)}>
          <ListEnd size={18} />
          {tr('加入播放列表')}
        </button>
        <a role="menuitem" href={link('song', track.mid, track.name)}>
          <Info size={17} />
          {tr('歌曲介紹')}
        </a>
        {track.album.mid && (
          <a role="menuitem" href={link('album', track.album.mid, track.album.name)}>
            <Glyph name="library" size={17} />
            {tr('顯示專輯')}
          </a>
        )}
      </div>
    </>
  )
}
export const TrackList = memo(function TrackList({
  tracks,
  queue = false,
  numbers,
  source,
}: {
  source?: StationSource
  tracks: Song[]
  queue?: boolean
  numbers?: Map<Song, number>
}) {
  const tr = useText()
  const current = usePlayer((s) => s.tracks[s.index])
  const index = usePlayer((s) => s.index)
  const inRoom = useRoom((s) => queue && s.joined)
  const canEdit = useRoom((s) => !queue || !s.joined || (s.mediaVersion >= 0 && s.queueIndex >= 0 && !s.pending))
  const list = useRef<HTMLDivElement>(null)
  const movement = useRef<{ from: number; direction: -1 | 1; keyboard: boolean } | null>(null)
  function reorder(from: number, direction: -1 | 1, keyboard: boolean) {
    movement.current = { from, direction, keyboard }
    move(from, direction)
  }
  useLayoutEffect(() => {
    if (!movement.current || !list.current) return
    const { from, direction, keyboard } = movement.current
    movement.current = null
    const rows = list.current.children
    const destination = rows[from + direction]
    if (keyboard) {
      const action = direction === 1 ? '.move-down:enabled' : '.move-up:enabled'
      const button =
        destination.querySelector<HTMLButtonElement>(action) ?? destination.querySelector<HTMLButtonElement>('.thumb')
      button?.focus()
    } else if (document.documentElement.dataset.motion === 'normal') {
      for (const [row, sign] of [
        [destination, -direction],
        [rows[from], direction],
      ] as const) {
        row.querySelector('.track-name')?.animate(
          [
            { transform: `translateY(${sign * 8}px)`, opacity: 0.55 },
            { transform: 'none', opacity: 1 },
          ],
          { duration: 167, easing: 'cubic-bezier(.22,1,.36,1)' },
        )
      }
    }
  }, [tracks])
  if (!tracks.length) return <p className="feedback">{tr('目前沒有歌曲')}</p>
  return (
    <div ref={list} className={queue ? 'tracks compact' : numbers ? 'tracks numbered' : 'tracks'}>
      {tracks.map((t, i) => (
        <div
          key={`${t.mid || t.id}-${i}`}
          aria-current={(queue ? index === i : current?.mid === t.mid) || undefined}
          className={'track' + ((queue ? index === i : current?.mid === t.mid) ? ' current' : '')}
        >
          <button
            className="thumb"
            title={'播放 ' + tr(t.name || `歌曲 ${t.id}`)}
            onClick={() => play(tracks, i, [], true, source)}
          >
            {numbers ? <span>{numbers.get(t)}</span> : <Cover src={t.album.cover} />}
            <Glyph name={(queue ? index === i : current?.mid === t.mid) ? 'playing' : 'play'} size={18} />
          </button>
          <div className="track-name">
            {t.mid ? (
              <a href={link('song', t.mid, t.name)}>{tr(t.name)}</a>
            ) : (
              <span>{tr(t.name || `歌曲 ${t.id}`)}</span>
            )}
            <Artists list={t.artists} />
          </div>
          {!queue && !numbers && (
            <div className="album">
              {t.album.mid ? (
                <a href={link('album', t.album.mid, t.album.name)}>{tr(t.album.name)}</a>
              ) : (
                tr(t.album.name)
              )}
            </div>
          )}
          <small>{t.duration > 0 ? time(t.duration) : '–'}</small>
          <Like track={t} />
          {queue ? (
            <>
              <button
                className="move-up"
                title="上移"
                disabled={!canEdit || i === 0}
                onClick={(e) => reorder(i, -1, !e.detail)}
              >
                <ChevronUp size={16} />
              </button>
              <button
                className="move-down"
                title="下移"
                disabled={!canEdit || i === tracks.length - 1}
                onClick={(e) => reorder(i, 1, !e.detail)}
              >
                <ChevronDown size={16} />
              </button>
              <button
                title={tr(inRoom ? '從房間歌單移除' : '從播放列表移除')}
                disabled={!canEdit || (inRoom && tracks.length === 1)}
                onClick={() => remove(i)}
              >
                <X size={16} />
              </button>
            </>
          ) : (
            <TrackActions track={t} />
          )}
        </div>
      ))}
    </div>
  )
})
export function TrackSection({
  tracks,
  album = false,
  source,
}: {
  tracks: Song[]
  album?: boolean
  source?: StationSource
}) {
  const tr = useText()
  const [filter, setFilter] = useState('')
  const numbers = useMemo(() => {
    if (!album) return
    const order = new Map<Song, number>()
    tracks.forEach((track, i) => order.set(track, i + 1))
    return order
  }, [tracks, album])
  const visible = useMemo(() => {
    const token = tr(filter.trim()).toLowerCase()
    if (!token) return tracks
    return tracks.filter(
      (t) =>
        tr(t.name).toLowerCase().includes(token) ||
        tr(t.album.name).toLowerCase().includes(token) ||
        t.artists.some((a) => tr(a.name).toLowerCase().includes(token)),
    )
  }, [tracks, filter, tr])
  const continuation = visible === tracks ? source : undefined
  function start(shuffle: boolean) {
    setShuffle(shuffle)
    void play(visible, shuffle ? Math.floor(Math.random() * visible.length) : 0, [], true, continuation)
  }
  return (
    <>
      <div className="line track-actions">
        <button className="accent" disabled={!visible.length} onClick={() => start(false)}>
          <Glyph name="play" size={15} />
          全部播放
        </button>
        <button className="mix" disabled={!visible.length} onClick={() => start(true)}>
          <Glyph name="shuffle" size={17} />
          {tr('隨機播放')}
        </button>
        <small>{visible.length} 首歌曲</small>
        {(tracks.length > 8 || filter) && (
          <label className="filter">
            <Search size={15} />
            <input
              aria-label={tr('篩選曲目')}
              type="search"
              value={filter}
              placeholder={tr('篩選曲目')}
              onChange={(e) => setFilter(e.target.value)}
            />
          </label>
        )}
      </div>
      {filter && !visible.length ? (
        <p className="feedback">{tr('找不到符合的曲目')}</p>
      ) : (
        <TrackList tracks={visible} numbers={numbers} source={continuation} />
      )}
    </>
  )
}
