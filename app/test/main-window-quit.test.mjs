// The window's own way out: the Quit of Settings → About Anbot. It ends the app the way
// the tray's Quit ends it: the app asks before it interrupts work that is still running.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { answerCard, handOff, startApp, waitFor, window, windowCards } from './helpers/app-harness.mjs'
import { state } from './helpers/fake-electron.mjs'
import { state as host } from './helpers/fake-host-process.mjs'
import { installHooks } from './helpers/register.mjs'

await installHooks()

// The page's bridge asks the app to end, as the window's own Quit does.
const ask = async (channel) => {
  await waitFor(() => state.ipc.has(channel), 'take the request')
  const win = window()
  win.webContents.mainFrame.url = win.url
  return state.ipc.get(channel)({ sender: win.webContents, senderFrame: win.webContents.mainFrame })
}

test('the window asks to quit: the app asks about the work and ends only after the answer', async () => {
  await startApp({ packaged: false })
  await waitFor(() => window() !== undefined, 'create the team window')
  host.release()
  await handOff()
  host.activity = 'active'

  await ask('anbot:app-quit')
  await waitFor(() => windowCards().length > 0, 'ask before interrupting active work')
  assert.equal(answerCard(1).message, 'Work is still running. Quit Anbot and interrupt it?')
  assert.equal(host.stops, 0, 'the work goes on while the answer is missing')
  assert.equal(window().destroyed, false)

  await new Promise(resolve => setImmediate(resolve))
  await ask('anbot:app-quit')
  await waitFor(() => windowCards().length === 2, 'ask again')
  answerCard(0)
  await waitFor(() => window().destroyed, 'end the app after the confirmation')
  assert.equal(host.stops, 1, 'the Host stops on the way out')
})

// The window's bridge asks on the channels the app listens on: a name that differs on either
// side would pass every other test here.
test('the window asks on the channels the app listens on', () => {
  const src = new URL('../src/', import.meta.url)
  const preload = readFileSync(new URL('preload.cjs', src), 'utf8')
  const main = readFileSync(new URL('main.mjs', src), 'utf8')
  const asked = new Set([...preload.matchAll(/ipcRenderer\.invoke\('([^']+)'\)/gu)].map(match => match[1]))
  const handled = new Set([...main.matchAll(/ipcMain\.handle\(IPC\.(\w+)/gu)].map(match => match[1]))
  for (const [key, channel] of [['appQuit', 'anbot:app-quit'], ['appRestart', 'anbot:app-restart']]) {
    assert.ok(asked.has(channel), `the window's bridge asks on ${channel}`)
    assert.match(main, new RegExp(`\\b${key}: '${channel}'`, 'u'), `the app's table names ${channel} as ${key}`)
    assert.ok(handled.has(key), `the app handles ${key}`)
  }
})
