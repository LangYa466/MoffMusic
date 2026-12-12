import { lazy, type ComponentType } from 'react'

const views = import.meta.glob<{ default: ComponentType }>('./features/*.tsx')
export const LocalMusic = lazy(views['./features/LocalMusic.tsx'])
export const SyncedLines = lazy(views['./features/SyncedLines.tsx'])
