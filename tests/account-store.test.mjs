import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createAccountStore } from '../account-store.mjs'

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'moffmusic-account-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const values = new Map()
  const safeStorage = {
    isAsyncEncryptionAvailable: async () => true,
    getSelectedStorageBackend: () => 'gnome_libsecret',
    async encryptStringAsync(value) {
      const key = `opaque-${values.size}`
      values.set(key, value)
      return Buffer.from(key)
    },
    async decryptStringAsync(bytes) {
      const key = bytes.toString()
      if (!values.has(key)) throw new Error('Unreadable data')
      return { result: values.get(key), shouldReEncrypt: false }
    },
  }
  const store = createAccountStore(directory, safeStorage)
  return { directory, file: join(directory, 'account.enc'), safeStorage, store }
}

test('a fresh store reads the latest private ciphertext and can clear it while locked', async (t) => {
  const { directory, file, safeStorage, store } = await fixture(t)
  const record = { example: ['sample', 12, null], nested: { flag: true } }
  await store.save({ previous: true })
  await store.save(record)
  assert.deepEqual(await readdir(directory), ['account.enc'])
  assert.equal(await readFile(file, 'utf8'), 'opaque-1')
  if (process.platform !== 'win32') assert.equal((await stat(file)).mode & 0o777, 0o600)
  assert.deepEqual(await createAccountStore(directory, safeStorage).load(), record)
  safeStorage.isAsyncEncryptionAvailable = async () => false
  await store.clear()
  await store.clear()
  assert.equal(await store.load(), null)
})

test('both accounts survive restart and clearing NetEase preserves QQ', async (t) => {
  const { directory, store, safeStorage } = await fixture(t)
  const cloud = createAccountStore(directory, safeStorage, 'netease.enc')
  await Promise.all([store.save({ name: 'qq' }), cloud.save({ name: 'cloud' })])
  assert.deepEqual(await createAccountStore(directory, safeStorage, 'netease.enc').load(), { name: 'cloud' })
  await cloud.clear()
  assert.deepEqual(await createAccountStore(directory, safeStorage).load(), { name: 'qq' })
})

test('unavailable or insecure storage refuses reads and writes without replacing the file', async (t) => {
  const { file, safeStorage, store } = await fixture(t)
  await store.save({ original: true })
  const backends = process.platform === 'linux' ? ['basic_text', 'unknown', null] : [null]
  for (const backend of backends) {
    safeStorage.isAsyncEncryptionAvailable = async () => backend !== null
    safeStorage.getSelectedStorageBackend = () => backend ?? 'kwallet6'
    await assert.rejects(store.load())
    await assert.rejects(store.save({ updated: true }))
    assert.equal(await readFile(file, 'utf8'), 'opaque-0')
  }
})

test('keyring errors do not leak data or destroy a recoverable record', async (t) => {
  const { safeStorage, store } = await fixture(t)
  await store.save({ original: true })
  const decrypt = safeStorage.decryptStringAsync
  safeStorage.decryptStringAsync = async () => {
    throw Object.assign(new Error('private sample'), { code: 'ENOENT' })
  }
  safeStorage.encryptStringAsync = async (value) => {
    throw new Error(value)
  }
  await assert.rejects(store.load(), (error) => !String(error).includes('private sample'))
  await assert.rejects(store.save({ example: 'private sample' }), (error) => !String(error).includes('private sample'))
  safeStorage.decryptStringAsync = decrypt
  assert.deepEqual(await store.load(), { original: true })
})

test('key rotation replaces the ciphertext without changing the record', async (t) => {
  const { file, safeStorage, store } = await fixture(t)
  await store.save({ example: true })
  const decrypt = safeStorage.decryptStringAsync
  safeStorage.decryptStringAsync = async (bytes) => ({ ...(await decrypt(bytes)), shouldReEncrypt: true })
  assert.deepEqual(await store.load(), { example: true })
  assert.equal(await readFile(file, 'utf8'), 'opaque-1')
  safeStorage.decryptStringAsync = decrypt
  assert.deepEqual(await store.load(), { example: true })
})

test('invalid data is neither treated as missing nor discarded', async (t) => {
  const { file, safeStorage, store } = await fixture(t)
  for (const value of [null, [], 'text', 5]) await assert.rejects(store.save(value))
  for (const data of ['{"example":1}', 'null', '[]', 'private sample']) {
    const bytes = data.startsWith('{') ? Buffer.from(data) : await safeStorage.encryptStringAsync(data)
    await writeFile(file, bytes)
    await assert.rejects(store.load(), (error) => !String(error).includes('private sample'))
    assert.deepEqual(await readFile(file), bytes)
  }
})

test('a failed atomic replacement removes the temporary file', async (t) => {
  const { directory, file, store } = await fixture(t)
  await mkdir(file)
  await assert.rejects(store.save({ example: 1 }))
  assert.deepEqual(await readdir(directory), ['account.enc'])
  assert.ok((await stat(file)).isDirectory())
})
