import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'

// The account menu bundled once and rendered with a stateful stand-in React, so the
// levels, focus and the window key handler behave as they do in the real shell.
const { outputFiles } = await build({
  stdin: {
    contents: "export { AccountMenu, AccountSeat, ACCOUNT_MENU_CSS } from './src/features/account/client/account-menu.js'",
    resolveDir: fileURLToPath(new URL('..', import.meta.url)),
  },
  bundle: true, format: 'cjs', platform: 'browser', write: false, logLevel: 'silent',
  external: ['react', 'react-dom', '@deepseek-ai/dsh-client-ui-primitives'],
})
let slots = []
let cursor = 0
let cleanups = []
let listeners = []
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
const window = {
  innerWidth: 1280, innerHeight: 800,
  addEventListener(name, fn) { listeners.push([name, fn]) },
  removeEventListener(name, fn) { listeners = listeners.filter(entry => entry[0] !== name || entry[1] !== fn) },
}
const document = { body: {}, activeElement: null, createElement: () => ({ select() {}, remove() {} }), execCommand() {} }
class Element { static [Symbol.hasInstance]() { return true } }
const navigator = { clipboard: { writeText: async () => {} } }
const module = { exports: {} }
runInNewContext(outputFiles[0].text, {
  module, exports: module.exports, window, document, Element, navigator, console,
  require: name => (name === 'react' ? react : name === 'react-dom' ? { createPortal: node => node } : {}),
})
const { AccountMenu, AccountSeat, ACCOUNT_MENU_CSS } = module.exports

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

function reset() {
  for (const cleanup of cleanups) if (typeof cleanup === 'function') cleanup()
  slots = []
  cursor = 0
  cleanups = []
  listeners = []
  document.activeElement = null
}

function locale(onPick, value = { active: 'zh', locales: [{ id: 'zh', label: '中文' }, { id: 'en', label: 'English' }] }) {
  const face = { getSnapshot: () => value, subscribe: () => () => {} }
  face.setLocale = id => { value = { ...value, active: id }; onPick(id) }
  return face
}

const signedOutEntry = () => ({
  inject: () => ({
    signOut: async () => {},
    hooks: { account: { subscribe: () => () => {}, getSnapshot: () => ({ view: { status: 'signed-out' }, details: { profile: { status: 'ready', value: { name: 'Lin' } } } }) } },
  }),
})

function setup({ entry } = {}) {
  reset()
  const calls = []
  const lang = locale(id => calls.push(['locale', id]))
  const actions = {
    accountLocale: () => lang,
    accountTheme: { getSnapshot: () => ({ mode: 'dark' }), subscribe: () => () => {}, setMode: mode => calls.push(['theme', mode]) },
    setPrefs: prefs => calls.push(['prefs', prefs]),
    openSettings: page => calls.push(['settings', page]),
    openSession: id => calls.push(['session', id]),
    selectPanel: id => calls.push(['panel', id]),
    openTeamActivity: () => calls.push(['activity']),
    setSurface: mode => calls.push(['surface', mode]),
    signIn: () => calls.push(['signIn']),
    signInEntry: entry ? () => entry : null,
    accountT: () => key => `acc:${key}`,
    folders: async () => ({ team: '/tmp/team' }),
    notice: text => calls.push(['notice', text]),
    reportError() {},
  }
  let closed = 0
  const props = { box: { left: 12, bottom: 60 }, actions, roster: { prefs: { layout: 'bubble' } }, onClose: () => { closed += 1 } }
  const render = () => {
    for (const cleanup of cleanups) if (typeof cleanup === 'function') cleanup()
    cleanups = []
    listeners = []
    cursor = 0
    const tree = AccountMenu(props)
    return tree
  }
  const items = tree => walk(tree, node => node.props?.role === 'menuitem')
  const radios = tree => walk(tree, node => node.props?.role === 'menuitemradio')
  const item = (tree, label) => items(tree).find(node => textOf(node) === label)
  return { calls, lang, actions, props, render, items, radios, item, isClosed: () => closed, dispatch: event => listeners.filter(([name]) => name === 'keydown').forEach(([, fn]) => fn(event)) }
}

test('the menu rows open their choices in the same menu and mark the current one', () => {
  const side = setup()
  let tree = side.render()
  const rows = side.items(tree).map(node => textOf(node))
  assert.deepEqual(rows.slice(0, 3), ['Interface language', 'Interface theme', 'Interface mode'])
  side.item(tree, 'Interface language').props.onClick()
  tree = side.render()
  const back = side.item(tree, 'Interface language')
  assert.ok(back)
  const options = side.radios(tree)
  assert.deepEqual(options.map(node => textOf(node)).sort(), ['English', '中文'].sort())
  assert.equal(options.find(node => textOf(node) === '中文').props['aria-checked'], true)
  options.find(node => textOf(node) === 'English').props.onClick()
  assert.deepEqual(side.calls, [['locale', 'en']])
})

test('choosing a theme and a mode picks the real settings', () => {
  const side = setup()
  let tree = side.render()
  side.item(tree, 'Interface theme').props.onClick()
  tree = side.render()
  const themeOptions = side.radios(tree)
  assert.equal(themeOptions.find(node => textOf(node) === 'Dark theme').props['aria-checked'], true)
  themeOptions.find(node => textOf(node) === 'Light theme').props.onClick()
  assert.deepEqual(side.calls.at(-1), ['theme', 'light'])
  // The back row returns to the root level, where the mode row lives.
  side.item(tree, 'Interface theme').props.onClick()
  tree = side.render()
  assert.ok(side.item(tree, 'Interface mode'))
  side.item(tree, 'Interface mode').props.onClick()
  tree = side.render()
  const modeOptions = side.radios(tree)
  assert.equal(modeOptions.find(node => textOf(node) === 'Bubble').props['aria-checked'], true)
  modeOptions.find(node => textOf(node) === 'Flat').props.onClick()
  assert.deepEqual(JSON.parse(JSON.stringify(side.calls.at(-1))), ['prefs', { layout: 'flat' }])
})

test('Escape goes back one level, then closes the menu', () => {
  const side = setup()
  let tree = side.render()
  side.item(tree, 'Interface language').props.onClick()
  tree = side.render()
  assert.equal(side.radios(tree).length, 2)
  side.dispatch({ key: 'Escape', isComposing: false, keyCode: 27, stopPropagation() {} })
  tree = side.render()
  assert.equal(side.radios(tree).length, 0)
  assert.ok(side.item(tree, 'Interface language'))
  side.dispatch({ key: 'Escape', isComposing: false, keyCode: 27, stopPropagation() {} })
  assert.equal(side.isClosed(), 1)
})

test('arrow keys move the focus through the rows', () => {
  const side = setup()
  const tree = side.render()
  const focused = []
  const first = { focus: () => focused.push('first') }
  const second = { focus: () => focused.push('second') }
  const portal = walk(tree, node => classes(node).includes('bt-am'))[0]
  portal.props.ref.current = { querySelectorAll: () => [first, second] }
  document.activeElement = first
  side.dispatch({ key: 'ArrowDown', preventDefault() {}, stopPropagation() {} })
  assert.deepEqual(focused, ['second'])
})

test('the page rows and the real functions stay in the menu', () => {
  const side = setup({ entry: signedOutEntry() })
  let tree = side.render()
  const rows = side.items(tree).map(node => textOf(node))
  for (const label of ['Usage', 'Updates', 'Upgrade plan', 'Team activity', 'Classic Agent mode', 'Sign in to DeepSeek']) {
    assert.ok(rows.includes(label), `${label} is missing`)
  }
  assert.equal(rows.includes('acc:signOut'), false)
  assert.equal(rows.includes('Sign in to your account'), false)
  side.item(tree, 'Usage').props.onClick()
  assert.deepEqual(side.calls.at(-1), ['settings', 'usage'])
  assert.equal(side.isClosed(), 1)
  tree = side.render()
  side.item(tree, 'Updates').props.onClick()
  assert.deepEqual(side.calls.at(-1), ['settings', 'about'])
  tree = side.render()
  const closedBefore = side.isClosed()
  side.item(tree, 'Upgrade plan').props.onClick()
  assert.deepEqual(side.calls.at(-1), ['panel', 'plan'])
  assert.equal(side.isClosed(), closedBefore + 1)
})

test('the seat shows a name only when the account has one', () => {
  const side = setup({ entry: signedOutEntry() })
  const withName = AccountSeat({ actions: side.actions, roster: { prefs: { layout: 'bubble' } } })
  const name = walk(withName, node => classes(node).includes('bt-account-name'))[0]
  assert.equal(textOf(name), 'Lin')
  const without = AccountSeat({ actions: { ...side.actions, signInEntry: () => null }, roster: { prefs: { layout: 'bubble' } } })
  assert.equal(walk(without, node => classes(node).includes('bt-account-name')).length, 0)
})

test('the team-folder copy button keeps a 28px target', () => {
  assert.match(ACCOUNT_MENU_CSS, /\.bt-am \.bt-am-copy\{[^}]*width:28px[^}]*height:28px/)
})

// Anbot's own account (greeting.js): the head names who is signed in, and the way in leads
// to the first Main Bot's chat, which can sign in only while it opens on the greeting.
test('the account rows name the account and offer signing in only where the greeting opens', () => {
  const statusOf = extra => ({ configured: true, signedIn: false, email: null, quota: null, ready: false, ...extra })
  const storeOf = status => ({ subscribe: () => () => {}, getSnapshot: () => status, read: async () => status, set: () => {} })
  const chief = { id: 'chief', name: 'Chief' }
  const rosterOf = model => ({ prefs: { layout: 'bubble' }, mainBotId: 'chief', byId: { chief: { ...chief, model } } })
  const menu = (status, roster, entry) => {
    const side = setup({ entry })
    side.actions.accountStore = storeOf(status)
    side.props.roster = roster
    return { side, tree: side.render() }
  }
  const headText = tree => textOf(walk(tree, node => classes(node).includes('bt-am-head'))[0])
  const signed = statusOf({ signedIn: true, email: 'me@example.com', quota: { remaining: 750000, unit: 'USD', perUnit: 500000 }, ready: true })
  // Signed in: the email and the quota, under the shell account's name too, and alone.
  const named = menu(signed, rosterOf(), signedOutEntry())
  assert.ok(headText(named.tree).includes('Lin'))
  assert.ok(headText(named.tree).includes('me@example.com'))
  assert.ok(headText(named.tree).includes('$1.50 left'))
  assert.equal(named.side.item(named.tree, 'Sign in to your account'), undefined)
  assert.ok(named.side.item(named.tree, 'Sign out of your account'))
  const alone = menu(signed, rosterOf(), null)
  assert.equal(textOf(walk(alone.tree, node => classes(node).includes('bt-am-mail'))[0]), 'me@example.com')
  // Signed out: the way in opens the first Main Bot's chat while that Bot has no model of its own.
  const bare = menu(statusOf(), rosterOf(undefined), signedOutEntry())
  bare.side.item(bare.tree, 'Sign in to your account').props.onClick()
  assert.deepEqual(bare.side.calls.filter(call => call[0] === 'session'), [['session', 'chief']])
  assert.equal(bare.side.item(bare.tree, 'Sign out of your account'), undefined)
  assert.ok(menu(statusOf(), rosterOf('anbot-account/account-model-1'), signedOutEntry()).side.item(menu(statusOf(), rosterOf('anbot-account/account-model-1'), signedOutEntry()).tree, 'Sign in to your account'))
  // A first Main Bot on a model of its own has no greeting to open on, so the way in is not offered.
  const own = menu(statusOf(), rosterOf('official/flash'), signedOutEntry())
  assert.equal(own.side.item(own.tree, 'Sign in to your account'), undefined)
})
