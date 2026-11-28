// The macOS signing identity: the certificate that keeps the designated requirement — and with
// it every system permission — the same from one build to the next. The tests never touch a
// keychain: they cover what the script decides, and that the release build is wired to it.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import YAML from 'yaml'
import { prepare, signingSecrets } from '../scripts/setup-mac-signing.mjs'

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8')
const script = fileURLToPath(new URL('../scripts/make-signing-cert.mjs', import.meta.url))

test('a run signs with a certificate only when both secrets are there', () => {
  assert.equal(signingSecrets({}), undefined)
  assert.equal(signingSecrets({ MAC_SIGN_P12: 'abc' }), undefined)
  assert.equal(signingSecrets({ MAC_SIGN_P12_PASSWORD: 'x' }), undefined)
  assert.deepEqual(signingSecrets({ MAC_SIGN_P12: ' abc ', MAC_SIGN_P12_PASSWORD: 'x' }), { p12: 'abc', password: 'x' })
})

test('without a certificate the build is ad-hoc signed and says so', () => {
  const lines = []
  const original = console.error
  console.error = line => lines.push(String(line))
  try {
    assert.deepEqual(prepare({ env: {}, platform: 'darwin' }), { identity: '-' })
  } finally {
    console.error = original
  }
  assert.equal(lines.length, 1)
  assert.match(lines[0], /^::warning::/)
  assert.match(lines[0], /ad-hoc/)
  // A certificate on another platform is not used either: only macOS signs.
  assert.deepEqual(prepare({ env: { MAC_SIGN_P12: 'abc', MAC_SIGN_P12_PASSWORD: 'x' }, platform: 'linux' }), { identity: '-' })
})

test('a certificate that cannot be imported falls back to ad-hoc, without echoing the password', () => {
  const dir = mkdtempSync(join(tmpdir(), 'anbot-test-keychains-'))
  const previous = process.env.MAC_SIGN_P12_PASSWORD
  process.env.MAC_SIGN_P12_PASSWORD = 'super-secret-value'
  const lines = []
  const original = console.error
  console.error = line => lines.push(String(line))
  try {
    if (process.platform !== 'darwin') return
    const result = prepare({
      env: { MAC_SIGN_P12: Buffer.from('not a p12').toString('base64'), MAC_SIGN_P12_PASSWORD: 'super-secret-value' },
      platform: 'darwin', keychainsDir: dir, pid: 1,
    })
    assert.equal(result.identity, '-')
  } finally {
    console.error = original
    if (previous === undefined) delete process.env.MAC_SIGN_P12_PASSWORD
    else process.env.MAC_SIGN_P12_PASSWORD = previous
    rmSync(dir, { recursive: true, force: true })
  }
  if (process.platform === 'darwin') assert.equal(lines.join('\n').includes('super-secret-value'), false, 'the password must never reach the log')
})

test('no trust setting is written, in CI or on a developer machine', () => {
  // `security add-trusted-cert` writes a record into the user's trust settings and asks for the
  // password each time; the build does not need it, because codesign checks a bundle against its
  // own designated requirement. The script must not run it under any environment, and neither
  // does the workflow.
  const setup = read('../scripts/setup-mac-signing.mjs')
  const certificate = read('../scripts/make-signing-cert.mjs')
  for (const source of [setup, certificate]) {
    assert.doesNotMatch(source, /add-trusted-cert|trust-settings-import|authorizationdb/u)
  }
  // A local run and a CI run both go without it: the code path does not exist, so neither
  // environment can reach one.
  for (const env of [{}, { CI: 'true', GITHUB_ACTIONS: 'true' }]) {
    const lines = []
    const dir = mkdtempSync(join(tmpdir(), 'anbot-ci-'))
    const original = console.error
    console.error = line => lines.push(String(line))
    try {
      const result = prepare({ env: { ...env, MAC_SIGN_P12: 'bm90IGEgcDEy', MAC_SIGN_P12_PASSWORD: 'x' }, platform: 'darwin', keychainsDir: dir, pid: 2 })
      // The unusable certificate falls back to ad-hoc either way, and never with a trust prompt.
      assert.equal(result.identity, '-')
    } finally {
      console.error = original
      rmSync(dir, { recursive: true, force: true })
    }
    assert.equal(lines.join('\n').includes('add-trusted-cert'), false)
  }
})

test('the release workflow prepares the identity and signs with it', () => {
  const workflow = YAML.parse(read('../../.github/workflows/release.yml'))
  const job = workflow.jobs['app-macos']
  assert.ok(job, 'the macOS job exists')
  const steps = job.steps.map(step => ({ name: step.name ?? '', run: step.run ?? '', env: step.env ?? {} }))
  const setup = steps.find(step => step.name === 'Prepare the macOS signing identity')
  assert.ok(setup, 'the identity is prepared before the build')
  assert.match(setup.run, /setup-mac-signing\.mjs/u)
  // The secrets reach the step by name, and nowhere else.
  assert.match(setup.env.MAC_SIGN_P12, /^\$\{\{ secrets\.MAC_SIGN_P12 \}\}$/u)
  assert.match(setup.env.MAC_SIGN_P12_PASSWORD, /^\$\{\{ secrets\.MAC_SIGN_P12_PASSWORD \}\}$/u)
  const build = steps.find(step => step.run.includes('npm run dist'))
  assert.ok(build, 'the build runs')
  assert.match(build.run, /--config\.mac\.identity="\$MAC_SIGN_IDENTITY"/u)
  assert.equal(build.env.MAC_SIGN_P12, undefined, 'the secrets reach only the setup step')
  // The workflow never writes a trust setting: a build must not change what the runner trusts.
  const all = steps.map(step => step.run).join('\n')
  assert.doesNotMatch(all, /add-trusted-cert|trust-settings-import|authorizationdb/u)
})

test('the certificate script needs a password and never writes a key into the repository', () => {
  const dir = mkdtempSync(join(tmpdir(), 'anbot-cert-'))
  try {
    const result = spawnSync(process.execPath, [script, '--dir', dir], { encoding: 'utf8', env: { ...process.env, MAC_SIGN_P12_PASSWORD: '' } })
    assert.equal(result.status, 2)
    assert.match(result.stderr, /MAC_SIGN_P12_PASSWORD/u)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
  // The default folder is app/build, which the repository's .gitignore keeps out of every commit.
  assert.match(read('../../.gitignore'), /^\/app\/build\/runtime\//mu)
})

test('the build does not pin a certificate: an ad-hoc signature stays the default', () => {
  const config = YAML.parse(read('../electron-builder.yml'))
  assert.equal(config.mac.identity, '-')
  assert.equal(config.mac.hardenedRuntime, false)
})
