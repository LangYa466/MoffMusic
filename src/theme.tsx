import { Monitor, Moon, Sun } from 'lucide-react'
import { create } from 'zustand'
import { useText } from './language'

const choices = [
  ['system', '跟隨系統', Monitor],
  ['light', '淺色', Sun],
  ['dark', '深色', Moon],
] as const
export const useTheme = create(() => ({ theme: document.documentElement.dataset.theme || 'system' }))
const darkScheme = matchMedia('(prefers-color-scheme: dark)')

function applyTheme() {
  const { theme } = useTheme.getState()
  const dark = theme === 'dark' || (theme === 'system' && (window.MoffAndroid?.systemDark() ?? darkScheme.matches))
  document.documentElement.dataset.theme = theme
  if (window.MoffAndroid) {
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
    window.MoffAndroid.theme(dark)
  }
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#222226' : '#f4f4f7')
}
applyTheme()
useTheme.subscribe(({ theme }) => {
  localStorage.setItem('moff.theme', theme)
  applyTheme()
})
darkScheme.addEventListener('change', applyTheme)
if (window.MoffAndroid) window.addEventListener('moff-appearance', applyTheme)

export function ThemePicker() {
  const tr = useText()
  const theme = useTheme((s) => s.theme)
  return (
    <fieldset className="themes">
      <legend>{tr('主題')}</legend>
      <div>
        {choices.map(([value, title, Icon]) => (
          <button
            key={value}
            title={tr(title)}
            aria-pressed={theme === value}
            onClick={() => useTheme.setState({ theme: value })}
          >
            <span className={'sample ' + value} aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            <span>
              <Icon size={15} />
              {tr(title)}
            </span>
          </button>
        ))}
      </div>
    </fieldset>
  )
}
