export type RoomLink = { showID: string; fromEncryptedUin?: string }
export function roomFields(showID: unknown, fromEncryptedUin?: unknown): RoomLink
export function parseInvitation(text: string): RoomLink | URL
export function isInviteUrl(value: unknown): value is string
