import createOpenCC, { type OpenCCModule } from 'opencc-wasm/wasm'
import binary from 'opencc-wasm/dist/esm/opencc-wasm.wasm?url'
import { create } from 'zustand'

export type Language = 'zh-TW' | 'zh-CN'
type Convert = (value: string) => string
const configs = { 'zh-TW': 's2twp', 'zh-CN': 'tw2sp' }
const converters = new Map<Language, Convert>()
const loaded = new Set<string>()
let runtime: Promise<OpenCCModule> | undefined
const language = localStorage.getItem('moff.language') === 'zh-CN' ? 'zh-CN' : 'zh-TW'
export const useLanguage = create<{ locale: Language; convert: Convert; busy: boolean; failed: boolean }>(() => ({
  locale: language,
  convert: (s) => s,
  busy: false,
  failed: false,
}))

async function loadConverter(locale: Language): Promise<Convert> {
  const file = `${configs[locale]}.json`
  runtime ??= createOpenCC({ locateFile: () => binary }).catch((error) => {
    runtime = undefined
    throw error
  })
  const [engine, response] = await Promise.all([runtime, fetch('/opencc/config/' + file)])
  if (!response.ok) throw new Error('OpenCC configuration unavailable')
  const files = new Set<string>()
  const config = JSON.parse(await response.text(), (key, value) => {
    if (key !== 'file' || !value.endsWith('.ocd2')) return value
    files.add(value)
    return '/dict/' + value
  })
  engine.FS.mkdirTree('/dict')
  await Promise.all(
    Array.from(files, async (name) => {
      if (loaded.has(name)) return
      const data = await fetch('/opencc/dict/' + name)
      if (!data.ok) throw new Error('OpenCC dictionary unavailable')
      engine.FS.writeFile('/dict/' + name, new Uint8Array(await data.arrayBuffer()))
      loaded.add(name)
    }),
  )
  engine.FS.writeFile('/' + file, JSON.stringify(config))
  const handle = engine.cwrap('opencc_create', 'number', ['string'])('/' + file)
  if (handle <= 0) throw new Error('OpenCC initialization failed')
  const convert = engine.cwrap('opencc_convert', 'string', ['number', 'string'])
  const cache = new Map<string, string>()
  return (value) => {
    if (!value || !/\p{Script=Han}/u.test(value)) return value
    const previous = cache.get(value)
    if (previous !== undefined) return previous
    const translated = convert(handle, value)
    if (value.length <= 512) {
      if (cache.size >= 6000) cache.delete(cache.keys().next().value!)
      cache.set(value, translated)
    }
    return translated
  }
}

export async function changeLanguage(locale: Language) {
  if (useLanguage.getState().busy) return
  useLanguage.setState({ busy: true, failed: false })
  try {
    const convert = converters.get(locale) ?? (await loadConverter(locale))
    converters.set(locale, convert)
    localStorage.setItem('moff.language', locale)
    document.documentElement.lang = locale
    document.documentElement.dataset.languageReady = locale
    useLanguage.setState({ locale, convert, busy: false })
  } catch (error) {
    console.error(error)
    useLanguage.setState({ busy: false, failed: true })
  }
}

export function useText() {
  return useLanguage((state) => state.convert)
}

void changeLanguage(language)
