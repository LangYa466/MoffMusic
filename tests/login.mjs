import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const base = process.env.MOFF_URL || 'http://127.0.0.1:5173'
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const page = await browser.newPage()
page.setDefaultTimeout(5000)
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
const initial = Promise.withResolvers()
const stale = Promise.withResolvers()
const account = page.locator('.account-row[data-source="qq"]')
const notify = () => page.evaluate(() => window.dispatchEvent(new Event('account-change')))
const first = { str_musicid: '1', nickname: '聽眾甲' }
const second = { str_musicid: '2', nickname: '聽眾乙' }
let profile = first
let warning = '本次登入無法儲存。'
let statusFailed = true
let refresh = 503
try {
  await page.addInitScript(() => {
    window.onAccountChanged = (handler) => {
      window.addEventListener('account-change', handler)
      return () => window.removeEventListener('account-change', handler)
    }
  })
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.origin !== new URL(base).origin) return route.abort()
    if (!url.pathname.startsWith('/api/')) return route.continue()
    switch (url.pathname) {
      case '/api/netease/status':
        return route.fulfill({ json: { profile: null } })
      case '/api/login/status':
        await initial.promise
        if (statusFailed) return route.fulfill({ status: 503 })
        return route.fulfill({ json: { code: 200, data: { profile, warning } } })
      case '/api/login/refresh':
        return route.fulfill({ status: await refresh, json: {} })
      case '/api/user/playlist':
        return route.fulfill({ json: { playlist: [{ id: '1', name: profile.nickname + '的歌單' }] } })
      case '/api/user/liked-songs':
        return route.fulfill({ json: { songs: [] } })
      default:
        return route.fulfill({ status: 404 })
    }
  })
  await page.goto(base + '/#library')
  await account.getByText('正在確認登入狀態…').waitFor()
  assert.equal(await page.getByText('登入 QQ 音樂').count(), 0)
  initial.resolve()
  await page.getByText('暫時無法確認登入狀態。').waitFor()
  assert.equal(await page.getByText('登入 QQ 音樂').count(), 0)
  statusFailed = false
  const refreshed = page.waitForResponse('**/api/login/refresh')
  await account.getByText('再試一次').click()
  await refreshed
  await page.getByText(warning).waitFor()
  await account.getByText(first.nickname).waitFor()
  await page.locator('aside nav').getByText('聽眾甲的歌單').waitFor()

  warning = undefined
  refresh = stale.promise
  const pending = page.waitForRequest('**/api/login/refresh')
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await pending
  profile = second
  refresh = 200
  await notify()
  await account.getByText(second.nickname).waitFor()
  stale.resolve(401)
  await page.locator('aside nav').getByText('聽眾乙的歌單').waitFor()
  assert.equal(await page.getByText('聽眾甲的歌單').count(), 0)
  assert.equal(await page.getByText('本次登入無法儲存。').count(), 0)

  statusFailed = true
  await notify()
  await page.getByText('暫時無法確認登入狀態。').waitFor()
  await account.getByText(second.nickname).waitFor()
  statusFailed = false
  warning = '登入狀態已失效。'
  profile = null
  await notify()
  await account.getByText('登入 QQ 音樂').waitFor()
  await page.getByText(warning).waitFor()
  assert.equal(await page.getByText('聽眾乙的歌單').count(), 0)
  profile = first
  warning = undefined
  const rejected = Promise.withResolvers()
  refresh = rejected.promise
  const rejection = page.waitForRequest('**/api/login/refresh')
  await notify()
  await account.getByText(first.nickname).waitFor()
  await page.locator('aside nav').getByText('聽眾甲的歌單').waitFor()
  await rejection
  rejected.resolve(401)
  await account.getByText('登入 QQ 音樂').waitFor()
  assert.equal(await page.getByText('聽眾甲的歌單').count(), 0)
  assert.equal(await page.locator('dialog.login').count(), 0)
  assert.equal(new URL(page.url()).hash, '#library')
  assert.deepEqual(errors, [])
  console.log('Account restoration, temporary failures and session changes passed')
} finally {
  await browser.close()
}
