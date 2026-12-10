// The window's own Restart while an update is downloaded: the swap brings the new build up,
// so the app must not start itself a second time.
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { state } from './helpers/fake-electron.mjs'
import { state as hostState } from './helpers/fake-host-process.mjs'
import { spawned } from './helpers/fake-child-process.mjs'
import { handOff, startApp, waitFor, window } from './helpers/app-harness.mjs'
import { installHooks } from './helpers/register.mjs'

await installHooks()

Object.defineProperty(process, 'platform', { value: 'darwin' })

const root = mkdtempSync(join(tmpdir(), 'ds-bot-restart-update-'))
const resources = join(root, 'resources')
mkdirSync(resources, { recursive: true })
const bundle = join(root, 'Applications', 'Anbot.app')
mkdirSync(join(bundle, 'Contents', 'MacOS'), { recursive: true })
Object.defineProperty(process, 'execPath', { value: join(bundle, 'Contents', 'MacOS', 'Anbot'), configurable: true })

// The key pair this build ships, and the zip it will download, signed the way a release signs it.
const { publicKey, privateKey } = generateKeyPairSync('ed25519')
const raw = publicKey.export({ format: 'jwk' }).x
writeFileSync(join(resources, 'update-key.pub'), `${Buffer.from(raw, 'base64url').toString('base64')}\n`)
const zip = Buffer.from('a zip of the next version')
const signature = sign(null, Buffer.from(createHash('sha256').update(zip).digest('hex')), privateKey).toString('base64')
Object.defineProperty(process, 'resourcesPath', { value: resources, configurable: true })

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

const downloaded = async (win) => {
  const event = winEvent(win)
  for (let tries = 0; tries < 600; tries += 1) {
    const seen = await state.ipc.get('ds-bot:app-update-state')(event)
    if (seen.phase === 'downloaded') return seen
    await new Promise(resolve => { setTimeout(resolve, 10) })
  }
  throw new Error('the update never downloaded')
}

// The page's bridge asks the app to end and come back, as the window's own Restart does.
const askRestart = async () => {
  await waitFor(() => state.ipc.has('ds-bot:app-restart'), 'take the request')
  return state.ipc.get('ds-bot:app-restart')(winEvent(window()))
}

test('a restart with a downloaded update leaves the new build to the swap', async () => {
  await startApp()
  await waitFor(() => window() !== undefined, 'open the window')
  hostState.release()
  await handOff()
  await downloaded(window())
  assert.equal(spawned.length, 0, 'nothing is swapped before the quit')

  await askRestart()
  await waitFor(() => spawned.length > 0, 'start the swap as the app quits')
  await new Promise(resolve => { setTimeout(resolve, 100) })
  assert.equal(spawned.length, 1, 'one quit, one swap')
  assert.equal(state.relaunches.length, 0, 'the swap opens the new build; a second start would race it')
})
