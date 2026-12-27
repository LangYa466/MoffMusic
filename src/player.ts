import { create } from 'zustand'
import {
  api,
  LoginRequired,
  PlaybackUnavailable,
  song,
  songKey,
  sources,
  stream,
  type Group,
  type Song,
  type Source,
} from './catalog.ts'
import { station } from './music.ts'
import type { RoomReport } from './listen.ts'
import { modes, moveAt, removeAt, step, type Queue } from './queue.ts'
import { equalizer, type Sound } from './sound.ts'
import { configure, usePreferences } from './preferences.ts'
import { useLanguage } from './language.ts'
import { useLoginTarget } from './source.ts'

const audio = new Audio()
const storedVolume = Number(localStorage.getItem('moff.volume') ?? 0.75)
audio.volume = storedVolume >= 0 && storedVolume <= 1 ? storedVolume : 0.75
const initialMode = modes.find((m) => m === localStorage.getItem('moff.mode')) ?? '列表循環'
export const usePlayer = create<
  Queue & {
    playing: boolean
    loading: boolean
    error: string
    notice: string
    position: number
    rate: number
    duration: number
    volume: number
    panel: 'lyrics' | 'now' | 'queue' | 'login' | 'room' | ''
    files: Song[]
    sleepAt: number
    rail: 'lyrics' | 'queue' | ''
  }
>(() => ({
  tracks: [],
  index: -1,
  history: [],
  mode: initialMode,
  playing: false,
  notice: '',
  rail: '',
  shuffle: localStorage.getItem('moff.shuffle') === 'true' || localStorage.getItem('moff.mode') === '隨機播放',
  loading: false,
  error: '',
  position: 0,
  rate: 1,
  duration: 0,
  volume: audio.volume,
  panel: '',
  files: [],
  sleepAt: 0,
}))
const { getState: state, setState: update } = usePlayer
type RoomListener = (action: RoomReport, position: number) => boolean
let roomListener: RoomListener | undefined
let roomSkip: ((direction: 1 | -1, ended: boolean) => boolean) | undefined
/** Registers the listen-together outlet for local playback actions. */
export function watchRoom(listener: RoomListener, skip: NonNullable<typeof roomSkip>) {
  roomListener = listener
  roomSkip = skip
}
export function playbackPosition() {
  return audio.readyState ? audio.currentTime : state().position
}

// Small forward seeks are indistinguishable from clock jitter to the lyric renderer.
export function watchPlaybackTime(push: (position: number, seeked: boolean) => void) {
  let frame: number
  let seeked = true
  let previousTime = performance.now()
  let previousPosition = playbackPosition()
  function markSeek() {
    seeked = true
  }
  function tick() {
    const now = performance.now()
    const position = playbackPosition()
    // Word masks animate on the wall clock even if the media clock stalls.
    const drift = ((position - previousPosition) * 1000) / audio.playbackRate - (now - previousTime)
    if (seeked || Math.abs(drift) > 100) {
      previousTime = now
      previousPosition = position
      seeked = true
    }
    push(position, seeked)
    seeked = false
    frame = requestAnimationFrame(tick)
  }
  audio.addEventListener('seeked', markSeek)
  tick()
  return () => {
    audio.removeEventListener('seeked', markSeek)
    cancelAnimationFrame(frame)
  }
}

function report(action: RoomReport) {
  return roomListener?.(action, playbackPosition())
}
type RoomTarget = { playing: boolean; position: () => number }
let target: RoomTarget | undefined
let startPosition: (() => number) | undefined
let pending: AbortController | undefined
let loginResume: Source | undefined
let previewing = false
let roomActive = false
let context: AudioContext | undefined
let applySound: ((sound: Sound) => void) | undefined
let sleepTimer: number | undefined

export function enableAudio() {
  if (!context && typeof AudioContext !== 'undefined') {
    context = new AudioContext()
    applySound = equalizer(context, context.createMediaElementSource(audio))
    applySound(usePreferences.getState().sound)
  }
  if (context?.state === 'suspended') void context.resume()
}

export function sleepAfter(minutes: number) {
  clearTimeout(sleepTimer)
  const delay = minutes * 60000
  update({ sleepAt: minutes ? Date.now() + delay : 0 })
  if (minutes)
    sleepTimer = window.setTimeout(() => {
      command('pause')
      update({ sleepAt: 0, notice: '睡眠計時結束，已暫停播放' })
    }, delay)
}

function playbackSettings() {
  const { speed, pitch } = usePreferences.getState()
  audio.defaultPlaybackRate = roomActive ? 1 : speed
  audio.playbackRate = audio.defaultPlaybackRate
  audio.preservesPitch = pitch
  if (state().rate !== audio.playbackRate) update({ rate: audio.playbackRate })
}

function mediaInfo() {
  const { tracks, index } = state()
  const track = tracks[index]
  const t = useLanguage.getState().convert
  const info = track
    ? {
        // Room songs have a numeric ID before the playback MID is resolved.
        id:
          !track.local && Number.isSafeInteger(track.id) && track.id > 0
            ? `${track.source ?? 'qq'}:${track.id}`
            : songKey(track),
        title: t(track.name),
        artists: track.artists.map((a) => t(a.name)),
        album: t(track.album.name),
        art: track.local ? '' : track.album.cover,
      }
    : null
  const artist = info?.artists.join('、') ?? ''
  if ('mediaSession' in navigator)
    navigator.mediaSession.metadata = info
      ? new MediaMetadata({
          title: info.title,
          artist,
          album: info.album,
          artwork: track.album.cover ? [{ src: track.album.cover }] : [],
        })
      : null
  syncTransport({ track: window.MoffAndroid && info ? { title: info.title, artist, album: info.album } : info })
  if (window.linuxPlayer && info && track.local && track.album.cover) {
    const image = new Image()
    image.onload = () => {
      if (state().tracks[state().index] !== track || useLanguage.getState().convert !== t) return
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 384
      canvas.getContext('2d')!.drawImage(image, 0, 0, 384, 384)
      canvas.toBlob(async (blob) => {
        if (!blob) return
        const cover = new Uint8Array(await blob.arrayBuffer())
        if (state().tracks[state().index] === track && useLanguage.getState().convert === t)
          syncTransport({ track: { ...info, cover } })
      })
    }
    image.src = track.album.cover
  }
}
useLanguage.subscribe((next, prev) => {
  if (next.convert !== prev.convert) mediaInfo()
})
usePreferences.subscribe((next, prev) => {
  if (next.sound !== prev.sound) applySound?.(next.sound)
  if (next.speed !== prev.speed || next.pitch !== prev.pitch) playbackSettings()
  if (next.speed !== prev.speed) syncTransport()
})

audio.ontimeupdate = () => {
  if (audio.readyState) update({ position: audio.currentTime })
}
audio.onloadedmetadata = () => {
  if (audio.readyState && startPosition) setPosition(startPosition())
}
audio.ondurationchange = () => {
  if (Number.isFinite(audio.duration)) update({ duration: audio.duration })
}
audio.onplaying = () => {
  if (audio.paused) return
  const position = startPosition?.()
  startPosition = undefined
  if (position !== undefined && Math.abs(audio.currentTime - position) > 0.25) setPosition(position)
  update({ playing: true, loading: false, error: '' })
}
audio.onpause = () => {
  if (!audio.paused) return
  update({ playing: false, position: playbackPosition() })
}
audio.onended = () => {
  if (!audio.ended || target?.playing === false) return
  update({ playing: false, loading: false })
  if (!previewing) skip(1, true)
  syncTransport()
}
audio.onerror = () => {
  if (audio.error) update({ loading: false, playing: false, error: '無法播放這個音訊，請檢查網路或改播其他歌曲。' })
}

export type StationSource = { group: Group; page: number; scope?: Source | 'all' }
type Feed = StationSource & { controller: AbortController; loading?: Promise<void> }
let feed: Feed | undefined
let waiting = 0

async function appendPage(current: Feed) {
  try {
    const page = await station(current.group, current.page, current.controller.signal, current.scope)
    if (feed !== current) return
    const { tracks } = state()
    const seen = new Set(tracks.map(songKey))
    const added = page.tracks.filter((t) => {
      const key = songKey(t)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    const qq = page.more && page.nextScope !== 'netease' && added.some((t) => t.source !== 'netease')
    const netease = page.more && page.nextScope !== 'qq' && added.some((t) => t.source === 'netease')
    if (qq || netease) {
      current.page++
      current.scope = qq && netease ? 'all' : qq ? 'qq' : 'netease'
    } else feed = undefined
    if (added.length) update({ tracks: tracks.concat(added) })
  } catch (error) {
    if (feed === current) console.warn('Station continuation failed', error)
  } finally {
    current.loading = undefined
  }
}

export function play(tracks: Song[], index = 0, history: number[] = [], autoplay = true, source?: StationSource) {
  const track = tracks[index]
  if (track && autoplay && report({ type: 'song', song: track, index: tracks === state().tracks ? index : undefined }))
    return Promise.resolve()
  if (source || tracks !== state().tracks) {
    feed?.controller.abort()
    feed = source ? { ...source, controller: new AbortController() } : undefined
  }
  return playCurrent(tracks, index, history, autoplay)
}

export function hasSongMid(track: Song) {
  if (track.source === 'netease')
    return Number.isSafeInteger(track.id) && track.id > 0 && track.mid === String(track.id)
  return typeof track.mid === 'string' && /^[A-Za-z0-9]{1,64}$/.test(track.mid) && track.mid !== String(track.id)
}

async function playCurrent(
  tracks: Song[],
  index: number,
  history: number[],
  autoplay: boolean,
  room?: RoomTarget,
  position = room?.position() ?? 0,
) {
  waiting++
  let track = tracks[index]
  target = room
  startPosition = autoplay ? (room?.position ?? (position ? () => position : undefined)) : undefined
  const resolve = !!track && !track.local && track.source !== 'netease' && !hasSongMid(track) && (autoplay || !!room)
  pending?.abort()
  pending = track ? new AbortController() : undefined
  const request = pending
  loginResume = undefined
  previewing = false
  audio.pause()
  audio.removeAttribute('src')
  audio.load()
  update((s) => ({
    tracks,
    index,
    history,
    position,
    duration: track?.duration || 0,
    playing: false,
    loading: !!track && (autoplay || resolve),
    error: '',
    rail: !track && s.rail === 'lyrics' ? '' : s.rail,
    panel: !track && (s.panel === 'lyrics' || s.panel === 'now') ? '' : s.panel,
  }))
  mediaInfo()
  if (!track || !request || (!autoplay && !resolve)) return
  try {
    if (autoplay && !resolve) enableAudio()
    if (resolve) {
      const result = await api('/catalog/song/' + track.id, {}, undefined, request.signal)
      if (request.signal.aborted) return
      const info = song(result)
      if (!hasSongMid(info) || info.id !== track.id) throw new Error('查無這首歌的播放資料。')
      const current = state()
      if (current.tracks[current.index] !== track) return
      // A pause/resume may have arrived while resolving the same numeric song ID.
      if (target) autoplay = target.playing
      track = { ...info, name: info.name || track.name, duration: info.duration || track.duration }
      update({ tracks: current.tracks.with(current.index, track), duration: track.duration, loading: autoplay })
      mediaInfo()
      if (!autoplay || request.signal.aborted) return
      enableAudio()
    }
    if (feed && tracks.length - index - 1 <= 2) feed.loading ??= appendPage(feed)
    const quality = usePreferences.getState().quality
    let playback
    try {
      playback = await stream(track, request.signal, quality)
    } catch (error) {
      if (request.signal.aborted || track.source === 'netease' || roomActive) throw error
      if (!(error instanceof LoginRequired || error instanceof PlaybackUnavailable)) throw error
      // Joining a room must replace even an in-flight preview of the same track.
      previewing = true
      playback = await stream(track, request.signal, quality, true).catch(() => {
        throw error
      })
    }
    if (request.signal.aborted) return
    previewing = !!playback.preview
    audio.src = playback.url
    playbackSettings()
    await audio.play()
    if (request.signal.aborted) return
    if (playback.preview) {
      const length = playback.durationMs ? playback.durationMs / 1000 : audio.duration
      const seconds = Number.isFinite(length) ? Math.round(length) : 0
      const provider = sources[track.source ?? 'qq']
      update({
        notice: `${provider}僅提供《${track.name}》${seconds > 0 ? ` ${seconds} 秒` : ''}試聽`,
      })
    }
  } catch (error) {
    if (request.signal.aborted) return
    if (!audio.getAttribute('src')) previewing = false
    loginResume = error instanceof LoginRequired ? error.source : undefined
    if (loginResume) useLoginTarget.setState({ source: loginResume })
    update({
      loading: false,
      playing: false,
      error:
        error instanceof DOMException && error.name === 'NotAllowedError'
          ? '瀏覽器已暫停自動播放，請點播放繼續。'
          : error instanceof Error
            ? error.message
            : '目前無法播放',
      ...(loginResume && { panel: 'login' as const }),
    })
  }
}
export function loginComplete(source: Source) {
  update({ panel: '' })
  const { tracks, index, history, position, playing, loading } = state()
  if (previewing && (tracks[index]?.source ?? 'qq') === source) {
    void playCurrent(tracks, index, history, playing || loading || audio.ended, undefined, audio.ended ? 0 : position)
    return
  }
  if (loginResume !== source) return
  if (!target) return toggle()
  void playCurrent(tracks, index, history, target.playing, target)
}
export function toggle() {
  waiting++
  const { tracks, index, history, error, loading, position } = state()
  if (!tracks[index] || loading) return
  enableAudio()
  if (audio.ended && roomActive) {
    seek(0)
    if (target?.playing === false) report({ type: 'play' })
  } else if (audio.error || !audio.getAttribute('src')) {
    const retry = target?.playing ? target : undefined
    void playCurrent(tracks, index, history, true, retry, retry?.position() ?? position)
    if (!retry) report({ type: 'play' })
  } else if (audio.paused) {
    // Retry a blocked play within the user gesture, without fetching another URL.
    const retry = target?.playing
    if (retry) startPosition = target?.position
    else target = undefined
    if (error) update({ error: '' })
    resume()
    if (!retry) report({ type: 'play' })
  } else command('pause')
}

function resume() {
  const request = new AbortController()
  pending = request
  void audio.play().catch((error) => {
    if (pending !== request || request.signal.aborted) return
    if (error.name === 'NotAllowedError') {
      update({ loading: false, playing: false, error: '瀏覽器已暫停自動播放，請點播放繼續。' })
      return
    }
    // A paused relay URL may have expired. Reload once at the current room position.
    const { tracks, index, history, position } = state()
    void playCurrent(tracks, index, history, true, target, target?.position() ?? position)
  })
}

function pause() {
  waiting++
  pending?.abort()
  startPosition = undefined
  loginResume = undefined
  audio.pause()
  update({ loading: false, playing: false, position: playbackPosition() })
}

/** Stop outstanding room work without interrupting an already playing song on leave. */
export function releaseRoomPlayback() {
  roomActive = false
  target = undefined
  startPosition = undefined
  loginResume = undefined
  if (state().loading) pause()
  playbackSettings()
  syncTransport()
}

/** Apply transport intent directly. A buffering element isn't paused even when the UI says it isn't playing. */
export function followRoomTrack(tracks: Song[], index: number, room: RoomTarget) {
  const player = state()
  const { loading, error } = player
  if (!roomActive) {
    roomActive = true
    feed?.controller.abort()
    feed = undefined
    waiting++
    playbackSettings()
  }
  const current = player.tracks[player.index]
  const track = tracks[index]
  if (
    !current ||
    !track ||
    current.local ||
    previewing ||
    (current.source ?? 'qq') !== (track.source ?? 'qq') ||
    current.id !== track.id ||
    (hasSongMid(track) && current.mid !== track.mid)
  ) {
    if (current || track || tracks !== player.tracks) void playCurrent(tracks, index, [], room.playing, room)
    return
  }
  if (player.tracks !== tracks || player.index !== index) {
    // Keep the active object stable while an ID-only metadata lookup is pending.
    if (track !== current) tracks = tracks.with(index, current)
    update({ tracks, index, history: [] })
  }
  const changed = target?.playing !== room.playing
  target = room
  if (!room.playing) {
    if (changed && !hasSongMid(current) && !loading) {
      void playCurrent(tracks, index, [], false, room)
      return
    }
    if (!audio.paused || (loading && hasSongMid(current))) pause()
    startPosition = audio.readyState ? undefined : room.position
    setPosition(room.position())
    return
  }
  if (loading) {
    startPosition = room.position
  } else if (!changed && error) {
    return
  } else if (error || audio.error || !audio.getAttribute('src')) {
    void playCurrent(tracks, index, [], true, room)
  } else if (audio.paused) {
    if (audio.ended && room.position() >= audio.duration - 1) return
    enableAudio()
    startPosition = room.position
    setPosition(room.position())
    update({ loading: true })
    resume()
  } else if (
    changed ||
    (!audio.seeking &&
      audio.readyState >= 3 &&
      audio.seekable.length &&
      audio.seekable.end(audio.seekable.length - 1) >= room.position() &&
      Math.abs(audio.currentTime - room.position()) > 0.8)
  ) {
    setPosition(room.position())
  }
}
export function skip(direction: 1 | -1, ended = false) {
  const token = ++waiting
  if (roomSkip?.(direction, ended)) return
  const { tracks, index, mode, shuffle } = state()
  if (feed && direction === 1 && !shuffle && index === tracks.length - 1 && !(ended && mode === '單曲循環')) {
    feed.loading ??= appendPage(feed)
    void feed.loading.then(() => {
      if (token === waiting) advance(direction, ended)
    })
  } else advance(direction, ended)
}
function advance(direction: 1 | -1, ended: boolean) {
  const q = state()
  const next = step(q, direction, ended)
  if (!next) return update({ playing: false })
  if (next.index === q.index && audio.src && !q.error) {
    seek(0)
    if (audio.paused) toggle()
  } else void play(q.tracks, next.index, next.history)
}
function setPosition(seconds: number) {
  const duration = audio.readyState && Number.isFinite(audio.duration) ? audio.duration : state().duration
  const position = Math.min(duration || Infinity, Math.max(0, seconds))
  if (audio.readyState && audio.currentTime !== position) audio.currentTime = position
  update({ position })
}
export function seek(seconds: number) {
  if (!state().tracks.length) return
  setPosition(seconds)
  const { position, loading } = state()
  startPosition = loading ? () => position : undefined
  report({ type: 'seek', position })
}
export function volume(value: number) {
  audio.volume = value
  update({ volume: value })
  localStorage.setItem('moff.volume', String(value))
}
export function cycle() {
  if (roomActive) {
    report({ type: 'mode', mode: state().mode === '單曲循環' ? '列表循環' : '單曲循環' })
    return
  }
  const mode = modes[(modes.indexOf(state().mode) + 1) % modes.length]
  update({ mode, notice: mode })
  localStorage.setItem('moff.mode', mode)
  report({ type: 'mode', mode })
}
export function setShuffle(shuffle: boolean) {
  if (roomActive) {
    if (shuffle !== state().shuffle) report({ type: 'mode', mode: shuffle ? '隨機播放' : '列表循環' })
    return
  }
  update({ shuffle, history: [] })
  localStorage.setItem('moff.shuffle', String(shuffle))
  localStorage.setItem('moff.mode', state().mode)
}
export function enqueue(track: Song, next: boolean) {
  const { tracks, index, history } = state()
  if (!tracks.length && !roomActive) return void play([track], 0, [], false)
  const updated = tracks.toSpliced(next ? index + 1 : tracks.length, 0, track)
  if (roomActive) return void report({ type: 'queue', tracks: updated, index: Math.max(0, index) })
  update({
    tracks: updated,
    history: next ? history.map((i) => (i > index ? i + 1 : i)) : history,
    notice: next ? '已排在下一首' : '已加入播放列表',
  })
}
export function move(position: number, direction: 1 | -1) {
  const result = moveAt(state(), position, direction)
  if (roomActive) return void report({ type: 'queue', tracks: result.tracks, index: result.index })
  update(result)
}
export function remove(position: number) {
  const q = state()
  const result = removeAt(q, position)
  if (roomActive) return void report({ type: 'queue', tracks: result.tracks, index: result.index })
  if (!result.tracks.length) void play([], -1)
  else if (position === q.index) {
    const autoplay = q.playing || q.loading
    void playCurrent(result.tracks, result.index, result.history, autoplay)
    if (autoplay) report({ type: 'song', song: result.tracks[result.index] })
  } else update(result)
}

declare global {
  interface Window {
    MoffAndroid?: {
      publish(state: string): void
      ready(): void
      theme(dark: boolean): void
      systemDark(): boolean
    }
    moffCommand?: (name: string, value?: number) => void
    moffBack?: () => boolean
    linuxPlayer?: {
      publish(state: Record<string, unknown>): void
      listen(handler: (command: string, value?: unknown) => void): void
    }
  }
}
const loops = { None: '順序播放', Playlist: '列表循環', Track: '單曲循環' } as const
let stopped = false
function syncTransport(extra: Record<string, unknown> = {}) {
  const { tracks, index, duration, position, playing, mode, shuffle, volume } = state()
  const rate = audio.playbackRate
  const active = Boolean(tracks[index]) && !stopped && !audio.ended
  if ('mediaSession' in navigator) {
    const session = navigator.mediaSession
    session.playbackState = active ? (playing ? 'playing' : 'paused') : 'none'
    if (active && duration > 0 && Number.isFinite(duration)) {
      session.setPositionState({ duration, playbackRate: rate, position: Math.min(duration, Math.max(0, position)) })
    } else session.setPositionState()
  }
  if (!window.linuxPlayer && !window.MoffAndroid) return
  const snapshot = {
    ...extra,
    status: active ? (playing ? 'Playing' : 'Paused') : 'Stopped',
    position,
    duration,
    rate,
    volume,
    shuffle,
    loop: mode === loops.Track ? 'Track' : mode === loops.Playlist ? 'Playlist' : 'None',
  }
  window.linuxPlayer?.publish(snapshot)
  window.MoffAndroid?.publish(JSON.stringify(snapshot))
}
function command(name: string, value?: unknown) {
  switch (name) {
    case 'play':
      if (audio.paused) toggle()
      break
    case 'pause':
      target = undefined
      pause()
      report({ type: 'pause' })
      break
    case 'playpause':
      toggle()
      break
    case 'next':
      skip(1)
      break
    case 'previous':
      skip(-1)
      break
    case 'stop':
      stopped = true
      command('pause')
      seek(0)
      syncTransport()
      break
    case 'seekto':
      if (typeof value === 'number') seek(value)
      break
    case 'seekby':
      if (typeof value === 'number') {
        const target = audio.currentTime + value
        if (value > 0 && target > audio.duration) skip(1)
        else seek(target)
      }
      break
    case 'volume':
      if (typeof value === 'number' && Number.isFinite(value)) volume(Math.max(0, Math.min(1, value)))
      break
    case 'shuffle':
      if (typeof value === 'boolean') setShuffle(value)
      break
    case 'rate':
      if (value === 0) command('pause')
      else if (typeof value === 'number' && value >= 0.5 && value <= 2) configure({ speed: value })
      break
    case 'loopStatus':
      if (typeof value === 'string' && Object.hasOwn(loops, value)) {
        const mode = loops[value as keyof typeof loops]
        if (roomActive) return void report({ type: 'mode', mode: mode === '單曲循環' ? mode : '列表循環' })
        update({ mode })
        localStorage.setItem('moff.mode', mode)
        report({ type: 'mode', mode })
      }
  }
}
usePlayer.subscribe((next, prev) => {
  if ((next.playing && !prev.playing) || next.tracks[next.index] !== prev.tracks[prev.index]) stopped = false
  if (
    next.playing !== prev.playing ||
    next.duration !== prev.duration ||
    next.volume !== prev.volume ||
    next.shuffle !== prev.shuffle ||
    next.mode !== prev.mode
  )
    syncTransport()
})
audio.onseeked = () => syncTransport({ seeked: true })
audio.onwaiting = () => {
  if (!audio.paused) update({ playing: false, position: playbackPosition() })
}
window.linuxPlayer?.listen(command)
if (window.MoffAndroid) window.moffCommand = command
if ('mediaSession' in navigator) {
  const session = navigator.mediaSession
  session.setActionHandler('play', () => command('play'))
  session.setActionHandler('pause', () => command('pause'))
  session.setActionHandler('stop', () => command('stop'))
  session.setActionHandler('previoustrack', () => command('previous'))
  session.setActionHandler('nexttrack', () => command('next'))
  session.setActionHandler('seekto', (event) => command('seekto', event.seekTime))
  session.setActionHandler('seekbackward', (event) => command('seekby', -(event.seekOffset ?? 10)))
  session.setActionHandler('seekforward', (event) => command('seekby', event.seekOffset ?? 10))
}
mediaInfo()
