import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _android, _electron } from 'playwright'
import { serveWave, wave } from '../tests/wave.mjs'

const serial = process.env.ANDROID_SERIAL
assert.match(serial ?? '', /^emulator-\d+$/, 'Set ANDROID_SERIAL to a disposable Android emulator')
const adb = (...args) => execFileSync('adb', ['-s', serial, ...args], { timeout: 45000, maxBuffer: 12 << 20 })
const shell = (cmd) => adb('shell', cmd).toString().trim()
assert.equal(shell('getprop ro.kernel.qemu'), '1')
const pkg = 'io.langya.moffmusic.test'
const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
const temp = mkdtempSync(join(tmpdir(), 'moff-gallery-'))
const outputs = []
const titles = [
  '海岸線以北',
  '夏夜航行',
  '星空郵局',
  '微光漫遊',
  '夜行列車',
  '潮間帶',
  '山的另一邊',
  '月光標本',
  '窗邊的雨',
  '日落之前',
  '淺眠',
  '回聲地圖',
]
const artists = ['島嶼信號', '小川樹', 'Ivy Lin', '留聲旅人', '溫室散步', 'Midnight Studio']
const lists = [
  '開往海邊的慢車',
  '晚霞與橘子汽水',
  '留給星空的歌',
  '一個人的日落',
  '夜色裡的公路',
  '午後咖啡廳',
  '山林的呼吸',
  '安靜讀書時光',
  '雨天的房間',
  '微醺散步',
  '輕柔睡前曲',
  '城市清晨',
]
const palette = [
  '112e59 5b9bb1 f8d9a0 17435b',
  'a94244 f9a066 f8e59f 78364b',
  '141531 7359a0 f1c9b6 353456',
  '364d5a b2c7b6 fdf6d2 47545d',
  '18162d 4c436d f78668 1a1f40',
  '08747b 91c8ba f4e6bc 065560',
  '383745 9a907f ffd38d 3c4441',
  '5e496e e3958c f7d0ae 462955',
  '1b354a 697f9d c9d2d1 35485b',
  'b9483f e8966c f9f08a 571c30',
  '6f889c bfc9c9 ffe2df 4a6584',
  '244526 98a877 f3dc91 324527',
]

// Original artwork for the fixture catalog, not an overlay on the app.
function cover(i) {
  const [a, b, c, d] = palette[i].split(' ')
  const x = [335, 180, 280, 350, 120][i % 5]
  const y = 175 + (i % 3) * 30
  const hills = Array.from({ length: 5 }, (_, n) => {
    const points = Array.from(
      { length: 21 },
      (_, j) => `${j * 26},${272 + n * 42 + Math.round(40 * Math.sin(j / 4 + i + n) + 14 * Math.sin(j * 0.7 + i))}`,
    )
    return `<polygon points="0,512 ${points.join(' ')} 512,512" fill="#${d}" opacity="${0.25 + n * 0.15}"/>`
  }).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512"><defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="#${a}"/><stop offset=".55" stop-color="#${b}"/><stop offset="1" stop-color="#${c}"/></linearGradient></defs><rect width="512" height="512" fill="url(#sky)"/><circle cx="${x}" cy="${y}" r="${52 + (i % 4) * 18}" fill="#${c}"/>${hills}<g fill="white" font-family="sans-serif"><text x="36" y="58" font-size="16" letter-spacing="6">ISLAND SERIES</text><text x="36" y="455" font-size="66" font-weight="bold">${String(i + 1).padStart(2, '0')}</text></g></svg>`
}
const art = (i) => `/gallery/${i}.svg`
const tracks = titles.map((name, i) => ({
  id: 101 + i,
  mid: `island${i}`,
  name,
  singer: [{ mid: `coast${i}`, name: artists[i % artists.length] }],
  interval: 180,
  album: { mid: `LP${i}`, name: lists[i], picUrl: art(i) },
}))
const lines = [
  '第一班車穿過小鎮',
  '月台只剩一盞燈',
  '山的影子慢慢退後',
  '我們在海岸線以北',
  '等一陣風捎來夏天',
  '讓潮水擦亮清晨',
  '遠方有一座藍色的島',
  '收下所有未寄的信',
]
const cues = lines.map((line, i) => `[00:${String(i * 7).padStart(2, '0')}.00]${line}`).join('\n')
const audio = wave(180).fill(0, 44)
const shots = ['welcome', 'home', 'search', 'likes', 'favorites', 'lyrics', 'queue', 'sound', 'room']

async function catalog(page) {
  let position = 24000
  const queue = tracks.slice(0, 5).map((track, i) => ({
    songID: track.id,
    songMid: track.mid,
    songType: 1,
    songIndex: i,
    title: track.name,
    songDuration: 180000,
  }))
  const room = () => ({
    roomInfo: { showID: 'LUGCExample' },
    users: [{ nick: '小島' }, { nick: '阿海' }],
    songList: queue,
    mediaVersion: 1,
    songInfo: { playingSongInfo: queue[0], playStatus: 0, songOffset: position },
  })
  await page.route('**/gallery/*.svg', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: cover(Number(new URL(route.request().url()).pathname.split('/').at(-1).split('.')[0])),
    }),
  )
  await page.route('**/gallery/silence.wav', (route) => serveWave(route, audio))
  await page.route('**/artwork/*', (route) => route.fulfill({ contentType: 'image/svg+xml', body: cover(0) }))
  await page.route('**/api/**', (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname.slice(4)
    const send = (json) => route.fulfill({ json })
    const ok = (data) => send({ code: 0, data })
    if (path.startsWith('/getMusicPlay/'))
      return ok({ playUrl: { [path.split('/').at(-1)]: { url: '/gallery/silence.wav' } } })
    if (path.startsWith('/catalog/song/')) return send({ track: tracks[Number(path.split('/').at(-1)) - 101] })
    switch (path) {
      case '/login/status':
        return ok({ profile: { nickname: '小島', str_musicid: '101', avatarUrl: art(4) } })
      case '/netease/status':
        return send({ profile: { nickname: '海風', userId: 202, avatarUrl: art(5) } })
      case '/user/playlist':
        return send({
          playlist: lists.slice(0, 3).map((dirName, i) => ({
            tid: 301 + i,
            dirName,
            dirId: i + 1,
            picUrl: art(i),
            songNum: 21 + i * 6,
            moffOwned: true,
          })),
        })
      case '/netease/library':
        return send({
          playlists: lists.slice(3, 6).map((name, i) => ({ id: 401 + i, name, own: true, coverImgUrl: art(i + 3) })),
        })
      case '/recommend/playlists':
        return send({
          playlists: lists.flatMap((name, i) =>
            i % 2 ? [] : [{ tid: 501 + i, name, creatorName: artists[i % 6], picUrl: art(i), songNum: 26 + i * 3 }],
          ),
        })
      case '/netease/recommend':
        return send({
          items: lists.flatMap((name, i) =>
            i % 2
              ? [{ id: 501 + i, name, creator: { nickname: artists[i % 6] }, picUrl: art(i), trackCount: 26 + i * 3 }]
              : [],
          ),
        })
      case '/user/daily-songs':
        return send({ songs: tracks })
      case '/user/liked-songs':
        return send({ songs: tracks.slice(2, 10) })
      case '/netease/likes':
        return send({ tracks: [] })
      case '/getLyric':
        return send({ response: { lyric: cues } })
      case '/lyrics/amll':
        return send({ ttml: null })
      case '/search':
        return send({ items: tracks.filter((_, i) => i % 2 === 0) })
      case '/netease/search':
        return send({
          items: tracks.flatMap((t, i) =>
            i % 2
              ? [
                  {
                    id: t.id,
                    name: t.name,
                    ar: t.singer,
                    al: { id: i + 1, name: lists[i], picUrl: art(i) },
                    dt: t.interval * 1000,
                  },
                ]
              : [],
          ),
        })
      case '/listen/create':
        return ok({ entryInfo: room() })
      case '/listen/invite':
        return ok({ url: 'https://c6.y.qq.com/base/fcgi-bin/u?__=example' })
      case '/listen/heartbeat':
        return ok(room())
      case '/listen/songOper': {
        const { cmd, seekTime } = request.postDataJSON()
        if (cmd === 7) position = seekTime
        return ok(cmd === 0 ? { roomMediaInfo: room() } : room())
      }
      default:
        return ok({})
    }
  })
}

async function gallery(page, platform) {
  const mobile = platform === 'android'
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(13000)
  await page.locator('dialog.welcome[open]').waitFor()
  if (!mobile) await page.setViewportSize({ width: 1380, height: 870 })
  const base = new URL(page.url()).origin
  const click = (selector) => page.locator(selector).first().click()
  const shot = async (name) => {
    await page.evaluate(async () => {
      await document.fonts.ready
      await Promise.all(
        [...document.images]
          .filter((i) => i.getBoundingClientRect().top < innerHeight && i.getBoundingClientRect().width)
          .map((i) => i.decode()),
      )
      await Promise.all(
        document
          .getAnimations()
          .filter((a) => a.effect?.getTiming().iterations === 1 && a.effect.getTiming().duration < 500)
          .map((a) => a.finished.catch(() => {})),
      )
    })
    await page.mouse.move(1, 1)
    const path = `${platform}-${name}.webp`
    const png = mobile ? adb('exec-out', 'screencap', '-p') : await page.screenshot()
    execFileSync('magick', ['png:-', '-resize', mobile ? '864x>' : '1440x>', '-quality', '90', join(temp, path)], {
      input: png,
    })
    outputs.push(path)
  }
  await catalog(page)
  await page.reload()
  await page.locator('html[data-language-ready=zh-TW] dialog.welcome').waitFor()
  await click('.welcome .themes [title="淺色"]')
  await click('.welcome h1')
  await shot('welcome')
  await click('.welcome .themes [title="深色"]')
  await click('.welcome .close')
  await page.goto(`${base}/#daily?source=qq`)
  await click('main .track .thumb')
  await click('footer [title="暫停"]')
  await page.goto(`${base}/#home`)
  await page.locator('.grid .tile').nth(3).waitFor()
  if (!mobile) {
    await click('footer [title="歌詞"]')
    await page.locator('.rail .amll').waitFor()
    const seek = page.locator('footer .progress input')
    const box = await seek.boundingBox()
    await seek.click({ position: { x: box.width * 0.15, y: box.height / 2 } })
    await click('main h1')
  }
  await shot('home')
  if (!mobile) await click('.rail [title="關閉歌詞"]')
  await page.goto(`${base}/#likes`)
  await page.locator('main .track').nth(3).waitFor()
  await shot('likes')
  await page.goto(`${base}/#search?keyword=${encodeURIComponent('島嶼')}&type=song`)
  await page.locator('main .track').nth(3).waitFor()
  await shot('search')
  await click('main .track .favorite')
  await page.locator('.like-menu:popover-open .dest-list').getByText(lists[0]).waitFor()
  await shot('favorites')
  await page.keyboard.press('Escape')
  await page.locator('.like-menu:popover-open').waitFor({ state: 'hidden' })
  await click('footer .now-title')
  if (mobile) await click('.stage-actions [title="顯示歌詞"]')
  await page.locator('.stage .amll').waitFor()
  const progress = page.locator('.stage .progress input')
  const bounds = await progress.boundingBox()
  await progress.click({ position: { x: bounds.width * 0.14, y: bounds.height / 2 } })
  await page.waitForFunction(() => document.querySelector('.stage .progress input').valueAsNumber > 16)
  await page.locator('.stage .amll').getByText('我們在海岸線以北').first().waitFor()
  await shot('lyrics')
  await click('.stage .sound-btn')
  await page.locator('.preset-list').getByText('清晰人聲').click()
  await shot('sound')
  await click('.preferences .accent')
  await click('.stage-actions [title="播放列表"]')
  await page.locator('dialog.queue .track').nth(3).waitFor()
  await shot('queue')
  await click('dialog.queue [title="關閉播放列表"]')
  await click('footer [title="一起聽"]')
  await page.locator('.room').getByText('建立房間', { exact: true }).click()
  await page.locator('.room-invitation input').waitFor()
  await page.locator('.room-list li').nth(4).waitFor()
  await shot('room')
  assert.deepEqual(errors, [])
  assert.ok(shots.every((n) => outputs.includes(`${platform}-${n}.webp`)))
  console.log(`Captured ${platform} · ${shots.length} views`)
}

const args = [
  '--headless',
  '--mute-audio',
  '--disable-gpu',
  `--user-data-dir=${join(temp, 'profile')}`,
  '.',
  '--offscreen-test',
]
if (process.platform === 'linux') args.unshift('--ozone-platform=headless')
let desktop,
  devices = []
const rotation = shell('wm user-rotation')
try {
  desktop = await _electron.launch({
    args,
    env: { ...process.env, DISPLAY: '', WAYLAND_DISPLAY: '', DBUS_SESSION_BUS_ADDRESS: '' },
  })
  await gallery(await desktop.firstWindow(), 'desktop')
  await desktop.close()
  desktop = undefined
  adb('install', '-r', `release/MoffMusic-${version}-android-debug.apk`)
  shell(
    `pm clear ${pkg}; input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard; wm user-rotation lock 0; am start -W -n ${pkg}/io.langya.moffmusic.MainActivity`,
  )
  devices = await _android.devices({ omitDriverInstall: true })
  const device = devices.find((d) => d.serial() === serial)
  const phone = await (await device.webView({ pkg })).page()
  await gallery(phone, 'android')
  const readme = readFileSync('README.md', 'utf8')
  assert.doesNotMatch(readme, /\.gif\b/i)
  const linked = Array.from(readme.matchAll(/media\/([\w.-]+\.(?:webp|png))/gi), (match) => match[1])
  assert.deepEqual(new Set(linked), new Set(outputs), 'README images must all come from this capture')
  mkdirSync('media', { recursive: true })
  for (const path of outputs) {
    copyFileSync(join(temp, path), `media/${path}`)
  }
} finally {
  await desktop?.close()
  await Promise.all(devices.map((d) => d.close()))
  if (devices.length) shell(`am force-stop ${pkg}; wm user-rotation ${rotation}`)
  rmSync(temp, { recursive: true, force: true })
}
