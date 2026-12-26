import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright'
import { serveWave, wave } from './wave.mjs'

const base = process.env.MOFF_URL || 'http://127.0.0.1:5173'
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] })
const errors = []
const actions = []
const duration = 145
const tracks = ['海邊的早晨', '飛行日記', 'Evening Light', '星空', 'A very long title '.repeat(12).trim()].map(
  (name, index) => ({
    name,
    mid: `mid${index + 1}`,
    file: { media_mid: `media${index + 1}` },
    id: index + 1,
    interval: duration,
    singer: [{ name: '小樂團' }],
  }),
)
const url = 'https://c6.y.qq.com/base/fcgi-bin/u?__=example'
const cloudList = ['Only on NetEase', tracks[2].name, tracks[0].name].map((name, i) => ({
  id: 101 + i,
  name,
  ar: tracks[0].singer,
  dt: duration * 1000,
}))
const searches = []
const gate = Promise.withResolvers()
const audio = wave(duration)
const id = 'LUGC0000Example'
let songID = 1
let playStatus = 0
let songOffset = 0
let songStartTime = Date.now()
let failInvite = true
let failQuit = true
let order = tracks.map((track) => track.id)
let mediaVersion = 1
let playVersion = 1
let playMode = 0
let rejectNext = false
mkdirSync('test-results', { recursive: true })

function snapshot(full = false) {
  return {
    roomInfo: { showID: id },
    users: [{ nick: '聽眾甲' }, { nick: '聽眾乙' }],
    songInfo: {
      playingSongInfo: {
        songID,
        songIndex: order.indexOf(songID),
        songType: 1,
        title: tracks[songID - 1].name,
        songDuration: duration * 1000,
      },
      playStatus,
      songOffset: Math.min(duration * 1000, songOffset + (playStatus ? Date.now() - songStartTime : 0)),
      songStartTime: songStartTime - 60000,
      songPlayVersion: playVersion,
    },
    mediaVersion,
    playMode,
    heartBeatInterval: 30,
    ...(full && {
      songList: order.map((id, index) => ({
        songID: id,
        songType: 1,
        songIndex: index,
        title: tracks[id - 1].name,
        songDuration: duration * 1000,
      })),
    }),
  }
}

async function client(host) {
  let signedIn = host
  let failLookup = !host
  const page = await browser.newPage({
    viewport: host ? { width: 1220, height: 800 } : { width: 360, height: 704 },
    colorScheme: host ? 'light' : 'dark',
    reducedMotion: 'reduce',
    permissions: ['clipboard-read', 'clipboard-write'],
  })
  page.setDefaultTimeout(5000)
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('https://**/*', (route) => route.abort())
  await page.route('**/room.wav', (route) => serveWave(route, audio))
  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const { pathname: path, searchParams } = new URL(request.url())
    const ok = (data) => route.fulfill({ json: { code: 0, data } })
    if (path === '/api/login/status') return ok({ profile: signedIn ? { nickname: host ? '聽眾甲' : '聽眾乙' } : null })
    if (path === '/api/login/qr/key') return ok({ unikey: 'fixture' })
    if (path === '/api/login/qr/create') return ok({ qrimg: '/note.svg' })
    if (path === '/api/login/qr/check') {
      signedIn = true
      return route.fulfill({ json: { code: 803 } })
    }
    if (path === '/api/user/daily-songs') return route.fulfill({ json: { songs: tracks, more: false } })
    if (path === '/api/netease/collection') return route.fulfill({ json: { name: '雲端歌單', tracks: cloudList } })
    if (path === '/api/netease/url') return route.fulfill({ json: { url: '/room.wav' } })
    if (path === '/api/search') {
      const keyword = searchParams.get('keyword')
      searches.push(keyword)
      if (keyword.startsWith('Only on NetEase')) await gate.promise
      return route.fulfill({ json: { items: tracks.filter((track) => keyword.startsWith(track.name)) } })
    }
    if (path.startsWith('/api/getMusicPlay/')) {
      const mid = path.split('/').at(-1)
      const track = tracks.find((track) => track.mid === mid)
      if (!track || searchParams.get('mediaId') !== track.file.media_mid) errors.push(`Invalid stream: ${mid}`)
      return ok({ playUrl: { [mid]: { url: '/room.wav' } } })
    }
    if (path.startsWith('/api/catalog/song/')) {
      const track = tracks.find((item) => item.id === Number(path.split('/').at(-1)))
      if (failLookup && track === tracks[1]) {
        failLookup = false
        return route.fulfill({ status: 502, json: { code: 502 } })
      }
      return route.fulfill({ json: { track } })
    }
    if (!path.startsWith('/api/listen/')) return ok({})
    const body = request.postDataJSON()
    switch (path.split('/').at(-1)) {
      case 'create':
        order = body.songInfos.map((track) => track.songID)
        songID = body.songPlaying.songID
        songOffset = 0
        playStatus = 0
        return ok({ entryInfo: snapshot(true) })
      case 'resolve':
        if (body.text !== url) errors.push('Share URL not extracted')
        return ok({ showID: id, fromEncryptedUin: 'guest**' })
      case 'entry':
        if (body.showID !== id || body.fromEncryptedUin !== 'guest**') errors.push('Invalid entry')
        return ok({ entryInfo: { roomInfo: { showID: id }, heartBeatInterval: 30 } })
      case 'heartbeat':
        return ok(snapshot())
      case 'songOper': {
        if (body.cmd === 0) return ok({ roomMediaInfo: snapshot(true) })
        actions.push({ host, ...body })
        if (rejectNext) {
          rejectNext = false
          return route.fulfill({ status: 409, json: { code: 10003, message: 'conflict' } })
        }
        if (playStatus) songOffset += Date.now() - songStartTime
        songStartTime = Date.now()
        playVersion++
        if (body.cmd === 1) {
          if (body.mediaVersion !== mediaVersion) errors.push('stale queue version')
          order = body.songList.map((track) => track.songID)
          songID = body.songPlaying.songID
          mediaVersion++
          return ok(snapshot(true))
        }
        if (body.cmd === 2) playStatus = 1
        if (body.cmd === 3) playStatus = 0
        if (body.cmd === 4) {
          if (order[body.songPlaying.songIndex] !== body.songPlaying.songID) errors.push('wrong song index')
          songID = body.songPlaying.songID
          songOffset = 0
          playStatus = 1
        }
        if (body.cmd === 6) playMode = body.playMode
        if (body.cmd === 7) songOffset = body.seekTime
        return ok(snapshot())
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
  await room(guest).getByText('小樂團', { exact: true }).waitFor()
  await room(guest).getByRole('listitem').nth(4).waitFor()
  assert.equal(actions.filter((op) => !op.host).length, 0, 'joining must not echo play or seek')
  const pausedAt = performance.now()
  await operate(guest, 3, () => click(guest, '暫停'))
  await playing(host, tracks[0].name, 'paused')
  const pauseMs = Math.round(performance.now() - pausedAt)
  const slider = room(host).getByRole('slider')
  await slider.press('Home')
  for (let i = 0; i < 4; i++) await operate(host, 7, () => slider.press('PageUp'))
  await guest.waitForFunction(() => document.querySelector('dialog.room input[type="range"]').valueAsNumber === 58)
  await operate(guest, 2, () => click(guest, '播放'))
  await playing(host, tracks[0].name, 'playing')
  for (const page of [guest, host]) {
    const value = await room(page)
      .getByRole('slider')
      .evaluate((el) => [el.valueAsNumber, Number(el.max)])
    assert.ok(value[0] >= 58 && value[0] < 62, `resume drift: ${value[0]}`)
    assert.equal(value[1], duration)
  }
  await operate(host, 4, () => click(host, '下一首'))
  await room(guest).getByRole('alert').filter({ hasText: '502' }).waitFor()
  await click(guest, '播放')
  await playing(guest, tracks[1].name, 'playing')
  assert.equal(await room(guest).getByRole('alert').count(), 0)
  assert.equal(await room(guest).getByRole('listitem').count(), tracks.length)
  await operate(guest, 4, () => room(guest).getByRole('listitem').last().getByRole('button').click())
  await playing(guest, tracks.at(-1).name, 'playing')
  await guest.setViewportSize({ width: 320, height: 650 })
  await shot(guest, 'long-title')
  assert.deepEqual(
    actions.filter((op) => !op.host).map((op) => op.cmd),
    [3, 2, 4],
  )
  await playing(host, tracks.at(-1).name, 'playing')
  await click(guest, '收起視窗')
  await guest.locator('footer').getByTitle('播放列表').click()
  const queue = guest.getByRole('dialog', { name: '播放列表' })
  await queue.getByRole('heading', { name: '房間歌單' }).waitFor()
  assert.deepEqual(
    await queue.locator('.thumb').evaluateAll((items) => items.map((item) => item.title)),
    tracks.map((track) => `播放 ${track.name}`),
  )
  await queue.locator('.current').getByTitle('上移').click()
  await room(host).getByRole('listitem').nth(3).locator('[aria-current=true]').waitFor()
  await queue.getByTitle('關閉播放列表').click()
  await guest.setViewportSize({ width: 1220, height: 800 })
  await guest.locator('footer').getByTitle('隨機播放').click()
  await host.locator('footer [title="隨機播放"][aria-pressed=true]').waitFor({ state: 'attached' })
  await guest.locator('footer').getByTitle('隨機播放').click()
  await host.locator('footer [title="隨機播放"][aria-pressed=false]').waitFor({ state: 'attached' })
  await open(guest)
  rejectNext = true
  await operate(host, 4, () => click(host, '上一首'))
  await playing(host, tracks.at(-1).name, 'playing')
  await room(host)
    .getByText(/未接受這次操作/)
    .waitFor()
  const beforeEnd = actions.filter((op) => op.cmd === 4).length
  await operate(host, 4, () => slider.press('End'))
  await playing(host, tracks[3].name, 'playing')
  await playing(guest, tracks[3].name, 'playing')
  assert.equal(actions.filter((op) => op.cmd === 4).length, beforeEnd + 1, 'advance only once')
  await shot(host, 'advanced')
  console.log(
    `Room: remote pause observed in ${pauseMs}ms; 0:58 resume, queue, mode, conflict and natural advance passed`,
  )
  await operate(host, 3, () => click(host, '暫停'))
  await playing(guest, tracks[3].name, 'paused')
  await click(host, '收起視窗')
  const cloudPage = `${base}/#playlist?source=netease&id=99`
  await host.goto(cloudPage)
  await host.getByRole('heading', { name: '雲端歌單' }).waitFor()
  const playAll = host.getByRole('button', { name: '全部播放', exact: true })
  const beforeImport = actions.length
  await playAll.click()
  await room(host).getByRole('progressbar').waitFor()
  await shot(host, 'matching')
  gate.resolve()
  await room(host).getByText('2 首可一起聽，略過 1 首').waitFor()
  await click(host, '取消')
  await click(host, '收起視窗')
  await host.setViewportSize({ width: 360, height: 700 })
  await playAll.click()
  await room(host).getByText('2 首可一起聽，略過 1 首').waitFor()
  await shot(host, 'import')
  assert.equal(actions.length, beforeImport, 'previews and cancellation do not mutate the room')
  await operate(host, 1, () => click(host, '取代並播放'))
  await playing(host, tracks[2].name, 'playing')
  await playing(guest, tracks[2].name, 'playing')
  assert.deepEqual(order, [3, 1])
  await room(guest).getByRole('listitem').nth(2).waitFor({ state: 'detached' })
  assert.equal(await room(guest).getByRole('listitem').count(), 2)
  await operate(host, 4, () => slider.press('End'))
  await playing(guest, tracks[0].name, 'playing')
  await click(host, '收起視窗')
  await host.locator('main').getByRole('button', { name: '隨機播放', exact: true }).click()
  await room(host).getByText('將取代房間歌單並隨機播放。').waitFor()
  await operate(host, 6, () => click(host, '取代並播放'))
  await guest.locator('footer [title="隨機播放"][aria-pressed=true]').waitFor({ state: 'attached' })
  assert.deepEqual(order, [3, 1])
  console.log('Room: NetEase playlist preview, cancellation, replacement and automatic advance passed')
  await click(guest, '離開房間')
  await room(guest).getByRole('alert').waitFor()
  await click(guest, '離開房間')
  await field.waitFor()
  await click(host, '關閉房間')
  await click(host, '取消')
  await click(host, '關閉房間')
  await click(host, '確定關閉')
  await room(host).getByRole('textbox', { name: '加入房間' }).waitFor()
  const beforeReload = searches.length
  await host.reload()
  await host.locator('html[data-language-ready="zh-TW"]').waitFor()
  await playAll.click()
  await playing(host, cloudList[0].name, 'playing')
  await open(host)
  await click(host, '建立房間')
  await room(host).getByText('2 首可一起聽，略過 1 首').waitFor()
  await playing(host, tracks[2].name, 'playing')
  assert.deepEqual(order, [3, 1])
  assert.deepEqual(searches.slice(beforeReload), ['Only on NetEase 小樂團'], 'only successful matches survive restart')
  await shot(host, 'matched')
  await click(host, '關閉房間')
  await click(host, '確定關閉')
  await room(host).getByRole('textbox', { name: '加入房間' }).waitFor()
  assert.deepEqual(errors, [])
  console.log('Room: two-client playback, seek, invitations, queue, retry and close passed')
} finally {
  await browser.close()
}
