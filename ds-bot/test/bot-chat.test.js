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
const { BotCard } = await import('../src/features/ownership/client/bot-card.js')
const { BotChatOpener, BotDetailsButton, installBotPages } = await import('../src/features/ownership/client/bot-chat.js')

function sourceOf(initial) {
  let snapshot = initial
  const listeners = new Set()
  return {
    getSnapshot: () => snapshot,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    set(next) { snapshot = next; for (const listener of listeners) listener() },
  }
}

function fakeSlots() {
  const entries = []
  return {
    entries,
    register(options, component) {
      const token = { options, component }
      entries.push(token)
      return token
    },
    inject(name, callback) {
      const token = callback()
      return () => {
        const at = entries.indexOf(token)
        if (at >= 0) entries.splice(at, 1)
      }
    },
  }
}

const team = () => ({
  bots: [
    { id: 'anbot', name: 'Anbot', role: 'Chief', color: 'indigo' },
    { id: 'scout', name: 'Scout', role: 'Research', color: 'teal' },
    { id: 'painter', name: 'Painter', role: 'Design', color: 'rose' },
  ],
  mainBotIds: ['anbot'],
})

async function mount(element) {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  await act(async () => { root.render(element) })
  return {
    container,
    $: selector => container.querySelector(selector),
    rerender: element => act(async () => { root.render(element) }),
    unmount: () => act(async () => { root.unmount(); container.remove() }),
  }
}

test('a Bot registers its chat page and its card page, and a Bot that leaves takes both', () => {
  const slots = fakeSlots()
  const roster = sourceOf(team())
  const face = () => ({ actions: { openSession() {} }, hooks: { roster } })
  const stop = installBotPages(slots, roster, face)
  assert.deepEqual(slots.entries.map(entry => entry.options.key), [
    'bot:anbot', 'botcard:anbot', 'bot:scout', 'botcard:scout', 'bot:painter', 'botcard:painter',
  ])
  for (const entry of slots.entries) {
    const botId = entry.options.key.slice(entry.options.key.indexOf(':') + 1)
    assert.equal(entry.options.name, 'main')
    assert.equal(entry.options.inject().botId, botId)
    assert.equal(entry.component, entry.options.key.startsWith('botcard:') ? BotCard : BotChatOpener)
  }
  roster.set({ bots: [{ id: 'scout', name: 'Scout' }], mainBotIds: [] })
  assert.deepEqual(slots.entries.map(entry => entry.options.key), ['bot:scout', 'botcard:scout'])
  stop()
  assert.deepEqual(slots.entries, [])
})

test("a Bot's chat page opens that Bot's conversation once, however often it renders", async () => {
  const slots = fakeSlots()
  const roster = sourceOf(team())
  const opened = []
  const actions = { openSession: id => opened.push(id) }
  const stop = installBotPages(slots, roster, () => ({ actions, hooks: { roster } }))
  const page = slots.entries.find(entry => entry.options.key === 'bot:scout')
  assert.ok(page)
  const view = await mount(h(page.component, page.options.inject()))
  assert.deepEqual(opened, ['scout'])
  await view.rerender(h(page.component, page.options.inject()))
  assert.deepEqual(opened, ['scout'], 'a re-render must not open the chat a second time')
  await view.unmount()
  stop()
})

test('the details button opens the card of the Bot it belongs to', async () => {
  const opened = []
  const actions = { openBot: id => opened.push(id) }
  const view = await mount(h(BotDetailsButton, { botId: 'painter', actions }))
  const button = view.$('.bt-head-details')
  assert.ok(button)
  await act(async () => { button.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
  assert.deepEqual(opened, ['painter'])
  await view.unmount()
})
