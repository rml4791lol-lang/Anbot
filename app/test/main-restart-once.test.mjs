// 「Restart to update」 installs once. install() stops the Host and quits; the quit's own
// before-quit sees the Host gone and reached the updater a second time, which is the double swap.
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { app, state } from './helpers/fake-electron.mjs'
import { state as hostState } from './helpers/fake-host-process.mjs'
import { spawned } from './helpers/fake-child-process.mjs'
import { handOff, startApp, waitFor, window } from './helpers/app-harness.mjs'
import { installHooks } from './helpers/register.mjs'

await installHooks()

Object.defineProperty(process, 'platform', { value: 'darwin' })

const root = mkdtempSync(join(tmpdir(), 'ds-bot-restart-once-'))
const resources = join(root, 'resources')
const bundle = join(root, 'Applications', 'Anbot.app')
mkdirSync(join(bundle, 'Contents', 'MacOS'), { recursive: true })
mkdirSync(resources, { recursive: true })

const { publicKey, privateKey } = generateKeyPairSync('ed25519')
const raw = publicKey.export({ format: 'jwk' }).x
writeFileSync(join(resources, 'update-key.pub'), `${Buffer.from(raw, 'base64url').toString('base64')}\n`)
const zip = Buffer.from('a zip of the next version')
const signature = sign(null, Buffer.from(createHash('sha256').update(zip).digest('hex')), privateKey).toString('base64')
Object.defineProperty(process, 'resourcesPath', { value: resources, configurable: true })
Object.defineProperty(process, 'execPath', { value: join(bundle, 'Contents', 'MacOS', 'Anbot'), configurable: true })

const release = {
  tag_name: 'v9.9.9',
  draft: false,
  prerelease: false,
  assets: [
    { name: `Anbot-9.9.9-mac-${process.arch}.zip`, browser_download_url: 'https://example.test/Anbot-9.9.9.zip' },
    { name: `Anbot-9.9.9-mac-${process.arch}.zip.sig`, browser_download_url: 'https://example.test/Anbot-9.9.9.zip.sig' },
  ],
}
const feed = `data:application/json,${encodeURIComponent(JSON.stringify([release]))}`
const realFetch = globalThis.fetch
globalThis.fetch = async (url, options) => {
  const target = String(url)
  if (target === feed) return new Response(JSON.stringify([release]), { status: 200 })
  if (target.endsWith('.sig')) return new Response(signature, { status: 200 })
  if (target.endsWith('.zip')) return new Response(zip, { status: 200 })
  return realFetch(url, options)
}
process.env.DS_BOT_UPDATE_URL = feed

const winEvent = (win) => {
  win.webContents.mainFrame.url = win.url
  return { sender: win.webContents, senderFrame: win.webContents.mainFrame }
}

test('the restart button installs the downloaded update once', async () => {
  await startApp()
  await waitFor(() => window() !== undefined, 'open the window')
  await waitFor(() => state.tray !== undefined, 'build the tray')
  const win = window()
  hostState.release()
  await handOff()
  const event = winEvent(win)
  for (let tries = 0; tries < 600; tries += 1) {
    const seen = await state.ipc.get('ds-bot:app-update-state')(event)
    if (seen.phase === 'downloaded') break
    await new Promise(resolve => { setTimeout(resolve, 10) })
  }
  assert.equal((await state.ipc.get('ds-bot:app-update-state')(event)).phase, 'downloaded')
  assert.equal(spawned.length, 0)

  // The About row's 「Restart to update」: install(), which quits the app.
  await state.ipc.get('ds-bot:app-update-install')(event)
  await waitFor(() => spawned.length > 0, 'start the swap')
  await new Promise(resolve => { setTimeout(resolve, 150) })
  assert.equal(spawned.length, 1, 'one restart, one swap')
  assert.equal(hostState.stops, 1, 'the Host stops once')
})
