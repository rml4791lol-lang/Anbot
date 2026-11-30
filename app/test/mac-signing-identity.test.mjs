// The certificate signing itself, run for real: a certificate from make-signing-cert.mjs, a
// keychain of the test's own in a temporary folder, and two different minimal .app bundles. The
// designated requirement macOS keys its permissions on must name the certificate, and must be
// the same for both — that is what makes an update keep Accessibility and Screen Recording.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { importCertificate, removeKeychain } from '../scripts/setup-mac-signing.mjs'
import { CHILD_ENTITLEMENTS, MAIN_ENTITLEMENTS, signMacApp, verifySignedApp, withKeychainInSearchList } from '../scripts/sign-mac-app.mjs'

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

test('the signed app carries no hardened runtime and no timestamp', { skip: process.platform !== 'darwin' }, async (t) => {
  const work = mkdtempSync(join(tmpdir(), 'anbot-sign-flags-'))
  const keychain = join(work, 'signing.keychain-db')
  t.after(() => { removeKeychain(keychain); rmSync(work, { recursive: true, force: true }) })
  const made = spawnSync(process.execPath, [certificateScript, '--dir', join(work, 'cert')], {
    encoding: 'utf8', env: { ...process.env, MAC_SIGN_P12_PASSWORD: 'cert-password' },
  })
  assert.equal(made.status, 0, made.stderr)
  const name = importCertificate({ p12Path: join(work, 'cert', 'anbot-mac-sign.p12'), password: 'cert-password', keychain, keychainPassword: 'anbot-test-keychain' })
  const app = minimalApp(work, 'Anbot-flags', 'flags')
  await signMacApp({ app, identity: name, keychain })
  // codesign writes its details to stderr, whatever verbosity or stream it is asked for.
  const shown = spawnSync('codesign', ['-dv', '--verbose=4', app], { encoding: 'utf8' }).stderr
  // The project certificate has no Team ID: a hardened runtime would make dyld refuse the
  // nested code, and a timestamp would make every build depend on Apple's server.
  assert.doesNotMatch(shown, /flags=[^\n]*runtime/u)
  assert.doesNotMatch(shown, /Timestamp=/u)
  // The main executable allows its libraries, which is what a self-signed bundle needs. This Mac's
  // codesign prints no entitlements for a signature it cannot chained to a certificate, so the
  // entitlement file the signer used is what the check reads.
  const used = execFileSync('codesign', ['-d', '-r-', app], { encoding: 'utf8' })
  assert.match(used, /certificate root = H"/u)
  const main = readFileSync(MAIN_ENTITLEMENTS, 'utf8')
  assert.match(main, /disable-library-validation/u)
  assert.match(main, /allow-jit/u)
  assert.match(readFileSync(CHILD_ENTITLEMENTS, 'utf8'), /com\.apple\.security\.inherit/u)
})

test('a signed app loads a dylib it ships with', { skip: process.platform !== 'darwin' }, async (t) => {
  // What the hardened runtime would break: a self-signed bundle has no Team ID, so dyld refuses
  // the nested library when the runtime is on. This runs the real shape: a binary, a dylib it
  // dlopens, signed by signMacApp.
  const work = mkdtempSync(join(tmpdir(), 'anbot-sign-load-'))
  const keychain = join(work, 'signing.keychain-db')
  t.after(() => { removeKeychain(keychain); rmSync(work, { recursive: true, force: true }) })
  const made = spawnSync(process.execPath, [certificateScript, '--dir', join(work, 'cert')], {
    encoding: 'utf8', env: { ...process.env, MAC_SIGN_P12_PASSWORD: 'cert-password' },
  })
  assert.equal(made.status, 0, made.stderr)
  const name = importCertificate({ p12Path: join(work, 'cert', 'anbot-mac-sign.p12'), password: 'cert-password', keychain, keychainPassword: 'anbot-test-keychain' })

  const c = `
#include <dlfcn.h>
#include <stdio.h>
int main(int argc, char **argv) {
  void *lib = dlopen(argv[1], RTLD_NOW);
  if (lib == NULL) { printf("dlopen failed: %s\\n", dlerror()); return 3; }
  int (*answer)(void) = (int (*)(void))dlsym(lib, "answer");
  if (answer == NULL) { printf("dlsym failed\\n"); return 4; }
  printf("answer=%d\\n", answer());
  return answer() == 42 ? 0 : 5;
}`
  const lib = `int answer(void) { return 42; }`
  writeFileSync(join(work, 'main.c'), c)
  writeFileSync(join(work, 'lib.c'), lib)
  assert.equal(spawnSync('clang', ['-dynamiclib', '-o', join(work, 'libanswer.dylib'), join(work, 'lib.c')]).status, 0)
  assert.equal(spawnSync('clang', ['-o', join(work, 'loader'), join(work, 'main.c')]).status, 0)

  const app = join(work, 'Anbot-load.app')
  mkdirSync(join(app, 'Contents', 'MacOS'), { recursive: true })
  mkdirSync(join(app, 'Contents', 'Frameworks'), { recursive: true })
  writeFileSync(join(app, 'Contents', 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>io.github.rml4791lol-lang.anbot</string>
<key>CFBundleExecutable</key><string>Anbot</string>
<key>CFBundlePackageType</key><string>APPL</string>
</dict></plist>`)
  copyFileSync(join(work, 'loader'), join(app, 'Contents', 'MacOS', 'Anbot'))
  copyFileSync(join(work, 'libanswer.dylib'), join(app, 'Contents', 'Frameworks', 'libanswer.dylib'))
  await signMacApp({ app, identity: name, keychain })
  const ran = spawnSync(join(app, 'Contents', 'MacOS', 'Anbot'), [join(app, 'Contents', 'Frameworks', 'libanswer.dylib')], { encoding: 'utf8' })
  assert.equal(ran.status, 0, `${ran.stdout}${ran.stderr}`)
  assert.match(ran.stdout, /answer=42/u)
})

test('signIgnore from the packager config keeps a nested bundle as it is', { skip: process.platform !== 'darwin' }, async (t) => {
  // mac.signIgnore used to be read by electron-builder's signer; with that off, the hook has to
  // read it. A nested bundle named there keeps its own signature, and one not named is signed.
  const work = mkdtempSync(join(tmpdir(), 'anbot-sign-ignore-'))
  const keychain = join(work, 'signing.keychain-db')
  t.after(() => { removeKeychain(keychain); rmSync(work, { recursive: true, force: true }) })
  const made = spawnSync(process.execPath, [certificateScript, '--dir', join(work, 'cert')], {
    encoding: 'utf8', env: { ...process.env, MAC_SIGN_P12_PASSWORD: 'cert-password' },
  })
  assert.equal(made.status, 0, made.stderr)
  const name = importCertificate({ p12Path: join(work, 'cert', 'anbot-mac-sign.p12'), password: 'cert-password', keychain, keychainPassword: 'anbot-test-keychain' })

  const app = minimalApp(work, 'Anbot-ignore', 'ignore')
  const kept = join(app, 'Contents', 'Frameworks', 'Kept Helper.app')
  mkdirSync(join(kept, 'Contents', 'MacOS'), { recursive: true })
  writeFileSync(join(kept, 'Contents', 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>test.kept.helper</string><key>CFBundleExecutable</key><string>Helper</string></dict></plist>`)
  writeFileSync(join(kept, 'Contents', 'MacOS', 'Helper'), '#!/bin/sh\n', { mode: 0o755 })
  execFileSync('codesign', ['--force', '--sign', '-', kept])
  const before = spawnSync('codesign', ['-d', '-r-', kept], { encoding: 'utf8' }).stdout

  await signMacApp({ app, identity: name, keychain, signIgnore: ['Kept Helper\\.app'] })
  const after = spawnSync('codesign', ['-d', '-r-', kept], { encoding: 'utf8' }).stdout
  assert.equal(after, before, 'the nested bundle keeps the signature it had')
  assert.match(after, /cdhash/u, 'it is still the ad-hoc signature from before')
})

test('the check refuses a build that carries the hardened runtime', { skip: process.platform !== 'darwin' }, async (t) => {
  // The check is what stops a bad signing shape from being published, so it must see the flags.
  // `codesign -dv` prints them on stderr; read the wrong stream and the check passes everything.
  const work = mkdtempSync(join(tmpdir(), 'anbot-sign-reject-'))
  const keychain = join(work, 'signing.keychain-db')
  t.after(() => { removeKeychain(keychain); rmSync(work, { recursive: true, force: true }) })
  const made = spawnSync(process.execPath, [certificateScript, '--dir', join(work, 'cert')], {
    encoding: 'utf8', env: { ...process.env, MAC_SIGN_P12_PASSWORD: 'cert-password' },
  })
  assert.equal(made.status, 0, made.stderr)
  const name = importCertificate({ p12Path: join(work, 'cert', 'anbot-mac-sign.p12'), password: 'cert-password', keychain, keychainPassword: 'anbot-test-keychain' })
  const app = minimalApp(work, 'Anbot-runtime', 'runtime')

  // The shape the hook used to make: osx-sign's defaults, hardened runtime on, no timestamp so
  // the test needs no network.
  const { signAsync } = await import('@electron/osx-sign')
  // osx-sign passes the keychain to codesign too; the identity is only found when the keychain
  // is in the user's search list, as signMacApp does for its own call.
  await withKeychainInSearchList(keychain, () => signAsync({
    app, identity: name, identityValidation: false, keychain, platform: 'darwin', type: 'distribution',
    optionsForFile: () => ({ hardenedRuntime: true, timestamp: 'none', entitlements: MAIN_ENTITLEMENTS }),
  }))
  assert.throws(() => verifySignedApp(app, { certificate: true }), /hardened runtime/u)
})
