import { Check, Copy, Link2, MessageSquareText, RefreshCw, Users, X } from 'lucide-react'
import { memo, useEffect, useMemo, useRef, useState, type SubmitEvent } from 'react'
import { useAccount } from './accounts'
import { LoginRequired, time, type Song } from './catalog'
import { Glyph } from './icons'
import { useText } from './language'
import {
  cancelPlaylist,
  canShare,
  canStartRoom,
  closeRoom,
  confirmPlaylist,
  createRoom,
  inviteLink,
  inviteShareText,
  joinRoom,
  refreshRoom,
  reportAction,
  useRoom,
} from './listen'
import { skip, toggle, usePlayer } from './player'
import { Cover } from './shared'
import { Modal, Progress } from './transport'
import './room.css'

function SongTitle({ track }: { track: Song }) {
  const tr = useText()
  const name = tr(track.name || '未命名歌曲')
  const artists = tr(track.artists.map((artist) => artist.name).join('、'))
  return (
    <>
      <Cover src={track.album.cover} eager mark={track.source ?? 'qq'} />
      <div className="room-title">
        <strong title={name}>{name}</strong>
        <small title={artists}>{artists || (track.duration ? time(track.duration) : tr('QQ 音樂'))}</small>
      </div>
    </>
  )
}

function PlaylistStatus() {
  const tr = useText()
  const status = useRoom((s) => s.playlist)
  if (!status) return null
  if (status.phase === 'failed') {
    return (
      <div className="room-import">
        <p role="alert">{tr(status.message)}</p>
        <button onClick={cancelPlaylist}>{tr('關閉訊息')}</button>
      </div>
    )
  }
  const { available, done, total, overLimit } = status
  const matching = status.phase === 'matching'
  const preview = status.phase === 'preview'
  return (
    <div className="room-import">
      <div>
        <strong role={matching ? undefined : 'status'}>
          {tr(matching ? `配對 QQ 音樂版本 ${done}/${total}` : `${available} 首可一起聽，略過 ${total - available} 首`)}
        </strong>
        {matching && <progress aria-label={tr('歌單配對進度')} value={done} max={total} />}
        {overLimit > 0 && <p>{tr(`房間上限 1,000 首，另有 ${overLimit} 首未處理。`)}</p>}
        {preview && (
          <p>
            {tr(status.shuffle ? '將取代房間歌單並隨機播放。' : `將取代房間歌單，先播《${status.tracks[0].name}》。`)}
          </p>
        )}
      </div>
      <div className="room-row">
        <button onClick={cancelPlaylist}>{tr(matching ? '取消配對' : preview ? '取消' : '知道了')}</button>
        {preview && (
          <button className="accent" onClick={confirmPlaylist}>
            {tr('取代並播放')}
          </button>
        )}
      </div>
    </div>
  )
}

function Lobby({ onLogin }: { onLogin: () => void }) {
  const tr = useText()
  const account = useAccount('qq')
  const track = usePlayer((s) => s.tracks[s.index])
  const tracks = usePlayer((s) => s.tracks)
  const mixed = useMemo(() => tracks.some((item) => item.source === 'netease' && !item.local), [tracks])
  const { pending, error, draft, needsLogin, playlist } = useRoom()
  useEffect(
    () => () => {
      const state = useRoom.getState()
      if (state.pending === 'create' && state.playlist?.phase === 'matching') cancelPlaylist()
    },
    [],
  )
  const input = useRef<HTMLInputElement>(null)
  const login = needsLogin || account.error instanceof LoginRequired || (account.isSuccess && !account.data)
  const busy = !!pending || account.isPending
  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    if (login) return onLogin()
    void joinRoom(draft)
  }
  function create() {
    const { tracks, index, position, playing, mode, shuffle } = usePlayer.getState()
    void createRoom({ songs: tracks, index, position, playing, mode, shuffle, playback: usePlayer.getState })
  }
  function edit(value: string) {
    useRoom.setState({ draft: value, error: '' })
  }
  return (
    <div className="room-lobby">
      {login ? (
        <p>{tr('登入 QQ 音樂後，就能建立或加入房間。')}</p>
      ) : canStartRoom(track) ? (
        <div className="room-track">
          <SongTitle track={track} />
          <button className="accent" disabled={busy} onClick={create}>
            {tr(pending === 'create' ? '建立中…' : '建立房間')}
          </button>
        </div>
      ) : (
        <div className="room-track">
          <div className="room-title">
            <strong>{tr('建立房間')}</strong>
            <small>
              {tr(
                track?.local
                  ? '本機歌曲無法分享，請選一首 QQ 音樂或網易雲音樂的歌。'
                  : '先選一首 QQ 音樂或網易雲音樂的歌，再邀朋友一起聽。',
              )}
            </small>
          </div>
          <a className="room-pick" href="#search">
            {tr('去選歌')}
          </a>
        </div>
      )}
      {playlist?.phase === 'matching' ? (
        <PlaylistStatus />
      ) : (
        !login &&
        canStartRoom(track) &&
        mixed && (
          <p className="room-hint">
            {tr('建立時會依序配對 QQ 音樂版本，略過本機歌曲和無法確認版本的歌。最多加入 1,000 首。')}
          </p>
        )
      )}
      <form onSubmit={submit} aria-busy={!!pending}>
        <label htmlFor="room-entry">{tr(login ? '已有邀請？可先貼在這裡' : '加入房間')}</label>
        <div className="room-row">
          <div className="room-field">
            <Link2 size={18} aria-hidden="true" />
            <input
              id="room-entry"
              ref={input}
              value={draft}
              disabled={!!pending}
              onChange={(event) => edit(event.target.value)}
              placeholder={tr('邀請文字、連結或房間 ID')}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              enterKeyHint="go"
            />
            {draft && !pending && (
              <button
                title={tr('清除邀請')}
                type="button"
                onClick={() => {
                  edit('')
                  input.current?.focus()
                }}
              >
                <X size={16} />
              </button>
            )}
          </div>
          <button type="submit" className="accent" disabled={busy || (!login && !draft.trim())}>
            {tr(login ? '登入 QQ 音樂' : pending === 'join' ? '加入中…' : '加入')}
          </button>
        </div>
      </form>
      {error && (
        <p className="room-failure" role="alert">
          {tr(error)}
        </p>
      )}
    </div>
  )
}

function Invitation() {
  const tr = useText()
  const invite = useRoom((s) => s.invite)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState<'link' | 'text' | ''>('')
  const [attempt, setAttempt] = useState(0)
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (invite) return
    let active = true
    void inviteLink().catch((failure) => {
      if (active) setError(failure instanceof Error ? failure.message : '無法取得邀請連結，請重試。')
    })
    return () => {
      active = false
    }
  }, [attempt, invite])
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(''), 2000)
    return () => clearTimeout(timer)
  }, [copied])
  async function copy(kind: 'link' | 'text') {
    const input = field.current
    if (!input || !invite) return
    const value = kind === 'link' ? invite : inviteShareText(invite)
    setError('')
    try {
      await navigator.clipboard.writeText(value)
    } catch {
      // Only descendants of the active modal can receive focus for a legacy copy.
      if (!input.isConnected) return
      const previous = document.activeElement
      input.value = value
      input.select()
      let success = false
      try {
        success = document.execCommand('copy')
      } catch {
        // The selected URL is still available for a manual copy.
      } finally {
        input.value = invite
      }
      if (!success) {
        input.focus()
        input.select()
        setCopied('')
        setError('無法存取剪貼簿，請手動複製已選取的連結。')
        return
      }
      if (previous instanceof HTMLElement) previous.focus()
    }
    setCopied(kind)
  }
  return (
    <div className="room-invitation">
      <div className="room-row">
        {invite ? (
          <>
            <label className="room-field">
              <Link2 size={18} aria-hidden="true" />
              <input
                ref={field}
                readOnly
                value={invite}
                aria-label={tr('邀請連結')}
                onFocus={(event) => event.currentTarget.select()}
              />
            </label>
            <button className="accent" onClick={() => copy('link')}>
              {copied === 'link' ? <Check size={16} /> : <Copy size={16} />}
              {tr(copied === 'link' ? '已複製' : '複製連結')}
            </button>
            <button
              className="room-share"
              title={tr('複製分享文字')}
              aria-label={tr('複製分享文字')}
              onClick={() => copy('text')}
            >
              {copied === 'text' ? <Check size={19} /> : <MessageSquareText size={19} />}
              <span>{tr(copied === 'text' ? '已複製' : '複製分享文字')}</span>
            </button>
          </>
        ) : error ? (
          <button
            className="room-retry"
            onClick={() => {
              setError('')
              setAttempt((n) => n + 1)
            }}
          >
            <RefreshCw size={16} />
            {tr('重新取得邀請連結')}
          </button>
        ) : (
          <small role="status">{tr('正在準備邀請連結…')}</small>
        )}
      </div>
      {error && (
        <p className="room-failure" role="alert">
          {tr(error)}
        </p>
      )}
      <span className="room-announcement" role="status">
        {copied && tr(copied === 'link' ? '已複製邀請連結' : '已複製分享文字')}
      </span>
    </div>
  )
}

const RoomQueue = memo(function RoomQueue({ tracks, index }: { tracks: Song[]; index: number }) {
  const tr = useText()
  const list = useRef<HTMLOListElement>(null)
  useEffect(() => {
    const current = list.current?.children[index] as HTMLElement | undefined
    if (!list.current || !current) return
    const top = current.offsetTop
    const bottom = top + current.offsetHeight
    if (top < list.current.scrollTop) list.current.scrollTop = top
    else if (bottom > list.current.scrollTop + list.current.clientHeight)
      list.current.scrollTop = bottom - list.current.clientHeight
  }, [index])
  if (!tracks.length) return null
  return (
    <section className="room-list">
      <h3>
        {tr('房間歌單')}{' '}
        <small>
          {tracks.length} {tr('首')}
        </small>
      </h3>
      <ol ref={list} aria-label={tr('房間歌單')}>
        {tracks.map((track, i) => (
          <li key={`${track.id}-${i}`}>
            <button
              aria-current={i === index ? 'true' : undefined}
              disabled={!canShare(track)}
              title={tr(track.name || `歌曲 ${track.id}`)}
              onClick={() => reportAction({ type: 'song', song: track, index: i })}
            >
              <span>{i === index ? <Glyph name="playing" size={15} /> : i + 1}</span>
              <span>{tr(track.name || `歌曲 ${track.id}`)}</span>
              <small>{track.duration > 0 && time(track.duration)}</small>
            </button>
          </li>
        ))}
      </ol>
    </section>
  )
})

function RoomPlayback({ track }: { track: Song }) {
  const tr = useText()
  const local = usePlayer((s) => s.tracks[s.index])
  const playing = usePlayer((s) => s.playing)
  const loading = usePlayer((s) => s.loading)
  const matches = canShare(local) && local.id === track.id
  const current = matches && local ? local : track
  return (
    <div className="room-playback">
      <div className="room-track">
        <SongTitle track={current} />
        <div className="room-controls">
          <button title={tr('上一首')} disabled={!matches} onClick={() => skip(-1)}>
            <Glyph name="previous" size={17} />
          </button>
          <button
            className="room-play"
            title={tr(loading || !matches ? '載入歌曲中' : playing ? '暫停' : '播放')}
            disabled={!matches || loading}
            onClick={toggle}
          >
            <Glyph name={matches && playing ? 'pause' : 'play'} size={22} />
          </button>
          <button title={tr('下一首')} disabled={!matches} onClick={() => skip(1)}>
            <Glyph name="next" size={17} />
          </button>
        </div>
      </div>
      {matches ? <Progress /> : <small role="status">{tr('正在切換歌曲…')}</small>}
    </div>
  )
}

function ActiveRoom() {
  const tr = useText()
  const { room, session, pending, members, names, owner, playing, inviterUin, queue, queueIndex, error } = useRoom()
  const [confirm, setConfirm] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const leaving = pending === 'quit'
  const listeners = names.map(tr).join('、')
  async function refresh() {
    setRefreshing(true)
    try {
      await refreshRoom(true)
    } finally {
      setRefreshing(false)
    }
  }
  return (
    <>
      <div className="room-members">
        <Users size={16} aria-hidden="true" />
        {members > 0 && (
          <span>
            {members} {tr('人')}
          </span>
        )}
        {listeners && <span title={listeners}>{listeners}</span>}
        <button aria-label={tr('更新房間狀態')} onClick={refresh} disabled={refreshing || leaving}>
          <RefreshCw size={15} />
          {tr(refreshing ? '更新中…' : '更新')}
        </button>
      </div>
      <fieldset className="room-body" disabled={leaving}>
        <PlaylistStatus />
        {playing ? <RoomPlayback track={playing} /> : <p>{tr('房間還沒有歌曲。收起視窗後選一首歌，就能一起播放。')}</p>}
        <Invitation key={`${session}:${playing?.id}:${inviterUin}`} />
        <RoomQueue tracks={queue} index={queueIndex} />
      </fieldset>
      {error && (
        <p className="room-failure" role="alert">
          {tr(error)}
        </p>
      )}
      <div className="room-exit">
        {confirm && !leaving ? (
          <>
            <span role="status">{tr('確定要關閉房間嗎？')}</span>
            <button onClick={() => setConfirm(false)}>{tr('取消')}</button>
            <button
              className="room-danger"
              onClick={() => {
                setConfirm(false)
                void closeRoom()
              }}
            >
              {tr('確定關閉')}
            </button>
          </>
        ) : (
          <>
            <small>
              {tr(owner ? '房主' : '房間 ID')} · <bdi>{room}</bdi>
            </small>
            <button
              className="room-danger"
              disabled={leaving}
              onClick={() => (owner ? setConfirm(true) : void closeRoom())}
            >
              {tr(leaving ? (owner ? '關閉中…' : '離開中…') : owner ? '關閉房間' : '離開房間')}
            </button>
          </>
        )}
      </div>
    </>
  )
}

export function RoomPanel({ onLogin }: { onLogin: () => void }) {
  const tr = useText()
  const joined = useRoom((s) => s.joined)
  return (
    <Modal className="room" name={tr('一起聽')}>
      <div className="room-head">
        <Glyph name="room" size={24} />
        <h2>{tr('一起聽')}</h2>
        <button title={tr(joined ? '收起視窗' : '關閉視窗')} onClick={() => usePlayer.setState({ panel: '' })}>
          <X size={20} />
        </button>
      </div>
      {joined ? <ActiveRoom /> : <Lobby onLogin={onLogin} />}
    </Modal>
  )
}
