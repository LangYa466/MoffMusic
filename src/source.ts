import { create } from 'zustand'
import type { Source } from './catalog.ts'

export const platforms: Source[] = ['qq', 'netease']
export const useLoginTarget = create<{ source: Source }>(() => ({ source: 'qq' }))
export function resolveSource(id: string, explicit?: Source): Source {
  if (explicit) return explicit
  return /^\d+$/.test(id) ? 'netease' : 'qq'
}
