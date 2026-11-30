// A macOS update replaces the app bundle and nothing else. Everything a user set inside Anbot —
// the places, the update preferences, the theme, the logs — and everything macOS recorded for it
// live outside the bundle, so a start after an update reads them as before. And because every
// build is signed with the same certificate, the designated requirement those permissions hang
// on does not change either.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { clearFinishedSelfUpdate, markInstalled, prepareSwap } from '../src/self-update.mjs'

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8')
const updater = read('../src/self-update.mjs')

test('the swap script writes only to the app bundle and the stage beside it', () => {
  const swap = updater.match(/const SWAP_SCRIPT = `([\s\S]*?)`\r?\n/u)[1]
  // Each writing command's paths are built from the plan's own variables.
  const writes = swap.split('\n').filter(line => /^\s*\/(bin\/(rm|mkdir|mv|chmod|chown)|usr\/bin\/(ditto|codesign|open))\b/u.test(line))
  assert.ok(writes.length >= 6, `expected the writes of the swap script, found ${writes.length}`)
  for (const line of writes) {
    for (const path of line.match(/"(?:\$(?:target|stage|old|new)[^"]*|\$zip|\$sha256)"/gu) ?? []) {
      assert.match(path, /^"\$(?:zip|target|stage|old|new)/u, line)
    }
  }
  // None of the user's data folders is ever named there.
  assert.doesNotMatch(swap, /Library|Application Support|\.dsh\b|preferences/iu)
})

test('a swapped-in build keeps every file of the user data directory as it was', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'anbot-update-keep-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const data = join(root, 'anbot-data')
  const appDir = join(root, 'Applications')
  mkdirSync(appDir, { recursive: true })
  const kept = {
    [join(data, 'locations.json')]: '{"dataDir":"~/anbot-data","workspace":"~/work"}',
    [join(data, 'update-prefs.json')]: '{"autoUpdate":false}',
    [join(data, 'start-frame.json')]: '{"themeSource":"dark"}',
    [join(data, 'profiles', 'default', 'settings.json')]: '{"model":"deepseek-v4.1-flash"}',
    [join(data, 'logs', 'main.log')]: 'a line from before the update\n',
  }
  for (const [file, body] of Object.entries(kept)) {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, body)
  }
  const before = readdirSync(data, { recursive: true }).sort()

  // The update downloads into its own folder and stages beside the app; the new build then finds
  // the marker of its own version and clears what the update left.
  const downloads = join(data, 'self-update')
  mkdirSync(downloads, { recursive: true })
  const zip = join(downloads, 'Anbot-0.0.4-mac-arm64.zip')
  writeFileSync(zip, 'zip')
  const target = join(appDir, 'Anbot.app')
  const { stage } = await prepareSwap({ dir: downloads, target, zip, sha256: 'a'.repeat(64) })
  await markInstalled({ dir: downloads, version: '0.0.4', stage })
  assert.equal(await clearFinishedSelfUpdate({ dir: downloads, version: '0.0.4', target }), true)
  assert.equal(existsSync(downloads), false)
  assert.equal(existsSync(stage), false)

  // Nothing of the user's data moved, changed or went missing.
  assert.deepEqual(readdirSync(data, { recursive: true }).sort(), before)
  for (const [file, body] of Object.entries(kept)) assert.equal(readFileSync(file, 'utf8'), body, file)
})

test('the updater takes its folders from the caller and never builds one of its own', () => {
  // No path of macOS or of the home directory is built inside the updater; main.mjs passes
  // userData in and nothing else.
  assert.doesNotMatch(updater, /Library\/Application Support|Library\/Preferences|\.dsh\b/iu)
  assert.doesNotMatch(updater, /homedir\(\)/u)
  const main = read('../src/main.mjs')
  const call = main.match(/watchSelfUpdate\(\{[\s\S]*?\n {2}\}\)/u)[0]
  assert.match(call, /dir: selfUpdateDir\(app\.getPath\('userData'\)\)/u)
  assert.doesNotMatch(call, /Library|homedir/iu)
  // The update preferences sit in userData beside the rest of the app's own state.
  assert.match(main, /const updatePrefsFile = \(\) => join\(app\.getPath\('userData'\), 'update-prefs\.json'\)/u)
})

test('ad-hoc signatures of two builds differ; that is what the certificate is for', { skip: process.platform !== 'darwin' }, (t) => {
  const root = mkdtempSync(join(tmpdir(), 'anbot-dr-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const requirement = (build) => {
    const app = join(root, `Anbot-${build}.app`)
    mkdirSync(join(app, 'Contents', 'MacOS'), { recursive: true })
    writeFileSync(join(app, 'Contents', 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>io.github.rml4791lol-lang.anbot</string><key>CFBundleExecutable</key><string>Anbot</string></dict></plist>`)
    writeFileSync(join(app, 'Contents', 'MacOS', 'Anbot'), `#!/bin/sh\necho ${build}\n`, { mode: 0o755 })
    execFileSync('codesign', ['--force', '--sign', '-', app])
    return execFileSync('codesign', ['-d', '-r-', app], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
      .match(/designated =>.*/u)[0]
  }
  assert.notEqual(requirement('one'), requirement('two'))
})

test('the certificate signing setup writes to no keychain the machine keeps', () => {
  // The script's own guarantee, restated where a change would be noticed: no trust setting, no
  // system keychain, no -A on the import.
  const setup = read('../scripts/setup-mac-signing.mjs')
  assert.doesNotMatch(setup, /add-trusted-cert|trust-settings-import|authorizationdb|System\.keychain/iu)
  assert.doesNotMatch(setup, /'\s*-A\s*'/u)
  const certificate = read('../scripts/make-signing-cert.mjs')
  assert.doesNotMatch(certificate, /add-trusted-cert|trust-settings-import/iu)
})

void fileURLToPath
