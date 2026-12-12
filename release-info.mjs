import semver from 'semver'

export function newerRelease(current, release) {
  if (release.draft || release.prerelease) return ''
  const version = semver.valid(release.tag_name)
  if (!version) throw new Error('Invalid release version')
  return !semver.prerelease(version) && semver.gt(version, current) ? version : ''
}

export async function latestRelease(current) {
  const result = await fetch('https://api.github.com/repos/LangYa466/MoffMusic/releases/latest', {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': `MoffMusic/${current}` },
    signal: AbortSignal.timeout(15000),
  })
  if (!result.ok) throw new Error(`Release check failed: ${result.status}`)
  return newerRelease(current, await result.json())
}
