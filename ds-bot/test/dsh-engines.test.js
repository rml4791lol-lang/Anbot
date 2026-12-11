import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import semver from 'semver'

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))

// DSH checks a plugin's engines.dsh before it loads the plugin, with
// `semver.satisfies(version, range, { includePrerelease: true })` (dsh-app-boot).
// A prerelease therefore counts, and the range has to say so itself.
const accepts = (version, range) => semver.satisfies(version, range, { includePrerelease: true })

test('the plugin names the DSH versions it runs on', () => {
  const range = manifest.engines?.dsh
  assert.equal(typeof range, 'string', 'the plugin manifest must name a DSH range')
  for (const version of ['0.2.2-rc.5', '0.2.2-rc.6', '0.2.2', '0.2.3']) {
    assert.equal(accepts(version, range), true, `${version} must satisfy ${range}`)
  }
  for (const version of ['0.2.2-rc.4', '0.3.0-rc.1', '0.3.0']) {
    assert.equal(accepts(version, range), false, `${version} must not satisfy ${range}`)
  }
})

test('the DSH this build is written against satisfies the range', () => {
  const harness = JSON.parse(readFileSync(new URL('../dev/harness/package.json', import.meta.url), 'utf8'))
  const pinned = harness.dependencies['@deepseek-ai/dsh']
  assert.equal(accepts(pinned, manifest.engines.dsh), true, `${pinned} must satisfy ${manifest.engines.dsh}`)
})
