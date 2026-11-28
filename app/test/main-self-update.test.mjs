// A packaged macOS app that ships the update public key starts its own updater: the start path
// reads the key synchronously, before anything can await, and must not throw. The app runs from
// a bundle of the test's own, so that the updater has an Anbot.app to swap.
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { app, paths, state } from './helpers/fake-electron.mjs'
import { state as hostState } from './helpers/fake-host-process.mjs'
import { handOff, startApp, waitFor, window } from './helpers/app-harness.mjs'
import { installHooks } from './helpers/register.mjs'

await installHooks()

Object.defineProperty(process, 'platform', { value: 'darwin' })

const root = mkdtempSync(join(tmpdir(), 'ds-bot-self-update-start-'))
const resources = join(root, 'resources')
// The bundle this app runs from; its .app folder is where a swap would put the new one.
const bundle = join(root, 'Applications', 'Anbot.app')
const exe = join(bundle, 'Contents', 'MacOS', 'Anbot')
mkdirSync(resources, { recursive: true })
mkdirSync(join(bundle, 'Contents', 'MacOS'), { recursive: true })
const raw = generateKeyPairSync('ed25519').publicKey.export({ format: 'jwk' }).x
writeFileSync(join(resources, 'update-key.pub'), `${Buffer.from(raw, 'base64url').toString('base64')}\n`)
Object.defineProperty(process, 'resourcesPath', { value: resources, configurable: true })
Object.defineProperty(process, 'execPath', { value: exe, configurable: true })

// The feed the app checks, answered without the network: a release with this machine's zip.
const release = {
  tag_name: 'v9.9.9',
  draft: false,
  prerelease: false,
  assets: [{ name: `Anbot-9.9.9-mac-${process.arch}.zip`, browser_download_url: 'https://example.test/Anbot-9.9.9.zip' }],
}
process.env.DS_BOT_UPDATE_URL = `data:application/json,${encodeURIComponent(JSON.stringify([release]))}`

const winEvent = (win) => {
  win.webContents.mainFrame.url = win.url
  return { sender: win.webContents, senderFrame: win.webContents.mainFrame }
}

test('a packaged macOS start with the shipped key takes the self-updater', async () => {
  // Automatic checks are off, so the start never downloads the zip this feed offers.
  mkdirSync(paths.userData, { recursive: true })
  writeFileSync(join(paths.userData, 'update-prefs.json'), JSON.stringify({ autoUpdate: false }))
  await startApp()
  await waitFor(() => window() !== undefined, 'open the window')
  await waitFor(() => state.tray !== undefined, 'build the tray')
  const win = window()
  hostState.release()
  // Reaching the hand-off means the start did not throw on the update key.
  await handOff()
  const event = winEvent(win)
  assert.equal((await state.ipc.get('ds-bot:app-update-state')(event)).phase, 'idle', 'autoUpdate is off')

  await state.ipc.get('ds-bot:app-update-check')(event)
  let seen = await state.ipc.get('ds-bot:app-update-state')(event)
  for (let tries = 0; tries < 300 && seen.phase !== 'available'; tries += 1) {
    await new Promise(resolve => { setTimeout(resolve, 10) })
    seen = await state.ipc.get('ds-bot:app-update-state')(event)
  }
  assert.equal(seen.phase, 'available')
  assert.equal(seen.version, '9.9.9')
  // The release-page check would carry the release's page; the self-updater has the zip itself.
  assert.equal(seen.page, undefined)

  app.quit()
  await waitFor(() => state.tray.destroyed === true, 'take the tray away')
})
