import { useQueryClient } from '@tanstack/react-query'
import { X } from 'lucide-react'
import qrcode from 'qrcode-generator'
import { useEffect, useState } from 'react'
import { api } from '../catalog'
import { useText } from '../language'
import { loginComplete, usePlayer } from '../player'
import { Modal } from '../transport'

function qrImage(url: string) {
  const code = qrcode(0, 'M')
  code.addData(url)
  code.make()
  return code.createDataURL(6)
}

export default function NeteaseLogin() {
  const tr = useText()
  const client = useQueryClient()
  const [attempt, setAttempt] = useState(0)
  const [qr, setQr] = useState('')
  const [message, setMessage] = useState('正在取得 QR Code…')
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    let key = ''
    let timer: number
    setQr('')
    setMessage('正在取得 QR Code…')
    function failed(error: Error) {
      if (signal.aborted) return
      setQr('')
      setMessage(error.message || '無法連線到網易雲音樂，請稍後再試。')
    }
    async function check() {
      const { code } = await api('/netease/login/qr', { key }, undefined, signal)
      if (signal.aborted) return
      if (code === 803) {
        setQr('')
        setMessage('正在確認登入狀態…')
        await client.invalidateQueries({ queryKey: ['account', 'netease'] })
        if (signal.aborted) return
        const status = client.getQueryData<{ profile: unknown }>(['account', 'netease'])
        if (!status?.profile) throw new Error('無法確認網易雲音樂帳號，請重新掃碼。')
        loginComplete('netease')
      } else if (code === 801 || code === 802) {
        if (code === 802) setMessage('請在手機上確認登入')
        timer = window.setTimeout(() => check().catch(failed), 1800)
      } else {
        setQr('')
        setMessage('QR Code 已失效，請更新。')
      }
    }
    async function begin() {
      const result = await api('/netease/login/qr', undefined, {}, signal)
      key = result.key
      if (signal.aborted) return
      setQr(qrImage(result.url))
      setMessage('請使用網易雲音樂 App 掃碼登入')
      timer = window.setTimeout(() => check().catch(failed), 1600)
    }
    void begin().catch(failed)
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [attempt, client])
  return (
    <Modal className="login" name={tr('登入 網易雲音樂')}>
      <button className="close" title={tr('關閉登入')} onClick={() => usePlayer.setState({ panel: '' })}>
        <X />
      </button>
      <h2>{tr('登入 網易雲音樂')}</h2>
      {qr && <img src={qr} alt={tr('登入 QR Code')} />}
      <p role="status">{tr(message)}</p>
      <button onClick={() => setAttempt((n) => n + 1)}>{tr('更新 QR Code')}</button>
      <small>
        {tr(
          window.MoffAndroid
            ? '登入後會用 Android 金鑰庫加密保存。可用另一台裝置掃碼，或在官方 App 從相簿辨識截圖。'
            : window.onAccountChanged
              ? '桌面版會使用系統金鑰圈加密儲存登入資訊。若無法使用，關閉程式後需重新登入。'
              : '網頁版只在本機伺服器執行期間保留登入，停止伺服器後需重新掃碼。',
        )}
      </small>
    </Modal>
  )
}
