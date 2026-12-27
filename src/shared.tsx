import { ChevronDown, ChevronUp, Info, ListEnd, ListPlus, Music2, Search, X } from 'lucide-react'
import { Fragment, memo, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { LoginButton } from './accounts'
import { ActionPopover } from './ActionPopover'
import { LoginRequired, songKey, sources, time, type Artist, type Playlist, type Song, type Source } from './catalog'
import { Like, TransferAction } from './favorites'
import { Glyph, PlatformMark } from './icons'
import { useText } from './language'
import { preparePlaylist, useRoom } from './listen'
import { enqueue, move, play, remove, setShuffle, usePlayer, type StationSource } from './player'

export function link(kind: string, id: string, name = '', cover = '', source?: Source) {
  return `#${kind}?${new URLSearchParams({ id, name, cover, ...(source && { source }) })}`
}
export function playlistLink(p: Playlist) {
  return link(p.own ? 'own' : 'playlist', p.id, p.name, p.cover, p.source ?? 'qq')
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
export function Feedback({ error, retry, partial }: { error: Error | null; retry?: () => void; partial?: boolean }) {
  const tr = useText()
  return (
    <div className={partial ? 'feedback partial' : 'feedback'} role="status">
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
function TrackActions({ track }: { track: Song }) {
  const tr = useText()
  return (
    <ActionPopover
      menu
      trigger={{ title: tr('更多操作'), className: 'row-menu', children: <Glyph name="more" size={18} /> }}
      label={tr(track.name)}
      className="song-actions"
    >
      {() => (
        <>
          <button role="menuitem" onClick={() => enqueue(track, true)}>
            <ListPlus size={18} />
            {tr('下一首播放')}
          </button>
          <button role="menuitem" onClick={() => enqueue(track, false)}>
            <ListEnd size={18} />
            {tr('加入播放列表')}
          </button>
          <TransferAction track={track} />
          <a role="menuitem" href={link('song', track.mid, track.name, '', track.source)}>
            <Info size={17} />
            {tr('歌曲介紹')}
          </a>
          {track.album.mid && (
            <a role="menuitem" href={link('album', track.album.mid, track.album.name, '', track.source)}>
              <Glyph name="library" size={17} />
              {tr('顯示專輯')}
            </a>
          )}
        </>
      )}
    </ActionPopover>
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
    if (!destination || !rows[from]) return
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
  const currentKey = current?.mid ? songKey(current) : undefined
  return (
    <div ref={list} className={queue ? 'tracks compact' : numbers ? 'tracks numbered' : 'tracks'}>
      {tracks.map((t, i) => {
        const active = queue ? index === i : !!t.mid && currentKey === songKey(t)
        const sourceName = t.local ? '' : sources[t.source ?? 'qq']
        const title = tr(t.name || `歌曲 ${t.id}`)
        return (
          <div
            key={`${t.mid ? songKey(t) : t.id}-${i}`}
            aria-current={active || undefined}
            className={'track' + (active ? ' current' : '')}
          >
            <button
              className="thumb"
              title={tr('播放') + ' ' + title}
              onClick={() => play(tracks, i, [], true, source)}
            >
              {numbers ? <span>{numbers.get(t)}</span> : <Cover src={t.album.cover} />}
              <Glyph name={active ? 'playing' : 'play'} size={18} />
            </button>
            <div className="track-name">
              <div className="track-title">
                {sourceName && (
                  <span className="track-source" role="img" aria-label={tr(sourceName)} title={tr(sourceName)}>
                    <PlatformMark source={t.source ?? 'qq'} size={15} />
                  </span>
                )}
                {t.vip && <span className="vip-tag">{t.source === 'netease' ? tr('黑膠 VIP') : 'SVIP'}</span>}
                {t.mid ? (
                  <a href={link('song', t.mid, t.name, '', t.source)} title={title}>
                    {title}
                  </a>
                ) : (
                  <span>{title}</span>
                )}
              </div>
              <Artists list={t.artists} />
            </div>
            {!queue && !numbers && (
              <div className="album">
                {t.album.mid ? (
                  <a href={link('album', t.album.mid, t.album.name, '', t.source)}>{tr(t.album.name)}</a>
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
        )
      })}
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
    if (useRoom.getState().joined) {
      usePlayer.setState({ panel: 'room' })
      void preparePlaylist(visible, shuffle)
      return
    }
    setShuffle(shuffle)
    void play(visible, shuffle ? Math.floor(Math.random() * visible.length) : 0, [], true, continuation)
  }
  return (
    <>
      <div className="line track-actions">
        <button className="accent" disabled={!visible.length} onClick={() => start(false)}>
          <Glyph name="play" size={15} />
          {tr('全部播放')}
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
