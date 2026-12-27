import assert from 'node:assert/strict'
import { serveWave, wave } from './wave.mjs'

// Keep all mutations inside the test WebView; the local server and app assets are real.
export async function exerciseProviders({ page, tap, back, rotate, visibleBounds, capture, shell }) {
  const base = new URL(page.url()).origin
  const main = page.locator('main')
  const room = page.locator('dialog.room')
  const collection = page.locator('.like-menu:popover-open')
  const card = page.locator('.account-card:popover-open')
  const media = wave(120)
  const qq = { id: 11, mid: 'qa11', name: 'Evening', interval: 120, singer: [{ name: 'River' }] }
  const cloud = { id: 11, name: 'Ocean', dt: 120000, ar: [{ name: 'River' }] }
  const qqAccount = { str_musicid: '55666', nickname: 'North' }
  const netease = { userId: 23, nickname: 'South' }
  const state = {
    qq: false,
    netease: false,
    offline: true,
    cloudOffline: false,
    folder: '',
    playing: false,
    quit: false,
  }
  const writes = []
  const playlist = { tid: 200, dirId: 3, dirType: 0, songNum: 1, moffOwned: true }
  const snapshot = () => {
    const item = { songID: qq.id, mid: qq.mid, songIndex: 0, songType: 1, title: qq.name, songDuration: 120000 }
    return {
      roomInfo: { showID: 'LUGCTestInvite' },
      users: [{ nick: 'North' }],
      songList: [item],
      mediaVersion: 1,
      songInfo: { playingSongInfo: item, playStatus: Number(state.playing), songOffset: 0 },
    }
  }
  await page.route('**/qa-tone.wav', (route) => serveWave(route, media))
  await page.route('**/api/**', (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname.slice(4)
    const json = (data) => route.fulfill({ json: data })
    const ok = (data) => json({ code: 0, data })
    const unavailable = () => route.fulfill({ status: 502, json: { error: '暫時無法連線' } })
    if (path.startsWith('/getMusicPlay/')) return ok({ playUrl: { [qq.mid]: { url: '/qa-tone.wav' } } })
    switch (path) {
      case '/login/status':
        return ok({ profile: state.qq ? qqAccount : null })
      case '/login/refresh':
        return json({ code: 200 })
      case '/user/profile':
        return json({ profile: qqAccount })
      case '/netease/profile':
        return json({ profile: netease })
      case '/netease/status':
        return json({ profile: state.netease ? netease : null })
      case '/login/qr/key':
        return ok({ unikey: 'sample' })
      case '/login/qr/create':
        return ok({ qrimg: '/note.svg' })
      case '/login/qr/check':
        state.qq = true
        return json({ code: 803 })
      case '/netease/login/qr':
        if (request.method() === 'POST') return json({ key: 'sample', url: 'https://example.invalid/login' })
        state.netease = true
        return json({ code: 803 })
      case '/logout':
        state.qq = false
        return json({ code: 200 })
      case '/user/liked-songs':
        return json({ songs: [{ ...qq, mid: 'likes55', id: 55, name: 'QQ saved' }] })
      case '/user/playlist':
        return json({ playlist: state.folder ? [{ ...playlist, dirName: state.folder }] : [] })
      case '/user/playlist/create':
        state.folder = request.postDataJSON().name
        writes.push([path, state.folder])
        return json({ code: 200, verified: true, tid: playlist.tid, name: state.folder })
      case '/user/playlist/tracks':
        writes.push([path, request.postDataJSON()])
        return json({ code: 200, changed: true })
      case '/netease/library':
        return json({ playlists: [{ id: 41, name: 'Private cloud', own: true }] })
      case '/netease/likes':
        return json({ tracks: [] })
      case '/netease/url':
        return json({ url: '/qa-tone.wav' })
      case '/netease/like':
        writes.push([path, request.postDataJSON()])
        return json({ liked: true })
      case '/search':
        return state.offline ? unavailable() : json({ items: [qq] })
      case '/netease/search':
        return state.offline || state.cloudOffline ? unavailable() : json({ items: [cloud] })
      case '/user/daily-songs':
        return json({ songs: [qq] })
      case '/netease/station':
        return json({ tracks: [cloud] })
      case '/listen/create':
        return ok({ entryInfo: snapshot() })
      case '/listen/heartbeat':
        return ok(snapshot())
      case '/listen/invite':
        return ok({ url: 'https://c6.y.qq.com/base/fcgi-bin/u?__=example' })
      case '/listen/songOper': {
        const { cmd } = request.postDataJSON()
        if (cmd === 2 || cmd === 3) state.playing = cmd === 2
        return ok(cmd === 0 ? { roomMediaInfo: snapshot() } : snapshot())
      }
      case '/listen/quit':
        state.quit = true
        return ok({})
      case '/catalog/song/11':
        return json({ track: qq })
      case '/lyrics/amll':
        return json({ ttml: null })
      case '/getLyric':
        return json({ response: { lyric: '[00:00]Evening' } })
      default:
        return route.fulfill({ status: 404 })
    }
  })
  await page.goto(`${base}/#local`)
  await page.reload()
  await page.locator('html[data-language-ready]').waitFor()
  await tap('footer [title="一起聽"]')
  const entry = room.locator('#room-entry')
  await tap(entry)
  await page.waitForFunction(() => innerHeight < screen.height * 0.78)
  await visibleBounds('.room, #room-entry')
  capture('invite-keyboard')
  await entry.fill('LUGCTestInvite')
  shell('input keyevent BACK')
  await page.waitForFunction(() => innerHeight > screen.height * 0.8)
  await tap(room.getByRole('button', { name: '登入 QQ 音樂', exact: true }))
  await page.locator('.login img').waitFor()
  await room.getByText('加入', { exact: true }).waitFor()
  assert.equal(await entry.inputValue(), 'LUGCTestInvite')
  await back('dialog.room')
  await tap('.top .menu')
  await tap('aside [data-source=netease] button')
  await page.locator('.login img').waitFor()
  await page.locator('aside').getByText('South').waitFor()
  await back('aside.visible')
  await tap('.mobile-tabs a[href="#search"]')
  await page.locator('.search input:focus').waitFor()
  shell('input text Android; input keyevent ENTER')
  const retry = main.getByText('再試一次', { exact: true })
  await retry.waitFor()
  await page.waitForFunction(() => innerHeight > screen.height * 0.8)
  state.offline = false
  state.cloudOffline = true
  await tap(retry)
  await main.getByText('Evening', { exact: true }).waitFor()
  await main.locator('.feedback.partial').waitFor()
  state.cloudOffline = false
  await tap(retry)
  await main.getByText('Ocean', { exact: true }).waitFor()
  assert.equal(await main.locator('.track').count(), 2)
  await visibleBounds('.top, .mobile-tabs, footer, main .source-filters')
  await rotate(true)
  await visibleBounds('.top, .mobile-tabs, footer, main .source-filters')
  capture('mixed-landscape')
  await rotate(false)
  await tap(main.locator('.source-filters a[href*="source=netease"]'))
  const neteaseRow = main.locator('.track').filter({ hasText: 'Ocean' })
  await neteaseRow.waitFor()
  assert.equal(await main.getByText('Evening', { exact: true }).count(), 0)
  await tap(neteaseRow.locator('.favorite'))
  assert.equal(await collection.locator('.favorite-source').innerText(), '網易雲音樂')
  assert.equal(await collection.getByText('新增歌單').count(), 0)
  await tap(collection.getByText('紅心歌單', { exact: true }))
  await neteaseRow.locator('.favorite.liked').waitFor()
  await tap(neteaseRow.locator('.thumb'))
  await page.locator('footer .play[title="暫停"]').waitFor()
  await tap(main.locator('.source-filters a[href*="source=qq"]'))
  const qqRow = main.locator('.track').filter({ hasText: 'Evening' })
  await qqRow.waitFor()
  assert.equal(await qqRow.locator('.favorite.liked').count(), 0)
  await tap(qqRow.locator('.thumb'))
  await page.locator('footer').getByText('Evening', { exact: true }).waitFor()
  await tap('footer .now-title')
  await tap('.stage .favorite')
  await collection.getByText('還沒有可加入的自建歌單。').waitFor()
  await visibleBounds('.like-menu:popover-open, .like-menu:popover-open .favorite-source')
  assert.equal(await collection.locator('.favorite-source').innerText(), 'QQ 音樂')
  assert.equal(await collection.getByText('Private cloud').count(), 0)
  capture('qq-empty')
  await tap(collection.getByText('新增歌單'))
  const name = collection.getByRole('textbox')
  await name.fill('Travel')
  await tap(collection.getByText('建立並加入'))
  await page.locator('.stage').getByText('已加入「Travel」').waitFor()
  assert.deepEqual(writes, [
    ['/netease/like', { id: 11, liked: true }],
    ['/user/playlist/create', 'Travel'],
    ['/user/playlist/tracks', { tid: '200', op: 'add', songs: [{ id: 11, type: 0 }] }],
  ])
  await tap('.stage .favorite')
  await collection.getByText('Travel').waitFor()
  await back('.like-menu:popover-open')
  await back('dialog.stage')
  await tap('footer [title="一起聽"]')
  await tap(room.getByText('建立房間', { exact: true }))
  await room.locator('.room-play[title="暫停"]').waitFor()
  await tap(room.locator('.room-play'))
  await room.locator('.room-play[title="播放"]').waitFor()
  await room.locator('.room-list').getByText('Evening').waitFor()
  assert.equal(
    await room.locator('.room-invitation input').inputValue(),
    'https://c6.y.qq.com/base/fcgi-bin/u?__=example',
  )
  await visibleBounds('dialog.room')
  capture('room')
  await tap(room.getByText('關閉房間', { exact: true }))
  assert.equal(state.quit, false)
  await tap(room.getByText('確定關閉', { exact: true }))
  await room.getByText('建立房間', { exact: true }).waitFor()
  assert.equal(state.quit, true)
  await back('dialog.room')
  await tap('.mobile-tabs a[href="#collection"]')
  await tap('.library-index a[href="#likes"]')
  await main.getByText('QQ saved').waitFor()
  await tap('main a[href="#likes?source=netease"]')
  await main.getByText('Ocean', { exact: true }).waitFor()
  assert.equal(await main.getByText('QQ saved').count(), 0)
  await tap('.top .menu')
  await tap('aside [data-source=qq] .account-user')
  await tap(card.getByText('登出', { exact: true }))
  await page.locator('aside').getByRole('button', { name: '登入 QQ 音樂', exact: true }).waitFor()
  await page.locator('aside').getByText('Private cloud').waitFor()
  assert.equal(await page.locator('aside').getByText('Travel').count(), 0)
  await back('aside.visible')
  await main.getByText('Ocean', { exact: true }).waitFor()
  assert.equal(await main.locator('.source-filters').count(), 0)
  assert.equal(await main.locator('.likes-provider').innerText(), '網易雲音樂')
  assert.deepEqual([state.qq, state.netease], [false, true])
  console.log(
    'PASS Android fixtures: QR flows, keyboard, dual search, retry, writes, playback, room close and account isolation',
  )
}
