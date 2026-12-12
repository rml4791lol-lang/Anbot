import assert from 'node:assert/strict'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import {
  PLUGIN_NAME, RUNTIME_DEPS, installFromSeed, linkProfile, missingRuntimeDeps, pluginRoot, pluginSeedDir,
  readPointers, resolvePluginSource, seedPackage, verifyInstall, verifyPackage, versionRoot, writePointers,
} from '../src/plugin-source.mjs'

const temp = () => mkdtempSync(join(tmpdir(), 'anbot-plugin-source-'))
const quiet = { info() {}, warn() {} }

/** The dependencies of the team, as empty but valid packages. */
function writeDeps(modulesDir, deps = RUNTIME_DEPS) {
  for (const name of deps) {
    const at = join(modulesDir, name)
    mkdirSync(at, { recursive: true })
    writeFileSync(join(at, 'package.json'), JSON.stringify({ name, version: '1.0.0' }))
  }
}

/** A stand-in for the plugin package, with its dependencies beside or inside it. */
function writePackage(dir, { version = '1.2.3', deps = true, client = true, name = PLUGIN_NAME } = {}) {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, version, type: 'module', main: 'plugin.js' }))
  writeFileSync(join(dir, 'plugin.js'), 'export const name = "ds-bot"\n')
  if (client) writeFileSync(join(dir, 'client.js'), 'export default {}\n')
  if (deps) writeDeps(join(dir, 'node_modules'))
}

/** Strip a dependency from both places writeSeed puts it, beside and inside the package. */
function loseDeps(versionDir, name = 'playwright-core') {
  rmSync(join(versionDir, 'node_modules', name), { recursive: true, force: true })
  rmSync(join(versionDir, 'node_modules', PLUGIN_NAME, 'node_modules', name), { recursive: true, force: true })
}

/** A self-contained seed: <seed>/node_modules/ds-bot, its dependencies beside it. */
function writeSeed(seed, version = '1.2.3') {
  writePackage(join(seed, 'node_modules', PLUGIN_NAME), { version })
  writeDeps(join(seed, 'node_modules'))
}

test('the seed is looked for beside the asar, then in a checkout', () => {
  assert.equal(
    pluginSeedDir({ resourcesPath: '/app/resources', here: '/app/resources/app.asar/src', exists: path => path === '/app/resources/ds-bot-seed' }),
    '/app/resources/ds-bot-seed',
  )
  // Linux runs the Host in plain Node, where resourcesPath is unset; this file's own location answers.
  assert.equal(
    pluginSeedDir({ here: '/opt/anbot/resources/app/src', exists: path => path === '/opt/anbot/resources/ds-bot-seed' }),
    '/opt/anbot/resources/ds-bot-seed',
  )
  // A checkout keeps the package in node_modules, with its dependencies hoisted one level up.
  assert.equal(
    pluginSeedDir({ here: '/repo/app/src', exists: path => path === '/repo/app/node_modules/ds-bot' }),
    '/repo/app/node_modules/ds-bot',
  )
  assert.equal(pluginSeedDir({ resourcesPath: '/app/resources', here: '/x', exists: () => false }), undefined)
})

test('a seed is either an installed tree or a checkout package', () => {
  const dir = temp()
  try {
    writePackage(join(dir, 'installed', 'node_modules', PLUGIN_NAME))
    assert.deepEqual(seedPackage({ seedRoot: join(dir, 'installed') }), {
      root: join(dir, 'installed'),
      dir: join(dir, 'installed', 'node_modules', PLUGIN_NAME),
      selfContained: true,
    })
    writePackage(join(dir, 'checkout'))
    assert.equal(seedPackage({ seedRoot: join(dir, 'checkout') })?.selfContained, false)
    assert.equal(seedPackage({ seedRoot: join(dir, 'nothing') }), undefined)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('verifyPackage names what is wrong instead of mounting it', () => {
  const dir = temp()
  try {
    const pkg = join(dir, 'node_modules', PLUGIN_NAME)
    writePackage(pkg)
    assert.deepEqual(verifyPackage(pkg), { dir: pkg, version: '1.2.3' })
    assert.throws(() => verifyPackage(join(dir, 'absent')), /no readable package\.json/u)
    writePackage(join(dir, 'wrong'), { name: 'other' })
    assert.throws(() => verifyPackage(join(dir, 'wrong')), /not ds-bot/u)
    writePackage(join(dir, 'noclient'), { client: false })
    assert.throws(() => verifyPackage(join(dir, 'noclient')), /no client\.js/u)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('a copy that lost its dependencies is not usable', () => {
  const dir = temp()
  try {
    const pkg = join(dir, 'node_modules', PLUGIN_NAME)
    writePackage(pkg, { deps: false })
    assert.equal(missingRuntimeDeps(pkg).length, RUNTIME_DEPS.length)
    assert.throws(() => verifyInstall(pkg), /cannot run without/u)
    writeDeps(join(pkg, 'node_modules'))
    assert.deepEqual(missingRuntimeDeps(pkg), [])
    assert.equal(verifyInstall(pkg).version, '1.2.3')
    // An installed tree keeps them beside the package instead.
    rmSync(join(pkg, 'node_modules'), { recursive: true, force: true })
    writeDeps(join(dir, 'node_modules'))
    assert.deepEqual(missingRuntimeDeps(pkg), [])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('installing from the seed copies the tree, keeps the pointer and repeats nothing', () => {
  const dir = temp()
  try {
    const seed = join(dir, 'seed')
    writeSeed(seed)
    const dataDir = join(dir, 'data')
    const first = installFromSeed({ dataDir, seedRoot: seed, log: quiet })
    assert.equal(first.version, '1.2.3')
    assert.equal(first.copied, true)
    assert.deepEqual(readPointers(dataDir), { current: '1.2.3' })
    assert.ok(existsSync(join(versionRoot(dataDir, '1.2.3'), 'node_modules', PLUGIN_NAME, 'plugin.js')))
    assert.ok(existsSync(join(versionRoot(dataDir, '1.2.3'), 'node_modules', 'playwright-core', 'package.json')))
    const again = installFromSeed({ dataDir, seedRoot: seed, log: quiet })
    assert.equal(again.copied, false)
    assert.deepEqual(readdirSync(pluginRoot(dataDir)).filter(name => name.startsWith('.staging')), [])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('a newer version is installed beside the old one, which stays for a rollback', () => {
  const dir = temp()
  try {
    const dataDir = join(dir, 'data')
    writeSeed(join(dir, 'seed-1'), '1.2.3')
    installFromSeed({ dataDir, seedRoot: join(dir, 'seed-1'), log: quiet })
    writeSeed(join(dir, 'seed-2'), '1.2.4')
    const next = installFromSeed({ dataDir, seedRoot: join(dir, 'seed-2'), log: quiet })
    assert.equal(next.version, '1.2.4')
    assert.deepEqual(readPointers(dataDir), { current: '1.2.4', previous: '1.2.3' })
    assert.equal(verifyInstall(join(versionRoot(dataDir, '1.2.3'), 'node_modules', PLUGIN_NAME)).version, '1.2.3')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('laying the same version down again repairs it without claiming a version was replaced', () => {
  const dir = temp()
  try {
    const dataDir = join(dir, 'data')
    const seed = join(dir, 'seed')
    writeSeed(seed)
    installFromSeed({ dataDir, seedRoot: seed, log: quiet })
    assert.deepEqual(readPointers(dataDir), { current: '1.2.3' })
    loseDeps(versionRoot(dataDir, '1.2.3'))
    const repaired = installFromSeed({ dataDir, seedRoot: seed, log: quiet })
    assert.equal(repaired.copied, true, 'a copy that lost its dependencies is laid down again')
    assert.deepEqual(readPointers(dataDir), { current: '1.2.3' }, 'nothing was replaced, so no previous')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('repairing the version an upgrade installed keeps the version it replaced', () => {
  const dir = temp()
  try {
    const dataDir = join(dir, 'data')
    writeSeed(join(dir, 'seed-1'), '1.2.3')
    installFromSeed({ dataDir, seedRoot: join(dir, 'seed-1'), log: quiet })
    writeSeed(join(dir, 'seed-2'), '1.2.4')
    installFromSeed({ dataDir, seedRoot: join(dir, 'seed-2'), log: quiet })
    loseDeps(versionRoot(dataDir, '1.2.4'))
    assert.equal(installFromSeed({ dataDir, seedRoot: join(dir, 'seed-2'), log: quiet }).copied, true)
    assert.deepEqual(readPointers(dataDir), { current: '1.2.4', previous: '1.2.3' }, 'the repair did not replace anything')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('resolving prefers the installed copy, repairs a broken one, and refuses to start with neither', () => {
  const dir = temp()
  try {
    const seed = join(dir, 'seed')
    writeSeed(seed)
    const dataDir = join(dir, 'data')
    const first = resolvePluginSource({ dataDir, seedRoot: seed, log: quiet })
    assert.equal(first.source, 'data')
    writeFileSync(join(first.dir, 'marker'), 'still the same install')
    const second = resolvePluginSource({ dataDir, seedRoot: seed, log: quiet })
    assert.equal(second.dir, first.dir)
    assert.equal(readFileSync(join(second.dir, 'marker'), 'utf8'), 'still the same install')
    // Broken in place: it is laid down again from the seed rather than left half working.
    rmSync(join(first.dir, 'plugin.js'))
    const repaired = resolvePluginSource({ dataDir, seedRoot: seed, log: quiet })
    assert.equal(repaired.source, 'data')
    assert.ok(existsSync(join(repaired.dir, 'plugin.js')))
    assert.throws(
      () => resolvePluginSource({ dataDir: join(dir, 'empty'), seedRoot: join(dir, 'nope'), log: quiet }),
      /The Bot team is not available/u,
    )
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('the version the app ships replaces a usable copy of another version, which stays for a rollback', () => {
  const dir = temp()
  try {
    const dataDir = join(dir, 'data')
    writeSeed(join(dir, 'seed-1'), '1.2.3')
    assert.equal(installFromSeed({ dataDir, seedRoot: join(dir, 'seed-1'), log: quiet }).version, '1.2.3')
    // An app that ships 1.2.4 must run 1.2.4: a copy left by the previous app version still runs,
    // which is why preferring it would keep the old team under the new app.
    writeSeed(join(dir, 'seed-2'), '1.2.4')
    const resolved = resolvePluginSource({ dataDir, seedRoot: join(dir, 'seed-2'), log: quiet })
    assert.equal(resolved.version, '1.2.4')
    assert.equal(resolved.dir, join(versionRoot(dataDir, '1.2.4'), 'node_modules', PLUGIN_NAME))
    assert.deepEqual(readPointers(dataDir), { current: '1.2.4', previous: '1.2.3' })
    assert.equal(verifyInstall(join(versionRoot(dataDir, '1.2.3'), 'node_modules', PLUGIN_NAME)).version, '1.2.3')
    assert.deepEqual(readdirSync(pluginRoot(dataDir)).filter(name => name.includes('.replaced-')), [])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('a usable copy is still used when the app has no seed to compare it with', () => {
  const dir = temp()
  try {
    const dataDir = join(dir, 'data')
    writeSeed(join(dir, 'seed'), '1.2.3')
    installFromSeed({ dataDir, seedRoot: join(dir, 'seed'), log: quiet })
    const resolved = resolvePluginSource({ dataDir, seedRoot: join(dir, 'missing'), log: quiet })
    assert.equal(resolved.version, '1.2.3')
    assert.equal(resolved.source, 'data')
    assert.deepEqual(readPointers(dataDir), { current: '1.2.3' })
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('a seed that cannot run decides nothing, so the usable copy is still the one that runs', () => {
  const dir = temp()
  try {
    const dataDir = join(dir, 'data')
    writeSeed(join(dir, 'seed'), '1.2.3')
    installFromSeed({ dataDir, seedRoot: join(dir, 'seed'), log: quiet })
    // Readable, but it lost a dependency: a bundle damaged this way must not fail a start that
    // has a copy able to run.
    const damaged = join(dir, 'seed-2')
    writeSeed(damaged, '1.2.4')
    loseDeps(damaged)
    const resolved = resolvePluginSource({ dataDir, seedRoot: damaged, log: quiet })
    assert.equal(resolved.version, '1.2.3')
    assert.equal(resolved.source, 'data')
    assert.deepEqual(readPointers(dataDir), { current: '1.2.3' })
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('a checkout seed is used where it lies, because its dependencies sit above it', () => {
  const dir = temp()
  try {
    const app = join(dir, 'app')
    writePackage(join(app, 'node_modules', PLUGIN_NAME), { deps: false })
    writeDeps(join(app, 'node_modules'))
    const dataDir = join(dir, 'data')
    const resolved = resolvePluginSource({ dataDir, seedRoot: join(app, 'node_modules', PLUGIN_NAME), log: quiet })
    assert.equal(resolved.source, 'seed')
    assert.equal(resolved.dir, join(app, 'node_modules', PLUGIN_NAME))
    assert.equal(existsSync(pluginRoot(dataDir)), false, 'a tree that cannot be copied is not copied')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('the profile points at the copy the app keeps', () => {
  const dir = temp()
  try {
    const profileDir = join(dir, 'profile')
    const pluginDir = join(dir, 'plugins', '1.2.3', 'node_modules', PLUGIN_NAME)
    writePackage(pluginDir)
    const first = linkProfile({ profileDir, pluginDir, log: quiet })
    assert.equal(lstatSync(first.link).isSymbolicLink(), true)
    assert.equal(existsSync(join(first.link, 'package.json')), true)
    assert.equal(linkProfile({ profileDir, pluginDir, log: quiet }).moved, undefined)
    // A link that points somewhere else is replaced.
    const other = join(dir, 'other')
    writePackage(other)
    rmSync(join(profileDir, 'node_modules', PLUGIN_NAME), { force: true })
    symlinkSync(other, join(profileDir, 'node_modules', PLUGIN_NAME), 'dir')
    assert.equal(readlinkSync(linkProfile({ profileDir, pluginDir, log: quiet }).link), resolve(pluginDir))
    // A real directory is somebody's install: it is moved aside, not deleted.
    rmSync(join(profileDir, 'node_modules', PLUGIN_NAME))
    mkdirSync(join(profileDir, 'node_modules', PLUGIN_NAME), { recursive: true })
    writeFileSync(join(profileDir, 'node_modules', PLUGIN_NAME, 'theirs'), 'x')
    const moved = linkProfile({ profileDir, pluginDir, log: quiet })
    assert.match(moved.moved ?? '', /\.orphan-/u)
    assert.equal(readFileSync(join(moved.moved, 'theirs'), 'utf8'), 'x')
    assert.equal(existsSync(join(profileDir, 'node_modules', PLUGIN_NAME, 'package.json')), true)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('a damaged pointers file reads as nothing installed', () => {
  const dir = temp()
  try {
    mkdirSync(pluginRoot(dir), { recursive: true })
    writeFileSync(join(pluginRoot(dir), 'pointers.json'), '{oops')
    assert.deepEqual(readPointers(dir), {})
    writePointers(dir, { current: '1.2.3', previous: '1.2.2' })
    assert.deepEqual(readPointers(dir), { current: '1.2.3', previous: '1.2.2' })
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
