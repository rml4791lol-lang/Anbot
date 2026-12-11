// An install that fails on the failure page leaves the engine stopped: the start had already
// failed, so there is no engine for the install to bring back, and the page's banner says what
// the install did. 〔重试〕 on that page then starts the engine again (issue #36). The Electron
// parts are test doubles: no display, no DSH, no data of the user.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { test } from 'node:test'

import { updateJournalDir } from '../src/update-journal.mjs'
import { app, paths, state } from './helpers/fake-electron.mjs'
import { state as hostState } from './helpers/fake-host-process.mjs'
import { state as updaterState, updater } from './helpers/fake-updater.mjs'
import { startAct, startApp, startState, waitFor, window } from './helpers/app-harness.mjs'
import { installHooks } from './helpers/register.mjs'

await installHooks()

// Exercise the Windows installer on every runner: its quit-and-install is the one that can fail
// while the window is still open.
Object.defineProperty(process, 'platform', { value: 'win32' })

const dir = updateJournalDir(paths.userData)

// How often the team window has loaded an engine's launch URL.
const engineLoads = (win) => win.loaded.filter(url => url.startsWith('http://127.0.0.1:')).length

test('an install that fails on the failure page leaves the engine stopped', async () => {
  // The check finds 9.9.9 and starts its download, which the test settles.
  const downloads = []
  updater.checkForUpdates = () => {
    updaterState.checks += 1
    const download = {}
    download.promise = new Promise((resolve, reject) => { Object.assign(download, { resolve, reject }) })
    downloads.push(download)
    return Promise.resolve({ isUpdateAvailable: true, updateInfo: { version: '9.9.9' }, downloadPromise: download.promise })
  }
  await startApp()
  await waitFor(() => updaterState.checks === 1, 'check for an update')

  // The Host does not start: the failure page, with the update on its banner.
  hostState.fail = true
  hostState.release()
  await waitFor(() => startState()?.view === 'failed', 'show the failure page')
  await waitFor(() => startState().update !== undefined, 'offer the update')

  // The installer refuses to start, and an engine would come up now if the app started one.
  hostState.fail = false
  updater.quitAndInstall = (...args) => { updaterState.quitAndInstall.push(args); throw new Error('the installer could not start') }
  downloads[0].resolve()
  await waitFor(() => startState().update?.state === 'installFailed', 'say that the install failed')
  await new Promise((resolve) => { setTimeout(resolve, 500) })

  assert.equal(hostState.starts, 1, 'no engine is started behind the failure page')
  assert.equal(engineLoads(window()), 0, 'the team window loads no engine')
  assert.equal(startState().view, 'failed', 'the failure page stays')
  assert.deepEqual(startState().update, { state: 'installFailed', version: '9.9.9', reason: 'installer' })
  assert.equal(updaterState.quitAndInstall.length, 1, 'the installer was asked once, and refused')
  assert.equal(existsSync(dir), true, 'the record stays for the next start')
})

test('〔重试〕 after the refused install starts the engine again', async () => {
  // What the test before leaves: the failure page, the install refused, no engine running. The
  // install waited for the Host's stop before it asked the installer, so that stop is over when
  // the retry starts a new one.
  assert.equal(startState().view, 'failed')
  assert.equal(hostState.stops, 1, 'the install stopped the Host that had failed to start')
  assert.equal(hostState.starts, 1, 'no engine was started behind the failure page')

  await startAct('retry')
  await waitFor(() => hostState.starts === 2, 'start the engine again')
  await waitFor(() => engineLoads(window()) === 1, 'load the engine in the team window')
  assert.equal(hostState.stops, 1, 'the Host the install stopped is not stopped again')
})

test('the app ends after the update', async () => {
  let left = false
  app.once('will-quit', () => { left = true })
  app.quit()
  await waitFor(() => left, 'leave')
})
