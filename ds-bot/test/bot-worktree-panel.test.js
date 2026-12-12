// The worktree panel's own words: why a takeover is not offered, and which folder it watches.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const PLUGIN = dirname(dirname(fileURLToPath(import.meta.url)))
const { JSDOM } = createRequire(join(process.env.DSH_HARNESS ?? join(PLUGIN, '..', 'deepseek-harness'), 'package.json'))('jsdom')
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/', pretendToBeVisual: true })
globalThis.window = dom.window
globalThis.document = dom.window.document
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true })
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const { createElement: h, act } = await import('react')
const { createRoot } = await import('react-dom/client')
const { BotWorktree } = await import('../src/features/details/client/bot-worktree.js')

const VIEW = {
  status: 'observed',
  value: { sessionId: 'writer-1', root: '/repo/.worktrees/writer', revision: 'a1b2c3', state: 'session-ready' },
  owner: 'Writer',
  git: { branch: 'main', revision: 'a1b2c3', dirty: false },
  canTakeOver: true,
  savedFolder: '/repo/.worktrees/writer',
  sessionFolder: '/repo/.worktrees/writer',
  checkpoints: [],
  previews: [],
}

async function mount(view) {
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ ok: true, value: view }) })
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  await act(async () => {
    root.render(h(BotWorktree, { botId: 'writer', sessionId: 'writer-1', readOnly: false, openSession: () => {}, followRestore: async () => {} }))
  })
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
  return {
    text: () => container.textContent.replace(/\s+/g, ' ').trim(),
    button: () => container.querySelector('button'),
    unmount: () => act(async () => { root.unmount(); container.remove() }),
  }
}

test('the panel gives the host\'s reason when the takeover is not offered', async () => {
  const view = await mount({ ...VIEW, canTakeOver: false, takeoverReason: 'Workspace takeover is not ready for this local Agent.' })
  assert.match(view.text(), /Workspace takeover is not ready for this local Agent\./)
  assert.equal(view.text().includes('Takeover is unavailable for this local Agent.'), false)
  assert.equal(view.button().disabled, true)
  await view.unmount()
})

test('without a reason from the host the generic line stands', async () => {
  const view = await mount({ ...VIEW, canTakeOver: false })
  assert.match(view.text(), /Takeover is unavailable for this local Agent\./)
  await view.unmount()
})

test('a Session that runs outside the Bot\'s saved folder says so', async () => {
  const view = await mount({ ...VIEW, savedFolder: '/repo' })
  assert.match(view.text(), /This Session runs in \/repo\/\.worktrees\/writer, not in the Bot's saved folder \/repo\./)
  await view.unmount()
  const same = await mount(VIEW)
  assert.equal(same.text().includes('saved folder'), false)
  await same.unmount()
})
