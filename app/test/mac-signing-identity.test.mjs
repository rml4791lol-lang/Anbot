// The certificate signing itself, run for real: a certificate from make-signing-cert.mjs, a
// keychain of the test's own in a temporary folder, and two different minimal .app bundles. The
// designated requirement macOS keys its permissions on must name the certificate, and must be
// the same for both — that is what makes an update keep Accessibility and Screen Recording.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { importCertificate, removeKeychain } from '../scripts/setup-mac-signing.mjs'
import { signMacApp, verifySignedApp } from '../scripts/sign-mac-app.mjs'

const certificateScript = fileURLToPath(new URL('../scripts/make-signing-cert.mjs', import.meta.url))

/** A minimal .app: an Info.plist with the app id, and one executable that differs per build. */
function minimalApp(dir, name, body) {
  const app = join(dir, `${name}.app`)
  mkdirSync(join(app, 'Contents', 'MacOS'), { recursive: true })
  writeFileSync(join(app, 'Contents', 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>io.github.rml4791lol-lang.anbot</string>
<key>CFBundleExecutable</key><string>Anbot</string>
<key>CFBundlePackageType</key><string>APPL</string>
</dict></plist>`)
  writeFileSync(join(app, 'Contents', 'MacOS', 'Anbot'), `#!/bin/sh\necho ${body}\n`, { mode: 0o755 })
  return app
}

const requirement = app => execFileSync('codesign', ['-d', '-r-', app], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  .split('\n').find(line => line.includes('designated =>'))?.trim()

test('two builds signed with the project certificate carry the same requirement', { skip: process.platform !== 'darwin' }, async (t) => {
  const work = mkdtempSync(join(tmpdir(), 'anbot-sign-identity-'))
  const keychain = join(work, 'signing.keychain-db')
  const keychainPassword = 'anbot-test-keychain'
  t.after(() => {
    removeKeychain(keychain)
    rmSync(work, { recursive: true, force: true })
  })

  // The certificate, made the way the maintainer makes it, into this temporary folder.
  const made = spawnSync(process.execPath, [certificateScript, '--dir', join(work, 'cert')], {
    encoding: 'utf8', env: { ...process.env, MAC_SIGN_P12_PASSWORD: 'cert-password' },
  })
  assert.equal(made.status, 0, made.stderr)
  const p12Path = join(work, 'cert', 'anbot-mac-sign.p12')
  assert.equal(existsSync(p12Path), true)

  // A keychain of the test's own: created, used and deleted here, never in ~/Library.
  const name = importCertificate({ p12Path, password: 'cert-password', keychain, keychainPassword })
  assert.equal(name, 'Anbot macOS Code Signing')

  const first = minimalApp(work, 'Anbot-one', 'one')
  const second = minimalApp(work, 'Anbot-two', 'two')
  await signMacApp({ app: first, identity: name, keychain })
  await signMacApp({ app: second, identity: name, keychain })

  // Each verifies — on this machine the certificate is not trusted anywhere, and it still does.
  assert.match(verifySignedApp(first, { certificate: true }), /certificate root = H"/u)
  assert.match(verifySignedApp(second, { certificate: true }), /certificate root = H"/u)

  const one = requirement(first)
  const two = requirement(second)
  assert.match(one, /identifier "io\.github\.rml4791lol-lang\.anbot" and certificate root = H"[0-9a-f]+"$/u)
  assert.equal(one, two, 'different builds, one requirement')

  // An ad-hoc build of the same content names a cdhash instead: the contrast the fix removes.
  const adhoc = minimalApp(work, 'Anbot-adhoc', 'one')
  await signMacApp({ app: adhoc, identity: '-' })
  const adhocRequirement = requirement(adhoc)
  assert.match(adhocRequirement, /cdhash H"/u)
  assert.doesNotMatch(adhocRequirement, /certificate root/u)
  assert.equal(verifySignedApp(adhoc, { certificate: false }), adhocRequirement)
  // The certificate build's verifier refuses an ad-hoc one.
  assert.throws(() => verifySignedApp(adhoc, { certificate: true }), /not signed with the certificate/u)
})

test('the keychain of the test is gone afterwards', { skip: process.platform !== 'darwin' }, () => {
  // Whatever the tests above did, nothing of theirs stays behind.
  const out = execFileSync('security', ['list-keychains', '-d', 'user'], { encoding: 'utf8' })
  assert.doesNotMatch(out, /anbot-sign-identity-/u)
})
