import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright'
import { serveWave, wave } from './wave.mjs'

const base = process.env.MOFF_URL || 'http://127.0.0.1:5173'
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--mute-audio'] })
const page = await browser.newPage({ viewport: { width: 1240, height: 820 } })
page.setDefaultTimeout(6000)
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
const writes = []
let qqLists = [{ dirId: 2, dirName: 'Evening', tid: 42, songNum: 1 }]
const qq = {
  id: 101,
  mid: 'q101',
  name: 'Blue Hour',
  singer: [{ mid: 'qa', name: 'North' }],
  album: { mid: 'qb', name: 'Dusk' },
  interval: 30,
  pay: { pay_play: 1 },
}
const ne = {
  id: 202,
  name: 'Blue Hour',
  ar: [{ id: 12, name: 'North' }],
  al: { id: 34, name: 'Dusk' },
  dt: 30000,
  fee: 1,
}
const list = { id: 42, name: '收藏清單'.repeat(10), trackCount: 2, own: true }
const qqProfile = { str_musicid: '1234567890123456789', nickname: 'Summer', avatarUrl: '/note.svg' }
const profile = { userId: 2, nickname: 'River', follows: 0, followeds: 27 }
let signedIn = false
let checks = 0
let searchCount = 0
const tone = wave(30)
const lyricLookups = []
const automatic = Promise.withResolvers()
function sheet(label) {
  return `<tt xmlns="http://www.w3.org/ns/ttml"><body><div><p begin="0s" end="10s"><span begin="0s" end="4s">${label}</span><span begin="4s" end="10s">詞</span></p></div></body></tt>`
}
const shot = (name) => page.screenshot({ path: `test-results/platforms-${name}.png`, animations: 'disabled' })
const menu = page.locator('.like-menu:popover-open')
const account = page.locator('.account-row[data-source="netease"]')
const qqRow = page
  .locator('main .track')
  .filter({ has: page.locator('a[href*="id=q101"]') })
  .first()
const neRow = page
  .locator('main .track')
  .filter({ has: page.locator('a[href*="id=202"]') })
  .first()
async function withinScreen(element) {
  const rect = await element.boundingBox()
  const { width, height } = page.viewportSize()
  assert.ok(
    rect && rect.x >= 0 && rect.y >= 0 && rect.x + rect.width <= width + 1 && rect.y + rect.height <= height + 1,
    JSON.stringify(rect),
  )
}
try {
  mkdirSync('test-results', { recursive: true })
  await page.route('**/*', (route) => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin !== new URL(base).origin) return route.abort()
    if (url.pathname === '/tone.wav') return serveWave(route, tone)
    if (!url.pathname.startsWith('/api/')) return route.continue()
    const json = (data) => route.fulfill({ json: data })
    switch (url.pathname) {
      case '/api/login/status':
        return json({ data: { profile: qqProfile } })
      case '/api/user/profile':
        return json({
          profile: {
            ...qqProfile,
            avatarUrl: 'https://example.invalid/photo',
            publicId: 'summer-id',
            listeningLevel: 4,
            vipLevel: 7,
          },
        })
      case '/api/login/refresh':
        return json({ code: 200 })
      case '/api/user/liked-songs':
        return json({ songs: [{ ...qq, id: 900, mid: 'onlyqq', name: 'QQ saved' }] })
      case '/api/user/playlist':
        return json({
          playlist: [...qqLists.map((p) => ({ ...p, moffOwned: true })), { tid: 51, dirName: 'Read only', dirId: 2 }],
        })
      case '/api/user/playlist/create': {
        const { name } = req.postDataJSON()
        writes.push([url.pathname, name])
        const tid = name === 'Empty' ? 44 : 43
        qqLists.push({ dirId: 3, dirName: name, tid, songNum: 0 })
        return json({ code: 200, tid, name, verified: true })
      }
      case '/api/search':
        return json({ items: [qq] })
      case '/api/getMusicPlay/q101':
        return json({ data: { playUrl: { q101: { url: '/tone.wav' } } } })
      case '/api/getLyric':
        return json({ response: { lyric: '[00:00]Evening' } })
      case '/api/netease/search':
        searchCount++
        return json({ items: [ne] })
      case '/api/netease/status':
        return json({ profile: signedIn ? profile : null })
      case '/api/netease/profile':
        return json({ profile: { ...profile, level: 10, listenSongs: 1240 } })
      case '/api/netease/login/qr':
        if (req.method() === 'POST') return json({ key: 'test', url: 'https://example.invalid/login' })
        checks++
        signedIn = true
        return json({ code: 803 })
      case '/api/netease/logout':
        signedIn = false
        return json({ code: 200 })
      case '/api/netease/likes':
        return json({ tracks: [{ ...ne, id: 900, name: 'Cloud saved' }] })
      case '/api/netease/library':
        return json({ playlists: [list, { ...list, id: 44, name: 'Following', own: false }] })
      case '/api/netease/playlist/tracks':
      case '/api/user/playlist/tracks':
        writes.push([url.pathname, req.postDataJSON()])
        if (req.postDataJSON().tid === '44') return route.fulfill({ status: 502, json: {} })
        return json({ code: 200, changed: true, added: true })
      case '/api/netease/like':
        writes.push([url.pathname, req.postDataJSON()])
        return json({ liked: req.postDataJSON().liked })
      case '/api/netease/url':
        return json({ url: '/tone.wav' })
      case '/api/netease/lyric':
        return json({ lrc: '[00:00.00]原版' })
      case '/api/lyrics/amll':
      case '/api/lyrics/search': {
        lyricLookups.push(url.search)
        if (url.searchParams.get('source') !== 'netease') return route.fulfill({ status: 400 })
        if (url.pathname.endsWith('/search'))
          return json({ items: [{ id: 7, title: 'Other edition', artists: 'North' }], more: false })
        if (url.searchParams.get('id') === '7') return json({ ttml: sheet('另') })
        if (url.searchParams.get('mid') !== '202') return route.fulfill({ status: 404 })
        return automatic.promise.then(() => json({ ttml: sheet('新') }))
      }
      case '/api/netease/track':
        return json({ track: ne })
      case '/api/netease/collection':
        return json({ name: 'Dusk', tracks: [ne] })
      default:
        return route.fulfill({ status: 404 })
    }
  })
  await page.goto(`${base}/#search?keyword=Blue&type=song`)
  await page.locator('html[data-language-ready="zh-TW"]').waitFor()
  await qqRow.getByText('SVIP').waitFor()
  await neRow.getByText('黑膠 VIP').waitFor()
  await account.getByRole('button', { name: '登入 網易雲音樂' }).click()
  await page.locator('dialog.login img').waitFor()
  assert.ok(
    await page.locator('dialog.login img').evaluate(async (img) => {
      await img.decode()
      return img.naturalWidth > 120
    }),
  )
  await account.getByText(profile.nickname).waitFor()
  await page.locator('dialog.login').waitFor({ state: 'hidden' })
  assert.equal(checks, 1)
  await page.locator('aside nav').getByText('Evening').waitFor()
  await page.locator('aside nav').getByText(list.name).waitFor()
  await account.locator('.account-user').press('Enter')
  const card = page.locator('.account-card:popover-open')
  await card.getByText('Lv.10').waitFor()
  await card.getByText('ID · 2').waitFor()
  await card.getByText('27').waitFor()
  await page.keyboard.press('Tab')
  assert.equal(await card.locator('button:focus').textContent(), '登出')
  await withinScreen(card)
  await shot('account')
  await page.keyboard.press('Escape')
  assert.ok(await account.locator('button:focus').count())
  await page.locator('.account-row[data-source="qq"] .account-user').press('Enter')
  await card.getByText('ID · summer-id', { exact: true }).waitFor()
  await card.getByText('音樂 ID · ' + qqProfile.str_musicid, { exact: true }).waitFor()
  await card.getByText('Lv.4', { exact: true }).waitFor()
  await card.getByText('Lv.7', { exact: true }).waitFor()
  await card.locator('.account-card-avatar img[src="/note.svg"]').evaluate((img) => img.decode())
  await withinScreen(card)
  await shot('qq-profile')
  await page.keyboard.press('Escape')
  const before = searchCount
  await qqRow.locator('.favorite').press('Enter')
  await menu.getByText('Evening').waitFor()
  assert.equal(await menu.locator('.favorite-source').textContent(), 'QQ 音樂')
  assert.equal(await menu.getByText('網易雲音樂').count(), 0)
  assert.equal(await menu.getByText(list.name).count(), 0)
  assert.equal(searchCount, before)
  await menu.getByText('本機收藏').click()
  await neRow.locator('.favorite').click()
  await menu.getByText(list.name).waitFor()
  assert.equal(await menu.locator('.favorite-source').textContent(), '網易雲音樂')
  assert.equal(await menu.getByText('QQ 音樂').count(), 0)
  assert.equal(await menu.getByText('Evening').count(), 0)
  assert.equal(await menu.getByText('Following').count(), 0)
  assert.deepEqual(writes, [])
  await withinScreen(menu)
  await shot('netease')
  await menu.getByText(list.name).click()
  await page.getByText(`已加入「${list.name}」`).waitFor()
  assert.deepEqual(writes, [['/api/netease/playlist/tracks', { id: ne.id, playlistId: list.id }]])
  await neRow.locator('.favorite').click()
  await menu.getByText('紅心歌單').click()
  await neRow.locator('.liked').waitFor()
  assert.deepEqual(writes[1], ['/api/netease/like', { id: ne.id, liked: true }])
  await qqRow.locator('.favorite').click()
  await menu.getByText('Evening').click()
  await page.getByText('已加入「Evening」').waitFor()
  assert.deepEqual(writes[2], ['/api/user/playlist/tracks', { tid: '42', op: 'add', songs: [{ id: qq.id, type: 0 }] }])
  const transfer = page.locator('dialog.transfer')
  await qqRow.locator('.row-menu').click()
  await page.getByRole('menuitem', { name: '加入 網易雲音樂 歌單' }).click()
  await transfer.getByText(/配對版本：Blue Hour/).waitFor()
  assert.ok(await transfer.getByText('已在紅心歌單').isDisabled())
  assert.equal(writes.length, 3)
  await transfer.getByText(list.name).click()
  await page.getByText(`已加入「${list.name}」`).waitFor()
  await neRow.locator('.row-menu').click()
  await page.getByRole('menuitem', { name: '加入 QQ 音樂 歌單' }).click()
  await transfer.getByText('Evening').click()
  await page.getByText('已加入「Evening」').waitFor()
  assert.deepEqual(writes.splice(3), [
    ['/api/netease/playlist/tracks', { id: ne.id, playlistId: list.id }],
    ['/api/user/playlist/tracks', { tid: '42', op: 'add', songs: [{ id: qq.id, type: 0 }] }],
  ])
  await qqRow.locator('.thumb').click()
  await page.getByTitle('暫停', { exact: true }).waitFor()
  await page.getByTitle('播放中', { exact: true }).click()
  const stage = page.locator('.stage')
  await stage.locator('.favorite').click()
  await menu.getByText('QQ 音樂', { exact: true }).waitFor()
  await menu.getByText('Evening').waitFor()
  qqLists = []
  await menu.getByText('重新整理歌單').click()
  await menu.getByText('還沒有可加入的自建歌單。').waitFor()
  assert.equal(await menu.getByText('網易雲音樂').count(), 0)
  await shot('empty-qq')
  await menu.getByText('新增歌單').click()
  const name = menu.getByRole('textbox')
  await name.fill('a'.repeat(21))
  assert.ok(await menu.getByText('建立並加入').isDisabled())
  await name.fill('  新清單  ')
  await name.press('Enter')
  await stage.getByText('已加入「新清單」').waitFor()
  assert.deepEqual(writes.splice(3), [
    ['/api/user/playlist/create', '新清單'],
    ['/api/user/playlist/tracks', { tid: '43', op: 'add', songs: [{ id: qq.id, type: 0 }] }],
  ])
  await stage.locator('.favorite').click()
  await menu.getByText('新增歌單').click()
  await name.fill('Empty')
  await name.press('Enter')
  await stage.getByText('已建立「Empty」，請打開歌單確認歌曲是否已加入。').waitFor()
  assert.deepEqual(writes.splice(3), [
    ['/api/user/playlist/create', 'Empty'],
    ['/api/user/playlist/tracks', { tid: '44', op: 'add', songs: [{ id: qq.id, type: 0 }] }],
  ])
  const ordinary = [{ dirId: 2, dirName: 'Evening', tid: 42, songNum: 1 }]
  qqLists = Array.from({ length: 18 }, (_, i) => ({ tid: 100 + i, dirId: 4 + i, dirName: '歌單 ' + i })).concat(
    ordinary,
  )
  await stage.locator('.favorite').click()
  await menu.getByText('QQ 音樂', { exact: true }).waitFor()
  await menu.getByText('Empty').waitFor()
  await menu.getByText('重新整理歌單').click()
  await menu.getByText('Evening').scrollIntoViewIfNeeded()
  await withinScreen(menu)
  await withinScreen(menu.getByText('Evening'))
  await shot('fullscreen-qq')
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'hidden' })
  qqLists = ordinary
  await page.keyboard.press('Escape')
  await neRow.locator('.thumb').click()
  await page.getByTitle('暫停', { exact: true }).waitFor()
  assert.match(await page.locator('footer .now-info a').last().getAttribute('href'), /source=netease/)
  await page.getByTitle('播放中', { exact: true }).click()
  const picker = page.locator('dialog.lyric-picker')
  const current = (text) => stage.locator('[data-amll-role="main"]').filter({ hasText: text }).first().waitFor()
  await current('原版')
  automatic.resolve()
  await current('新詞')
  await stage.getByTitle('搜尋歌詞').click()
  await picker.getByRole('searchbox').press('Enter')
  await picker.getByText('Other edition').click()
  await current('另詞')
  await stage.getByTitle('搜尋歌詞').click()
  await picker.getByRole('button', { name: '使用 網易雲音樂歌詞' }).click()
  await current('原版')
  await stage.getByTitle('搜尋歌詞').click()
  await picker.getByRole('button', { name: '自動選擇' }).click()
  await current('新詞')
  const lookups = lyricLookups.length
  await stage.getByText('歌詞設定').click()
  const lyricsSettings = page.locator('dialog.preferences')
  await lyricsSettings.getByRole('switch', { name: '僅使用原平臺歌詞' }).check()
  await lyricsSettings.getByRole('button', { name: '完成' }).click()
  await current('原版')
  assert.equal(lyricLookups.length, lookups)
  assert.equal(await stage.getByTitle('搜尋歌詞').count(), 0)
  await page.locator('.stage .metadata a').first().click()
  await page.getByRole('heading', { name: '歌曲介紹' }).waitFor()
  assert.match(page.url(), /song\?id=202.*source=netease/)
  await page.locator('aside').getByText('我的歌單', { exact: true }).click()
  const sort = page.locator('main').getByRole('button', { name: '歌曲數' })
  await sort.click()
  await page.waitForFunction(() => {
    const button = document.querySelector('main .filters button[aria-pressed=true]')
    return button && getComputedStyle(button).backgroundColor === getComputedStyle(document.documentElement).color
  })
  assert.match(await page.locator('main .tile:not(.heart-tile)').first().getAttribute('href'), /source=netease/)
  await shot('library')
  await page.locator('aside').getByText('搜尋', { exact: true }).click()
  await page.locator('.search-history-item a').click()
  await page.setViewportSize({ width: 360, height: 640 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await neRow.locator('.favorite').click()
  await menu.getByText(list.name).waitFor()
  await withinScreen(menu)
  await shot('mobile')
  await menu.getByText('本機收藏').click()
  assert.equal(writes.length, 3)
  await page.goto(`${base}/#likes`)
  await neRow.waitFor()
  await page.locator('main').getByText('Cloud saved').waitFor()
  assert.equal(await page.locator('main').getByText('QQ saved').count(), 0)
  await page.locator('main a[href="#likes?source=qq"]').click()
  await page.locator('main').getByText('QQ saved').waitFor()
  assert.equal(await page.locator('main').getByText('Cloud saved').count(), 0)
  assert.equal(await qqRow.count(), 0)
  await page.locator('.likes-heading a').click()
  await page.locator('main a[href="#likes?local=1&source=qq"]').click()
  await qqRow.waitFor()
  assert.equal(await neRow.count(), 0)
  await page.reload()
  await qqRow.waitFor()
  assert.equal(await neRow.count(), 0)
  await page.locator('main a[href="#likes?local=1&source=netease"]').click()
  await neRow.waitFor()
  assert.equal(await qqRow.count(), 0)
  await page.locator('.likes-heading a').click()
  await page.locator('main a[href="#likes?source=netease"]').click()
  await page.locator('main').getByText('Cloud saved').waitFor()
  await page.getByTitle('導覽', { exact: true }).click()
  await account.locator('button.account-user').click()
  await card.getByText('登出').click()
  await account.getByText('登入 網易雲音樂').waitFor()
  await page.locator('aside').getByText(qqProfile.nickname).waitFor()
  await page.locator('aside').getByText('Evening').waitFor()
  assert.equal(await page.locator('aside nav').getByText(list.name).count(), 0)
  await page.locator('main').getByText('QQ saved').waitFor()
  assert.equal(await page.locator('main .source-filters').count(), 0)
  assert.equal(await page.locator('main').getByText('Cloud saved').count(), 0)
  assert.equal(await page.locator('main .track').count(), 1)
  assert.deepEqual(errors, [])
  console.log('Dual-platform login, keyboard, source-specific favorites, playback, AMLL, sorting and logout passed')
} catch (error) {
  await shot('failure')
  throw error
} finally {
  automatic.resolve()
  await browser.close()
}
