import {
  Check,
  ChevronLeft,
  ChevronRight,
  FolderOpen,
  Headphones,
  Keyboard,
  ListMusic,
  SlidersHorizontal,
  X,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { changeLanguage, useLanguage, useText, type Language } from './language'
import { Glyph, PlatformMark } from './icons'
import { openLogin, useAccount } from './accounts'
import { ThemePicker } from './theme'

export const useGuide = create(() => ({ open: !location.hash && localStorage.getItem('moff.welcome') !== 'done' }))
export function showGuide() {
  useGuide.setState({ open: true })
}

function Flag({ locale }: { locale: Language }) {
  const tw = locale === 'zh-TW'
  return (
    <svg viewBox="0 0 36 24" className="flag" aria-hidden="true">
      <rect width="36" height="24" fill={tw ? '#ee151c' : '#de2910'} />
      {tw ? (
        <>
          <rect width="18" height="12" fill="#001f72" />
          <g transform="translate(9 6)" fill="white">
            {Array.from({ length: 12 }, (_, i) => (
              <path key={i} d="M-.57 -2.52 0 -4.5 .57 -2.52Z" transform={`rotate(${i * 30})`} />
            ))}
            <circle r="2.23" />
          </g>
        </>
      ) : (
        [
          [6, 6, 3.6, 0],
          [12, 2.4, 1.2, 23],
          [14.4, 4.8, 1.2, 45],
          [14.4, 8.4, 1.2, 0],
          [12, 10.8, 1.2, 23],
        ].map(([x, y, s, r]) => (
          <path
            key={y}
            fill="#ffde00"
            transform={`translate(${x} ${y}) rotate(${r}) scale(${s})`}
            d="M0-1 .225-.31 .95-.31 .363.118 .588.81 0 .382-.588.81-.363.118-.95-.31-.225-.31Z"
          />
        ))
      )}
    </svg>
  )
}
export function LanguagePicker() {
  const { locale, failed, busy, convert: tr } = useLanguage()
  return (
    <>
      <fieldset className="language-picker" aria-busy={busy}>
        <legend>{tr('顯示語言')}</legend>
        <div className="language-options">
          {(['zh-TW', 'zh-CN'] as const).map((value) => (
            <label key={value} lang={value}>
              <input
                type="radio"
                name="language"
                value={value}
                checked={locale === value}
                aria-disabled={busy}
                onChange={() => changeLanguage(value)}
              />
              <Flag locale={value} />
              <span>{value === 'zh-TW' ? '繁體中文（臺灣）' : '简体中文'}</span>
              <Check size={16} aria-hidden="true" />
            </label>
          ))}
        </div>
      </fieldset>
      {failed && <button onClick={() => changeLanguage(locale)}>{tr('字典載入失敗，重新載入')}</button>}
    </>
  )
}
const headings = ['歡迎使用 MoffMusic', '從哪裡開始聽？', '掌握播放與歌詞']
export function Welcome() {
  const tr = useText()
  const qq = useAccount('qq')
  const netease = useAccount('netease')
  const ref = useRef<HTMLDialogElement>(null)
  const [page, setPage] = useState(0)
  useEffect(() => {
    const element = ref.current!
    element.showModal()
    return () => element.close()
  }, [])
  useEffect(() => {
    ref.current?.querySelector('h1')?.focus()
  }, [page])
  function finish(destination?: 'local' | 'qq-login' | 'netease-login' | 'home') {
    localStorage.setItem('moff.welcome', 'done')
    useGuide.setState({ open: false })
    if (destination === 'qq-login') openLogin('qq')
    else if (destination === 'netease-login') openLogin('netease')
    else if (destination) location.hash = destination
  }
  return (
    <dialog ref={ref} className="welcome" aria-labelledby="guide-title" onCancel={() => finish()}>
      <button className="close" title={tr('略過引導')} onClick={() => finish()}>
        <X size={19} />
      </button>
      <div className="guide-art" aria-hidden="true">
        <div className="vinyl" />
        <div className="guide-sleeve">
          <img src="/note.svg" alt="" />
        </div>
      </div>
      <div className="guide-text">
        <h1 id="guide-title" tabIndex={-1}>
          {tr(headings[page])}
        </h1>
        {page === 0 && (
          <>
            <ThemePicker />
            <LanguagePicker />
            <small>{tr('之後可在「設定 → 外觀」變更主題和語言。')}</small>
          </>
        )}
        {page === 1 && (
          <>
            <button className="choice" onClick={() => finish('local')}>
              <FolderOpen />
              <span>
                {tr('開啟本機音樂')}
                <small>{tr('選取音檔與同名的 TTML、LRC 等歌詞檔，無需登入或上傳。')}</small>
              </span>
              <ChevronRight />
            </button>
            <button className="choice" onClick={() => finish(qq.data ? 'home' : 'qq-login')}>
              <PlatformMark source="qq" />
              <span>
                {tr(qq.data ? '前往首頁（QQ 音樂）' : '登入 QQ 音樂')}
                <small>{tr('使用手機掃碼讀取個人歌單、推薦與可播放的歌曲。')}</small>
              </span>
              <ChevronRight />
            </button>
            <button className="choice" onClick={() => finish(netease.data ? 'home' : 'netease-login')}>
              <PlatformMark source="netease" />
              <span>
                {tr(netease.data ? '前往首頁（網易雲音樂）' : '登入網易雲音樂')}
                <small>{tr('使用手機掃碼讀取網易雲歌單、喜好與可播放的歌曲。')}</small>
              </span>
              <ChevronRight />
            </button>
            <small>{tr('這是非官方客戶端。只有使用線上功能時才需要連線到 QQ 音樂與網易雲音樂。')}</small>
          </>
        )}
        {page === 2 && (
          <ul className="guide-tips">
            <li>
              <Headphones />
              {tr('點封面或曲序播放，點底部曲名展開播放器。')}
            </li>
            <li>
              <Glyph name="lyrics" />
              {tr('開啟歌詞，點任一行即可跳到該段。')}
            </li>
            <li>
              <ListMusic />
              {tr('在歌曲的「更多操作」選擇下一首播放或加入列表。')}
            </li>
            <li>
              <SlidersHorizontal />
              {tr('用音效調整等化器，在設定中選擇音質與睡眠計時。')}
            </li>
            <li>
              {window.MoffAndroid ? <Headphones /> : <Keyboard />}
              {tr(
                window.MoffAndroid
                  ? '切到其他應用程式時，可以從通知列暫停或切歌。'
                  : '空白鍵暫停或播放，Ctrl + K 搜尋，Ctrl + , 開啟設定。',
              )}
            </li>
          </ul>
        )}
        <div className="guide-nav">
          <button onClick={() => (page ? setPage(page - 1) : finish())}>
            {page > 0 && <ChevronLeft size={16} />}
            {tr(page ? '上一步' : '略過')}
          </button>
          <span aria-label={`${page + 1} / 3`}>
            {headings.map((heading, i) => (
              <i key={heading} className={i === page ? 'on' : ''} />
            ))}
          </span>
          <button className="accent" onClick={() => (page < 2 ? setPage(page + 1) : finish())}>
            {tr(page < 2 ? '繼續' : '開始聆聽')}
            {page === 2 && <Check size={16} />}
          </button>
        </div>
      </div>
    </dialog>
  )
}
