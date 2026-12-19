import { api, song, songs, type Song } from './catalog.ts'
import { create } from 'zustand'

// 一起聽（listen together）：跟 QQ 音樂 PC 客端同一組 musicu 協定，
// 房況欄位見 server.mjs 的 /api/listen/:action 與 QQMusicAPI/REVERSE_NOTES.md。
export type RoomState = {
  room: string | null
  joined: boolean
  syncing: boolean
  error: string
  members: number
  playing: Song | null
  /** Server's authoritative playback position, in seconds, at `anchorAt`. */
  offset: number
  anchorAt: number
  playingFlag: boolean
}

export const useRoom = create<RoomState>(() => ({
  room: null,
  joined: false,
  syncing: false,
  error: '',
  members: 0,
  playing: null,
  offset: 0,
  anchorAt: 0,
  playingFlag: false,
}))
const { getState: roomState, setState: setRoom } = useRoom

type PlayingInfo = {
  playingSongInfo?: { songID?: number; songType?: number; songDuration?: number; title?: string; mid?: string }
  playStatus?: number
  songOffset?: number
  songStartTime?: number
  songPlayVersion?: number
}
type RoomData = {
  songPlayingInfo?: PlayingInfo
  songList?: unknown[]
  toast?: string | null
  msg?: string
}

async function call(action: string, param: Record<string, unknown> = {}): Promise<RoomData> {
  const result = await api(`/listen/${action}`, {}, param)
  if (result.code !== 0) throw new Error(result.message || '一起聽要求失敗，請稍後重試。')
  return result.data ?? {}
}

function applyRoom(data: RoomData) {
  const info = data.songPlayingInfo
  const playing = info?.playingSongInfo
  setRoom({
    // playingSongInfo carries only the numeric songID — no mid. The mid is resolved
    // asynchronously in loadPlaying() before playback.
    playing: playing?.songID
      ? {
          ...song({ id: playing.songID, title: playing.title, interval: playing.songDuration }),
          mid: playing.mid ?? '',
        }
      : null,
    offset: info?.songOffset ?? 0,
    // songStartTime is when the host started this song; fall back to arrival time.
    anchorAt: info?.songStartTime ? info.songStartTime * 1000 : Date.now(),
    playingFlag: (info?.playStatus ?? 0) === 1,
    joined: true,
    error: '',
  })
}

/**
 * Joins a room by ID. `input` may be a bare showID, a QQ Music invite URL
 * (`...listen_together/...?showID=...` etc.), or `showID/fromEncryptedUin`.
 * The PC client sends both fields on Entry (see REVERSE_NOTES.md); fromEncryptedUin
 * is optional — whether upstream requires it for someone else's room is unverified.
 */
export async function joinRoom(input: string) {
  const text = input.trim()
  if (!text) return
  let showID = text
  let fromEncryptedUin: string | undefined
  if (/^[^/?=&]+\/[^/?=&]+$/.test(text)) {
    // id/encuin pair form; must win over URL parsing since '/' is also a URL character.
    ;[showID, fromEncryptedUin] = text.split('/', 2)
  } else if (/[/?=&]/.test(text)) {
    try {
      const url = new URL(text, 'https://i.y.qq.com')
      const query = url.searchParams
      showID = query.get('showID') || query.get('showid') || query.get('roomId') || query.get('roomid') || ''
      fromEncryptedUin = query.get('fromEncryptedUin') || query.get('encUin') || undefined
      if (!showID) {
        const path = url.hash ? (url.hash.split('?')[1] ?? '') : url.search.slice(1)
        const params = new URLSearchParams(path)
        showID = params.get('showID') || params.get('showid') || params.get('roomId') || params.get('roomid') || ''
        fromEncryptedUin ||= params.get('fromEncryptedUin') || params.get('encUin') || undefined
      }
    } catch {
      showID = text
    }
  }
  showID = showID.trim()
  if (!showID) {
    setRoom({ error: '無法從連結辨識房間 ID，請直接輸入 ID。', syncing: false })
    return
  }
  setRoom({ syncing: true, error: '' })
  try {
    const data = await call('entry', { showID, ...(fromEncryptedUin && { fromEncryptedUin }) })
    setRoom({ room: showID })
    applyRoom(data)
    startSync()
  } catch (error) {
    setRoom({ error: error instanceof Error ? error.message : '無法加入房間', syncing: false })
  }
}

export async function leaveRoom() {
  const room = roomState().room
  stopSync()
  setRoom({ room: null, joined: false, syncing: false, playing: null, offset: 0, playingFlag: false })
  if (room) void call('quit', { showID: room }).catch(() => {})
}

let timer: number | undefined
export function startSync() {
  stopSync()
  timer = window.setInterval(() => void heartbeat(), 5000)
  void heartbeat()
}
export function stopSync() {
  clearInterval(timer)
  timer = undefined
}

async function heartbeat() {
  const room = roomState().room
  if (!room) {
    stopSync()
    return
  }
  try {
    const data = await call('heartbeat', { showID: room })
    applyRoom(data)
  } catch (error) {
    if (error instanceof Error && error.message.includes('401')) {
      setRoom({ error: '登入狀態已失效，請重新登入', syncing: false })
      return stopSync()
    }
    setRoom({ error: error instanceof Error ? error.message : '同步失敗' })
  }
}

/** Songs the room queued besides the currently playing one. */
export function roomQueue(data: RoomData): Song[] {
  const list = Array.isArray(data.songList) ? data.songList : []
  return songs(list as Record<string, any>[])
}

/** Where playback should be, given the server anchor. */
export function expectedPosition(): number {
  const { offset, anchorAt, playingFlag } = roomState()
  return playingFlag ? offset + (Date.now() - anchorAt) / 1000 : offset
}

// ---- playback sync -------------------------------------------------------------

let lastKey = ''
let driftAt = 0

function loadPlaying(): void {
  const { playing } = roomState()
  if (!playing?.id) return
  // Resolves the numeric songID into a playable mid. Upstream room state carries no mid;
  // the x placeholder satisfies the lib's /:songmid/:songid? path while the id does the lookup.
  void (
    playing.mid
      ? Promise.resolve(playing)
      : api('/getSongInfo/x/' + playing.id).then((result) => {
          const info = result.response?.songinfo?.data?.track_info
          if (!info?.mid) throw new Error('查無這首歌的播放資料。')
          const resolved = {
            ...playing,
            mid: info.mid,
            name: playing.name || info.name,
            duration: info.interval || playing.duration,
          }
          setRoom({ playing: resolved })
          return resolved
        })
  )
    .then((track) => import('./player.ts').then(({ play }) => play([track], 0, [], roomState().playingFlag)))
    .catch((error) => {
      if (error instanceof Error && error.message.includes('Cannot find module')) return
      setRoom({ error: error instanceof Error ? error.message : '無法播放房內歌曲', playingFlag: false })
    })
}

/**
 * Reconciles local playback with the room anchor: loads the song when it changes,
 * pauses/resumes with the host, and corrects drift bigger than two seconds.
 */
function reconcile(): void {
  // Player import fails outside the browser bundle (node tests); nothing to reconcile there.
  void import('./player.ts')
    .then(({ usePlayer, seek, toggle }) => {
      const player = usePlayer.getState()
      const { playing, playingFlag } = roomState()
      if (!playing) return
      const key = String(playing.id)
      if (key !== lastKey) {
        lastKey = key
        if (player.tracks[player.index]?.id !== playing.id) {
          loadPlaying()
          return
        }
      }
      const current = player.tracks[player.index]
      if (!current || current.id !== playing.id) return
      if (player.loading) return
      if (playingFlag === player.playing) {
        if (!playingFlag) return
        const target = expectedPosition()
        if (Math.abs(player.position - target) > 2) {
          // Correct at most once per five seconds so flaky anchors cannot cause seek storms.
          if (Date.now() - driftAt < 5000) return
          driftAt = Date.now()
          seek(target)
        }
        return
      }
      if (playingFlag && !player.error) toggle()
      else if (!playingFlag && player.playing) toggle()
    })
    .catch(() => {})
}

export function enableFollow(follow: boolean): void {
  setRoom({ syncing: follow && !!roomState().room })
  if (follow) startSync()
  else stopSync()
}

useRoom.subscribe((next, prev) => {
  if (!next.joined) {
    lastKey = ''
    return
  }
  if (
    next.playing?.id !== prev.playing?.id ||
    next.playingFlag !== prev.playingFlag ||
    Math.abs(next.offset - prev.offset) > 0.5
  )
    reconcile()
})
