import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import YAML from 'yaml'
import {
  PACKAGE_SIZE_RATIO,
  builtPackages,
  headroomVerdict,
  packageName,
  packageSizeLine,
  reportPackageSize,
} from '../scripts/report-package-size.mjs'
import { reportBuiltPackages } from '../scripts/dist.mjs'

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8')
const reportScript = fileURLToPath(new URL('../scripts/report-package-size.mjs', import.meta.url))
const MiB = 1024 ** 2
const cap = 512 * MiB
const version = JSON.parse(read('../package.json')).version

/** A log that keeps what the report said, split the way it was said. */
function recordingLog() {
  const said = []
  return {
    said,
    log: line => said.push(['log', line]),
    warn: line => said.push(['warn', line]),
  }
}

/** A directory holding packages of the given names and sizes. */
function packageDir(packages) {
  const root = mkdtempSync(join(tmpdir(), 'anbot-report-size-'))
  for (const { name, size } of packages) {
    writeFileSync(join(root, name), '')
    truncateSync(join(root, name), size)
  }
  return root
}

test('the line is a share of the cap the installed app applies, not a number of its own', () => {
  assert.equal(PACKAGE_SIZE_RATIO, 0.875)
  assert.equal(packageSizeLine(cap), 448 * MiB)
  assert.equal(packageSizeLine(null), null)
  assert.throws(() => packageSizeLine(0), TypeError)
  assert.throws(() => packageSizeLine(Number.NaN), TypeError)
})

test('a package under the line is fine, one at or past it is thin', () => {
  const line = 448 * MiB
  assert.equal(headroomVerdict({ size: 400 * MiB, line }), 'ok')
  assert.equal(headroomVerdict({ size: line - 1, line }), 'ok')
  assert.equal(headroomVerdict({ size: line, line }), 'thin')
  assert.equal(headroomVerdict({ size: 500 * MiB, line }), 'thin')
  assert.equal(headroomVerdict({ size: 500 * MiB, line: null }), 'none')
  assert.throws(() => headroomVerdict({ size: 0, line }), TypeError)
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

test('the report names the share of the cap and the room left', () => {
  const dir = packageDir([{ name: packageName(version, 'arm64'), size: 400 * MiB }])
  try {
    const log = recordingLog()
    const reported = reportPackageSize({ dir, log })
    assert.deepEqual(reported.map(entry => entry.verdict), ['ok'])
    assert.deepEqual(log.said.map(([kind]) => kind), ['log'])
    assert.match(log.said[0][1], new RegExp(`^${packageName(version, 'arm64')}: ${String(400 * MiB)} bytes, 78\.1% of the 536870912 bytes`, 'u'))
    assert.match(log.said[0][1], /117440512 bytes of room under it/u)
    assert.match(log.said[0][1], /headroom line 469762048 bytes/u)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a package past the line warns and says the warning is not a stop', () => {
  const dir = packageDir([{ name: packageName(version, 'x64'), size: 470 * MiB }])
  try {
    const log = recordingLog()
    const reported = reportPackageSize({ dir, log })
    assert.deepEqual(reported.map(entry => entry.verdict), ['thin'])
    assert.deepEqual(log.said.map(([kind]) => kind), ['warn'])
    assert.match(log.said[0][1], /past the 469762048 byte headroom line/u)
    assert.match(log.said[0][1], /check-update-size\.mjs is what fails a release/u)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the script exits 0 whatever the size, so it cannot stop a build', () => {
  const fits = packageDir([{ name: packageName(version, 'arm64'), size: 400 * MiB }])
  const over = packageDir([{ name: packageName(version, 'arm64'), size: 500 * MiB }])
  const huge = packageDir([{ name: packageName(version, 'arm64'), size: 520 * MiB }])
  try {
    for (const dir of [fits, over, huge]) assert.equal(spawnSync(process.execPath, [reportScript, dir]).status, 0, dir)
    const warned = spawnSync(process.execPath, [reportScript, huge], { encoding: 'utf8' })
    assert.match(warned.stderr, /headroom line/u)
  } finally {
    for (const dir of [fits, over, huge]) rmSync(dir, { recursive: true, force: true })
  }
})

test('a directory without a package of this version reports nothing and stays quiet', () => {
  const dir = packageDir([{ name: 'Anbot-0.0.1-mac-arm64.zip', size: 400 * MiB }])
  try {
    const result = spawnSync(process.execPath, [reportScript, dir], { encoding: 'utf8' })
    assert.equal(result.status, 0)
    assert.match(result.stdout, new RegExp(`no macOS package of ${version} `, 'u'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a build directory that does not exist is reported, not thrown', () => {
  const log = recordingLog()
  const missing = join(tmpdir(), 'anbot-report-size-not-built')
  const result = spawnSync(process.execPath, [reportScript, missing], { encoding: 'utf8' })
  assert.equal(result.status, 0)
  assert.match(result.stdout, new RegExp(`no macOS package of ${version} `, 'u'))
  assert.deepEqual(reportPackageSize({ dir: missing, log }), [])
})

test('npm run dist reports the packages it wrote, on macOS only', () => {
  const dir = packageDir([{ name: packageName(version, 'arm64'), size: 470 * MiB }])
  try {
    const log = recordingLog()
    reportBuiltPackages({ platform: 'darwin', dir, log })
    assert.deepEqual(log.said.map(([kind]) => kind), ['warn'])
    // Windows and Linux write no macOS package, so there is nothing to report there.
    const other = recordingLog()
    reportBuiltPackages({ platform: 'win32', dir, log: other })
    reportBuiltPackages({ platform: 'linux', dir, log: other })
    assert.deepEqual(other.said, [])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the release flow judges the size with the published caps, and only reports it in the build', () => {
  const workflow = YAML.parse(read('../../.github/workflows/release.yml'))
  // The judge: the downloads job compares the finished zips with the caps of published versions.
  const judge = workflow.jobs.downloads.steps.findIndex(step => String(step.name ?? '').startsWith('Check the macOS packages'))
  assert.ok(judge >= 0, 'the size judge is missing from the release job')
  assert.match(workflow.jobs.downloads.steps[judge].run, /check-update-size\.mjs/u)
  // The report: the macOS build job prints what it spent, before the zip is uploaded, and the
  // script behind it always exits 0.
  const steps = workflow.jobs['app-macos'].steps
  const report = steps.findIndex(step => String(step.name ?? '').startsWith('Report the package size'))
  const upload = steps.findIndex(step => String(step.name ?? '').startsWith('Upload zip artifact'))
  assert.ok(report >= 0, 'the size report is missing from the macOS job')
  assert.ok(upload > report, 'the report has to run before the upload')
  assert.match(steps[report].run, /report-package-size\.mjs/u)
  assert.equal(steps[report].if, undefined)
})
