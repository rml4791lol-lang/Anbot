import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { test } from 'node:test'
import { build } from 'esbuild'

// The plans page bundled once and rendered with a stateful stand-in React, so the load
// effect sets the view and the Upgrade button reports through the real notice action.
const { outputFiles } = await build({
  stdin: {
    contents: "export { PlanPanel, PLAN_PANEL_CSS } from './src/features/plan/client/plan-panel.js'",
    resolveDir: fileURLToPath(new URL('..', import.meta.url)),
  },
  bundle: true, format: 'cjs', platform: 'browser', write: false, logLevel: 'silent',
  external: ['react', 'react-dom', '@deepseek-ai/dsh-client-ui-primitives'],
})
let slots = []
let cursor = 0
let cleanups = []
const react = {
  createContext: (initial) => { const ctx = { value: initial }; ctx.Provider = ({ value, children }) => { ctx.value = value; return children }; return ctx },
  useContext: ctx => ctx.value,
  useCallback: fn => fn,
  useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
  createElement: (type, props, ...children) => ({ type, props: { ...props, children } }), Fragment: Symbol('Fragment'),
  useMemo: make => make(), useId: () => 'id',
  useState(initial) {
    const i = cursor++
    if (!(i in slots)) slots[i] = { value: typeof initial === 'function' ? initial() : initial }
    const slot = slots[i]
    return [slot.value, (next) => { slot.value = typeof next === 'function' ? next(slot.value) : next }]
  },
  useRef(initial) {
    const i = cursor++
    if (!(i in slots)) slots[i] = { value: { current: initial } }
    return slots[i].value
  },
  useEffect(effect) { cleanups.push(effect()) },
  useLayoutEffect(effect) { effect() },
}
const module = { exports: {} }
runInNewContext(outputFiles[0].text, {
  module, exports: module.exports, window: {}, document: { body: {}, activeElement: null },
  navigator: {}, console, setTimeout, clearTimeout, AbortController,
  require: name => (name === 'react' ? react : name === 'react-dom' ? { createPortal: node => node } : {}),
})
const { PlanPanel, PLAN_PANEL_CSS } = module.exports

const walk = (node, match, out = []) => {
  if (Array.isArray(node)) { node.forEach(child => walk(child, match, out)); return out }
  if (!node || typeof node !== 'object') return out
  if (match(node)) out.push(node)
  walk(node.props?.children, match, out)
  return out
}
const textOf = (node) => {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  return textOf(node.props?.children)
}
const classes = node => String(node?.props?.className ?? '').split(/\s+/).filter(Boolean)

const VIEW = {
  current: { id: 'free', since: 1700000000000 },
  plans: [{ id: 'free', name: 'Free' }, { id: 'basic', name: 'Basic' }, { id: 'pro', name: 'Pro' }],
  counts: { professionalBots: 2, scheduledTasks: 1, workFolders: 2 },
}

function setup() {
  slots = []
  cursor = 0
  cleanups = []
  const calls = []
  const signals = []
  const actions = { plan: signal => { signals.push(signal); return Promise.resolve(VIEW) }, notice: text => calls.push(text) }
  const render = () => {
    cursor = 0
    return PlanPanel({ actions })
  }
  const cards = tree => walk(tree, node => classes(node).includes('bt-plan-card'))
  const buttons = tree => walk(tree, node => node.type === 'button')
  return { actions, calls, signals, render, cards, buttons }
}

test('the current card carries its line and the real counts; the other cards say not decided', async () => {
  const side = setup()
  let tree = side.render()
  await new Promise(resolve => setTimeout(resolve, 0))
  tree = side.render()
  const cards = side.cards(tree)
  assert.equal(cards.length, 3)
  assert.deepEqual(cards.map(card => textOf(walk(card, node => node.type === 'h2')[0])), ['Free', 'Basic', 'Pro'])
  const current = cards[0]
  assert.equal(textOf(walk(current, node => classes(node).includes('bt-plan-now'))[0]), 'Your plan now')
  assert.deepEqual(walk(current, node => node.type === 'li').map(textOf), [
    'Professional Bots · 2', 'Scheduled tasks · 1', 'Working folders · 2',
  ])
  for (const card of cards.slice(1)) {
    assert.equal(walk(card, node => classes(node).includes('bt-plan-now')).length, 0)
    assert.equal(textOf(walk(card, node => classes(node).includes('bt-plan-upgrade'))[0]), 'Upgrade')
    assert.deepEqual(walk(card, node => node.type === 'li').map(textOf), [
      'Professional Bots · Not decided yet', 'Scheduled tasks · Not decided yet', 'Working folders · Not decided yet',
    ])
  }
  assert.equal(walk(tree, node => node.type === 'strong' && textOf(node) === '¥0').length, 1)
})

test('the page header names the current tier, and Upgrade says upgrades are not connected', async () => {
  const side = setup()
  let tree = side.render()
  await new Promise(resolve => setTimeout(resolve, 0))
  tree = side.render()
  assert.equal(textOf(walk(tree, node => classes(node).includes('bt-page-sum'))[0]), 'Your plan now: Free')
  side.buttons(tree).find(button => textOf(button) === 'Upgrade').props.onClick()
  assert.deepEqual(side.calls, ['Upgrades are not connected yet.'])
})

test('leaving the page aborts its read', async () => {
  const side = setup()
  side.render()
  assert.equal(side.signals.length, 1)
  for (const cleanup of cleanups) if (typeof cleanup === 'function') cleanup()
  assert.equal(side.signals[0].aborted, true)
})

test('the treatment of a non-numeric price is smaller than the numeric one', () => {
  assert.match(PLAN_PANEL_CSS, /\.bt-plan-price strong\.bt-plan-price-off\{font-size:15px/)
})
