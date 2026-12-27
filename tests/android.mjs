import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { _android } from 'playwright'
import { wave } from './wave.mjs'
import { exerciseProviders } from './android-providers.mjs'

const serial = process.env.ANDROID_SERIAL
assert.match(serial ?? '', /^emulator-\d+$/, 'Set ANDROID_SERIAL to a disposable emulator, not your phone')
const pkg = 'io.langya.moffmusic.test'
const providersOnly = process.argv.includes('--providers')
const component = `${pkg}/io.langya.moffmusic.MainActivity`
const dir = 'test-results/android'
mkdirSync(dir, { recursive: true })
const adb = (...args) => execFileSync('adb', ['-s', serial, ...args], { timeout: 45000, maxBuffer: 12 << 20 })
const shell = (cmd) => adb('shell', cmd).toString().trim()
assert.equal(shell('getprop ro.kernel.qemu'), '1')
const oldRotation = shell('wm user-rotation')
const oldMode = shell('cmd uimode night').split(': ').at(-1)
const oldKeyboard = shell('settings get secure show_ime_with_hard_keyboard')
const airplane = shell('cmd connectivity airplane-mode')
const errors = []
let devices = []
let page
let cdp
const files = ['MoffQA-A.wav', 'MoffQA-A.lrc', 'MoffQA-B.wav']
const capture = (name) => writeFileSync(`${dir}/${name}.png`, adb('exec-out', 'screencap', '-p'))
const byText = (label) => page.getByText(label, { exact: true })
const activity = () => shell(`am start -W -n ${component}`)
const key = (name) => shell(`input keyevent KEYCODE_${name}`)
const media = (name) => shell(`cmd media_session dispatch ${name}`)

async function until(read, message, timeout = 10000) {
  const deadline = Date.now() + timeout
  do {
    const result = await read()
    if (result) return result
    await delay(120)
  } while (Date.now() < deadline)
  throw new Error(message)
}

async function disconnect() {
  await Promise.all(devices.map((device) => device.close()))
  devices = []
}

async function launch() {
  activity()
  devices = await _android.devices({ omitDriverInstall: true })
  const device = devices.find((device) => device.serial() === serial)
  const view = await device.webView({ pkg }, { timeout: 25000 })
  page = await view.page()
  page.setDefaultTimeout(10000)
  page.on('pageerror', (error) => errors.push(error.message))
  cdp = await page.context().newCDPSession(page)
  await page.locator('html[data-android][data-language-ready] .mobile-tabs').waitFor({ timeout: 25000 })
  assert.match(page.url(), /^http:\/\/127\.0\.0\.1:\d+\//)
}

async function tap(target, fraction = 0.5) {
  const locator = typeof target === 'string' ? page.locator(target) : target
  await locator.waitFor()
  await locator.scrollIntoViewIfNeeded()
  const point = await locator.evaluate((el, fraction) => {
    const rect = el.getBoundingClientRect()
    const x = rect.left + rect.width * fraction
    const y = rect.top + rect.height / 2
    return { x, y, hit: el.contains(document.elementFromPoint(x, y)) }
  }, fraction)
  assert.ok(point.hit, `Touch target is covered: ${locator}`)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: point.x, y: point.y }] })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}

async function visibleBounds(selector) {
  await page.locator(selector).first().waitFor()
  const clipped = await page.locator(selector).evaluateAll((elements) =>
    elements.flatMap((el) => {
      const r = el.getBoundingClientRect()
      if (!r.width || !r.height) return []
      if (
        r.x < -1 ||
        r.y < -1 ||
        r.right > innerWidth + 1 ||
        r.bottom > innerHeight + 1 ||
        el.scrollWidth > el.clientWidth + 1
      )
        return [[el.className, r.toJSON()]]
      return []
    }),
  )
  assert.deepEqual(clipped, [], `Content outside screen: ${selector}`)
}

async function back(selector) {
  key('BACK')
  await page.locator(selector).waitFor({ state: 'hidden' })
}

async function rotate(landscape) {
  shell(`wm user-rotation lock ${landscape ? 1 : 0}`)
  await page.waitForFunction((wide) => innerWidth > innerHeight === wide, landscape)
  await page.waitForFunction(() => Math.abs(visualViewport.width - innerWidth) < 2)
  await until(
    () => !shell('dumpsys window displays').includes('mScreenRotationAnimation='),
    'Rotation still in progress',
  )
}

async function chooseFiles() {
  for (const file of files) {
    const content = file.endsWith('.lrc') ? '[00:00]First cue\n[00:08]Second cue\n[00:40]Third cue' : wave(120)
    writeFileSync(`${dir}/${file}`, content)
    adb('push', `${dir}/${file}`, `/sdcard/Download/${file}`)
    shell(`am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Download/${file}`)
  }
  const listing = () =>
    adb('exec-out', 'uiautomator', 'dump', '/dev/tty')
      .toString()
      .match(/<node [^>]+>/g) ?? []
  const coords = (node) => {
    const [x, y, right, bottom] = node
      .match(/bounds="([^"]+)"/)[1]
      .match(/\d+/g)
      .map(Number)
    return `${Math.floor((x + right) / 2)} ${Math.floor((y + bottom) / 2)}`
  }
  const findItem = (nodes, label) => nodes.find((node) => node.includes(`text="${label}"`))
  await tap('label.accent')
  await until(() => shell('dumpsys window | grep mCurrentFocus').includes('documentsui'), 'No Android picker')
  key('BACK')
  await page.waitForFunction(() => document.visibilityState === 'visible')
  assert.equal(await page.locator('main .track').count(), 0)
  await tap('label.accent')
  const entries = await until(() => {
    const list = listing()
    return list.some((node) => node.includes('documentsui:id/toolbar')) && list
  }, 'DocumentsUI did not open')
  if (!files.every((file) => findItem(entries, file))) {
    const drawer = entries.find((node) =>
      /content-desc="(Show roots|Show navigation drawer|顯示根目錄|顯示導覽匣)"/.test(node),
    )
    assert.ok(drawer, 'Select the Downloads folder in the system picker')
    shell(`input tap ${coords(drawer)}`)
    const downloads = await until(
      () => listing().find((node) => /text="(Downloads|下載|下載內容)"/.test(node)),
      'Downloads root missing',
    )
    shell(`input tap ${coords(downloads)}`)
  }
  const rows = await until(() => {
    const list = listing()
    return files.every((file) => findItem(list, file)) && list
  }, 'Missing test songs in Downloads')
  const [first, lyric, second] = files.map((file) => coords(findItem(rows, file)))
  shell(`input swipe ${first} ${first} 850; input tap ${lyric}; input tap ${second}`)
  const open = await until(
    () => listing().find((n) => /text="(OPEN|Open|開啟|SELECT|Select|選取)"|:id\/action_menu_select"/.test(n)),
    'Missing picker confirmation',
  )
  shell(`input tap ${coords(open)}`)
  await page.locator('main .track').nth(1).waitFor()
  await page.locator('footer .play[title="暫停"]').waitFor()
  if ((await page.locator('footer .now-title').textContent()) !== 'MoffQA-A') await tap('footer button[title="下一首"]')
  await page.locator('footer').getByText('MoffQA-A').waitFor()
  await page.waitForFunction(() => document.querySelector('footer .progress input').valueAsNumber > 2)
}

async function onboarding() {
  const guide = page.locator('.welcome')
  await guide.waitFor()
  await rotate(false)
  await visibleBounds('.welcome, .guide-nav, .themes, .language-options')
  assert.equal(await guide.locator('.themes [aria-pressed=true]').getAttribute('title'), '跟隨系統')
  capture('first-launch')
  await rotate(true)
  await visibleBounds('.welcome, .guide-nav, .themes, .language-options')
  capture('first-landscape')
  await rotate(false)
  shell('cmd uimode night yes')
  await page.waitForFunction(() => getComputedStyle(document.documentElement).colorScheme === 'dark')
  await tap('.welcome .themes [title="淺色"]')
  await page.waitForFunction(() => getComputedStyle(document.documentElement).colorScheme === 'light')
  shell('cmd uimode night no')
  await tap('.welcome .themes [title="深色"]')
  await page.waitForFunction(() => getComputedStyle(document.documentElement).colorScheme === 'dark')
  await tap('.welcome .language-options input[value="zh-CN"]')
  await page.locator('html[data-language-ready=zh-CN]').waitFor()
  await tap('.welcome .language-options input[value="zh-TW"]')
  await page.locator('html[data-language-ready=zh-TW]').waitFor()
  capture('first-dark')
  await tap('.welcome .guide-nav .accent')
  await tap(guide.locator('.choice').first())
  await page.locator('main input[type=file]').waitFor({ state: 'attached' })
  console.log('PASS Android: theme preview, live system changes, language and local onboarding')
}

async function nativeMedia() {
  await chooseFiles()
  await tap('footer .now-title')
  await tap('.stage-actions [title="顯示歌詞"]')
  await page.locator('.amll').getByText('First cue').first().waitFor()
  await visibleBounds('dialog.stage, .stage-actions, .stage .progress, .stage .controls')
  await tap('.stage .progress input', 0.42)
  await page.waitForFunction(() => document.querySelector('.stage .progress input').valueAsNumber > 45)
  await page.locator('.amll').getByText('Third cue').first().waitFor()
  capture('lyrics-portrait')
  await rotate(true)
  await visibleBounds('dialog.stage, .stage .controls, .stage .synced, .stage-actions')
  capture('lyrics-landscape')
  await tap('.stage-actions .sound-btn')
  await tap(page.locator('.preferences .preset-list').getByText('清晰人聲'))
  await back('dialog.preferences')
  // Leave time to background the app before the thumb snaps to the end of the range.
  await tap('.stage .progress input', 0.94)
  await page.waitForFunction(() => {
    const cue = document.querySelector('.stage .progress input').valueAsNumber
    return cue > 110 && cue < 119
  })
  key('HOME')
  await until(
    () => shell('dumpsys media_session').includes('description=MoffQA-B'),
    'Natural advance failed in background',
  )
  activity()
  await page.locator('.stage .now-copy').getByText('MoffQA-B').waitFor()
  await page.locator('.stage .play[title="暫停"]').waitFor()
  await tap('.stage button[title="上一首"]')
  await page.locator('.stage .now-copy').getByText('MoffQA-A').waitFor()
  await back('dialog.stage')
  await visibleBounds('footer, nav.mobile-tabs')
  await rotate(false)
  await tap('footer [title="播放列表"]')
  await page.locator('.queue .track').nth(1).waitFor()
  await tap(page.locator('.queue .move-up').last())
  await page.locator('.queue .track').first().getByText('MoffQA-B').waitFor()
  await back('dialog.queue')
  const current = () => page.locator('footer .progress input').evaluate((input) => input.valueAsNumber)
  const before = await current()
  key('HOME')
  await until(
    () => shell('cmd media_session list-sessions').includes(`tag=MoffMusic, package=${pkg}`),
    'No media notification',
  )
  await until(async () => (await current()) > before + 1.2, 'Background progress stopped')
  media('pause')
  await page.locator('footer .play[title="播放"]').waitFor()
  const wakeHeld = () => /PARTIAL_WAKE_LOCK\s+'MoffMusic:playback'/.test(shell('dumpsys power'))
  await until(() => !wakeHeld(), 'Pause retained the CPU wake lock')
  const paused = await current()
  media('play')
  await until(async () => (await current()) > paused + 1, 'Media play did not resume')
  await until(wakeHeld, 'Missing playback wake lock')
  key('SLEEP')
  const locked = await current()
  await until(async () => (await current()) > locked + 1.2, 'Screen-off progress stopped')
  media('next')
  await until(() => shell('dumpsys media_session').includes('description=MoffQA-B'), 'Media skip failed')
  key('WAKEUP')
  shell('wm dismiss-keyguard')
  activity()
  await page.locator('footer').getByText('MoffQA-B').waitFor()
  await page.locator('footer .play[title="暫停"]').waitFor()
  media('previous')
  await page.locator('footer').getByText('MoffQA-A').waitFor()
  await tap(byText('清空本機清單'))
  await until(
    () => !shell('cmd media_session list-sessions').includes(`package=${pkg}`),
    'Media session leaked after clearing',
  )
  console.log(
    'PASS Android: DocumentsUI cancel, multiple files, lyrics, seek, rotation, EQ, queue, media keys, background and screen off',
  )
}

async function restart() {
  const origin = new URL(page.url()).origin
  await disconnect()
  shell(`am force-stop ${pkg}`)
  shell('cmd connectivity airplane-mode enable')
  await until(() => shell('cmd connectivity airplane-mode') === 'enabled', 'Failed to enter airplane mode')
  await launch()
  assert.equal(new URL(page.url()).origin, origin)
  assert.equal(await page.locator('.welcome').count(), 0)
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark')
  await tap('.offline a')
  await page.locator('label.accent input[type=file]').waitFor({ state: 'attached' })
  key('BACK')
  await page.locator('.offline').waitFor()
  shell('cmd connectivity airplane-mode disable')
  await page.locator('.offline').waitFor({ state: 'hidden', timeout: 25000 })
  await page.locator('.stations').waitFor()
  await tap('.preferences-link')
  await tap(page.locator('.sections').getByText('音效'))
  await page.locator('.preset-list [aria-pressed=true]').filter({ hasText: '清晰人聲' }).waitFor()
  await back('.preferences')
  console.log('PASS Android: offline cold restart, reconnect, theme, EQ and origin persisted')
}

async function live() {
  const threads = ['qq', 'netease']
  await tap('.mobile-tabs a[href="#search"]')
  await page.locator('.search input:focus').waitFor()
  shell('input text blue; input keyevent ENTER')
  for (const source of threads)
    await page.locator(`main .track-title a[href*="source=${source}"]`).first().waitFor({ timeout: 30000 })
  capture('real-search')
  await tap('.top .menu')
  for (const source of threads) {
    await tap(`aside [data-source="${source}"] button`)
    await page.locator('dialog.login img').evaluate(async (img) => img.decode(), undefined, { timeout: 22000 })
    const path = source === 'qq' ? '/api/login/qr/check' : '/api/netease/login/qr'
    const poll = await page.waitForResponse(
      (r) => new URL(r.url()).pathname === path && r.request().method() === 'GET',
      { timeout: 32000 },
    )
    assert.equal(poll.status(), 200)
    assert.ok([801, 802].includes((await poll.json()).code))
    await back('.login')
  }
  await back('aside.visible')
  console.log('PASS Android live: both guest catalogs and QR polling; no login confirmation or write')
}

try {
  const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
  adb('install', '-r', `release/MoffMusic-${version}-android-debug.apk`)
  adb('install', '-r', 'android/build/outputs/apk/androidTest/debug/MoffMusic-debug-androidTest.apk')
  shell(`pm clear ${pkg}`)
  for (const phase of ['save', 'restore']) {
    const result = shell(`am instrument -w -e phase ${phase} io.langya.moffmusic.qa/io.langya.moffmusic.KeyStoreChecks`)
    assert.match(result, new RegExp(`storage=${phase}d`), result)
  }
  console.log('PASS Android: Keystore across two processes and invalid ciphertext rejection')
  shell(
    'input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard; wm user-rotation lock 0; settings put secure show_ime_with_hard_keyboard 1; cmd uimode night no',
  )
  await launch()
  await onboarding()
  if (!providersOnly) {
    await nativeMedia()
    await restart()
  }
  if (process.env.MOFF_LIVE === '1') await live()
  await exerciseProviders({ page, tap, back, rotate, visibleBounds, capture, shell })
  assert.deepEqual(errors, [])
} catch (error) {
  capture('failure')
  if (page && !page.isClosed())
    console.error(
      (
        await page
          .locator('body')
          .innerText({ timeout: 1500 })
          .catch(() => '')
      ).slice(-700),
    )
  throw error
} finally {
  await disconnect()
  key('WAKEUP')
  shell(`am force-stop ${pkg}; wm dismiss-keyguard; wm user-rotation ${oldRotation}; cmd uimode night ${oldMode}`)
  if (shell('cmd connectivity airplane-mode') !== airplane)
    shell(`cmd connectivity airplane-mode ${airplane === 'enabled' ? 'enable' : 'disable'}`)
  shell(
    `settings ${oldKeyboard === 'null' ? 'delete secure show_ime_with_hard_keyboard' : 'put secure show_ime_with_hard_keyboard ' + oldKeyboard}`,
  )
  if (!providersOnly) for (const file of files) shell(`rm -f /sdcard/Download/${file}`)
}
