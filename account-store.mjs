import { randomUUID } from 'node:crypto'
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'

const linuxKeyrings = new Set(['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6'])

async function replaceFile(directory, file, bytes) {
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const temporary = `${file}.${randomUUID()}.tmp`
  const handle = await open(temporary, 'wx', 0o600)
  try {
    try {
      await handle.writeFile(bytes)
      await handle.sync()
    } finally {
      await handle.close()
    }
    await rename(temporary, file)
  } catch (error) {
    await rm(temporary, { force: true })
    throw error
  }
}

export function createAccountStore(directory, safeStorage, name = 'account.enc') {
  const file = join(directory, name)

  async function requireEncryption() {
    if (!(await safeStorage.isAsyncEncryptionAvailable())) throw new Error('Encryption unavailable')
    if (process.platform === 'linux' && !linuxKeyrings.has(safeStorage.getSelectedStorageBackend())) {
      throw new Error('No secure keyring')
    }
  }

  async function save(record) {
    try {
      const json = JSON.stringify(record)
      if (!json?.startsWith('{')) throw new TypeError('Expected a JSON object')
      await requireEncryption()
      const bytes = await safeStorage.encryptStringAsync(json)
      if (!Buffer.isBuffer(bytes) || !bytes.length) throw new Error('Encryption failed')
      await replaceFile(directory, file, bytes)
    } catch {
      throw new Error('無法安全儲存登入資料')
    }
  }

  async function load() {
    let bytes
    try {
      bytes = await readFile(file)
    } catch (error) {
      if (error.code === 'ENOENT') return null
      throw new Error('無法讀取登入資料')
    }
    try {
      await requireEncryption()
      const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(bytes)
      const record = JSON.parse(result)
      if (!record || typeof record !== 'object' || Array.isArray(record)) throw new TypeError('Expected a JSON object')
      if (shouldReEncrypt) await save(record)
      return record
    } catch {
      // JSON parsing and keyring errors can include the decrypted data.
      throw new Error('無法解密或還原登入資料')
    }
  }

  async function clear() {
    await rm(file, { force: true })
  }

  return { load, save, clear }
}
