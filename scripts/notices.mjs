import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const { packages } = JSON.parse(readFileSync('package-lock.json', 'utf8'))
const notices = []
const seen = new Set()
for (const [directory, pkg] of Object.entries(packages)) {
  if (!directory || (pkg.dev && directory !== 'node_modules/electron') || !existsSync(directory)) continue
  const name = directory.split('node_modules/').at(-1)
  const id = `${name}@${pkg.version}`
  if (seen.has(id)) continue
  seen.add(id)
  notices.push(`\n${id} (${pkg.license || 'see upstream'})\nhttps://www.npmjs.com/package/${name}/v/${pkg.version}\n`)
  for (const file of readdirSync(directory)) {
    if (/^(licen[cs]e|copying|notice|attribution)(\.(txt|md))?$/i.test(file)) {
      notices.push(readFileSync(join(directory, file), 'utf8'))
    }
  }
}
writeFileSync('build/dependencies.txt', notices.join('\n'))
