import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'

const bundle = await build({
  stdin: {
    contents: "export * from './src/features/models/client/model-menu.js'\nexport { stepMenuFocus } from './src/client/motion.js'\nexport { createAccountStore, needsGreeting, quotaText, Greeting, Home, GREETING_CSS } from './src/features/onboarding/client/greeting.js'\nexport { BotMark } from './src/client/mark.js'\nexport * from './src/features/onboarding/client/entrance.js'",
    resolveDir: fileURLToPath(new URL('..', import.meta.url)),
  },
  bundle: true, format: 'cjs', platform: 'node', write: false,
  external: ['react', 'react-dom', '@deepseek-ai/dsh-client-ui-primitives'],
})
const module = { exports: {} }
// The timers the bundle asks for are kept here: a test runs one, and sees that it was cleared.
const intervals = new Set()
const timeouts = new Set()
// The window events the greeting listens to: a test fires one the way the browser would.
const windowEvents = new Map()
let react
const sandbox = {
  document: { activeElement: null },
  window: {
    addEventListener: (name, run) => {
      const set = windowEvents.get(name) ?? new Set()
      windowEvents.set(name, set)
      set.add(run)
    },
    removeEventListener: (name, run) => { windowEvents.get(name)?.delete(run) },
  },
  module, exports: module.exports,
  getComputedStyle: node => ({ display: node.contents ? 'contents' : 'block' }),
  setInterval: (run) => { intervals.add(run); return run },
  clearInterval: (run) => intervals.delete(run),
  setTimeout: (run) => { timeouts.add(run); return run },
  clearTimeout: (run) => timeouts.delete(run),
  require: name => {
    const platform = {
      react: react ??= { Fragment: 'fragment', createContext: (initial) => { const ctx = { value: initial }; ctx.Provider = ({ value, children }) => { ctx.value = value; return children }; return ctx }, useContext: ctx => ctx.value, useMemo: make => make(), useCallback: fn => fn, useId: () => 'dv-id', useSyncExternalStore: (subscribe, getSnapshot) => getSnapshot(), 
        createElement: (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat(Infinity) }),
        useState: initial => [initial, () => {}],
        useEffect: () => {},
        useRef: initial => ({ current: initial }),
      },
      'react-dom': {},
      '@deepseek-ai/dsh-client-ui-primitives': {},
    }
    if (!(name in platform)) throw new Error(`no platform module ${name}`)
    return platform[name]
  },
}
runInNewContext(bundle.outputFiles[0].text, sandbox)
const { groupModels, ModelChoiceDock, ModelKeyCard, effortStops, EffortBar, stepMenuFocus, ModelRows, ModelGroupList, groupOpen, toggledGroup, manualFor } = module.exports

function nodes(tree, match) {
  if (!tree || typeof tree !== 'object') return []
  return [...(match(tree) ? [tree] : []), ...(tree.children ?? []).flatMap(child => nodes(child, match))]
}

// The slot injects the harness's own account hook, which takes a selector, as useRoster does. The
// dock reads the plugin's account through actions.accountStore and must leave this one alone.
const harnessAccount = selector => {
  if (typeof selector !== 'function') throw new TypeError('selector is not a function')
  return selector({ user: null })
}

// `harness`: the window has Settings and DSH's onboarding editors to send the user to.
function dock(models, { model, ready = true, harness = true } = {}) {
  const picked = []
  const bot = { id: 'chief', name: 'Chief', model }
  const roster = { ready, byId: { chief: bot }, models, defaultModel: models[0]?.ref }
  const tree = ModelChoiceDock({
    sessionId: bot.id, useRoster: select => select(roster), useAccount: harnessAccount,
    actions: {
      updateBot: (id, patch) => { picked.push([id, patch.model]); return Promise.resolve() },
      ...(harness ? { openSettings: () => {}, openHarnessOnboarding: () => {} } : {}),
    },
  })
  return { tree, picked }
}

const models = [
  { ref: 'official/flash', provider: 'official', providerName: 'DeepSeek', name: 'DeepSeek Flash' },
  { ref: 'local/flash', provider: 'local', providerName: 'Ollama', name: 'DeepSeek Flash' },
  { ref: 'official/pro', provider: 'official', providerName: 'DeepSeek', name: 'DeepSeek Pro' },
]

test('the first model choice shows provider groups and keeps each model route', () => {
  const { tree, picked } = dock(models)
  const groups = nodes(tree, node => node.props.className === 'bt-model-choice-group')
  assert.deepEqual(groups.map(group => group.props['aria-label']), ['DeepSeek', 'Ollama'])
  assert.deepEqual(groups.map(group => nodes(group, node => node.props.className === 'bt-model-choice-provider')[0].children[0]), ['DeepSeek', 'Ollama'])
  const buttons = groups.map(group => nodes(group, node => node.type === 'button'))
  assert.deepEqual(buttons.map(list => list.map(button => button.children[0])), [['DeepSeek Flash', 'DeepSeek Pro'], ['DeepSeek Flash']])
  assert.match(buttons[0][0].props.title, /official\/flash.*Harness default/)
  buttons[1][0].props.onClick()
  buttons[0][0].props.onClick()
  assert.deepEqual(picked, [['chief', 'local/flash'], ['chief', 'official/flash']])
  assert.equal(nodes(tree, node => node.type === 'button' && node.children.includes('Manage models')).length, 1)
})

test('providers with the same display name stay distinct, and unnamed providers use their id', () => {
  const entries = [
    { ...models[0], providerName: 'Cloud' },
    { ...models[1], providerName: 'Cloud' },
    { ref: 'custom/flash', provider: 'custom', name: 'Flash' },
  ]
  const groups = groupModels(entries)
  assert.deepEqual(Array.from(groups, ([label, list]) => [label, Array.from(list, model => model.ref)]), [
    ['Cloud (official)', ['official/flash']],
    ['Cloud (local)', ['local/flash']],
    ['custom', ['custom/flash']],
  ])
})

test('an unavailable model offers the same provider groups', () => {
  const { tree } = dock(models, { model: 'gone/flash' })
  assert.deepEqual(nodes(tree, node => node.props.className === 'bt-model-choice-group').map(group => group.props['aria-label']), ['DeepSeek', 'Ollama'])
  assert.ok(nodes(tree, node => node.props.className === 'bt-bubble')[0].children[0].includes('not available anymore'))
})

test('an empty catalog offers setup choices, and a ready model needs no choice dock', () => {
  const { tree } = dock([])
  assert.deepEqual(nodes(tree, node => node.type === 'button').map(button => button.children[0]), [
    'Enter a DeepSeek API key', 'Open settings to set up a custom model',
  ])
  assert.equal(dock(models, { model: models[0].ref }).tree, null)
  assert.equal(dock(models, { ready: false }).tree, null)
})

test('without DSH\'s own settings, the choice offers no way into them', () => {
  const buttons = tree => nodes(tree, node => node.type === 'button').map(button => button.children[0])
  assert.deepEqual(buttons(dock(models, { harness: false }).tree), ['DeepSeek Flash', 'DeepSeek Pro', 'DeepSeek Flash'])
  assert.deepEqual(buttons(dock([], { harness: false }).tree), [])
})

test('the Thinking section always offers Default, so a picked level can be cleared', () => {
  const efforts = [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }]
  // Slider stops use the model's levels when defaultEffort is known (reset clears to Default),
  // and include a leading Default stop when the provider did not name one.
  // Array.from: the stops come from the bundle's realm, whose arrays are not this one's.
  assert.equal(effortStops({ efforts: [] }).length, 0)
  assert.deepEqual(Array.from(effortStops({ efforts, defaultEffort: 'high' }), row => row.effort), ['low', 'high'])
  assert.deepEqual(Array.from(effortStops({ efforts }), row => row.effort), [undefined, 'low', 'high'])
  const picked = []
  const bar = EffortBar({ reasoning: { efforts, defaultEffort: 'high' }, current: 'low', onPick: value => picked.push(value) })
  const slider = nodes(bar, node => node.props.role === 'slider')[0]
  assert.equal(slider.props['aria-valuenow'], 0)
  assert.equal(slider.props['aria-valuetext'], 'Low')
  slider.props.onKeyDown({ key: 'ArrowRight', preventDefault() {}, stopPropagation() {} })
  const reset = nodes(bar, node => node.props.className === 'bt-effort-reset')[0]
  reset.props.onClick()
  assert.deepEqual(picked, ['high', undefined])
})

test('nothing in the open model menu raises a native hover tooltip', () => {
  const tree = menuRows('official/flash')
  const rows = modelRows(tree)
  assert.ok(rows.length > 0)
  // A native `title` tooltip shows and hides as the pointer sweeps the rows, fighting the
  // dropdown's own hover. The full route stays as the row's description instead.
  assert.deepEqual(rows.filter(row => 'title' in row.props), [])
  assert.ok(rows.every(row => typeof row.props['aria-description'] === 'string'))
  const bar = EffortBar({
    reasoning: { efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }], defaultEffort: 'high' },
    current: 'low', onPick: () => {},
  })
  assert.deepEqual(nodes(bar, node => node.props !== undefined && 'title' in node.props), [])
})

test('menu focus stepping starts from menu items or the trigger, not other controls', () => {
  const focused = []
  const item = name => ({ name, focus: () => focused.push(name) })
  const first = item('first')
  const second = item('second')
  const slider = item('slider')
  const source = item('source')
  const menu = {
    querySelectorAll: () => [first, second],
    contains: target => [first, second, slider].includes(target),
  }
  const trigger = source
  const event = key => {
    const out = { key, prevented: false, stopped: false }
    out.preventDefault = () => { out.prevented = true }
    out.stopPropagation = () => { out.stopped = true }
    return out
  }

  sandbox.document.activeElement = slider
  const arrow = event('ArrowDown')
  assert.equal(stepMenuFocus(menu, arrow, trigger), false)
  assert.equal(arrow.prevented, false)
  assert.equal(arrow.stopped, false)

  sandbox.document.activeElement = source
  assert.equal(stepMenuFocus(menu, event('ArrowDown'), trigger), true)
  sandbox.document.activeElement = first
  assert.equal(stepMenuFocus(menu, event('ArrowDown'), trigger), true)
  sandbox.document.activeElement = item('unrelated')
  assert.equal(stepMenuFocus(menu, event('ArrowDown'), trigger), false)
  assert.deepEqual(focused, ['first', 'second'])
})

const keyless = [
  { ref: 'official/flash', provider: 'official', providerName: 'DeepSeek', name: 'DeepSeek Flash', needsKey: true },
  { ref: 'official/pro', provider: 'official', providerName: 'DeepSeek', name: 'DeepSeek Pro', needsKey: true },
]

test('models that need an API key are no choice', () => {
  const buttons = tree => nodes(tree, node => node.type === 'button').map(button => button.children[0])
  assert.deepEqual(buttons(dock([...keyless, models[1]], { harness: false }).tree), ['DeepSeek Flash'])
  // Without the host's key endpoint, DSH's own settings take the key.
  assert.deepEqual(buttons(dock(keyless).tree), ['Enter a DeepSeek API key', 'Open settings to set up a custom model'])
})

test('the first choice asks for the missing API key through the host', () => {
  const saved = []
  const bot = { id: 'chief', name: 'Chief' }
  const tree = ModelChoiceDock({
    sessionId: bot.id,
    useRoster: select => select({ ready: true, byId: { chief: bot }, models: keyless }),
    actions: { setProviderKey: (provider, value) => { saved.push([provider, value]) } },
  })
  assert.match(nodes(tree, node => node.props.className === 'bt-bubble')[0].children[0], /need a DeepSeek API key/)
  const [card] = nodes(tree, node => node.props.model !== undefined)
  assert.equal(card.props.model.provider, 'official')
  assert.equal(nodes(tree, node => node.props.className === 'bt-model-chips').length, 0)
})

test('a first Main Bot whose own model has no API key is asked for that key while no model can run, in a chat nothing was said in', () => {
  const chief = { id: 'chief', name: 'Chief', model: 'official/pro' }
  const opened = (bot, models, parts = []) => ModelChoiceDock({
    sessionId: bot.id,
    useRoster: select => select({ ready: true, byId: { [bot.id]: { ...bot, parts } }, models, mainBotIds: ['chief'] }),
    actions: { setProviderKey: () => {} },
  })
  // A turn on that model fails every time, so the key is asked for before one is tried.
  const tree = opened(chief, keyless)
  assert.match(nodes(tree, node => node.props.className === 'bt-bubble')[0].children[0], /need a DeepSeek API key/)
  assert.equal(nodes(tree, node => node.type === ModelKeyCard)[0].props.model.ref, 'official/pro')
  // With a model that can run, nothing stands in the chat once something was said: the user
  // chose the Bot's model on purpose. While nothing was said and the Bot's own model can run,
  // the chat opens on its home greeting.
  assert.equal(opened(chief, [{ ...keyless[0], needsKey: false }, keyless[1]]), null)
  const runs = [{ ...keyless[0] }, { ...keyless[1], needsKey: false }]
  assert.equal(opened(chief, runs).type, Home)
  assert.equal(opened({ ...chief, lastAt: 1, preview: 'hello' }, runs), null)
  // Another Bot, the first Main Bot whose chat has earlier parts, and the first Main Bot whose
  // chat has a turn already, have a failed turn to say what is missing.
  assert.equal(opened({ id: 'writer', name: 'Writer', model: 'official/pro' }, keyless), null)
  assert.equal(opened(chief, keyless, ['earlier-part']), null)
  assert.equal(opened({ ...chief, lastAt: 1, preview: 'hello' }, keyless), null)
})

test('the first Main Bot whose own model has no API key still asks for it once an empty chat tail was read', () => {
  const chief = { id: 'chief', name: 'Chief', model: 'official/pro' }
  const opened = lastAt => ModelChoiceDock({
    sessionId: chief.id,
    useRoster: select => select({ ready: true, byId: { chief: { ...chief, lastAt, parts: [] } }, models: keyless, mainBotIds: ['chief'] }),
    actions: { setProviderKey: () => {} },
  })
  // The host stores an empty chat's tail as lastAt: 0, so "nothing said" is a falsy lastAt.
  const tree = opened(0)
  const card = nodes(tree, node => node.type === ModelKeyCard)[0]
  assert.equal(card.props.model.ref, 'official/pro')
  assert.equal(ofClass(card.type(card.props), 'bt-model-key').length, 1)
  assert.equal(opened(1), null)
})

test('a catalog that lists nothing says neither that a model is gone nor that a key is missing', () => {
  const bot = { id: 'chief', name: 'Chief', model: 'official/pro' }
  const tree = ModelChoiceDock({
    sessionId: bot.id,
    useRoster: select => select({ ready: true, byId: { chief: bot }, models: [], mainBotIds: ['chief'] }),
    actions: { setProviderKey: () => {} },
  })
  // None listed cannot tell a lost model from a slow provider.
  assert.equal(tree, null)
})

test('the DeepSeek API key card links to the key page and says the API is billed by usage', () => {
  const card = model => ModelKeyCard({ model, actions: { setProviderKey: () => {} } })
  const official = card({ provider: 'deepseek-official', providerName: 'DeepSeek' })
  const [link] = nodes(official, node => node.type === 'a')
  assert.equal(link.props.href, 'https://platform.deepseek.com/api_keys')
  assert.equal(link.props.target, '_blank')
  assert.match(link.props.rel, /noopener/)
  assert.deepEqual(link.children, ['Create a key on the DeepSeek platform ↗'])
  assert.ok(nodes(official, node => node.children.includes('The API is billed by usage; the account needs a balance first.')).length === 1)
  const other = card({ provider: 'router', providerName: 'Router' })
  assert.equal(nodes(other, node => node.type === 'a').length, 0)
  assert.equal(nodes(other, node => node.props.className === 'bt-model-key-help').length, 0)
})

test('setting up a custom model opens the Models page of Settings', () => {
  const opened = []
  const choices = actions => nodes(ModelChoiceDock({
    sessionId: 'chief', useRoster: select => select({ ready: true, byId: { chief: { id: 'chief', name: 'Chief' } }, models: [] }), actions,
  }), node => node.type === 'button')
  const custom = list => list.find(button => button.children[0] === 'Open settings to set up a custom model')
  custom(choices({ openModels: () => opened.push('models'), openSettings: page => opened.push(`settings:${page}`) })).props.onClick()
  custom(choices({ openSettings: page => opened.push(`settings:${page}`) })).props.onClick()
  assert.deepEqual(opened, ['models', 'settings:models'])
})

// The provider groups of the Bot model menu: a heading opens and closes its group, and
// only the current model's provider is open when the menu opens.
const menuModels = [
  { ref: 'official/flash', provider: 'official', providerName: 'DeepSeek', name: 'DeepSeek Flash' },
  { ref: 'official/pro', provider: 'official', providerName: 'DeepSeek', name: 'DeepSeek Pro' },
  { ref: 'local/flash', provider: 'local', providerName: 'Ollama', name: 'Ollama Flash' },
  { ref: 'relay/k3', provider: 'relay', providerName: 'Relay', name: 'Relay K3' },
]
const menuRoster = (models = menuModels) => ({ models, defaultModel: models[0]?.ref })
// Function components render here by running them: the fake createElement keeps the
// element, and the menu rows are one.
const rendered = element => (Array.isArray(element)
  ? element.flatMap(rendered)
  : element !== null && typeof element === 'object' && typeof element.type === 'function'
    ? rendered(element.type(element.props))
    : element)
const inside = (element, match) => Array.from(rendered(element)).flatMap(node => nodes(node, match))
const menuRows = (current, extra = {}) => ModelRows({ roster: menuRoster(), current, onPick: () => {}, ...extra })
const headingOf = (tree, label) => inside(tree, node => node.props?.role === 'menuitem' && node.props['aria-expanded'] !== undefined
  && node.children.some(child => child?.props?.className === 'bt-menu-label' && child.children?.[0] === label))[0]
const modelNames = tree => Array.from(inside(tree, node => node.props?.role === 'menuitemradio'), node => node.children[0].children[0])
const modelRows = tree => Array.from(inside(tree, node => node.props?.role === 'menuitemradio'))

test('only the provider of the current model is open when the menu opens', () => {
  const tree = menuRows('relay/k3')
  assert.deepEqual(['DeepSeek', 'Ollama', 'Relay'].map(label => headingOf(tree, label).props['aria-expanded']), [false, false, true])
  assert.deepEqual(modelNames(tree), ['Relay K3'])
})

test('without a current model, or with one no longer served, the first provider is open', () => {
  for (const current of [undefined, 'gone/flash']) {
    const tree = menuRows(current)
    assert.equal(headingOf(tree, 'DeepSeek').props['aria-expanded'], true)
    assert.equal(headingOf(tree, 'Ollama').props['aria-expanded'], false)
    assert.deepEqual(modelNames(tree), ['DeepSeek Flash', 'DeepSeek Pro'])
  }
})

test('two providers with the same display name open independently, by provider id', () => {
  const twins = menuModels.map(model => ({ ...model, providerName: 'Cloud' }))
  const tree = ModelRows({ roster: menuRoster(twins), current: 'local/flash', onPick: () => {} })
  assert.equal(headingOf(tree, 'Cloud (official)').props['aria-expanded'], false)
  assert.equal(headingOf(tree, 'Cloud (local)').props['aria-expanded'], true)
  assert.deepEqual(modelNames(tree), ['Ollama Flash'])
})

test('a group opens by the search, then the manual pick, then the current model, then the first', () => {
  const open = (options = {}) => groupOpen({ id: 'local', index: 1, currentId: 'relay', filtering: false, manual: {}, ...options })
  // A search opens every group it matched, and the manual state only applies again without it.
  assert.equal(open({ filtering: true, manual: { local: false } }), true)
  assert.equal(open({ manual: { local: false } }), false)
  assert.equal(open({ manual: { local: true } }), true)
  // Otherwise the current model's provider is open, and the first provider without one.
  assert.equal(open(), false)
  assert.equal(open({ currentId: 'local' }), true)
  assert.equal(open({ currentId: undefined, index: 0 }), true)
  assert.equal(open({ currentId: undefined, index: 1 }), false)
})

test('a heading opens and closes its group, the current one included', () => {
  const groups = groupModels(menuModels)
  const toggles = []
  const list = manual => ModelGroupList({
    groups, current: 'relay/k3', currentId: 'relay', defaultModel: undefined, onPick: () => {}, manual, filtering: false,
    onToggle: (id, open) => toggles.push([id, open]),
  })
  headingOf(list({}), 'Ollama').props.onClick()
  headingOf(list({}), 'Relay').props.onClick()
  assert.deepEqual(toggles, [['local', false], ['relay', true]])

  const opened = list(toggledGroup({}, 'local', false))
  assert.deepEqual(modelNames(opened), ['Ollama Flash', 'Relay K3'])
  const currentClosed = list(toggledGroup(toggledGroup({}, 'local', false), 'relay', true))
  assert.deepEqual(modelNames(currentClosed), ['Ollama Flash'])
  assert.equal(headingOf(currentClosed, 'Relay').props['aria-expanded'], false)
})

test('a heading is a menu item button a keyboard can reach and press', () => {
  const heading = headingOf(menuRows('relay/k3'), 'DeepSeek')
  // `stepMenuFocus` walks button[role^="menuitem"], and a native button takes Enter and
  // Space as a click; a collapsed group renders no rows, so its models leave that walk.
  assert.equal(heading.type, 'button')
  assert.equal(heading.props.type, 'button')
  assert.equal(heading.props.role, 'menuitem')
  assert.equal(heading.props.tabIndex, undefined)
  assert.equal(typeof heading.props.onClick, 'function')
  assert.equal(modelRows(menuRows('relay/k3')).length, 1)
})

test('a search opens every matched group and the manual state returns when it clears', () => {
  const matched = menuModels.filter(model => /flash|k3/i.test(`${model.name} ${model.ref}`))
  const groups = groupModels(matched)
  const list = (filtering, manual, currentId) => ModelGroupList({
    groups, current: 'relay/k3', currentId, defaultModel: undefined, onPick: () => {}, manual, filtering, onToggle: () => {},
  })
  // While a search filters the list, a heading has nothing to collapse and every match shows.
  const searching = list(true, { relay: true }, undefined)
  assert.equal(inside(searching, node => node.props?.role === 'menuitem').length, 0)
  assert.equal(inside(searching, node => node.props?.className === 'bt-model-group').length, 3)
  assert.deepEqual(modelNames(searching), ['DeepSeek Flash', 'Ollama Flash', 'Relay K3'])
  // Clearing it brings back the headings and the state the user left them in: the group
  // they opened stays open, the first group is open because no model is current.
  const cleared = list(false, { relay: true }, undefined)
  assert.equal(headingOf(cleared, 'DeepSeek').props['aria-expanded'], true)
  assert.equal(headingOf(cleared, 'Ollama').props['aria-expanded'], false)
  assert.equal(headingOf(cleared, 'Relay').props['aria-expanded'], true)
  assert.deepEqual(modelNames(cleared), ['DeepSeek Flash', 'Relay K3'])
})

test('a reopened menu starts from the default, not the choices of the menu still leaving', () => {
  // The leaving menu lives through its exit animation and the reopen can land on the same
  // rows; the new opening number must read the default instead of the old choices.
  const previous = { opening: 1, manual: toggledGroup({}, 'local', true) }
  assert.equal(manualFor(previous, 1).local, false)
  assert.deepEqual({ ...manualFor(previous, 2) }, {})
  // A click in the reopened menu builds on that empty state, not on the old one.
  assert.deepEqual({ ...toggledGroup(manualFor(previous, 2), 'relay', false) }, { relay: true })
})

test('the Default mark, the tick and the pick stay on the open group\'s rows', () => {
  const picked = []
  const tree = ModelRows({ roster: menuRoster(), current: 'official/flash', onPick: ref => picked.push(ref) })
  const rows = modelRows(tree)
  assert.deepEqual(Array.from(rows, row => row.children[0].children[0]), ['DeepSeek Flash', 'DeepSeek Pro'])
  assert.equal(nodes(rows[0], node => node.props?.className === 'bt-menu-hint')[0].children[0], 'Default')
  assert.equal(nodes(rows[0], node => node.props?.className === 'bt-model-tick')[0].children.length, 1)
  assert.equal(nodes(rows[1], node => node.props?.className === 'bt-model-tick')[0].children[0], null)
  rows[1].props.onClick()
  assert.deepEqual(picked, ['official/pro'])
})

test('a model that needs a key says so on its row', () => {
  const account = [
    { ref: 'account/m1', provider: 'account', providerName: 'Anbot', name: 'Anbot M1', needsKey: true },
    { ref: 'account/m2', provider: 'account', providerName: 'Anbot', name: 'Anbot M2', needsKey: true },
  ]
  const tree = ModelRows({ roster: menuRoster([...account, ...menuModels]), current: undefined, onPick: () => {} })
  const hints = row => Array.from(nodes(row, node => node.props?.className === 'bt-menu-hint'), node => node.children[0])
  assert.deepEqual(modelRows(tree).map(hints), [['Default', 'Needs an API key'], ['Needs an API key']])
})

// ---- The greeting (the first screen of the first Main Bot) and the entrance ----
const {
  createAccountStore, needsGreeting, quotaText, Greeting, Home, GREETING_CSS, BotMark, StarCluster, SPOTS, calmMotion, livelyMotion,
  holdForEntrance, entranceHeld, entrancePlan, composerOf, playEntrance, restingBox, handoffOf, parkFigure, startEntrance,
  FLIGHT, flightPath, starStarts, flyFigure, fadeFigure, ENTRANCE_CSS,
} = module.exports

// The greeting keeps state and runs effects, so for its tests the React stand-in gets slots;
// a render also runs the effects whose inputs changed, as a commit does.
const stateless = { ...react }
function mount(component, props) {
  const slots = []
  const effects = []
  let cursor = 0
  Object.assign(react, {
    useState(initial) {
      const i = cursor++
      if (!(i in slots)) slots[i] = { value: typeof initial === 'function' ? initial() : initial }
      return [slots[i].value, (next) => { slots[i].value = typeof next === 'function' ? next(slots[i].value) : next }]
    },
    useRef(initial) {
      const i = cursor++
      if (!(i in slots)) slots[i] = { value: { current: initial } }
      return slots[i].value
    },
    useEffect(effect, deps) {
      const i = cursor++
      const last = slots[i]
      if (last?.deps && deps.every((value, index) => Object.is(value, last.deps[index]))) return
      effects.push(() => {
        last?.cleanup?.()
        const cleanup = effect()
        slots[i] = { deps, cleanup: typeof cleanup === 'function' ? cleanup : undefined }
      })
    },
  })
  const view = { props }
  return {
    view,
    render: () => {
      cursor = 0
      const tree = component(view.props)
      for (const effect of effects.splice(0)) effect()
      return tree
    },
    unmount: () => {
      for (const slot of slots) slot?.cleanup?.()
      Object.assign(react, stateless)
    },
  }
}
const settle = () => new Promise(resolve => setImmediate(resolve))
const fireWindow = name => { for (const run of windowEvents.get(name) ?? []) run() }
const words = node => (node === null || node === undefined || typeof node === 'boolean' ? ''
  : Array.isArray(node) ? node.map(words).join('')
    : typeof node === 'object' ? words(node.children) : String(node))
const buttonsOf = tree => nodes(tree, node => node.type === 'button')
const buttonOf = (tree, label) => buttonsOf(tree).find(node => words(node) === label)
const ofClass = (tree, className) => nodes(tree, node => String(node.props.className ?? '').split(' ').includes(className))
const inputsOf = tree => nodes(tree, node => node.type === 'input')

const chief = { id: 'chief', name: 'Chief' }
const quota = { remaining: 750000, unit: 'USD', perUnit: 500000 }
const statusOf = extra => ({ configured: true, name: 'Anbot', signedIn: false, email: '', quota: null, model: undefined, modelCount: 0, keyConfigured: false, ready: false, step: null, ...extra })
const served = [{ ref: 'anbot-account/account-model-1', name: 'Account Model 1' }]
function greeting({ status = statusOf(), actions = {}, onOwn = () => {}, blank = true } = {}) {
  // As on the host, asking for the status answers what was last set.
  const store = createAccountStore({ accountStatus: async () => store.getSnapshot(), ...actions })
  store.set(status)
  const view = mount(Greeting, { bot: chief, sessionId: chief.id, roster: { models: served }, account: store, actions, onOwn, blank })
  return { ...view, store, tree: view.render() }
}
// To the code field: open the card, type an email, ask for the code.
async function toCode(view) {
  buttonOf(view.render(), 'Sign in to your account').props.onClick()
  inputsOf(view.render())[0].props.onChange({ target: { value: 'me@example.com' } })
  buttonOf(view.render(), 'Send code').props.onClick()
  await settle()
  return view.render()
}
const typeCode = (tree, value) => inputsOf(tree)[0].props.onChange({ target: { value } })

test('the first Main Bot opens on the greeting only where the account is set up and nobody is signed in', () => {
  const status = statusOf()
  assert.equal(needsGreeting(status, chief, 'chief'), true)
  assert.equal(needsGreeting(status, { ...chief, model: 'anbot-account/account-model-1' }, 'chief'), true)
  assert.equal(needsGreeting(status, { ...chief, model: 'official/flash' }, 'chief'), false)
  assert.equal(needsGreeting(status, { id: 'writer', name: 'Writer' }, 'chief'), false)
  assert.equal(needsGreeting(statusOf({ signedIn: true }), chief, 'chief'), false)
  assert.equal(needsGreeting({ configured: false, pending: true }, chief, 'chief'), false)
  assert.equal(needsGreeting({ configured: false, pending: false }, chief, 'chief'), false)
  assert.equal(needsGreeting(undefined, chief, 'chief'), false)
  assert.equal(needsGreeting(status, undefined, 'chief'), false)
})

test('the quota reads the way the service counts it, and nothing is estimated', () => {
  assert.equal(quotaText({ remaining: 750000, unit: 'USD', perUnit: 500000 }), '$1.50')
  assert.equal(quotaText({ remaining: 1300000, unit: 'tokens' }), '1.3M tokens')
  assert.equal(quotaText({ remaining: 1250000, unit: 'tokens' }, 'zh-CN'), '125万 tokens')
  // Money without its unit price is not guessed at.
  assert.equal(quotaText({ remaining: 12, unit: 'USD' }), '')
  assert.equal(quotaText({ remaining: 12, unit: 'USD', perUnit: 0 }), '')
  assert.equal(quotaText(undefined), '')
  assert.equal(quotaText({}), '')
  assert.equal(quotaText({ remaining: Number.NaN }), '')
})

test('the account store asks once at a time, tells its readers, and keeps what it knows when a later ask fails', async () => {
  let asks = 0
  const store = createAccountStore({ accountStatus: async () => { asks++; return statusOf() } })
  assert.deepEqual({ ...store.getSnapshot() }, { configured: false, pending: true })
  const seen = []
  const stop = store.subscribe(() => seen.push(store.getSnapshot().signedIn))
  await Promise.all([store.read(), store.read({ fresh: true })])
  assert.equal(asks, 1)
  assert.deepEqual(seen, [false])
  stop()
  store.set(statusOf({ signedIn: true, ready: true }))
  assert.deepEqual(seen, [false])
  assert.deepEqual({ ...store.getSnapshot() }, { ...statusOf({ signedIn: true, ready: true }), pending: false })
  const failing = createAccountStore({ accountStatus: async () => { throw new Error('down') } })
  await failing.read()
  assert.deepEqual({ ...failing.getSnapshot() }, { configured: false, pending: false })
  failing.set(statusOf())
  await failing.read()
  assert.deepEqual({ ...failing.getSnapshot() }, { ...statusOf(), pending: false })
  const none = createAccountStore({})
  await none.read()
  assert.deepEqual({ ...none.getSnapshot() }, { configured: false, pending: false })
})

test('the greeting says who the Bot is and offers the sign-in, with the model card as the other way', () => {
  let own = 0
  const view = greeting({ onOwn: () => { own++ } })
  assert.equal(ofClass(view.tree, 'bt-greet-bubble').length, 1)
  assert.deepEqual(nodes(view.tree, node => node.type === 'p').map(words), [
    "Hi, I'm Chief. Tell me what you want to get done.",
    'I have a team of Bots that do the work for you.',
    'One step before we start: sign in to your account, and your models and quota are set up for you.',
  ])
  assert.deepEqual(buttonsOf(view.tree).map(words), ['Sign in to your account', 'Use my own model'])
  assert.equal(buttonOf(view.tree, 'Sign in to your account').props.className, 'bt-q-submit')
  // No key, no token and no registration: the account is an email and a code.
  assert.doesNotMatch(words(view.tree), /key|token|register|password/iu)
  buttonOf(view.tree, 'Use my own model').props.onClick()
  assert.equal(own, 1)
  view.unmount()
})

test('the sign-in is an email and a code: the sixth digit signs in, and the Bot is set up', async () => {
  const sent = []
  const signed = []
  const drafted = []
  const opened = []
  const actions = {
    accountSendCode: async (email) => { sent.push(email) },
    accountSignIn: async (body) => {
      signed.push({ ...body })
      return statusOf({ signedIn: true, email: body.email, ready: true, step: null, quota, model: { id: 'account-model-1', ref: 'anbot-account/account-model-1' }, modelCount: 2 })
    },
    refreshModels: async () => {},
    draftPrompt: (session, text) => drafted.push([session, text]),
    selectPanel: panel => opened.push(panel),
  }
  const view = greeting({ actions })
  buttonOf(view.tree, 'Sign in to your account').props.onClick()
  let tree = view.render()
  assert.equal(ofClass(tree, 'bt-greet-login').length, 1)
  assert.deepEqual(buttonsOf(tree).map(words), ['', 'Send code'])
  assert.deepEqual(inputsOf(tree).map(input => [input.props.type, input.props.autoComplete]), [['email', 'email']])
  // Nothing is sent for an email that was not typed.
  assert.equal(buttonsOf(tree)[1].props.disabled, true)
  inputsOf(tree)[0].props.onChange({ target: { value: ' me@example.com ' } })
  tree = view.render()
  assert.equal(buttonsOf(tree)[1].props.disabled, false)
  assert.deepEqual(sent, [])
  buttonOf(tree, 'Send code').props.onClick()
  assert.deepEqual(buttonsOf(view.render()).map(words), ['', 'Sending…'])
  await settle()
  tree = view.render()
  assert.deepEqual(sent, [' me@example.com '])
  assert.equal(words(ofClass(tree, 'bt-greet-mail')[0]), 'me@example.com')
  assert.deepEqual(inputsOf(tree).map(input => [input.props.type, input.props.autoComplete, input.props.maxLength]), [['text', 'one-time-code', 6]])
  assert.equal(words(ofClass(tree, 'bt-greet-note')[0]), 'We sent a six-digit code to me@example.com. It signs you in as soon as it is complete.')
  assert.deepEqual(buttonsOf(tree).map(words), ['', 'Another email', 'Send again'])
  // Fewer digits wait, and letters are dropped.
  inputsOf(tree)[0].props.onChange({ target: { value: '24a68' } })
  assert.deepEqual(signed, [])
  assert.equal(inputsOf(view.render())[0].props.value, '2468')
  inputsOf(view.render())[0].props.onChange({ target: { value: '246810' } })
  assert.deepEqual(signed, [{ email: ' me@example.com ', code: '246810' }])
  await settle()
  tree = view.render()
  assert.equal(words(ofClass(tree, 'bt-greet-line')[0]), 'Your models and quota are set up')
  assert.ok(words(tree).includes('All set. You are on Account Model 1, with $1.50 left. Tell me the first thing you want to do.'))
  assert.deepEqual(nodes(tree, node => node.type === 'strong').map(words), ['Account Model 1', '$1.50'])
  assert.ok(!words(tree).includes('could not be read'))
  assert.deepEqual(buttonsOf(tree).map(words), ['Look something up for me', 'Create a Bot that writes my copy', 'Open the workbench'])
  buttonsOf(tree)[0].props.onClick()
  buttonsOf(tree)[2].props.onClick()
  assert.deepEqual(drafted, [['chief', 'Look something up for me']])
  assert.deepEqual(opened, ['workbench'])
  view.unmount()
})

test('while the host signs in, the line names the step that is on', async () => {
  let status = statusOf()
  let finish = () => {}
  const view = greeting({
    status,
    actions: {
      accountStatus: async () => status,
      accountSendCode: async () => {},
      accountSignIn: () => new Promise((resolve) => { finish = resolve }),
    },
  })
  typeCode(await toCode(view), '246810')
  let tree = view.render()
  const now = tree => words(ofClass(tree, 'bt-greet-now')[0])
  const cluster = tree => nodes(tree, node => node.type === StarCluster)[0]
  assert.equal(now(tree), 'Checking the code')
  assert.equal(cluster(tree).props.count, 1)
  assert.equal(cluster(tree).props.running, true)
  for (const [step, word, count] of [['models', 'Preparing your models', 2], ['quota', 'Reading your quota', 3]]) {
    status = statusOf({ signedIn: true, step })
    view.store.set(status)
    tree = view.render()
    assert.equal(now(tree), word)
    assert.equal(cluster(tree).props.count, count)
  }
  assert.ok(intervals.size > 0)
  // A status read still on its way answers what `status` holds, so it holds the finished one.
  status = statusOf({ signedIn: true, ready: true, step: null, quota })
  finish(status)
  await settle()
  tree = view.render()
  assert.equal(words(ofClass(tree, 'bt-greet-line')[0]), 'Your models and quota are set up')
  assert.equal(intervals.size, 0)
  view.unmount()
})

test('a wrong code keeps the card and says so; "Another email" and Close start over', async () => {
  const actions = { accountSendCode: async () => {}, accountSignIn: async () => { throw new Error('The code is wrong') } }
  const view = greeting({ actions })
  typeCode(await toCode(view), '000000')
  await settle()
  let tree = view.render()
  assert.deepEqual(ofClass(tree, 'bt-secret-error').map(words), ['The code is wrong'])
  assert.equal(nodes(tree, node => node.props.role === 'alert').length, 1)
  assert.equal(ofClass(tree, 'bt-greet-line').length, 0)
  assert.deepEqual(buttonsOf(tree).map(words), ['', 'Another email', 'Send again'])
  buttonOf(tree, 'Another email').props.onClick()
  tree = view.render()
  assert.equal(ofClass(tree, 'bt-greet-mail').length, 0)
  assert.deepEqual(inputsOf(tree).map(input => input.props.autoComplete), ['email'])
  assert.equal(ofClass(tree, 'bt-secret-error').length, 0)
  buttonsOf(tree)[0].props.onClick()
  assert.deepEqual(buttonsOf(view.render()).map(words), ['Sign in to your account', 'Use my own model'])
  view.unmount()
})

test('a sign-in that left the models unset says why and offers to try again; signing out brings the greeting back', async () => {
  let tries = 0
  const actions = {
    accountSendCode: async () => {},
    accountSignIn: async () => statusOf({ signedIn: true, ready: false, reason: 'The model list could not be read' }),
    accountPrepare: async () => { tries++; return statusOf({ signedIn: true, ready: true, step: null, quota }) },
  }
  const view = greeting({ actions })
  typeCode(await toCode(view), '246810')
  await settle()
  let tree = view.render()
  assert.ok(words(tree).includes('This Anbot account has no usable model or quota yet.'))
  assert.equal(buttonOf(tree, 'Try again'), undefined)
  assert.ok(buttonOf(tree, 'Use my own model'))
  assert.doesNotMatch(words(tree), /API key|key card|relay|base URL/iu)
  // It sits where the other stages sit: in the dock above the composer, not centred with it.
  assert.equal('data-seat' in ofClass(tree, 'bt-model-dock')[0].props, false)
  // The card asks once as it opens. When that answers ready, the card leaves on its own.
  await settle()
  tree = view.render()
  assert.equal(tries, 1)
  assert.equal(words(ofClass(tree, 'bt-greet-line')[0]), 'Your models and quota are set up')
  view.store.set(statusOf())
  // The card follows the host in an effect: one render runs it, the next shows the greeting.
  view.render()
  assert.deepEqual(buttonsOf(view.render()).map(words), ['Sign in to your account', 'Use my own model'])
  view.unmount()
})

test('a signed-in account with no usable model asks once, then again when the window returns', async () => {
  let tries = 0
  let ready = false
  const actions = {
    accountPrepare: async () => {
      tries += 1
      return statusOf({ signedIn: true, ready, step: null, quota: ready ? quota : null, model: { id: 'account-model-1', ref: 'anbot-account/account-model-1' } })
    },
  }
  const view = greeting({ status: statusOf({ signedIn: true, ready: false, reason: 'The account service did not set the account up' }), actions })
  assert.ok(words(view.tree).includes('This Anbot account has no usable model or quota yet.'))
  assert.equal(buttonOf(view.tree, 'Try again'), undefined)
  assert.ok(buttonOf(view.tree, 'Use my own model'))
  await settle()
  assert.equal(tries, 1)
  assert.ok(words(view.render()).includes('This Anbot account has no usable model or quota yet.'))
  ready = true
  fireWindow('focus')
  await settle()
  assert.equal(tries, 2)
  assert.ok(words(view.render()).includes('Your models and quota are set up'))
  view.unmount()
})

test('a quota that could not be read is said, not guessed', async () => {
  const actions = {
    accountSendCode: async () => {},
    accountSignIn: async () => statusOf({ signedIn: true, ready: true, step: null, model: { id: 'account-model-1' } }),
  }
  const view = greeting({ actions })
  typeCode(await toCode(view), '246810')
  await settle()
  const text = words(view.render())
  assert.ok(text.includes('All set. You are on account-model-1. Tell me the first thing you want to do.'))
  assert.ok(text.includes('The quota could not be read just now.'))
  assert.ok(text.includes('Your models are set up'))
  assert.ok(!text.includes('Your models and quota are set up'))
  assert.ok(!text.includes('$'))
  view.unmount()
})

test('where the account is set up, the first Main Bot without a model opens on the greeting', async () => {
  const status = statusOf()
  const views = []
  const opened = (bot, { pending = false, models: list = models, status: own = status, asks = () => {} } = {}) => {
    const store = createAccountStore({ accountStatus: async () => { asks(); return own } })
    if (!pending) store.set(own)
    const actions = { accountStore: store, refreshModels: async () => {}, updateBot: async () => {} }
    const view = mount(ModelChoiceDock, {
      sessionId: bot.id,
      useRoster: select => select({ ready: true, byId: { [bot.id]: bot }, models: list, defaultModel: list[0].ref, mainBotId: 'chief' }),
      useAccount: harnessAccount,
      actions,
    })
    views.push(view)
    view.render()
    return { view, tree: view.render(), store, actions }
  }
  const greetingOf = tree => nodes(tree, node => node.type === Greeting)[0]
  const first = opened(chief)
  assert.ok(greetingOf(first.tree))
  assert.equal(greetingOf(first.tree).props.bot, chief)
  assert.equal(greetingOf(first.tree).props.account, first.store)
  assert.equal(greetingOf(first.tree).props.actions, first.actions)
  // "Use my own model" brings the model card back, for this chat.
  greetingOf(first.tree).props.onOwn()
  const own = first.view.render()
  assert.equal(greetingOf(own), undefined)
  assert.ok(buttonOf(own, 'DeepSeek Flash'))
  // While the status is still being read, the chat waits instead of showing the model card.
  assert.equal(opened(chief, { pending: true }).tree, null)
  // A model of its own, a lost model and another Bot's chat keep what they had.
  assert.equal(greetingOf(opened({ ...chief, model: 'official/flash' }).tree), undefined)
  const lost = opened({ ...chief, model: 'gone/flash' })
  assert.equal(greetingOf(lost.tree), undefined)
  assert.ok(words(lost.tree).includes('flash is not available anymore.'))
  assert.equal(greetingOf(opened({ id: 'writer', name: 'Writer' }).tree), undefined)
  // Signed out after an earlier sign-in left the Bot on the account's route: the greeting
  // again, once the status is asked for, and no model card while it is being read.
  const onRoute = { ...chief, model: 'anbot-account/account-model-1' }
  let asks = 0
  const route = { models: served, asks: () => { asks += 1 } }
  const routed = opened(onRoute, route)
  await settle()
  assert.equal(asks, 1)
  assert.ok(greetingOf(routed.tree))
  assert.equal(opened(onRoute, { ...route, pending: true }).tree, null)
  // Signed in on that route: an ordinary chat, on its home greeting while nothing was said in it.
  const signed = { ...route, status: statusOf({ signedIn: true, ready: true }) }
  assert.equal(greetingOf(opened(onRoute, signed).tree), undefined)
  assert.equal(opened(onRoute, signed).tree.type, Home)
  assert.equal(opened({ ...onRoute, lastAt: 1 }, signed).tree, null)
  // Another Bot on the account's route is not the greeting's chat.
  assert.equal(greetingOf(opened({ id: 'writer', name: 'Writer', model: 'anbot-account/account-model-1' }, route).tree), undefined)
  // A Bot that comes to have no model of its own while its chat is open: the status is read
  // then, and the chat opens on the greeting.
  const withModel = { ready: true, byId: { chief: { ...chief, model: 'official/flash' } }, models, defaultModel: models[0].ref, mainBotId: 'chief' }
  const bare = { ...withModel, byId: { chief } }
  let reads = 0
  const clearing = mount(ModelChoiceDock, {
    sessionId: 'chief', useRoster: select => select(withModel), useAccount: harnessAccount,
    actions: { accountStore: createAccountStore({ accountStatus: async () => { reads += 1; return status } }), refreshModels: async () => {}, updateBot: async () => {} },
  })
  views.push(clearing)
  clearing.render()
  assert.equal(reads, 0)
  assert.equal(greetingOf(clearing.render()), undefined)
  clearing.view.props.useRoster = select => select(bare)
  clearing.render()
  await settle()
  clearing.render()
  assert.equal(reads, 1)
  assert.ok(greetingOf(clearing.render()))
  for (const view of views) view.unmount()
})

// ---- The home greeting: the first Main Bot's chat once it can run, until something is said ----

// What DSH says of the Session it hands the slot: a conversation nothing was said in yet is
// blank, and the first message flips `promptAttempted` before it is durable.
const BLANK = { blank: true, promptAttempted: false, running: false }
const FIRST_SENT = { blank: true, promptAttempted: true, running: false }
const RUNNING = { blank: true, promptAttempted: false, running: true }
const WITH_HISTORY = { blank: false, promptAttempted: true, running: false }

// The dock of the first Main Bot's chat, with the roster around it.
function home({ bot = { id: 'chief', name: 'Chief', model: 'official/flash' }, roster = {}, session = BLANK, actions = {} } = {}) {
  const drafted = []
  const opened = []
  const tree = ModelChoiceDock({
    sessionId: bot.id, session,
    useRoster: select => select({ ready: true, byId: { [bot.id]: bot }, models, defaultModel: models[0].ref, mainBotId: 'chief', ...roster }),
    useAccount: harnessAccount,
    actions: { draftPrompt: (id, text) => { drafted.push([id, text]) }, selectPanel: name => { opened.push(name) }, setProviderKey: () => {}, ...actions },
  })
  // The React stand-in does not expand a component, so the greeting is rendered here.
  const found = homeOf(tree)
  return { tree, drafted, opened, greeting: found === undefined ? null : found.type(found.props) }
}
const homeOf = tree => nodes(tree, node => node.type === Home)[0]

test('the key card leaves with the first message, as the greeting does', () => {
  // The model the Bot was given has no key, and no other model can run.
  const bot = { id: 'chief', name: 'Chief', model: 'official/pro' }
  const opened = session => ModelChoiceDock({
    sessionId: bot.id, session,
    useRoster: select => select({ ready: true, byId: { chief: bot }, models: keyless, mainBotIds: ['chief'] }),
    actions: { setProviderKey: () => {} },
  })
  const keyCards = tree => nodes(tree, node => node.type === ModelKeyCard).length
  assert.equal(keyCards(opened(BLANK)), 1)
  // A chat something was said in has its failed turn to say what is missing.
  assert.equal(opened(FIRST_SENT), null)
  assert.equal(opened(WITH_HISTORY), null)
  // Where the host says nothing of the Session, the chat counts as one nothing was said in.
  assert.equal(keyCards(opened(undefined)), 1)
})

test('the first Main Bot\'s chat opens on a greeting with three starters while nothing was said in it', () => {
  const { greeting, drafted, opened } = home()
  assert.ok(greeting)
  // The greeting is one message of the Bot's own, with the mark a message carries; its two
  // sentences are the message's paragraphs.
  assert.equal(nodes(greeting, node => node.type === BotMark)[0].props.size, 22)
  assert.deepEqual(ofClass(greeting, 'bt-greet-bubble')[0].children.map(words),
    ["Hi, I'm Chief. Tell me what you want to get done.", 'I have a team of Bots that do the work for you.'])
  const chips = nodes(greeting, node => node.props.className === 'bt-model-chip')
  assert.deepEqual(chips.map(words), ['Look something up for me', 'Create a Bot that writes my copy', 'Open the workbench'])
  // A starter is drafted into the composer, not sent; the third opens the workbench.
  for (const chip of chips) chip.props.onClick()
  assert.deepEqual(drafted, [['chief', 'Look something up for me'], ['chief', 'Create a Bot that writes my copy']])
  assert.deepEqual(opened, ['workbench'])
  // No model-written message stands in for the greeting.
  assert.equal(nodes(greeting, node => node.type === Greeting).length, 0)
  assert.equal('data-seat' in nodes(greeting, node => node.props.className === 'bt-model-dock')[0].props, false)
})

test('the greeting goes with the first message: DSH says so on the Session before the message is durable, and the roster says so where DSH hands no Session', () => {
  for (const session of [FIRST_SENT, RUNNING, WITH_HISTORY]) {
    assert.equal(homeOf(home({ session }).tree), undefined, JSON.stringify(session))
  }
  // A host that hands no Session (null stands for a prop that is not passed): the roster says
  // whether anything was said, as it does for the key card. An empty chat's tail is lastAt: 0.
  const unsaidChat = { id: 'chief', name: 'Chief', model: 'official/flash', lastAt: 0 }
  assert.equal(homeOf(home({ session: null }).tree).type, Home)
  assert.equal(homeOf(home({ session: null, bot: unsaidChat }).tree).type, Home)
  assert.equal(homeOf(home({ session: null, bot: { ...unsaidChat, lastAt: 1 } }).tree), undefined)
  assert.equal(homeOf(home({ session: null, bot: { ...unsaidChat, parts: ['an-earlier-part'] } }).tree), undefined)
})

test('where DSH hands no Session, the card that says the models are set up goes by the roster too', () => {
  const onRoute = { ...chief, model: 'anbot-account/account-model-1' }
  const rosterOf = bot => select => select({ ready: true, byId: { chief: bot }, models: served, defaultModel: served[0].ref, mainBotId: 'chief' })
  const store = createAccountStore({ accountStatus: async () => store.getSnapshot() })
  store.set(statusOf({ step: null, modelCount: 2 }))
  const view = mount(ModelChoiceDock, { sessionId: onRoute.id, session: null, useRoster: rosterOf(onRoute), useAccount: harnessAccount, actions: { accountStore: store, refreshModels: async () => {}, updateBot: async () => {} } })
  const greetingIn = tree => nodes(tree, node => node.type === Greeting)[0]
  // The chat opens on the sign-in way, which does not need the roster's say.
  assert.ok(greetingIn(view.render()))
  // The sign-in is made and nothing was said yet: the card that says the setup is done belongs to the chat.
  store.set(statusOf({ signedIn: true, ready: true, step: null, modelCount: 2 }))
  assert.equal(greetingIn(view.render()).props.blank, true)
  // The roster says something was said meanwhile.
  view.view.props.useRoster = rosterOf({ ...onRoute, lastAt: 1 })
  assert.equal(greetingIn(view.render()).props.blank, false)
  // The roster says the chat has an earlier part and no last message of its own.
  view.view.props.useRoster = rosterOf({ ...onRoute, parts: ['an-earlier-part'] })
  assert.equal(greetingIn(view.render()).props.blank, false)
  view.unmount()
})

test('another Bot\'s chat, a Bot that talked before, and a model that cannot run open without the greeting', () => {
  assert.equal(homeOf(home({ bot: { id: 'writer', name: 'Writer', model: 'official/flash' }, roster: { mainBotId: 'chief' } }).tree), undefined)
  assert.equal(homeOf(home({ bot: { id: 'chief', name: 'Chief', model: 'official/flash', parts: ['an-earlier-part'] } }).tree), undefined)
  // Its own model has no key: the key is asked for, as the greeting would have nothing to run on.
  const keylessHome = home({ roster: { models: keyless } })
  assert.equal(homeOf(keylessHome.tree), undefined)
  assert.ok(nodes(keylessHome.tree, node => node.type === ModelKeyCard)[0])
  // A local agent's chat keeps its own repair card when the agent is gone.
  assert.equal(homeOf(home({ bot: { id: 'chief', name: 'Chief', model: 'local-opencode/default' } }).tree), undefined)
  // An agent that is there is a model the Bot can run on: the greeting opens on it as on any other.
  const agent = home({ bot: { id: 'chief', name: 'Chief', model: 'local-opencode/default' }, roster: { models: [...models, { ref: 'local-opencode/default', provider: 'local-opencode', providerName: 'OpenCode', name: 'Default' }] } })
  assert.ok(agent.greeting)
  // The Bot's own model has no key while another model can run: nothing stands in the chat.
  const chosenKeyless = home({ bot: { ...chief, model: 'official/pro' }, roster: { models: [{ ...keyless[0], needsKey: false }, keyless[1]] } })
  assert.equal(chosenKeyless.greeting, null)
  assert.equal(chosenKeyless.tree, null)
})

test('the card that says the models are set up goes with the first message, as the Session says', () => {
  const onRoute = { ...chief, model: 'anbot-account/account-model-1' }
  const store = createAccountStore({ accountStatus: async () => store.getSnapshot() })
  store.set(statusOf())
  const view = mount(ModelChoiceDock, {
    sessionId: onRoute.id, session: BLANK,
    useRoster: select => select({ ready: true, byId: { chief: onRoute }, models: served, defaultModel: served[0].ref, mainBotId: 'chief' }),
    useAccount: harnessAccount,
    actions: { accountStore: store, refreshModels: async () => {}, updateBot: async () => {} },
  })
  const greetingIn = tree => nodes(tree, node => node.type === Greeting)[0]
  // The chat opened on the sign-in way; the sign-in is made, and nothing was said yet.
  assert.equal(greetingIn(view.render()).props.blank, true)
  store.set(statusOf({ signedIn: true, ready: true, step: null }))
  assert.equal(greetingIn(view.render()).props.blank, true)
  // The first message: the Session says so before the message is durable, and the card goes with it.
  view.view.props.session = FIRST_SENT
  assert.equal(greetingIn(view.render()).props.blank, false)
  view.unmount()
})

test('every card of the first screen sits in the dock above the composer: nothing is centred with it', async () => {
  // styles.js pins the composer to the bottom of a conversation nothing was said in, and the
  // cards of the first screen sit in the dock above it. Greeting and composer were centred
  // together once; the owner chose the low place (2026-12-06).
  assert.doesNotMatch(GREETING_CSS, /justify-content:safe center/u)
  // The cards take the bottom, but a card taller than the column keeps its top reachable.
  assert.ok(GREETING_CSS.includes('[data-content-phase=hero] [class*="_scrollBody"]:has(.bt-model-dock){justify-content:safe flex-end!important}'))
  assert.doesNotMatch(GREETING_CSS, /data-seat/u)
  const seats = tree => nodes(tree, node => node.props.className === 'bt-model-dock').map(node => node.props['data-seat'])
  assert.deepEqual(seats(greeting().tree), [undefined])
  assert.deepEqual(seats(home().greeting), [undefined])
  const signedIn = greeting({ actions: { accountSendCode: async () => {}, accountSignIn: async () => statusOf({ signedIn: true, ready: true, step: null }) } })
  typeCode(await toCode(signedIn), '246810')
  await settle()
  assert.deepEqual(seats(signedIn.render()), [undefined])
  signedIn.unmount()
})

test('the card that says the models are set up stays only until something is said in the chat', async () => {
  const actions = {
    accountSendCode: async () => {},
    accountSignIn: async () => statusOf({ signedIn: true, ready: true, step: null, model: { id: 'account-model-1' } }),
  }
  // A chat that already has messages, signed in from the account menu: no card above the composer.
  const said = greeting({ actions, blank: false })
  typeCode(await toCode(said), '246810')
  await settle()
  assert.equal(said.render(), null)
  said.unmount()
  // The way into the sign-in does not depend on the conversation: it is shown either way.
  const again = greeting({ actions, blank: false })
  assert.ok(buttonOf(again.render(), 'Sign in to your account'))
  again.unmount()
})

test('DSH lists no model of the account route once its key is gone; the chat still opens on the greeting while the route is there', () => {
  const onRoute = { ...chief, model: 'anbot-account/account-model-1' }
  const opened = (status, listed) => {
    const store = createAccountStore({ accountStatus: async () => status })
    store.set(status)
    const view = mount(ModelChoiceDock, {
      sessionId: onRoute.id,
      useRoster: select => select({ ready: true, byId: { chief: onRoute }, models: listed, mainBotId: 'chief' }),
      useAccount: harnessAccount,
      actions: { accountStore: store, refreshModels: async () => {}, updateBot: async () => {}, setProviderKey: () => {} },
    })
    view.render()
    return { view, tree: view.render() }
  }
  const greetingOf = tree => nodes(tree, node => node.type === Greeting)[0]
  // After a sign-out and a restart: no key anywhere, so DSH offers no model at all.
  const kept = opened(statusOf({ modelCount: 2 }), [])
  assert.ok(greetingOf(kept.tree))
  kept.view.unmount()
  // The route is not in the catalog (its key is missing, so DSH lists no model of it). That
  // does not hide the greeting, and it does not ask for the route's key.
  const gone = opened(statusOf({ modelCount: 0 }), models)
  assert.ok(greetingOf(gone.tree))
  assert.equal(nodes(gone.tree, node => node.type === ModelKeyCard).length, 0)
  assert.equal(words(gone.tree).includes('not available anymore'), false)
  gone.view.unmount()
})

// The dock of the first Main Bot's chat on the account's route, with the account's status set.
function onAccountRoute(status, list = models, onRoute = { ...chief, model: 'anbot-account/account-model-1' }) {
  const store = createAccountStore({ accountStatus: async () => status })
  store.set(status)
  const view = mount(ModelChoiceDock, {
    sessionId: onRoute.id,
    useRoster: select => select({ ready: true, byId: { chief: onRoute }, models: list, mainBotId: 'chief' }),
    useAccount: harnessAccount,
    actions: { accountStore: store, refreshModels: async () => {}, updateBot: async () => {}, setProviderKey: () => {} },
  })
  view.render()
  return { view, store, tree: view.render() }
}
const greetingIn = tree => nodes(tree, node => node.type === Greeting)[0]
const shownWords = greeting => words(greeting.type(greeting.props))

test('a signed-in account route whose models are not set up opens on the way to try them again, whatever the catalog lists', () => {
  // The key was removed in Settings while somebody is signed in, or a setup did not finish:
  // DSH lists no model of the route. The way back is the greeting's own.
  const status = statusOf({ signedIn: true, ready: false, keyConfigured: false, modelCount: 2, step: null, reason: 'The models are not connected yet' })
  for (const list of [models, []]) {
    const { view, tree } = onAccountRoute(status, list)
    const greeting = greetingIn(tree)
    assert.ok(greeting, 'no greeting in the chat')
    assert.ok(shownWords(greeting).includes('This Anbot account has no usable model or quota yet.'))
    assert.equal(shownWords(greeting).includes('Try again'), false)
    assert.ok(shownWords(greeting).includes('Use my own model'))
    view.unmount()
  }
})

test('a sign-in that is on keeps its greeting, and a chat opened meanwhile joins it at its step', async () => {
  // The host says "signed in" from the moment it has the session, before the route has its key.
  const signing = statusOf({ signedIn: true, step: 'models', ready: false, keyConfigured: false, modelCount: 2 })
  // The dock keeps the greeting mounted while the host signs in.
  const first = onAccountRoute(statusOf({ step: null, modelCount: 2 }))
  assert.ok(greetingIn(first.tree))
  first.store.set(signing)
  assert.ok(greetingIn(first.view.render()), 'the greeting left while the sign-in was on')
  first.view.unmount()
  const joined = onAccountRoute(signing)
  assert.ok(greetingIn(joined.tree))
  joined.view.unmount()
  // The card itself, mounted before the sign-in began: it follows the sign-in to its step. It is
  // read mounted, not rendered anew from its props.
  const open = greeting({ status: statusOf({ step: null, modelCount: 2 }) })
  assert.ok(buttonOf(open.tree, 'Sign in to your account'))
  open.store.set(signing)
  open.render()
  await settle()
  open.render()
  assert.equal(words(ofClass(open.render(), 'bt-greet-now')[0]), 'Preparing your models')
  open.unmount()
  // A chat opened while the sign-in is on joins it at its step.
  const later = greeting({ status: signing })
  assert.equal(words(ofClass(later.tree, 'bt-greet-now')[0]), 'Preparing your models')
  later.unmount()
})

test('a chat that joined a sign-in made from another window settles when the host is done', async () => {
  const joined = greeting({ status: statusOf({ signedIn: true, step: 'models', ready: false, keyConfigured: false, modelCount: 2 }) })
  assert.equal(words(ofClass(joined.tree, 'bt-greet-now')[0]), 'Preparing your models')
  // The host is done: the step is gone. The card follows by itself, with no sign-in made here.
  joined.store.set(statusOf({ signedIn: true, ready: true, step: null, modelCount: 2 }))
  joined.render()
  await settle()
  assert.equal(words(ofClass(joined.render(), 'bt-greet-now')[0]), 'Your models are set up')
  joined.unmount()
})

test('a chat opened while another window is checking the code opens on that step', () => {
  const later = greeting({ status: statusOf({ step: 'code', modelCount: 2 }) })
  assert.equal(words(ofClass(later.tree, 'bt-greet-now')[0]), 'Checking the code')
  later.unmount()
})

test('a card that joined a sign-in keeps the login step when the host signs out, not the greeting', async () => {
  const joined = greeting({ status: statusOf({ signedIn: true, step: 'code', ready: false, keyConfigured: false, modelCount: 2 }) })
  assert.equal(words(ofClass(joined.tree, 'bt-greet-now')[0]), 'Checking the code')
  // Another window's sign-in ended while this card waited at the code step: the host says
  // signed out with no step, and the card goes to the login form, not the greeting.
  joined.store.set(statusOf({ step: null, modelCount: 2 }))
  joined.render()
  await settle()
  const tree = joined.render()
  assert.equal(inputsOf(tree).length, 1)
  assert.equal(buttonOf(tree, 'Sign in to your account'), undefined)
  joined.unmount()
})

test('a login form open while nobody is signed in stays open when the effect runs again', async () => {
  const open = greeting({ status: statusOf({ step: null, modelCount: 2 }) })
  buttonOf(open.render(), 'Sign in to your account').props.onClick()
  assert.equal(inputsOf(open.render()).length, 1)
  // The same status read again: nobody signed in, no step. The form is what the card keeps.
  open.store.set(statusOf({ step: null, modelCount: 2 }))
  open.render()
  await settle()
  assert.equal(inputsOf(open.render()).length, 1)
  assert.equal(buttonOf(open.render(), 'Sign in to your account'), undefined)
  open.unmount()
})

test('a status read during the code send is taken once the send is over', async () => {
  let release
  const gate = new Promise(resolve => { release = resolve })
  const view = greeting({
    status: statusOf({ step: null, modelCount: 2 }),
    actions: { accountSendCode: async () => { await gate } },
  })
  buttonOf(view.render(), 'Sign in to your account').props.onClick()
  inputsOf(view.render())[0].props.onChange({ target: { value: 'me@example.com' } })
  buttonOf(view.render(), 'Send code').props.onClick()
  // A sign-in made from another window lands while this one waits for the sent answer.
  view.store.set(statusOf({ signedIn: true, step: 'models', ready: false, keyConfigured: false, modelCount: 2 }))
  view.render()
  await settle()
  assert.equal(inputsOf(view.render()).length, 1, 'the login form stays while the send waits')
  release()
  await settle()
  view.render()
  assert.equal(words(ofClass(view.render(), 'bt-greet-now')[0]), 'Preparing your models')
  view.unmount()
})

test('a card that is open reads the account status when the window comes back to the front', async () => {
  let status = statusOf({ step: null, modelCount: 2 })
  let reads = 0
  const view = greeting({ status, actions: { accountStatus: async () => { reads += 1; return status } } })
  assert.equal(reads, 0)
  status = statusOf({ signedIn: true, step: 'models', ready: false, keyConfigured: false, modelCount: 2 })
  fireWindow('focus')
  await settle()
  assert.equal(reads, 1)
  view.render()
  assert.equal(words(ofClass(view.render(), 'bt-greet-now')[0]), 'Preparing your models')
  // The step that is on reads the status once more, as a signing card does.
  await settle()
  const seen = reads
  // Unmounted, the window event is no longer heard.
  view.unmount()
  status = statusOf({ step: null, modelCount: 2 })
  fireWindow('focus')
  await settle()
  assert.equal(reads, seen)
})

test('a card that is open follows the host: a setup that stopped opens on the way to try again, and a sign-out on the way in', async () => {
  const done = statusOf({ signedIn: true, ready: true, step: null, modelCount: 2 })
  const open = greeting({ status: done })
  assert.equal(words(ofClass(open.tree, 'bt-greet-now')[0]), 'Your models are set up')
  // The key is removed in Settings while this card is open, and the status is read again.
  open.store.set(statusOf({ signedIn: true, ready: false, step: null, modelCount: 2, reason: 'The models are not connected yet' }))
  open.render()
  await settle()
  const stopped = open.render()
  assert.ok(words(stopped).includes('This Anbot account has no usable model or quota yet.'))
  assert.equal(buttonOf(stopped, 'Try again'), undefined)
  assert.ok(buttonOf(stopped, 'Use my own model'))
  // The host is set up again.
  open.store.set(done)
  open.render()
  await settle()
  assert.equal(words(ofClass(open.render(), 'bt-greet-now')[0]), 'Your models are set up')
  // Signed out from the account menu: the way into the sign-in is back.
  open.store.set(statusOf({ step: null, modelCount: 2 }))
  open.render()
  await settle()
  assert.deepEqual(buttonsOf(open.render()).map(words), ['Sign in to your account', 'Use my own model'])
  open.unmount()
})

test('a card with its own login form open keeps it while nobody is signed in, and drops it for a sign-in made elsewhere', async () => {
  const signedOut = statusOf({ step: null, modelCount: 2 })
  const open = greeting({ status: signedOut })
  buttonOf(open.render(), 'Sign in to your account').props.onClick()
  open.render()
  assert.equal(inputsOf(open.render()).length, 1)
  // The status is read again and says the same: the form stays.
  open.store.set(signedOut)
  open.render()
  await settle()
  assert.equal(inputsOf(open.render()).length, 1)
  // Somebody signs in from another window: the form is of no use now.
  open.store.set(statusOf({ signedIn: true, step: 'models', ready: false, keyConfigured: false, modelCount: 2 }))
  open.render()
  await settle()
  open.render()
  assert.equal(words(ofClass(open.render(), 'bt-greet-now')[0]), 'Preparing your models')
  open.unmount()
})

test('a window opened after a sign-in that stopped before the Bot got its model opens on the way to try again', () => {
  // The setup did not finish, so no model of the route was written to the Bot: the chat has
  // no model to name the route. The way back is still the greeting's own, not a model picker.
  const status = statusOf({ signedIn: true, ready: false, keyConfigured: false, modelCount: 2, step: null, reason: 'The models are not connected yet' })
  const { view, tree } = onAccountRoute(status, models, { ...chief, model: undefined })
  const greeting = greetingIn(tree)
  assert.ok(greeting, 'no greeting in the chat')
  assert.ok(shownWords(greeting).includes('This Anbot account has no usable model or quota yet.'))
  assert.equal(shownWords(greeting).includes('Try again'), false)
  assert.ok(shownWords(greeting).includes('Use my own model'))
  view.unmount()
})

test('where the account is set up, the first Main Bot on the account route opens on the greeting, not on a card for a key', async () => {
  const status = statusOf()
  const accountModels = [{ ref: 'anbot-account/account-model-1', provider: 'anbot-account', providerName: 'Anbot', name: 'Account Model 1', needsKey: true }]
  const onRoute = { ...chief, model: 'anbot-account/account-model-1' }
  const views = []
  // The sign-in was ended and the key is gone, as after a sign-out: the account's status says
  // so, and the way back is a sign-in.
  const opened = ({ pending = false, service = true } = {}) => {
    const store = createAccountStore(service ? { accountStatus: async () => status } : {})
    if (!pending) store.set(status)
    const actions = { accountStore: store, refreshModels: async () => {}, updateBot: async () => {}, setProviderKey: () => {} }
    const view = mount(ModelChoiceDock, {
      sessionId: onRoute.id,
      useRoster: select => select({ ready: true, byId: { chief: onRoute }, models: accountModels, defaultModel: accountModels[0].ref, mainBotId: 'chief' }),
      useAccount: harnessAccount,
      actions,
    })
    views.push(view)
    return { view, tree: view.render(), store }
  }
  const greetingOf = tree => nodes(tree, node => node.type === Greeting)[0]
  const keyCards = tree => nodes(tree, node => node.type === ModelKeyCard)
  const known = opened()
  assert.ok(greetingOf(known.tree))
  assert.equal(keyCards(known.tree).length, 0)
  // The status was not read yet: the chat waits rather than showing a card, then opens on the greeting.
  const reading = opened({ pending: true })
  assert.equal(reading.tree, null)
  await settle()
  assert.equal(reading.store.getSnapshot().signedIn, false)
  const after = reading.view.render()
  assert.ok(greetingOf(after))
  assert.equal(keyCards(after).length, 0)
  // A status read that failed, or that answered "not configured", still has the route in
  // the catalog. The chat stays on the greeting. It does not ask for that route's key.
  const none = opened({ pending: true, service: false })
  await settle()
  const failed = none.view.render()
  assert.ok(greetingOf(failed))
  assert.equal(keyCards(failed).length, 0)
  assert.equal(words(failed).includes('API key'), false)
  // "Use my own model" leaves the greeting. The account route is still not a key to paste.
  greetingOf(failed).props.onOwn()
  const own = none.view.render()
  assert.equal(greetingOf(own), undefined)
  assert.equal(keyCards(own).length, 0)
  // No model of its own, and the only model that needs a key is the account route.
  const bare = { ...chief }
  const bareView = mount(ModelChoiceDock, {
    sessionId: bare.id,
    useRoster: select => select({ ready: true, byId: { chief: bare }, models: accountModels, mainBotIds: ['chief'] }),
    useAccount: harnessAccount,
    actions: { accountStore: createAccountStore({}), refreshModels: async () => {}, updateBot: async () => {}, setProviderKey: () => {} },
  })
  views.push(bareView)
  bareView.render()
  await settle()
  const bareTree = bareView.render()
  assert.ok(greetingOf(bareTree))
  assert.equal(keyCards(bareTree).length, 0)
  const store = createAccountStore({})
  store.set({ configured: false, pending: false })
  let owned = false
  const login = mount(Greeting, {
    bot: chief, sessionId: chief.id, roster: { models: accountModels }, account: store, actions: {}, onOwn: () => { owned = true }, blank: true,
  })
  views.push(login)
  // A build with no account service offers no sign-in at all: the route in the catalog is a
  // leftover of an earlier build, and a form it opened could never finish. The greet step keeps
  // the way to use another model.
  const form = login.render()
  assert.equal(buttonOf(form, 'Sign in to your account'), undefined)
  assert.deepEqual(inputsOf(form).map(input => input.props.autoComplete), [])
  assert.equal(buttonOf(form, 'No account yet? Create one'), undefined)
  assert.ok(buttonOf(form, 'Use my own model'))
  buttonOf(form, 'Use my own model').props.onClick()
  assert.equal(owned, true)
  // A configured password account opens on the same form.
  const passwordStore = createAccountStore({})
  passwordStore.set(statusOf({ signIn: 'password', modelCount: 2 }))
  const password = mount(Greeting, {
    bot: chief, sessionId: chief.id, roster: { models: accountModels }, account: passwordStore, actions: {}, onOwn: () => {}, blank: true,
  })
  views.push(password)
  const passwordForm = password.render()
  assert.deepEqual(inputsOf(passwordForm).map(input => input.props.autoComplete), ['username', 'current-password'])
  assert.equal(buttonOf(passwordForm, 'Sign in to your account'), undefined)
  for (const view of views) view.unmount()
})

test('a star cluster holds up to twelve stars and twinkles the newest while work is on', () => {
  const stars = props => [...StarCluster(props).children]
  assert.equal(SPOTS.length, 12)
  assert.equal(stars({ count: 0 }).length, 0)
  assert.equal(stars({ count: 3 }).length, 3)
  assert.equal(stars({ count: 99 }).length, 12)
  assert.deepEqual(stars({ count: 3, running: true }).map(star => star.props.className), [undefined, undefined, 'bt-star-run'])
  assert.deepEqual(stars({ count: 2 }).map(star => star.props.style['--bt-star-x']), ['3px', '11.5px'])
  assert.equal(stars({ count: 1 })[0].props.style['--bt-star-y'], '3px')
})

test('the hand-off is taken only with a place, a size and a picture', () => {
  const from = { x: 660, y: 377, size: 128, image: 'data:image/png;base64,AAAA', first: true }
  assert.deepEqual({ ...handoffOf(from) }, from)
  assert.equal(handoffOf({ ...from, first: 'yes' }).first, false)
  for (const broken of [{ ...from, x: 'n/a' }, { ...from, size: 8 }, { ...from, image: 'https://example.com/a.png' }, { ...from, image: undefined }, null, 'x']) {
    assert.equal(handoffOf(broken), undefined)
  }
})

test('the figure leaves on a low arc, and the stars gather from under where she stood', () => {
  const path = flightPath({ x: 660, y: 445 }, { x: 140, y: 182 })
  assert.equal(path.bend.x, 660 + (140 - 660) * 0.365)
  assert.equal(path.bend.y, 150)
  assert.ok(flightPath({ x: 0, y: 100 }, { x: 400, y: 600 }).bend.y < 100)
  assert.ok(flightPath({ x: 0, y: 600 }, { x: 400, y: 100 }).bend.y < 100)
  const points = (centre, scale) => [...starStarts(centre, scale)].map(point => [point.x, point.y])
  assert.deepEqual(points({ x: 660, y: 445 }, 1), [[660, 513.75], [588, 513.75], [732, 513.75]])
  assert.deepEqual(points({ x: 660, y: 445 }, 0.5), [[660, 479.375], [624, 479.375], [696, 479.375]])
})

// A small page for the entrance: the column, the name row and the chat with the box the docks live in.
// Without `column` the team column is hidden, as its switch leaves it.
function page({ column = true } = {}) {
  const made = []
  const node = (className, children = [], extra = {}) => {
    const it = {
      className, children, style: {}, animations: [], hidden: false, parentElement: null, ...extra,
      animate(frames, options) { it.animations.push({ frames, options }); return it.animations.at(-1) },
      remove() { it.removed = true },
    }
    made.push(it)
    for (const [index, child] of children.entries()) {
      child.parentElement = it
      child.nextElementSibling = children[index + 1] ?? null
    }
    it.firstElementChild = children[0] ?? null
    it.lastElementChild = children.at(-1) ?? null
    it.querySelector = selector => find(it, selector, false)
    return it
  }
  const matches = (it, selector) => selector.split(',').some((part) => {
    const [, target, not] = part.trim().match(/^(.*?)(?::not\((\.[\w-]+)\))?$/u)
    const names = it.className.split(' ')
    const cls = target.match(/^\.([\w-]+)$/u)?.[1]
    const has = target.match(/^\[class\*="([^"]+)"\]$/u)?.[1]
    const hit = cls ? names.includes(cls) : Boolean(has) && it.className.includes(has)
    return hit && (!not || !names.includes(not.slice(1)))
  })
  const find = (it, selector, all) => {
    const out = []
    const walk = (current) => { for (const child of current.children) { if (matches(child, selector)) out.push(child); walk(child) } }
    walk(it)
    return all ? out : out[0] ?? null
  }
  const sideTop = node('bt-side-top', [node('bt-logo'), node('bt-account')], { contents: true })
  const tile = node('bt-tile-wrap', [node('bt-tile')])
  const entry = node('bt-side-entry')
  const list = node('bt-list', [node('bt-row'), node('bt-row'), node('bt-row')])
  const foot = node('bt-leftcol-foot')
  const side = node('bt-side', [sideTop, tile, entry, node('bt-side-entry rail'), list, foot])
  const chat = node('chat')
  const dock = node('bt-model-dock', [node('bt-greet-line')])
  const composer = node('composer-box')
  const panel = node('dsh_mainPanel', [chat, node('docks', [dock, composer])])
  const pill = node('bt-pill')
  const root = node('root', [...(column ? [side] : []), node('bt-top', [pill, node('bt-title')]), panel], { ownerDocument: { body: { dataset: {} } } })
  root.querySelector = selector => find(root, selector, false)
  root.querySelectorAll = selector => find(root, selector, true)
  return { root, tile, entry, foot, pill, chat, dock, composer, made }
}
const plan = (root, first) => [...entrancePlan(root, first)].map(({ node, kind, at }) => [kind, at, node.className])

test('the parts come in one after the other: on a first start the tile comes first, to catch the figure', () => {
  const p = page()
  // A box that draws nothing is skipped for the boxes inside it; the rail's entry is left out.
  assert.deepEqual(plan(p.root, true), [
    ['fade', 0, 'bt-logo'], ['fade', 0, 'bt-account'],
    ['pop', 340, 'bt-tile-wrap'],
    ['rise', 540, 'bt-side-entry'],
    ['rise', 650, 'bt-row'], ['rise', 674, 'bt-row'], ['rise', 698, 'bt-row'],
    ['fade', 840, 'bt-leftcol-foot'],
    ['fade', 540, 'bt-pill'], ['fade', 540, 'bt-title'],
    ['fade', 540, 'chat'],
    ['lift', 880, 'bt-greet-line'],
    ['rise', 1020, 'composer-box'],
  ])
  assert.deepEqual(plan(p.root, false), [
    ['fade', 0, 'bt-logo'], ['fade', 0, 'bt-account'],
    ['pop', 40, 'bt-tile-wrap'],
    ['rise', 110, 'bt-side-entry'],
    ['rise', 180, 'bt-row'], ['rise', 204, 'bt-row'], ['rise', 228, 'bt-row'],
    ['fade', 300, 'bt-leftcol-foot'],
    ['fade', 110, 'bt-pill'], ['fade', 110, 'bt-title'],
    ['fade', 110, 'chat'],
    ['lift', 340, 'bt-greet-line'],
    ['rise', 460, 'composer-box'],
  ])
  // The composer is the box after the one the docks live in; without a dock it is found by its name.
  assert.equal(composerOf(p.root, p.dock), p.composer)
  assert.equal(composerOf({ querySelector: () => p.composer }, undefined), p.composer)
  assert.deepEqual([...entrancePlan({ querySelector: () => null, querySelectorAll: () => [] }, true)], [])
  // A dock that is closed lifts nothing.
  p.dock.hidden = true
  assert.ok(!plan(p.root, true).some(([kind]) => kind === 'lift'))
  // Without the team column (hidden), the chat's own parts still come in, in their order.
  assert.deepEqual(plan(page({ column: false }).root, true), [
    ['fade', 540, 'bt-pill'], ['fade', 540, 'bt-title'],
    ['fade', 540, 'chat'],
    ['lift', 880, 'bt-greet-line'],
    ['rise', 1020, 'composer-box'],
  ])
})

test('the parts are held invisible until their turn, and only fade where motion is off', () => {
  const p = page()
  playEntrance(p.root, { first: true })
  const shown = [...entrancePlan(p.root, true)].map(({ node }) => [node.className, node.animations[0].options.delay, node.animations[0].options.duration, node.animations[0].options.fill])
  assert.deepEqual(shown, [
    ['bt-logo', 0, 150, 'backwards'], ['bt-account', 0, 150, 'backwards'],
    ['bt-tile-wrap', 340, 430, 'backwards'],
    ['bt-side-entry', 540, 200, 'backwards'],
    ['bt-row', 650, 200, 'backwards'], ['bt-row', 674, 200, 'backwards'], ['bt-row', 698, 200, 'backwards'],
    ['bt-leftcol-foot', 840, 150, 'backwards'],
    ['bt-pill', 540, 150, 'backwards'], ['bt-title', 540, 150, 'backwards'],
    ['chat', 540, 150, 'backwards'],
    ['bt-greet-line', 880, 300, 'backwards'],
    ['composer-box', 1020, 200, 'backwards'],
  ])
  assert.deepEqual([...p.tile.animations[0].frames].map(frame => frame.opacity), [0, 1, 1])
  assert.equal(p.entry.animations[0].frames[0].transform, 'translateY(6px)')
  assert.equal(p.entry.animations[0].frames[0].opacity, 0)
  // Quiet motion: a short fade, nothing moves.
  p.root.ownerDocument.body.dataset.btMotion = 'quiet'
  assert.equal(calmMotion(p.root.ownerDocument), true)
  for (const it of p.made) it.animations.length = 0
  playEntrance(p.root, { first: true })
  const fades = p.made.filter(it => it.animations.length > 0)
  assert.equal(fades.length, shown.length)
  for (const it of fades) {
    assert.equal(it.animations[0].options.duration, 120)
    assert.deepEqual([...it.animations[0].frames].map(frame => frame.opacity), [0, 1])
  }
  assert.equal(p.tile.animations[0].options.delay, 170)
  delete p.root.ownerDocument.body.dataset.btMotion
  assert.equal(calmMotion(p.root.ownerDocument), false)
  p.root.ownerDocument.body.dataset.btMotion = 'lively'
  assert.equal(livelyMotion(p.root.ownerDocument), true)
  // The system's own setting counts the same way.
  sandbox.document.body = { dataset: { btEffects: 'off' } }
  assert.equal(calmMotion({ body: { dataset: {} } }), true)
  delete sandbox.document.body
})

test('the entrance is held until the start window lets go', () => {
  const doc = { documentElement: { dataset: {} } }
  assert.equal(entranceHeld(doc), false)
  holdForEntrance(doc)
  assert.equal(doc.documentElement.dataset.btEnter, 'pre')
  assert.equal(entranceHeld(doc), true)
  assert.ok(ENTRANCE_CSS.includes('[data-bt-enter=pre] .bt-leftcol'))
})

test('a hand-off parks the figure only while the page is held', () => {
  const make = (extra = {}) => {
    const it = {
      style: {}, animations: [], appended: [], attrs: {}, removed: false, ...extra,
      setAttribute: (name, value) => { it.attrs[name] = value },
      append: (child) => { it.appended.push(child) },
      animate(frames, options) { it.animations.push({ frames, options, finished: Promise.resolve() }); return it.animations.at(-1) },
      remove() { it.removed = true },
    }
    return it
  }
  const body = make()
  const p = page()
  const doc = Object.assign(p.root, { documentElement: { dataset: {} }, body, createElement: () => make(), createElementNS: () => make() })
  const before = sandbox.document
  sandbox.document = doc
  const app = { handoff: null, go: null, onHandoff(run) { app.handoff = run }, onHandoffGo(run) { app.go = run } }
  const from = { x: 660, y: 377, size: 128, image: 'data:image/png;base64,AAAA', first: true }
  try {
    assert.equal(startEntrance(app, () => undefined), true)
    // A go that comes before the hand-off, or a hold that ran out: nothing is parked after it.
    app.go({ first: false })
    assert.equal(entranceHeld(), false)
    app.handoff(from)
    assert.equal(body.appended.length, 0)
    assert.equal(p.tile.animations.length, 1)
    // In their order: the hand-off parks her, and the go takes her away with the page coming in.
    startEntrance(app, () => undefined)
    assert.equal(entranceHeld(), true)
    app.handoff(from)
    assert.equal(body.appended.length, 1)
    app.go({ first: false })
    assert.equal(entranceHeld(), false)
    assert.deepEqual(Array.from(body.appended[0].appended[0].animations[0].frames, frame => frame.opacity), [1, 0])
  } finally {
    sandbox.document = before
    for (const run of timeouts) run()
    timeouts.clear()
  }
})

test('the avatar is measured where the column comes to rest, not mid-slide', () => {
  const column = { getBoundingClientRect: () => ({ left: -260, top: -8 }), offsetLeft: 60, offsetTop: 8 }
  const mark = { getBoundingClientRect: () => ({ left: -200, top: 10, width: 40, height: 40 }), closest: () => column }
  assert.deepEqual({ ...restingBox(mark) }, { left: 120, top: 26, width: 40, height: 40 })
  const loose = { getBoundingClientRect: () => ({ left: 5, top: 6, width: 20, height: 22 }) }
  assert.deepEqual({ ...restingBox(loose) }, { left: 5, top: 6, width: 20, height: 22 })
})

test('the parked figure flies into the avatar at half her size, the stars follow her in, and the avatar pops', async () => {
  const node = (extra = {}) => {
    const it = {
      style: {}, animations: [], appended: [], attrs: {}, removed: false, ...extra,
      setAttribute: (name, value) => { it.attrs[name] = value },
      append: (child) => { it.appended.push(child) },
      animate(frames, options) { it.animations.push({ frames, options, finished: Promise.resolve() }); return it.animations.at(-1) },
      getAnimations: () => it.animations,
      remove() { it.removed = true },
    }
    return it
  }
  const doc = { createElement: () => node(), createElementNS: () => node(), body: node() }
  const from = { x: 660, y: 377, size: 128, image: 'data:image/png;base64,AAAA', first: true }
  const parked = parkFigure(from, doc)
  assert.equal(parked.layer.className, 'bt-enter-flight')
  assert.equal(parked.layer.attrs['aria-hidden'], 'true')
  assert.equal(parked.figure.src, from.image)
  assert.deepEqual([parked.figure.style.width, parked.figure.style.height, parked.figure.style.transform], ['128px', '128px', 'translate(660px, 377px)'])
  assert.deepEqual(doc.body.appended, [parked.layer])
  // A hand-off without a picture parks nothing.
  assert.equal(parkFigure({ ...from, image: 'https://example.com/a.png' }, doc), undefined)
  assert.equal(doc.body.appended.length, 1)

  const mark = node({ getBoundingClientRect: () => ({ left: 100, top: 50, width: 60, height: 60 }) })
  const landed = flyFigure(parked, mark, doc)
  assert.equal(mark.style.opacity, '0')
  const [flight, giveWay] = parked.figure.animations
  assert.equal(flight.frames.length, FLIGHT.frames + 1)
  assert.equal(flight.options.duration, FLIGHT.ms)
  assert.equal(flight.frames[0].transform, 'translate(660px,377px) scale(1,1)')
  // She crouches where she stands before she leaves, and lands on the avatar's lower right at half her size.
  assert.match(flight.frames[4].transform, /^translate\(660px,377px\) scale\(1\.0\d+,0\.9\d+\)$/u)
  assert.equal(flight.frames.at(-1).transform, `translate(${String(100 + 60 * 0.9 - 64)}px,${String(50 + 60 * 0.84 - 64)}px) scale(0.5,0.5)`)
  assert.ok([...flight.frames].every(frame => frame.opacity === 1))
  assert.deepEqual({ delay: giveWay.options.delay, duration: giveWay.options.duration }, { delay: FLIGHT.ms, duration: FLIGHT.settle })
  const [figure, ...stars] = parked.layer.appended
  assert.equal(figure, parked.figure)
  assert.deepEqual(stars.map(star => [star.attrs.class, star.animations[0].options.delay, star.animations[0].options.duration]), [
    ['bt-enter-star', 0, FLIGHT.ms + FLIGHT.starLag],
    ['bt-enter-star', FLIGHT.starStep, FLIGHT.ms + FLIGHT.starLag],
    ['bt-enter-star', FLIGHT.starStep * 2, FLIGHT.ms + FLIGHT.starLag],
  ])
  // The middle star gathers first, from under where she stood; a star thins out as it arrives.
  assert.deepEqual(stars.map(star => star.animations[0].frames[0].transform), ['translate(717px,502.75px)', 'translate(645px,502.75px)', 'translate(789px,502.75px)'])
  assert.equal(stars[0].animations[0].frames[0].opacity, 1)
  assert.equal(stars[0].animations[0].frames.at(-1).opacity, 0)

  await settle()
  assert.equal(timeouts.size, 1)
  for (const run of timeouts) run()
  timeouts.clear()
  assert.equal(parked.layer.removed, true)
  assert.equal(mark.style.opacity, '')
  assert.equal(mark.animations[0].frames[0].transform, 'scale(1.08, .92)')
  assert.equal(await landed, true)

  // Where nothing flies, the parked figure only fades.
  const quiet = parkFigure(from, doc)
  fadeFigure(quiet)
  assert.deepEqual([...quiet.figure.animations[0].frames].map(frame => frame.opacity), [1, 0])
  assert.equal(quiet.figure.animations[0].options.duration, 160)
  assert.equal(timeouts.size, 1)
  for (const run of timeouts) run()
  assert.equal(quiet.layer.removed, true)

  // The rail's avatar is too small for her at half her size: there she lands at its own size.
  const rail = node({ getBoundingClientRect: () => ({ left: 18, top: 98, width: 44, height: 44 }) })
  const small = parkFigure(from, doc)
  flyFigure(small, rail, doc)
  const share = 44 / 128
  assert.equal(small.figure.animations[0].frames.at(-1).transform, `translate(${String(18 + 44 * 0.9 - 64)}px,${String(98 + 44 * 0.84 - 64)}px) scale(${String(share)},${String(share)})`)
  for (const run of timeouts) run()
})
