import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, ChevronUp, Info, ListEnd, ListPlus, Music2, Search, X } from 'lucide-react'
import { createContext, Fragment, memo, useContext, useMemo, useRef, useState, type ReactNode } from 'react'
import { Glyph } from './icons'
import { api, LoginRequired, personal, time, type Artist, type Playlist, type Song } from './catalog'
import { enqueue, move, play, remove, setShuffle, usePlayer } from './player'
import { useText } from './language'

export function link(kind: string, id: string, name = '', cover = '') {
  return `#${kind}?${new URLSearchParams({ id, name, cover })}`
}
export function playlistLink(p: Playlist) {
  return link(p.own ? 'own' : 'playlist', p.id, p.name, p.cover)
}
export function Cover({ src, eager = false }: { src: string; eager?: boolean }) {
  const [failed, setFailed] = useState('')
  return <span className="art">{src && failed !== src
    ? <img src={src} loading={eager ? 'eager' : 'lazy'} decoding="async" alt="" onError={() => setFailed(src)}/>
    : <Music2 size="42%"/>}</span>
}
export function Artists({ list }: { list: Artist[] }) {
  const tr = useText()
  return <span className="artists">{list.map((a, i) => <Fragment key={i}>{i > 0 && '、'}
    {a.mid ? <a href={link('artist', a.mid, a.name)}>{tr(a.name)}</a> : tr(a.name)}</Fragment>)}</span>
}
export function useAccount() {
  return useQuery({ queryKey: ['account'], queryFn: async () => (await api('/login/status')).data.profile ?? null,
    staleTime: 5 * 60_000 })
}
export function useLibraryLikes() {
  const account = useAccount()
  return useQuery({ queryKey: ['likes'], queryFn: ({ signal }) => personal(signal), enabled: !!account.data, staleTime: 120000 })
}
export function LoginButton() {
  const tr = useText()
  return <button className="accent" onClick={() => usePlayer.setState({ panel: 'login' })}>{tr('登入 QQ 音樂')}</button>
}
export function Feedback({ error, retry }: { error: Error | null; retry?: () => void }) {
  const tr = useText()
  return <div className="feedback" role="status">{error ? <><p>{tr(error.message)}</p>
    {error instanceof LoginRequired ? <LoginButton/> : retry && <button onClick={retry}>{tr('再試一次')}</button>}</> : tr('載入中…')}</div>
}
const Favorites = createContext<{
  ids: Set<string>; pending: boolean; error: boolean; change: (track: Song) => void
} | null>(null)

export function FavoritesProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient()
  const account = useAccount()
  const likes = useLibraryLikes()
  const ids = useMemo(() => new Set(likes.data?.map(t => t.mid)), [likes.data])
  const mutation = useMutation({ mutationFn: async (track: Song) => {
    const liked = ids.has(track.mid)
    const { id, mid, type } = track
    const result = await api('/user/song/like', {}, { song: { id, mid, type }, liked: !liked })
    if (result.liked !== !liked) throw new Error('未能確認收藏狀態。')
    return result.liked
  }, onSuccess(value, track) {
    client.setQueryData<Song[]>(['likes'], (old = []) => value ? [track, ...old] : old.filter(t => t.mid !== track.mid))
  }, onError(error) {
    if (error instanceof LoginRequired) usePlayer.setState({ panel: 'login' })
    else usePlayer.setState({ notice: error.message })
    void client.invalidateQueries({ queryKey: ['likes'] })
  } })
  return <Favorites.Provider value={{ ids, error: !!likes.error, pending: mutation.isPending || likes.isFetching,
    change(track) {
      if (!account.data || likes.error instanceof LoginRequired) usePlayer.setState({ panel: 'login' })
      else if (likes.error) void likes.refetch()
      else mutation.mutate(track)
    } }}>{children}</Favorites.Provider>
}
export function Like({ track }: { track: Song }) {
  const tr = useText()
  const favorites = useContext(Favorites)!
  if (track.local) return null
  const liked = favorites.ids.has(track.mid)
  return <button title={tr(favorites.error ? '重新載入喜歡狀態' : liked ? '取消喜歡' : '喜歡')} aria-pressed={liked} className={liked ? 'liked' : ''}
    disabled={favorites.pending} onClick={() => favorites.change(track)}><Glyph name="favorite" size={18} filled={liked}/></button>
}
function TrackActions({ track }: { track: Song }) {
  const tr = useText()
  const menu = useRef<HTMLDivElement>(null)
  return <><button title={tr('更多操作')} className="row-menu" onClick={e => {
    const el = menu.current!
    const bounds = e.currentTarget.getBoundingClientRect()
    el.showPopover()
    el.style.left = `${Math.max(8, bounds.right - el.offsetWidth)}px`
    el.style.top = `${bounds.bottom + el.offsetHeight + 12 < innerHeight ? bounds.bottom + 4 : Math.max(8, bounds.top - el.offsetHeight - 4)}px`
  }}><Glyph name="more" size={18}/></button>
  <div ref={menu} popover="auto" className="song-actions" onClick={() => menu.current?.hidePopover()}>
    <button onClick={() => enqueue(track, true)}><ListPlus size={18}/>{tr('下一首播放')}</button>
    <button onClick={() => enqueue(track, false)}><ListEnd size={18}/>{tr('加入播放列表')}</button>
    <a href={link('song', track.mid, track.name)}><Info size={17}/>{tr('歌曲介紹')}</a>
    {track.album.mid && <a href={link('album', track.album.mid, track.album.name)}><Glyph name="library" size={17}/>{tr('顯示專輯')}</a>}
  </div></>
}
export const TrackList = memo(function TrackList({ tracks, queue = false, numbers }: {
  tracks: Song[]; queue?: boolean; numbers?: Map<Song, number>
}) {
  const tr = useText()
  const current = usePlayer(s => s.tracks[s.index])
  const index = usePlayer(s => s.index)
  if (!tracks.length) return <p className="feedback">{tr('目前沒有歌曲')}</p>
  return <div className={queue ? 'tracks compact' : numbers ? 'tracks numbered' : 'tracks'}>{tracks.map((t, i) => <div
    key={`${t.mid}-${i}`} aria-current={(queue ? index === i : current?.mid === t.mid) || undefined}
    className={'track' + ((queue ? index === i : current?.mid === t.mid) ? ' current' : '')}>
    <button className="thumb" title={'播放 ' + tr(t.name)} onClick={() => play(tracks, i)}>
      {numbers ? <span>{numbers.get(t)}</span> : <Cover src={t.album.cover}/>}
      <Glyph name={(queue ? index === i : current?.mid === t.mid) ? 'playing' : 'play'} size={18}/></button>
    <div className="track-name"><a href={link('song', t.mid, t.name)}>{tr(t.name)}</a><Artists list={t.artists}/></div>
    {!queue && !numbers && <div className="album">{t.album.mid ? <a href={link('album', t.album.mid, t.album.name)}>{tr(t.album.name)}</a> : tr(t.album.name)}</div>}
    <small>{t.duration > 0 ? time(t.duration) : '–'}</small>
    <Like track={t}/>
    {queue ? <>
      <button title="上移" disabled={i === 0} onClick={() => move(i, -1)}><ChevronUp size={16}/></button>
      <button title="下移" disabled={i === tracks.length - 1} onClick={() => move(i, 1)}><ChevronDown size={16}/></button>
      <button title={tr('從播放列表移除')} onClick={() => remove(i)}><X size={16}/></button></> : <TrackActions track={t}/>}
  </div>)}</div>
})
export function TrackSection({ tracks, album = false }: { tracks: Song[]; album?: boolean }) {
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
    return tracks.filter(t => tr(t.name).toLowerCase().includes(token) || tr(t.album.name).toLowerCase().includes(token)
      || t.artists.some(a => tr(a.name).toLowerCase().includes(token)))
  }, [tracks, filter, tr])
  function start(shuffle: boolean) {
    setShuffle(shuffle)
    void play(visible, shuffle ? Math.floor(Math.random() * visible.length) : 0)
  }
  return <><div className="line track-actions">
    <button className="accent" disabled={!visible.length} onClick={() => start(false)}><Glyph name="play" size={15}/>全部播放</button>
    <button className="mix" disabled={!visible.length} onClick={() => start(true)}><Glyph name="shuffle" size={17}/>{tr('隨機播放')}</button>
    <small>{visible.length} 首歌曲</small>
    {(tracks.length > 8 || filter) && <label className="filter"><Search size={15}/><input aria-label={tr('篩選曲目')} type="search" value={filter}
      placeholder={tr('篩選曲目')} onChange={e => setFilter(e.target.value)}/></label>}</div>
    {filter && !visible.length ? <p className="feedback">{tr('找不到符合的曲目')}</p> : <TrackList tracks={visible} numbers={numbers}/>}</>
}
