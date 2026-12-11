// Two installs that fail start two engines: the About row's 「Restart to update」 can be clicked
// again while the first install is still stopping the Host, and a second failure while an engine
// is coming back would start a second Host beside it. One install runs at a time, and one engine
// comes back (issue #36). The Electron parts are test doubles: no display, no DSH, no data of
// the user.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { test } from 'node:test'

import { updateJournalDir } from '../src/update-journal.mjs'
import { app, paths, state } from './helpers/fake-electron.mjs'
import { hold, state as hostState } from './helpers/fake-host-process.mjs'
import { state as updaterState, updater } from './helpers/fake-updater.mjs'
import { answerCard, handOff, startApp, waitFor, window, windowCards } from './helpers/app-harness.mjs'
import { installHooks } from './helpers/register.mjs'

await installHooks()

// Exercise the Windows installer on every runner: its quit-and-install is the one that can fail
// while the window is still open.
Object.defineProperty(process, 'platform', { value: 'win32' })

const dir = updateJournalDir(paths.userData)

// How often the team window has loaded an engine's launch URL.
const engineLoads = (win) => win.loaded.filter(url => url.startsWith('http://127.0.0.1:')).length

const winEvent = (win) => {
  win.webContents.mainFrame.url = win.url
  return { sender: win.webContents, senderFrame: win.webContents.mainFrame }
}

test('two clicks on Restart to update run one install and bring one engine back', async () => {
  await startApp()
  await waitFor(() => window() !== undefined, 'open the window')
  await waitFor(() => state.tray !== undefined, 'build the tray')
  const win = window()
  hostState.release()
  await handOff()
  // The installer refuses to start, as it does when its file is gone.
  updater.quitAndInstall = (...args) => { updaterState.quitAndInstall.push(args); throw new Error('the installer could not start') }
  updater.emit('update-downloaded', { version: '9.9.8' })
  await waitFor(() => windowCards().length === 1, 'ask whether to restart now')

  // The About row's 「Restart to update」 twice: the second click comes while the first is still
  // stopping the Host.
  const install = state.ipc.get('anbot:app-update-install')
  await Promise.all([install(winEvent(win)), install(winEvent(win))])
  await waitFor(() => hostState.starts >= 2, 'start the engine again')
  await waitFor(() => windowCards().length === 2, 'tell that the install failed')
  assert.equal(updaterState.quitAndInstall.length, 1, 'the installer was asked once')
  assert.equal(hostState.starts, 2, 'one engine came back, not two')
  assert.equal(hostState.stops, 1, 'the engine that was stopped for the install is the only one')
  assert.equal(engineLoads(win), 2, 'the team window loaded the engine that came back')

  // The page closes the restart card when the newer card takes its place, and the answer to the
  // failure card ends the record.
  state.ipc.get('anbot:app-card-answer')(winEvent(win), windowCards(win)[0].id, -1)
  answerCard(2, win)
  await waitFor(() => existsSync(dir) === false, 'clear the record once told')
})

test('a second failed install while the engine is coming back starts no second engine', async () => {
  const win = window()
  const engines = hostState.starts
  const asked = updaterState.quitAndInstall.length
  const loads = engineLoads(win)
  // The engine that comes back now waits for the test.
  hold()
  updater.emit('update-downloaded', { version: '9.9.8' })
  await state.ipc.get('anbot:app-update-install')(winEvent(win))
  await waitFor(() => hostState.starts === engines + 1, 'start the engine again')
  // The About row offers the update again while that engine is still coming back: the install
  // fails a second time.
  updater.emit('update-downloaded', { version: '9.9.8' })
  await state.ipc.get('anbot:app-update-install')(winEvent(win))
  await waitFor(() => updaterState.quitAndInstall.length === asked + 2, 'ask the installer again')
  hostState.release()
  await waitFor(() => engineLoads(win) > loads, 'load the team view against the engine that came back')
  assert.equal(hostState.starts, engines + 1, 'the second failure brought no second engine')
})

test('the app ends, and every Host it started was stopped', async () => {
  let left = false
  app.once('will-quit', () => { left = true })
  app.quit()
  await waitFor(() => left, 'leave')
  assert.equal(hostState.stops, hostState.starts, 'no Host is left running that the app cannot stop')
})
