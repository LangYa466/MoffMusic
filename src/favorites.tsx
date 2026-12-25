import { useMutation, useMutationState, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, LoaderCircle, Music2, Search } from 'lucide-react'
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react'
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
import { platforms } from './source'

export function heartPlaylistName(name: string, source: Source) {
  return `${name ? `${name}的` : '我的'}紅心歌單（${sources[source]}）`
}

type Destination = { track: Song; original: Song; source: Source; accountId: string } & (
  { playlist: Playlist } | { liked: boolean }
)

async function save(input: Destination) {
  const { track, source } = input
  if ((track.source ?? 'qq') !== source) throw new Error('歌曲來源與歌單不符，請重新選擇。')
  if ('playlist' in input) {
    const { playlist } = input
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
  local: Set<string>
  hearts: Set<string>
  pending: Set<string>
  save: (input: Destination) => void
}
const Favorites = createContext<FavoritesState | null>(null)

export function FavoritesProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient()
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
  const pending = useMemo(
    () => new Set(saving.flatMap(({ original, track }) => [songKey(original), songKey(track)])),
    [saving],
  )
  function current({ source, accountId }: Destination) {
    return profileId(client.getQueryData<AccountStatus>(['account', source])?.profile) === accountId
  }
  const mutation = useMutation({
    mutationKey: ['favorite'],
    networkMode: 'always',
    mutationFn: (input: Destination) => {
      if (!current(input)) throw new Error('帳號已變更，請重新選擇歌單。')
      return save(input)
    },
    onSuccess: async (notice, input) => {
      if (!current(input)) return
      const { track, source, accountId } = input
      if ('playlist' in input) {
        void client.invalidateQueries({ queryKey: ['library', source, accountId] })
        void client.invalidateQueries({ queryKey: ['own', source, input.playlist.id] })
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
      void client.invalidateQueries({ queryKey: ['likes', input.source, input.accountId] })
    },
  })
  return <Favorites.Provider value={{ local, hearts, pending, save: mutation.mutate }}>{children}</Favorites.Provider>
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
  const [source, setSource] = useState<Source>(track.source ?? 'qq')
  const liked = favorites.local.has(songKey(track))
  return (
    <>
      <button
        aria-pressed={liked}
        onClick={() => {
          const saved = useLocalLikes.getState().toggle(track)
          usePlayer.setState({
            notice: !saved ? '無法儲存收藏，請檢查本機儲存空間。' : liked ? '已從「我喜歡」移除' : '已加入「我喜歡」',
          })
          close()
        }}
      >
        <Glyph name="favorite" size={17} filled={liked} />
        <span>{tr('資料庫（我喜歡）')}</span>
        {liked && <Check size={16} />}
      </button>
      <div className="destinations" role="group" aria-label={tr('收藏平台')}>
        {platforms.map((platform) => (
          <button
            key={platform}
            aria-pressed={platform === source}
            onPointerEnter={(event) => {
              if (event.pointerType === 'mouse') setSource(platform)
            }}
            onClick={() => setSource(platform)}
          >
            <PlatformMark source={platform} size={16} />
            {tr(sources[platform])}
          </button>
        ))}
      </div>
      <Playlists key={source} original={track} source={source} close={close} />
    </>
  )
}

function Playlists({ original, source, close }: { original: Song; source: Source; close: () => void }) {
  const tr = useText()
  const account = useAccount(source)
  const playlists = usePlaylists(source)
  const likes = useLikes(source)
  const favorites = useContext(Favorites)!
  const crossPlatform = (original.source ?? 'qq') !== source
  // Don't send track metadata to another platform just because the pointer passed over its name.
  const match = useQuery({
    queryKey: [
      'match',
      songKey(original),
      source,
      original.name,
      original.subtitle,
      original.duration,
      original.album.name,
      original.artists.map((artist) => artist.name),
    ],
    enabled: false,
    queryFn: async ({ signal }) => (await matchTrack(original, source, signal)) ?? null,
  })
  if (!account.data)
    return (
      <div className="destination-login">
        <LoginButton source={source} />
      </div>
    )
  const track = crossPlatform ? match.data : original
  if (!track)
    return (
      <>
        <p role="status">
          {tr(
            match.isError
              ? '配對失敗，請稍後重試。'
              : match.data === null
                ? '找不到相符的錄音版本，未變更歌單。'
                : `將以歌名和歌手在${sources[source]}搜尋對應版本。`,
          )}
        </p>
        <button disabled={match.isFetching} onClick={() => match.refetch()}>
          <Search size={16} />
          {tr(match.isFetching ? '正在比對…' : '搜尋對應版本')}
        </button>
      </>
    )
  const key = songKey(track)
  const liked = favorites.hearts.has(key)
  const saving = favorites.pending.has(key)
  const target = { track, source, original, accountId: account.id! }
  const created = playlists.data?.filter((list) => list.writable ?? list.own)
  return (
    <>
      {crossPlatform && (
        <p role="status">
          {tr(`配對版本：${track.name} · ${track.artists.map((a) => a.name).join('、')} · ${time(track.duration)}`)}
        </p>
      )}
      <div className="dest-list">
        {likes.isError ? (
          <button onClick={() => likes.refetch()}>{tr('重新載入紅心歌單')}</button>
        ) : (
          <button
            disabled={!likes.data || saving}
            aria-pressed={liked}
            onClick={() => {
              favorites.save({ ...target, liked: !liked })
              close()
            }}
          >
            <Glyph name="favorite" size={17} filled={liked} />
            <span>{tr(likes.isPending ? '正在載入紅心歌單…' : '紅心歌單')}</span>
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
        {playlists.isLoading && <p role="status">{tr('正在載入歌單…')}</p>}
        {playlists.isError && <button onClick={() => playlists.refetch()}>{tr('重新載入歌單')}</button>}
        {created?.length === 0 && <p>{tr('還沒有可加入的自建歌單。')}</p>}
      </div>
    </>
  )
}
