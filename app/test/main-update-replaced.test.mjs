// A newer card takes the place of the update notice before the user has read it: the record
// stays, the notice is put up again once that card is gone, and a real answer ends it (issue
// #36). The Electron parts are test doubles: no display, no DSH, no data of the user.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { test } from 'node:test'

import { beginUpdate, recordUpdateResult, updateJournalDir } from '../src/update-journal.mjs'
import { app, paths, state } from './helpers/fake-electron.mjs'
import { state as hostState } from './helpers/fake-host-process.mjs'
import { answerCard, handOff, startApp, waitFor, window, windowCards } from './helpers/app-harness.mjs'
import { installHooks } from './helpers/register.mjs'

await installHooks()

Object.defineProperty(process, 'platform', { value: 'win32' })

const dir = updateJournalDir(paths.userData)

test('a card another one replaces is put up again, and the record goes with the answer', async () => {
  beginUpdate({ dir, version: '9.9.9', via: 'swap' })
  recordUpdateResult({ dir, outcome: 'failed', reason: 'signature' })
  await startApp()
  await waitFor(() => window() !== undefined, 'open the window')
  await waitFor(() => state.tray !== undefined, 'build the tray')
  hostState.release()
  await handOff()

  await waitFor(() => windowCards().length === 1, 'tell about the update that did not install')
  // A newer card closes this one, as preload.cjs does when another question arrives.
  answerCard(-1)
  assert.equal(existsSync(dir), true, 'the user has not been told: the record stays')
  await waitFor(() => windowCards().length === 2, 'put the card up again')
  const card = windowCards().at(-1)
  assert.match(card.message, /The last update to 9\.9\.9 did not finish/u)
  assert.match(card.detail, /signature check/u)
  answerCard(2)
  await waitFor(() => existsSync(dir) === false, 'clear the record once told')

  app.quit()
  await waitFor(() => state.tray.destroyed === true, 'leave')
})
