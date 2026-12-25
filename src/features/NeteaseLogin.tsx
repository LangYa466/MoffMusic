import { useQueryClient } from '@tanstack/react-query'
import { X } from 'lucide-react'
import qrcode from 'qrcode-generator'
import { useEffect, useState } from 'react'
import { api } from '../catalog'
import { useText } from '../language'
import { useRoom } from '../listen'
import { loginComplete, usePlayer } from '../player'
import { Modal } from '../transport'

function qrImage(url: string) {
  const code = qrcode(0, 'M')
  code.addData(url)
  code.make()
  return code.createDataURL(6, 8)
}

export default function NeteaseLogin({ fromRoom }: { fromRoom: boolean }) {
  const tr = useText()
  const client = useQueryClient()
  const [attempt, setAttempt] = useState(0)
  const [qr, setQr] = useState('')
  const [message, setMessage] = useState('正在取得 QR Code…')
  useEffect(() => {
    let active = true
    let key = ''
    let timer: number
    setQr('')
    setMessage('正在取得 QR Code…')
    function failed(error: Error) {
      if (!active) return
      setQr('')
      setMessage(error.message || '無法連線到網易雲音樂，請稍後再試。')
    }
    async function check() {
      const { code } = await api('/netease/login/qr', { key })
      if (!active) return
      if (code === 803) {
        key = ''
        await client.resetQueries({ queryKey: ['account', 'netease'] })
        if (!active) return
        void client.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'account' })
        loginComplete()
        useRoom.setState({ needsLogin: false, error: '' })
        if (fromRoom) usePlayer.setState({ panel: 'room' })
      } else if (code === 801 || code === 802) {
        if (code === 802) setMessage('請在手機上確認登入')
        timer = window.setTimeout(() => check().catch(failed), 1800)
      } else {
        setQr('')
        setMessage('QR Code 已失效，請更新。')
      }
    }
    async function begin() {
      const result = await api('/netease/login/qr', undefined, {})
      key = result.key
      if (!active) return
      setQr(qrImage(result.url))
      setMessage('請使用網易雲音樂 App 掃碼登入')
      timer = window.setTimeout(() => check().catch(failed), 1600)
    }
    void begin().catch(failed)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [attempt, client, fromRoom])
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
          window.onAccountChanged
            ? '桌面版會使用系統金鑰圈加密儲存登入資訊。若無法使用，關閉程式後需重新登入。'
            : '登入資訊會保留在此瀏覽器，直到登出或授權到期。',
        )}
      </small>
    </Modal>
  )
}
