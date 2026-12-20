import { canShare, expectedPosition, reportAction, useRoom, type RoomState } from './listen.ts'
import { followRoomTrack, hasSongMid, releaseRoomPlayback, usePlayer, watchRoom } from './player.ts'
import { step, type Mode } from './queue.ts'

const following = (room: RoomState) => room.joined && room.syncing && !room.pending
let localMode: Mode | undefined
let roomMode: Mode | '' = ''

watchRoom(
  (action, position) => {
    const room = useRoom.getState()
    if (!following(room)) return
    const player = usePlayer.getState()
    const track = action.type === 'song' ? action.song : player.tracks[player.index]
    if (action.type === 'mode') localMode = undefined
    if (!canShare(track)) return
    if (action.type === 'play' && room.playing?.id !== track.id) {
      reportAction({ type: 'song', song: track }, 0)
    } else if (action.type === 'song' || action.type === 'mode' || room.playing?.id === track.id) {
      reportAction(action, position)
    }
  },
  (direction, ended) => {
    const room = useRoom.getState()
    const player = usePlayer.getState()
    const current = player.tracks[player.index]
    if (!following(room) || !current || current.local || !room.playing || room.queue.length < 2) return false
    const id = room.playing.id
    if (current.id !== id && !room.queue.some((track) => track.id === current.id)) return false
    const index =
      room.queue[room.queueIndex]?.id === id ? room.queueIndex : room.queue.findIndex((track) => track.id === id)
    if (index < 0) return false
    const { mode, shuffle } = player
    const next = step({ mode, shuffle, tracks: room.queue, index, history: [] }, direction, ended)
    if (!next) {
      usePlayer.setState({ playing: false })
      reportAction({ type: 'pause' }, player.duration)
      return true
    }
    if (next.index === index || !canShare(room.queue[next.index])) return false
    reportAction({ type: 'song', song: room.queue[next.index], index: next.index }, 0)
    return true
  },
)

// Enrich only missing metadata, never replace a newer heartbeat's song or transport fields.
usePlayer.subscribe((player, previous) => {
  if (player.tracks === previous.tracks) return
  const track = player.tracks[player.index]
  const unresolved = previous.tracks[previous.index]
  if (!track || track.local || unresolved?.id !== track.id || hasSongMid(unresolved) || !hasSongMid(track)) return
  const room = useRoom.getState()
  const playing = room.playing
  if (!following(room) || !playing || hasSongMid(playing) || playing.id !== track.id) return
  useRoom.setState({
    playing: {
      ...playing,
      mid: track.mid,
      mediaMid: playing.mediaMid || track.mediaMid,
      name: playing.name || track.name,
      duration: playing.duration || track.duration,
      artists: playing.artists.length ? playing.artists : track.artists,
      album: playing.album.mid ? playing.album : track.album,
      subtitle: playing.subtitle || track.subtitle,
      published: playing.published || track.published,
    },
  })
})

useRoom.subscribe((room, previous) => {
  const active = following(room)
  const newSession = room.session !== previous.session
  if (!active || newSession) {
    if (following(previous)) {
      releaseRoomPlayback()
      if (localMode) usePlayer.setState({ mode: localMode })
      localMode = undefined
      roomMode = ''
    }
    if (!active) return
  }
  if (!newSession && following(previous) && room.revision === previous.revision) return
  if (room.playMode && room.playMode !== roomMode) {
    roomMode = room.playMode
    localMode ??= usePlayer.getState().mode
    usePlayer.setState({ mode: roomMode })
  }
  if (room.playing) followRoomTrack(room.playing, { playing: room.playingFlag, position: expectedPosition })
  else releaseRoomPlayback(true)
})
