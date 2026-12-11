// A swap that could not put the old app back leaves it in the stage beside the app and nowhere
// else: the next start keeps that stage and names its folder on the card, without a path (issue
// #36). The Electron parts are test doubles: no display, no DSH, no data of the user.
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'

import { beginUpdate, recordUpdateResult, updateJournalDir } from '../src/update-journal.mjs'
import { app, paths, state } from './helpers/fake-electron.mjs'
import { state as hostState } from './helpers/fake-host-process.mjs'
import { answerCard, handOff, startApp, waitFor, window, windowCards } from './helpers/app-harness.mjs'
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
// What the update left in the download folder, and the marker that names the stage.
const leftovers = join(paths.userData, 'self-update')
mkdirSync(leftovers, { recursive: true })
writeFileSync(join(leftovers, 'installed.json'), JSON.stringify({ version: '0.2.2', stage }))

const dir = updateJournalDir(paths.userData)
beginUpdate({ dir, version: '9.9.9', via: 'swap' })
recordUpdateResult({ dir, outcome: 'failed', reason: 'restore', where })

test('a stage that holds the only old app is named on the card, and is never deleted', async () => {
  await startApp()
  await waitFor(() => window() !== undefined, 'open the window')
  await waitFor(() => state.tray !== undefined, 'build the tray')
  hostState.release()
  await handOff()

  await waitFor(() => windowCards().length === 1, 'tell about the update that did not install')
  const shown = windowCards()[0]
  assert.match(shown.message, /The last update to 9\.9\.9 did not finish/u)
  assert.match(shown.detail, /could not be put back/u)
  assert.match(shown.detail, /\.anbot-update-Ab3_x9/u, 'the folder that holds the old app is named')
  assert.match(shown.detail, /0\.2\.2/u)
  assert.equal(shown.detail.includes(root), false, 'no path of this machine is on the card')
  answerCard(2)
  await waitFor(() => existsSync(dir) === false, 'clear the record once told')
  assert.equal(existsSync(join(stage, 'previous.app', 'old.txt')), true, 'the stage is kept')

  app.quit()
  await waitFor(() => state.tray.destroyed === true, 'leave')
})
