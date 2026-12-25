import { LyricPlayer, type LyricPlayerRef } from '@applemusic-like-lyrics/react'
import '@applemusic-like-lyrics/core/style.css'
import { useQuery } from '@tanstack/react-query'
import { Languages, Search } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { songKey } from '../catalog'
import { useText } from '../language'
import { configure, useMotion, usePreferences } from '../preferences'
import { displayLines, lyrics, type LyricChoice, type LyricSheet } from '../lyrics'
import LyricPicker from '../LyricPicker'
import { playbackPosition, seek, usePlayer, watchPlaybackTime } from '../player'
import { Feedback } from '../shared'

// Keep click-to-seek on the authored cue, not AMLL's 600 ms visual lead-in.
const timing = {
  tryAdvanceStartTime: false,
  resetLineTimestamps: false,
  syncMainAndBackgroundLines: false,
  cleanUnintentionalOverlaps: false,
}

function TimedLines({ sheet }: { sheet: LyricSheet }) {
  const player = useRef<LyricPlayerRef>(null)
  const rate = usePlayer((s) => s.rate)
  const pausedAt = usePlayer((s) => (s.playing ? null : s.position))
  const playing = pausedAt === null
  const tr = useText()
  const { translation, romanization, lyricBlur, lyricOffset, lyricAlign } = usePreferences()
  const reduced = useMotion((s) => s.reduced)
  const lines = useMemo(
    () => displayLines(sheet.lines, tr, rate, translation, romanization),
    [sheet.lines, tr, rate, translation, romanization],
  )
  // HTML media timeupdate can lag a syllable. Sample only while this view is playing.
  useEffect(() => {
    if (!playing) return
    return watchPlaybackTime((position, seeked) => {
      const time = Math.max(0, Math.round((position * 1000 + lyricOffset) / rate))
      player.current?.lyricPlayer?.setCurrentTime(time, seeked)
    })
  }, [playing, lyricOffset, rate, lines])
  return (
    <LyricPlayer
      ref={player}
      className="amll"
      lyricLines={lines}
      optimizeOptions={timing}
      currentTime={Math.max(0, Math.round(((pausedAt ?? playbackPosition()) * 1000 + lyricOffset) / rate))}
      playing={playing}
      isSeeking={!playing}
      enableBlur={lyricBlur && !reduced}
      enableScale={false}
      enableSpring={!reduced}
      alignPosition={lyricAlign / 100}
      onLyricLineClick={(event) => seek((event.line.getLine().startTime * rate - lyricOffset) / 1000)}
    />
  )
}

export default function SyncedLines({ tools }: { tools: HTMLElement | null }) {
  const track = usePlayer((s) => s.tracks[s.index])
  const [picking, setPicking] = useState(false)
  const originalOnly = usePreferences((s) => s.qqLyricsOnly)
  const id = songKey(track)
  const { data, error, refetch } = useQuery({
    queryKey: originalOnly ? ['lyrics', id, 'original'] : ['lyrics', id],
    queryFn: async ({ client, signal, queryKey }) => {
      const key = ['lyric-choice', id]
      const choice = originalOnly ? 'original' : client.getQueryData<LyricChoice>(key)
      if (typeof choice !== 'number') {
        return lyrics(track, signal, choice, (original) => {
          // Keep the preview across view changes, but retry matching if the request was interrupted.
          if (!client.getQueryData(queryKey)) client.setQueryData(queryKey, original, { updatedAt: 0 })
        })
      }
      // A previously selected version can disappear while its sheet is evicted.
      try {
        return await lyrics(track, signal, choice)
      } catch {
        signal.throwIfAborted()
        client.removeQueries({ queryKey: key })
        return lyrics(track, signal, track.local ? 'auto' : 'original')
      }
    },
    networkMode: 'always',
    staleTime: (q) => (track.local || (q.state.data && q.state.data.choice !== 'auto') ? 'static' : 30 * 60_000),
  })
  const tr = useText()
  const translation = usePreferences((s) => s.translation)
  const lyricSize = usePreferences((s) => s.lyricSize)
  const hasTranslation = useMemo(() => data?.lines.some((line) => line.translatedLyric), [data])
  return (
    <div className="synced" style={{ '--lyric-scale': lyricSize / 100 } as CSSProperties}>
      {!data ? (
        error && <Feedback error={error} retry={refetch} />
      ) : data.lines.length ? (
        <TimedLines sheet={data} />
      ) : (
        <p className="plain">{tr(data.plain || '這首歌曲沒有歌詞')}</p>
      )}
      {tools &&
        createPortal(
          <>
            {!originalOnly && (
              <button title={tr('搜尋歌詞')} aria-haspopup="dialog" onClick={() => setPicking(true)}>
                <Search size={16} />
              </button>
            )}
            {hasTranslation && (
              <button
                title={tr('翻譯')}
                aria-pressed={translation}
                onClick={() => configure({ translation: !translation })}
              >
                <Languages size={18} />
              </button>
            )}
          </>,
          tools,
        )}
      {!originalOnly && picking && <LyricPicker track={track} sheet={data} close={() => setPicking(false)} />}
    </div>
  )
}
