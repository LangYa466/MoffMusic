import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createAccountStore } from './account-store.mjs'
import { startServer } from './server.mjs'

const host = process._linkedBinding('moff')
const directory = process.env.HOME
const portFile = join(directory, 'port')
const savedPort = existsSync(portFile) ? Number(readFileSync(portFile, 'utf8')) : 0
const port = Number.isInteger(savedPort) && savedPort >= 1024 && savedPort <= 65535 ? savedPort : 0
const key = randomBytes(32).toString('hex')
const keystore = {
  isAsyncEncryptionAvailable: () => true,
  encryptStringAsync: (text) => host.crypt(Buffer.from(text), true),
  decryptStringAsync: (bytes) => ({ result: host.crypt(bytes, false).toString('utf8') }),
}

// The origin must survive updates: local likes, history and preferences are tied to the port.
const server = await startServer({
  directory,
  port,
  key,
  accountStore: createAccountStore(directory, keystore),
  neteaseStore: createAccountStore(directory, keystore, 'netease.enc'),
  onAccountChange: host.changed,
})
const address = server.address()
if (!port) writeFileSync(portFile, String(address.port), { mode: 0o600 })
host.ready(address.port, key)
