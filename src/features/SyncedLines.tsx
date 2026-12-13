import { LyricPlayer } from '@applemusic-like-lyrics/react'
import '@applemusic-like-lyrics/core/style.css'
import { useQuery } from '@tanstack/react-query'
import { Languages } from 'lucide-react'
import { useMemo, type CSSProperties } from 'react'
import { useText } from '../language'
import { configure, useMotion, usePreferences } from '../preferences'
import { lyrics } from '../lyrics'
import { seek, usePlayer } from '../player'
import { Feedback } from '../shared'

export default function SyncedLines() {
  const track = usePlayer((s) => s.tracks[s.index])
  const q = useQuery({
    queryKey: ['lyrics', track.mid],
    queryFn: ({ signal }) => lyrics(track, signal),
    staleTime: Infinity,
  })
  const position = usePlayer((s) => s.position)
  const playing = usePlayer((s) => s.playing)
  const tr = useText()
  const { translation, lyricBlur, lyricSize, lyricOffset, lyricAlign } = usePreferences()
  const lines = useMemo(
    () =>
      q.data?.lines.map((line) => ({
        ...line,
        words: line.words.map((word) => ({ ...word, word: tr(word.word) })),
        translatedLyric: translation ? tr(line.translatedLyric) : '',
      })),
    [q.data, translation, tr],
  )
  const hasTranslation = useMemo(() => q.data?.lines.some((line) => line.translatedLyric), [q.data])
  const reduced = useMotion((s) => s.reduced)
  if (!q.data) return <Feedback error={q.error} retry={q.refetch} />
  const style = { '--lyric-scale': lyricSize / 100 } as CSSProperties
  if (!q.data.lines.length)
    return (
      <p style={style} className="plain">
        {tr(q.data.plain || '這首歌曲沒有歌詞')}
      </p>
    )
  return (
    <div className="synced" style={style}>
      <LyricPlayer
        className="amll"
        lyricLines={lines}
        currentTime={Math.max(0, Math.round(position * 1000) + lyricOffset)}
        playing={playing}
        enableBlur={lyricBlur && !reduced}
        enableScale={false}
        enableSpring={!reduced}
        alignPosition={lyricAlign / 100}
        onLyricLineClick={(event) => seek((event.line.getLine().startTime - lyricOffset) / 1000)}
      />
      {hasTranslation && (
        <button title={tr('翻譯')} aria-pressed={translation} onClick={() => configure({ translation: !translation })}>
          <Languages />
        </button>
      )}
    </div>
  )
}
