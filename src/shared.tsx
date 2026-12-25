import { useMutation, useMutationState, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CircleUserRound,
  Info,
  ListEnd,
  ListPlus,
  LoaderCircle,
  Music2,
  Search,
  X,
} from 'lucide-react'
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
import { Glyph, PlatformMark } from './icons'
import { useRoom } from './listen'
import {
  api,
  favoriteRequest,
  LoginRequired,
  sources,
  time,
  type Artist,
  type Playlist,
  type Song,
  type Source,
} from './catalog'
import { library, personal } from './music'
import { enqueue, move, play, remove, setShuffle, usePlayer, type StationSource } from './player'
import { useText } from './language'
import { favoriteKey, useLocalLikes } from './local-likes'
import { account as neteaseAccount } from './netease'
import { platforms, useLoginTarget } from './source'

export function link(kind: string, id: string, name = '', cover = '', source?: Source) {
  return `#${kind}?${new URLSearchParams({ id, name, cover, ...(source && { source }) })}`
}
export function playlistLink(p: Playlist) {
  return link(p.own ? 'own' : 'playlist', p.id, p.name, p.cover, p.source ?? 'qq')
}
export function openLogin(source: Source) {
  useLoginTarget.setState({ source })
  usePlayer.setState({ panel: 'login' })
}
export function Cover({ src, eager = false, mark }: { src: string; eager?: boolean; mark?: Source }) {
  const [failed, setFailed] = useState('')
  return (
    <span className="art">
      {src && failed !== src ? (
        <img src={src} loading={eager ? 'eager' : 'lazy'} decoding="async" alt="" onError={() => setFailed(src)} />
      ) : (
        <Music2 size="42%" />
      )}
      {mark && <PlatformMark source={mark} size={18} />}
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
          {a.mid ? <a href={link('artist', a.mid, a.name, '', a.source)}>{tr(a.name)}</a> : tr(a.name)}
        </Fragment>
      ))}
    </span>
  )
}
export type AccountProfile = {
  str_musicid?: string
  musicid?: number
  nickname?: string
  nick?: string
  userId?: number
  avatarUrl?: string
  vipType?: number
  level?: number
  listenSongs?: number
  playlistCount?: number
  followeds?: number
  follows?: number
  gender?: number
  province?: string
  city?: string
  signature?: string
  createTime?: number
}
type AccountStatus = {
  profile: AccountProfile | null
  warning?: string
  retryable?: boolean
}
type AccountDetail = {
  musicLevel?: number
}
export function useAccount(source: Source = 'qq') {
  const platform = source
  const retry = useRef(false)
  const query = useQuery({
    queryKey: ['account', platform],
    queryFn: async ({ signal }): Promise<AccountStatus> => {
      try {
        if (platform === 'netease') return { profile: await neteaseAccount(signal) }
        const params = retry.current ? { retry: 1 } : undefined
        retry.current = false
        const { data } = await api('/login/status', params, undefined, signal)
        let profile: AccountProfile | null = data.profile ?? null
        if (profile && (!profile.nickname || !profile.avatarUrl)) {
          const card = await api('/user/business-card', undefined, undefined, signal).catch(() => null)
          if (card)
            profile = {
              ...profile,
              ...(!profile.nickname && card.nick ? { nickname: String(card.nick) } : {}),
              ...(!profile.avatarUrl && card.avatar ? { avatarUrl: String(card.avatar) } : {}),
            }
        }
        return { profile, warning: data.warning, retryable: data.retryable }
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
export function useAccountDetail(source: Source, enabled: boolean) {
  return useQuery({
    queryKey: ['account-detail', source],
    enabled: enabled && source === 'qq',
    staleTime: 60_000,
    queryFn: async ({ signal }): Promise<AccountDetail> => {
      const vip = await api('/user/vip', undefined, undefined, signal).catch(() => null)
      return { musicLevel: vip?.upstream?.iMusicLevel }
    },
  })
}
export function useLikes(source: Source) {
  const account = useAccount(source)
  return useQuery({
    queryKey: ['likes', source],
    queryFn: ({ signal }) => personal(signal, undefined, source),
    enabled: !!account.data,
    staleTime: 120000,
  })
}
export function usePlaylists(source: Source) {
  const account = useAccount(source)
  return useQuery({
    queryKey: ['library', source],
    queryFn: ({ signal }) => library({ signal }, source),
    enabled: !!account.data,
    staleTime: 120000,
  })
}
// 我喜歡是兩個平台的集合，各自保留 source 以便收藏與播放回到正確的平台。
export function useLibraryLikes() {
  const qq = useLikes('qq')
  const netease = useLikes('netease')
  const data = useMemo(() => {
    if (!qq.data && !netease.data) return undefined
    return [...(qq.data ?? []), ...(netease.data ?? [])]
  }, [qq.data, netease.data])
  return {
    data,
    error: qq.error ?? netease.error,
    isPending: qq.isPending || netease.isPending,
    refetch: () => Promise.all([qq.refetch(), netease.refetch()]),
  }
}
export function LoginButton({ source = 'qq' }: { source?: Source }) {
  const tr = useText()
  const account = useAccount(source)
  if (!account.data && (account.isPending || (account.isError && account.isFetching))) {
    return <span role="status">{tr('正在確認登入狀態…')}</span>
  }
  if (!account.data && account.isError) {
    return <button onClick={() => account.refetch()}>{tr('再試一次')}</button>
  }
  return (
    <button className="accent" onClick={() => openLogin(source)}>
      {tr(`登入 ${sources[source]}`)}
    </button>
  )
}
export function AccountCard({
  source,
  profile,
  onLogout,
}: {
  source: Source
  profile: AccountProfile
  onLogout: () => void
}) {
  const tr = useText()
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const card = useRef<HTMLDivElement>(null)
  const id = useId()
  const account = useAccount(source)
  const detail = useAccountDetail(source, open)
  const name = profile.nickname || profile.nick || ''
  const level = source === 'netease' ? profile.level : detail.data?.musicLevel
  const rows: [string, string][] = [
    [tr('等級'), level ? String(level) : ''],
    [tr('追蹤'), profile.follows !== undefined ? String(profile.follows) : ''],
    [tr('粉絲'), profile.followeds !== undefined ? String(profile.followeds) : ''],
    [tr('累計聽歌'), profile.listenSongs !== undefined ? String(profile.listenSongs) : ''],
    [tr('歌單數'), profile.playlistCount !== undefined ? String(profile.playlistCount) : ''],
  ].filter(([, value]) => value !== '') as [string, string][]
  function toggle(keyboard: boolean) {
    const el = card.current!
    if (el.matches(':popover-open')) return el.hidePopover()
    el.showPopover()
    setOpen(true)
    const bounds = trigger.current!.getBoundingClientRect()
    const below = bounds.bottom + el.offsetHeight + 12 < innerHeight
    el.style.setProperty('--origin-y', below ? 'top' : 'bottom')
    el.style.left = `${Math.max(8, bounds.left)}px`
    el.style.top = `${below ? bounds.bottom + 4 : Math.max(8, bounds.top - el.offsetHeight - 4)}px`
    if (keyboard) el.querySelector<HTMLElement>('button')?.focus({ preventScroll: true })
  }
  return (
    <>
      <button
        className="account-user"
        ref={trigger}
        aria-controls={id}
        aria-expanded={false}
        aria-haspopup="dialog"
        onClick={(e) => toggle(!e.detail)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            toggle(true)
          }
        }}
      >
        <span className="account-avatar">
          {profile.avatarUrl ? (
            <img src={profile.avatarUrl} alt="" referrerPolicy="no-referrer" />
          ) : (
            <CircleUserRound size={22} />
          )}
          <PlatformMark source={source} size={15} />
        </span>
        <span className="account-name" title={`${name} · ${tr(sources[source])}`}>
          {tr(name || sources[source])}
        </span>
      </button>
      <div
        id={id}
        ref={card}
        popover="auto"
        role="dialog"
        aria-label={tr('帳號資料')}
        className="account-card"
        onToggle={(e) => {
          const isOpen = e.newState === 'open'
          trigger.current?.setAttribute('aria-expanded', String(isOpen))
          setOpen(isOpen)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' || e.key === 'Tab') {
            e.preventDefault()
            e.stopPropagation()
            card.current?.hidePopover()
            trigger.current?.focus({ preventScroll: true })
          }
        }}
        onClick={(e) => {
          if (e.target === card.current) {
            card.current?.hidePopover()
            trigger.current?.focus({ preventScroll: true })
          }
        }}
      >
        <div className="account-card-head">
          <span className="account-card-avatar">
            {profile.avatarUrl ? (
              <img src={profile.avatarUrl} alt="" referrerPolicy="no-referrer" />
            ) : (
              <CircleUserRound size={42} />
            )}
            <PlatformMark source={source} size={22} />
          </span>
          <div className="account-card-title">
            <strong>{tr(name || sources[source])}</strong>
            <span>
              <PlatformMark source={source} size={14} />
              {tr(sources[source])}
            </span>
          </div>
        </div>
        {!!rows.length && (
          <dl className="account-card-facts">
            {rows.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        )}
        {source === 'qq' && detail.isPending && <p className="account-card-state" role="status">{tr('載入詳細資料…')}</p>}
        {source === 'qq' && detail.isError && (
          <p className="account-card-state" role="status">
            {tr('暫時無法取得詳細資料')}{' '}
            <button onClick={() => detail.refetch()}>{tr('再試一次')}</button>
          </p>
        )}
        <div className="account-card-actions">
          <button
            onClick={() => {
              void account.refetch()
              if (source === 'qq') void detail.refetch()
            }}
            disabled={account.isFetching || detail.isFetching}
          >
            {tr('更新資料')}
          </button>
          <button
            className="accent"
            onClick={() => {
              card.current?.hidePopover()
              trigger.current?.focus({ preventScroll: true })
              onLogout()
            }}
          >
            {tr('登出')}
          </button>
        </div>
      </div>
    </>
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
            <LoginButton source={error.source} />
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
  localIds: Set<string>
  sourceIds: Record<Source, Set<string>>
  names: Record<Source, string>
  pending: Set<string>
  loading: boolean
  changeLocal: (track: Song) => void
  changeSource: (track: Song, source: Source) => void
} | null>(null)

export function heartPlaylistName(name: string, source: Source) {
  return `${name ? `${name}的` : '我的'}紅心歌單（${sources[source]}）`
}

export function FavoritesProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient()
  const accounts = { qq: useAccount('qq'), netease: useAccount('netease') } as const
  const likes = { qq: useLikes('qq'), netease: useLikes('netease') } as const
  const localItems = useLocalLikes((s) => s.items)
  const localIds = useMemo(() => new Set(localItems.map(favoriteKey)), [localItems])
  const current = (source: Source) =>
    client.getQueryData<AccountStatus>(['account', source])?.profile === accounts[source].data
  const [confirmed, setConfirmed] = useState<Partial<Record<Source, { account: unknown; ids: Set<string> }>>>({})
  const sourceIds = useMemo(() => {
    const sets: Record<Source, Set<string>> = { qq: new Set(), netease: new Set() }
    for (const source of platforms) {
      const list = likes[source].data
      if (list) for (const track of list) sets[source].add(favoriteKey(track))
      else {
        const entry = confirmed[source]
        if (entry && entry.account === accounts[source].data) for (const key of entry.ids) sets[source].add(key)
      }
    }
    return sets
  }, [likes.qq.data, likes.netease.data, confirmed, accounts.qq.data, accounts.netease.data])
  const ids = useMemo(() => new Set([...localIds, ...sourceIds.qq, ...sourceIds.netease]), [localIds, sourceIds])
  const names = {
    qq: accounts.qq.data?.nickname || accounts.qq.data?.nick || '',
    netease: accounts.netease.data?.nickname || accounts.netease.data?.nick || '',
  }
  const pendingKeys = useMutationState({
    filters: { mutationKey: ['favorite'], status: 'pending' },
    select: (m) => favoriteKey((m.state.variables as { track: Song }).track),
  })
  const pending = useMemo(() => new Set(pendingKeys), [pendingKeys])
  const mutation = useMutation({
    mutationKey: ['favorite'],
    retry: false,
    mutationFn: async ({ track, source }: { track: Song; source: Source }) => {
      const request = favoriteRequest(track, !sourceIds[source].has(favoriteKey(track)))
      if (!accounts[source].data) throw new LoginRequired(source)
      const result =
        source === 'netease'
          ? await api('/netease/like', {}, { id: request.song.id, liked: request.liked })
          : await api('/user/song/like', {}, request)
      if (result.liked !== request.liked) throw new Error('未能確認收藏狀態。')
      return request.liked
    },
    onSuccess: async (liked, { track, source }) => {
      const key = favoriteKey(track)
      if (!current(source)) return
      await client.cancelQueries({ queryKey: ['likes', source] })
      if (!current(source)) return
      if (client.getQueryData(['likes', source])) {
        client.setQueryData<Song[]>(['likes', source], (old = []) => {
          const others = old.filter((t) => favoriteKey(t) !== key)
          return liked ? [track, ...others] : others
        })
      } else {
        setConfirmed((previous) => {
          const entry = previous[source]
          const next = new Set(entry && entry.account === accounts[source].data ? entry.ids : [])
          if (liked) next.add(key)
          else next.delete(key)
          return { ...previous, [source]: { account: accounts[source].data, ids: next } }
        })
        void client.invalidateQueries({ queryKey: ['likes', source] })
      }
      const name = accounts[source].data?.nickname || accounts[source].data?.nick || ''
      usePlayer.setState({ notice: liked ? `已加入「${heartPlaylistName(name, source)}」` : '已取消喜歡' })
    },
    onError(error, { track, source }) {
      if (!current(source)) return
      if (error instanceof LoginRequired) openLogin(error.source)
      else usePlayer.setState({ notice: error.message })
      void client.invalidateQueries({ queryKey: ['likes', source] })
    },
  })
  return (
    <Favorites.Provider
      value={{
        ids,
        localIds,
        sourceIds,
        names,
        pending,
        loading: accounts.qq.isPending || accounts.netease.isPending,
        changeLocal(track) {
          const liked = localIds.has(favoriteKey(track))
          useLocalLikes.getState().toggle(track)
          usePlayer.setState({ notice: liked ? '已從「我喜歡」移除' : '已加入「我喜歡」' })
        },
        changeSource(track, source) {
          const account = accounts[source]
          if (source !== (track.source ?? 'qq')) return
          if (!account.data && account.isError) void account.refetch()
          else if (!account.data || likes[source].error instanceof LoginRequired) openLogin(source)
          else if (!pending.has(favoriteKey(track))) mutation.mutate({ track, source })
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
  const menu = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const id = useId()
  const [openSub, setOpenSub] = useState<Source | null>(null)
  if (track.local || !track.mid) return null
  const key = favoriteKey(track)
  const liked = favorites.ids.has(key)
  const saving = favorites.pending.has(key)
  const busy = saving || favorites.loading
  const label = tr(busy ? '正在同步喜歡狀態' : liked ? '取消喜歡' : '喜歡')
  const source = track.source ?? 'qq'
  function close() {
    menu.current?.hidePopover()
    trigger.current?.focus({ preventScroll: true })
  }
  function open() {
    const el = menu.current!
    if (el.matches(':popover-open')) return el.hidePopover()
    el.showPopover()
    const bounds = trigger.current!.getBoundingClientRect()
    const below = bounds.bottom + el.offsetHeight + 12 < innerHeight
    el.style.setProperty('--origin-y', below ? 'top' : 'bottom')
    el.style.left = `${Math.max(8, bounds.right - el.offsetWidth)}px`
    el.style.top = `${below ? bounds.bottom + 4 : Math.max(8, bounds.top - el.offsetHeight - 4)}px`
  }
  return (
    <>
      <button
        ref={trigger}
        id={`${id}-trigger`}
        title={label}
        aria-label={label}
        aria-pressed={liked}
        aria-busy={busy}
        aria-haspopup="menu"
        aria-controls={id}
        className={liked ? 'favorite liked' : 'favorite'}
        disabled={busy}
        onClick={open}
      >
        {saving ? <LoaderCircle className="busy-icon" size={18} /> : <Glyph name="favorite" size={18} filled={liked} />}
      </button>
      <div
        id={id}
        ref={menu}
        role="menu"
        aria-label={tr('選擇收藏目的地')}
        popover="auto"
        className="song-actions like-menu"
        onToggle={(e) => {
          if (e.newState !== 'open') setOpenSub(null)
        }}
      >
        <button
          role="menuitemcheckbox"
          aria-checked={favorites.localIds.has(key)}
          onClick={() => {
            favorites.changeLocal(track)
            close()
          }}
        >
          <Glyph name="favorite" size={17} filled={favorites.localIds.has(key)} />
          {tr('資料庫（我喜歡）')}
        </button>
        {platforms.map((target) => {
          const usable = target === source
          return (
            <div
              key={target}
              className="like-group"
              onMouseEnter={() => {
                if (usable) setOpenSub(target)
              }}
              onMouseLeave={() => setOpenSub((current) => (current === target ? null : current))}
            >
              <button
                type="button"
                role="menuitem"
                aria-haspopup="menu"
                aria-expanded={openSub === target}
                disabled={!usable}
                onClick={(e) => {
                  e.stopPropagation()
                  if (usable) setOpenSub((current) => (current === target ? null : target))
                }}
                onFocus={() => {
                  if (usable) setOpenSub(target)
                }}
              >
                <PlatformMark source={target} size={17} />
                <span>{tr(sources[target])}</span>
                <ChevronRight size={15} className="like-group-arrow" />
              </button>
              {usable && openSub === target && <LikePlaylists track={track} target={target} onDone={close} />}
            </div>
          )
        })}
      </div>
    </>
  )
}
function LikePlaylists({ track, target, onDone }: { track: Song; target: Source; onDone: () => void }) {
  const tr = useText()
  const favorites = useContext(Favorites)!
  const client = useQueryClient()
  const account = useAccount(target)
  const playlists = usePlaylists(target)
  const key = favoriteKey(track)
  const liked = favorites.sourceIds[target].has(key)
  const add = useMutation({
    mutationFn: async (playlist: Playlist) => {
      if (target === 'netease') {
        const result = await api('/netease/playlist/tracks', {}, { id: track.id, playlistId: Number(playlist.id) })
        if (result.code !== 200) throw new Error('未能確認加入歌單。')
        return true
      }
      const result = await api(
        '/user/playlist/tracks',
        {},
        { tid: playlist.id, op: 'add', songs: [{ id: track.id, type: 0 }] },
      )
      if (result.code !== 200) throw new Error('未能確認加入歌單。')
      return result.changed !== false
    },
    onSuccess: (added, playlist) => {
      usePlayer.setState({
        notice: added ? `已加入「${playlist.name}」` : `「${playlist.name}」已包含這首歌`,
      })
      void client.invalidateQueries({ queryKey: ['library', target] })
    },
    onError: (error) => {
      if (error instanceof LoginRequired) openLogin(error.source)
      else usePlayer.setState({ notice: error.message })
    },
  })
  const created = (playlists.data ?? []).filter((p) => p.own)
  return (
    <div className="like-submenu" role="menu" aria-label={tr(`${sources[target]}的歌單`)}>
      <button
        role="menuitemcheckbox"
        aria-checked={liked}
        onClick={() => {
          favorites.changeSource(track, target)
          onDone()
        }}
      >
        <Glyph name="favorite" size={17} filled={liked} />
        <span>{tr(heartPlaylistName(favorites.names[target], target))}</span>
      </button>
      {created.map((p) => (
        <button
          key={p.id}
          role="menuitem"
          disabled={add.isPending}
          onClick={() => {
            add.mutate(p)
            onDone()
          }}
        >
          <Music2 size={17} />
          <span>{tr(p.name)}</span>
          {p.count != null && <small>{p.count}</small>}
        </button>
      ))}
      {playlists.isLoading && (
        <p className="like-submenu-state" role="status">
          {tr('正在載入歌單…')}
        </p>
      )}
      {playlists.isError && (
        <p className="like-submenu-state" role="status">
          {tr('無法取得歌單')}
        </p>
      )}
      {account.isSuccess && !account.data && (
        <p className="like-submenu-state">{tr('登入後可把歌曲加入你建立的歌單')}</p>
      )}
      {playlists.data && !created.length && <p className="like-submenu-state">{tr('還沒有建立的歌單')}</p>}
    </div>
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
        <a role="menuitem" href={link('song', track.mid, track.name, '', track.source)}>
          <Info size={17} />
          {tr('歌曲介紹')}
        </a>
        {track.album.mid && (
          <a role="menuitem" href={link('album', track.album.mid, track.album.name, '', track.album.source)}>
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
  const playing = (t: Song) => (queue ? false : current?.mid === t.mid && (current?.source ?? 'qq') === (t.source ?? 'qq'))
  return (
    <div ref={list} className={queue ? 'tracks compact' : numbers ? 'tracks numbered' : 'tracks'}>
      {tracks.map((t, i) => (
        <div
          key={`${t.mid || t.id}-${i}`}
          aria-current={(queue ? index === i : playing(t)) || undefined}
          className={'track' + ((queue ? index === i : playing(t)) ? ' current' : '')}
        >
          <button
            className="thumb"
            title={'播放 ' + tr(t.name || `歌曲 ${t.id}`)}
            onClick={() => play(tracks, i, [], true, source)}
          >
            {numbers ? <span>{numbers.get(t)}</span> : <Cover src={t.album.cover} />}
            <Glyph name={(queue ? index === i : playing(t)) ? 'playing' : 'play'} size={18} />
          </button>
          <div className="track-name">
            {t.mid ? (
              <a href={link('song', t.mid, t.name, '', t.source)}>
                {t.vip && <span className="vip-tag">SVIP</span>}
                {tr(t.name)}
              </a>
            ) : (
              <span>
                {t.vip && <span className="vip-tag">SVIP</span>}
                {tr(t.name || `歌曲 ${t.id}`)}
              </span>
            )}
            <Artists list={t.artists} />
          </div>
          {!queue && !numbers && (
            <div className="album">
              <span className="source-tag">{t.source === 'netease' ? '網易雲' : 'QQ'}</span>
              {t.album.mid ? (
                <a href={link('album', t.album.mid, t.album.name, '', t.album.source)}>{tr(t.album.name)}</a>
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
