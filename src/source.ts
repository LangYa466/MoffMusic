import { create } from 'zustand'
import type { Source } from './catalog.ts'

export const platforms: Source[] = ['qq', 'netease']
export const useLoginTarget = create<{ source: Source }>(() => ({ source: 'qq' }))
