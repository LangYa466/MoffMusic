import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron } from 'playwright'

const directory = mkdtempSync(join(tmpdir(), 'moffmusic-profile-'))
const linux = process.platform === 'linux'
const args = ['--headless', '--mute-audio', '--disable-gpu', `--user-data-dir=${directory}`, '.', '--offscreen-test']
if (linux) args.unshift('--ozone-platform=headless')
if (linux && process.env.GITHUB_ACTIONS) args.unshift('--no-sandbox')
const launch = () =>
  electron.launch({ args, env: { ...process.env, DISPLAY: '', WAYLAND_DISPLAY: '' }, timeout: 20000 })
const player = 'org.mpris.MediaPlayer2.Player'
function dbus(method, ...params) {
  return execFileSync(
    'gdbus',
    [
      'call',
      '--session',
      '--dest',
      'org.mpris.MediaPlayer2.MoffMusic',
      '--object-path',
      '/org/mpris/MediaPlayer2',
      '--method',
      method,
      ...params,
    ],
    { encoding: 'utf8', timeout: 4000 },
  )
}
const property = (name) => dbus('org.freedesktop.DBus.Properties.Get', player, name)
const set = (name, value) => dbus('org.freedesktop.DBus.Properties.Set', player, name, `<${value}>`)

async function roomTrackIds(page) {
  const tracks = [
    { songID: 71, title: 'First', songDuration: 60000 },
    { songID: 72, title: 'Second', songDuration: 60000 },
  ]
  let index = 0
  const lookup = Promise.withResolvers()
  await page.route('**/room.wav', (route) => route.fulfill({ contentType: 'audio/wav', body: wave(330) }))
  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    const ok = (data) => route.fulfill({ json: { code: 0, data } })
    if (path === '/api/login/status') return ok({ profile: { nickname: 'Guest' } })
    if (path === '/api/listen/invite') return ok({ url: 'https://c6.y.qq.com/base/fcgi-bin/u?__=example' })
    if (path.startsWith('/api/listen/')) {
      const action = request.postDataJSON()
      if (action.cmd === 4) index = action.songPlaying.songIndex
      return ok({ songList: tracks, songInfo: { playingSongInfo: tracks[index], playStatus: 1, songOffset: 0 } })
    }
    if (path.startsWith('/api/catalog/song/')) {
      const id = Number(path.split('/').at(-1))
      if (id === 72) await lookup.promise
      return route.fulfill({ json: { track: { id, mid: `mid${id}`, singer: [{ name: 'Artist' }], interval: 60 } } })
    }
    if (path.startsWith('/api/getMusicPlay/'))
      return ok({ playUrl: { [path.split('/').at(-1)]: { url: '/room.wav' } } })
    return ok({})
  })
  await page.reload()
  await page.locator('footer').getByTitle('一起聽').click()
  const room = page.getByRole('dialog', { name: '一起聽' })
  const input = room.getByRole('textbox', { name: '加入房間' })
  await input.fill('desktop-room')
  await input.press('Enter')
  await page.waitForFunction(() => navigator.mediaSession.playbackState === 'playing')
  const first = property('Metadata').match(/objectpath '([^']+)'/)?.[1]
  assert.ok(first)
  const pending = page.waitForRequest('**/api/catalog/song/72')
  await room.getByTitle('下一首').click()
  await pending
  const loading = property('Metadata')
  const second = loading.match(/objectpath '([^']+)'/)?.[1]
  assert.match(loading, /Second/)
  assert.ok(second && second !== first)
  lookup.resolve()
  await page.waitForFunction(
    () => navigator.mediaSession.metadata?.artist === 'Artist' && navigator.mediaSession.playbackState === 'playing',
  )
  const resolved = property('Metadata')
  assert.match(resolved, /Artist/)
  assert.equal(resolved.match(/objectpath '([^']+)'/)?.[1], second)
  assert.equal(property('CanSeek').includes('true'), true)
  console.log('MPRIS room switch kept a distinct, stable track ID before and after MID resolution')
}

function wave(frequency) {
  const samples = 8000 * 60
  const data = Buffer.alloc(44 + samples * 2)
  data.write('RIFF')
  data.writeUInt32LE(data.length - 8, 4)
  data.write('WAVEfmt ', 8)
  data.writeUInt32LE(16, 16)
  data.writeUInt16LE(1, 20)
  data.writeUInt16LE(1, 22)
  data.writeUInt32LE(8000, 24)
  data.writeUInt32LE(16000, 28)
  data.writeUInt16LE(2, 32)
  data.writeUInt16LE(16, 34)
  data.write('data', 36)
  data.writeUInt32LE(samples * 2, 40)
  for (let i = 0; i < samples; i++)
    data.writeInt16LE(Math.round(1000 * Math.sin((i * frequency * Math.PI) / 4000)), 44 + i * 2)
  return data
}
let app
try {
  app = await launch()
  const page = await app.firstWindow()
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.locator('.welcome .themes [title="深色"]').click()
  await page.locator('.welcome .close').click()
  const origin = new URL(page.url()).origin
  // An invalid legacy cookie must not survive the migration or sign anybody in.
  await page.context().addCookies([
    {
      name: 'qqmusic_session',
      value: 'offline-storage-test',
      domain: '127.0.0.1',
      path: '/api',
      httpOnly: true,
      sameSite: 'Lax',
      expires: Date.now() / 1000 + 600,
    },
  ])
  if (!(await page.locator('aside').isVisible())) await page.locator('.menu').click()
  await page.locator('aside a[href="#local"]').click()
  await page.locator('[type=file]').setInputFiles([
    { name: 'Morning.wav', mimeType: 'audio/wav', buffer: wave(440) },
    { name: 'Evening.wav', mimeType: 'audio/wav', buffer: wave(220) },
  ])
  await page.waitForFunction(() => navigator.mediaSession.playbackState === 'playing')
  assert.equal(await page.evaluate(() => navigator.mediaSession.metadata.title), 'Morning')
  await page.locator('footer').getByTitle('暫停').click()
  await page.waitForFunction(() => navigator.mediaSession.playbackState === 'paused')
  await page.locator('footer').getByTitle('播放', { exact: true }).click()
  await page.waitForFunction(() => navigator.mediaSession.playbackState === 'playing')
  await page.locator('footer').getByTitle('下一首', { exact: true }).click()
  await page.waitForFunction(
    () => navigator.mediaSession.metadata.title === 'Evening' && navigator.mediaSession.playbackState === 'playing',
  )
  await page.locator('footer').getByTitle('上一首', { exact: true }).click()
  await page.waitForFunction(
    () => navigator.mediaSession.metadata.title === 'Morning' && navigator.mediaSession.playbackState === 'playing',
  )
  if (linux) {
    assert.match(property('Metadata'), /Morning/)
    assert.match(property('PlaybackStatus'), /Playing/)
    dbus(player + '.Pause')
    await page.waitForFunction(() => navigator.mediaSession.playbackState === 'paused')
    dbus(player + '.Next')
    await page.waitForFunction(
      () => navigator.mediaSession.metadata.title === 'Evening' && navigator.mediaSession.playbackState === 'playing',
    )
    dbus(player + '.Previous')
    await page.waitForFunction(
      () => navigator.mediaSession.metadata.title === 'Morning' && navigator.mediaSession.playbackState === 'playing',
    )
    dbus(player + '.Seek', '15000000')
    await page.waitForFunction(() => document.querySelector('footer .progress input').valueAsNumber > 14)
    assert.match(property('Position'), /int64 [1-9]\d{7}/)
    const trackId = property('Metadata').match(/objectpath '([^']+)'/)?.[1]
    assert.ok(trackId)
    dbus(player + '.SetPosition', '/old/track', '3000000')
    assert.match(property('Position'), /int64 [1-9]\d{7}/)
    dbus(player + '.SetPosition', trackId, '3000000')
    await page.waitForFunction(() => document.querySelector('footer .progress input').valueAsNumber < 5)
    set('Volume', '0.33')
    set('Rate', '1.25')
    set('Shuffle', 'true')
    set('LoopStatus', '"Track"')
    await page.waitForFunction(
      () =>
        document.querySelector('footer .volume input').valueAsNumber === 0.33 &&
        document.querySelector('footer .repeat b'),
    )
    assert.match(property('Rate'), /1.25/)
    assert.match(property('Shuffle'), /true/)
    dbus(player + '.Stop')
    await page.waitForFunction(() => navigator.mediaSession.playbackState === 'none')
    assert.match(property('PlaybackStatus'), /Stopped/)
    dbus(player + '.Play')
    await page.waitForFunction(() => navigator.mediaSession.playbackState === 'playing')
    dbus(player + '.PlayPause')
    await page.waitForFunction(() => navigator.mediaSession.playbackState === 'paused')
    console.log('MPRIS playback, metadata, seek, volume, rate, shuffle and repeat passed')
  }
  await page.getByText('清空本機清單').click()
  await page.waitForFunction(() => navigator.mediaSession.metadata === null)
  if (linux) await roomTrackIds(page)
  assert.deepEqual(errors, [])
  await app.close()
  app = await launch()
  const reopened = await app.firstWindow()
  await reopened.locator('.preferences-link').waitFor()
  assert.equal(new URL(reopened.url()).origin, origin)
  assert.equal(await reopened.locator('.welcome').count(), 0)
  assert.equal(await reopened.locator('html').getAttribute('data-theme'), 'dark')
  if (!(await reopened.locator('aside').isVisible())) await reopened.locator('.menu').click()
  await reopened.locator('.account').getByText('登入 QQ 音樂').waitFor()
  const retained = await reopened.context().cookies(origin + '/api/login/status')
  assert.ok(!retained.some((c) => c.name === 'qqmusic_session'))
  const status = await reopened.evaluate(
    async () => (await fetch('/api/logout', { headers: { 'X-Moff': '1' } })).status,
  )
  assert.equal(status, 200)
  await app.close()
  app = await launch()
  const afterLogout = await app.firstWindow()
  await afterLogout.locator('.preferences-link').waitFor()
  const loggedOut = await afterLogout.context().cookies(origin + '/api/login/status')
  assert.ok(!loggedOut.some((c) => c.name === 'qqmusic_session'))
  console.log('Persistent profile, expired login cleanup, logout and media state reset passed')
} finally {
  await app?.close()
  rmSync(directory, { recursive: true, force: true, maxRetries: 3 })
}
