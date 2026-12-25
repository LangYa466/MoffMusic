import { useQuery } from '@tanstack/react-query'
import { ChevronRight, CircleUserRound } from 'lucide-react'
import { useRef, useState } from 'react'
import { ActionPopover } from './ActionPopover'
import { api, image, LoginRequired, sources, type Source } from './catalog'
import { PlatformMark } from './icons'
import { useText } from './language'
import { library, personal } from './music'
import { usePlayer } from './player'
import { useLoginTarget } from './source'

type Profile = {
  str_musicid?: string
  musicid?: number
  nickname?: string
  nick?: string
  userId?: number
  avatarUrl?: string
  level?: number
  listenSongs?: number
  playlistCount?: number
  followeds?: number
  follows?: number
}
export type AccountStatus = { profile: Profile | null; warning?: string; retryable?: boolean }

export function profileId(profile: Profile | null | undefined) {
  return profile && String(profile.str_musicid ?? profile.musicid ?? profile.userId ?? '')
}

export function openLogin(source: Source) {
  useLoginTarget.setState({ source })
  usePlayer.setState({ panel: 'login' })
}

export function useAccount(source: Source = 'qq') {
  const retry = useRef(false)
  const query = useQuery({
    queryKey: ['account', source],
    queryFn: async ({ signal }): Promise<AccountStatus> => {
      const params = retry.current ? { retry: 1 } : undefined
      retry.current = false
      try {
        const path = source === 'qq' ? '/login/status' : '/netease/status'
        const result = await api(path, params, undefined, signal)
        const { profile, warning, retryable } = source === 'qq' ? result.data : result
        return { profile: profile ?? null, warning, retryable }
      } catch (error) {
        if (error instanceof LoginRequired) return { profile: null }
        throw error
      }
    },
    networkMode: 'always',
    refetchOnReconnect: source === 'netease',
    staleTime: 5 * 60_000,
  })
  const profile = query.data?.profile
  return {
    ...query,
    data: profile,
    id: profileId(profile),
    warning: query.data?.warning,
    retryable: query.data?.retryable,
    retry() {
      retry.current = true
      return query.refetch()
    },
  }
}

export function useLikes(source: Source) {
  const account = useAccount(source)
  return useQuery({
    queryKey: ['likes', source, account.id],
    queryFn: ({ signal }) => personal(signal, source),
    enabled: !!account.data,
    staleTime: 120000,
  })
}

export function usePlaylists(source: Source) {
  const account = useAccount(source)
  return useQuery({
    queryKey: ['library', source, account.id],
    queryFn: ({ signal }) => library({ signal }, source),
    enabled: !!account.data,
    staleTime: 120000,
  })
}

export function LoginButton({ source = 'qq' }: { source?: Source }) {
  const tr = useText()
  const account = useAccount(source)
  if (!account.data && (account.isPending || (account.isError && account.isFetching))) {
    return <span role="status">{tr('正在確認登入狀態…')}</span>
  }
  if (!account.data && account.isError) {
    return (
      <button aria-label={tr(`重新確認 ${sources[source]} 登入狀態`)} onClick={() => account.refetch()}>
        {tr('再試一次')}
      </button>
    )
  }
  return (
    <button className="accent" onClick={() => openLogin(source)}>
      {tr(`登入 ${sources[source]}`)}
    </button>
  )
}

function Avatar({ url, size }: { url?: string; size: number }) {
  const [failed, setFailed] = useState('')
  return url && url !== failed ? (
    <img src={image(url)} alt="" referrerPolicy="no-referrer" onError={() => setFailed(url)} />
  ) : (
    <CircleUserRound size={size} />
  )
}

type CardProps = { source: Source; profile: Profile; onLogout: () => void }

export function AccountCard({ source, profile, onLogout }: CardProps) {
  const tr = useText()
  const name = tr(profile.nickname || profile.nick || sources[source])
  return (
    <ActionPopover
      trigger={{
        className: 'account-user',
        'aria-label': `${tr(sources[source])} · ${name}`,
        children: (
          <>
            <span className="account-avatar">
              <Avatar url={profile.avatarUrl} size={22} />
              <PlatformMark source={source} size={15} />
            </span>
            <span className="account-name" title={name}>
              {name}
            </span>
            <ChevronRight size={15} />
          </>
        ),
      }}
      label={tr(`${sources[source]}帳號資料`)}
      className="account-card"
    >
      {(close) => (
        <AccountDetails
          source={source}
          profile={profile}
          onLogout={() => {
            close()
            onLogout()
          }}
        />
      )}
    </ActionPopover>
  )
}

function AccountDetails({ source, profile, onLogout }: CardProps) {
  const tr = useText()
  const account = useAccount(source)
  const detail = useQuery({
    queryKey: ['account-detail', source, account.id],
    enabled: source === 'qq',
    queryFn: async ({ signal }) => {
      const vip = await api('/user/vip', {}, undefined, signal)
      return { level: vip.upstream?.iMusicLevel as number | undefined }
    },
  })
  const rows = [
    ['等級', source === 'qq' ? detail.data?.level : profile.level],
    ['追蹤', profile.follows],
    ['粉絲', profile.followeds],
    ['累計聽歌', profile.listenSongs],
    ['歌單數', profile.playlistCount],
  ] as const
  const facts = rows.filter(([, value]) => value != null)
  return (
    <>
      <div className="account-card-head">
        <span className="account-card-avatar">
          <Avatar url={profile.avatarUrl} size={42} />
        </span>
        <div className="account-card-title">
          <strong>{tr(profile.nickname || profile.nick || sources[source])}</strong>
          <span>
            <PlatformMark source={source} size={16} />
            {tr(sources[source])}
          </span>
        </div>
      </div>
      {!!facts.length && (
        <dl className="account-card-facts">
          {facts.map(([label, value]) => (
            <div key={label}>
              <dt>{tr(label)}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {detail.isLoading && (
        <p className="account-card-state" role="status">
          {tr('載入詳細資料…')}
        </p>
      )}
      {(detail.isError || account.isError) && (
        <p className="account-card-state" role="status">
          {tr('暫時無法取得詳細資料，請再更新一次。')}
        </p>
      )}
      <div className="account-card-actions">
        <button
          onClick={() => {
            void account.refetch()
            if (source === 'qq') void detail.refetch()
          }}
          disabled={account.isFetching || detail.isFetching}
        >
          {tr('更新資料')}
        </button>
        <button onClick={onLogout}>{tr('登出')}</button>
      </div>
    </>
  )
}
