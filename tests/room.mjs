import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright'
import { wave } from './wave.mjs'

const base = process.env.MOFF_URL || 'http://127.0.0.1:5173'
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] })
const errors = []
const actions = []
const tracks = ['海邊的早晨', '飛行日記', 'Evening Light', '星空', 'A very long title '.repeat(12).trim()].map(
  (name, index) => ({
    name,
    mid: `mid${index + 1}`,
    id: index + 1,
    interval: 60,
    singer: [{ name: '小樂團' }],
  }),
)
const url = 'https://c6.y.qq.com/base/fcgi-bin/u?__=example'
const audio = wave(60)
const id = 'LUGC0000Example'
let songID = 1
let playStatus = 0
let songOffset = 0
let songStartTime = Date.now()
let failInvite = true
let failQuit = true
mkdirSync('test-results', { recursive: true })

function snapshot() {
  return {
    roomInfo: { showID: id },
    users: [{ nick: '聽眾甲' }, { nick: '聽眾乙' }],
    songInfo: {
      playingSongInfo: { songID, title: tracks[songID - 1].name, songDuration: 60000 },
      playStatus,
      songOffset,
      songStartTime,
    },
    heartBeatInterval: 30,
    songList: tracks.map(({ id, name }) => ({ songID: id, title: name, songDuration: 60000 })),
  }
}

async function client(host) {
  let signedIn = host
  const page = await browser.newPage({
    viewport: host ? { width: 1220, height: 800 } : { width: 360, height: 704 },
    colorScheme: host ? 'light' : 'dark',
    reducedMotion: 'reduce',
    permissions: ['clipboard-read', 'clipboard-write'],
  })
  page.setDefaultTimeout(5000)
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('https://**/*', (route) => route.abort())
  await page.route('**/room.wav', (route) => {
    const range = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range)
    if (!range) return route.fulfill({ contentType: 'audio/wav', body: audio })
    const start = Number(range[1])
    const end = Math.min(Number(range[2] || audio.length - 1), audio.length - 1)
    return route.fulfill({
      status: 206,
      headers: { 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${audio.length}` },
      contentType: 'audio/wav',
      body: audio.subarray(start, end + 1),
    })
  })
  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    const ok = (data) => route.fulfill({ json: { code: 0, data } })
    if (path === '/api/login/status') return ok({ profile: signedIn ? { nickname: host ? '聽眾甲' : '聽眾乙' } : null })
    if (path === '/api/login/qr/key') return ok({ unikey: 'fixture' })
    if (path === '/api/login/qr/create') return ok({ qrimg: '/note.svg' })
    if (path === '/api/login/qr/check') {
      signedIn = true
      return route.fulfill({ json: { code: 803 } })
    }
    if (path === '/api/user/daily-songs') return route.fulfill({ json: { songs: tracks, more: false } })
    if (path.startsWith('/api/getMusicPlay/')) {
      const mid = path.split('/').at(-1)
      if (!tracks.some((track) => track.mid === mid)) errors.push(`Invalid stream: ${mid}`)
      return ok({ playUrl: { [mid]: { url: '/room.wav' } } })
    }
    if (path.startsWith('/api/getSongInfo/x/')) {
      const track = tracks.find((item) => item.id === Number(path.split('/').at(-1)))
      return route.fulfill({ json: { response: { songinfo: { data: { track_info: track } } } } })
    }
    if (!path.startsWith('/api/listen/')) return ok({})
    const body = request.postDataJSON()
    switch (path.split('/').at(-1)) {
      case 'create':
        songID = body.songPlaying.songID
        return ok({ entryInfo: snapshot() })
      case 'resolve':
        if (body.text !== url) errors.push('Share URL not extracted')
        return ok({ showID: id, fromEncryptedUin: 'guest**' })
      case 'entry':
        if (body.showID !== id || body.fromEncryptedUin !== 'guest**') errors.push('Invalid entry')
        return ok({ entryInfo: snapshot() })
      case 'heartbeat':
        return ok(snapshot())
      case 'songOper': {
        actions.push({ host, ...body })
        if (playStatus) songOffset += Date.now() - songStartTime
        songStartTime = Date.now()
        if (body.cmd === 2) playStatus = 1
        if (body.cmd === 3) playStatus = 0
        if (body.cmd === 4) {
          songID = body.songPlaying.songID
          songOffset = 0
          playStatus = 1
        }
        if (body.cmd === 7) songOffset = body.seekTime
        return ok({ songInfo: snapshot().songInfo })
      }
      case 'invite':
        if (host && failInvite) {
          failInvite = false
          return route.fulfill({ status: 502, json: { message: '邀請連結產生失敗' } })
        }
        return ok({ url })
      case 'quit':
        if (!host && failQuit) {
          failQuit = false
          return route.fulfill({ status: 502, json: { message: '請重新離開房間' } })
        }
        return ok({})
      default:
        return route.fulfill({ status: 404 })
    }
  })
  await page.goto(`${base}/#daily`)
  await page.locator('html[data-language-ready="zh-TW"]').waitFor()
  return page
}

const room = (page) => page.getByRole('dialog', { name: '一起聽' })
const click = (page, name) => room(page).getByRole('button', { name, exact: true }).click()
const open = (page) => page.locator('footer').getByTitle('一起聽').click()
const shot = async (page, name) => {
  assert.ok(await room(page).evaluate((el) => el.scrollWidth <= el.clientWidth))
  await room(page).screenshot({ path: `test-results/room-${name}.png` })
}
const playing = (page, title, status) =>
  page.waitForFunction(
    ([name, state]) =>
      navigator.mediaSession.metadata?.title === name && navigator.mediaSession.playbackState === state,
    [title, status],
  )
async function operate(page, cmd, work) {
  const ack = page.waitForResponse(
    (response) => response.url().endsWith('/api/listen/songOper') && response.request().postDataJSON().cmd === cmd,
  )
  await work()
  await ack
}

try {
  const host = await client(true)
  await host.getByText('全部播放', { exact: true }).click()
  await playing(host, tracks[0].name, 'playing')
  await open(host)
  await shot(host, 'start')
  await click(host, '建立房間')
  await room(host).getByText('邀請連結產生失敗').waitFor()
  assert.equal(await room(host).getByText('正在準備邀請連結…').count(), 0)
  await click(host, '重新取得邀請連結')
  await click(host, '複製連結')
  await room(host).getByText('已複製', { exact: true }).waitFor()
  assert.equal(await host.evaluate(() => navigator.clipboard.readText()), url)
  await click(host, '複製分享文字')
  await room(host).getByText('已複製分享文字').waitFor()
  const share = await host.evaluate(() => navigator.clipboard.readText())
  assert.ok(share.includes(url) && share.includes(tracks[0].name))
  await shot(host, 'host')
  await click(host, '收起視窗')
  await open(host)
  await room(host).getByText('關閉房間').waitFor()
  const guest = await client(false)
  await open(guest)
  await room(guest)
    .getByRole('textbox', { name: /已有邀請/ })
    .fill(share)
  await click(guest, '登入 QQ 音樂')
  await guest.getByRole('dialog', { name: '登入 QQ 音樂' }).waitFor()
  const field = room(guest).getByRole('textbox', { name: '加入房間' })
  assert.equal(await field.inputValue(), share)
  await field.fill('not a room')
  assert.ok(await field.evaluate((el) => el.offsetHeight >= 32 && getComputedStyle(el).opacity === '1'))
  await field.press('Enter')
  await room(guest).getByRole('alert').waitFor()
  await click(guest, '清除邀請')
  assert.equal(await field.inputValue(), '')
  await shot(guest, 'join')
  await field.fill(share)
  await field.press('Enter')
  await playing(guest, tracks[0].name, 'playing')
  assert.equal(actions.filter((op) => !op.host).length, 0, 'joining must not echo play or seek')
  await operate(guest, 3, () => click(guest, '暫停'))
  await click(host, '更新房間狀態')
  await playing(host, tracks[0].name, 'paused')
  await operate(host, 7, () => room(host).getByRole('slider').press('PageUp'))
  await click(guest, '更新房間狀態')
  await guest.waitForFunction(() => document.querySelector('dialog.room input[type="range"]').valueAsNumber >= 5)
  await operate(guest, 2, () => click(guest, '播放'))
  await click(host, '更新房間狀態')
  await playing(host, tracks[0].name, 'playing')
  await operate(host, 4, () => click(host, '下一首'))
  await click(guest, '更新房間狀態')
  await playing(guest, tracks[1].name, 'playing')
  assert.equal(await room(guest).getByRole('listitem').count(), tracks.length)
  await operate(guest, 4, () => room(guest).getByRole('listitem').last().getByRole('button').click())
  await playing(guest, tracks.at(-1).name, 'playing')
  await guest.setViewportSize({ width: 320, height: 650 })
  await shot(guest, 'long-title')
  assert.deepEqual(
    actions.filter((op) => !op.host).map((op) => op.cmd),
    [3, 2, 4],
  )
  await click(guest, '離開房間')
  await room(guest).getByRole('alert').waitFor()
  await click(guest, '離開房間')
  await field.waitFor()
  await click(host, '關閉房間')
  await click(host, '取消')
  await click(host, '關閉房間')
  await click(host, '確定關閉')
  await room(host).getByRole('textbox', { name: '加入房間' }).waitFor()
  assert.deepEqual(errors, [])
  console.log('Room: two-client playback, seek, invitations, queue, retry and close passed')
} finally {
  await browser.close()
}
