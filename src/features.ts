import { lazy, type ComponentType } from 'react'

const views = import.meta.glob<{ default: ComponentType }>('./features/*.tsx')
export const LocalMusic = lazy(views['./features/LocalMusic.tsx'])
export const SyncedLines = lazy(() => import('./features/SyncedLines'))
export const FluidArtwork = lazy(views['./features/FluidArtwork.tsx'])
export const NeteaseLogin = lazy(
  views['./features/NeteaseLogin.tsx'] as () => Promise<{ default: ComponentType<{ fromRoom: boolean }> }>,
)
