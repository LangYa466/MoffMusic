import { create } from 'zustand'
import { isInviteUrl } from '../listen-links.mjs'
import { api, LoginRequired, RoomRequestError, song, type Song } from './catalog.ts'
import { parseRoomInput } from './listen-links.ts'
import { matchRoomTracks, matchTrack } from './room-match.ts'

const roomModes = ['列表循環', '單曲循環', '隨機播放'] as const
type RoomSong = Song & { songType?: number }
type MatchCounts = {
  total: number
  done: number
  available: number
  overLimit: number
}
type PlaylistMatch =
  | (MatchCounts & { phase: 'matching'; request: AbortController })
  | (MatchCounts & { phase: 'preview'; tracks: Song[]; shuffle: boolean; previous: RoomSong[]; version: number })
  | (MatchCounts & { phase: 'summary' })
  | { phase: 'failed'; message: string }

export type RoomState = {
  room: string | null
  session: number
  revision: number
  pending: 'join' | 'create' | 'quit' | ''
  joined: boolean
  owner: boolean
  syncing: boolean
  error: string
  matching: string
  playlist: PlaylistMatch | null
  needsLogin: boolean
  draft: string
  members: number
  names: string[]
  playing: RoomSong | null
  /** Playback position in seconds at anchorAt, a Unix timestamp in milliseconds. */
  offset: number
  anchorAt: number
  playingFlag: boolean
  playMode: (typeof roomModes)[number] | ''
  playVersion: number
  mediaVersion: number
  randomOrder: number[]
  queue: RoomSong[]
  queueIndex: number
  invite: string
  inviterUin: string
}

const DEFAULT_INTERVAL = 1000
const QUEUE_REFRESH = 2000
const MAX_BACKOFF = 15000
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
  matching: '',
  playlist: null,
  needsLogin: false,
  draft: '',
  members: 0,
  names: [],
  playing: null,
  offset: 0,
  anchorAt: 0,
  playingFlag: false,
  playMode: '',
  playVersion: -1,
  mediaVersion: -1,
  randomOrder: [],
  queue: [],
  queueIndex: -1,
  invite: '',
  inviterUin: '',
}
export const useRoom = create<RoomState>(() => initial)
const { getState: roomState, setState: setRoom } = useRoom

type PlayingInfo = {
  playingSongInfo?: {
    songID?: number
    songType?: number
    songIndex?: number
    songDuration?: number
    title?: string
    mid?: string
    songMid?: string
  }
  playStatus?: number
  songOffset?: number
  songPlayVersion?: number
}
type RoomData = {
  songPlayingInfo?: PlayingInfo
  songInfo?: PlayingInfo
  roomMediaInfo?: RoomData
  songList?: unknown[]
  songRandomIndex?: number[]
  mediaVersion?: number
  playMode?: number
  users?: { nick?: string; encryptUin?: string }[]
  roomInfo?: { showID?: string; showid?: string; closeTime?: number }
  entryInfo?: RoomData
  showID?: string
  showid?: string
}

type Selection = { songID: number; songType: number; songIndex?: number }
type Operation = {
  cmd: number
  seekTime?: number
  playMode?: number
  songPlaying?: Selection
  songList?: Selection[]
  mediaVersion?: number
}
let timer: number | undefined
let pendingInvite: Promise<string> | undefined
let operations: Operation[] = []
let writes = 0
let reading = false
let lastMediaAt = 0
let failures = 0
let mediaRetryAt = 0
let lookup: AbortController | undefined

// Invalidate all work, including responses from a previous visit to the same room.
export function resetRoom() {
  const { playlist } = roomState()
  if (playlist?.phase === 'matching') playlist.request.abort()
  lookup?.abort()
  lookup = undefined
  clearTimeout(timer)
  pendingInvite = undefined
  operations = []
  reading = false
  writes = 0
  lastMediaAt = 0
  failures = 0
  mediaRetryAt = 0
  setRoom({ ...initial, session: roomState().session + 1 })
}

async function call(action: string, param: object): Promise<RoomData> {
  const result = await api(`/listen/${action}`, {}, param)
  if (result.code !== 0) throw new RoomRequestError(result.code, result.message || '一起聽要求失敗，請稍後重試。')
  const data = result.data ?? {}
  const source = data.entryInfo ? { ...data, ...data.entryInfo } : data
  return source.roomMediaInfo ? { ...source, ...source.roomMediaInfo } : source
}

function failed(error: unknown, fallback: string) {
  if (error instanceof RoomRequestError && [11000, 11001, 410].includes(error.code)) {
    resetRoom()
    setRoom({ error: '一起聽已結束或你已離開房間。' })
    return
  }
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

export function canShare(track: Song | undefined): boolean {
  return !!track && !track.local && track.source !== 'netease' && Number.isSafeInteger(track.id) && track.id > 0
}

export function canStartRoom(track: Song | undefined): boolean {
  return (
    canShare(track) ||
    (!!track && !track.local && track.source === 'netease' && Number.isSafeInteger(track.id) && track.id > 0)
  )
}

export function roomQueue(data: RoomData): RoomSong[] {
  const tracks: RoomSong[] = []
  if (!Array.isArray(data.songList)) return tracks
  for (const entry of data.songList) {
    if (!entry || typeof entry !== 'object') continue
    const raw = entry as Record<string, unknown>
    const track: RoomSong =
      raw.songID === undefined
        ? song(raw)
        : song({
            ...raw,
            id: raw.songID,
            interval: msSeconds(Number(raw.songDuration)),
            title: raw.title || raw.songTitle,
          })
    if (typeof raw.songType === 'number') track.songType = raw.songType
    if (canShare(track) || (track.mid && track.name)) tracks.push(track)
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

function playbackSnapshot(state: RoomState) {
  const {
    playing,
    playingFlag,
    playMode,
    queue,
    queueIndex,
    randomOrder,
    offset,
    anchorAt,
    mediaVersion,
    playVersion,
  } = state
  return { playing, playingFlag, playMode, queue, queueIndex, randomOrder, offset, anchorAt, mediaVersion, playVersion }
}

function applyRoom(source: RoomData, acknowledged = false, full = false, recover?: RoomState) {
  const closed = Number(source.roomInfo?.closeTime)
  if (closed > 0 && (closed < 1e11 ? closed * 1000 : closed) <= Date.now()) {
    resetRoom()
    setRoom({ error: '一起聽已結束。' })
    return
  }
  const current = roomState()
  const patch = roomPatch(recover ?? current, source, acknowledged, full)
  if (patch.mediaVersion !== undefined || patch.queue) lastMediaAt = Date.now()
  // Restore and apply together so the player never observes a stale list with the new song.
  updateRoom(recover ? { ...playbackSnapshot(recover), ...patch, revision: current.revision + 1 } : patch)
}

function roomPatch(state: RoomState, source: RoomData, acknowledged: boolean, full: boolean) {
  // A successful poll does not mean a rejected playback command was accepted.
  const patch: Partial<RoomState> = acknowledged ? { error: '' } : {}
  const now = Date.now()
  const mediaVersion = Number(source.mediaVersion)
  const freshList = !Number.isFinite(mediaVersion) || mediaVersion >= state.mediaVersion
  const sample = source.songPlayingInfo ?? source.songInfo
  const version = Number(sample?.songPlayVersion)
  const info = version < state.playVersion ? undefined : sample
  if (info && Number.isFinite(version)) patch.playVersion = version
  if (
    freshList &&
    Array.isArray(source.songList) &&
    (full || source.songList.length || info?.playingSongInfo?.songID === 0)
  ) {
    if (Number.isFinite(mediaVersion)) patch.mediaVersion = mediaVersion
    const tracks = roomQueue(source)
    let changed = tracks.length !== state.queue.length
    for (const [index, item] of tracks.entries()) {
      const old = state.queue[index]
      if (!old || old.id !== item.id) {
        changed = true
        continue
      }
      item.name ||= old.name
      item.duration ||= old.duration
      item.songType ??= old.songType
      if (old.mid && !item.mid)
        Object.assign(item, { mid: old.mid, mediaMid: old.mediaMid, artists: old.artists, album: old.album })
      if (
        item.name !== old.name ||
        item.duration !== old.duration ||
        item.mid !== old.mid ||
        item.songType !== old.songType
      )
        changed = true
    }
    if (changed) patch.queue = tracks
  }
  const queue = patch.queue ?? state.queue
  if (freshList && Array.isArray(source.songRandomIndex)) {
    const order = source.songRandomIndex
    if (
      patch.queue ||
      order.length !== state.randomOrder.length ||
      order.some((value, i) => value !== state.randomOrder[i])
    ) {
      patch.randomOrder =
        order.length === queue.length &&
        new Set(order).size === queue.length &&
        order.every((i) => Number.isInteger(i) && i >= 0 && i < queue.length)
          ? order
          : []
    }
  } else if (patch.queue) patch.randomOrder = []
  if (info && 'playingSongInfo' in info) {
    const playing = info.playingSongInfo
    const id = Number(playing?.songID)
    const index = Number(playing?.songIndex ?? state.queueIndex)
    const listed = queue[index]?.id === id ? queue[index] : queue.find((item) => item.id === id)
    const previous = state.playing?.id === id ? state.playing : listed
    const track = song({ id, title: playing?.title, interval: msSeconds(playing?.songDuration) })
    patch.playing = canShare(track)
      ? {
          ...(previous ?? track),
          name: track.name || previous?.name || listed?.name || '',
          duration: track.duration || previous?.duration || listed?.duration || 0,
          mid: playing?.mid || playing?.songMid || previous?.mid || listed?.mid || '',
          songType: playing?.songType ?? listed?.songType ?? previous?.songType,
        }
      : null
  }
  if (info || patch.queue) {
    const id = ('playing' in patch ? patch.playing : state.playing)?.id
    const index = Number(info?.playingSongInfo?.songIndex ?? state.queueIndex)
    patch.queueIndex = id && queue[index]?.id === id ? index : queue.findIndex((item) => item.id === id)
  }
  if (info) {
    const sameSong = !('playing' in patch) || patch.playing?.id === state.playing?.id
    patch.playingFlag =
      !!('playing' in patch ? patch.playing : state.playing) &&
      (info.playStatus === undefined ? sameSong && state.playingFlag : Number(info.playStatus) === 1)
    // songOffset already includes elapsed playback. songStartTime is not the sample timestamp.
    patch.offset =
      sameSong && info.songOffset === undefined ? expectedPosition(state) : msSeconds(Number(info.songOffset))
    const repeated =
      sameSong &&
      patch.playingFlag &&
      state.playingFlag &&
      patch.offset === state.offset &&
      !acknowledged &&
      !(version > state.playVersion)
    patch.anchorAt = repeated ? state.anchorAt : now
  }
  if (freshList && source.playMode !== undefined && roomModes[source.playMode])
    patch.playMode = roomModes[source.playMode]
  if (info || acknowledged || patch.playMode || patch.queue || patch.randomOrder) patch.revision = state.revision + 1
  if (Array.isArray(source.users)) {
    patch.members = source.users.length
    patch.names = source.users.flatMap((user) => (typeof user?.nick === 'string' && user.nick ? [user.nick] : []))
    const uin = source.users[0]?.encryptUin
    patch.inviterUin = typeof uin === 'string' ? uin : ''
  }
  if (full && freshList && !sample && !queue.length && Array.isArray(source.songList)) {
    patch.playing = null
    patch.playingFlag = false
    patch.offset = 0
    patch.queueIndex = -1
    patch.revision = state.revision + 1
  }
  return patch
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
  shuffle?: boolean
  playback?: () => {
    tracks: Song[]
    index: number
    position: number
    playing: boolean
    loading?: boolean
    mode?: string
    shuffle?: boolean
  }
}

export function cancelPlaylist() {
  const { playlist, pending } = roomState()
  if (!playlist) return
  if (playlist.phase === 'matching') playlist.request.abort()
  setRoom({ playlist: null, ...(pending === 'create' && playlist.phase === 'matching' && { pending: '' }) })
}

function rejectPlaylist(message: string) {
  if (roomState().joined) setRoom({ playlist: { phase: 'failed', message } })
  else setRoom({ playlist: null, pending: '', error: message })
}

async function resolveQueue(songs: Song[], selected: number, playback?: CreateRoomOptions['playback']) {
  // Use positions rather than IDs: one recording can occur more than once.
  let eligible = 0
  let start = 0
  for (const [i, track] of songs.entries()) {
    if (i === selected) start = eligible
    if (canStartRoom(track)) eligible++
  }
  const excluded = songs.length - eligible
  const overLimit = Math.max(0, eligible - MAX_QUEUE)
  const first = Math.min(start, overLimit)
  start -= first
  const batch: Song[] = []
  let skip = first
  for (const track of songs) {
    if (!canStartRoom(track)) continue
    if (skip) skip--
    else batch.push(track)
    if (batch.length === MAX_QUEUE) break
  }
  const total = batch.length + excluded
  const request = new AbortController()
  try {
    const progress = (done: number, available: number) => {
      if (!request.signal.aborted)
        setRoom({ playlist: { phase: 'matching', request, done: done + excluded, available, total, overLimit } })
    }
    const matching = batch.some((track) => track.source === 'netease')
    if (!matching) progress(batch.length, batch.length)
    const results = matching ? await matchRoomTracks(batch, start, request.signal, progress) : batch
    if (request.signal.aborted) return
    const latest = playback?.()
    if (latest) {
      if (latest.index !== selected) {
        // Playback may have advanced while a long list was resolving.
        start = -first
        for (let i = 0; i < latest.index; i++) if (canStartRoom(songs[i])) start++
      }
      if (latest.tracks !== songs || !canStartRoom(songs[latest.index]) || start < 0 || start >= batch.length) {
        rejectPlaylist('配對期間播放列表已變更，請重新建立房間。')
        return
      }
    }
    const queue = matching ? results.filter((track): track is Song => !!track) : batch
    if (!queue.length) {
      rejectPlaylist('這份歌單沒有能一起聽的 QQ 音樂版本，請改選其他歌曲。')
      return
    }
    const counts = { done: total, available: queue.length, total, overLimit }
    let index = 0
    for (let i = 0; i < start; i++) if (results[i]) index++
    if (index === queue.length) index = 0
    return { queue, index, sameTrack: !!results[start], counts, signal: request.signal, matching, latest }
  } catch (error) {
    if (request.signal.aborted) return
    request.abort()
    if (error instanceof LoginRequired) failed(error, '')
    else rejectPlaylist('無法完成 QQ 音樂配對，請檢查連線後再試。')
  }
}

/** A play-all request previews a replacement. Only the confirmation changes the shared room. */
export async function preparePlaylist(tracks: Song[], shuffle: boolean) {
  const state = roomState()
  if (!state.joined || !state.syncing || state.pending) return
  cancelPlaylist()
  if (operations.length || state.mediaVersion < 0) {
    rejectPlaylist('房間歌單正在同步，請稍後再試。')
    void refreshRoom(true)
    return
  }
  lookup?.abort()
  lookup = undefined
  setRoom({ error: '', matching: '', playlist: null })
  const resolved = await resolveQueue(tracks, 0)
  if (!resolved || resolved.signal.aborted) return
  const current = roomState()
  if (state.mediaVersion !== current.mediaVersion || !sameQueue(state.queue, current.queue)) {
    rejectPlaylist('配對期間房間歌單已更新，請重新選擇要播放的歌單。')
    return
  }
  setRoom({
    playlist: {
      ...resolved.counts,
      phase: 'preview',
      tracks: resolved.queue,
      shuffle,
      previous: state.queue,
      version: state.mediaVersion,
    },
  })
}

export function confirmPlaylist() {
  const state = roomState()
  const replacement = state.playlist
  if (replacement?.phase !== 'preview' || !state.joined || !state.syncing || state.pending) return
  const { tracks, shuffle, previous, version } = replacement
  if (version !== state.mediaVersion || !sameQueue(previous, state.queue)) {
    rejectPlaylist('房間歌單已更新，請重新選擇要播放的歌單。')
    return
  }
  if (operations.length) {
    setRoom({ error: '房間正在同步，請稍後再確認。' })
    return
  }
  const index = shuffle ? Math.floor(Math.random() * tracks.length) : 0
  reportAction({ type: 'queue', tracks, index, startMode: shuffle ? 2 : 0 })
}

function sameQueue(before: Song[], after: Song[]) {
  return before.length === after.length && before.every((track, i) => track.id === after[i].id)
}

export async function createRoom(options: CreateRoomOptions): Promise<boolean> {
  const { pending, joined } = roomState()
  if (pending || joined) return false
  const selected = options.index ?? 0
  const source = options.songs[selected]
  if (!canStartRoom(source)) {
    setRoom({ error: '請先選一首 QQ 音樂或網易雲音樂的歌，再建立房間。' })
    return false
  }
  setRoom({ pending: 'create', error: '', needsLogin: false, playlist: null })
  const started = roomState().session
  const resolved = await resolveQueue(options.songs, selected, options.playback)
  if (!resolved || resolved.signal.aborted || roomState().session !== started) return false
  const { queue, index, sameTrack, latest } = resolved
  const current = queue[index]
  const offset = latest?.position ?? options.position ?? 0
  const position = sameTrack && Number.isFinite(offset) ? Math.max(0, offset) : 0
  const playMode = (latest?.shuffle ?? options.shuffle) ? 2 : (latest?.mode ?? options.mode) === '單曲循環' ? 1 : 0
  const playing = latest ? latest.playing || !!latest.loading : options.playing !== false
  const session = roomState().session + 1
  const summary = options.songs.length !== queue.length || resolved.matching
  setRoom({ session, playlist: summary ? { ...resolved.counts, phase: 'summary' } : null })
  try {
    const data = await call('create', {
      songInfos: queue.map((track, i) => ({ songID: track.id, songType: 0, songIndex: i })),
      songPlaying: {
        songID: current.id,
        songType: 0,
        songIndex: index,
        songTitle: current.name,
        songDuration: Math.round((current.duration || 0) * 1000),
        songOffset: Math.round(position * 1000),
        playStatus: playing ? 1 : 0,
        playMode,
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
      playMode: roomModes[playMode],
      offset: position,
      anchorAt: Date.now(),
      queue,
      queueIndex: index,
    })
    applyRoom(data)
    if (session !== roomState().session) return false
    // Newly created rooms start paused. Finish initialization before enabling player feedback.
    const setup: Operation[] = []
    if (playing) setup.push({ cmd: 2 })
    if (position > 0) setup.push({ cmd: 7, seekTime: Math.round(position * 1000) })
    for (const operation of setup) {
      const result = await call('songOper', { showID, ...operation })
      if (session !== roomState().session) return false
      applyRoom(result)
      if (session !== roomState().session) return false
    }
  } catch (error) {
    if (session !== roomState().session) return false
    failed(error, '無法建立一起聽，請稍後再試。')
    if (!roomState().room) {
      setRoom({ playlist: null })
      return false
    }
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
  cancelPlaylist()
  clearTimeout(timer)
  lookup?.abort()
  lookup = undefined
  setRoom({ pending: 'quit', error: '', matching: '' })
  try {
    await call('quit', { showID: room })
    if (session === roomState().session) resetRoom()
  } catch (error) {
    if (session !== roomState().session) return
    failed(error, '無法離開房間，請重試。')
    if (roomState().joined) scheduleRefresh()
  }
}

function scheduleRefresh(elapsed = 0) {
  clearTimeout(timer)
  const delay = Math.min(MAX_BACKOFF, DEFAULT_INTERVAL * 2 ** failures)
  timer = setTimeout(() => void refreshRoom(), Math.max(250, delay - elapsed))
}

export async function refreshRoom(forceQueue = false) {
  const { session, room, syncing, pending } = roomState()
  if (reading || !room || !syncing || pending) return
  clearTimeout(timer)
  if (operations.length) return scheduleRefresh()
  reading = true
  const before = writes
  const started = Date.now()
  const current = () => session === roomState().session && before === writes && !roomState().pending
  try {
    const data = await call('heartbeat', { showID: room })
    if (!current()) return
    if (failures || forceQueue) setRoom({ error: '' })
    applyRoom(data)
    if (!current()) return
    const state = roomState()
    // Entry and heartbeat can contain only the current track. PC reads the playlist with cmd 0.
    const now = Date.now()
    const stale = Number(data.mediaVersion) > state.mediaVersion || !lastMediaAt || now - lastMediaAt >= QUEUE_REFRESH
    if (forceQueue || (stale && now >= mediaRetryAt)) {
      try {
        const media = await call('songOper', { showID: room, cmd: 0 })
        if (!current()) return
        lastMediaAt = Date.now()
        if (mediaRetryAt) setRoom({ error: '' })
        mediaRetryAt = 0
        applyRoom(media, false, true)
      } catch (error) {
        if (!current()) return
        // A playlist read failure must not delay play/pause or membership updates.
        mediaRetryAt = Date.now() + MAX_BACKOFF
        failed(error, '無法更新房間歌單。')
      }
    }
    failures = 0
  } catch (error) {
    if (current()) {
      failures = Math.min(failures + 1, 4)
      failed(error, '同步失敗，請重試。')
    }
  } finally {
    if (session === roomState().session) {
      reading = false
      if (roomState().syncing && !roomState().pending) scheduleRefresh(failures ? 0 : Date.now() - started)
    }
  }
}

export function expectedPosition(state = roomState()): number {
  const { offset, anchorAt, playingFlag, playing } = state
  const elapsed = playingFlag ? Math.max(0, Date.now() - anchorAt) / 1000 : 0
  return Math.min(playing?.duration || Infinity, offset + elapsed)
}

export type RoomReport =
  | { type: 'play' | 'pause' }
  | { type: 'seek'; position: number }
  | { type: 'song'; song: RoomSong; index?: number }
  | { type: 'queue'; tracks: RoomSong[]; index: number; startMode?: 0 | 2 }
  | { type: 'mode'; mode: string }

// Only supply controls the user hasn't changed while the replacement was in flight.
function startPlaylist(operation: Operation, mode: 0 | 2, data: RoomData, before: RoomState) {
  const sample = data.songPlayingInfo ?? data.songInfo
  const selecting = operations.some((op) => op.songPlaying)
  if (!selecting) {
    const restart =
      Number(sample?.songOffset) > 0 ||
      (before.playing?.id === operation.songPlaying?.songID && sample?.songOffset === undefined)
    if (restart && !operations.some((op) => op.cmd === 7)) operations.push({ cmd: 7, seekTime: 0 })
    if (Number(sample?.playStatus) !== 1 && !operations.some((op) => op.cmd === 2 || op.cmd === 3))
      operations.push({ cmd: 2 })
  }
  const currentMode = data.playMode === undefined ? before.playMode : roomModes[data.playMode]
  if (currentMode !== roomModes[mode] && !operations.some((op) => op.cmd === 6))
    operations.push({ cmd: 6, playMode: mode })
}

// Serialize writes; an older response must never roll back a newer local action.
async function sendOperations(showID: string, previous: RoomState, startMode?: 0 | 2) {
  const { session } = previous
  const replacement = startMode === undefined ? undefined : roomState()
  let corrected = false
  while (operations.length) {
    const operation = operations[0]
    try {
      const data = await call('songOper', { showID, ...operation })
      if (session !== roomState().session) return
      if (roomState().pending === 'quit') {
        operations = []
        return
      }
      if (data.roomInfo?.closeTime) {
        applyRoom({ roomInfo: data.roomInfo })
        if (session !== roomState().session) return
      }
      operations.shift()
      corrected = false
      const sample = data.songPlayingInfo ?? data.songInfo
      let accepted: Partial<RoomState> | undefined
      if (replacement && startMode !== undefined) {
        const selected = sample?.playingSongInfo?.songID
        const index = sample?.playingSongInfo?.songIndex
        accepted = roomPatch(replacement, data, true, false)
        if (
          (selected !== undefined && Number(selected) !== operation.songPlaying?.songID) ||
          (index !== undefined && Number(index) !== operation.songPlaying?.songIndex) ||
          (accepted.queue && !sameQueue(replacement.queue, accepted.queue))
        ) {
          operations = []
          applyRoom(data, true, false, previous)
          if (roomState().session === session) {
            lastMediaAt = 0
            setRoom({ error: 'QQ 音樂回傳的歌單或歌曲已變更，已重新同步。' })
          }
          return
        }
        startPlaylist(operation, startMode, data, previous)
        previous = { ...replacement, playingFlag: previous.playingFlag, playMode: previous.playMode }
        startMode = undefined
      } else if (
        !operations.length &&
        (operation.cmd === 4 || operation.cmd === 1) &&
        Number(sample?.playStatus) === 0 &&
        Number(sample?.playingSongInfo?.songID) === operation.songPlaying?.songID &&
        roomState().playingFlag
      ) {
        // Selecting a song can leave the transport paused. Start only the acknowledged selection.
        operations.push({ cmd: 2 })
      }
      if (operation.cmd === 1) {
        const version = Number(data.mediaVersion)
        if (Number.isSafeInteger(version) && version >= roomState().mediaVersion) {
          setRoom({ mediaVersion: version })
          for (const next of operations) if (next.cmd === 1) next.mediaVersion = version
        }
        if (!data.songList?.length) lastMediaAt = 0
      }
      if (replacement && operations.length) {
        // Each accepted step is a rollback point if a subsequent play, seek or mode request fails.
        if (operation.cmd === 2 || operation.cmd === 3) {
          previous = {
            ...previous,
            offset: expectedPosition(previous),
            anchorAt: Date.now(),
            playingFlag: operation.cmd === 2,
          }
        } else if (operation.cmd === 7) {
          previous = { ...previous, offset: msSeconds(operation.seekTime), anchorAt: Date.now() }
        } else if (operation.playMode !== undefined) {
          previous = { ...previous, playMode: roomModes[operation.playMode] }
        }
        const patch = accepted ?? roomPatch(previous, data, true, false)
        previous = { ...previous, ...patch, mediaVersion: roomState().mediaVersion }
        if (patch.playVersion !== undefined) setRoom({ playVersion: patch.playVersion })
        if (patch.randomOrder && !operations.some((op) => op.cmd === 1)) setRoom({ randomOrder: patch.randomOrder })
      }
      if (!operations.length && !roomState().pending) applyRoom(data, true)
    } catch (error) {
      if (session !== roomState().session) return
      if (error instanceof RoomRequestError && error.code === 10003 && !roomState().pending) {
        // Another client may have advanced the song. Never replay the rejected write blindly.
        try {
          const media = await call('songOper', { showID, cmd: 0 })
          if (session !== roomState().session) return
          if (roomState().pending) {
            operations = []
            return
          }
          const snapshot = media.songPlayingInfo ?? media.songInfo
          if (
            !corrected &&
            operations.length === 1 &&
            operation.cmd === 4 &&
            operation.songPlaying &&
            snapshot?.playingSongInfo?.songID === previous.playing?.id &&
            media.songList?.length
          ) {
            const selected = operation.songPlaying
            const queue = roomQueue(media)
            const index = queue.findIndex((track) => track.id === selected.songID)
            if (
              index >= 0 &&
              index !== selected.songIndex &&
              queue.filter((track) => track.id === selected.songID).length === 1
            ) {
              corrected = true
              operations[0] = { cmd: 4, songPlaying: selection(queue[index], index) }
              applyRoom({
                songList: media.songList,
                mediaVersion: media.mediaVersion,
                songRandomIndex: media.songRandomIndex,
              })
              continue
            }
          }
          if (snapshot?.playingSongInfo || Array.isArray(media.songList)) {
            const intent = roomState()
            const expected = expectedPosition()
            operations = []
            if (!Array.isArray(media.songList)) lastMediaAt = 0
            applyRoom(media, true, true, previous)
            const actual = roomState()
            if (
              actual.joined &&
              (intent.playing?.id !== actual.playing?.id ||
                intent.playingFlag !== actual.playingFlag ||
                intent.playMode !== actual.playMode ||
                Math.abs(expectedPosition() - expected) > 2 ||
                !sameQueue(intent.queue, actual.queue))
            )
              setRoom({ error: 'QQ 音樂未接受這次操作，已重新同步房間。' })
            return
          }
        } catch (readError) {
          if (session !== roomState().session) return
          error = readError
        }
      }
      operations = []
      if (!roomState().pending) {
        updateRoom({ ...playbackSnapshot(previous), revision: roomState().revision + 1 })
        failed(error, '操作未同步到房間，請重試。')
        if (roomState().joined) {
          lastMediaAt = 0
          scheduleRefresh()
        }
      }
      return
    }
  }
}

function selection(track: RoomSong, index: number): Selection {
  // QQ room responses use mobile type 1 for ordinary catalog tracks; PC writes type 0.
  const songType = track.songType === 1 ? 0 : (track.songType ?? 0)
  return { songID: track.id, songType, ...(index >= 0 && { songIndex: index }) }
}

// Resolve only additions, not the entire QQ queue. Never replace a newer queue with
// the snapshot on which an asynchronous edit was based.
async function matchAction(action: Extract<RoomReport, { type: 'queue' | 'song' }>, before: RoomState) {
  const request = new AbortController()
  lookup = request
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(25000)])
  const tracks = action.type === 'queue' ? action.tracks.slice() : [action.song]
  setRoom({ matching: '正在配對 QQ 音樂版本…', error: '' })
  try {
    for (const [i, track] of tracks.entries()) {
      if (canShare(track)) continue
      const matched = await matchTrack(track, 'qq', signal)
      if (request.signal.aborted) return
      if (!matched) {
        setRoom({ error: `無法確認《${track.name}》的 QQ 音樂版本，房間歌單未更新。` })
        return
      }
      tracks[i] = matched
    }
    const current = roomState()
    if (
      before.session !== current.session ||
      before.playing?.id !== current.playing?.id ||
      before.queueIndex !== current.queueIndex ||
      before.playVersion !== current.playVersion ||
      (action.type === 'queue' &&
        (before.mediaVersion !== current.mediaVersion || !sameQueue(before.queue, current.queue)))
    ) {
      setRoom({ error: '配對期間房間已更新，請重新選歌。' })
      return
    }
    reportAction(action.type === 'queue' ? { ...action, tracks } : { type: 'song', song: tracks[0] })
  } catch (error) {
    if (!request.signal.aborted) failed(error, '無法配對 QQ 音樂版本，請稍後再試。')
  } finally {
    if (lookup === request) {
      lookup = undefined
      setRoom({ matching: '' })
    }
  }
}

export function reportAction(action: RoomReport, position?: number) {
  const state = roomState()
  if (!state.room || !state.joined || !state.syncing || state.pending) return
  if (
    action.type === 'queue' ||
    (action.type === 'song' && (!canShare(action.song) || state.playlist?.phase === 'summary'))
  )
    cancelPlaylist()
  if (lookup) {
    lookup.abort()
    lookup = undefined
    setRoom({ matching: '' })
  }
  let operation: Operation
  if (action.type === 'queue') {
    const { index, tracks } = action
    if (!tracks[index] || tracks.length > MAX_QUEUE || state.mediaVersion < 0) {
      setRoom({ error: '無法更新房間歌單，請確認歌單與歌曲後重試。' })
      return
    }
    if (!tracks.every(canShare)) {
      if (tracks.every(canStartRoom)) void matchAction(action, state)
      else setRoom({ error: '房間歌單無法加入本機歌曲或缺少識別碼的歌曲。' })
      return
    }
    const songList = tracks.map(selection)
    operation = { cmd: 1, songPlaying: songList[index], mediaVersion: state.mediaVersion, songList }
    const changed = action.startMode !== undefined || tracks[index].id !== state.playing?.id
    updateRoom({
      queue: tracks,
      queueIndex: index,
      randomOrder: [],
      playing: tracks[index],
      revision: state.revision + 1,
      ...(action.startMode !== undefined && { playingFlag: true, playMode: roomModes[action.startMode] }),
      ...(changed && { offset: 0, anchorAt: Date.now() }),
    })
  } else if (action.type === 'song') {
    const track = action.song
    if (!canShare(track)) {
      if (canStartRoom(track)) void matchAction(action, state)
      else setRoom({ error: track.local ? '請先離開房間再播放本機音樂。' : '歌曲缺少識別碼，無法一起聽。' })
      return
    }
    const queueIndex =
      action.index !== undefined && state.queue[action.index]?.id === track.id
        ? action.index
        : state.queue.findIndex((item) => item.id === track.id)
    let queue = state.queue
    if (queueIndex < 0 && state.mediaVersion >= 0) {
      if (state.queue.length >= MAX_QUEUE || !state.queue.every(canShare)) {
        setRoom({ error: '無法加入這首歌，請從房間歌單選曲。' })
        return
      }
      const songPlaying = selection(track, state.queue.length)
      operation = {
        cmd: 1,
        songPlaying,
        mediaVersion: state.mediaVersion,
        songList: [...state.queue.map(selection), songPlaying],
      }
      queue = [...state.queue, track]
    } else {
      operation = { cmd: 4, songPlaying: selection(state.queue[queueIndex] ?? track, queueIndex) }
    }
    updateRoom({
      playing: track,
      playingFlag: true,
      offset: 0,
      anchorAt: Date.now(),
      queue,
      queueIndex: queue === state.queue ? queueIndex : queue.length - 1,
      revision: state.revision + 1,
    })
  } else if (action.type === 'mode') {
    const playMode = roomModes.findIndex((mode) => mode === action.mode)
    if (playMode < 0) return
    setRoom({ playMode: roomModes[playMode], revision: state.revision + 1 })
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
    if (operations.length === 1)
      void sendOperations(state.room, state, action.type === 'queue' ? action.startMode : undefined)
  }
}
