import { FolderOpen, Trash2 } from 'lucide-react'
import { parseBlob, selectCover } from 'music-metadata'
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import type { Song } from '../catalog'
import { enableAudio, play, usePlayer } from '../player'
import { useText } from '../language'
import { TrackSection } from '../shared'

const basename = (file: File) => file.name.replace(/\.[^.]+$/, '')

async function readSong(file: File, sidecar?: File): Promise<Song> {
  const { common, format } = await parseBlob(file)
  const lyric = (await sidecar?.text()) || common.lyrics?.[0]?.text || ''
  const pic = selectCover(common.picture)
  const cover = pic ? URL.createObjectURL(new Blob([new Uint8Array(pic.data)], { type: pic.format })) : ''
  const src = URL.createObjectURL(file)
  return {
    mid: src,
    id: 0,
    name: common.title || basename(file),
    artists: [{ mid: '', name: common.artist || '未知歌手' }],
    album: { cover, mid: '', name: common.album || '本機音樂', artist: common.artist || '' },
    subtitle: '',
    duration: format.duration || 0,
    published: common.date || '',
    local: { src, lyric },
  }
}

export default function LocalMusic() {
  const tr = useText()
  const files = usePlayer((s) => s.files)
  const cache = useQueryClient()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  async function openFiles(selected: File[]) {
    const sidecars = new Map(selected.filter((f) => /\.lrc$/i.test(f.name)).map((f) => [basename(f), f]))
    const media = selected.filter((f) => f.type.startsWith('audio/') || /\.(mp3|flac|wav|ogg|m4a)$/i.test(f.name))
    if (!media.length) return setMessage('請選擇音樂檔，可同時選取同名的 LRC 歌詞。')
    enableAudio()
    setBusy(true)
    setMessage('')
    const imported: Song[] = []
    const failed: string[] = []
    for (const file of media) {
      try {
        imported.push(await readSong(file, sidecars.get(basename(file))))
      } catch (error) {
        failed.push(
          `${file.name}：${error instanceof DOMException && error.name === 'NotReadableError' ? '檔案無法讀取' : '音訊檔損毀或格式不支援'}`,
        )
      }
    }
    if (imported.length) {
      usePlayer.setState((s) => ({ files: [...s.files, ...imported] }))
      void play(imported)
    }
    if (failed.length) setMessage('無法讀取：\n' + failed.join('\n'))
    setBusy(false)
  }
  function clearFiles() {
    const { tracks, index } = usePlayer.getState()
    const remote = tracks.filter((t) => !t.local)
    if (tracks[index]?.local) void play(remote, remote.length ? 0 : -1, [], false)
    else {
      const before = tracks.slice(0, index).filter((t) => t.local).length
      usePlayer.setState({ tracks: remote, index: index - before, history: [] })
    }
    for (const file of files) {
      URL.revokeObjectURL(file.mid)
      if (file.album.cover) URL.revokeObjectURL(file.album.cover)
      cache.removeQueries({ queryKey: ['lyrics', file.mid] })
    }
    usePlayer.setState({ files: [] })
    setMessage('')
  }
  return (
    <>
      <h1>{tr('本機音樂')}</h1>
      <div className="line">
        <label className="accent">
          <FolderOpen size={18} />
          {tr(busy ? '讀取中…' : '開啟音樂檔')}
          <input
            type="file"
            disabled={busy}
            accept="audio/*,.lrc,.flac,.m4a"
            multiple
            onChange={(e) => {
              const selected = Array.from(e.target.files || [])
              e.target.value = ''
              if (selected.length) void openFiles(selected)
            }}
          />
        </label>
        {!!files.length && (
          <button disabled={busy} onClick={clearFiles}>
            <Trash2 size={16} />
            {tr('清空本機清單')}
          </button>
        )}
      </div>
      <p>{tr('可同時選取同名的 LRC 歌詞。檔案只在這個分頁使用，不會上傳或刪除原檔。')}</p>
      {message && <p role="alert">{tr(message)}</p>}
      {!!files.length && <TrackSection tracks={files} />}
    </>
  )
}
