import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'

// The account menu bundled once and rendered with a stateful stand-in React:
// useState/useRef slots persist across renders, so clicking a menu item and
// re-rendering drives the same state the real React would keep.
const { outputFiles } = await build({
  stdin: {
    contents: "export { AccountMenu } from './src/features/account/client/account-menu.js'\nexport { AccountLauncher } from './src/features/sidebar/client/sidebar.js'",
    resolveDir: fileURLToPath(new URL('..', import.meta.url)),
  },
  bundle: true, format: 'cjs', platform: 'browser', write: false, logLevel: 'silent',
  external: ['react', 'react-dom', '@deepseek-ai/dsh-client-ui-primitives'],
})
let slots = []
let cursor = 0
const react = {
  createContext: (initial) => { const ctx = { value: initial }; ctx.Provider = ({ value, children }) => { ctx.value = value; return children }; return ctx },
  useContext: ctx => ctx.value,
  useCallback: fn => fn,
  createElement: (type, props, ...children) => ({ type, props: { ...props, children } }), Fragment: Symbol('Fragment'),
  useMemo: make => make(), useId: () => 'id',
  useState(initial) {
    const i = cursor++
    if (slots[i] === undefined) slots[i] = { value: typeof initial === 'function' ? initial() : initial }
    const slot = slots[i]
    return [slot.value, (next) => { slot.value = typeof next === 'function' ? next(slot.value) : next }]
  },
  useRef(initial) {
    const i = cursor++
    if (slots[i] === undefined) slots[i] = { value: { current: initial } }
    return slots[i].value
  },
  useEffect() {},
  useLayoutEffect(effect) { effect() },
  useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
}
const module = { exports: {} }
runInNewContext(outputFiles[0].text, {
  module, exports: module.exports,
  window: { innerHeight: 800, addEventListener() {}, removeEventListener() {} },
  document: { body: {}, activeElement: null },
  require: name => (name === 'react' ? react : name === 'react-dom' ? { createPortal: node => node } : {}),
})
const { AccountMenu, AccountLauncher } = module.exports

const tick = () => new Promise(resolve => setTimeout(resolve, 0))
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

// `status` is what the account plugin's snapshot reports; `running` is what its
// hasRunningAccountTasks answers (or throws); `fail` makes signOut reject.
function launcher({ status = 'credential-stored', running = false, runningError = false, fail = '', withEntry = true, actions = {} } = {}) {
  const calls = []
  slots = []
  const ops = {
    signOut: async () => { calls.push('signOut'); if (fail !== '') throw new Error(fail) },
    hasRunningAccountTasks: async () => { calls.push('hasRunningAccountTasks'); if (runningError) throw new Error('no account api'); return running },
    hooks: { account: { subscribe: () => () => {}, getSnapshot: () => ({ view: { status } }) } },
  }
  const baseActions = {
    signInEntry: () => ((typeof withEntry === 'function' ? withEntry() : withEntry) ? { inject: () => ops } : null),
    accountT: () => key => `acc:${key}`,
    reportError: () => {},
    folders: async () => ({ team: '/tmp/team' }),
    ...actions,
  }
  const props = { box: { left: 0, bottom: 0 }, actions: baseActions, roster: { prefs: {} }, onClose: () => calls.push('close') }
  let closed = 0
  props.onClose = () => { closed += 1; calls.push('close') }
  const render = () => { cursor = 0; return AccountMenu(props) }
  const items = tree => walk(tree, node => node.props?.role === 'menuitem')
  const item = (tree, label) => items(tree).find(node => textOf(node) === label)
  return { render, items, item, calls, isClosed: () => closed }
}

test('the sign-out item only shows when the account snapshot is signed in', () => {
  const out = launcher({ status: 'signed-out' })
  assert.equal(out.item(out.render(), 'acc:signOut'), undefined)
  const inside = launcher()
  assert.ok(out.item(inside.render(), 'acc:signOut') !== undefined)
})

test('without the shell account entry there is no sign-out item', () => {
  const side = launcher({ withEntry: false })
  assert.equal(side.item(side.render(), 'acc:signOut'), undefined)
})

test('a shell account entry that arrives after mount still lends its sign-out', () => {
  let arrived = false
  const side = launcher({ withEntry: () => arrived })
  side.render()
  arrived = true
  assert.ok(side.item(side.render(), 'acc:signOut') !== undefined)
})

test('signing out asks about running tasks, confirms, then signs out', async () => {
  const side = launcher()
  side.item(side.render(), 'acc:signOut').props.onClick()
  await tick()
  let tree = side.render()
  const [confirm] = walk(tree, node => node.props?.className === 'bt-confirm')
  assert.match(textOf(confirm), /acc:signOutDescription/)
  const [go] = walk(tree, node => node.props?.className === 'bt-confirm-go')
  go.props.onClick()
  await tick()
  await tick()
  assert.deepEqual(side.calls, ['hasRunningAccountTasks', 'signOut', 'close'])
  assert.equal(side.isClosed(), 1)
  assert.equal(walk(side.render(), node => node.props?.className === 'bt-confirm').length, 0)
})

test('running account tasks and an unavailable check pick their own descriptions', async () => {
  for (const [options, label] of [[{ running: true }, 'acc:signOutRunningDescription'], [{ runningError: true }, 'acc:signOutUnknownDescription']]) {
    const side = launcher(options)
    side.item(side.render(), 'acc:signOut').props.onClick()
    await tick()
    const [confirm] = walk(side.render(), node => node.props?.className === 'bt-confirm')
    assert.match(textOf(confirm), new RegExp(label))
  }
})

test('a failed sign-out shows its error and keeps the confirm open', async () => {
  const side = launcher({ fail: 'network down' })
  side.item(side.render(), 'acc:signOut').props.onClick()
  await tick()
  const [go] = walk(side.render(), node => node.props?.className === 'bt-confirm-go')
  go.props.onClick()
  await tick()
  await tick()
  const tree = side.render()
  const [error] = walk(tree, node => node.props?.className === 'bt-confirm-error')
  assert.match(textOf(error), /network down/)
  assert.equal(walk(tree, node => node.props?.className === 'bt-confirm').length, 1)
})

test('cancel closes the confirm without signing out', async () => {
  const side = launcher()
  side.item(side.render(), 'acc:signOut').props.onClick()
  await tick()
  const [cancel] = walk(side.render(), node => textOf(node) === 'Cancel')
  cancel.props.onClick()
  const tree = side.render()
  assert.equal(walk(tree, node => node.props?.className === 'bt-confirm').length, 0)
  assert.deepEqual(side.calls, ['hasRunningAccountTasks'])
})

test('Sign in to DeepSeek shows only while the account plugin says signed out', () => {
  const signIns = []
  const actions = { signIn: () => signIns.push('signIn') }
  const out = launcher({ status: 'signed-out', actions })
  const item = out.item(out.render(), 'Sign in to DeepSeek')
  assert.ok(item !== undefined)
  item.props.onClick()
  assert.deepEqual(signIns, ['signIn'])
  const inside = launcher({ actions })
  assert.equal(inside.item(inside.render(), 'Sign in to DeepSeek'), undefined)
  // An account snapshot that has not answered yet is no sign-in.
  const loading = launcher({ status: undefined, actions })
  assert.equal(loading.item(loading.render(), 'Sign in to DeepSeek'), undefined)
  const entryless = launcher({ status: 'signed-out', withEntry: false, actions })
  assert.equal(entryless.item(entryless.render(), 'Sign in to DeepSeek'), undefined)
})

test('the account menu switches to classic Agent mode, and only where the surface can switch', () => {
  const modes = []
  const side = launcher({ actions: { setSurface: mode => modes.push(mode) } })
  side.item(side.render(), 'Classic Agent mode').props.onClick()
  assert.deepEqual(modes, ['agent'])
  const plain = launcher()
  assert.equal(plain.item(plain.render(), 'Classic Agent mode'), undefined)
})

test('the account menu opens team activity only when the host provides it', () => {
  const activity = []
  const side = launcher({ actions: { openTeamActivity: () => activity.push('activity') } })
  assert.ok(side.item(side.render(), 'Team activity') !== undefined)
  side.item(side.render(), 'Team activity').props.onClick()
  assert.deepEqual(activity, ['activity'])
  const none = launcher()
  assert.equal(none.item(none.render(), 'Team activity'), undefined)
})

test('the menu opens the usage and update pages and the real functions', () => {
  const opened = []
  const side = launcher({ actions: { openSettings: page => opened.push(page), openTeamActivity: () => opened.push('activity'), setSurface: mode => opened.push(mode) } })
  const menu = side.render()
  side.item(menu, 'Usage').props.onClick()
  side.item(menu, 'Updates').props.onClick()
  side.item(menu, 'Team activity').props.onClick()
  side.item(menu, 'Classic Agent mode').props.onClick()
  assert.deepEqual(opened, ['usage', 'about', 'activity', 'agent'])
})

test('the launcher keeps the shell seat and the same menu', () => {
  slots = []
  const calls = []
  const actions = {
    seatAccount: on => calls.push(['seat', on]),
    signInEntry: () => null,
    reportError() {},
  }
  AccountLauncher({ seat: true, actions })
  assert.deepEqual(calls, [['seat', true]])
  // The button opens the same account menu the column's foot uses.
  const tree = AccountLauncher({ seat: false, actions })
  const [button] = walk(tree, node => node.props?.className === 'bt-account')
  assert.ok(button)
})
