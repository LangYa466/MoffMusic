import Player from '@jellybrick/mpris-service'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { writeFileSync, rmSync } from 'node:fs'
import { createHash } from 'node:crypto'

const micros = 1_000_000

export function startMpris({ send, raise, quit, directory }) {
  const player = new Player({
    name: 'MoffMusic',
    identity: 'MoffMusic',
    desktopEntry: 'moffmusic',
    supportedInterfaces: ['player'],
    supportedUriSchemes: [],
    supportedMimeTypes: [],
  })
  player.on('error', (error) => console.warn('MPRIS:', error.message))
  player.canSetFullscreen = false
  player.canRaise = true
  player.canQuit = true
  player.minimumRate = 0.5
  player.maximumRate = 2
  player.on('raise', raise)
  player.on('quit', quit)
  for (const command of [
    'next',
    'previous',
    'play',
    'pause',
    'playpause',
    'stop',
    'shuffle',
    'loopStatus',
    'rate',
    'volume',
  ]) {
    player.on(command, (value) => send(command, value))
  }
  let trackId
  let artPath
  let clock = 0
  let start = 0
  let end = 0
  player.getPosition = () => {
    const delta = player.playbackStatus === 'Playing' ? (performance.now() - clock) * 1000 * player.rate : 0
    return Math.round(Math.min(end, start + delta))
  }
  player.on('seek', (offset) => send('seekby', offset / micros))
  player.on('position', ({ trackId: id, position }) => {
    if (id === trackId && position >= 0 && position < end) send('seekto', position / micros)
  })
  function removeArtwork() {
    if (artPath) rmSync(artPath, { force: true })
    artPath = undefined
  }
  function publish(data) {
    const { track, status, position, duration, volume, rate, shuffle, loop, seeked } = data
    if (track !== undefined) {
      removeArtwork()
      const id = track?.id
      trackId =
        typeof id === 'string' && id
          ? player.objectPath(`track/${createHash('sha256').update(id).digest('hex')}`)
          : undefined
      let art = track?.art
      if (trackId && track.cover instanceof Uint8Array && track.cover.length <= 2_000_000) {
        artPath = join(directory, 'now-playing-' + trackId.split('/').at(-1) + '.png')
        writeFileSync(artPath, track.cover, { mode: 0o600 })
        art = pathToFileURL(artPath).href
      }
      player.metadata = trackId
        ? {
            'mpris:trackid': trackId,
            'xesam:title': track.title,
            'xesam:artist': track.artists,
            'xesam:album': track.album,
            'mpris:length': Math.round(duration * micros),
            ...(art && { 'mpris:artUrl': art }),
          }
        : {}
      player.canPlay = player.canPause = player.canGoNext = player.canGoPrevious = Boolean(trackId)
    }
    const length = Math.round(duration * micros)
    if (trackId && end !== length && track === undefined)
      player.metadata = { ...player.metadata, 'mpris:length': length }
    end = length
    start = Math.round(position * micros)
    clock = performance.now()
    player.canSeek = Boolean(trackId && end > 0)
    player.volume = volume
    player.rate = rate
    player.shuffle = shuffle
    player.loopStatus = loop
    player.playbackStatus = status
    if (seeked) player.seeked(start)
  }
  return { publish, dispose: removeArtwork }
}
