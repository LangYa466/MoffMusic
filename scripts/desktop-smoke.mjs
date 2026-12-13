import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
import electron from 'electron'

const profile = mkdtempSync(join(tmpdir(), 'moffmusic-smoke-'))
try {
  const packaged = process.argv[2]
  const executable = packaged ? resolve(packaged) : electron
  const args = ['--headless', '--disable-gpu', '--mute-audio', '--user-data-dir=' + profile]
  if (process.platform === 'linux') args.push('--ozone-platform=headless')
  if (process.platform === 'linux' && (process.getuid() === 0 || process.env.GITHUB_ACTIONS)) args.push('--no-sandbox')
  if (!packaged) args.push('.')
  args.push('--smoke-test')
  if (process.argv.includes('--verify-updates')) args.push('--verify-updates')
  const run = spawnSync(executable, args, {
    env: { ...process.env, DISPLAY: '', WAYLAND_DISPLAY: '' },
    encoding: 'utf8',
    timeout: 30000,
  })
  if (run.error) throw run.error
  if (run.status !== 0) console.error(run.stderr)
  assert.equal(run.status, 0)
  assert.match(run.stdout, /MoffMusic desktop smoke passed/)
  console.log(run.stdout.trim())
} finally {
  rmSync(profile, { recursive: true, force: true, maxRetries: 3 })
}
