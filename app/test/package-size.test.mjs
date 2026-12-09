import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import YAML from 'yaml'
import {
  PACKAGE_SIZE_RATIO,
  builtPackages,
  checkPackageSize,
  packageName,
  packageSizeLimit,
  packageSizeVerdict,
} from '../scripts/check-package-size.mjs'
import { checkBuiltPackages } from '../scripts/dist.mjs'

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8')
const checkScript = fileURLToPath(new URL('../scripts/check-package-size.mjs', import.meta.url))
const MiB = 1024 ** 2
const version = JSON.parse(read('../package.json')).version

/** A quiet log that keeps what the check said. */
function recordingLog() {
  const lines = []
  return { lines, log: line => lines.push(line), error: line => lines.push(line) }
}

/** A directory holding packages of the given names and sizes. */
function packageDir(packages) {
  const root = mkdtempSync(join(tmpdir(), 'anbot-package-size-'))
  for (const { name, size } of packages) {
    writeFileSync(join(root, name), '')
    truncateSync(join(root, name), size)
  }
  return root
}

function runCheck(args) {
  return spawnSync(process.execPath, [checkScript, ...args], { encoding: 'utf8' })
}

test('the ceiling is a fixed share of the cap the installed app applies', () => {
  assert.equal(packageSizeLimit(512 * MiB), Math.floor(512 * MiB * PACKAGE_SIZE_RATIO))
  assert.equal(packageSizeLimit(512 * MiB), 448 * MiB)
  assert.equal(packageSizeLimit(null), null)
  assert.throws(() => packageSizeLimit(0), TypeError)
  assert.throws(() => packageSizeLimit(Number.NaN), TypeError)
})

test('a package over the ceiling fails, one at it passes', () => {
  const limit = 448 * MiB
  assert.equal(packageSizeVerdict({ size: 400 * MiB, limit }), 'ok')
  assert.equal(packageSizeVerdict({ size: limit, limit }), 'ok')
  assert.equal(packageSizeVerdict({ size: limit + 1, limit }), 'fail')
  assert.equal(packageSizeVerdict({ size: limit + 1, limit: null }), 'none')
  assert.throws(() => packageSizeVerdict({ size: 0, limit }), TypeError)
})

test('only the macOS packages of this version count, stale ones are left alone', () => {
  const dir = packageDir([
    { name: packageName(version, 'arm64'), size: 1 },
    { name: packageName(version, 'x64'), size: 2 },
    { name: 'Anbot-0.0.1-mac-arm64.zip', size: 3 },
    { name: `Anbot-${version}-win-x64.exe`, size: 4 },
  ])
  try {
    assert.deepEqual(builtPackages(dir, version).map(entry => entry.name), [
      packageName(version, 'arm64'),
      packageName(version, 'x64'),
    ])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the check passes a package inside the ceiling and names the room left', () => {
  const dir = packageDir([{ name: packageName(version, 'arm64'), size: 400 * MiB }])
  try {
    const log = recordingLog()
    assert.equal(checkPackageSize({ dir, log }), true)
    assert.match(log.lines[0], new RegExp(`^${packageName(version, 'arm64')}: ${String(400 * MiB)} bytes, 78\.1% of the 536870912 bytes`, 'u'))
    assert.match(log.lines[0], /ceiling 469762048 bytes/u)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the check fails a package that outgrew the room under the cap', () => {
  const dir = packageDir([{ name: packageName(version, 'x64'), size: 470 * MiB }])
  try {
    const log = recordingLog()
    assert.equal(checkPackageSize({ dir, log }), false)
    assert.match(log.lines[0], /it is past the 469762048 byte ceiling for this build and leaves the next release no room/u)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a version without a cap has nothing to fit', () => {
  const dir = packageDir([{ name: packageName(version, 'arm64'), size: 900 * MiB }])
  try {
    const log = recordingLog()
    assert.equal(checkPackageSize({ dir, cap: null, log }), true)
    assert.match(log.lines[0], /no update size cap/u)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the script exits 0 inside the ceiling and 1 over it', () => {
  const fits = packageDir([{ name: packageName(version, 'arm64'), size: 400 * MiB }])
  const over = packageDir([{ name: packageName(version, 'arm64'), size: 470 * MiB }])
  try {
    assert.equal(runCheck([fits]).status, 0)
    const failed = runCheck([over])
    assert.equal(failed.status, 1)
    assert.match(failed.stderr, /past the 469762048 byte ceiling/u)
  } finally {
    rmSync(fits, { recursive: true, force: true })
    rmSync(over, { recursive: true, force: true })
  }
})

test('a build directory without a package of this version fails instead of passing silently', () => {
  const dir = packageDir([{ name: 'Anbot-0.0.1-mac-arm64.zip', size: 400 * MiB }])
  try {
    const result = runCheck([dir])
    assert.equal(result.status, 1)
    assert.match(result.stderr, new RegExp(`no macOS package of ${version} `, 'u'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('npm run dist checks the packages it wrote, on macOS only', () => {
  const dir = packageDir([{ name: packageName(version, 'arm64'), size: 470 * MiB }])
  try {
    const log = recordingLog()
    assert.equal(checkBuiltPackages({ platform: 'darwin', dir, log }), false)
    // Windows and Linux write no macOS package, so the cap has nothing to judge there.
    assert.equal(checkBuiltPackages({ platform: 'win32', dir, log }), true)
    assert.equal(checkBuiltPackages({ platform: 'linux', dir, log }), true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the macOS release job fails on the size before it uploads the zip', () => {
  const workflow = YAML.parse(read('../../.github/workflows/release.yml'))
  const steps = workflow.jobs['app-macos'].steps
  const check = steps.findIndex(step => String(step.name ?? '').startsWith('Check the package size'))
  const upload = steps.findIndex(step => String(step.name ?? '').startsWith('Upload zip artifact'))
  assert.ok(check >= 0, 'the package size step is missing from the macOS job')
  assert.ok(upload > check, 'the size check has to run before the upload')
  assert.match(steps[check].run, /check-package-size\.mjs/u)
  // A dry run builds the same packages, so it has to fail on the same ceiling.
  assert.equal(steps[check].if, undefined)
})
