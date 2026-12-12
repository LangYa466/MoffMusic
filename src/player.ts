import { create } from 'zustand'
import { LoginRequired, stream, type Song } from './catalog.ts'
import { modes, moveAt, removeAt, step, type Queue } from './queue.ts'
import { equalizer, type Sound } from './sound'
import { usePreferences } from './preferences'
import { useLanguage } from './language'

const audio = new Audio()
const storedVolume = Number(localStorage.getItem('moff.volume') ?? 0.75)
audio.volume = storedVolume >= 0 && storedVolume <= 1 ? storedVolume : 0.75
const initialMode = modes.find(m => m === localStorage.getItem('moff.mode')) ?? '列表循環'
export const usePlayer = create<Queue & {
  playing: boolean; loading: boolean; error: string; notice: string; position: number; duration: number; volume: number
  panel: 'lyrics' | 'now' | 'queue' | 'login' | ''; files: Song[]; sleepAt: number
  rail: 'lyrics' | 'queue' | ''
}>(() => ({ tracks: [], index: -1, history: [], mode: initialMode, playing: false, notice: '', rail: '',
  shuffle: localStorage.getItem('moff.shuffle') === 'true' || localStorage.getItem('moff.mode') === '隨機播放',
  loading: false, error: '', position: 0, duration: 0, volume: audio.volume, panel: '', files: [], sleepAt: 0 }))
const { getState: state, setState: update } = usePlayer
let pending: AbortController | undefined
let loginResume = false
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
  if (minutes) sleepTimer = window.setTimeout(() => {
    pending?.abort()
    audio.pause()
    loginResume = false
    update({ sleepAt: 0, loading: false, notice: '睡眠計時結束，已暫停播放' })
  }, delay)
}

function playbackSettings() {
  const { speed, pitch } = usePreferences.getState()
  audio.defaultPlaybackRate = speed
  audio.playbackRate = speed
  audio.preservesPitch = pitch
}

function mediaInfo() {
  if (!('mediaSession' in navigator)) return
  const { tracks, index } = state()
  const track = tracks[index]
  const t = useLanguage.getState().convert
  navigator.mediaSession.metadata = track ? new MediaMetadata({
    title: t(track.name), artist: t(track.artists.map(a => a.name).join('、')), album: t(track.album.name),
    artwork: track.album.cover ? [{ src: track.album.cover }] : [],
  }) : null
}
useLanguage.subscribe((next, prev) => { if (next.convert !== prev.convert) mediaInfo() })
usePreferences.subscribe((next, prev) => {
  if (next.sound !== prev.sound) applySound?.(next.sound)
  if (next.speed !== prev.speed || next.pitch !== prev.pitch) playbackSettings()
})

audio.ontimeupdate = () => update({ position: audio.currentTime })
audio.ondurationchange = () => {
  if (Number.isFinite(audio.duration)) update({ duration: audio.duration })
}
audio.onplaying = () => {
  if (audio.paused) return
  update({ playing: true, loading: false, error: '' })
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing'
}
audio.onpause = () => {
  if (!audio.paused) return
  update({ playing: false })
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused'
}
audio.onended = () => skip(1, true)
audio.onerror = () => {
  if (audio.error) update({ loading: false, playing: false, error: '無法播放這個音訊，請檢查網路或改播其他歌曲。' })
}

export async function play(tracks: Song[], index = 0, history: number[] = [], autoplay = true) {
  const track = tracks.at(index)
  pending?.abort()
  pending = track ? new AbortController() : undefined
  const request = pending
  loginResume = false
  audio.pause()
  audio.removeAttribute('src')
  audio.load()
  update(s => ({ tracks, index, history, position: 0, duration: track?.duration || 0, playing: false, loading: !!track && autoplay, error: '',
    rail: !track && s.rail === 'lyrics' ? '' : s.rail,
    panel: !track && (s.panel === 'lyrics' || s.panel === 'now') ? '' : s.panel }))
  mediaInfo()
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = track ? 'paused' : 'none'
  if (!track || !request || !autoplay) return
  try {
    enableAudio()
    const url = await stream(track, request.signal, usePreferences.getState().quality)
    if (request.signal.aborted) return
    audio.src = url
    playbackSettings()
    await audio.play()
  } catch (error) {
    if (request.signal.aborted) return
    loginResume = error instanceof LoginRequired
    update({ loading: false, playing: false, error: error instanceof DOMException && error.name === 'NotAllowedError'
      ? '瀏覽器已暫停自動播放，請點播放繼續。' : error instanceof Error ? error.message : '目前無法播放',
      ...(loginResume && { panel: 'login' as const }) })
  }
}
export function loginComplete() {
  update({ panel: '' })
  if (loginResume) toggle()
}
export function toggle() {
  const { tracks, index, history, error, loading } = state()
  if (!tracks.length || loading) return
  enableAudio()
  if (error || !audio.getAttribute('src')) return void play(tracks, index, history)
  const request = pending
  if (audio.paused) void audio.play().catch(error => {
    if (request === pending && error.name !== 'AbortError') update({ error: '無法繼續播放，請重試。' })
  })
  else audio.pause()
}
export function skip(direction: 1 | -1, ended = false) {
  const q = state()
  const next = step(q, direction, ended)
  if (!next) return update({ playing: false })
  if (next.index === q.index && audio.src && !q.error) {
    seek(0)
    if (audio.paused) toggle()
  } else void play(q.tracks, next.index, next.history)
}
export function seek(seconds: number) {
  if (!audio.readyState) return
  audio.currentTime = Math.min(state().duration, Math.max(0, seconds))
  update({ position: audio.currentTime })
}
export function volume(value: number) {
  audio.volume = value
  update({ volume: value })
  localStorage.setItem('moff.volume', String(value))
}
export function cycle() {
  const mode = modes[(modes.indexOf(state().mode) + 1) % modes.length]
  update({ mode, notice: mode })
  localStorage.setItem('moff.mode', mode)
}
export function setShuffle(shuffle: boolean) {
  update({ shuffle, history: [] })
  localStorage.setItem('moff.shuffle', String(shuffle))
  localStorage.setItem('moff.mode', state().mode)
}
export function enqueue(track: Song, next: boolean) {
  const { tracks, index, history } = state()
  if (!tracks.length) return void play([track], 0, [], false)
  update({ tracks: tracks.toSpliced(next ? index + 1 : tracks.length, 0, track),
    history: next ? history.map(i => i > index ? i + 1 : i) : history,
    notice: next ? '已排在下一首' : '已加入播放列表' })
}
export function move(position: number, direction: 1 | -1) {
  update(moveAt(state(), position, direction))
}
export function remove(position: number) {
  const q = state()
  const result = removeAt(q, position)
  if (position === q.index) void play(result.tracks, result.index, result.history, q.playing || q.loading)
  else update(result)
}

if ('mediaSession' in navigator) {
  const session = navigator.mediaSession
  session.setActionHandler('play', () => { if (audio.paused) toggle() })
  session.setActionHandler('pause', () => audio.pause())
  session.setActionHandler('previoustrack', () => skip(-1))
  session.setActionHandler('nexttrack', () => skip(1))
  session.setActionHandler('seekto', event => seek(event.seekTime ?? audio.currentTime))
}
