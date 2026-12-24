import { LyricPlayer, type LyricPlayerRef } from '@applemusic-like-lyrics/react'
import '@applemusic-like-lyrics/core/style.css'
import { useQuery } from '@tanstack/react-query'
import { Languages, Search } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useText } from '../language'
import { configure, useMotion, usePreferences } from '../preferences'
import { displayLines, lyrics, type LyricChoice, type LyricSheet } from '../lyrics'
import LyricPicker from '../LyricPicker'
import { playbackPosition, seek, usePlayer, watchPlaybackTime } from '../player'
import { Feedback } from '../shared'

// Keep click-to-seek on the authored cue, not AMLL's 600 ms visual lead-in.
const timing = { tryAdvanceStartTime: false, resetLineTimestamps: false }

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
  }, [playing, lyricOffset, rate])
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
      bottomLine={
        sheet.authors && (
          <span className="lyric-credits">
            {tr('歌詞製作')} · {sheet.authors}
          </span>
        )
      }
    />
  )
}

export default function SyncedLines() {
  const track = usePlayer((s) => s.tracks[s.index])
  const [picking, setPicking] = useState(false)
  const { data, error, refetch } = useQuery({
    queryKey: ['lyrics', track.mid],
    queryFn: ({ client, signal }) =>
      lyrics(track, signal, client.getQueryData<LyricChoice>(['lyric-choice', track.mid])),
    networkMode: 'always',
    staleTime: (q) => (track.local || (q.state.data && q.state.data.choice !== 'auto') ? 'static' : 30 * 60_000),
  })
  const tr = useText()
  const translation = usePreferences((s) => s.translation)
  const lyricSize = usePreferences((s) => s.lyricSize)
  const hasTranslation = useMemo(() => data?.lines.some((line) => line.translatedLyric), [data])
  const timed = useMemo(() => data?.lines.some((line) => line.words.length > 1), [data])
  return (
    <div className="synced" style={{ '--lyric-scale': lyricSize / 100 } as CSSProperties}>
      {!data ? (
        <Feedback error={error} retry={refetch} />
      ) : data.lines.length ? (
        <TimedLines sheet={data} />
      ) : (
        <p className="plain">{tr(data.plain || '這首歌曲沒有歌詞')}</p>
      )}
      <div className="lyric-tools">
        <button title={tr('搜尋歌詞')} aria-haspopup="dialog" onClick={() => setPicking(true)}>
          <Search size={16} />
          {data?.lines.length ? `${tr(data.source)} · ${tr(timed ? '逐字' : '逐行')}` : tr('搜尋歌詞')}
        </button>
        {hasTranslation && (
          <button
            title={tr('翻譯')}
            aria-pressed={translation}
            onClick={() => configure({ translation: !translation })}
          >
            <Languages size={18} />
          </button>
        )}
      </div>
      {picking && <LyricPicker track={track} sheet={data} close={() => setPicking(false)} />}
    </div>
  )
}
