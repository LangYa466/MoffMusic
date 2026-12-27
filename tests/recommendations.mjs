import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const base = process.env.MOFF_URL || 'http://127.0.0.1:5173'
const origin = new URL(base).origin
const browser = await chromium.launch({ headless: true, channel: 'chrome' })
const page = await browser.newPage({
  viewport: { width: 1240, height: 820 },
  timezoneId: 'Asia/Taipei',
  serviceWorkers: 'block',
})
page.setDefaultTimeout(6000)
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
const main = page.locator('main')
const titles = main.locator('.track-title a')
const filters = main.getByRole('group', { name: '音樂來源' })
const daily = []
const qq = { id: 7, mid: '7', name: 'Paper Boat', singer: [{ mid: 'qa', name: 'Summer' }], interval: 90 }
const cloud = {
  id: 7,
  name: 'Copper Bell',
  ar: [
    { id: 51, name: 'River' },
    { id: 53, name: 'Lake' },
  ],
  al: { id: 52, name: 'Meadow' },
  dt: 183000,
  fee: 1,
}
let qqProfile = { str_musicid: '10', nickname: 'Sunny' }
let profile = { userId: 20, nickname: 'Misty' }
let unavailable = false
let alternative

try {
  await page.clock.install({ time: new Date('2026-05-01T23:58:00+08:00') })
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin !== origin) return route.abort()
    if (!url.pathname.startsWith('/api/')) return route.continue()
    const json = (data) => route.fulfill({ json: data })
    switch (url.pathname) {
      case '/api/login/status':
        return json({ data: { profile: qqProfile } })
      case '/api/user/profile':
        return json({ profile: qqProfile })
      case '/api/netease/profile':
        return json({ profile })
      case '/api/netease/status':
        return json({ profile })
      case '/api/netease/login/qr':
        if (route.request().method() === 'POST') return json({ key: 'test', url: 'https://example.invalid/login' })
        profile = { userId: 21, nickname: 'Rain' }
        return json({ code: 803 })
      case '/api/login/refresh':
        return json({ code: 200 })
      case '/api/user/playlist':
        return json({ playlist: [] })
      case '/api/user/liked-songs':
        return json({ songs: [] })
      case '/api/netease/library':
        return json({ playlists: [] })
      case '/api/netease/collection':
        return json({ name: 'Daily picks', tracks: [{ ...cloud, name: `${profile.nickname} picks` }] })
      case '/api/netease/likes':
        return json({ tracks: [] })
      case '/api/user/daily-songs':
        daily.push('qq')
        return qqProfile ? json({ songs: [qq] }) : route.fulfill({ status: 401 })
      case '/api/netease/station':
        daily.push(`${url.searchParams.get('group')}:${url.searchParams.get('page')}`)
        if (!profile) return route.fulfill({ status: 401 })
        if (unavailable) return route.fulfill({ status: 502, json: { error: '網易雲音樂暫時無法提供推薦。' } })
        return json({ tracks: [cloud], more: false, alternative })
      case '/api/netease/logout':
        profile = null
        return json({ code: 200 })
      case '/api/logout':
        qqProfile = null
        return json({ code: 200 })
      case '/api/recommend/playlists':
        return url.searchParams.get('offset') === '0'
          ? json({ playlists: [{ id: 8, name: 'Garden' }], more: true, next: 30 })
          : json({ playlists: [{ id: 9, name: 'Forest' }], more: false })
      case '/api/netease/recommend':
        return json({ items: [{ id: 8, name: 'Valley', trackCount: 4, creator: { nickname: 'Moon' } }], more: false })
      default:
        return route.fulfill({ status: 404 })
    }
  })

  await page.goto(`${base}/#daily`)
  await page.locator('html[data-language-ready="zh-TW"]').waitFor()
  await page.locator('aside .account-name', { hasText: 'Misty' }).waitFor()
  const row = main.locator('.track').filter({ hasText: 'Copper Bell' })
  await row.getByText('黑膠 VIP').waitFor()
  assert.deepEqual(await titles.allTextContents(), ['Paper Boat', 'Copper Bell'])
  assert.equal(await row.locator('.artists').textContent(), 'River、Lake')
  assert.equal(await row.locator('.album').textContent(), 'Meadow')
  assert.equal(await row.locator('small').textContent(), '3:03')
  await row.getByRole('img', { name: '網易雲音樂' }).waitFor()
  for (const [kind, id] of [
    ['song', '7'],
    ['artist', '51'],
    ['artist', '53'],
    ['album', '52'],
  ]) {
    await row.locator(`a[href^="#${kind}?id=${id}&"][href*="source=netease"]`).waitFor()
  }
  assert.equal(await main.getByText('載入更多歌曲').count(), 0)

  daily.length = 0
  await filters.getByText('網易雲音樂').click()
  await filters.locator('[aria-current="true"][href="#daily?source=netease"]').waitFor()
  await row.waitFor()
  assert.deepEqual(await titles.allTextContents(), ['Copper Bell'])
  assert.deepEqual(daily, ['daily:1'])
  await filters.getByText('QQ 音樂').click()
  await filters.locator('[aria-current="true"][href="#daily?source=qq"]').waitFor()
  await titles.filter({ hasText: 'Paper Boat' }).waitFor()
  assert.deepEqual(await titles.allTextContents(), ['Paper Boat'])
  assert.deepEqual(daily, ['daily:1', 'qq'])
  alternative = { id: 19, name: 'Daily picks' }
  await filters.getByText('聚合').click()
  await filters.locator('[aria-current="true"][href="#daily"]').waitFor()
  await row.waitFor()

  await main.getByRole('button', { name: '更新推薦' }).click()
  await main
    .locator('a.station-alternative[href*="id=19"][href*="source=netease"]')
    .filter({ hasText: 'Daily picks' })
    .waitFor()
  assert.deepEqual(await titles.allTextContents(), ['Paper Boat', 'Copper Bell'])
  await main.locator('a.station-alternative').click()
  await main.getByText('Misty picks').waitFor()
  await page.goto(`${base}/#daily`)
  await row.waitFor()
  alternative = undefined

  unavailable = true
  await main.getByRole('button', { name: '更新推薦' }).click()
  await main
    .locator('.feedback.partial')
    .getByText(/網易雲音樂載入失敗/)
    .waitFor()
  assert.deepEqual(await titles.allTextContents(), ['Paper Boat'])
  unavailable = false
  cloud.name = 'Evening Song'
  await main.getByRole('button', { name: '再試一次' }).click()
  await main.getByText('Evening Song').waitFor()
  assert.equal(await main.locator('.feedback').count(), 0)
  cloud.name = 'New Day'
  await page.clock.fastForward(3 * 60_000)
  await main.getByText('New Day').waitFor()
  assert.deepEqual(await titles.allTextContents(), ['Paper Boat', 'New Day'])

  for (const [source, label] of [
    ['netease', '網易雲音樂'],
    ['qq', 'QQ 音樂'],
  ]) {
    await page.locator(`.account-row[data-source="${source}"] .account-user`).click()
    await page.locator('.account-card:popover-open').getByText('登出').click()
    await main.getByRole('button', { name: `登入 ${label}` }).waitFor()
    assert.deepEqual(await titles.allTextContents(), source === 'netease' ? ['Paper Boat'] : [])
  }
  await main.getByRole('button', { name: '登入 網易雲音樂' }).waitFor()
  await page.goto(`${base}/#today`)
  const tile = main.locator('.tile[href*="source=netease"]')
  await tile.getByText('Valley').waitFor()
  assert.equal(await tile.locator('small').textContent(), '4 首歌曲，Moon')
  await main.getByRole('button', { name: '載入更多歌單' }).click()
  await main.getByText('Forest').waitFor()
  assert.deepEqual(await main.locator('.tile b').allTextContents(), ['Garden', 'Valley', 'Forest'])
  assert.equal(await main.getByText('載入更多歌單').count(), 0)

  await page.goto(`${base}/#daily`)
  cloud.name = 'Another Sky'
  await main.getByRole('button', { name: '登入 網易雲音樂' }).click()
  await page.getByRole('dialog', { name: '登入 網易雲音樂' }).getByRole('img').waitFor()
  await page.clock.fastForward(1800)
  await page.locator('aside .account-name', { hasText: 'Rain' }).waitFor()
  await main.getByText('Another Sky').waitFor()
  assert.deepEqual(await titles.allTextContents(), ['Another Sky'])
  await main.getByRole('button', { name: '登入 QQ 音樂' }).waitFor()
  await page.goto(`${base}/#playlist?id=19&source=netease`)
  await main.getByText('Rain picks').waitFor()
  assert.equal(await main.getByText('Misty picks').count(), 0)

  qqProfile = { str_musicid: '10', nickname: 'Sunny' }
  profile = null
  await page.goto(`${base}/#daily`)
  await main.getByRole('button', { name: '更新推薦' }).click()
  await main.getByText('Paper Boat').waitFor()
  await page.locator('aside').getByRole('button', { name: '登入 網易雲音樂' }).waitFor()
  assert.equal(await main.getByText('Another Sky').count(), 0)
  assert.deepEqual(errors, [])
  console.log('Daily metadata, provider filters, recovery, rollover, logout and playlist pagination passed')
} finally {
  await browser.close()
}
