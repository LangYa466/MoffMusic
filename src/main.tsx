import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ChevronLeft, FolderOpen, PanelLeft, Settings as SettingsIcon, X } from 'lucide-react'
import { Glyph, PlatformMark, type SymbolName } from './icons'
import { Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  api,
  categories,
  LoginRequired,
  parseSource,
  sources,
  stations,
  type Category,
  type Group,
  type Source,
} from './catalog'
import { ArtistPage, HeartPlaylist, Library, Radio, RecordPage, SearchBar, SearchPage, SongPage, Today } from './pages'
import { LocalMusic, NeteaseLogin } from './features'
import { platforms, useLoginTarget } from './source'
import { loginComplete, play, seek, skip, toggle, usePlayer } from './player'
import { AccountCard, LoginButton, openLogin, useAccount, usePlaylists, type AccountStatus } from './accounts'
import { FavoritesProvider } from './favorites'
import { Cover, Feedback, playlistLink } from './shared'
import { LyricsPage, Modal, QueuePanel, SidePlayer, Transport } from './transport'
import { RoomPanel } from './room'
import { closeRoom, resetRoom, useRoom } from './listen'
import './roomPlayback'
import { Settings, UpdateNotice, useSettings } from './settings'
import { useLanguage, useText, changeLanguage } from './language'
import { usePreferences } from './preferences'
import { Welcome, useGuide } from './welcome'
import './style.css'
import './settings.css'

declare global {
  interface Window {
    onAccountChanged?: (callback: () => void) => () => void
  }
}

function neteaseLoginRequired(error: unknown) {
  return error instanceof LoginRequired && error.source === 'netease'
}

const cache = new QueryClient({
  queryCache: new QueryCache({
    onSettled(data, error) {
      // An aggregate page may succeed with QQ results even though NetEase signed out.
      const expired =
        error instanceof AggregateError ? error.errors.some(neteaseLoginRequired) : neteaseLoginRequired(error)
      const pages = data && typeof data === 'object' && 'pages' in data ? data.pages : undefined
      if (!expired && !(Array.isArray(pages) && pages.some((page) => neteaseLoginRequired(page?.warning)))) return
      const queryKey = ['account', 'netease']
      if (cache.getQueryData<AccountStatus>(queryKey)?.profile) void cache.invalidateQueries({ queryKey })
    },
  }),
  defaultOptions: { queries: { retry: false, staleTime: 60000, refetchOnWindowFocus: false } },
})
// Remember only the selected version after an inactive lyric sheet is evicted.
cache.setQueryDefaults(['lyric-choice'], { gcTime: Infinity })
const channels = { qqmusic: 'QQ 音樂', qq: 'QQ', wechat: '微信' }
function Login({ fromRoom }: { fromRoom: boolean }) {
  const tr = useText()
  const [channel, setChannel] = useState<keyof typeof channels>('qqmusic')
  const [attempt, setAttempt] = useState(0)
  const [qr, setQr] = useState('')
  const [message, setMessage] = useState('')
  useEffect(() => {
    let active = true
    let key = ''
    let timer: number
    setQr('')
    setMessage('正在取得 QR Code…')
    function failed() {
      if (active) setMessage('無法連線到 QQ 音樂，請更新或切換登入方式。')
    }
    async function check() {
      const { code } = await api('/login/qr/check', { key })
      if (!active) return
      if (code === 803) {
        key = ''
        await cache.invalidateQueries({ queryKey: ['account', 'qq'] })
        if (!active) return
        loginComplete('qq')
        useRoom.setState({ needsLogin: false, error: '' })
        if (fromRoom) usePlayer.setState({ panel: 'room' })
      } else if (code === 801 || code === 802) {
        if (code === 802) setMessage('請在手機上確認登入')
        timer = window.setTimeout(() => check().catch(failed), 1800)
      } else {
        setQr('')
        setMessage('QR Code 已失效，請更新。')
      }
    }
    async function begin() {
      const result = await api('/login/qr/key', { channel })
      key = result.data.unikey
      if (!active) return api('/login/qr/cancel', { key })
      const data = await api('/login/qr/create', { key })
      if (!active) return
      setQr(data.data.qrimg)
      setMessage(`請使用${channels[channel]}掃碼登入`)
      timer = window.setTimeout(() => check().catch(failed), 1600)
    }
    void begin().catch(failed)
    return () => {
      active = false
      clearTimeout(timer)
      if (key) void api('/login/qr/cancel', { key }).catch(() => undefined)
    }
  }, [channel, attempt])
  return (
    <Modal className="login" name={tr('登入 QQ 音樂')}>
      <button className="close" title={tr('關閉登入')} onClick={() => usePlayer.setState({ panel: '' })}>
        <X />
      </button>
      <h2>{tr('登入 QQ 音樂')}</h2>
      <div className="filters">
        {(Object.keys(channels) as (keyof typeof channels)[]).map((c) => (
          <button
            key={c}
            aria-pressed={channel === c}
            className={channel === c ? 'active' : ''}
            onClick={() => setChannel(c)}
          >
            {tr(channels[c])}
          </button>
        ))}
      </div>
      {qr && <img src={qr} alt={tr('登入 QR Code')} />}
      <p role="status">{tr(message)}</p>
      <button onClick={() => setAttempt((n) => n + 1)}>{tr('更新 QR Code')}</button>
      <small>
        {tr(
          window.MoffAndroid
            ? '登入後會用 Android 金鑰庫加密保存。可用另一台裝置掃碼，或在官方 App 從相簿辨識截圖。'
            : window.onAccountChanged
              ? '桌面版會使用系統金鑰圈加密儲存登入資訊。若無法使用，關閉程式後需重新登入。'
              : '登入資訊會保留在此瀏覽器，直到登出或授權到期。',
        )}
      </small>
    </Modal>
  )
}
function Page({ kind, params }: { kind: string; params: URLSearchParams }) {
  const id = params.get('id') || ''
  const name = params.get('name') || ''
  const source = parseSource(params.get('source'))
  if (Object.hasOwn(stations, kind)) return <Radio group={kind as Group} source={source} />
  switch (kind) {
    case 'local':
      return (
        <Suspense fallback={<Feedback error={null} />}>
          <LocalMusic />
        </Suspense>
      )
    case 'today':
      return <Today />
    case 'library':
    case 'likes':
      return <Library liked={kind === 'likes'} source={source} local={params.get('local') === '1'} />
    case 'hearts':
      return <HeartPlaylist source={source ?? 'qq'} />
    case 'collection':
      return <LibraryIndex />
    case 'playlist':
    case 'own':
    case 'album':
      return <RecordPage kind={kind} id={id} name={name} cover={params.get('cover') || ''} source={source} />
    case 'song':
      return <SongPage id={id} source={source} />
    case 'artist':
      return <ArtistPage id={id} name={name} source={source} />
    case 'search': {
      const type = params.get('type') || ''
      return (
        <SearchPage
          keyword={params.get('keyword') || ''}
          category={Object.hasOwn(categories, type) ? (type as Category) : 'song'}
          source={source}
        />
      )
    }
    default:
      return <Today home />
  }
}
const destinations: [string, string, SymbolName][] = [
  ['home', '首頁', 'home'],
  ['today', '新發現', 'browse'],
  ['radar', '雷達', 'radio'],
  ['collection', '資料庫', 'library'],
  ['search', '搜尋', 'search'],
]
function LibraryIndex() {
  const tr = useText()
  return (
    <>
      <h1>{tr('資料庫')}</h1>
      <div className="library-index">
        <a href="#likes">
          <Glyph name="favorite" />
          {tr('我喜歡')}
        </a>
        <a href="#library">
          <Glyph name="playlist" />
          {tr('我的歌單')}
        </a>
        <a href="#local">
          <FolderOpen size={20} />
          {tr('本機音樂')}
        </a>
      </div>
    </>
  )
}
function SidebarPlaylists({ source, selected }: { source: Source; selected: string }) {
  const tr = useText()
  const { data } = usePlaylists(source)
  if (!data?.length) return null
  return (
    <>
      <h3>{tr(sources[source])}</h3>
      {data.map((list) => (
        <a key={list.id} className={selected === list.id ? 'selected' : ''} href={playlistLink(list)}>
          <Cover src={list.cover} />
          <span>{tr(list.name)}</span>
        </a>
      ))}
    </>
  )
}

function useAccountChanges(source: Source, id: string | null | undefined) {
  const previous = useRef(id)
  useLayoutEffect(() => {
    if (id === undefined) return
    const before = previous.current
    previous.current = id
    if (before === undefined || before === id) return
    if (before !== null) {
      if (source === 'qq' && (useRoom.getState().room || useRoom.getState().pending)) {
        resetRoom()
        if (id === null) useRoom.setState({ needsLogin: true, error: '登入狀態已失效，請重新登入。' })
      }
      cache.removeQueries({
        predicate: ({ queryKey }) =>
          queryKey[1] === source &&
          String(queryKey.at(-1)) === before &&
          ['library', 'likes', 'own', 'account-detail', 'playlist'].includes(String(queryKey[0])),
      })
    }
    void cache.resetQueries({
      predicate: ({ queryKey: [kind, , scope, searchSource] }) =>
        kind === 'today' ||
        (kind === 'search' && (searchSource === source || searchSource === 'all')) ||
        (kind === 'radio' && (scope === source || scope === 'all')),
    })
  }, [source, id])
}

function App() {
  const tr = useText()
  const failed = useLanguage((s) => s.failed)
  const tab = useSettings((s) => s.tab)
  const guide = useGuide((s) => s.open)
  const [hash, setHash] = useState(location.hash)
  const [offline, setOffline] = useState(!navigator.onLine)
  useEffect(() => {
    const update = () => setOffline(!navigator.onLine)
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])
  const [nav, setNav] = useState(false)
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('moff.sidebar') === 'hidden')
  const main = useRef<HTMLElement>(null)
  const scrollPositions = useRef(new Map<string, number>())
  const previousPage = useRef(location.hash)
  const depth = useRef(0)
  const [kind = '', query] = hash.slice(1).split('?')
  const params = new URLSearchParams(query)
  const loginSource = useLoginTarget((s) => s.source)
  const account = useAccount('qq')
  const netease = useAccount('netease')
  const track = usePlayer((s) => (s.panel === 'lyrics' || s.panel === 'now' ? s.tracks[s.index] : undefined))
  const currentTab = ['library', 'local', 'likes', 'own', 'hearts'].includes(kind) ? 'collection' : kind || 'home'
  useEffect(() => {
    if (kind === 'search' && !query) main.current?.querySelector<HTMLInputElement>('.search input')?.focus()
  }, [kind, query])
  const panel = usePlayer((s) => s.panel)
  const [roomLogin, setRoomLogin] = useState(false)
  useEffect(() => {
    if (panel !== 'login') setRoomLogin(false)
  }, [panel])
  const accountId = account.id
  useAccountChanges('qq', accountId)
  useAccountChanges('netease', netease.id)
  const [refreshFailed, setRefreshFailed] = useState(false)
  const { refetch } = account
  useEffect(() => {
    function changed() {
      void cache.cancelQueries({ queryKey: ['account', 'qq'] })
      void refetch()
    }
    if (!window.MoffAndroid) return window.onAccountChanged?.(changed)
    window.addEventListener('moff-account', changed)
    return () => window.removeEventListener('moff-account', changed)
  }, [refetch])
  useEffect(() => {
    if (!window.MoffAndroid) return
    window.moffBack = () => {
      const popover = document.querySelector<HTMLElement>(':popover-open')
      const dialog =
        document.activeElement?.closest('dialog[open]') ?? Array.from(document.querySelectorAll('dialog[open]')).at(-1)
      if (popover) popover.hidePopover()
      else if (dialog) dialog.dispatchEvent(new Event('cancel', { cancelable: true }))
      else if (document.querySelector('aside.visible')) setNav(false)
      else if (usePlayer.getState().rail) usePlayer.setState({ rail: '' })
      else if (depth.current > 0) history.back()
      else return false
      return true
    }
    window.MoffAndroid.ready()
    return () => {
      delete window.moffBack
    }
  }, [])
  useEffect(() => {
    const controller = new AbortController()
    let lastCheck = 0
    let refreshing = false
    setRefreshFailed(false)
    async function refresh(retry = false) {
      if (refreshing) return
      if (accountId == null) {
        if (cache.getQueryState(['account', 'qq'])?.status === 'error') void refetch()
        return
      }
      refreshing = true
      lastCheck = Date.now()
      const generation = cache.getQueryState(['account', 'qq'])?.dataUpdateCount
      try {
        await api('/login/refresh', {}, retry ? { retry: true } : {}, controller.signal)
        if (!controller.signal.aborted) setRefreshFailed(false)
      } catch (error) {
        if (controller.signal.aborted || generation !== cache.getQueryState(['account', 'qq'])?.dataUpdateCount) return
        if (error instanceof LoginRequired) {
          void cache.cancelQueries({ queryKey: ['account', 'qq'] })
          cache.setQueryData(['account', 'qq'], { profile: null })
        } else {
          setRefreshFailed(true)
          lastCheck = 0
        }
      } finally {
        refreshing = false
      }
    }
    function focus() {
      if (Date.now() - lastCheck >= 5 * 60_000) void refresh()
    }
    async function online() {
      if (accountId == null) {
        await refetch()
        return
      }
      await refresh(true)
      if (
        !controller.signal.aborted &&
        (account.retryable || cache.getQueryState(['account', 'qq'])?.status === 'error')
      )
        void refetch()
    }
    void refresh()
    const timer = setInterval(refresh, 3 * 60 * 60 * 1000)
    window.addEventListener('focus', focus)
    window.addEventListener('online', online)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', focus)
      window.removeEventListener('online', online)
      controller.abort()
    }
  }, [accountId, account.retryable, refetch])
  useLayoutEffect(() => {
    const element = main.current!
    const top = scrollPositions.current.get(hash) || 0
    element.scrollTop = top
    if (element.scrollTop === top) return
    const observer = new ResizeObserver(() => {
      element.scrollTop = top
      if (element.scrollTop === top) observer.disconnect()
    })
    observer.observe(element.querySelector('article')!)
    const stop = () => observer.disconnect()
    element.addEventListener('wheel', stop, { once: true })
    element.addEventListener('touchstart', stop, { once: true })
    return () => {
      stop()
      element.removeEventListener('wheel', stop)
      element.removeEventListener('touchstart', stop)
    }
  }, [hash])
  useEffect(() => {
    history.replaceState({ depth: 0 }, '')
    const navigate = () => {
      const positions = scrollPositions.current
      positions.set(previousPage.current, main.current!.scrollTop)
      if (positions.size > 48) positions.delete(positions.keys().next().value!)
      previousPage.current = location.hash
      depth.current = history.state?.depth ?? depth.current + 1
      history.replaceState({ depth: depth.current }, '')
      setHash(location.hash)
      setNav(false)
      usePlayer.setState({ panel: '' })
    }
    const keyboard = (e: KeyboardEvent) => {
      document.documentElement.dataset.input = 'keyboard'
      if (
        e.isComposing ||
        e.altKey ||
        useSettings.getState().tab ||
        useGuide.getState().open ||
        document.querySelector('.update-notice[open],.lyric-picker[open],.transfer[open],:popover-open')
      )
        return
      if (e.key === 'Escape') setNav(false)
      if (e.key === 'Escape' && !usePlayer.getState().panel) usePlayer.setState({ rail: '' })
      if ((e.ctrlKey || e.metaKey) && e.key === ',' && usePlayer.getState().panel !== 'login') {
        e.preventDefault()
        useSettings.setState({ tab: 'appearance' })
        return
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !usePlayer.getState().panel) {
        e.preventDefault()
        main.current?.querySelector<HTMLInputElement>('.search input')?.select()
        return
      }
      if (
        !usePreferences.getState().mediaKeys ||
        (e.target as Element).closest('input,select,textarea,[contenteditable]') ||
        usePlayer.getState().panel === 'login'
      )
        return
      if (e.code === 'Space' && !e.repeat && !(e.target as Element).closest('button,a')) {
        e.preventDefault()
        toggle()
      }
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault()
        const direction = e.key === 'ArrowRight' ? 1 : -1
        if (e.ctrlKey || e.metaKey) skip(direction)
        else seek(usePlayer.getState().position + 5 * direction)
      }
    }
    const pointer = () => {
      document.documentElement.dataset.input = 'pointer'
    }
    window.addEventListener('pointerdown', pointer, true)
    window.addEventListener('hashchange', navigate)
    window.addEventListener('keydown', keyboard, true)
    return () => {
      window.removeEventListener('pointerdown', pointer, true)
      window.removeEventListener('hashchange', navigate)
      window.removeEventListener('keydown', keyboard, true)
    }
  }, [])
  async function logout(source: Source) {
    if (source === 'netease') {
      await api('/netease/logout', undefined, {})
    } else {
      if (useRoom.getState().joined) await closeRoom()
      resetRoom()
      await api('/logout')
    }
    const { tracks, index } = usePlayer.getState()
    const playing = tracks[index]
    if (playing && !playing.local && (playing.source ?? 'qq') === source) void play([], -1)
    if ((kind === 'own' || kind === 'hearts') && (params.get('source') ?? 'qq') === source) location.hash = 'library'
    await cache.cancelQueries({ queryKey: ['account', source] })
    cache.setQueryData(['account', source], { profile: null })
    cache.removeQueries({
      predicate: ({ queryKey: [kind, id] }) =>
        (kind === 'lyrics' || kind === 'lyric-choice') &&
        typeof id === 'string' &&
        !id.startsWith('blob:') &&
        id.startsWith('netease:') === (source === 'netease'),
    })
  }
  const warning = account.isError
    ? '暫時無法確認登入狀態。'
    : account.warning || (refreshFailed && '暫時無法更新登入狀態，連線恢復後會再試一次。')
  return (
    <>
      {nav && <button className="shade" aria-label={tr('關閉導覽')} onClick={() => setNav(false)} />}
      <aside className={`${nav ? 'visible' : ''} ${collapsed ? 'collapsed' : ''}`}>
        <a className="brand" href="#home" onClick={() => setNav(false)}>
          <img src="/note.svg" alt="" />
          MoffMusic
        </a>
        <nav onClick={() => setNav(false)}>
          <a href="#search" className={kind === 'search' ? 'selected' : ''}>
            <Glyph name="search" />
            {tr('搜尋')}
          </a>
          {destinations.slice(0, 3).map(([id, label, icon]) => (
            <a href={'#' + id} key={id} className={currentTab === id ? 'selected' : ''}>
              <Glyph name={icon} filled={currentTab === id && icon !== 'radio'} />
              {tr(label)}
            </a>
          ))}
          <h3>{tr('資料庫')}</h3>
          <a className={kind === 'likes' ? 'selected' : ''} href="#likes">
            <Glyph name="favorite" />
            {tr('我喜歡')}
          </a>
          <a className={kind === 'library' ? 'selected' : ''} href="#library">
            <Glyph name="library" />
            {tr('我的歌單')}
          </a>
          <a className={kind === 'local' ? 'selected' : ''} href="#local">
            <FolderOpen />
            {tr('本機音樂')}
          </a>
          {platforms.map((source) => (
            <SidebarPlaylists
              key={source}
              source={source}
              selected={
                ['own', 'playlist'].includes(kind) && (params.get('source') ?? 'qq') === source
                  ? params.get('id') || ''
                  : ''
              }
            />
          ))}
        </nav>
        <div className="account">
          {platforms.map((s) => {
            const status = s === 'netease' ? netease : account
            return (
              <div className="account-row" key={s} data-source={s}>
                {status.data ? (
                  <AccountCard
                    source={s}
                    profile={status.data}
                    onLogout={() => logout(s).catch((e) => usePlayer.setState({ notice: e.message }))}
                  />
                ) : (
                  <>
                    <PlatformMark source={s} size={18} />
                    <LoginButton source={s} />
                  </>
                )}
              </div>
            )
          })}
        </div>
      </aside>
      <main ref={main}>
        <div className="top">
          <button
            title={tr('導覽')}
            className="menu"
            onClick={() => {
              if (matchMedia('(max-width: 900px)').matches) return setNav(true)
              localStorage.setItem('moff.sidebar', collapsed ? 'visible' : 'hidden')
              setCollapsed(!collapsed)
            }}
          >
            <PanelLeft size={19} />
          </button>
          {!!kind && kind !== 'home' && (
            <button title={tr('返回')} onClick={() => (depth.current ? history.back() : (location.hash = 'home'))}>
              <ChevronLeft />
            </button>
          )}
          <SearchBar
            key={params.get('keyword')}
            keyword={params.get('keyword') || ''}
            category={params.get('type') || 'song'}
            source={kind === 'search' ? parseSource(params.get('source')) : undefined}
          />
          <button
            className="preferences-link"
            title={tr('設定')}
            onClick={() => useSettings.setState({ tab: 'appearance' })}
          >
            <SettingsIcon size={20} />
          </button>
        </div>
        {failed && (
          <button onClick={() => changeLanguage(useLanguage.getState().locale)}>OpenCC 字典載入失敗，重新載入</button>
        )}
        {warning && (
          <p role="status" className="account-warning">
            {tr(warning)}{' '}
            {(account.isError || account.retryable || refreshFailed) && (
              <button disabled={account.isFetching} onClick={() => account.retry().then(() => setRefreshFailed(false))}>
                {tr('再試一次')}
              </button>
            )}
          </p>
        )}
        {(netease.isError || netease.warning) && (
          <p role="status" className="account-warning">
            {tr(netease.isError ? '無法確認網易雲音樂登入狀態。' : `網易雲音樂：${netease.warning}`)}{' '}
            {netease.isError && (
              <button disabled={netease.isFetching} onClick={() => netease.refetch()}>
                {tr('再試一次')}
              </button>
            )}
          </p>
        )}
        <article key={hash}>
          {offline && kind !== 'local' && (
            <div className="offline" role="status">
              {tr('目前離線，連線後會自動更新。')}
              <a href="#local">{tr('開啟本機音樂')}</a>
            </div>
          )}
          <Page kind={kind} params={params} />
        </article>
      </main>
      <SidePlayer />
      <Transport />
      <nav className="mobile-tabs" aria-label={tr('主要導覽')}>
        {destinations.map(([id, label, icon]) => (
          <a
            key={id}
            href={'#' + id}
            aria-current={id === currentTab ? 'page' : undefined}
            onClick={() => {
              if (id === 'search') main.current?.querySelector<HTMLInputElement>('.search input')?.focus()
              if (id === currentTab) main.current?.scrollTo(0, 0)
            }}
          >
            <Glyph name={icon} size={22} filled={icon === 'home' || icon === 'browse'} />
            {tr(label)}
          </a>
        ))}
      </nav>
      {track && <LyricsPage track={track} />}
      {panel === 'queue' && <QueuePanel />}
      {panel === 'login' &&
        (loginSource === 'netease' ? (
          <Suspense fallback={<Feedback error={null} />}>
            <NeteaseLogin />
          </Suspense>
        ) : (
          <Login fromRoom={roomLogin} />
        ))}
      {panel === 'room' && (
        <RoomPanel
          onLogin={() => {
            setRoomLogin(true)
            openLogin('qq')
          }}
        />
      )}
      {tab && <Settings tab={tab} />}
      {guide && <Welcome />}
      <UpdateNotice blocked={guide || !!tab || !!panel} />
    </>
  )
}
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={cache}>
    <FavoritesProvider>
      <App />
    </FavoritesProvider>
  </QueryClientProvider>,
)
