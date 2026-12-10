// The window's own Restart: it ends the app the way the tray's Quit ends it, and the app
// comes back only when that quit was confirmed.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { answerCard, handOff, startApp, waitFor, window, windowCards } from './helpers/app-harness.mjs'
import { state } from './helpers/fake-electron.mjs'
import { state as host } from './helpers/fake-host-process.mjs'
import { installHooks } from './helpers/register.mjs'

await installHooks()

// The page's bridge asks the app to end and come back, as the window's own Restart does.
const ask = async (channel) => {
  await waitFor(() => state.ipc.has(channel), 'take the request')
  const win = window()
  win.webContents.mainFrame.url = win.url
  return state.ipc.get(channel)({ sender: win.webContents, senderFrame: win.webContents.mainFrame })
}

test('the window asks to restart: nothing comes back until the quit is confirmed', async () => {
  await startApp({ packaged: false })
  await waitFor(() => window() !== undefined, 'create the team window')
  host.release()
  await handOff()
  host.activity = 'active'

  await ask('ds-bot:app-restart')
  await waitFor(() => windowCards().length > 0, 'ask before interrupting active work')
  answerCard(1)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(state.relaunches.length, 0, 'a refused quit restarts nothing')
  assert.equal(window().destroyed, false)

  await ask('ds-bot:app-restart')
  await waitFor(() => windowCards().length === 2, 'ask again')
  answerCard(0)
  await waitFor(() => window().destroyed, 'end the app after the confirmation')
  await waitFor(() => state.relaunches.length === 1, 'start the app again')
  assert.equal(host.stops, 1, 'the Host stops on the way out')
})
