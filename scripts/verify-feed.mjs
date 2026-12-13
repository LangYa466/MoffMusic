import { createHash } from 'node:crypto'
import { createReadStream, readFileSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import assert from 'node:assert/strict'
import { load } from 'js-yaml'

const platform = process.argv[2]
assert.ok(['linux', 'win'].includes(platform))
const directory = process.argv[3] || 'release'
const manifest = platform === 'linux' ? 'latest-linux.yml' : 'latest.yml'
const feed = load(readFileSync(join(directory, manifest), 'utf8'))
const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
assert.equal(feed.version, version)
const expected =
  platform === 'linux' ? `MoffMusic-${version}-linux-x86_64.AppImage` : `MoffMusic-${version}-windows-x64-setup.exe`
assert.ok(
  feed.files.some((file) => file.url === expected),
  `${manifest} does not contain ${expected}`,
)
for (const file of feed.files) {
  assert.equal(file.url, basename(file.url))
  const asset = join(directory, file.url)
  assert.equal(statSync(asset).size, file.size)
  const hash = createHash('sha512')
  for await (const chunk of createReadStream(asset)) hash.update(chunk)
  assert.equal(hash.digest('base64'), file.sha512)
  console.log(`${file.url} matches ${manifest}`)
}
if (platform === 'win') assert.ok(statSync(join(directory, expected + '.blockmap')).size > 0)
