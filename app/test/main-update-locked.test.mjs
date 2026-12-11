// A journal that cannot be removed is not a failed start and not an unhandled rejection: the
// start goes on, the card is told, and the record stays for the next start (issue #36). The
// Electron parts are test doubles: no display, no DSH, no data of the user.
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { beginUpdate, updateJournalDir } from '../src/update-journal.mjs'
import { app, paths, state } from './helpers/fake-electron.mjs'
import { state as hostState } from './helpers/fake-host-process.mjs'
import { updater } from './helpers/fake-updater.mjs'
import { answerCard, handOff, startApp, waitFor, window, windowCards } from './helpers/app-harness.mjs'
import { installHooks } from './helpers/register.mjs'

// A folder without permissions only stops a removal on macOS and Linux, and not for root.
const cannotLock = process.platform === 'win32' || process.getuid?.() === 0

await installHooks()

// Exercise the Windows installer on every runner: its quit-and-install is the one that can fail
// while the window is still open.
Object.defineProperty(process, 'platform', { value: 'win32' })

const dir = updateJournalDir(paths.userData)
// A folder inside the journal that nothing can read: with it in there the journal cannot be removed.
const locked = join(dir, 'locked')
const lock = () => { mkdirSync(join(locked, 'inner'), { recursive: true }); chmodSync(locked, 0o000) }

test('a journal that cannot be removed does not fail the start or the card', { skip: cannotLock && 'a folder without permissions stops a removal only on macOS and Linux, and not for root' }, async () => {
  const unhandled = []
  const note = (error) => { unhandled.push(error) }
  process.on('unhandledRejection', note)
  // The version that was to install is the one running: the start forgets the attempt, and cannot.
  beginUpdate({ dir, version: '0.2.2' })
  lock()
  await startApp()
  await waitFor(() => window() !== undefined, 'open the window')
  await waitFor(() => state.tray !== undefined, 'build the tray')
  hostState.release()
  await handOff()
  assert.equal(existsSync(dir), true, 'the journal is still there')

  // The card's own cleanup is no exception: an install that fails while the window is open is
  // told, and its record stays for the next start.
  const win = window()
  updater.quitAndInstall = () => { throw new Error('the installer could not start') }
  updater.emit('update-downloaded', { version: '9.9.8' })
  await waitFor(() => windowCards().length === 1, 'ask whether to restart now')
  answerCard(0, win)
  await waitFor(() => windowCards().length === 2, 'tell that the install failed')
  answerCard(2, win)
  await new Promise((resolve) => { setTimeout(resolve, 100) })
  assert.deepEqual(unhandled, [], 'nothing was left unhandled')
  assert.equal(existsSync(dir), true, 'the record of the failed install is still there')

  process.off('unhandledRejection', note)
  chmodSync(locked, 0o700)
  app.quit()
  await waitFor(() => state.tray.destroyed === true, 'leave')
})
