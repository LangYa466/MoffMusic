import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { startServer } from '../server.mjs'

async function check(command, ...args) {
  const child = spawn(command, args, { stdio: 'inherit' })
  const [code, signal] = await once(child, 'exit')
  if (code !== 0) throw new Error(`${command} ${args.join(' ')} exited with ${signal ?? code}`)
}

process.env.QQ_SESSION_SECRET = randomUUID() + randomUUID()
const server = await startServer({ port: 0 })
process.env.MOFF_URL = `http://127.0.0.1:${server.address().port}`
try {
  await check('npm', 'run', 'test:browser')
} finally {
  server.close()
  server.closeAllConnections()
}
if (process.platform === 'linux') await check('dbus-run-session', '--', process.execPath, 'tests/desktop.mjs')
else await check(process.execPath, 'tests/desktop.mjs')
await check(process.execPath, 'tests/android.mjs')
