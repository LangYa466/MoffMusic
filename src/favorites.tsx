import { useMutation, useMutationState, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, LoaderCircle, Music2, Plus, RefreshCw, X } from 'lucide-react'
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { LoginButton, openLogin, profileId, useAccount, useLikes, usePlaylists, type AccountStatus } from './accounts'
import { ActionPopover } from './ActionPopover'
import {
  api,
  favoriteRequest,
  LoginRequired,
  songKey,
  sources,
  time,
  type Playlist,
  type Song,
  type Source,
} from './catalog'
import { Glyph, PlatformMark } from './icons'
import { useText } from './language'
import { useLocalLikes } from './local-likes'
import { usePlayer } from './player'
import { matchTrack } from './room-match'

export function heartPlaylistName(name: string, source: Source) {
  return `${name ? `${name}的` : '我的'}紅心歌單（${sources[source]}）`
}

type Destination = { track: Song; source: Source; accountId: string } & (
  { playlist: Pick<Playlist, 'id' | 'name' | 'source'> } | { liked: boolean } | { newName: string; source: 'qq' }
)

async function save(input: Exclude<Destination, { newName: string }>) {
  const { track, source } = input
  if ('playlist' in input) {
    const { playlist } = input
    if ((playlist.source ?? 'qq') !== source) throw new Error('歌曲來源與歌單不符，請重新選擇。')
    const result =
      source === 'netease'
        ? await api('/netease/playlist/tracks', {}, { id: track.id, playlistId: Number(playlist.id) })
        : await api('/user/playlist/tracks', {}, { tid: playlist.id, op: 'add', songs: [{ id: track.id, type: 0 }] })
    if (
      result.code !== 200 ||
      result.added === false ||
      (result.changed === false && result.verification?.status !== 'present')
    ) {
      throw new Error('無法確認是否加入成功，請重新整理歌單。')
    }
    return result.changed === false ? `「${playlist.name}」已包含這首歌` : `已加入「${playlist.name}」`
  }
  const request = favoriteRequest(track, input.liked)
  const result =
    source === 'netease'
      ? await api('/netease/like', {}, { id: track.id, liked: request.liked })
      : await api('/user/song/like', {}, request)
  if (result.liked !== request.liked) throw new Error('未能確認收藏狀態。')
  return input.liked ? `已加入${sources[source]}紅心歌單` : `已從${sources[source]}紅心歌單移除`
}

type FavoritesState = {
  transfer: (track: Song) => void
  local: Set<string>
  hearts: Set<string>
  pending: Set<string>
  save: (input: Destination) => void
}
const Favorites = createContext<FavoritesState | null>(null)

export function FavoritesProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient()
  const [original, transfer] = useState<Song>()
  const qq = useLikes('qq')
  const netease = useLikes('netease')
  const items = useLocalLikes((s) => s.items)
  const local = useMemo(() => new Set(items.map(songKey)), [items])
  const hearts = useMemo(() => {
    const keys = new Set<string>()
    for (const tracks of [qq.data, netease.data]) if (tracks) for (const track of tracks) keys.add(songKey(track))
    return keys
  }, [qq.data, netease.data])
  const saving = useMutationState({
    filters: { mutationKey: ['favorite'], status: 'pending' },
    select: (m) => m.state.variables as Destination,
  })
  const pending = useMemo(() => new Set(saving.map(({ track }) => songKey(track))), [saving])
  function current({ source, accountId }: Destination) {
    return profileId(client.getQueryData<AccountStatus>(['account', source])?.profile) === accountId
  }
  const mutation = useMutation({
    mutationKey: ['favorite'],
    networkMode: 'always',
    mutationFn: async (input: Destination) => {
      if (!current(input)) throw new Error('帳號已變更，請重新選擇歌單。')
      if (input.track.local || (input.track.source ?? 'qq') !== input.source) {
        throw new Error('歌曲來源與歌單不符，請重新選擇。')
      }
      if ('newName' in input) {
        const { track, newName } = input
        favoriteRequest(track, true)
        const list = await api('/user/playlist/create', {}, { name: newName }).catch((error) => {
          if (error instanceof TypeError || error.name === 'TimeoutError') {
            throw new Error('連線中斷，請先重新整理歌單，確認是否已建立。')
          }
          throw error
        })
        if (!current(input)) throw new Error('帳號已變更，未加入歌曲。')
        if (!list.verified || !Number.isSafeInteger(list.tid) || list.tid <= 0) {
          throw new Error('無法確認歌單是否已建立，請重新整理歌單。')
        }
        const playlist = { id: String(list.tid), name: list.name || newName }
        try {
          return await save({ ...input, playlist })
        } catch (error) {
          if (error instanceof LoginRequired) throw error
          throw new Error(`已建立「${playlist.name}」，請打開歌單確認歌曲是否已加入。`)
        }
      }
      return save(input)
    },
    onSuccess: async (notice, input) => {
      if (!current(input)) return
      const { track, source, accountId } = input
      if (!('liked' in input)) {
        void client.invalidateQueries({ queryKey: ['library', source, accountId] })
        if ('playlist' in input) void client.invalidateQueries({ queryKey: ['own', source, input.playlist.id] })
      } else {
        const key = ['likes', source, accountId]
        await client.cancelQueries({ queryKey: key })
        if (!current(input)) return
        client.setQueryData<Song[]>(key, (tracks) => {
          if (!tracks) return undefined
          const remaining = tracks.filter((item) => songKey(item) !== songKey(track))
          return input.liked ? [track, ...remaining] : remaining
        })
      }
      usePlayer.setState({ notice })
    },
    onError: (error, input) => {
      if (!current(input)) return
      if (error instanceof LoginRequired) {
        void client.invalidateQueries({ queryKey: ['account', input.source] })
        openLogin(error.source)
      } else usePlayer.setState({ notice: error.message })
      void client.invalidateQueries({
        queryKey: ['liked' in input ? 'likes' : 'library', input.source, input.accountId],
      })
    },
  })
  return (
    <Favorites.Provider value={{ local, hearts, pending, transfer, save: mutation.mutate }}>
      {children}
      {original && <Transfer original={original} close={() => transfer(undefined)} />}
    </Favorites.Provider>
  )
}

export function TransferAction({ track }: { track: Song }) {
  const tr = useText()
  const { transfer } = useContext(Favorites)!
  if (track.local || !track.mid) return null
  const target = track.source === 'netease' ? 'qq' : 'netease'
  return (
    <button role="menuitem" aria-haspopup="dialog" onClick={() => transfer(track)}>
      <PlatformMark source={target} size={17} />
      {tr(`加入 ${sources[target]} 歌單`)}
    </button>
  )
}

function Transfer({ original, close }: { original: Song; close: () => void }) {
  const tr = useText()
  const ref = useRef<HTMLDialogElement>(null)
  const source = original.source === 'netease' ? 'qq' : 'netease'
  const account = useAccount(source)
  const match = useQuery({
    queryKey: [
      'match',
      songKey(original),
      source,
      original.name,
      original.subtitle,
      original.duration,
      original.isrc,
      original.album.name,
      original.artists,
    ],
    enabled: !!account.id,
    queryFn: async ({ signal }) => (await matchTrack(original, source, signal)) ?? null,
  })
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  const result = match.data
  return (
    <dialog ref={ref} className="like-menu transfer" aria-labelledby="transfer-title" onCancel={close}>
      <header>
        <PlatformMark source={source} size={18} />
        <strong id="transfer-title">{tr(`加入 ${sources[source]} 歌單`)}</strong>
        <button title={tr('關閉')} onClick={close}>
          <X size={18} />
        </button>
      </header>
      {!account.id ? (
        <button
          onClick={() => {
            close()
            openLogin(source)
          }}
        >
          {tr(`登入 ${sources[source]}`)}
        </button>
      ) : result ? (
        <>
          <p role="status">
            {tr(
              `配對版本：${result.name} · ${result.artists.map((a) => a.name).join('、')} · ${time(result.duration)}`,
            )}
          </p>
          <Playlists key={account.id} accountId={account.id} source={source} track={result} close={close} addOnly />
        </>
      ) : (
        <>
          <p role="status">
            {tr(
              match.isError
                ? '配對失敗，請稍後重試。'
                : match.isFetching
                  ? '正在比對…'
                  : '找不到相符的錄音版本，未變更歌單。',
            )}
          </p>
          {!match.isFetching && <button onClick={() => match.refetch()}>{tr('再試一次')}</button>}
        </>
      )}
    </dialog>
  )
}

export function Like({ track }: { track: Song }) {
  const tr = useText()
  const favorites = useContext(Favorites)!
  if (track.local || !track.mid) return null
  const key = songKey(track)
  const liked = favorites.local.has(key) || favorites.hearts.has(key)
  const saving = favorites.pending.has(key)
  const label = tr(saving ? '正在儲存收藏' : liked ? '管理收藏' : '收藏至歌單')
  return (
    <ActionPopover
      key={key}
      trigger={{
        title: label,
        'aria-label': label,
        'aria-busy': saving,
        className: liked ? 'favorite liked' : 'favorite',
        disabled: saving,
        children: saving ? (
          <LoaderCircle className="busy-icon" size={18} />
        ) : (
          <Glyph name="favorite" size={18} filled={liked} />
        ),
      }}
      label={tr('選擇收藏目的地')}
      className="song-actions like-menu"
    >
      {(close) => <Destinations track={track} close={close} />}
    </ActionPopover>
  )
}

function Destinations({ track, close }: { track: Song; close: () => void }) {
  const tr = useText()
  const favorites = useContext(Favorites)!
  const source = track.source ?? 'qq'
  const account = useAccount(source)
  const liked = favorites.local.has(songKey(track))
  return (
    <>
      <button
        aria-pressed={liked}
        onClick={() => {
          const saved = useLocalLikes.getState().toggle(track)
          usePlayer.setState({
            notice: !saved ? '無法儲存收藏，請檢查本機儲存空間。' : liked ? '已從本機收藏移除' : '已加入本機收藏',
          })
          close()
        }}
      >
        <Glyph name="favorite" size={17} filled={liked} />
        <span>{tr('本機收藏')}</span>
        {liked && <Check size={16} />}
      </button>
      <div className="favorite-source">
        <PlatformMark source={source} size={16} />
        {tr(sources[source])}
      </div>
      {account.id ? (
        <Playlists key={account.id} track={track} source={source} accountId={account.id} close={close} />
      ) : (
        <div className="destination-login">
          <LoginButton source={source} />
        </div>
      )}
    </>
  )
}

function Playlists({
  track,
  source,
  accountId,
  close,
  addOnly = false,
}: {
  track: Song
  source: Source
  accountId: string
  close: () => void
  addOnly?: boolean
}) {
  const tr = useText()
  const playlists = usePlaylists(source)
  const likes = useLikes(source)
  const [draft, setDraft] = useState<string | null>(null)
  const favorites = useContext(Favorites)!
  const key = songKey(track)
  const liked = favorites.hearts.has(key)
  const saving = favorites.pending.has(key)
  const target = { track, source, accountId }
  const created = playlists.data?.filter((list) => (list.source ?? 'qq') === source && (list.writable ?? list.own))
  if (source === 'qq' && draft !== null) {
    const name = draft.trim()
    const characters = Array.from(name)
    const tooLong = characters.length > 20
    const control = characters.some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)
    const invalid = !name || tooLong || control || saving
    return (
      <form
        className="playlist-create"
        onSubmit={(event) => {
          event.preventDefault()
          if (invalid) return
          favorites.save({ ...target, source, newName: name })
          close()
        }}
      >
        <input
          autoFocus
          aria-label={tr('QQ 音樂歌單名稱')}
          placeholder={tr('歌單名稱（最多 20 字）')}
          value={draft}
          aria-invalid={tooLong || control}
          onChange={(event) => setDraft(event.target.value)}
        />
        {tooLong && <p role="alert">{tr('歌單名稱最多 20 字。')}</p>}
        {control && <p role="alert">{tr('歌單名稱不能含控制字元。')}</p>}
        <div className="playlist-tools">
          <button type="button" onClick={() => setDraft(null)}>
            {tr('取消')}
          </button>
          <button className="accent" disabled={invalid}>
            {tr('建立並加入')}
          </button>
        </div>
      </form>
    )
  }
  return (
    <>
      <div className="dest-list">
        {likes.isError ? (
          <button onClick={() => likes.refetch()}>{tr('重新載入紅心歌單')}</button>
        ) : (
          <button
            disabled={!likes.data || saving || (addOnly && liked)}
            aria-pressed={liked}
            onClick={() => {
              favorites.save({ ...target, liked: !liked })
              close()
            }}
          >
            <Glyph name="favorite" size={17} filled={liked} />
            <span>{tr(likes.isPending ? '正在載入紅心歌單…' : addOnly && liked ? '已在紅心歌單' : '紅心歌單')}</span>
            {liked && <Check size={16} />}
          </button>
        )}
        {created?.map((list) => (
          <button
            key={list.id}
            title={tr(list.name)}
            disabled={saving}
            onClick={() => {
              favorites.save({ ...target, playlist: list })
              close()
            }}
          >
            <Music2 size={17} />
            <span>{tr(list.name)}</span>
            {list.count != null && <small>{list.count}</small>}
          </button>
        ))}
        {playlists.isFetching ? (
          <p role="status">{tr('正在載入歌單…')}</p>
        ) : playlists.isError ? (
          <p role="alert">{tr('無法取得歌單，請重新整理。')}</p>
        ) : (
          created?.length === 0 && <p>{tr('還沒有可加入的自建歌單。')}</p>
        )}
      </div>
      <div className="playlist-tools">
        {source === 'qq' && (
          <button onClick={() => setDraft('')} disabled={saving}>
            <Plus size={16} />
            {tr('新增歌單')}
          </button>
        )}
        <button disabled={playlists.isFetching} onClick={() => playlists.refetch()}>
          <RefreshCw size={15} />
          {tr('重新整理歌單')}
        </button>
      </div>
    </>
  )
}
