// A stage the new app cannot delete keeps the record: nothing is lost to a cleanup that failed,
// and the next start tries again (issue #36). The Electron parts are test doubles: no display,
// no DSH, no data of the user.
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'

import { beginUpdate, recordUpdateResult, updateJournalDir } from '../src/update-journal.mjs'
import { app, paths, state } from './helpers/fake-electron.mjs'
import { state as hostState } from './helpers/fake-host-process.mjs'
import { handOff, startApp, waitFor, window, windowCards } from './helpers/app-harness.mjs'
import { installHooks } from './helpers/register.mjs'

// A folder without permissions only stops a removal on macOS and Linux, and not for root.
const cannotLock = process.platform === 'win32' || process.getuid?.() === 0

await installHooks()

Object.defineProperty(process, 'platform', { value: 'darwin' })

// The bundle this app runs from, and the key a macOS build ships for its own updates.
const root = mkdtempSync(join(tmpdir(), 'anbot-update-stage-'))
const resources = join(root, 'resources')
const bundle = join(root, 'Applications', 'Anbot.app')
mkdirSync(resources, { recursive: true })
mkdirSync(join(bundle, 'Contents', 'MacOS'), { recursive: true })
const raw = generateKeyPairSync('ed25519').publicKey.export({ format: 'jwk' }).x
writeFileSync(join(resources, 'update-key.pub'), `${Buffer.from(raw, 'base64url').toString('base64')}\n`)
Object.defineProperty(process, 'resourcesPath', { value: resources, configurable: true })
Object.defineProperty(process, 'execPath', { value: join(bundle, 'Contents', 'MacOS', 'Anbot'), configurable: true })

// The stage the swap left beside the app: the old bundle, which only the new app deletes.
const where = '.anbot-update-Ab3_x9'
const stage = join(dirname(bundle), where)
mkdirSync(join(stage, 'previous.app'), { recursive: true })
writeFileSync(join(stage, 'previous.app', 'old.txt'), 'the old version')
// What the update left in the download folder, and the marker that names the stage.
const leftovers = join(paths.userData, 'self-update')
mkdirSync(leftovers, { recursive: true })
writeFileSync(join(leftovers, 'installed.json'), JSON.stringify({ version: '0.2.2', stage }))

const dir = updateJournalDir(paths.userData)
beginUpdate({ dir, version: '0.2.2', via: 'swap' })
recordUpdateResult({ dir, outcome: 'installed', where })
// A folder in the stage that nothing may read: the stage cannot be deleted while it is there.
const locked = join(stage, 'previous.app', 'locked')
mkdirSync(locked, { recursive: true })
writeFileSync(join(locked, 'file'), 'x')
chmodSync(locked, 0o000)
after(() => { chmodSync(locked, 0o700) })

test('a stage that cannot be deleted keeps the record for the next start', { skip: cannotLock && 'a folder without permissions stops a removal only on macOS and Linux, and not for root' }, async () => {
  await startApp()
  await waitFor(() => window() !== undefined, 'open the window')
  await waitFor(() => state.tray !== undefined, 'build the tray')
  hostState.release()
  await handOff()
  await waitFor(() => !existsSync(leftovers), 'clear the download folder of the update')
  await new Promise((resolve) => { setTimeout(resolve, 500) })
  assert.equal(existsSync(stage), true, 'the stage is still there')
  assert.equal(existsSync(join(stage, 'previous.app')), true, 'with the old app in it')
  assert.equal(existsSync(dir), true, 'the record stays until the stage is gone')
  assert.equal(windowCards().length, 0, 'the update took: there is nothing to tell')

  app.quit()
  await waitFor(() => state.tray.destroyed === true, 'leave')
})
