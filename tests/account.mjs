import { chromium } from 'playwright'
import { mkdirSync, rmSync } from 'node:fs'
import assert from 'node:assert/strict'

const base = 'http://127.0.0.1:5173'
const browser = await chromium.launchPersistentContext('.auth-state/chrome', {
  headless: true,
  channel: 'chrome',
  args: ['--mute-audio'],
  colorScheme: 'dark',
})
const page = browser.pages()[0]
const qr = 'test-results/login.png'
const failures = []
page.setDefaultTimeout(20000)
page.on('pageerror', (error) => failures.push(error.name))
page.on('response', (response) => {
  const path = new URL(response.url()).pathname
  if (path.startsWith('/api/') && !path.includes('/qr/check'))
    console.log(path.split('/').slice(0, 3).join('/'), response.status())
})
async function visit(kind) {
  await page.goto(base + '/#' + kind)
  await page.waitForFunction((kind) => location.hash === '#' + kind, kind)
}
async function verifyLike() {
  const candidate = page
    .locator('main .track')
    .filter({ has: page.getByTitle('收藏至歌單', { exact: true }) })
    .first()
  await candidate.locator('button[title="收藏至歌單"]:enabled').waitFor()
  const href = await candidate.locator('.track-title > a').getAttribute('href')
  const mid = new URLSearchParams(href.split('?')[1]).get('id')
  const row = page
    .locator('main .track')
    .filter({ has: page.locator(`a[href*="id=${mid}&"]`) })
    .first()
  async function inLibrary() {
    for (let offset = 0; ;) {
      const res = await page.request.get(`${base}/api/user/liked-songs?offset=${offset}&limit=100`, {
        headers: { 'X-Moff': '1' },
      })
      assert.equal(res.status(), 200)
      const data = await res.json()
      if (data.songs.some((s) => (s.mid || s.songmid || s.track?.mid) === mid)) return true
      if (!data.more || !data.songs.length) return false
      offset += data.songs.length
    }
  }
  assert.equal(await inLibrary(), false)
  try {
    await row.getByTitle('收藏至歌單', { exact: true }).click()
    await page.locator('.like-menu:popover-open').getByText('紅心歌單', { exact: true }).click()
    await row.getByTitle('管理收藏').waitFor()
    assert.equal(await inLibrary(), true)
    console.log('Like confirmed by independent library read')
  } finally {
    if (await inLibrary()) {
      await row.getByTitle('管理收藏').click()
      await page.locator('.like-menu:popover-open').getByText('紅心歌單', { exact: true }).click()
      await row.getByTitle('收藏至歌單', { exact: true }).waitFor()
    }
    assert.equal(await inLibrary(), false)
    console.log('Original unliked state verified')
  }
}
try {
  await visit('home')
  const status = await page.request.get(base + '/api/login/status', { headers: { 'X-Moff': '1' } })
  if (!(await status.json()).data.profile) {
    if (process.env.MOFF_LOGIN !== '1') throw new Error('No active account in the dedicated MoffMusic profile')
    await page.locator('aside').getByRole('button', { name: '登入 QQ 音樂' }).click()
    const img = page.locator('dialog img')
    await img.waitFor()
    mkdirSync('test-results', { recursive: true })
    await img.screenshot({ path: qr })
    console.log('Scan the QR code in', qr)
    await page
      .locator('.account-row[data-source="qq"] .account-user')
      .or(page.getByText(/已失效|無法連線/))
      .first()
      .waitFor({ timeout: 120000 })
    assert.equal(await page.locator('dialog').count(), 0, 'QR expired or was declined; no account changes were made')
    rmSync(qr, { force: true })
  }
  await page.reload()
  await page.locator('.account-row[data-source="qq"] .account-user').waitFor()
  console.log('Logged in')
  for (const kind of ['daily', 'guess', 'radar', 'likes', 'library']) {
    try {
      await visit(['daily', 'guess', 'radar'].includes(kind) ? `${kind}?source=qq` : kind)
      const name = { daily: '每日推薦', guess: '猜你喜歡', radar: '專屬雷達', likes: '我喜歡', library: '我的歌單' }[
        kind
      ]
      await page.getByRole('heading', { name, exact: true }).waitFor()
      if (kind === 'library') {
        await page.locator('.tile:not(.heart-tile),.feedback:not([role])').first().waitFor()
        if (await page.locator('.tile:not(.heart-tile)').count()) {
          await page.locator('.tile:not(.heart-tile)').first().click()
          await page.locator('header.detail').waitFor()
          await page.locator('.track,.feedback:not([role])').first().waitFor()
        }
      } else await page.locator('main .track,main .feedback:not([role])').first().waitFor()
      assert.equal(await page.locator('.feedback button').count(), 0)
      console.log(kind, 'loaded')
    } catch (error) {
      failures.push(kind + ' ' + error.name)
    }
  }
  await visit('daily?source=qq')
  await page.getByRole('heading', { name: '每日推薦' }).waitFor()
  if (process.env.MOFF_TEST_LIKE === 'confirmed') await verifyLike()
  await page.locator('.thumb').first().click()
  await page.getByTitle('暫停').waitFor()
  await page.waitForFunction(() => document.querySelector('footer .progress input').valueAsNumber > 0)
  await page.getByTitle('播放中', { exact: true }).click()
  await page.locator('dialog .amll,dialog .plain').first().waitFor()
  await page.locator('dialog .art img').evaluate((img) => img.decode())
  console.log('Remote playback and lyrics loaded')
  assert.deepEqual(failures, [])
} finally {
  rmSync(qr, { force: true })
  await browser.close()
}
