import assert from 'node:assert/strict'
import test from 'node:test'
import { newerRelease } from '../release-info.mjs'

test('only newer stable releases trigger startup notices', () => {
  assert.equal(newerRelease('0.1.9', { tag_name: 'v0.1.10' }), '0.1.10')
  for (const release of [
    { tag_name: 'v0.1.9' },
    { tag_name: 'v0.1.8' },
    { tag_name: 'v0.2.0-beta.2' },
    { tag_name: 'v1.0.0', draft: true },
    { tag_name: 'v1.0.0', prerelease: true },
  ])
    assert.equal(newerRelease('0.1.9', release), '')
  assert.throws(() => newerRelease('0.1.9', { tag_name: 'invalid' }), /Invalid release/)
})
