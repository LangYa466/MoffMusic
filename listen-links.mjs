export class InvitationError extends Error {}

export function validRoomID(value) {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,255}$/.test(value)
}

export function validInviter(value) {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.~*-]{0,255}$/.test(value)
}

export function roomFields(showID, fromEncryptedUin) {
  if (!validRoomID(showID)) throw new InvitationError('房間 ID 格式不正確，請貼上完整的一起聽邀請或房間 ID。')
  if (fromEncryptedUin === undefined) return { showID }
  if (!validInviter(fromEncryptedUin)) throw new InvitationError('邀請人識別碼不正確，請重新複製邀請連結。')
  return { showID, fromEncryptedUin }
}

function unique(previous, value) {
  if (previous !== undefined && previous !== value) {
    throw new InvitationError('連結中的房間或邀請人資料不一致，請重新複製邀請連結。')
  }
  return value
}

// A URL result still needs resolving. Validate each hop before trusting even a direct room ID.
export function parseInviteUrl(value, base) {
  if (value.indexOf('://') !== value.lastIndexOf('://')) throw new InvitationError('一次只能貼上一個邀請連結。')
  let url
  try {
    url = new URL(value, base)
  } catch {
    throw new InvitationError('無法從連結辨識房間 ID，請貼上 QQ 音樂的一起聽分享連結。')
  }
  if (
    !/^https?:$/.test(url.protocol) ||
    !/(^|\.)(y\.qq\.com|url\.cn)$/.test(url.hostname) ||
    url.username ||
    url.password ||
    url.port ||
    /[\s\\]/.test(value)
  ) {
    throw new InvitationError('無法從連結辨識房間 ID，請貼上 QQ 音樂的一起聽分享連結。')
  }
  let showID
  let inviter
  const read = (params) => {
    for (const [key, value] of params) {
      if (/^(showid|roomid)$/i.test(key)) showID = unique(showID, value)
      if (/^(fromEncryptedUin|share_encrypt_uin|hosteuin|encUin)$/i.test(key)) inviter = unique(inviter, value)
    }
  }
  read(url.searchParams)
  if (url.hash) {
    const query = url.hash.indexOf('?')
    read(new URLSearchParams(url.hash.slice(query < 0 ? 1 : query + 1)))
  }
  if (showID !== undefined) return roomFields(showID, inviter)
  if (url.pathname.includes('/listen_together/') || (url.searchParams.has('__') && !url.searchParams.get('__'))) {
    throw new InvitationError('邀請連結不完整，請重新複製連結或輸入房間 ID。')
  }
  return url
}

export function isInviteUrl(value) {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value)) return false
  try {
    parseInviteUrl(value)
    return true
  } catch (error) {
    if (error instanceof InvitationError) return false
    throw error
  }
}

export function parseInvitation(text) {
  const input = typeof text === 'string' ? text.trim() : ''
  const scheme = input.indexOf('://')
  if (scheme === -1) {
    const slash = input.indexOf('/')
    return slash < 0 ? roomFields(input) : roomFields(input.slice(0, slash), input.slice(slash + 1))
  }
  if (scheme !== input.lastIndexOf('://')) throw new InvitationError('一次只能貼上一個邀請連結。')
  const match = input.match(/(?:^|[^\w+.:/-])(https?:\/\/[^\s<>"']+)/i)
  if (!match) throw new InvitationError('請貼上以 https:// 或 http:// 開頭的 QQ 音樂分享連結。')
  const link = match[1]
  let end = link.length
  while (end && '),.;!?，。、；：）】》」』'.includes(link[end - 1])) end--
  return parseInviteUrl(link.slice(0, end).replace(/@QQ音[乐樂]$/, ''))
}
