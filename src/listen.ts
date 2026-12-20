import { create } from 'zustand'
import { isInviteUrl } from '../listen-links.mjs'
import { api, LoginRequired, song, type Song } from './catalog.ts'
import { parseRoomInput } from './listen-links.ts'
import { modes, type Mode } from './queue.ts'

export type RoomState = {
  room: string | null
  session: number
  revision: number
  pending: 'join' | 'create' | 'quit' | ''
  joined: boolean
  owner: boolean
  syncing: boolean
  error: string
  needsLogin: boolean
  draft: string
  members: number
  names: string[]
  playing: Song | null
  /** Playback position in seconds at anchorAt, a Unix timestamp in milliseconds. */
  offset: number
  anchorAt: number
  playingFlag: boolean
  playMode: Mode | ''
  queue: Song[]
  queueIndex: number
  interval: number
  invite: string
  inviterUin: string
}

const DEFAULT_INTERVAL = 3000
const MAX_QUEUE = 1000
const initial: RoomState = {
  room: null,
  session: 0,
  revision: 0,
  pending: '',
  joined: false,
  owner: false,
  syncing: false,
  error: '',
  needsLogin: false,
  draft: '',
  members: 0,
  names: [],
  playing: null,
  offset: 0,
  anchorAt: 0,
  playingFlag: false,
  playMode: '',
  queue: [],
  queueIndex: -1,
  interval: DEFAULT_INTERVAL,
  invite: '',
  inviterUin: '',
}
export const useRoom = create<RoomState>(() => initial)
const { getState: roomState, setState: setRoom } = useRoom

type PlayingInfo = {
  playingSongInfo?: { songID?: number; songIndex?: number; songDuration?: number; title?: string; mid?: string }
  playStatus?: number
  songOffset?: number
  songStartTime?: number
}
type RoomData = {
  songPlayingInfo?: PlayingInfo
  songInfo?: PlayingInfo
  songList?: unknown[]
  playMode?: number
  heartBeatInterval?: number
  users?: { nick?: string; encryptUin?: string }[]
  roomInfo?: { showID?: string; showid?: string }
  entryInfo?: RoomData
  showID?: string
  showid?: string
}

type Operation = {
  cmd: number
  seekTime?: number
  playMode?: number
  songPlaying?: { songID: number; songType: number }
}
let timer: number | undefined
let pendingInvite: Promise<string> | undefined
let operations: Operation[] = []
let writes = 0
let reading = false

// Invalidate all work, including responses from a previous visit to the same room.
export function resetRoom() {
  clearTimeout(timer)
  pendingInvite = undefined
  operations = []
  reading = false
  writes = 0
  setRoom({ ...initial, session: roomState().session + 1 })
}

async function call(action: string, param: object): Promise<RoomData> {
  const result = await api(`/listen/${action}`, {}, param)
  if (result.code !== 0) throw new Error(result.message || '一起聽要求失敗，請稍後重試。')
  return result.data ?? {}
}

function failed(error: unknown, fallback: string) {
  if (error instanceof LoginRequired) {
    const { joined: expired, draft } = roomState()
    resetRoom()
    setRoom({ needsLogin: true, draft, error: expired ? '登入狀態已失效，請重新登入' : '請先登入 QQ 音樂。' })
    return
  }
  const message =
    error instanceof TypeError || (error instanceof DOMException && error.name === 'TimeoutError')
      ? '無法連線到 QQ 音樂，請檢查網路後重試。'
      : error instanceof Error
        ? error.message
        : fallback
  setRoom({ pending: '', error: message })
}

function msSeconds(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0
  return value / 1000
}

// Some versions send Unix seconds instead of milliseconds.
function epochMs(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0
  return value > 1e11 ? value : value * 1000
}

function intervalOf(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return DEFAULT_INTERVAL
  // Polling is the only source of remote actions without WNS push.
  const ms = value < 1000 ? value * 1000 : value
  return Math.min(15000, Math.max(2000, ms))
}

export function canShare(track: Song | undefined): boolean {
  return !!track && !track.local && Number.isSafeInteger(track.id) && track.id > 0
}

export function roomQueue(data: RoomData): Song[] {
  const tracks: Song[] = []
  if (!Array.isArray(data.songList)) return tracks
  for (const entry of data.songList) {
    if (!entry || typeof entry !== 'object') continue
    const raw = entry as Record<string, unknown>
    const track =
      raw.songID === undefined
        ? song(raw)
        : song({ ...raw, id: raw.songID, interval: msSeconds(Number(raw.songDuration)) })
    if ((track.mid || canShare(track)) && track.name) tracks.push(track)
  }
  return tracks
}

function updateRoom(patch: Partial<RoomState>) {
  const previous = roomState()
  if (
    ('playing' in patch && patch.playing?.id !== previous.playing?.id) ||
    ('inviterUin' in patch && patch.inviterUin !== previous.inviterUin)
  ) {
    pendingInvite = undefined
    patch.invite = ''
  }
  setRoom(patch)
}

function applyRoom(data: RoomData, acknowledged = false) {
  const source = data.entryInfo ? { ...data, ...data.entryInfo } : data
  const state = roomState()
  const patch: Partial<RoomState> = { error: '' }
  const info = source.songPlayingInfo ?? source.songInfo
  if (Array.isArray(source.songList)) {
    const tracks = roomQueue(source)
    if (
      tracks.length !== state.queue.length ||
      tracks.some((item, index) => {
        const previous = state.queue[index]
        return (
          item.id !== previous.id ||
          item.name !== previous.name ||
          item.duration !== previous.duration ||
          (item.mid && item.mid !== previous.mid)
        )
      })
    )
      patch.queue = tracks
  }
  const queue = patch.queue ?? state.queue
  if (info && 'playingSongInfo' in info) {
    const playing = info.playingSongInfo
    const id = Number(playing?.songID)
    const previous = state.playing?.id === id ? state.playing : queue.find((item) => item.id === id)
    const track = song({ id, title: playing?.title, interval: msSeconds(playing?.songDuration) })
    patch.playing = canShare(track)
      ? {
          ...(previous ?? track),
          name: track.name || previous?.name || '',
          duration: track.duration || previous?.duration || 0,
          mid: playing?.mid || previous?.mid || '',
        }
      : null
  }
  if (info || patch.queue) {
    const id = ('playing' in patch ? patch.playing : state.playing)?.id
    const index = info?.playingSongInfo?.songIndex ?? state.queueIndex
    patch.queueIndex = id && queue[index]?.id === id ? index : queue.findIndex((item) => item.id === id)
  }
  if (info) {
    const sameSong = !('playing' in patch) || patch.playing?.id === state.playing?.id
    patch.offset = sameSong && info.songOffset === undefined ? expectedPosition() : msSeconds(info.songOffset)
    patch.anchorAt = (info.songOffset !== undefined && epochMs(info.songStartTime)) || Date.now()
    patch.playingFlag =
      !!('playing' in patch ? patch.playing : state.playing) &&
      (info.playStatus === undefined ? sameSong && state.playingFlag : info.playStatus === 1)
  }
  if (source.playMode !== undefined && modes[source.playMode]) patch.playMode = modes[source.playMode]
  if (info || acknowledged || patch.playMode) patch.revision = state.revision + 1
  if (source.heartBeatInterval !== undefined) patch.interval = intervalOf(source.heartBeatInterval)
  if (Array.isArray(source.users)) {
    patch.members = source.users.length
    patch.names = source.users.flatMap((user) => (typeof user?.nick === 'string' && user.nick ? [user.nick] : []))
    const uin = source.users[0]?.encryptUin
    patch.inviterUin = typeof uin === 'string' ? uin : ''
  }
  updateRoom(patch)
}

export async function joinRoom(input: string) {
  const text = input.trim()
  const { session, pending } = roomState()
  if (!text || pending) return
  setRoom({ pending: 'join', error: '', needsLogin: false })
  try {
    const parsed = await parseRoomInput(text)
    if (session !== roomState().session) return
    if (!parsed?.showID) throw new Error('無法從連結辨識房間 ID，請直接輸入 ID。')
    const data = await call('entry', parsed)
    if (session !== roomState().session) return
    resetRoom()
    setRoom({ room: parsed.showID, joined: true, syncing: true })
    applyRoom(data)
    void refreshRoom()
  } catch (error) {
    if (session === roomState().session) {
      failed(error, '無法加入房間，請確認邀請連結。')
      if (roomState().joined) scheduleRefresh()
    }
  }
}

export type CreateRoomOptions = {
  songs: Song[]
  index?: number
  position?: number
  playing?: boolean
  mode?: string
}

export async function createRoom(options: CreateRoomOptions): Promise<boolean> {
  const { pending, joined } = roomState()
  if (pending || joined) return false
  const selected = options.index ?? 0
  const current = options.songs[selected]
  if (!canShare(current)) {
    setRoom({ error: '請先選一首 QQ 音樂的歌曲，再建立房間。' })
    return false
  }
  // Keep the current occurrence inside the 1,000-song window, even with duplicates and local tracks.
  const tracks: Song[] = []
  let index = 0
  for (const [i, track] of options.songs.entries()) {
    if (!canShare(track)) continue
    if (i === selected) index = tracks.length
    tracks.push(track)
    if (i >= selected && tracks.length >= MAX_QUEUE) break
  }
  const start = Math.max(0, tracks.length - MAX_QUEUE)
  const queue = start ? tracks.slice(start) : tracks
  index -= start
  const position = Number.isFinite(options.position) ? Math.max(0, options.position ?? 0) : 0
  const playMode = modes.findIndex((mode) => mode === options.mode)
  const playing = options.playing !== false
  const session = roomState().session + 1
  setRoom({ session, pending: 'create', error: '', needsLogin: false })
  try {
    const data = await call('create', {
      songInfos: queue.map((track, i) => ({ songID: track.id, songType: 0, songIndex: i })),
      songPlaying: {
        songID: current.id,
        songType: 0,
        songIndex: index,
        songTitle: current.name,
        songDuration: current.duration || 0,
        songOffset: Math.round(position * 1000),
        playStatus: playing ? 1 : 0,
        playMode: playMode < 0 ? 1 : playMode,
      },
      users: [],
      fromTag: 0,
    })
    if (session !== roomState().session) return false
    const roomInfo = data.entryInfo?.roomInfo ?? data.roomInfo
    const showID = String(roomInfo?.showID ?? roomInfo?.showid ?? data.showID ?? data.showid ?? '').trim()
    if (!showID) throw new Error('QQ 音樂沒有回傳房間 ID，請稍後再試。')
    setRoom({
      room: showID,
      owner: true,
      playing: current,
      playingFlag: playing,
      offset: position,
      anchorAt: Date.now(),
      queue,
      queueIndex: index,
    })
    applyRoom(data)
    // Newly created rooms start paused. Finish initialization before enabling player feedback.
    const setup: Operation[] = []
    if (playing) setup.push({ cmd: 2 })
    if (position > 0) setup.push({ cmd: 7, seekTime: Math.round(position * 1000) })
    for (const operation of setup) {
      const result = await call('songOper', { showID, ...operation })
      if (session !== roomState().session) return false
      applyRoom(result)
    }
  } catch (error) {
    if (session !== roomState().session) return false
    failed(error, '無法建立一起聽，請稍後再試。')
    if (!roomState().room) return false
  }
  setRoom({ pending: '', joined: true, syncing: true })
  void refreshRoom()
  return true
}

/** The current invitation is shared by all callers until the host, song or room changes. */
export async function inviteLink(): Promise<string> {
  const { room, joined, playing, inviterUin, invite } = roomState()
  if (!room || !joined) return ''
  if (invite) return invite
  if (pendingInvite) return pendingInvite
  const request = api(
    '/listen/invite',
    {},
    {
      showID: room,
      songID: playing?.id ?? 0,
      ...(inviterUin && { encryptUin: inviterUin }),
    },
  )
    .then((result) => {
      if (request !== pendingInvite) return ''
      const url = result.data?.url
      if (result.code !== 0 || !isInviteUrl(url)) throw new Error(result.message || '無法產生邀請連結。')
      setRoom({ invite: url })
      return url
    })
    .finally(() => {
      if (request === pendingInvite) pendingInvite = undefined
    })
  pendingInvite = request
  return request
}

export function inviteShareText(url = roomState().invite): string {
  const title = roomState().playing?.name || '一起聽'
  return `#QQ音乐# 快来跟我一起听《${title}》 ${url} @QQ音乐`
}

/** Quit is the only upstream operation for both closing and leaving. */
export async function closeRoom() {
  const { room, session, pending } = roomState()
  if (pending === 'quit') return
  if (!room) return resetRoom()
  clearTimeout(timer)
  setRoom({ pending: 'quit', error: '' })
  try {
    await call('quit', { showID: room })
    if (session === roomState().session) resetRoom()
  } catch (error) {
    if (session !== roomState().session) return
    failed(error, '無法離開房間，請重試。')
    if (roomState().joined) scheduleRefresh()
  }
}

function scheduleRefresh() {
  clearTimeout(timer)
  timer = setTimeout(() => void refreshRoom(), roomState().interval)
}

export async function refreshRoom() {
  const { session, room, syncing, pending } = roomState()
  if (reading || !room || !syncing || pending) return
  clearTimeout(timer)
  if (operations.length) return scheduleRefresh()
  reading = true
  const before = writes
  try {
    const data = await call('heartbeat', { showID: room })
    if (session === roomState().session && before === writes && !roomState().pending) applyRoom(data)
  } catch (error) {
    if (session === roomState().session && before === writes && !roomState().pending)
      failed(error, '同步失敗，請重試。')
  } finally {
    if (session === roomState().session) {
      reading = false
      if (roomState().syncing && !roomState().pending) scheduleRefresh()
    }
  }
}

export function expectedPosition(): number {
  const { offset, anchorAt, playingFlag, playing } = roomState()
  const elapsed = playingFlag ? Math.max(0, Date.now() - anchorAt) / 1000 : 0
  return Math.min(playing?.duration || Infinity, offset + elapsed)
}

export type RoomReport =
  | { type: 'play' | 'pause' }
  | { type: 'seek'; position: number }
  | { type: 'song'; song: Song; index?: number }
  | { type: 'mode'; mode: string }

// Serialize writes; an older response must never roll back a newer local action.
async function sendOperations(showID: string, previous: RoomState) {
  const { session } = previous
  while (operations.length) {
    try {
      const data = await call('songOper', { showID, ...operations[0] })
      if (session !== roomState().session) return
      if (roomState().pending === 'quit') {
        operations = []
        return
      }
      operations.shift()
      if (!operations.length && !roomState().pending) applyRoom(data, true)
    } catch (error) {
      if (session !== roomState().session) return
      operations = []
      if (!roomState().pending) {
        const { playing, playingFlag, playMode, queueIndex, offset, anchorAt } = previous
        updateRoom({ playing, playingFlag, playMode, queueIndex, offset, anchorAt, revision: roomState().revision + 1 })
        failed(error, '操作未同步到房間，請重試。')
        if (roomState().joined) scheduleRefresh()
      }
      return
    }
  }
}

export function reportAction(action: RoomReport, position?: number) {
  const state = roomState()
  if (!state.room || !state.joined || !state.syncing || state.pending) return
  let operation: Operation
  if (action.type === 'song') {
    if (!canShare(action.song)) return
    const queueIndex =
      action.index !== undefined && state.queue[action.index]?.id === action.song.id
        ? action.index
        : state.queue.findIndex((track) => track.id === action.song.id)
    updateRoom({ playing: action.song, playingFlag: true, offset: 0, anchorAt: Date.now(), queueIndex })
    operation = { cmd: 4, songPlaying: { songID: action.song.id, songType: 0 } }
  } else if (action.type === 'mode') {
    const playMode = modes.findIndex((mode) => mode === action.mode)
    if (playMode < 0) return
    setRoom({ playMode: modes[playMode] })
    operation = { cmd: 6, playMode }
  } else if (action.type === 'seek') {
    if (!Number.isFinite(action.position) || action.position < 0) return
    setRoom({ offset: action.position, anchorAt: Date.now() })
    operation = { cmd: 7, seekTime: Math.round(action.position * 1000) }
  } else {
    const playingFlag = action.type === 'play'
    setRoom({ playingFlag, offset: position ?? expectedPosition(), anchorAt: Date.now() })
    operation = { cmd: playingFlag ? 2 : 3 }
  }
  writes++
  // A drag may generate dozens of positions while the first seek is in flight.
  if (operation.cmd === 7 && operations.length > 1 && operations.at(-1)?.cmd === 7) {
    operations[operations.length - 1] = operation
  } else {
    operations.push(operation)
    if (operations.length === 1) void sendOperations(state.room, state)
  }
}
