import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { presets, type Sound } from './sound.ts'

export const defaults = {
  sound: { preset: 'flat', custom: presets.flat.gains, balance: 0, preamp: 0 } as Sound,
  quality: 'best',
  speed: 1,
  pitch: true,
  mediaKeys: true,
  lyricSize: 100,
  lyricAlign: 38,
  lyricOffset: 0,
  lyricBlur: true,
  qqLyricsOnly: false,
  translation: true,
  romanization: true,
  reduced: false,
  compact: false,
  artwork: true,
}
export const usePreferences = create<typeof defaults>()(
  persist(
    () => ({
      ...defaults,
      translation: localStorage.getItem('moff.translation') !== 'off',
    }),
    { name: 'moff.preferences' },
  ),
)
export const configure = usePreferences.setState
export function changeSound(values: Partial<Sound>) {
  configure((s) => ({ sound: { ...s.sound, ...values } }))
}
const systemMotion = matchMedia('(prefers-reduced-motion: reduce)')
export const useMotion = create<{ reduced: boolean }>(() => ({ reduced: systemMotion.matches }))
function applyAppearance() {
  const { compact, reduced } = usePreferences.getState()
  const minimize = reduced || systemMotion.matches
  document.documentElement.dataset.density = compact ? 'compact' : 'normal'
  document.documentElement.dataset.motion = minimize ? 'reduced' : 'normal'
  useMotion.setState({ reduced: minimize })
}
applyAppearance()
systemMotion.addEventListener('change', applyAppearance)
usePreferences.subscribe((next, prev) => {
  if (next.reduced !== prev.reduced || next.compact !== prev.compact) applyAppearance()
})
