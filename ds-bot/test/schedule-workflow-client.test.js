import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// The scheduled-task list and its form, drawn with the real React and DOM. The form
// reads the Bot's definitions through the same endpoint the client uses.
const PLUGIN = dirname(dirname(fileURLToPath(import.meta.url)))
const { JSDOM } = createRequire(join(process.env.DSH_HARNESS ?? join(PLUGIN, '..', 'deepseek-harness'), 'package.json'))('jsdom')
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/', pretendToBeVisual: true })
globalThis.window = dom.window
globalThis.document = dom.window.document
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true })
globalThis.requestAnimationFrame = dom.window.requestAnimationFrame?.bind(dom.window) ?? (() => 0)
globalThis.cancelAnimationFrame = dom.window.cancelAnimationFrame?.bind(dom.window) ?? (() => {})
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const routes = new Map()
const asked = []
globalThis.fetch = async (route, init) => {
  const { endpoint, payload } = JSON.parse(init.body)
  asked.push({ endpoint, payload })
  const out = routes.has(endpoint) ? await routes.get(endpoint)(payload) : { ok: true, value: null }
  return { ok: true, json: async () => out }
}

const { createElement: h, act } = await import('react')
const { createRoot } = await import('react-dom/client')
const { SchedulesPage } = await import('../src/features/schedules/client/schedules.js')

async function mount(element) {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  await act(async () => { root.render(element) })
  return {
    container,
    $: selector => container.querySelector(selector),
    $$: selector => [...container.querySelectorAll(selector)],
    render: next => act(async () => { root.render(next) }),
    unmount: () => act(async () => { root.unmount(); container.remove() }),
  }
}
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
const textOf = node => node.textContent.replace(/\s+/g, ' ').trim()
const setInput = (node, value) => {
  const proto = node.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype
    : node.tagName === 'SELECT' ? window.HTMLSelectElement.prototype : window.HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(node, value)
  node.dispatchEvent(new window.Event(node.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
}

const platform = { id: 'bot', name: 'Chief', sessionId: 'chat', avatar: { shape: 'anbot' } }
const roster = () => ({
  bots: [platform],
  rooms: [],
  byId: { bot: platform },
  roomsById: {},
})
const emptyView = { available: true, canPause: true, tasks: [] }

test('the task list names the workflow a task starts and the input it uses', async (t) => {
  const task = {
    id: 't1', botId: 'bot', sessionId: 'chat', title: 'Nightly', prompt: 'Run the survey',
    status: 'active', kind: 'daily', time: '09:00', scheduledAt: '2099-01-01T09:00:00Z', state: 'scheduled',
    workflow: { name: 'Nightly survey', args: { topics: ['beta'] } },
  }
  const view = await mount(h(SchedulesPage, {
    roster: roster(), actions: { schedules: async () => ({ ...emptyView, tasks: [task] }), openSettings: () => {} },
    start: 'bot:bot',
  }))
  t.after(view.unmount)
  await settle()
  assert.deepEqual(view.$('.bt-task-title') ? textOf(view.$('.bt-task-title')) : null, 'Nightly')
  const hints = view.$$('.bt-task .bt-set-hint').map(textOf)
  assert.ok(hints.some(line => line === 'Workflow: Nightly survey · Parameters: topics=["beta"]'), hints.join(' | '))
})

test('the form lists the Bot’s workflows, fills their declared parameters and sends the binding', async (t) => {
  const defs = [
    { id: 'survey', name: 'Nightly survey', description: 'Read the notes', source: 'product', preset: 'research', params: { topics: { type: 'array', default: ['alpha'] } } },
    { id: 'report', name: 'Weekly report', description: '', source: 'global' },
  ]
  routes.set('workflow-definitions', payload => ({ ok: true, value: payload?.botId === 'bot' ? defs : [] }))
  t.after(() => { routes.delete('workflow-definitions') })
  const created = []
  const actions = {
    schedules: async () => emptyView,
    scheduleCreate: async (payload) => { created.push(payload); return emptyView },
    openSettings: () => {},
  }
  const view = await mount(h(SchedulesPage, { roster: roster(), actions, start: 'bot' }))
  t.after(view.unmount)
  await settle()
  const select = view.$('select[aria-label="Workflow"]')
  assert.ok(select, 'no workflow select')
  assert.deepEqual([...select.options].map(option => option.textContent), ['None', 'Nightly survey · Product', 'Weekly report · Global'])
  setInput(select, 'product:research:survey')
  await settle()
  const topics = view.$('textarea[aria-label="topics"]')
  assert.equal(topics.value, '["alpha"]')
  setInput(topics, '["beta"]')
  const title = view.$$('.bt-bs-input').find(node => node.tagName === 'INPUT' && node.getAttribute('maxlength') === '120')
  const prompt = view.$('textarea.bt-bs-area:not([aria-label])')
  setInput(title, 'Nightly')
  setInput(prompt, 'Run the survey')
  // A daily task whose first run is within the hour asks for a second click before it
  // creates anything, so this test's time of day is hours away from now.
  const hours = (new Date().getHours() + 5) % 24
  setInput(view.$('input[aria-label="Time"]'), `${String(hours).padStart(2, '0')}:00`)
  await settle()
  assert.equal(title.value, 'Nightly')
  assert.equal(prompt.value, 'Run the survey')
  const submit = [...view.$$('.bt-task-foot button')].find(node => node.type === 'submit')
  assert.equal(submit.disabled, false, 'the submit button stayed disabled')
  await act(async () => { submit.click() })
  await settle()
  const call = created.at(-1)
  assert.ok(call, 'the form did not create a task')
  assert.deepEqual(call.workflow, {
    name: 'Nightly survey', id: 'survey', source: 'product', preset: 'research', args: { topics: ['beta'] },
  })
})
