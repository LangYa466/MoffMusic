import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { serveWave, wave } from './wave.mjs'

const base = process.env.MOFF_URL || 'http://127.0.0.1:5173'
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--mute-audio'] })
const page = await browser.newPage({ viewport: { width: 1280, height: 840 }, reducedMotion: 'reduce' })
const errors = []
page.on('pageerror', (error) => {
  errors.push(error.message)
  console.error(error.message)
})
page.on('response', (res) => {
  if (res.url().includes('/api/')) console.log(res.status(), new URL(res.url()).pathname)
})
page.setDefaultTimeout(10000)
mkdirSync('test-results', { recursive: true })
const shot = (name) => page.screenshot({ path: `test-results/${name}.png` })
const click = (title) => page.getByTitle(title, { exact: true }).click()
async function queueAction(index, name) {
  await page.locator('main .row-menu').nth(index).click()
  await page.locator('.song-actions:popover-open').getByText(name, { exact: true }).click()
}
const nav = (hash) => page.goto(base + '/#' + hash)
async function searchResults(tab, selector) {
  await page.locator('.filters .active').filter({ hasText: tab }).waitFor()
  const result = page.locator(selector).first()
  const refused = page.getByText(/暫時拒絕這次搜尋/)
  await result.or(refused).first().waitFor()
  if (await refused.isVisible()) await page.getByText('再試一次').click()
  await result.waitFor()
}
async function testStationPlayback() {
  const tab = await browser.newPage()
  tab.setDefaultTimeout(5000)
  const songs = (...ids) => ids.map((id) => ({ id, mid: `m${id}`, name: `Song ${id}` }))
  const pages = []
  let guesses = 0
  const gate = Promise.withResolvers()
  const audio = '/station.wav'
  await tab.route(base + audio, (route) => route.fulfill({ contentType: 'audio/wav', body: wave(3) }))
  await tab.route('**/api/**', async (route) => {
    const url = new URL(route.request().url())
    const path = url.pathname
    if (path.includes('/getMusicPlay/')) {
      const mid = path.split('/').at(-1)
      return route.fulfill({ json: { data: { playUrl: { [mid]: { url: audio } } } } })
    }
    if (path.endsWith('/guess-you-like')) {
      guesses++
      if (guesses > 1) await gate.promise
      return route.fulfill({ json: { songs: guesses === 1 ? songs(1, 2, 3, 4, 5) : songs(5, 6, 6, 7, 8, 9) } })
    }
    if (path.endsWith('/radar')) {
      const n = Number(url.searchParams.get('page'))
      pages.push(n)
      return route.fulfill({ json: { songs: songs(n + 10), more: n < 2 } })
    }
    if (path.endsWith('/daily-songs')) return route.fulfill({ json: { songs: songs(20), more: false } })
    if (path.includes('/catalog/playlist/')) {
      const first = url.searchParams.get('offset') === '0'
      return route.fulfill({ json: { items: songs(first ? 30 : 31), more: first, next: 1 } })
    }
    return route.fulfill({ status: 401 })
  })
  try {
    for (const [hash, first, last] of [
      ['guess', 1, 6],
      ['radar', 11, 12],
      ['daily', 20, 20],
      ['playlist?id=123', 30, 31],
    ]) {
      await tab.goto(`${base}/#${hash}`)
      await tab.locator(`main .thumb[title="播放 Song ${first}"]`).waitFor()
      await tab.getByText('全部播放', { exact: true }).click()
      const next = tab.getByTitle('下一首', { exact: true })
      if (hash === 'guess') {
        const request = tab.waitForRequest('**/guess-you-like')
        await next.click()
        await next.click()
        await request
        await next.click()
        await next.click()
        await tab.getByTitle('暫停', { exact: true }).waitFor()
        const sixth = tab.waitForRequest('**/getMusicPlay/m6?*')
        await tab.getByTitle('播放列表', { exact: true }).click()
        await tab.locator('.compact .current .thumb[title="播放 Song 5"]').waitFor()
        gate.resolve()
        await sixth
        assert.equal(await tab.locator('.compact .track').count(), 9)
        assert.equal(guesses, 2)
      } else {
        if (first !== last) await next.click()
        await tab.getByTitle('播放列表', { exact: true }).click()
      }
      await tab.locator(`.compact .current .thumb[title="播放 Song ${last}"]`).waitFor()
      await tab.getByTitle('關閉播放列表').click()
    }
    assert.deepEqual(pages, [1, 2])
  } finally {
    gate.resolve()
    await tab.close()
  }
}
async function testWordLyrics() {
  const tab = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  await tab.clock.install()
  tab.setDefaultTimeout(7000)
  tab.on('pageerror', (error) => errors.push(error.message))
  const track = { id: 123, mid: 'TestMid', title: '测试软件', interval: 30, singer: [{ name: '測試' }] }
  const xml = `<tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttm="http://www.w3.org/ns/ttml#metadata" xmlns:amll="http://www.example.com/ns/amll">
    <head><metadata><amll:meta key="ttmlAuthorGithubLogin" value="Tester"/></metadata></head>
    <body><div>
    <p begin="0s" end="8s" ttm:agent="v1"><span begin="0s" end="3s">头</span><span begin="3s" end="8s">发</span><span ttm:role="x-translation" xml:lang="zh-Hans">测试软件</span><span ttm:role="x-roman">test roman</span></p>
    <p begin="10000ms" end="18000ms" ttm:agent="v2"><span begin="10000ms" end="12000ms">蓝</span><span begin="12000ms" end="18000ms">天</span><span ttm:role="x-bg"><span begin="12000ms" end="14000ms">(和声)</span></span></p>
    </div></body></tt>`
  const audio = wave(30).fill(0, 44)
  const requests = []
  let thirdParty = Promise.withResolvers()
  const repeatOriginal = Promise.withResolvers()
  let firstLookup = true
  let alternate = false
  let removed = false
  let lastCue = '21'
  await tab.route('**/silent.wav', (route) => serveWave(route, audio))
  await tab.route('**/api/**', async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname.endsWith('/daily-songs')) return route.fulfill({ json: { songs: [track] } })
    if (url.pathname.includes('/getMusicPlay/'))
      return route.fulfill({ json: { data: { playUrl: { TestMid: { url: '/silent.wav' } } } } })
    if (url.pathname.includes('/lyrics/') || url.pathname.endsWith('/getLyric'))
      requests.push(url.pathname + url.search)
    if (url.pathname.endsWith('/lyrics/amll') && !url.searchParams.has('id')) await thirdParty.promise
    if (url.pathname.endsWith('/getLyric')) {
      if (!firstLookup) await repeatOriginal.promise
      firstLookup = false
    }
    if (url.pathname.endsWith('/lyrics/search'))
      return route.fulfill({
        json: {
          items: [{ id: 77, title: '版本二', artists: 'Artist', album: 'Album', authors: 'Tester' }],
          more: false,
        },
      })
    if (removed && url.pathname.endsWith('/lyrics/amll') && url.searchParams.has('id'))
      return route.fulfill({ status: 404 })
    if (alternate && url.pathname.endsWith('/lyrics/amll')) {
      const third =
        '<p begin="20s" end="24s"><span begin="20s" end="22s">白</span><span begin="22s" end="24s">雲</span></p>'
      return route.fulfill({ json: { verifyTiming: true, ttml: xml.replace('</div>', third + '</div>') } })
    }
    if (url.pathname.endsWith('/lyrics/amll'))
      return route.fulfill({ json: { ttml: url.searchParams.has('id') ? xml.replace('测试软件', '版本二') : xml } })
    if (alternate && url.pathname.endsWith('/getLyric'))
      return route.fulfill({ json: { response: { lyric: `[00:01]头发\n[00:11]蓝天\n[00:${lastCue}]白雲` } } })
    if (url.pathname.endsWith('/getLyric')) return route.fulfill({ json: { response: { lyric: '[00:01]原版' } } })
    return route.fulfill({ status: 401 })
  })
  try {
    await tab.goto(`${base}/#daily`)
    await tab.locator('html[data-language-ready="zh-TW"]').waitFor()
    await tab.getByText('全部播放', { exact: true }).click()
    await tab.locator('footer').getByTitle('歌詞', { exact: true }).click()
    const rail = tab.locator('.rail')
    await rail.locator('.line').getByTitle('搜尋歌詞').waitFor()
    await rail.locator('.amll').getByText('原版').first().waitFor()
    await rail.screenshot({ path: 'test-results/qq-first.png' })
    assert.equal(requests[0], '/api/getLyric?songmid=TestMid&trans=1')
    assert.equal(new URL(requests[1], base).searchParams.get('artist'), '測試')
    const stage = tab.locator('.stage')
    await rail.getByTitle('全螢幕歌詞').click()
    await stage.locator('.amll').getByText('原版').first().waitFor()
    repeatOriginal.resolve()
    thirdParty.resolve()
    await stage.locator('.amll').getByText('測試軟件').first().waitFor()
    await stage.getByTitle('收起歌詞').click()
    await rail.locator('.amll').getByText('測試軟件').first().waitFor()
    await rail.locator('.amll').getByText('test roman').first().waitFor()
    await rail.locator('.amll').getByText('髮', { exact: true }).first().waitFor()
    await rail.getByTitle('翻譯').click()
    await rail.locator('.amll').getByText('測試軟件').first().waitFor({ state: 'hidden' })
    await rail.getByTitle('翻譯').click()
    await rail.getByTitle('全螢幕歌詞').click()
    await stage.locator('.amll').getByText('髮', { exact: true }).first().waitFor()
    assert.equal(await stage.locator('.synced .lyric-tools, .lyric-credits').count(), 0)
    await stage.getByTitle('暫停').click()
    await stage.locator('[data-amll-role="main"]').filter({ hasText: '藍天' }).first().click()
    await tab.waitForFunction(() => document.querySelector('.stage .progress input').valueAsNumber === 10)
    await stage.locator('[data-amll-role="main"]').filter({ hasText: '和聲' }).first().waitFor()
    await tab.screenshot({ path: 'test-results/word-lyrics.png' })
    await stage.getByTitle('搜尋歌詞').click()
    const picker = tab.locator('dialog.lyric-picker')
    await picker.waitFor()
    await tab.keyboard.press('Escape')
    await picker.waitFor({ state: 'hidden' })
    await stage.getByTitle('搜尋歌詞').click()
    await picker.getByRole('button', { name: '使用 QQ 音樂歌詞' }).click()
    await stage.locator('.amll').getByText('原版').first().waitFor()
    thirdParty = Promise.withResolvers()
    await stage.getByTitle('搜尋歌詞').click()
    await picker.getByRole('button', { name: '自動選擇' }).click()
    await picker.waitFor({ state: 'hidden' })
    await stage.locator('.amll').getByText('原版').first().waitFor()
    const beforePin = requests.length
    await stage.getByTitle('搜尋歌詞').click()
    await picker.getByRole('button', { name: '使用 QQ 音樂歌詞' }).click()
    await picker.waitFor({ state: 'hidden' })
    thirdParty.resolve()
    assert.equal(requests.length, beforePin)
    await stage.getByTitle('搜尋歌詞').click()
    assert.equal(await picker.getByRole('button', { name: '使用 QQ 音樂歌詞' }).getAttribute('aria-pressed'), 'true')
    await picker.getByRole('searchbox').press('Enter')
    await picker.getByText('版本二').waitFor()
    await tab.setViewportSize({ width: 375, height: 700 })
    await tab.screenshot({ path: 'test-results/lyric-picker.png' })
    assert.ok(await picker.evaluate((el) => el.scrollWidth <= el.clientWidth))
    await picker.getByText('版本二').click()
    await stage.locator('.amll').getByText('版本二').first().waitFor()
    await stage.getByTitle('收起歌詞').click()
    await stage.waitFor({ state: 'detached' })
    await tab.clock.fastForward(6 * 60_000)
    await tab.locator('footer').getByTitle('播放中', { exact: true }).click()
    await stage.getByTitle('顯示歌詞').click()
    await stage.locator('.amll').getByText('版本二').first().waitFor()
    assert.equal(requests.at(-1), '/api/lyrics/amll?id=77')
    removed = true
    await stage.getByTitle('收起歌詞').click()
    await stage.waitFor({ state: 'detached' })
    await tab.clock.fastForward(6 * 60_000)
    await tab.locator('footer').getByTitle('播放中', { exact: true }).click()
    await stage.getByTitle('顯示歌詞').click()
    await stage.locator('.amll').getByText('原版').first().waitFor()
    assert.equal(await stage.getByRole('alert').count(), 0)
    await stage.getByTitle('搜尋歌詞').click()
    await picker.getByRole('button', { name: '自動選擇' }).click()
    await stage.locator('.amll').getByText('測試軟件').first().waitFor()
    alternate = true
    await stage.getByTitle('搜尋歌詞').click()
    await picker.getByRole('button', { name: '自動選擇' }).click()
    await picker.waitFor({ state: 'hidden' })
    await stage.locator('.amll').getByText('測試軟件').first().waitFor()
    await stage.locator('[data-amll-role="main"]').filter({ hasText: '藍天' }).first().click()
    await tab.waitForFunction(() => document.querySelector('.stage .progress input').valueAsNumber === 11)
    lastCue = '26'
    await stage.getByTitle('搜尋歌詞').click()
    await picker.getByRole('button', { name: '自動選擇' }).click()
    await picker.waitFor({ state: 'hidden' })
    await stage.locator('.amll').getByText('測試軟件').first().waitFor({ state: 'hidden' })
    await stage.locator('[data-amll-role="main"]').filter({ hasText: '白雲' }).first().click()
    await tab.waitForFunction(() => document.querySelector('.stage .progress input').valueAsNumber === 26)
    const settings = tab.locator('dialog.preferences')
    await stage.getByText('歌詞設定').click()
    const before = requests.length
    await settings.getByRole('switch', { name: '僅使用原平臺歌詞' }).check()
    await settings.getByRole('button', { name: '完成' }).click()
    await stage.locator('.amll').getByText('白雲').first().waitFor()
    assert.equal(await stage.getByTitle('搜尋歌詞').count(), 0)
    assert.deepEqual(requests.slice(before), ['/api/getLyric?songmid=TestMid&trans=1'])
    const previous = requests.length
    await stage.getByTitle('收起歌詞').click()
    await tab.goto(`${base}/#local`)
    await tab.locator('input[type=file]').setInputFiles([
      { name: 'Offline.wav', mimeType: 'audio/wav', buffer: audio },
      { name: 'Offline.lrc', mimeType: 'text/plain', buffer: Buffer.from('[00:01]備援') },
      { name: 'Offline.TTML', mimeType: 'application/ttml+xml', buffer: Buffer.from(xml) },
    ])
    await tab.locator('footer').getByText('Offline', { exact: true }).waitFor()
    await tab.locator('footer').getByTitle('播放中', { exact: true }).click()
    await stage.getByTitle('顯示歌詞').click()
    await stage.locator('.amll').getByText('髮', { exact: true }).first().waitFor()
    assert.equal(requests.length, previous)
    console.log('AMLL word timing, conversion, source selection and local TTML precedence passed')
  } finally {
    await tab.close()
  }
}
try {
  await testWordLyrics()
  await testStationPlayback()
  await nav('home')
  await page.locator('h1').waitFor()
  await click('導覽')
  assert.equal(await page.locator('aside').isVisible(), false)
  await click('導覽')
  await page.locator('aside').waitFor()
  const initial = await page.evaluate(() =>
    performance
      .getEntriesByType('resource')
      .filter((e) => e.name.endsWith('.js'))
      .map((e) => new URL(e.name).pathname),
  )
  assert.ok(initial.every((url) => !/LocalMusic|SyncedLines/.test(url)))
  await page.keyboard.press('Control+k')
  assert.equal(await page.locator('input:focus').getAttribute('aria-label'), '搜尋')
  await nav('local')
  assert.equal(await page.locator('aside .themes').count(), 0)
  await click('設定')
  await click('深色')
  await page.reload()
  await click('設定')
  await page.locator('.themes button[title="深色"][aria-pressed=true]').waitFor()
  await shot('appearance')
  const background = () => page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor)
  const dark = await background()
  await page.emulateMedia({ colorScheme: 'dark' })
  await click('淺色')
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'light')
  const light = await background()
  assert.notEqual(light, dark)
  await click('跟隨系統')
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'system')
  assert.equal(await background(), dark)
  await page.locator('.preferences .accent').click()
  await page.emulateMedia({ colorScheme: 'light' })
  assert.equal(await background(), light)
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.route('https://**/*', (route) => route.abort())
  await page.route('**/api/**', (route) => route.abort())
  await page.locator('input[type=file]').setInputFiles([
    { name: 'broken.wav', mimeType: 'audio/wav', buffer: Buffer.from('invalid') },
    ...['Night Sea', 'Waves'].map((name) => ({ name: name + '.wav', mimeType: 'audio/wav', buffer: wave(30) })),
    {
      name: 'Night Sea.lrc',
      mimeType: 'text/plain',
      buffer: Buffer.from(
        '[00:00]夜裡的海\n[00:04]海風吹過\n[00:10]Across the water\n[00:15]聽見潮聲\n[00:22]天色漸亮',
      ),
    },
  ])
  await page.getByTitle('暫停').waitFor()
  const firstMenu = page.locator('main .row-menu').first()
  await firstMenu.press('Enter')
  await page.locator('.song-actions:popover-open').waitFor()
  assert.equal(await page.locator('[role=menuitem]:focus').textContent(), '下一首播放')
  await page.keyboard.press('ArrowDown')
  assert.equal(await page.locator('[role=menuitem]:focus').textContent(), '加入播放列表')
  await page.keyboard.press('Escape')
  assert.ok(await firstMenu.evaluate((el) => el === document.activeElement))
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await firstMenu.click()
  const popover = page.locator('.song-actions:popover-open')
  assert.match(await popover.evaluate((el) => getComputedStyle(el).transitionDuration), /0.12s/)
  await page.keyboard.press('Escape')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await firstMenu.click()
  assert.equal(await popover.evaluate((el) => el.getAnimations().length), 0)
  await page.keyboard.press('Escape')
  await page.getByText(/無法讀取：/).waitFor()
  assert.equal(await page.evaluate(() => navigator.mediaSession.metadata.title), 'Night Sea')
  await click('暫停')
  await click('播放')
  await page.getByTitle('暫停').waitFor()
  await queueAction(-1, '下一首播放')
  await queueAction(0, '加入播放列表')
  await click('播放列表')
  await shot('dark-queue')
  assert.deepEqual(await page.locator('.rail .track-title > a').allTextContents(), [
    'Night Sea',
    'Waves',
    'Waves',
    'Night Sea',
  ])
  await page.locator('.rail .current').getByTitle('下移').click()
  assert.equal(await page.locator('.rail .track').nth(1).getAttribute('aria-current'), 'true')
  await page.locator('.rail .current').getByTitle('上移').click()
  assert.equal(await page.locator('.rail .track').first().getAttribute('aria-current'), 'true')
  await page.getByTitle('從播放列表移除').last().click()
  await page.getByTitle('從播放列表移除').last().click()
  await click('關閉播放列表')
  await click('下一首')
  await page.locator('footer').getByText('Waves').waitFor()
  await click('上一首')
  await page.getByTitle('暫停').waitFor()
  await click('列表循環')
  await page.getByTitle('單曲循環').waitFor()
  await page.locator('footer .progress input').press('End')
  await page.waitForFunction(() => document.querySelector('footer .progress input').valueAsNumber < 2)
  assert.equal(await page.locator('footer .now-title').textContent(), 'Night Sea')
  await click('隨機播放')
  assert.equal(await page.getByTitle('隨機播放', { exact: true }).getAttribute('aria-pressed'), 'true')
  await page.getByTitle('單曲循環').waitFor()
  await click('單曲循環')
  await click('隨機播放')
  await click('順序播放')
  await click('歌詞')
  await page.locator('.rail').getByText('Across the water', { exact: false }).first().waitFor()
  await page.emulateMedia({ colorScheme: 'light' })
  const railPlayer = page.locator('.rail .amll-lyric-player')
  assert.ok(
    await railPlayer.evaluate(
      (el) =>
        getComputedStyle(el).color === getComputedStyle(document.documentElement).color &&
        parseFloat(getComputedStyle(el).fontSize) < 30,
    ),
  )
  await shot('light-rail')
  await page.emulateMedia({ colorScheme: 'dark' })
  await shot('lyric-rail')
  await click('全螢幕歌詞')
  await page.locator('dialog').getByText('Across the water', { exact: false }).first().waitFor()
  await shot('lyrics')
  await page.locator('dialog').getByText('Across the water', { exact: false }).first().click()
  await page.waitForFunction(() => document.querySelector('dialog input').valueAsNumber >= 10)
  await page.setViewportSize({ width: 390, height: 844 })
  await shot('mobile-lyrics')
  await page.setViewportSize({ width: 844, height: 390 })
  await shot('landscape-lyrics')
  assert.ok(await page.locator('dialog .controls').evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight))
  await page.setViewportSize({ width: 390, height: 844 })
  await click('收起歌詞')
  await click('播放中')
  await page.locator('.cover-view').waitFor()
  await shot('now-playing')
  await click('顯示歌詞')
  await page.locator('dialog .synced').waitFor()
  await click('收起歌詞')
  await page.locator('footer .sound-btn').click()
  await page.locator('dialog.preferences .equalizer').waitFor()
  await page.keyboard.press('Escape')
  await click('播放列表')
  await page.getByTitle('從播放列表移除').last().click()
  assert.equal(await page.locator('dialog .track').count(), 1)
  await page.getByText('清空', { exact: true }).click()
  await page.getByText('目前沒有歌曲').waitFor()
  await click('關閉播放列表')
  await queueAction(0, '加入播放列表')
  await page.locator('footer').getByTitle('播放', { exact: true }).waitFor()
  await page.locator('footer').getByTitle('播放', { exact: true }).click()
  await page.locator('footer').getByTitle('暫停').waitFor()
  await click('上一首')
  await page.getByText('清空本機清單').click()
  await page.getByText('尚未播放').waitFor()
  assert.equal(await page.locator('main .track').count(), 0)
  await page.unroute('https://**/*')
  await page.unroute('**/api/**')
  await page.setViewportSize({ width: 1280, height: 840 })
  await nav('home')
  await page.locator('.tile,.feedback button').first().waitFor({ timeout: 30000 })
  if (await page.locator('.tile').count())
    await page.locator('.tile img').evaluateAll((imgs) => Promise.all(imgs.slice(0, 10).map((img) => img.decode())))
  await page.locator('.error').waitFor({ state: 'hidden' })
  assert.ok(
    await page
      .locator('.station strong')
      .first()
      .evaluate((el) => el.offsetWidth < el.parentElement.offsetWidth * 0.45),
  )
  await shot('home')
  await page.emulateMedia({ colorScheme: 'light' })
  await shot('light-home')
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.setViewportSize({ width: 390, height: 844 })
  await shot('mobile-home')
  await page.locator('.mobile-tabs a[href="#collection"]').click()
  await page.locator('.library-index a[href="#local"]').click()
  await page.getByRole('heading', { name: '本機音樂' }).waitFor()
  await page.locator('.mobile-tabs a[href="#search"]').click()
  await page.getByRole('heading', { name: '搜尋', exact: true }).waitFor()
  await page.locator('.mobile-tabs a[href="#home"]').click()
  await page.locator('.tile,.feedback button').first().waitFor()
  await page.setViewportSize({ width: 1280, height: 840 })
  assert.deepEqual(errors, [])
  console.log('Headless local player, lyrics, queue and responsive layout passed')
  if (process.env.MOFF_LIVE) {
    await page.locator('.tile').first().click()
    await page.locator('.track').first().waitFor()
    await page.locator('.track').nth(12).scrollIntoViewIfNeeded()
    const before = await page.locator('main').evaluate((el) => el.scrollTop)
    await page.locator('.track').nth(12).locator('.track-title > a').click()
    await page.getByRole('heading', { name: '歌曲介紹' }).waitFor()
    await click('返回')
    await page.locator('.track').nth(12).waitFor()
    assert.ok(before > 0 && Math.abs((await page.locator('main').evaluate((el) => el.scrollTop)) - before) < 2)
    await shot('playlist')
    await page.locator('.track-name a').first().click()
    await page.getByRole('heading', { name: '歌曲介紹' }).waitFor()
    await page.locator('dl dt').first().waitFor()
    await page.getByRole('searchbox', { name: '搜尋', exact: true }).fill('周杰倫')
    await page.getByRole('searchbox', { name: '搜尋', exact: true }).press('Enter')
    await searchResults('歌曲', '.track')
    await page.locator('main .track').first().getByTitle('收藏至歌單', { exact: true }).click()
    await page.locator('.like-menu:popover-open').getByRole('button', { name: 'QQ 音樂', exact: true }).click()
    await page.locator('.like-menu:popover-open').getByRole('button', { name: '登入 QQ 音樂' }).click()
    await page.getByRole('dialog', { name: '登入 QQ 音樂' }).waitFor()
    await click('關閉登入')
    const filter = page.getByRole('searchbox', { name: '篩選曲目' })
    await filter.fill('no such track 19119928')
    await page.getByText('找不到符合的曲目').waitFor()
    await filter.fill('')
    await page.locator('.track').first().waitFor()
    await shot('search')
    await page.locator('.track-name a').first().click()
    await page.getByRole('heading', { name: '歌曲介紹' }).waitFor()
    await page.locator('header .artists a').first().click()
    await page.locator('header.round').waitFor()
    assert.equal(await page.locator('header.round h1').innerText(), '周杰倫')
    await page.locator('.track').first().waitFor()
    await page.locator('header.round img').evaluate((img) => img.decode())
    assert.ok((await page.locator('.track').count()) > 1)
    await shot('artist')
    await page.locator('main .filters').getByText('專輯').click()
    await page.locator('main .tile[href^="#album?"]').first().waitFor()
    await page.locator('main .filters').getByText('歌曲').click()
    await page.locator('.album a').first().click()
    await page.locator('header:not(.round)').waitFor()
    await page.locator('.track').first().waitFor()
    assert.equal(await page.locator('.numbered .thumb span').nth(1).textContent(), '2')
    await shot('album')
    await page.getByRole('searchbox', { name: '搜尋', exact: true }).fill('周杰倫')
    await page.getByRole('searchbox', { name: '搜尋', exact: true }).press('Enter')
    await page.locator('.filters').getByText('專輯').click()
    await searchResults('專輯', '.tile')
    await page.locator('.tile').first().click()
    await page.locator('.track').first().waitFor()
    await page.locator('aside').getByRole('button', { name: '登入 QQ 音樂' }).click()
    await page.locator('dialog.login img').waitFor({ timeout: 30000 })
    assert.equal(await page.locator('dialog').evaluate((el) => getComputedStyle(el).backgroundColor), dark)
    await page.waitForResponse((r) => r.url().includes('/api/login/qr/check') && r.status() === 200)
    await click('關閉登入')
    for (const [type, expected] of [
      ['singer', 'header.round'],
      ['playlist', 'header.detail'],
    ]) {
      await nav(`search?keyword=周杰倫&type=${type}`)
      await searchResults(type === 'singer' ? '歌手' : '歌單', '.tile')
      await page.locator('.tile').first().click()
      await page.locator(expected).waitFor()
      await page.locator('.track').first().waitFor()
    }
    for (const kind of ['daily', 'guess', 'radar', 'library', 'likes']) {
      await nav(['daily', 'guess', 'radar'].includes(kind) ? `${kind}?source=qq` : kind)
      const name = { daily: '每日推薦', guess: '猜你喜歡', radar: '專屬雷達', likes: '我喜歡', library: '我的歌單' }[
        kind
      ]
      await page.getByRole('heading', { name, exact: true }).waitFor()
      if (kind === 'radar') await page.locator('.track').first().waitFor()
      else if (kind === 'likes') await page.getByText(/只儲存在這臺裝置/).waitFor()
      else await page.locator('main').getByRole('button', { name: '登入 QQ 音樂', exact: true }).waitFor()
    }
    assert.deepEqual(errors, [])
  }
} catch (error) {
  await shot('failure')
  throw error
} finally {
  await browser.close()
}
