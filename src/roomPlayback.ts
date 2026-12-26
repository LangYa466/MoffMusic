import { canShare, expectedPosition, refreshRoom, reportAction, useRoom, type RoomState } from './listen.ts'
import { followRoomTrack, hasSongMid, releaseRoomPlayback, usePlayer, watchRoom } from './player.ts'
import type { Mode } from './queue.ts'

declare global {
  interface Window {
    roomActive?: (active: boolean) => void
  }
}

const following = (room: RoomState) => room.joined && room.syncing && !room.pending
let localSettings: { mode: Mode; shuffle: boolean } | undefined
let endTimer: number | undefined
let endVersion: number | undefined

function cancelAdvance() {
  clearTimeout(endTimer)
  endTimer = undefined
}

function advance(room: RoomState, direction: 1 | -1, ended: boolean) {
  const { queue, queueIndex, playMode, randomOrder } = room
  if (!room.playing || queueIndex < 0 || !queue.length) return
  if (queue.length === 1 || (ended && playMode === '單曲循環')) {
    reportAction({ type: 'seek', position: 0 })
    if (!room.playingFlag) reportAction({ type: 'play' })
    return
  }
  const order = playMode === '隨機播放' && randomOrder.length === queue.length ? randomOrder : null
  const cursor = order ? order.indexOf(queueIndex) : queueIndex
  const next = (cursor + direction + queue.length) % queue.length
  const index = order ? order[next] : next
  reportAction({ type: 'song', song: queue[index], index })
}

function skipRoom(direction: 1 | -1, ended: boolean) {
  const room = useRoom.getState()
  if (!following(room)) return false
  if (ended && endTimer !== undefined) return true
  cancelAdvance()
  if (ended) endVersion = room.playVersion
  const known = room.queueIndex >= 0 && room.queue.length > 0
  if (known && (!ended || room.owner)) {
    advance(room, direction, ended)
    return true
  }
  // Let the host advance first. If it did not, select the next item from a fresh snapshot.
  const timer = window.setTimeout(
    async () => {
      await refreshRoom(true)
      if (timer !== endTimer) return
      endTimer = undefined
      const latest = useRoom.getState()
      if (
        !following(latest) ||
        latest.session !== room.session ||
        latest.playing?.id !== room.playing?.id ||
        (latest.queueIndex !== room.queueIndex && known) ||
        latest.playVersion !== room.playVersion
      )
        return
      if (
        ended &&
        (!latest.playingFlag ||
          (usePlayer.getState().playing && expectedPosition() < (latest.playing?.duration || Infinity) - 0.5))
      )
        return
      advance(latest, direction, ended)
    },
    ended && !room.owner ? 1200 : 0,
  )
  endTimer = timer
  return true
}

watchRoom((action, position) => {
  const room = useRoom.getState()
  if (!following(room)) return false
  cancelAdvance()
  reportAction(action, position)
  return true
}, skipRoom)

// Keep resolved metadata in both views without echoing it as a transport change.
usePlayer.subscribe((player, previous) => {
  if (player.tracks === previous.tracks) return
  const track = player.tracks[player.index]
  const unresolved = previous.tracks[previous.index]
  if (
    !canShare(track) ||
    !canShare(unresolved) ||
    unresolved.id !== track.id ||
    hasSongMid(unresolved) ||
    !hasSongMid(track)
  )
    return
  const room = useRoom.getState()
  const { playing, queue, queueIndex } = room
  if (!following(room) || !playing || hasSongMid(playing) || playing.id !== track.id) return
  const resolved = {
    ...track,
    songType: playing.songType,
    name: playing.name || track.name,
    duration: playing.duration || track.duration,
  }
  useRoom.setState({
    playing: resolved,
    ...(queue[queueIndex]?.id === track.id && { queue: queue.with(queueIndex, resolved) }),
  })
})

useRoom.subscribe((room, previous) => {
  if (room.joined !== previous.joined) window.roomActive?.(room.joined)
  if (room.playlist !== previous.playlist && room.joined && usePlayer.getState().panel !== 'room') {
    if (room.playlist?.phase === 'preview') usePlayer.setState({ notice: '歌單已配對，請開啟一起聽確認。' })
    if (room.playlist?.phase === 'failed') usePlayer.setState({ notice: room.playlist.message })
  }
  if (room.error && room.error !== previous.error && previous.joined && usePlayer.getState().panel !== 'room') {
    usePlayer.setState({ notice: room.error })
  } else if (
    room.matching !== previous.matching &&
    (room.matching || usePlayer.getState().notice === previous.matching)
  ) {
    usePlayer.setState({ notice: room.matching })
  }
  const active = following(room)
  const newSession = room.session !== previous.session
  if (!active || newSession) {
    if (following(previous)) {
      cancelAdvance()
      endVersion = undefined
      releaseRoomPlayback()
      if (localSettings) usePlayer.setState(localSettings)
      localSettings = undefined
    }
    if (!active) return
  }
  const entering = newSession || !following(previous)
  if (!entering && room.revision === previous.revision) return
  const player = usePlayer.getState()
  if (entering) localSettings = { mode: player.mode, shuffle: player.shuffle }
  if (entering || room.playMode !== previous.playMode) {
    usePlayer.setState({
      mode: room.playMode === '單曲循環' ? '單曲循環' : '列表循環',
      shuffle: room.playMode === '隨機播放',
    })
  }
  const { queue, playing } = room
  if (playing?.id !== previous.playing?.id || !room.playingFlag || room.offset < (playing?.duration || Infinity) - 1) {
    cancelAdvance()
    endVersion = undefined
  }
  let index = room.queueIndex
  let tracks = player.tracks
  if (
    entering ||
    queue !== previous.queue ||
    playing?.id !== previous.playing?.id ||
    playing?.mid !== previous.playing?.mid
  ) {
    tracks = queue
    if (playing && index < 0) {
      index = queue.length
      tracks = [...queue, playing]
    } else if (playing && (!queue[index].name || (!hasSongMid(queue[index]) && hasSongMid(playing)))) {
      tracks = queue.with(index, playing)
    }
  } else if (playing && index < 0) index = player.index
  // Some streams cannot seek to the final frame and never fire an ended event.
  if (
    room.playingFlag &&
    playing?.duration &&
    room.offset >= playing.duration &&
    room.queueIndex >= 0 &&
    endVersion !== room.playVersion
  ) {
    queueMicrotask(() => {
      if (room === useRoom.getState() && endVersion !== room.playVersion) skipRoom(1, true)
    })
  }
  followRoomTrack(tracks, index, { playing: room.playingFlag, position: expectedPosition })
})

window.addEventListener('online', () => void refreshRoom(true))
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) void refreshRoom(true)
})
