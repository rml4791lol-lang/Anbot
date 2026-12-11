// The boot card's 〔重试〕 while the start's own check is still running: a check that is still on
// swallows the one the click asks for, so the click would do nothing. It waits for the running
// check, then checks again (issue #36). The Electron parts are test doubles: no display, no DSH,
// no data of the user.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { test } from 'node:test'

import { beginUpdate, recordUpdateResult, updateJournalDir } from '../src/update-journal.mjs'
import { app, paths, state } from './helpers/fake-electron.mjs'
import { state as hostState } from './helpers/fake-host-process.mjs'
import { state as updaterState, updater } from './helpers/fake-updater.mjs'
import { answerCard, handOff, startApp, waitFor, window, windowCards } from './helpers/app-harness.mjs'
import { installHooks } from './helpers/register.mjs'

await installHooks()

Object.defineProperty(process, 'platform', { value: 'win32' })

const dir = updateJournalDir(paths.userData)
// The first check of the start hangs until the test lets it go, so that a check is on while the
// user reads the card.
let letGo
const hanging = new Promise((resolve) => { letGo = resolve })
updater.checkForUpdates = () => {
  updaterState.checks += 1
  return updaterState.checks === 1 ? hanging : Promise.resolve({ isUpdateAvailable: false, updateInfo: { version: '0.2.2' } })
}

test('the retry of the boot card checks again once the check of the start is over', async () => {
  beginUpdate({ dir, version: '9.9.9', via: 'swap' })
  recordUpdateResult({ dir, outcome: 'failed', reason: 'signature' })
  await startApp()
  await waitFor(() => window() !== undefined, 'open the window')
  await waitFor(() => state.tray !== undefined, 'build the tray')
  hostState.release()
  await handOff()

  await waitFor(() => windowCards().length === 1, 'tell about the update that did not install')
  assert.equal(updaterState.checks, 1, 'the check of the start is still on')
  answerCard(0)
  await waitFor(() => existsSync(dir) === false, 'clear the record once told')
  // The running check would swallow the one the click asks for.
  await new Promise((resolve) => { setTimeout(resolve, 300) })
  assert.equal(updaterState.checks, 1, 'no second check while the first is on')
  letGo({ isUpdateAvailable: false, updateInfo: { version: '0.2.2' } })
  await waitFor(() => updaterState.checks === 2, 'check again once the first is over')

  app.quit()
  await waitFor(() => state.tray.destroyed === true, 'leave')
})
