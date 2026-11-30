// The macOS signing identity: the certificate that keeps the designated requirement — and with
// it every system permission — the same from one build to the next. The tests never touch a
// keychain: they cover what the script decides, and that the release build is wired to it.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import YAML from 'yaml'
import { cleanup, keychainPointer, prepare, signingSecrets } from '../scripts/setup-mac-signing.mjs'

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8')
const script = fileURLToPath(new URL('../scripts/make-signing-cert.mjs', import.meta.url))
const certificateScript = script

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
  // The certificate comes through the environment, which the afterPack hook reads: the config
  // itself signs nothing.
  assert.match(build.run, /^npm run dist/u)
  assert.equal(build.env.MAC_SIGN_IDENTITY, undefined, 'the identity arrives through GITHUB_ENV')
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

test('the build does not pin a certificate: electron-builder signs nothing, the hook does', () => {
  const config = YAML.parse(read('../electron-builder.yml'))
  assert.equal(config.mac.identity, null, 'electron-builder must not look for an identity it cannot accept')
  // No hardenedRuntime key at all: with identity null nothing reads it, and the hook signs every
  // file with the runtime off (mac-signing-identity.test.mjs checks the real signature).
  assert.equal('hardenedRuntime' in config.mac, false, 'a key nothing reads must not suggest it does')
  // The afterPack hook is the one place that signs.
  assert.equal(config.afterPack, './scripts/sign-mac-app.mjs')
  // The helper's own signature is kept because the hook reads this list.
  assert.deepEqual(config.mac.signIgnore, ['DSH Computer Use\\.app'])
})

test('a release build fails rather than shipping an ad-hoc signed app', () => {
  // A release event without a certificate stops the job; a dry run, or a fork without the
  // secrets, publishes nothing and keeps building.
  const workflow = YAML.parse(read('../../.github/workflows/release.yml'))
  const steps = workflow.jobs['app-macos'].steps
  const guard = steps.find(entry => entry.name === 'Require the certificate for a release')
  assert.ok(guard, 'the release job checks for the certificate')
  assert.match(String(guard.if), /github\.event_name == 'release' && env\.MAC_SIGN_IDENTITY == '-'/u)
  assert.match(guard.run, /exit 1/u)
  assert.match(guard.run, /::error::/u)
  // The keychain is deleted whatever happened before.
  const cleanupStep = steps.find(entry => entry.name === 'Delete the signing keychain')
  assert.ok(cleanupStep, 'the keychain is deleted')
  assert.equal(String(cleanupStep.if), 'always()')
  assert.match(cleanupStep.run, /setup-mac-signing\.mjs --cleanup/u)
})

test('a prepared keychain holds the certificate and goes away on cleanup', { skip: process.platform !== 'darwin' }, async (t) => {
  // A keychain of the test's own, in a temporary folder: nothing of the machine's is touched.
  const work = mkdtempSync(join(tmpdir(), 'anbot-prepare-'))
  const env = { RUNNER_TEMP: work }
  t.after(() => rmSync(work, { recursive: true, force: true }))
  const cert = spawnSync(process.execPath, [certificateScript, '--dir', join(work, 'cert')], {
    encoding: 'utf8', env: { ...process.env, MAC_SIGN_P12_PASSWORD: 'test-password' },
  })
  assert.equal(cert.status, 0, cert.stderr)
  const p12 = readFileSync(join(work, 'cert', 'anbot-mac-sign.p12')).toString('base64')
  const { identity, keychain } = prepare({ env: { ...env, MAC_SIGN_P12: p12, MAC_SIGN_P12_PASSWORD: 'test-password' }, platform: 'darwin', workDir: work })
  assert.equal(identity, 'Anbot macOS Code Signing')
  assert.ok(keychain !== undefined && existsSync(keychain), 'the keychain is there for the build')
  assert.equal(readFileSync(keychainPointer(env), 'utf8'), keychain)
  assert.equal(cleanup(env), true)
  assert.equal(existsSync(keychain), false, 'cleanup deletes the keychain')
  assert.equal(existsSync(keychainPointer(env)), false, 'and its pointer')
  assert.equal(cleanup(env), false, 'a second cleanup has nothing to do')
})

test('a certificate that cannot be imported leaves no keychain behind', () => {
  const work = mkdtempSync(join(tmpdir(), 'anbot-prepare-fail-'))
  try {
    const dir = join(work, 'keychains')
    const result = prepare({ env: { RUNNER_TEMP: work, MAC_SIGN_P12: 'bm90IGEgcDEy', MAC_SIGN_P12_PASSWORD: 'x' }, platform: 'darwin', workDir: dir, pid: 3 })
    assert.equal(result.identity, '-')
    assert.equal(existsSync(join(dir, 'anbot-signing-3.keychain-db')), false, 'the half-made keychain is gone')
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
})


test('the repository itself ignores the signing keys, not just a machine-wide setting', () => {
  // A machine's own global ignore is not a rule of this repository: the key paths must be in its
  // .gitignore, checked with the global file switched off.
  const ignored = (paths) => spawnSync('git', ['-c', 'core.excludesFile=/dev/null', 'check-ignore', '--no-index', ...paths], {
    cwd: fileURLToPath(new URL('../../', import.meta.url)), encoding: 'utf8',
  }).stdout.split('\n').filter(Boolean).sort()
  assert.deepEqual(ignored([
    'app/build/mac-sign/anbot-mac-sign.key',
    'app/build/mac-sign/anbot-mac-sign.p12',
    'app/build/update-key',
    'app/build/update-key.bak',
  ]), [
    'app/build/mac-sign/anbot-mac-sign.key',
    'app/build/mac-sign/anbot-mac-sign.p12',
    'app/build/update-key',
    'app/build/update-key.bak',
  ])
  // The public key is part of the package and stays tracked.
  assert.equal(ignored(['app/keys/update-key.pub']).length, 0)
  const tracked = spawnSync('git', ['ls-files', '--error-unmatch', 'app/keys/update-key.pub'], {
    cwd: fileURLToPath(new URL('../../', import.meta.url)), encoding: 'utf8',
  })
  assert.equal(tracked.status, 0, 'the public half is committed')
})
