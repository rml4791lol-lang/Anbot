import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const PLUGIN = dirname(dirname(fileURLToPath(import.meta.url)))
const { JSDOM } = createRequire(join(process.env.DSH_HARNESS ?? join(PLUGIN, '..', 'deepseek-harness'), 'package.json'))('jsdom')
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/', pretendToBeVisual: true })
globalThis.window = dom.window
globalThis.document = dom.window.document
globalThis.HTMLCanvasElement = dom.window.HTMLCanvasElement
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true })
globalThis.IS_REACT_ACT_ENVIRONMENT = true
globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
globalThis.requestAnimationFrame = dom.window.requestAnimationFrame.bind(dom.window)
globalThis.cancelAnimationFrame = dom.window.cancelAnimationFrame.bind(dom.window)
const originalContext = dom.window.HTMLCanvasElement.prototype.getContext
dom.window.HTMLCanvasElement.prototype.getContext = () => null

const fixture = JSON.parse(readFileSync(new URL('./fixtures/star-map/session-events.json', import.meta.url), 'utf8'))
const { createElement: h, act, useSyncExternalStore } = await import('react')
const { createRoot } = await import('react-dom/client')
const { StarPage, sessionEventsPayload } = await import('../src/features/star-map/client/star-page.js')

async function mount(element) {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  await act(async () => { root.render(element) })
  const view = {
    container,
    $: selector => container.querySelector(selector),
    $$: selector => [...container.querySelectorAll(selector)],
    click: node => act(async () => { node.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) }),
    unmount: () => act(async () => { root.unmount(); container.remove() }),
  }
  view.flush = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 40)) })
  view.waitFor = async predicate => {
    for (let pass = 0; pass < 40; pass += 1) {
      if (predicate()) return true
      await view.flush()
    }
    return predicate()
  }
  return view
}
const textOf = node => node.textContent.replace(/\s+/g, ' ').trim()
const subject = { sessionId: 'session-page', title: 'Page test' }
const hooks = {
  useStarMap: selector => selector(subject),
  useRoster: selector => selector({ prefs: {} }),
  useRegistry: selector => selector(0),
}

test('the session-events payload carries the cursor', () => {
  assert.deepEqual(sessionEventsPayload('s', 2000), { sessionId: 's', cursor: 2000 })
  assert.deepEqual(sessionEventsPayload('s', undefined), { sessionId: 's' })
})

test('a read failure shows one sentence and the retry reads again', async () => {
  const calls = []
  let failing = true
  const actions = {
    starMapBack: () => {},
    starSessionSource: () => undefined,
    starSessionEvents: async () => {
      calls.push('read')
      if (failing) throw new Error('read failed')
      return { events: fixture, hasMore: false, cursor: null }
    },
  }
  const view = await mount(h(StarPage, { ...hooks, actions }))
  assert.ok(await view.waitFor(() => view.$('.bt-star-error') !== null))
  assert.match(textOf(view.$('.bt-star-error')), /Could not read this session\. Try again\./)
  assert.equal(view.$('[data-retry]').textContent, 'Try again')
  failing = false
  await view.click(view.$('[data-retry]'))
  assert.ok(await view.waitFor(() => view.$('.bt-star-error') === null && /4 turns/.test(textOf(view.$('.bt-sm-sum')))))
  assert.equal(calls.length, 2)
  await view.unmount()
})

test('a session longer than the bound is read page by page and shows all of it', async () => {
  const long = []
  for (let n = 1; n <= 1100; n += 1) {
    long.push({ type: 'turn/start', seq: long.length, time: n, data: { turn: n } })
    long.push({ type: 'step/start', seq: long.length, time: n, data: { turn: n, step: 1 } })
  }
  const calls = []
  const actions = {
    starMapBack: () => {},
    starSessionSource: () => undefined,
    starSessionEvents: async (_sessionId, cursor = 0) => {
      calls.push(cursor)
      const start = Number(cursor) || 0
      const end = start + 2000
      return { events: long.slice(start, end), hasMore: end < long.length, cursor: end < long.length ? end : null }
    },
  }
  const view = await mount(h(StarPage, { ...hooks, actions }))
  assert.ok(await view.waitFor(() => /1100 turns/.test(textOf(view.$('.bt-sm-sum')))))
  assert.deepEqual(calls, [0, 2000])
  assert.match(textOf(view.$('.bt-sm-where')), /Turn 1100 · Step 1/)
  await view.unmount()
})

test('a theme change while the page is open reaches the canvas colours', async () => {
  const tokens = {
    '--bt-ink': 'rgb(10, 20, 30)', '--bt-ink-2': 'rgb(100, 110, 120)', '--bt-ink-3': 'rgb(150, 160, 170)',
    '--bt-main': 'rgb(250, 250, 250)', '--bt-line': 'rgb(220, 220, 220)', '--bt-accent': 'rgb(77, 107, 254)',
    '--bt-star': 'rgb(255, 152, 0)', '--bt-k-red': 'rgb(210, 31, 52)', '--bt-k-file': 'rgb(0, 0, 0)',
    '--bt-k-command': 'rgb(11, 143, 95)', '--bt-k-web': 'rgb(53, 101, 240)', '--bt-k-find': 'rgb(114, 80, 230)',
    '--bt-k-agent': 'rgb(194, 86, 10)', '--bt-k-plan': 'rgb(91, 100, 114)',
  }
  const resolveColor = value => (value.startsWith('var(--') ? tokens[value.slice(4, -1)] ?? 'rgb(0, 0, 0)' : value)
  globalThis.getComputedStyle = element => ({
    color: resolveColor(element?.style?.color ?? ''),
    fontFamily: 'sans-serif',
    getPropertyValue: name => (name === '--bt-font' ? 'sans-serif' : tokens[name] ?? ''),
  })
  const calls = []
  const gradient = { addColorStop() {} }
  const context = new Proxy({}, {
    get(target, property) {
      if (property === 'measureText') return text => ({ width: String(text).length * 7 })
      if (property === 'createRadialGradient' || property === 'createLinearGradient') return () => gradient
      if (!(property in target)) target[property] = () => {}
      return target[property]
    },
    set(target, property, value) { target[property] = value; calls.push([property, value]); return true },
  })
  dom.window.HTMLCanvasElement.prototype.getContext = () => context
  const roster = (() => {
    let value = { prefs: { theme: 'deepseek', accent: '' } }
    const listeners = new Set()
    return {
      getSnapshot: () => value,
      subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener) },
      set: (next) => { value = next; for (const listener of listeners) listener() },
    }
  })()
  const themedHooks = {
    ...hooks,
    useRoster: selector => useSyncExternalStore(roster.subscribe, () => selector(roster.getSnapshot())),
  }
  const actions = {
    starMapBack: () => {},
    starSessionSource: () => undefined,
    starSessionEvents: async () => ({ events: fixture, hasMore: false, cursor: null }),
  }
  const view = await mount(h(StarPage, { ...themedHooks, actions }))
  assert.ok(await view.waitFor(() => calls.some(([property, value]) => property === 'fillStyle' && value === 'rgb(0, 0, 0)')))
  tokens['--bt-k-file'] = 'rgb(9, 9, 9)'
  await act(async () => { roster.set({ prefs: { theme: 'mono', accent: '' } }) })
  assert.ok(await view.waitFor(() => calls.some(([property, value]) => property === 'fillStyle' && value === 'rgb(9, 9, 9)')))
  await view.unmount()
  dom.window.HTMLCanvasElement.prototype.getContext = originalContext
})
