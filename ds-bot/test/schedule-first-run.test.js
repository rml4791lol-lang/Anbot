import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// The create form of a scheduled task, drawn with the real React and DOM: what it says
// about the first run, and what one click does when that run is very soon.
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
globalThis.fetch = async (route, init) => {
  const { endpoint, payload } = JSON.parse(init.body)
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
    unmount: () => act(async () => { root.unmount(); container.remove() }),
  }
}
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
const textOf = node => node.textContent.replace(/\s+/g, ' ').trim()
const setInput = async (node, value) => {
  const proto = node.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype
    : node.tagName === 'SELECT' ? window.HTMLSelectElement.prototype : window.HTMLInputElement.prototype
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(node, value)
    node.dispatchEvent(new window.Event(node.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
  })
}

const platform = { id: 'bot', name: 'Chief', sessionId: 'chat', avatar: { shape: 'anbot' } }
const roster = () => ({ bots: [platform], rooms: [], byId: { bot: platform }, roomsById: {} })
const emptyView = { available: true, canPause: true, tasks: [] }

// The value a date and time input takes: local time, to the minute.
const stamp = (date) => {
  const pad = number => String(number).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}
const inMinutes = (count) => { const date = new Date(Date.now() + count * 60_000); date.setSeconds(0, 0); return date }

// The form, with a name and a task to do, and the kind of timing the test needs.
async function form(t, { at } = {}) {
  const created = []
  const actions = {
    schedules: async () => emptyView,
    scheduleCreate: async (payload) => { created.push(payload); return emptyView },
    openSettings: () => {},
  }
  const view = await mount(h(SchedulesPage, { roster: roster(), actions, start: 'bot' }))
  t.after(view.unmount)
  await settle()
  const title = view.$$('.bt-bs-input').find(node => node.tagName === 'INPUT' && node.getAttribute('maxlength') === '120')
  const prompt = view.$('textarea.bt-bs-area:not([aria-label])')
  await setInput(title, 'Briefing')
  await setInput(prompt, 'Sum up the day')
  await settle()
  if (at !== undefined) {
    const once = [...view.$$('.bt-task-form button')].find(node => textOf(node) === 'Once')
    await act(async () => { once.click() })
    await settle()
    await setInput(view.$('input[aria-label="Date and time"]'), stamp(at))
    await settle()
  }
  const submit = () => [...view.$$('.bt-task-foot button')].find(node => node.type === 'submit')
  const click = async () => { await act(async () => { submit().click() }); await settle() }
  const firstRun = () => {
    const line = view.$('.bt-task-firstrun')
    return line === null ? null : textOf(line)
  }
  return { view, created, submit, click, firstRun }
}

test('the form says when the task first runs, for every kind of timing', async (t) => {
  const { view, created, firstRun } = await form(t)
  // Every day at 09:00: the next time of day is still ahead.
  const daily = firstRun()
  assert.ok(daily !== null, 'the form did not say when the task first runs')
  assert.match(daily, /^First run: /)
  // Once, an hour and a half from now.
  const once = [...view.$$('.bt-task-form button')].find(node => textOf(node) === 'Once')
  await act(async () => { once.click() })
  await settle()
  await setInput(view.$('input[aria-label="Date and time"]'), stamp(inMinutes(90)))
  await settle()
  assert.match(firstRun(), /^First run: /)
  // Every week, on Monday.
  const weekly = [...view.$$('.bt-task-form button')].find(node => textOf(node) === 'Every week')
  await act(async () => { weekly.click() })
  await settle()
  assert.match(firstRun(), /^First run: /)
  // Repeat, every two hours.
  const repeat = [...view.$$('.bt-task-form button')].find(node => textOf(node) === 'Repeat')
  await act(async () => { repeat.click() })
  await settle()
  assert.match(firstRun(), /^First run: /)
  assert.equal(created.length, 0)
})

test('a task that starts very soon waits for a second click', async (t) => {
  const { created, click, firstRun } = await form(t, { at: inMinutes(10) })
  await click()
  assert.equal(created.length, 0, 'one click created the task')
  assert.match(firstRun(), /in \d+ minutes\. Click again to create\./)
  await click()
  assert.equal(created.length, 1, 'the second click did not create the task')
})

test('a task that starts later is created by the first click', async (t) => {
  const { created, click } = await form(t, { at: inMinutes(180) })
  await click()
  assert.equal(created.length, 1, 'the first click did not create the task')
})

test('a change to the form takes the confirmation back', async (t) => {
  const { view, created, click, firstRun } = await form(t, { at: inMinutes(10) })
  await click()
  assert.equal(created.length, 0)
  assert.match(firstRun(), /Click again to create/)
  await setInput(view.$('input[aria-label="Date and time"]'), stamp(inMinutes(20)))
  await settle()
  assert.doesNotMatch(firstRun() ?? '', /Click again to create/, 'the confirmation stayed after a change')
  await click()
  assert.equal(created.length, 0, 'the task was created without a second click')
  assert.match(firstRun(), /Click again to create/)
})

test('the confirmation goes away on its own after a few seconds', async (t) => {
  const { created, click, firstRun } = await form(t, { at: inMinutes(10) })
  await click()
  assert.match(firstRun(), /Click again to create/)
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 3200)) })
  await settle()
  assert.doesNotMatch(firstRun() ?? '', /Click again to create/, 'the confirmation stayed')
  assert.equal(created.length, 0)
})
