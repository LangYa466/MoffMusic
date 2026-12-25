import {
  AudioLines,
  Captions,
  Check,
  Headphones,
  Monitor,
  Moon,
  Palette,
  RotateCcw,
  SlidersHorizontal,
  Sun,
  X,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { changeLanguage, useText } from './language'
import { LanguagePicker, showGuide } from './welcome'
import { sleepAfter, usePlayer } from './player'
import { changeSound, configure, defaults, usePreferences } from './preferences'
import { frequencies, presets, type Preset } from './sound'

const sections = {
  sound: ['音效', AudioLines],
  playback: ['播放', Headphones],
  lyrics: ['歌詞', Captions],
  appearance: ['外觀', Palette],
} as const
type Tab = keyof typeof sections
export const useSettings = create<{ tab: Tab | null }>(() => ({ tab: null }))
export function SoundButton() {
  const tr = useText()
  const active = usePreferences((s) => s.sound.preset !== 'flat' || s.sound.balance !== 0 || s.sound.preamp !== 0)
  return (
    <button
      className={active ? 'sound-btn enabled' : 'sound-btn'}
      title={tr('音效')}
      onClick={() => useSettings.setState({ tab: 'sound' })}
    >
      <SlidersHorizontal size={19} />
    </button>
  )
}

const useTheme = create(() => ({ theme: document.documentElement.dataset.theme || 'system' }))
const darkScheme = matchMedia('(prefers-color-scheme: dark)')
function applyTheme() {
  const { theme } = useTheme.getState()
  const dark = theme === 'dark' || (theme === 'system' && darkScheme.matches)
  localStorage.setItem('moff.theme', theme)
  document.documentElement.dataset.theme = theme
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#222226' : '#f4f4f7')
}
applyTheme()
useTheme.subscribe(applyTheme)
darkScheme.addEventListener('change', applyTheme)

function ThemePicker() {
  const tr = useText()
  const theme = useTheme((s) => s.theme)
  const choices = [
    ['system', '跟隨系統', Monitor],
    ['light', '淺色', Sun],
    ['dark', '深色', Moon],
  ] as const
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

function Range({
  label,
  min,
  max,
  step = 1,
  value,
  change,
  unit,
}: {
  label: string
  min: number
  max: number
  step?: number
  value: number
  unit: string
  change: (n: number) => void
}) {
  const tr = useText()
  return (
    <label className="setting range">
      <span>{tr(label)}</span>
      <input
        type="range"
        aria-label={tr(label)}
        min={min}
        max={max}
        step={step}
        value={value}
        style={{ backgroundSize: `${((value - min) / (max - min)) * 100}% 100%` }}
        onChange={(e) => change(e.target.valueAsNumber)}
      />
      <output>
        {value}
        {unit}
      </output>
    </label>
  )
}
function Switch({ label, checked, change }: { label: string; checked: boolean; change: (v: boolean) => void }) {
  const tr = useText()
  return (
    <label className="setting">
      <span>{tr(label)}</span>
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => change(e.target.checked)} />
    </label>
  )
}
function Equalizer() {
  const tr = useText()
  const sound = usePreferences((s) => s.sound)
  const gains = sound.preset === 'custom' ? sound.custom : presets[sound.preset].gains
  const names = [...Object.entries(presets).map(([id, p]) => [id, p.name]), ['custom', '自訂']]
  if (typeof AudioContext === 'undefined') return <p>{tr('此瀏覽器不支援等化器，請改用新版瀏覽器。')}</p>
  return (
    <>
      <div className="preset-list">
        {names.map(([id, label]) => (
          <button key={id} aria-pressed={sound.preset === id} onClick={() => changeSound({ preset: id as Preset })}>
            {tr(label)}
          </button>
        ))}
      </div>
      <div className="equalizer" role="group" aria-label={tr('八段等化器')}>
        {frequencies.map((hz, index) => (
          <label key={hz}>
            <output>
              {gains[index] > 0 ? '+' : ''}
              {gains[index]}
            </output>
            <input
              type="range"
              min="-10"
              max="10"
              step="1"
              aria-label={`${hz} Hz`}
              aria-valuetext={`${gains[index]} dB`}
              value={gains[index]}
              onChange={(e) => changeSound({ preset: 'custom', custom: gains.with(index, e.target.valueAsNumber) })}
            />
            <span>{hz >= 1000 ? hz / 1000 + 'k' : hz}</span>
          </label>
        ))}
      </div>
      <Range
        label="前級增益"
        min={-12}
        max={0}
        value={sound.preamp}
        change={(preamp) => changeSound({ preamp })}
        unit=" dB"
      />
      <Range
        label="左右平衡"
        min={-100}
        max={100}
        value={sound.balance}
        change={(balance) => changeSound({ balance })}
        unit="%"
      />
      <small>{tr('增強頻段時會自動預留音量空間，減少破音。')}</small>
    </>
  )
}
function PlaybackSettings() {
  const tr = useText()
  const p = usePreferences()
  const sleepAt = usePlayer((s) => s.sleepAt)
  return (
    <>
      <label className="setting">
        <span>{tr('線上音質')}</span>
        <select value={p.quality} onChange={(e) => configure({ quality: e.target.value })}>
          <option value="best">{tr('最佳可用音質')}</option>
          <option value="128">128 kbps</option>
          <option value="320">320 kbps</option>
          <option value="flac">FLAC</option>
        </select>
      </label>
      <small>{tr('下次載入歌曲時生效，依帳號權限與曲目供應為準。')}</small>
      <Range
        label="播放速度"
        min={0.5}
        max={2}
        step={0.05}
        unit="×"
        value={p.speed}
        change={(speed) => configure({ speed })}
      />
      <Switch label="變速時維持音高" checked={p.pitch} change={(pitch) => configure({ pitch })} />
      <Switch label="鍵盤播放快捷鍵" checked={p.mediaKeys} change={(mediaKeys) => configure({ mediaKeys })} />
      <small>{tr('空白鍵播放或暫停，左右鍵快轉或倒轉 5 秒，按住 Ctrl 或 ⌘ 切歌。')}</small>
      <label className="setting">
        <span>{tr('睡眠計時')}</span>
        <select key={sleepAt} value={sleepAt ? 'active' : '0'} onChange={(e) => sleepAfter(Number(e.target.value))}>
          {sleepAt > 0 && (
            <option value="active" disabled>
              {new Date(sleepAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} {tr('暫停')}
            </option>
          )}
          <option value="0">{tr('關閉')}</option>
          {[5, 15, 30, 45, 60, 90].map((n) => (
            <option key={n} value={n}>
              {n} {tr('分鐘後')}
            </option>
          ))}
        </select>
      </label>
    </>
  )
}
function LyricsSettings() {
  const p = usePreferences()
  const tr = useText()
  return (
    <>
      <Range
        label="歌詞大小"
        min={75}
        max={150}
        step={5}
        unit="%"
        value={p.lyricSize}
        change={(lyricSize) => configure({ lyricSize })}
      />
      <Range
        label="目前行位置"
        min={20}
        max={75}
        unit="%"
        value={p.lyricAlign}
        change={(lyricAlign) => configure({ lyricAlign })}
      />
      <Range
        label="歌詞時間差"
        min={-3000}
        max={3000}
        step={50}
        unit=" ms"
        value={p.lyricOffset}
        change={(lyricOffset) => configure({ lyricOffset })}
      />
      <small>{tr('正值讓歌詞提早顯示，負值讓歌詞延後顯示。')}</small>
      <Switch label="顯示翻譯" checked={p.translation} change={(translation) => configure({ translation })} />
      <Switch label="顯示音譯" checked={p.romanization} change={(romanization) => configure({ romanization })} />
      <Switch label="柔化非目前行" checked={p.lyricBlur} change={(lyricBlur) => configure({ lyricBlur })} />
      <Switch label="使用封面背景" checked={p.artwork} change={(artwork) => configure({ artwork })} />
      <Switch
        label="僅使用 QQ 音樂原詞"
        checked={p.qqLyricsOnly}
        change={(qqLyricsOnly) => configure({ qqLyricsOnly })}
      />
      <small>
        {tr(
          p.qqLyricsOnly
            ? '不查詢第三方歌詞庫。本機歌曲仍使用本機歌詞。'
            : '自動選用對應 QQ 音樂的 AMLL 逐字歌詞，找不到時使用 QQ 音樂原詞。按放大鏡可改選版本。',
        )}
      </small>
      <div className="about-links">
        <a href="https://amllhub.bikonoo.com/" target="_blank" rel="noreferrer">
          AMLL Hub
        </a>
        <a href="https://amll-ttml-tool.stevexmh.net/" target="_blank" rel="noreferrer">
          {tr('製作逐字歌詞')}
        </a>
      </div>
    </>
  )
}
type UpdateState = {
  version: string
  enabled: boolean
  supported: boolean
  next: string
  percent: number
  status: 'available' | 'idle' | 'checking' | 'current' | 'downloading' | 'ready' | 'error'
}
declare global {
  interface Window {
    desktopUpdates?: {
      read(): Promise<UpdateState>
      check(): Promise<UpdateState>
      enable(value: boolean): Promise<UpdateState>
      subscribe(callback: (value: UpdateState) => void): () => void
    }
  }
}
function useUpdateState() {
  const [state, setState] = useState<UpdateState>()
  useEffect(() => {
    const client = window.desktopUpdates
    if (!client) return
    let waiting = true
    const unsubscribe = client.subscribe((value) => {
      waiting = false
      setState(value)
    })
    void client.read().then((value) => {
      if (waiting) setState(value)
    })
    return () => {
      waiting = false
      unsubscribe()
    }
  }, [])
  return state
}
const releases = 'https://github.com/LangYa466/MoffMusic/releases'
function updateMessage(state: UpdateState) {
  return {
    available: `可以下載 MoffMusic ${state.next}。請選擇適合這台電腦的安裝檔。`,
    idle: '啟動時與每六小時檢查正式版。',
    checking: '正在檢查更新…',
    current: '已是最新版本。',
    downloading: `正在背景下載 ${state.next}（${state.percent}%）。下載完成後，正常退出時會套用更新。`,
    ready: `${state.next} 已下載，正常退出後會套用更新。`,
    error: '無法完成更新，請檢查網路或前往 GitHub Releases。',
  }[state.status]
}
export function UpdateNotice({ blocked }: { blocked: boolean }) {
  const tr = useText()
  const state = useUpdateState()
  const [dismissed, setDismissed] = useState('')
  const ref = useRef<HTMLDialogElement>(null)
  const visible =
    !blocked &&
    !!state?.next &&
    state.next !== dismissed &&
    ['available', 'downloading', 'ready'].includes(state.status)
  useEffect(() => {
    if (!visible) return
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [visible])
  if (!visible || !state) return null
  const dismiss = () => setDismissed(state.next)
  return (
    <dialog ref={ref} className="update-notice" aria-labelledby="update-title" onCancel={dismiss}>
      <img src="/note.svg" width="56" height="56" alt="" />
      <h2 id="update-title">{tr('發現新版本')}</h2>
      <small>
        MoffMusic {state.version} → {state.next}
      </small>
      <p>{tr(updateMessage(state))}</p>
      {state.status === 'downloading' && <progress value={state.percent} max={100} aria-label={tr('下載進度')} />}
      <div>
        <button onClick={dismiss}>{tr('稍後再說')}</button>
        <a
          className="accent"
          href={`${releases}/tag/v${state.next}`}
          target="_blank"
          rel="noreferrer"
          onClick={dismiss}
        >
          {tr(state.status === 'available' ? '前往下載' : '查看更新內容')}
        </a>
      </div>
    </dialog>
  )
}
function Updates() {
  const tr = useText()
  const client = window.desktopUpdates
  const state = useUpdateState()
  if (!client || !state) return null
  return (
    <div className="updates">
      <div className="setting">
        <strong>MoffMusic {state.version}</strong>
        {state.status === 'available' ? (
          <a href={`${releases}/tag/v${state.next}`} target="_blank" rel="noreferrer">
            {tr('前往下載')}
          </a>
        ) : (
          <button disabled={['checking', 'downloading', 'ready'].includes(state.status)} onClick={() => client.check()}>
            {tr('檢查更新')}
          </button>
        )}
      </div>
      {state.supported && (
        <Switch label="自動下載更新" checked={state.enabled} change={(value) => void client.enable(value)} />
      )}
      <small role="status">{tr(updateMessage(state))}</small>
    </div>
  )
}
function Appearance() {
  const tr = useText()
  const p = usePreferences()
  return (
    <>
      <ThemePicker />
      <LanguagePicker />
      <small>{tr('OpenCC 只轉換繁簡字形，保留原本用詞，不會修改音樂檔。')}</small>
      <Switch label="緊湊歌曲列表" checked={p.compact} change={(compact) => configure({ compact })} />
      <Switch label="減少動態效果" checked={p.reduced} change={(reduced) => configure({ reduced })} />
      <small>{tr('系統已開啟減少動態效果時，播放器會自動套用。')}</small>
      <Updates />
      <div className="about-links">
        <button
          onClick={() => {
            useSettings.setState({ tab: null })
            showGuide()
          }}
        >
          {tr('新手引導')}
        </button>
        <a href="https://github.com/LangYa466/MoffMusic/releases" target="_blank" rel="noreferrer">
          {tr('原始碼與授權')}
        </a>
      </div>
    </>
  )
}
export function Settings({ tab }: { tab: Tab }) {
  const tr = useText()
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  function close() {
    useSettings.setState({ tab: null })
  }
  function reset() {
    if (tab === 'sound') configure({ sound: defaults.sound })
    if (tab === 'playback') {
      configure({ speed: 1, pitch: true, quality: 'best', mediaKeys: true })
      sleepAfter(0)
    }
    if (tab === 'lyrics')
      configure({
        lyricSize: 100,
        lyricAlign: 38,
        lyricOffset: 0,
        lyricBlur: true,
        qqLyricsOnly: false,
        translation: true,
        romanization: true,
        artwork: true,
      })
    if (tab === 'appearance') {
      configure({ reduced: false, compact: false })
      useTheme.setState({ theme: 'system' })
      void changeLanguage('zh-TW')
    }
  }
  return (
    <dialog
      className="preferences"
      ref={ref}
      aria-label={tr('設定')}
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div className="preference-body">
        <header>
          <h2>{tr('設定')}</h2>
          <button title={tr('關閉設定')} onClick={close}>
            <X size={20} />
          </button>
        </header>
        <div className="sections">
          {(Object.keys(sections) as Tab[]).map((id) => {
            const [label, Icon] = sections[id]
            return (
              <button key={id} aria-pressed={id === tab} onClick={() => useSettings.setState({ tab: id })}>
                <Icon size={16} />
                {tr(label)}
              </button>
            )
          })}
        </div>
        <section key={tab}>
          {tab === 'sound' ? (
            <Equalizer />
          ) : tab === 'lyrics' ? (
            <LyricsSettings />
          ) : tab === 'playback' ? (
            <PlaybackSettings />
          ) : (
            <Appearance />
          )}
        </section>
        <div className="settings-end">
          <button onClick={reset}>
            <RotateCcw size={15} />
            {tr('重設此頁')}
          </button>
          <button className="accent" onClick={close}>
            <Check size={16} />
            {tr('完成')}
          </button>
        </div>
      </div>
    </dialog>
  )
}
