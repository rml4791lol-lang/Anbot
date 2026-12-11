// The swap script no longer deletes the stage once the open of the new build has returned: the
// new app does, at its first start, once its engine is up — the stage the journal names, beside
// the bundle it runs from — and the record goes with it (issue #36). The Electron parts are test
// doubles: no display, no DSH, no data of the user.
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'

import { beginUpdate, recordUpdateResult, updateJournalDir } from '../src/update-journal.mjs'
import { app, paths, state } from './helpers/fake-electron.mjs'
import { state as hostState } from './helpers/fake-host-process.mjs'
import { handOff, startApp, waitFor, window } from './helpers/app-harness.mjs'
import { installHooks } from './helpers/register.mjs'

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
// What the update left in the download folder, and a marker that names no stage: the stage is
// the journal's to name, and only the new app deletes what the journal names.
const leftovers = join(paths.userData, 'self-update')
mkdirSync(leftovers, { recursive: true })
writeFileSync(join(leftovers, 'installed.json'), JSON.stringify({ version: '0.2.2' }))

const dir = updateJournalDir(paths.userData)
beginUpdate({ dir, version: '0.2.2', via: 'swap' })
recordUpdateResult({ dir, outcome: 'installed', where })

test('the build the swap installed deletes the stage it names, and forgets the update', async () => {
  await startApp()
  await waitFor(() => window() !== undefined, 'open the window')
  await waitFor(() => state.tray !== undefined, 'build the tray')
  hostState.release()
  await handOff()
  await waitFor(() => !existsSync(stage), 'delete the stage the swap left')
  await waitFor(() => !existsSync(dir), 'forget the update')
  assert.equal(existsSync(leftovers), false, 'the download folder is gone')

  app.quit()
  await waitFor(() => state.tray.destroyed === true, 'leave')
})
