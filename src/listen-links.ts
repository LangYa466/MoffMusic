import { parseInvitation, roomFields, type RoomLink } from '../listen-links.mjs'
import { api } from './catalog.ts'

export async function parseRoomInput(text: string): Promise<RoomLink | null> {
  const parsed = parseInvitation(text)
  if (!(parsed instanceof URL)) return parsed
  const result = await api('/listen/resolve', {}, { text: parsed.href })
  if (result.code !== 0) throw new Error(result.message || '無法解析邀請連結，請改用房間 ID。')
  return roomFields(result.data?.showID, result.data?.fromEncryptedUin)
}
