// DSH supplies a bundle outside the asar only the @deepseek-ai packages its manifest lists as
// peers (dsh-app-boot/src/profile-resolution/resolver.ts, readPeerNames); a package the team
// declares as a dependency is not supplied and has to travel in the seed. The tests below keep
// that list in step with the team's manifest: a seed built without it mounted the team and then
// failed on first use, which only a whole package build showed.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { TEAM_DEEPSEEK_DEPS, seedDigest, stripBuildOnlyFiles } from '../scripts/build-plugin-seed.mjs'

const team = JSON.parse(readFileSync(new URL('../../ds-bot/package.json', import.meta.url), 'utf8'))
test('the seed carries every @deepseek-ai dependency the team declares, at its version', () => {
  const declared = Object.entries(team.dependencies).filter(([name]) => name.startsWith('@deepseek-ai/'))
  assert.notDeepEqual(declared, [], 'the team declares one, and it is why this list exists')
  for (const [name, version] of declared) {
    assert.equal(TEAM_DEEPSEEK_DEPS[name], version, `${name} ships with the team, so the seed installs that version`)
  }
})

test('the seed names the peer closure of that dependency as well', () => {
  // --legacy-peer-deps installs no peer, so the closure is present only when it is named here.
  const closure = [
    '@deepseek-ai/cordis-plugin-include', '@deepseek-ai/cordis-plugin-loader', '@deepseek-ai/cordis',
    '@deepseek-ai/cosmokit', '@deepseek-ai/schemastery',
  ]
  for (const name of closure) assert.equal(typeof TEAM_DEEPSEEK_DEPS[name], 'string', name)
})

test('the digest covers the dependencies, so a seed built before one was added is not reused', () => {
  const before = { name: 'ds-bot', version: '0.0.7', dependencies: { 'js-yaml': '4.3.2' } }
  const after = { ...before, dependencies: { ...before.dependencies, '@deepseek-ai/cordis-plugin-include': '1.1.0' } }
  assert.notEqual(seedDigest(before), seedDigest(after))
  assert.equal(seedDigest(before), seedDigest({ ...before }), 'the same manifest digests the same')
})

test('the seed drops source maps and type declarations, and nothing else', () => {
  const dir = mkdtempSync(join(tmpdir(), 'anbot-seed-strip-'))
  try {
    mkdirSync(join(dir, 'pkg', 'lib'), { recursive: true })
    for (const name of ['a.js', 'a.js.map', 'a.d.ts', 'a.d.mts', 'a.d.cts', 'a.json']) writeFileSync(join(dir, 'pkg', name), 'x')
    writeFileSync(join(dir, 'pkg', 'lib', 'b.js'), 'x')
    writeFileSync(join(dir, 'pkg', 'lib', 'b.js.map'), 'x')
    assert.equal(stripBuildOnlyFiles(join(dir, 'pkg')), 5)
    assert.deepEqual(readdirSync(join(dir, 'pkg')).sort(), ['a.js', 'a.json', 'lib'])
    assert.deepEqual(readdirSync(join(dir, 'pkg', 'lib')), ['b.js'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
