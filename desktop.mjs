import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, safeStorage, session, shell } from 'electron'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createAccountStore } from './account-store.mjs'
import { startServer } from './server.mjs'
import { setupUpdates } from './updates.mjs'
import { startMpris } from './mpris.mjs'

const smoke = process.argv.includes('--smoke-test')
const offscreen = smoke || process.argv.includes('--offscreen-test')
const project = 'https://github.com/LangYa466/MoffMusic'
let window
let server
let quitting = false
const mac = process.platform === 'darwin'
const linuxMedia = process.platform === 'linux' && Boolean(process.env.DBUS_SESSION_BUS_ADDRESS)

if (linuxMedia) app.commandLine.appendSwitch('disable-features', 'HardwareMediaKeyHandling')
else app.commandLine.appendSwitch('enable-features', 'HardwareMediaKeyHandling,MediaSessionService')

function raise() {
  if (!window || window.isDestroyed() || offscreen) return
  if (window.isMinimized()) window.restore()
  window.show()
  window.focus()
}

app.setName('MoffMusic')
app.setAppUserModelId('io.langya.moffmusic')
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', raise)
  app.on('activate', raise)
  app.on('before-quit', () => {
    quitting = true
  })
  app.on('window-all-closed', () => app.quit())
  app.on('will-quit', (event) => {
    const saving = server?.closeAccount?.()
    if (saving) {
      event.preventDefault()
      void saving.then(() => app.quit())
    }
    server?.close()
    server?.closeAllConnections()
  })
  app
    .whenReady()
    .then(launch)
    .catch((error) => {
      if (offscreen) console.error(error)
      else dialog.showErrorBox('MoffMusic', `無法啟動播放器：${error.message}`)
      app.exit(1)
    })
}

async function launch() {
  if (offscreen && mac) app.dock.hide()
  const directory = app.getPath('userData')
  const portFile = join(directory, 'port')
  const port = existsSync(portFile) ? Number(readFileSync(portFile, 'utf8')) : 0
  const key = randomBytes(32).toString('hex')
  server = await startServer({
    directory,
    port,
    key,
    accountStore: createAccountStore(directory, safeStorage),
    neteaseStore: createAccountStore(directory, safeStorage, 'netease.enc'),
    onAccountChange: () => {
      if (window && !window.isDestroyed()) window.webContents.send('account:changed')
    },
  })
  const address = server.address()
  if (!port) writeFileSync(portFile, String(address.port), { mode: 0o600 })
  const origin = `http://127.0.0.1:${address.port}`
  const profile = session.defaultSession
  profile.setPermissionRequestHandler((_contents, _permission, respond) => respond(false))
  profile.setPermissionCheckHandler(() => false)
  profile.webRequest.onBeforeSendHeaders((details, done) => {
    if (new URL(details.url).origin === origin) details.requestHeaders['X-Moff-Desktop'] = key
    done({ requestHeaders: details.requestHeaders })
  })
  profile.cookies.on('changed', (_event, cookie) => {
    if (cookie.name === 'qqmusic_session')
      void profile.cookies.flushStore().catch(() => console.warn('Unable to persist account state'))
  })
  Menu.setApplicationMenu(
    mac
      ? Menu.buildFromTemplate([
          { role: 'appMenu' },
          { role: 'editMenu' },
          { role: 'viewMenu' },
          { role: 'windowMenu' },
          { role: 'help', submenu: [{ label: 'MoffMusic', click: () => shell.openExternal(project) }] },
        ])
      : null,
  )
  window = new BrowserWindow({
    width: 1260,
    height: 830,
    minWidth: 680,
    minHeight: 480,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#19191b' : '#ffffff',
    icon: join(app.getAppPath(), 'build', 'icon.png'),
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      offscreen,
      additionalArguments: linuxMedia ? ['--moff-mpris'] : [],
      preload: join(app.getAppPath(), 'preload.cjs'),
    },
  })
  const contents = window.webContents
  ipcMain.on('room:active', (event, active) => {
    if (event.sender === contents && event.senderFrame === contents.mainFrame && typeof active === 'boolean')
      contents.setBackgroundThrottling(!active)
  })
  if (mac)
    window.on('close', (event) => {
      if (!quitting && !offscreen) {
        event.preventDefault()
        window.hide()
      }
    })
  if (linuxMedia) {
    const player = startMpris({
      directory,
      raise,
      quit: () => app.quit(),
      send: (action, value) => {
        if (!contents.isDestroyed()) contents.send('media:command', action, value)
      },
    })
    ipcMain.on('media:state', (event, data) => {
      if (
        event.sender === contents &&
        event.senderFrame === contents.mainFrame &&
        new URL(event.senderFrame.url).origin === origin
      )
        player.publish(data)
    })
    app.once('will-quit', player.dispose)
  }
  const checkUpdates = setupUpdates(contents, origin, smoke)
  contents.on('will-navigate', (event, url) => {
    if (new URL(url).origin !== origin) event.preventDefault()
  })
  contents.setWindowOpenHandler(({ url }) => {
    if (
      url === project ||
      url.startsWith(project + '/') ||
      url === 'https://amllhub.bikonoo.com/' ||
      url === 'https://amll-ttml-tool.stevexmh.net/'
    )
      void shell.openExternal(url)
    return { action: 'deny' }
  })
  if (!offscreen) window.once('ready-to-show', raise)
  await window.loadURL(origin + '/')
  if (smoke) {
    const result = await contents.executeJavaScript(`(async () => {
      const status = await fetch('/api/login/status', { headers: { 'X-Moff': '1' } })
      const deadline = Date.now() + 12000
      while (Date.now() < deadline) {
        if (document.documentElement.dataset.languageReady && document.querySelector('.welcome')) {
          const updates = await window.desktopUpdates.read()
          return { title: document.title, api: status.status, guide: !!document.querySelector('.welcome'), sandbox: typeof require === 'undefined', version: updates.version }
        }
        await new Promise(resolve => setTimeout(resolve, 50))
      }
      throw new Error('Desktop view did not initialize: ' + document.body.innerText.slice(0, 120))
    })()`)
    if (
      result.title !== 'MoffMusic' ||
      result.api !== 200 ||
      !result.sandbox ||
      !result.guide ||
      result.version !== app.getVersion()
    )
      throw new Error(JSON.stringify(result))
    if (process.argv.includes('--verify-updates')) {
      if (!checkUpdates) throw new Error('Auto-update not available for this package')
      const checked = await checkUpdates()
      if (checked.status !== 'current') throw new Error(`Unexpected update result: ${checked.status}`)
      console.log(`GitHub update feed verified: ${checked.version}`)
    }
    console.log('MoffMusic desktop smoke passed')
    app.quit()
  }
}
