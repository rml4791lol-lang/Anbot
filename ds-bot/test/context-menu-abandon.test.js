// The Bot menu's way out of a wait: only a Bot that is waiting on a hand-off offers to
// give one up, one item per open wait, and the item asks the host to give it up. And what
// an archived Bot is not offered.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'

const bundle = await build({
  stdin: {
    contents: "export { ContextMenu } from './src/features/local-agents/client/context-menu.js'",
    resolveDir: fileURLToPath(new URL('..', import.meta.url)),
  },
  bundle: true, format: 'cjs', platform: 'browser', write: false, logLevel: 'silent',
  external: ['react', 'react-dom', '@deepseek-ai/dsh-client-ui-primitives'],
})
const module = { exports: {} }
const react = {
  Fragment: 'fragment',
  createElement: (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat(Infinity) }),
  createContext: (initial) => { const ctx = { value: initial }; ctx.Provider = ({ value, children }) => { ctx.value = value; return children }; return ctx },
  useContext: ctx => ctx.value, useMemo: make => make(), useCallback: fn => fn, useId: () => 'id',
  useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
  useState: initial => [initial, () => {}],
  useEffect: () => {}, useLayoutEffect: () => {},
  useRef: initial => ({ current: initial }),
}
const sandbox = {
  module, exports: module.exports,
  require: name => (name === 'react' ? react : {}),
  document: { activeElement: null, addEventListener() {}, removeEventListener() {} },
  window: { innerWidth: 1280, innerHeight: 800, addEventListener() {}, removeEventListener() {} },
}
runInNewContext(bundle.outputFiles[0].text, sandbox)
const { ContextMenu } = module.exports

const bot = { id: 'b', name: 'Writer', createdAt: 1 }
const room = { id: 'r', name: 'Team', members: [], createdAt: 2 }
const roster = { bots: [bot], rooms: [room], byId: { b: bot }, roomsById: { r: room }, mainBotIds: [], sections: [] }
const nodes = (tree, match, found = []) => {
  if (Array.isArray(tree)) { for (const item of tree) nodes(item, match, found); return found }
  if (tree === null || typeof tree !== 'object') return found
  if (match(tree)) found.push(tree)
  for (const child of tree.children ?? []) nodes(child, match, found)
  return found
}
const menuitems = tree => nodes(tree, node => node.type === 'button')
const menuFor = (waiting) => {
  const calls = []
  const actions = { closeMenu() {}, reportError() {}, setFlags() {}, markUnread() {}, abandonWork: id => calls.push(id) }
  const useWork = selector => selector({ waiting })
  const tree = ContextMenu({ menu: { kind: 'bot', id: 'b', x: 10, y: 10 }, roster, actions, useWork })
  return { calls, buttons: menuitems(tree) }
}
const labelOf = button => button.children.find(child => child?.props?.className === 'bt-menu-label')?.children?.[0]

test('a waiting Bot offers one way out per open wait', () => {
  const { buttons, calls } = menuFor({
    b: { bots: ['c', 'd'], rooms: [], for: ['a'], waits: [{ id: 'w1', to: 'c', name: 'Tester' }, { id: 'w2', to: 'd', name: 'Editor' }] },
  })
  const giveUps = buttons.filter(button => String(labelOf(button)).startsWith('Give up waiting for'))
  assert.deepEqual(giveUps.map(labelOf), ['Give up waiting for Tester', 'Give up waiting for Editor'])
  giveUps[1].props.onClick()
  assert.deepEqual(calls, ['w2'])
})

test('a Bot that is not waiting has no such item', () => {
  for (const waiting of [undefined, {}, { b: { bots: [], rooms: [], for: [], waits: [] } }]) {
    const { buttons } = menuFor(waiting)
    assert.equal(buttons.some(button => String(labelOf(button)).startsWith('Give up waiting for')), false)
  }
})

// A Main Bot is never archived: an archived Bot is restored first and is not offered the role.
test('an archived Bot is not offered to be made a Main Bot', () => {
  const labels = (archived) => {
    const own = { ...bot, ...(archived ? { archived: true } : {}) }
    const rosterOf = { ...roster, bots: [own], byId: { b: own } }
    const actions = { closeMenu() {}, reportError() {}, setFlags() {}, markUnread() {} }
    return menuitems(ContextMenu({ menu: { kind: 'bot', id: 'b', x: 10, y: 10 }, roster: rosterOf, actions, useWork: selector => selector({}) })).map(labelOf)
  }
  assert.equal(labels(false).includes('Make Main Bot'), true)
  assert.equal(labels(true).includes('Make Main Bot'), false)
})

// D-197: a lead's row is its conversation, so its page needs a way in of its own.
test('a Main Bot is offered its page, and the pick opens that page', () => {
  const calls = []
  const lead = { id: 'b', name: 'Runner', createdAt: 1, role: 'Lead' }
  const rosterOf = { ...roster, bots: [lead], byId: { b: lead }, mainBotIds: ['b'] }
  const actions = { closeMenu() {}, reportError() {}, setFlags() {}, markUnread() {}, openLead: id => calls.push(id) }
  const buttons = menuitems(ContextMenu({ menu: { kind: 'bot', id: 'b', x: 10, y: 10 }, roster: rosterOf, actions, useWork: selector => selector({}) }))
  const entry = buttons.find(button => labelOf(button) === 'Open its page')
  assert.ok(entry)
  entry.props.onClick()
  assert.deepEqual(calls, ['b'])
})

test('a professional Bot has no page to open, and no such item', () => {
  const actions = { closeMenu() {}, reportError() {}, setFlags() {}, markUnread() {}, openLead: () => { throw new Error('not offered') } }
  const buttons = menuitems(ContextMenu({ menu: { kind: 'bot', id: 'b', x: 10, y: 10 }, roster, actions, useWork: selector => selector({}) }))
  assert.equal(buttons.some(button => labelOf(button) === 'Open its page'), false)
})

// The primary Main Bot has no lead page, so it is not offered one that closes the panel.
test('the primary Main Bot is not offered a page it does not have', () => {
  const calls = []
  const lead = { id: 'b', name: 'Anbot', createdAt: 1, role: 'Talk' }
  const tileRoster = { ...roster, bots: [lead], byId: { b: lead }, mainBotId: 'b', mainBotIds: ['b'] }
  const actions = { closeMenu() {}, reportError() {}, setFlags() {}, markUnread() {}, openLead: id => calls.push(id) }
  const buttons = menuitems(ContextMenu({ menu: { kind: 'bot', id: 'b', x: 10, y: 10 }, roster: tileRoster, actions, useWork: selector => selector({}) }))
  assert.equal(buttons.some(button => labelOf(button) === 'Open its page'), false)
  assert.deepEqual(calls, [])
})

// The column's row opens the conversation now, so a professional Bot's card needs a
// way in of its own.
test('a professional Bot is offered its card, and the item opens that card', () => {
  const calls = []
  const actions = { closeMenu() {}, reportError() {}, setFlags() {}, markUnread() {}, openBot: id => calls.push(id) }
  const buttons = menuitems(ContextMenu({ menu: { kind: 'bot', id: 'b', x: 10, y: 10 }, roster, actions, useWork: selector => selector({}) }))
  const entry = buttons.find(button => labelOf(button) === 'Open its card')
  assert.ok(entry, 'the card is in the menu')
  entry.props.onClick()
  assert.deepEqual(calls, ['b'])
})

test('a Main Bot is offered its page, not a card', () => {
  const lead = { id: 'b', name: 'Runner', createdAt: 1, role: 'Lead' }
  const rosterOf = { ...roster, bots: [lead], byId: { b: lead }, mainBotIds: ['b'] }
  const actions = { closeMenu() {}, reportError() {}, setFlags() {}, markUnread() {}, openLead() {}, openBot: () => { throw new Error('not offered') } }
  const buttons = menuitems(ContextMenu({ menu: { kind: 'bot', id: 'b', x: 10, y: 10 }, roster: rosterOf, actions, useWork: selector => selector({}) }))
  assert.equal(buttons.some(button => labelOf(button) === 'Open its card'), false)
})
