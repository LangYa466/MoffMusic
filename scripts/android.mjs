import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  cpSync,
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
} from 'node:fs'
import { basename, dirname, join, posix, resolve } from 'node:path'

const cache = 'android/.gradle'
const bundle = 'android/build/bundle'
const app = `${bundle}/app`
const { packages } = JSON.parse(readFileSync('package-lock.json', 'utf8'))
const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
const runtime = '24.24.0-0'
const variants = {
  '--debug': ['debug', 'debug', 'assembleDebug', 'assembleDebugAndroidTest'],
  '--unsigned': ['release', 'unsigned', 'assembleRelease'],
  '--local': ['local', 'local', 'assembleLocal'],
}
const option = process.argv[2] ?? '--local'
if (process.argv.length > 3 || !Object.hasOwn(variants, option))
  throw new Error('Choose --debug, --local or --unsigned')
const [variant, suffix, ...tasks] = variants[option]
const run = (command, args) => execFileSync(command, args, { stdio: 'inherit' })

async function download(url, file, expected) {
  const path = `${cache}/${file}`
  const input = existsSync(path) ? path : `${path}.part`
  if (input !== path) run('curl', ['-fsSL', '--retry', '2', '-o', input, url])
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(input)) hash.update(chunk)
  if (hash.digest('hex') !== expected) throw new Error(`Checksum mismatch: ${input}`)
  if (input !== path) renameSync(input, path)
  return path
}

mkdirSync(cache, { recursive: true })
const archive = `nodejs-mobile-android-${runtime}.zip`
const node = await download(
  `https://github.com/digidem/nodejs-mobile/releases/download/v${runtime}/${archive}`,
  archive,
  '8d563b4b51c3308a5ae97553294c890725b0bd71d7a2d24a2ba77d74115dbbc7',
)
const license = await download(
  `https://raw.githubusercontent.com/nodejs/node/v${runtime.split('-')[0]}/LICENSE`,
  'node-LICENSE',
  '0d3371e921ea91519c5fb046f169eb2fb3ac3a9cee53d06a7e87604425dc491b',
)
run('unzip', ['-oq', node, '-d', `${cache}/node`])

// Preserve Node resolution, including nested versions and the patched QQ SDK.
const copied = new Set()
function include(name, parent = '') {
  let directory = posix.join(parent, 'node_modules', name)
  while (!packages[directory]) {
    if (!parent) throw new Error(`Missing lock entry: ${name}`)
    parent = parent.slice(0, parent.lastIndexOf('node_modules/')).replace(/\/$/, '')
    directory = posix.join(parent, 'node_modules', name)
  }
  if (copied.has(directory)) return
  copied.add(directory)
  cpSync(directory, join(app, directory), {
    recursive: true,
    filter(path) {
      const file = basename(path)
      return (
        !['node_modules', 'test', 'tests', 'dist-esm', 'docs', 'examples', 'coverage', '.github'].includes(file) &&
        !(name === 'opencc-wasm' && file === 'data') &&
        !/\.(map|ts|md|txt|wasm)$/.test(file)
      )
    },
  })
  for (const child of Object.keys(packages[directory].dependencies ?? {})) include(child, directory)
}

rmSync(bundle, { recursive: true, force: true })
mkdirSync(`${bundle}/assets/licenses`, { recursive: true })
mkdirSync(`${bundle}/res/drawable-nodpi`, { recursive: true })
copyFileSync('build/icon.png', `${bundle}/res/drawable-nodpi/icon.png`)
for (const file of ['LICENSE', 'licenses/AGPL-3.0.txt', 'THIRD_PARTY_NOTICES.md', 'build/dependencies.txt', license]) {
  copyFileSync(file, `${bundle}/assets/licenses/${basename(file)}`)
}
cpSync('dist', `${app}/dist`, { recursive: true })
for (const file of [
  'server.mjs',
  'account-store.mjs',
  'desktop-account.mjs',
  'catalog-requests.mjs',
  'lyric-requests.mjs',
  'netease-account.mjs',
  'netease-crypto.mjs',
  'netease-requests.mjs',
  'listen-links.mjs',
  'android/start.mjs',
])
  copyFileSync(file, `${app}/${basename(file)}`)
for (const name of ['express', '@yakult-green-tea/qq-music-api', 'opencc-wasm']) include(name)
const dictionaries = 'node_modules/opencc-wasm/dist/data'
for (const folder of ['config', 'dict']) mkdirSync(`${app}/${dictionaries}/${folder}`, { recursive: true })
for (const config of ['s2tw', 'tw2s']) {
  const file = `${dictionaries}/config/${config}.json`
  copyFileSync(file, `${app}/${file}`)
  JSON.parse(readFileSync(file, 'utf8'), (key, value) => {
    if (key === 'file' && value.endsWith('.ocd2')) {
      const path = `${dictionaries}/dict/${value}`
      copyFileSync(path, `${app}/${path}`)
    }
    return value
  })
}
run('jar', ['--create', '--file', `${bundle}/assets/server.zip`, '--no-manifest', '-C', app, '.'])
run('./android/gradlew', ['-p', 'android', '--console=plain', ...tasks])
const output = `release/MoffMusic-${version}-android-${suffix}.apk`
mkdirSync(dirname(output), { recursive: true })
const artifact = variant === 'release' ? 'release-unsigned' : variant
copyFileSync(`android/build/outputs/apk/${variant}/MoffMusic-${artifact}.apk`, output)
console.log(resolve(output))
