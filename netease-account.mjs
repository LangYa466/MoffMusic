import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

export function createJsonStore(file) {
  return {
    async load() {
      try {
        return JSON.parse(await readFile(file, 'utf8'))
      } catch {
        return null
      }
    },
    async save(record) {
      await mkdir(dirname(file), { recursive: true, mode: 0o700 })
      await writeFile(file, JSON.stringify(record), { mode: 0o600 })
    },
    async clear() {
      await rm(file, { force: true })
    },
  }
}

export function createNeteaseAccount(store) {
  let session = null
  let restored = null
  async function load() {
    if (!restored) {
      restored = store
        .load()
        .then((record) => {
          if (record && typeof record.cookie === 'string' && record.cookie) session = record
        })
        .catch(() => undefined)
    }
    await restored
    return session
  }
  return {
    load,
    async save(cookie, profile) {
      session = { cookie, profile }
      await store.save(session)
    },
    async clear() {
      session = null
      await store.clear()
    },
  }
}
