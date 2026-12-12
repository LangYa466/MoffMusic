import { app, ipcMain } from 'electron'
import updater from 'electron-updater'
import { existsSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const interval = 6 * 60 * 60 * 1000

export function setupUpdates(contents, origin, smoke) {
  const disabled = join(app.getPath('userData'), 'disable-updates')
  const supported = app.isPackaged && (process.platform === 'win32' || Boolean(process.env.APPIMAGE))
  let state = {
    version: app.getVersion(), enabled: supported && !existsSync(disabled),
    status: supported ? 'idle' : 'manual', next: '', percent: 0,
  }
  function notify(changes) {
    state = { ...state, ...changes }
    if (!contents.isDestroyed()) contents.send('updates:state', state)
  }
  function handle(action, handler) {
    ipcMain.handle(`updates:${action}`, (event, ...args) => {
      if (event.sender !== contents || event.senderFrame !== contents.mainFrame || new URL(event.senderFrame.url).origin !== origin) {
        throw new Error('Unknown update request origin')
      }
      return handler(...args)
    })
  }
  handle('read', () => state)
  if (!supported) return
  const { autoUpdater } = updater
  autoUpdater.autoDownload = !smoke
  autoUpdater.autoInstallOnAppQuit = !smoke
  autoUpdater.allowPrerelease = false
  autoUpdater.allowDowngrade = false
  autoUpdater.on('update-available', info => notify({ status: 'downloading', next: info.version }))
  autoUpdater.on('download-progress', progress => {
    const percent = Math.floor(progress.percent)
    if (state.percent !== percent) notify({ percent })
  })
  autoUpdater.on('update-not-available', () => notify({ status: 'current' }))
  autoUpdater.on('update-downloaded', info => notify({ status: 'ready', next: info.version, percent: 100 }))
  autoUpdater.on('error', () => notify({ status: 'error' }))

  async function check() {
    if (['checking', 'downloading', 'ready'].includes(state.status)) return state
    notify({ status: 'checking', percent: 0, next: '' })
    try {
      const result = await autoUpdater.checkForUpdates()
      if (!result) notify({ status: 'error' })
      await result?.downloadPromise
    } catch {
      notify({ status: 'error' })
    }
    return state
  }
  handle('check', check)
  handle('enable', enabled => {
    if (typeof enabled !== 'boolean') throw new TypeError('Expected boolean')
    if (enabled) rmSync(disabled, { force: true })
    else writeFileSync(disabled, '', { mode: 0o600 })
    notify({ enabled })
    if (enabled && !smoke) void check()
    return state
  })
  if (!smoke) {
    const automatic = () => { if (state.enabled) void check() }
    setTimeout(automatic, 10000).unref()
    setInterval(automatic, interval).unref()
  }
  return check
}
