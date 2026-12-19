import { ChevronDown, Maximize2, Volume2, VolumeX, X } from 'lucide-react'
import { Suspense, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { time, type Song } from './catalog'
import { SyncedLines } from './features'
import { Glyph } from './icons'
import { joinRoom, leaveRoom, useRoom } from './listen'
import { cycle, play, seek, setShuffle, skip, toggle, usePlayer, volume } from './player'
import { Artists, Cover, Feedback, Like, link, TrackList } from './shared'
import { useText } from './language'
import { SoundButton, useSettings } from './settings'
import { usePreferences } from './preferences'

const desktop = matchMedia('(min-width: 1000px)')
function showPane(kind: 'lyrics' | 'queue') {
  if (desktop.matches) usePlayer.setState((s) => ({ rail: s.rail === kind ? '' : kind }))
  else usePlayer.setState({ panel: kind })
}

export function Modal({ name, className, children }: { name: string; className: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = ref.current!
    element.showModal()
    element.querySelector('.current')?.scrollIntoView({ block: 'center' })
    return () => element.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className={className}
      aria-label={name}
      onCancel={() => usePlayer.setState({ panel: '' })}
      onClick={(event) => {
        if (event.target instanceof Element && event.target.closest('a')) usePlayer.setState({ panel: '' })
      }}
    >
      {children}
      <PlayerMessage />
    </dialog>
  )
}
function PlayerMessage() {
  const tr = useText()
  const error = usePlayer((s) => s.error)
  const notice = usePlayer((s) => s.notice)
  const login = usePlayer((s) => s.panel === 'login')
  useEffect(() => {
    if (!notice) return
    const id = setTimeout(() => usePlayer.setState({ notice: '' }), 3200)
    return () => clearTimeout(id)
  }, [notice])
  if (login || (!error && !notice)) return null
  return (
    <div className="error" key={error || notice} role={error ? 'alert' : 'status'}>
      {tr(error || notice)}
      {error && (
        <button title={tr('關閉訊息')} onClick={() => usePlayer.setState({ error: '' })}>
          <X size={18} />
        </button>
      )}
    </div>
  )
}
function Controls() {
  const tr = useText()
  const mode = usePlayer((s) => s.mode)
  const shuffle = usePlayer((s) => s.shuffle)
  const playing = usePlayer((s) => s.playing)
  const empty = usePlayer((s) => !s.tracks.length)
  const loading = usePlayer((s) => s.loading)
  return (
    <div className="controls">
      <button title={tr('隨機播放')} aria-pressed={shuffle} onClick={() => setShuffle(!shuffle)}>
        <Glyph name="shuffle" size={17} />
      </button>
      <button title={tr('上一首')} disabled={empty} onClick={() => skip(-1)}>
        <Glyph name="previous" />
      </button>
      <button className="play" disabled={empty || loading} title={tr(playing ? '暫停' : '播放')} onClick={toggle}>
        <Glyph name={playing ? 'pause' : 'play'} />
      </button>
      <button title={tr('下一首')} disabled={empty} onClick={() => skip(1)}>
        <Glyph name="next" />
      </button>
      <button className="repeat" title={tr(mode)} aria-pressed={mode !== '順序播放'} onClick={cycle}>
        <Glyph name="repeat" size={17} />
        {mode === '單曲循環' && <b>1</b>}
      </button>
    </div>
  )
}
function Progress() {
  const tr = useText()
  const duration = usePlayer((s) => s.duration)
  const t = usePlayer((s) => s.position)
  return (
    <div className="progress">
      <input
        aria-label={tr('播放進度')}
        aria-valuetext={`${time(t)} / ${time(duration)}`}
        type="range"
        min="0"
        max={duration || 1}
        step="0.1"
        value={Math.min(t, duration)}
        disabled={!duration}
        onChange={(e) => seek(e.target.valueAsNumber)}
        style={{ backgroundSize: `${Math.min(100, (t / (duration || 1)) * 100)}% 100%` }}
      />
      <span>{time(t)}</span>
      <span>−{time(duration - t)}</span>
    </div>
  )
}
function Volume() {
  const tr = useText()
  const v = usePlayer((s) => s.volume)
  const previous = useRef(0.75)
  return (
    <div className="volume">
      <button
        title={tr(v ? '靜音' : '取消靜音')}
        onClick={() => {
          if (v) previous.current = v
          volume(v ? 0 : previous.current)
        }}
      >
        {v ? <Volume2 size={18} /> : <VolumeX size={18} />}
      </button>
      <input
        aria-label={tr('音量')}
        type="range"
        min="0"
        max="1"
        step="0.01"
        value={v}
        style={{ backgroundSize: `${v * 100}% 100%` }}
        onChange={(e) => volume(e.target.valueAsNumber)}
      />
    </div>
  )
}
function Lines({ track }: { track: Song }) {
  return (
    <Suspense fallback={<Feedback error={null} />}>
      <SyncedLines key={track.mid} />
    </Suspense>
  )
}
export function LyricsPage({ track }: { track: Song }) {
  const tr = useText()
  const artwork = usePreferences((s) => s.artwork)
  const playing = usePlayer((s) => s.playing)
  const showLyrics = usePlayer((s) => s.panel === 'lyrics')
  return (
    <Modal className={'stage' + (showLyrics ? '' : ' cover-view')} name={tr(showLyrics ? '歌詞' : '播放中')}>
      {artwork && track.album.cover && (
        <div className="ambient" aria-hidden="true">
          <img key={track.album.cover} src={track.album.cover} alt="" />
        </div>
      )}
      <button
        className="close"
        title={tr(showLyrics ? '收起歌詞' : '收起播放器')}
        onClick={() => usePlayer.setState({ panel: '' })}
      >
        <ChevronDown size={26} />
      </button>
      <div className="stage-tools">
        <button onClick={() => useSettings.setState({ tab: 'lyrics' })}>{tr('歌詞設定')}</button>
      </div>
      <div className="deck">
        <div className={playing ? 'sleeve playing' : 'sleeve'}>
          <Cover key={track.album.cover} src={track.album.cover} eager />
        </div>
        <div className="metadata">
          <div>
            <a href={link('song', track.mid, track.name)}>{tr(track.name)}</a>
            <Artists list={track.artists} />
          </div>
          <Like track={track} />
        </div>
        <Progress />
        <Controls />
        <Volume />
        <div className="stage-actions">
          <button
            title={tr('顯示歌詞')}
            aria-pressed={showLyrics}
            onClick={() => usePlayer.setState({ panel: showLyrics ? 'now' : 'lyrics' })}
          >
            <Glyph name="lyrics" size={23} />
          </button>
          <SoundButton />
          <button title={tr('播放列表')} onClick={() => usePlayer.setState({ panel: 'queue' })}>
            <Glyph name="queue" size={22} />
          </button>
        </div>
      </div>
      {showLyrics && <Lines track={track} />}
    </Modal>
  )
}
function QueueContents({ close }: { close: () => void }) {
  const tr = useText()
  const tracks = usePlayer((s) => s.tracks)
  const current = usePlayer((s) => s.index)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    ref.current?.querySelector('.current')?.scrollIntoView({ block: 'nearest' })
  }, [current])
  return (
    <div ref={ref}>
      <div className="line">
        <h2>{tr('播放列表')}</h2>
        <small>{tracks.length} 首</small>
        <button disabled={!tracks.length} onClick={() => play([], -1)}>
          清空
        </button>
        <button title={tr('關閉播放列表')} onClick={close}>
          <X size={19} />
        </button>
      </div>
      <TrackList tracks={tracks} queue />
    </div>
  )
}
export function QueuePanel() {
  const tr = useText()
  return (
    <Modal className="queue" name={tr('播放列表')}>
      <QueueContents close={() => usePlayer.setState({ panel: '' })} />
    </Modal>
  )
}
export function RoomPanel() {
  const tr = useText()
  const room = useRoom((s) => s.room)
  const joined = useRoom((s) => s.joined)
  const syncing = useRoom((s) => s.syncing)
  const error = useRoom((s) => s.error)
  const playing = useRoom((s) => s.playing)
  const playingFlag = useRoom((s) => s.playingFlag)
  const queue = useRoom((s) => s.queue)
  const [entry, setEntry] = useState('')
  const close = () => usePlayer.setState({ panel: '' })
  function submit(event: FormEvent) {
    event.preventDefault()
    joinRoom(entry)
  }
  return (
    <Modal className="queue room" name={tr('一起聽')}>
      <div>
        <div className="line">
          <h2>{tr('一起聽')}</h2>
          {joined && <small>{syncing ? tr('同步中…') : tr('已暫停同步')}</small>}
          <button title={tr('關閉一起聽')} onClick={close}>
            <X size={19} />
          </button>
        </div>
        {joined ? (
          <>
            <p className="room-status">
              {room}
              {playing && playingFlag ? tr('　正在播放') : playing ? tr('　已暫停') : tr('　房內沒有歌曲')}
            </p>
            {playing && (
              <p className="room-playing">
                {tr(playing.name)}
                {playing.artists.length ? ` — ${playing.artists.map((a) => a.name).join('、')}` : ''}
              </p>
            )}
            {queue.length > 1 && (
              <ol className="room-queue">
                {queue.map((item) => (
                  <li key={`${item.id}-${item.mid}`}>{tr(item.name)}</li>
                ))}
              </ol>
            )}
            {error && (
              <p className="room-status" role="alert">
                {tr(error)}
              </p>
            )}
            <button className="room-leave" onClick={leaveRoom}>
              {tr('離開房間')}
            </button>
          </>
        ) : (
          <form onSubmit={submit}>
            <p className="room-status">{tr('貼上朋友分享的邀請連結或房間 ID，跟著對方一起聽。')}</p>
            <label className="room-entry accent">
              <input
                value={entry}
                onChange={(e) => setEntry(e.target.value)}
                placeholder={tr('邀請連結或房間 ID')}
                autoFocus
                enterKeyHint="go"
              />
            </label>
            {error && (
              <p className="room-status" role="alert">
                {tr(error)}
              </p>
            )}
            <button className="room-join" disabled={!entry.trim() || syncing}>
              {syncing ? tr('加入中…') : tr('加入房間')}
            </button>
          </form>
        )}
      </div>
    </Modal>
  )
}
export function SidePlayer() {
  const tr = useText()
  const rail = usePlayer((s) => s.rail)
  const track = usePlayer((s) => s.tracks[s.index])
  useEffect(() => {
    function resize() {
      const { rail, panel } = usePlayer.getState()
      if (!desktop.matches && rail) usePlayer.setState({ rail: '', panel: panel || rail })
    }
    desktop.addEventListener('change', resize)
    return () => desktop.removeEventListener('change', resize)
  }, [])
  if (!rail) return null
  const close = () => usePlayer.setState({ rail: '' })
  return (
    <section key={rail} className={'rail ' + rail} aria-label={tr(rail === 'queue' ? '播放列表' : '歌詞')}>
      {rail === 'queue' ? (
        <QueueContents close={close} />
      ) : (
        track && (
          <>
            <div className="line">
              <h2>{tr('歌詞')}</h2>
              <button title={tr('全螢幕歌詞')} onClick={() => usePlayer.setState({ panel: 'lyrics' })}>
                <Maximize2 size={17} />
              </button>
              <button title={tr('關閉歌詞')} onClick={close}>
                <X size={19} />
              </button>
            </div>
            <Lines track={track} />
          </>
        )
      )}
    </section>
  )
}
export function Transport() {
  const tr = useText()
  const track = usePlayer((s) => s.tracks[s.index])
  const loading = usePlayer((s) => s.loading)
  const panel = usePlayer((s) => s.panel)
  const rail = usePlayer((s) => s.rail)
  function expand() {
    usePlayer.setState({ panel: desktop.matches ? 'lyrics' : 'now' })
  }
  return (
    <>
      <footer>
        <Controls />
        <div className="now">
          <button disabled={!track} title={tr('播放中')} onClick={expand}>
            <Cover key={track?.album.cover} src={track?.album.cover || ''} eager />
          </button>
          <div className="track-name">
            {track ? (
              <>
                <button className="now-title" onClick={expand}>
                  {tr(track.name)}
                </button>
                {loading ? (
                  <small>{tr('載入中…')}</small>
                ) : (
                  <div className="now-info">
                    <Artists list={track.artists} />
                    {track.album.mid && (
                      <a href={link('album', track.album.mid, track.album.name)}> — {tr(track.album.name)}</a>
                    )}
                  </div>
                )}
              </>
            ) : (
              tr('尚未播放')
            )}
            <Progress />
          </div>
          {track && <Like track={track} />}
        </div>
        <div className="tools">
          <button
            disabled={!track}
            title={tr('歌詞')}
            aria-pressed={rail === 'lyrics'}
            onClick={() => showPane('lyrics')}
          >
            <Glyph name="lyrics" />
          </button>
          <button title={tr('播放列表')} aria-pressed={rail === 'queue'} onClick={() => showPane('queue')}>
            <Glyph name="queue" />
          </button>
          <button
            title={tr('一起聽')}
            aria-pressed={panel === 'room'}
            onClick={() => usePlayer.setState({ panel: panel === 'room' ? '' : 'room' })}
          >
            <Glyph name="room" />
          </button>
          <SoundButton />
          <Volume />
        </div>
      </footer>
      {!panel && <PlayerMessage />}
    </>
  )
}
