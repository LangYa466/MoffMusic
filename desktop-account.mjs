import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const require = createRequire(import.meta.url)
const sdk = dirname(require.resolve('@yakult-green-tea/qq-music-api/serverless'))
const { createSealedSessionResolver, toSealedCredential } = require(join(sdk, 'sealedResolver.js'))
const { deriveAndroidDevice } = require(join(sdk, 'derivedDevice.js'))
const { createFetchAuthHttpClient } = require(join(sdk, '../transport/fetchAuthHttpClient.js'))
const { credentialMusicId } = require(join(sdk, '../services/auth/androidDevice.js'))
const { createSessionMusicuClient } = require(join(sdk, '../services/recommend/sessionMusicu.js'))
const { credentialFrom, exchangeMusicIdOf } = require(join(sdk, '../services/auth/credentialWire.js'))
const { credentialExpiryAt, authSessionExpiryAt } = require(join(sdk, '../services/auth/credentialExpiry.js'))
const { callMusicu, QqProtocolError } = require(join(sdk, '../services/auth/musicuProtocol.js'))
const {
  CREDENTIAL_REFRESH_SAFETY_CODES,
  getLoginProfile,
  publicProfileFromCredential,
  refreshWechatCredential,
} = require(join(sdk, '../services/auth/authenticatedReads.js'))

const early = 5 * 60_000
const retry = 60_000
const renewalFields = ['refresh_key', 'refresh_token', 'openid', 'unionid', 'access_token']
const notSaved = '無法安全儲存登入資料。請解鎖系統金鑰圈再試一次，否則重開後可能需要重新登入。'
const unavailable = '暫時無法向 QQ 音樂確認授權，已保留登入資料。'

function firstText(...values) {
  return values.find((value) => typeof value === 'string' && value.trim())?.trim()
}

function avatar(...values) {
  for (const value of values) {
    if (typeof value !== 'string' || !value.trim()) continue
    const url = URL.parse(value.trim().replace(/^\/\//, 'https://'))
    if (url && ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) {
      url.protocol = 'https:'
      return url.href
    }
  }
}

// Keep the authenticated ID; GetLoginUserInfo returns the display fields inside info.
export function qqProfile(data, saved = data) {
  const id = credentialMusicId(saved)
  const info = data.info ?? {}
  const nickname = firstText(info.nick, info.nickname, info.name, data.nick, data.nickname, saved.nickname)
  const avatarUrl = avatar(info.logo, info.avatarUrl, info.headUrl, info.headpic, data.avatarUrl, saved.avatarUrl)
  return {
    musicid: id,
    str_musicid: id,
    ...(nickname && { nick: nickname, nickname }),
    ...(avatarUrl && { avatarUrl }),
  }
}

function count(value) {
  if (typeof value === 'string' && /^\d+$/.test(value)) value = Number(value)
  return Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

export async function qqAccountDetails(auth, signal) {
  const { encryptUin } = auth.credential
  const requests = [{ module: 'VipLogin.VipLoginInter', method: 'vip_login_base', param: {}, readOnly: true }]
  if (encryptUin) {
    requests.push({
      module: 'music.UnifiedHomepage.UnifiedHomepageSrv',
      method: 'GetHomepageHeader',
      param: { uin: encryptUin, IsQueryTabDetail: 1 },
      readOnly: true,
    })
  }
  const [membership, homepage] = await createSessionMusicuClient(auth).executeBatch(requests, { signal })
  const info = homepage?.data?.Info
  const base = info?.BaseInfo
  const own =
    base &&
    (base.IsHost === true || Number(base.IsHost) === 1) &&
    (!base.EncryptedUin || base.EncryptedUin === encryptUin)
  const vip = membership.data
  const hasMembershipInfo = !!(vip?.userinfo || vip?.identity)
  if (!own && !hasMembershipInfo) throw new Error('無法取得 QQ 音樂帳號資料。')
  const profile = { str_musicid: credentialMusicId(auth.credential), vipLevel: count(vip?.identity?.level) }
  if (own) {
    profile.avatarUrl = avatar(base.BigAvatar, base.Avatar)
    profile.nickname = firstText(base.Name)
    profile.publicId = firstText(info.ID)
    profile.follows = count(info.FollowNum?.Num)
    profile.followeds = count(info.FansNum?.Num)
    // The listening badge can differ from both the legacy music level and VIP tier.
    const badges = info.NewIconInfo?.iconlist
    if (Array.isArray(badges)) {
      for (const badge of badges) {
        const match = firstText(badge?.Helptxt)?.match(/[听聽]歌等[级級]\s*[:：]?\s*(\d+)\s*[级級]/)
        if (match) {
          profile.listeningLevel = count(match[1])
          break
        }
      }
    }
  }
  if (profile.listeningLevel == null) profile.level = count(vip?.userinfo?.music_level)
  return { profile, partial: !hasMembershipInfo || !!(homepage && !own) }
}

function rejected(error) {
  return (
    error instanceof QqProtocolError &&
    error.httpStatus >= 200 &&
    error.httpStatus < 300 &&
    CREDENTIAL_REFRESH_SAFETY_CODES.has(error.globalCode || error.upstreamCode)
  )
}

function validate(record) {
  const { credential, renewal, expiresAt } = record
  if (
    !Number.isSafeInteger(expiresAt) ||
    expiresAt <= 0 ||
    !Number.isInteger(credential?.loginType) ||
    typeof credential.musickey !== 'string' ||
    !credential.musickey ||
    !/^[1-9]\d{0,18}$/.test(credentialMusicId(credential)) ||
    !renewal ||
    typeof renewal !== 'object' ||
    Array.isArray(renewal) ||
    Object.entries(renewal).some(([key, value]) => !renewalFields.includes(key) || typeof value !== 'string')
  ) {
    throw new Error('無法辨識登入資料')
  }
  return { credential: toSealedCredential(credential), renewal, expiresAt }
}

// As in Lyrune, QQ Connect and QR-based sessions have different renewal contracts.
async function renew({ credential, renewal, expiresAt }, device, now) {
  const http = createFetchAuthHttpClient({ budgetMs: 10000 })
  const { loginType, musickey } = credential
  const musicid = exchangeMusicIdOf(credentialMusicId(credential))
  const { openid, access_token, refresh_token, refresh_key } = renewal
  let updated
  if (loginType === 1) {
    updated = await refreshWechatCredential(http, device, { ...credential, ...renewal })
  } else {
    const connect = loginType === 2 && openid && access_token
    const result = await callMusicu(
      http,
      device,
      'credential-refresh',
      connect ? 'QQConnectLogin.LoginServer' : 'music.login.LoginServer',
      connect ? 'QQLogin' : 'Login',
      connect
        ? { openid, access_token, refresh_token, musicid, musickey, onlyNeedAccessToken: 0, forceRefreshToken: 0 }
        : { refresh_key, refresh_token, musicid, musickey },
      credential,
      connect ? { ct: 19, cv: 1, tmeLoginType: loginType } : { tmeLoginType: loginType },
    )
    updated = credentialFrom(result, loginType)
  }
  const time = now()
  const upstreamExpiry = credentialExpiryAt(updated)
  const expiry = upstreamExpiry ?? authSessionExpiryAt(updated, time)
  if (
    credentialMusicId(updated) !== credentialMusicId(credential) ||
    expiry <= time ||
    (updated.musickey === musickey && (expiry <= expiresAt || !upstreamExpiry))
  ) {
    throw new Error('無法確認續期結果')
  }
  const next = { ...renewal }
  for (const field of renewalFields) {
    if (typeof updated[field] === 'string' && updated[field]) next[field] = updated[field]
  }
  const access = { ...credential }
  for (const [field, value] of Object.entries(toSealedCredential(updated))) {
    if (value !== null && value !== '') access[field] = value
  }
  return validate({ credential: access, renewal: next, expiresAt: expiry })
}

export function createDesktopAccount({ store, secrets, changed, now = Date.now }) {
  const resolver = createSealedSessionResolver({ secrets, now })
  let device
  let current
  let timer
  let initialized = false
  let restoring
  let storageWarning = ''
  let pendingWrite
  let closed = false

  // A delayed save must never recreate an account after a later logout.
  function serialize(operation) {
    const result = (pendingWrite ?? Promise.resolve()).then(operation)
    const done = () => {
      if (pendingWrite === settled) pendingWrite = undefined
    }
    const settled = result.then(done, done)
    pendingWrite = settled
    return result
  }

  function schedule(session) {
    clearTimeout(timer)
    if (closed || !session) return
    const due = Math.max(session.retryAt, session.renewAt)
    timer = setTimeout(() => void fresh(), Math.min(2 ** 31 - 1, Math.max(0, due - now()))).unref()
  }

  function activate(record, previous) {
    const { renewal, expiresAt } = record
    const renewable = renewal.refresh_key || renewal.refresh_token || (renewal.openid && renewal.access_token)
    current = {
      record,
      identity: previous?.identity ?? {},
      profile: publicProfileFromCredential(record.credential),
      renewAt: expiresAt - (renewable ? early : 0),
      retryAt: previous ? now() + retry : 0,
    }
    initialized = true
    storageWarning = ''
    schedule(current)
    return current
  }

  async function persist(session, replace = false) {
    await serialize(async () => {
      if (session !== current) return
      try {
        await store.save(session.record)
        if (session === current) storageWarning = ''
      } catch {
        if (session === current) storageWarning = notSaved
        // Never restore the previous user if a new login could not be saved.
        if (replace) await store.clear()
      }
    })
  }

  async function restore(legacy) {
    try {
      const saved = await store.load()
      if (saved) activate(validate(saved))
      else if (legacy) {
        const record = await resolver.desktopSession(legacy)
        if (record) await persist(activate(validate(record)))
      }
      initialized = true
    } catch {
      storageWarning = '無法還原登入資料。請確認系統金鑰圈已解鎖，再試一次。'
    }
  }

  async function signOut(message = '') {
    current = undefined
    initialized = true
    clearTimeout(timer)
    storageWarning = message
    if (message) changed(true)
    try {
      await serialize(() => store.clear())
    } catch {
      if (!current) {
        storageWarning = '無法移除已儲存的登入資料。請確認設定檔可寫入後再試一次。'
        changed()
      }
      if (!message) throw new Error(storageWarning)
    }
  }

  async function refresh(session) {
    const { record } = session
    try {
      const updated = await renew(record, await (device ??= deriveAndroidDevice(secrets.current)), now)
      if (session !== current || closed) return
      const next = activate(updated, session)
      await persist(next)
      if (next === current) changed()
    } catch (error) {
      if (session !== current || closed) return
      if (rejected(error)) {
        await signOut('QQ 音樂授權已失效，請重新登入。')
        return
      }
      const firstFailure = !session.refreshFailed
      session.refreshFailed = true
      session.retryAt = now() + retry
      schedule(session)
      if (firstFailure) changed()
    }
  }

  async function fresh(retryNow = false) {
    const session = current
    if (!session || closed) return
    const { expiresAt } = session.record
    const time = now()
    if (session.renewAt > time || (time < session.retryAt && !(retryNow && session.refreshFailed))) return
    if (session.renewAt === expiresAt) {
      await signOut('QQ 音樂授權已到期，請重新登入。')
      return
    }
    session.refreshing ??= refresh(session).finally(() => {
      session.refreshing = undefined
    })
    await session.refreshing
  }

  async function verify(session) {
    try {
      const profile = await getLoginProfile(createFetchAuthHttpClient({ budgetMs: 8000 }), session.access)
      session.profile = qqProfile(profile, session.profile)
      session.offline = false
    } catch (error) {
      if (session !== current || closed) return
      if (rejected(error)) await signOut('QQ 音樂授權已失效，請重新登入。')
      else session.offline = true
    }
  }

  async function check(access) {
    const session = current
    if (!session || !access || session.access !== access) return
    session.verifying ??= verify(session).finally(() => {
      session.verifying = undefined
    })
    await session.verifying
  }

  return {
    async initialize(legacy, retryLoad) {
      if (!initialized && (restoring || !storageWarning || retryLoad)) {
        restoring ??= restore(legacy).finally(() => {
          restoring = undefined
        })
        await restoring
      }
      return initialized && !storageWarning
    },
    async login(token, stillWanted) {
      const record = await resolver.desktopSession(token)
      if (closed || !record || !stillWanted()) return false
      const session = activate(validate(record))
      await persist(session, true)
      return session === current
    },
    signOut,
    async access(retryNow) {
      const identity = current?.identity
      await fresh(retryNow)
      const session = current
      if (!session || closed || session.identity !== identity || session.record.expiresAt <= now()) return null
      if (!session.access) {
        const { credential, expiresAt } = session.record
        const token = await (session.token ??= resolver.issue({ credential, expiresAt }))
        const context = await (device ??= deriveAndroidDevice(secrets.current))
        if (session !== current || closed) return null
        session.access ??= { token, device: context, credential }
      }
      return session.access
    },
    check,
    get pending() {
      return !!current
    },
    async status(access) {
      if (storageWarning === notSaved && current) await persist(current)
      await check(access)
      const warning =
        storageWarning || (current && (!access || current.offline || current.refreshFailed) ? unavailable : '')
      return {
        profile: current?.profile,
        warning: warning || undefined,
        retryable: !!warning && (!!current || !initialized),
      }
    },
    close() {
      closed = true
      clearTimeout(timer)
      return pendingWrite
    },
  }
}
