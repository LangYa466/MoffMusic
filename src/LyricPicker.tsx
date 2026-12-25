import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Search, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api, songKey, sources, type Song } from './catalog'
import { useText } from './language'
import { lyrics, type LyricChoice, type LyricSheet } from './lyrics'
import { Feedback } from './shared'

type Match = { id: number; title: string; artists: string; album: string; authors: string }

export default function LyricPicker({ track, sheet, close }: { track: Song; sheet?: LyricSheet; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const pending = useRef<AbortController | null>(null)
  const cache = useQueryClient()
  const tr = useText()
  const [input, setInput] = useState(track.name.slice(0, 128))
  const [keyword, setKeyword] = useState('')
  const [selecting, setSelecting] = useState<LyricChoice>()
  const [error, setError] = useState('')
  const source = track.local ? 'local' : (track.source ?? 'qq')
  const matches = useInfiniteQuery({
    queryKey: ['lyric-search', source, keyword],
    initialPageParam: 1,
    enabled: !!keyword,
    networkMode: 'always',
    queryFn: async ({ pageParam, signal }): Promise<{ items: Match[]; more: boolean }> => {
      const { items, more } = await api('/lyrics/search', { q: keyword, page: pageParam, source }, undefined, signal)
      return { items, more }
    },
    getNextPageParam: (last, pages) => (last.more ? pages.length + 1 : undefined),
  })
  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    element.querySelector('input')?.select()
    return () => {
      pending.current?.abort()
      element.close()
    }
  }, [])

  async function select(choice: LyricChoice) {
    if (pending.current) return
    if (choice === sheet?.choice && !autoMatch) return close()
    const request = new AbortController()
    pending.current = request
    setSelecting(choice)
    setError('')
    const key = songKey(track)
    const queryKey = ['lyrics', key]
    const selection = ['lyric-choice', key]
    try {
      if (choice === 'auto') {
        cache.removeQueries({ queryKey: selection })
        void cache.resetQueries({ queryKey, exact: true })
        close()
        return
      }
      const next =
        choice === 'original' && sheet?.source === sources[track.source ?? 'qq']
          ? { ...sheet, choice }
          : await lyrics(track, request.signal, choice)
      if (request.signal.aborted) return
      await cache.cancelQueries({ queryKey, exact: true })
      if (request.signal.aborted) return
      cache.setQueryData(selection, choice)
      cache.setQueryData(queryKey, next)
      close()
    } catch (cause) {
      if (!request.signal.aborted) setError(cause instanceof Error ? cause.message : '無法載入歌詞，請再試一次。')
    } finally {
      pending.current = null
      if (!request.signal.aborted) setSelecting(undefined)
    }
  }
  const original = track.local ? '使用本機歌詞' : `使用 ${sources[track.source ?? 'qq']}歌詞`
  const autoMatch = !track.local
  const busy = selecting !== undefined
  return createPortal(
    <dialog
      className="lyric-picker"
      aria-label={tr('選擇歌詞')}
      ref={dialog}
      onCancel={(event) => {
        event.stopPropagation()
        close()
      }}
    >
      <header>
        <h2>{tr('選擇歌詞')}</h2>
        <button title={tr('關閉')} onClick={close}>
          <X size={20} />
        </button>
      </header>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          const term = input.trim()
          if (!term || busy) return
          setError('')
          if (term === keyword) void matches.refetch()
          else setKeyword(term)
        }}
      >
        <label className="search">
          <Search size={16} />
          <input
            aria-label={tr('搜尋 AMLL 歌詞')}
            placeholder={tr('歌名、歌手或歌詞')}
            type="search"
            value={input}
            maxLength={128}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
              // Search fields otherwise consume the first Escape to clear their value.
              event.preventDefault()
              close()
            }}
          />
        </label>
        <button className="accent" disabled={busy || !input.trim()}>
          {tr('搜尋')}
        </button>
      </form>
      {!keyword && (
        <p>
          {tr(
            source === 'local'
              ? '搜尋 AMLL 歌詞庫，選擇符合本機錄音的版本。'
              : `僅列出 AMLL 歌詞庫中有對應 ${sources[source]}歌曲的版本。`,
          )}
        </p>
      )}
      {!keyword && sheet?.authors && (
        <p>
          {tr('歌詞製作')} · {sheet.authors}
        </p>
      )}
      {keyword && (
        <div className="lyric-results" key={keyword} aria-busy={matches.isFetching}>
          {matches.data?.pages.map((page) =>
            page.items.map((item) => (
              <button
                type="button"
                key={item.id}
                aria-pressed={sheet?.choice === item.id}
                disabled={busy}
                onClick={() => select(item.id)}
              >
                <span>
                  <strong>{tr(item.title || '未命名歌曲')}</strong>
                  <small>{tr([item.artists, item.album].filter(Boolean).join(' · '))}</small>
                  {item.authors && (
                    <small>
                      {tr('製作')} · {item.authors}
                    </small>
                  )}
                </span>
                {sheet?.choice === item.id && <Check size={18} />}
              </button>
            )),
          )}
          {matches.data?.pages.every((page) => !page.items.length) && !matches.hasNextPage && (
            <p role="status">{tr('查無歌詞，請縮短歌名或改搜歌手。')}</p>
          )}
          {matches.isPending || matches.isError ? (
            <Feedback
              error={matches.error}
              retry={() => (matches.isFetchNextPageError ? matches.fetchNextPage() : matches.refetch())}
            />
          ) : (
            matches.hasNextPage && (
              <button className="more" disabled={matches.isFetching || busy} onClick={() => matches.fetchNextPage()}>
                {tr(matches.isFetching ? '載入中…' : '載入更多')}
              </button>
            )
          )}
        </div>
      )}
      {error && <p role="alert">{tr(error)}</p>}
      {busy && <p role="status">{tr('載入歌詞中…')}</p>}
      <div className="lyric-defaults">
        <button onClick={() => select('auto')} disabled={busy} aria-pressed={sheet?.choice === 'auto'}>
          {tr(autoMatch ? '自動選擇' : original)}
        </button>
        {autoMatch && (
          <button onClick={() => select('original')} disabled={busy} aria-pressed={sheet?.choice === 'original'}>
            {tr(original)}
          </button>
        )}
      </div>
    </dialog>,
    document.body,
  )
}
