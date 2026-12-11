// An update that installs while the app is closed can fail with no window to show it. The next
// start reads what the attempt left and tells the user, on a card in the team window, with the
// old version still running and a way back (issue #36). The Electron parts are test doubles: no
// display, no DSH, no data of the user.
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

// Exercise the Windows installer on every runner; its quit-and-install is the one that can fail
// while the window is still open. The next-start notice reads the same journal on every platform.
Object.defineProperty(process, 'platform', { value: 'win32' })

// How often the team window has loaded an engine's launch URL.
const engineLoads = (win) => win.loaded.filter(url => url.startsWith('http://127.0.0.1:')).length

test('a start after a failed install says what happened, on the version that still runs', async () => {
  const dir = updateJournalDir(paths.userData)
  beginUpdate({ dir, version: '9.9.9', via: 'swap' })
  recordUpdateResult({ dir, outcome: 'failed', reason: 'signature' })
  await startApp()
  await waitFor(() => window() !== undefined, 'open the window')
  await waitFor(() => state.tray !== undefined, 'build the tray')
  hostState.release()
  await handOff()

  await waitFor(() => windowCards().length === 1, 'tell about the update that did not install')
  const card = windowCards()[0]
  assert.match(card.message, /The last update to 9\.9\.9 did not finish/u)
  assert.match(card.detail, /signature check/u, 'the reason is on the card')
  assert.match(card.detail, /0\.2\.2/u, 'the version still running is named')
  assert.equal(card.detail, 'The new version did not pass its signature check. Anbot still runs 0.2.2. Check again, or download the installer by hand.', 'two sentences, with a space between')
  assert.equal(card.buttons.length, 3)
  assert.equal(card.buttons[0].label, 'Try again')
  assert.equal(card.buttons[1].label, 'Download manually')
  assert.equal(card.cancel, 2, 'the last button is the way out')
  // 「手动下载」 opens the release page of the version that still runs: the way back to it.
  answerCard(1)
  await waitFor(() => (state.opened ?? []).length === 1, 'open the release page')
  assert.deepEqual(state.opened, ['https://github.com/rml4791lol-lang/Anbot/releases/tag/v0.2.2'])
  // Shown once: the record is gone, so the next start has nothing to repeat.
  assert.equal(existsSync(dir), false)
})

test('an install that fails while the window is open is told at once', async () => {
  const win = window()
  // The installer is there in electron-updater's answer but refuses to start: the click on
  // 「立即重启」 must not end in nothing, and the app must stay open on the old version.
  updater.quitAndInstall = (...args) => { updaterState.quitAndInstall.push(args); throw new Error('the installer could not start') }
  updater.emit('update-downloaded', { version: '9.9.8' })
  await waitFor(() => windowCards().length === 2, 'ask whether to restart now')
  answerCard(0, win)
  // The Host was stopped for the installer: a new engine starts, and the team window loads
  // against it, before the card says that the app goes on.
  await waitFor(() => hostState.starts === 2, 'start the engine again')
  await waitFor(() => engineLoads(win) === 2, 'load the team view against the new engine')
  await waitFor(() => windowCards().length === 3, 'tell that the install failed')
  const card = windowCards().at(-1)
  assert.match(card.message, /The update to 9\.9\.8 did not finish/u)
  assert.match(card.detail, /installer did not finish/u, 'the step it failed at is named')
  assert.match(card.detail, /installer did not finish\. Anbot still runs 0\.2\.2\./u, 'two sentences, with a space between')
  assert.equal(updaterState.quitAndInstall.length, 1, 'the installer was asked once, and refused')
  assert.equal(hostState.stops, 1, 'the engine that was stopped for the install is the only one')
  // The attempt is on record while the card waits; the answer ends it.
  assert.equal(existsSync(updateJournalDir(paths.userData)), true)
  answerCard(2, win)
  await waitFor(() => existsSync(updateJournalDir(paths.userData)) === false, 'clear the record once told')
})

test('an installer electron-updater reports as an error is told the same way', async () => {
  const win = window()
  // electron-updater's quitAndInstall does not throw when its install step cannot start: it
  // emits `error`, returns, and does not ask the app to quit. That is the case here (the double
  // emits at once, as electron-updater does when it has no installer file). The app must not be
  // left with its engine stopped and nothing said.
  updater.quitAndInstall = () => { updater.emit('error', new Error('the installer could not start')) }
  updater.emit('update-downloaded', { version: '9.9.7' })
  await waitFor(() => windowCards().length === 4, 'ask whether to restart now')
  answerCard(0, win)
  await waitFor(() => hostState.starts === 3, 'start the engine again')
  await waitFor(() => windowCards().length === 5, 'tell that the install failed')
  const card = windowCards().at(-1)
  assert.match(card.message, /The update to 9\.9\.7 did not finish/u)
  assert.match(card.detail, /installer did not finish/u, 'the step it failed at is named')
  answerCard(2, win)
  await waitFor(() => existsSync(updateJournalDir(paths.userData)) === false, 'clear the record once told')
})

test('the app ends after the update', async () => {
  let left = false
  app.once('will-quit', () => { left = true })
  app.quit()
  await waitFor(() => left, 'leave')
})
