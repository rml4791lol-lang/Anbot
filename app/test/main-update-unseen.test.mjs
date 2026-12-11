// A card the page cannot show tells nobody: the record of the update that did not install stays,
// the card is put up again, and after the last try it waits for the next start (issue #36). The
// Electron parts are test doubles: no display, no DSH, no data of the user.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { test } from 'node:test'

import { beginUpdate, recordUpdateResult, updateJournalDir } from '../src/update-journal.mjs'
import { app, paths, state } from './helpers/fake-electron.mjs'
import { state as hostState } from './helpers/fake-host-process.mjs'
import { handOff, startApp, waitFor, window, windowCards } from './helpers/app-harness.mjs'
import { installHooks } from './helpers/register.mjs'

await installHooks()

Object.defineProperty(process, 'platform', { value: 'win32' })

const dir = updateJournalDir(paths.userData)
// The page goes away while the card is up, so the card cannot be shown.
const navigateAway = () => { window().webContents.emit('did-start-loading') }

test('a card the page cannot show leaves the record for the next start', async () => {
  beginUpdate({ dir, version: '9.9.9', via: 'swap' })
  recordUpdateResult({ dir, outcome: 'failed', reason: 'signature' })
  await startApp()
  await waitFor(() => window() !== undefined, 'open the window')
  await waitFor(() => state.tray !== undefined, 'build the tray')
  hostState.release()
  await handOff()

  await waitFor(() => windowCards().length === 1, 'tell about the update that did not install')
  navigateAway()
  assert.equal(existsSync(dir), true, 'nobody was told: the record stays')
  await waitFor(() => windowCards().length === 2, 'put the card up again')
  navigateAway()
  assert.equal(existsSync(dir), true, 'still nobody was told')
  await waitFor(() => windowCards().length === 3, 'put the card up a third time')
  navigateAway()
  // The tries are bounded: after the third the notice waits for the next start.
  await new Promise((resolve) => { setTimeout(resolve, 3000) })
  assert.equal(windowCards().length, 3, 'no fourth card')
  assert.equal(existsSync(dir), true, 'the record is left for the next start')

  app.quit()
  await waitFor(() => state.tray.destroyed === true, 'leave')
})
