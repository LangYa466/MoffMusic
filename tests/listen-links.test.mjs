import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { isInviteUrl } from '../listen-links.mjs'
import { startServer } from '../server.mjs'
import { parseRoomInput } from '../src/listen-links.ts'

const short = 'https://c6.y.qq.com/base/fcgi-bin/u?__=VFlR6QHOUAst'
const share = `#QQ音乐# 快来跟我一起听《超主人公》 ${short} @QQ音乐`
const page = 'https://i.y.qq.com/n2/m/share/listen_together/index.html'

test('room IDs, invite pairs and QQ query and hash links preserve the inviter', async () => {
  const expected = { showID: 'ROOM_1', fromEncryptedUin: 'enc-9**' }
  assert.deepEqual(await parseRoomInput('  ROOM_1  '), { showID: 'ROOM_1' })
  for (const text of [
    'ROOM_1/enc-9**',
    `${page}?showid=ROOM_1&share_encrypt_uin=enc-9%2A%2A&hosteuin=enc-9**`,
    `${page}#/listen_together?roomId=ROOM_1&encUin=enc-9**`,
    `${page}?hosteuin=enc-9**#showID=ROOM_1`,
    `「${page}?roomid=ROOM_1&fromEncryptedUin=enc-9**」`,
  ]) {
    assert.deepEqual(await parseRoomInput(text), expected)
  }
})

test('malformed and conflicting invitations fail before resolution', async () => {
  for (const text of [
    '',
    '不是房間 ID',
    'room 1',
    'room/',
    'room/enc/extra',
    'x'.repeat(257),
    'https://elsewhere.example/?showid=ROOM',
    'https://[invalid/?showid=ROOM',
    'ftp://i.y.qq.com/?showid=ROOM',
    'https://i.y.qq.com.example/?showid=ROOM',
    'https://i.y.qq.com@elsewhere.example/?showid=ROOM',
    'https://user@i.y.qq.com/?showid=ROOM',
    'https://i.y.qq.com:8080/?showid=ROOM',
    `${page}?showid=`,
    `${page}?showID=bad%20id`,
    `${page}?showID=bad%2Fid`,
    `${page}?showID=a&showid=b`,
    `${page}?showID=a#/?roomId=b`,
    `${page}?showID=a&encUin=one&encUin=two`,
    `${short} ${page}?showid=a`,
  ]) {
    await assert.rejects(parseRoomInput(text), /房間 ID|邀請|連結/, text)
    assert.equal(isInviteUrl(text), false, text)
  }
  assert.equal(isInviteUrl(short), true)
  assert.equal(isInviteUrl(share), false)
})

test('short links reject unsafe redirect targets before reading IDs or following them', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'moff-links-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const server = await startServer({ port: 0, directory })
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const origin = `http://127.0.0.1:${server.address().port}`
  const local = globalThis.fetch
  globalThis.location = { origin }
  t.after(() => {
    globalThis.fetch = local
    delete globalThis.location
  })
  let target
  const requests = []
  globalThis.fetch = async (input, init) => {
    if (new URL(input).origin === origin) return local(input, init)
    requests.push(String(input))
    return new Response(null, { status: 302, headers: { location: String(input) === short ? '/again' : target } })
  }
  for (target of ['//example.com/?showid=bad', 'file:///tmp/?showid=bad', `${page}?roomid=bad%20id`]) {
    await assert.rejects(parseRoomInput(share), /房間 ID|連結/)
    assert.deepEqual(requests.splice(0), [short, 'https://c6.y.qq.com/again'])
  }
  target = `${page}#/listen_together?roomId=GOOD&hosteuin=abc%2A%2A`
  assert.deepEqual(await parseRoomInput(share), { showID: 'GOOD', fromEncryptedUin: 'abc**' })
})
