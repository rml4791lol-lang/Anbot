import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import YAML from 'yaml'
import { isMacPackage, publishedTags, updateSizeCap, updateSizeVerdict } from '../scripts/update-size.mjs'

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8')
const checkScript = fileURLToPath(new URL('../scripts/check-update-size.mjs', import.meta.url))
const MiB = 1024 ** 2

const capSource = bytes => `export const MAX_SELF_UPDATE_BYTES = ${bytes}\n`

// gh answers from a local plan: releases for the list, and source or 404 for each tag. No request
// leaves this test.
const FAKE_GH = `#!/usr/bin/env node
const fs = require('node:fs')
const plan = JSON.parse(fs.readFileSync(process.env.FAKE_GH_PLAN, 'utf8'))
const url = process.argv.slice(2).find(argument => argument.startsWith('repos/')) ?? ''
if (url.includes('/releases')) {
  if (plan.releasesError) {
    console.error('gh: ' + plan.releasesError)
    process.exit(1)
  }
  process.stdout.write(JSON.stringify(plan.pages ?? [plan.releases]))
} else {
  const ref = new URLSearchParams(url.split('?')[1] ?? '').get('ref')
  const source = plan.sources[ref]
  if (source === undefined) {
    console.error('gh: Not Found (HTTP 404)')
    process.exit(1)
  }
  process.stdout.write(Buffer.from(source).toString('base64') + '\\n')
}
`

// On Windows execFileSync('gh') cannot run a shebang script from PATH, and a fake directory on
// PATH could fall through to a real gh with real credentials. The tests that reach gh are
// skipped there; the unit tests and the missing-argument check still run.
const windows = process.platform === 'win32'
const windowsSkip = windows && 'Windows cannot run the fake gh through execFileSync; skipped instead of risking a real gh.'

function runCheck({ releases = [], pages, releasesError, sources = {}, packages = [], args = [], withDir = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'anbot-update-size-'))
  try {
    const bin = join(root, 'bin')
    mkdirSync(bin)
    const plan = join(root, 'plan.json')
    writeFileSync(plan, JSON.stringify({ releases, pages, releasesError, sources }))
    const gh = join(bin, 'gh')
    writeFileSync(gh, FAKE_GH)
    chmodSync(gh, 0o755)
    const packagesDir = join(root, 'packages')
    mkdirSync(packagesDir)
    for (const { name, size } of packages) {
      writeFileSync(join(packagesDir, name), '')
      truncateSync(join(packagesDir, name), size)
    }
    const result = spawnSync(process.execPath, [checkScript, ...(withDir ? [packagesDir] : []), ...args], {
      encoding: 'utf8',
      env: {
        ...process.env,
        GH_REPO: 'example/repo',
        FAKE_GH_PLAN: plan,
        PATH: `${bin}${delimiter}${process.env.PATH}`,
      },
    })
    return result
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

test('the cap is read from the installed app source, and a version without one has none', () => {
  assert.equal(updateSizeCap('export const MAX_SELF_UPDATE_BYTES = 512 * 1024 * 1024\n'), 512 * MiB)
  assert.equal(updateSizeCap('export const MAX_SELF_UPDATE_BYTES = 536870912'), 536870912)
  assert.equal(updateSizeCap('// this version downloads without a limit'), null)
  assert.equal(updateSizeCap(undefined), null)
})

test('a cap the check cannot read fails instead of passing as no cap', () => {
  assert.throws(() => updateSizeCap('export const MAX_SELF_UPDATE_BYTES = 512 * 1024\n'), TypeError)
  assert.throws(() => updateSizeCap("export const MAX_SELF_UPDATE_BYTES = '512MB'\n"), TypeError)
  assert.throws(() => updateSizeCap('export const MAX_SELF_UPDATE_BYTES = 0\n'), TypeError)
})

test('a package that fits passes, one near the cap warns, a larger one fails', () => {
  const cap = 512 * MiB
  assert.equal(updateSizeVerdict({ size: 480 * MiB, cap }), 'ok')
  assert.equal(updateSizeVerdict({ size: Math.floor(cap * 0.94), cap }), 'ok')
  assert.equal(updateSizeVerdict({ size: Math.floor(cap * 0.95), cap }), 'ok')
  assert.equal(updateSizeVerdict({ size: Math.ceil(cap * 0.95), cap }), 'warn')
  assert.equal(updateSizeVerdict({ size: cap, cap }), 'warn')
  assert.equal(updateSizeVerdict({ size: cap + 1, cap }), 'fail')
  assert.equal(updateSizeVerdict({ size: cap + 1, cap: null }), 'none')
  assert.throws(() => updateSizeVerdict({ size: 0, cap }), TypeError)
})

test('the release list leaves out drafts and the release being built', () => {
  const releases = [
    { tag_name: 'v0.0.9', draft: true },
    { tag_name: 'v0.0.8', draft: false },
    { tag_name: 'v0.0.7', draft: false },
  ]
  assert.deepEqual(publishedTags(releases, 'v0.0.8'), ['v0.0.7'])
  assert.deepEqual(publishedTags(releases), ['v0.0.8', 'v0.0.7'])
})

test('the release workflow checks the size before it attaches the packages', () => {
  const workflow = YAML.parse(read('../../.github/workflows/release.yml'))
  const steps = workflow.jobs.downloads.steps
  const check = steps.findIndex(step => String(step.name ?? '').startsWith('Check the macOS packages'))
  const upload = steps.findIndex(step => String(step.name ?? '').startsWith('Attach the plugin'))
  assert.ok(check >= 0, 'the size check step is missing')
  assert.ok(upload > check, 'the size check has to run before the upload')
  assert.match(steps[check].run, /check-update-size\.mjs/)
  // The release being built is named, so a re-run of an older release does not compare with itself.
  assert.match(steps[check].run, /--current "\$TAG"/)
  // Only a real release posts packages that an installed app has to accept.
  assert.equal(steps[check].if, "github.event_name == 'release'")
  // gh must read the repository by name, not by whatever the checkout's remotes point at.
  assert.equal(workflow.jobs.downloads.env.GH_REPO, '${{ github.repository }}')
})

test('the check skips drafts and the release being built when it picks the tags', { skip: windowsSkip }, () => {
  const result = runCheck({
    releases: [
      { tag_name: 'v0.0.9', draft: true },
      { tag_name: 'v0.0.8', draft: false },
      { tag_name: 'v0.0.7', draft: false },
    ],
    sources: {
      'v0.0.9': capSource(512 * 1024),
      'v0.0.8': capSource(1 * MiB),
      'v0.0.7': capSource(2 * MiB),
    },
    args: ['--current', 'v0.0.8'],
    packages: [{ name: 'Anbot-0.0.8-mac-arm64.zip', size: 1536 * 1024 }],
  })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /v0\.0\.7 accepts/u)
  assert.doesNotMatch(result.stdout, /v0\.0\.9|v0\.0\.8/u)
})

test('a previous tag without the app source reports no cap instead of a gh 404', { skip: windowsSkip }, () => {
  const result = runCheck({ args: ['--previous', 'v0.0.4'], packages: [] })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /v0\.0\.4 has no update size cap: nothing to fit\./u)
  assert.equal(result.stderr, '')
})

test('a release list that cannot be read stops the check, not as a version without a cap', { skip: windowsSkip }, () => {
  const result = runCheck({
    releasesError: 'Not Found (HTTP 404)',
    packages: [{ name: 'Anbot-0.0.8-mac-arm64.zip', size: 1024 }],
  })
  assert.notEqual(result.status, 0, result.stderr)
  assert.doesNotMatch(result.stdout, /no update size cap/u)
  assert.match(result.stderr, /HTTP 404/u)
})

test('a release list spread over pages is read whole', { skip: windowsSkip }, () => {
  const result = runCheck({
    pages: [
      [{ tag_name: 'v0.0.7', draft: false }, { tag_name: 'v0.0.6', draft: false }],
      [{ tag_name: 'v0.0.5', draft: false }],
    ],
    sources: {
      'v0.0.7': capSource(2 * MiB),
      'v0.0.6': capSource(4 * MiB),
      'v0.0.5': capSource(1 * MiB),
    },
    packages: [{ name: 'Anbot-0.0.8-mac-arm64.zip', size: 1536 * 1024 }],
  })
  // The smallest cap is on the second page: missing that page would let this package through.
  assert.equal(result.status, 1, result.stdout)
  assert.match(result.stderr, /v0\.0\.5 accepts/u)
  assert.match(result.stderr, /would refuse this update/u)
})

test('the smallest cap of every published version is the one the package has to fit', { skip: windowsSkip }, () => {
  const sources = { 'v0.0.7': capSource(2 * MiB), 'v0.0.6': capSource(1 * MiB) }
  const releases = [{ tag_name: 'v0.0.7', draft: false }, { tag_name: 'v0.0.6', draft: false }]
  const tooBig = runCheck({
    releases,
    sources,
    packages: [{ name: 'Anbot-0.0.8-mac-arm64.zip', size: 1536 * 1024 }],
  })
  assert.equal(tooBig.status, 1)
  assert.match(tooBig.stderr, /v0\.0\.6 accepts/u)
  assert.match(tooBig.stderr, /would refuse this update/u)
  const fits = runCheck({
    releases,
    sources,
    packages: [{ name: 'Anbot-0.0.8-mac-arm64.zip', size: 900 * 1024 }],
  })
  assert.equal(fits.status, 0, fits.stderr)
  assert.match(fits.stdout, /v0\.0\.6 accepts/u)
})

test('a missing packages argument exits 2', () => {
  const usage = runCheck({ withDir: false })
  assert.equal(usage.status, 2)
  assert.match(usage.stderr, /usage: node check-update-size\.mjs/u)
})

test('an empty packages folder exits 2', { skip: windowsSkip }, () => {
  const empty = runCheck({
    releases: [{ tag_name: 'v0.0.7', draft: false }],
    sources: { 'v0.0.7': capSource(2 * MiB) },
  })
  assert.equal(empty.status, 2)
  assert.match(empty.stderr, /no macOS package/u)
})

test('an unreadable cap stops the check', { skip: windowsSkip }, () => {
  const result = runCheck({
    releases: [{ tag_name: 'v0.0.7', draft: false }],
    sources: { 'v0.0.7': 'export const MAX_SELF_UPDATE_BYTES = 512 * 1024\n' },
    packages: [{ name: 'Anbot-0.0.8-mac-arm64.zip', size: 1024 }],
  })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /Cannot read the update size cap/u)
})

test('a versioned macOS package is recognised, a pre-release version and a copy included', () => {
  assert.equal(isMacPackage('Anbot-0.0.7-mac-arm64.zip'), true)
  assert.equal(isMacPackage('Anbot-0.0.7-mac-x64.zip'), true)
  assert.equal(isMacPackage('Anbot-0.0.7-rc.1-mac-arm64.zip'), true)
  assert.equal(isMacPackage('Anbot-mac-arm64.zip'), false)
  assert.equal(isMacPackage('Anbot-0.0.7-win-x64.exe'), false)
  assert.equal(isMacPackage('Anbot-0.0.7-mac-arm64.zip.sig'), false)
})
