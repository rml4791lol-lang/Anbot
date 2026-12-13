import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dirname } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'

// The sidebar imports the browser's React; bundle it with a minimal stand-in, as the
// sidebar tests do: components run as plain functions, and each mounted one keeps its
// refs and runs an effect after a render when the effect's dependencies changed.
const PLUGIN = dirname(dirname(fileURLToPath(import.meta.url)))
const { outputFiles } = await build({
  stdin: {
    contents: "export { BotReturn, TeamSidebar, landingPlan } from './src/features/sidebar/client/sidebar.js'\nexport { clientErrors } from './src/features/feedback/client/diagnostics.js'\nexport { FLIGHT } from './src/features/onboarding/client/entrance.js'\nexport { installNativeReady } from './src/features/team/client.bot-panels.js'",
    resolveDir: PLUGIN,
  },
  bundle: true, format: 'cjs', platform: 'browser', write: false, logLevel: 'silent',
  external: ['react', 'react-dom', '@deepseek-ai/dsh-client-ui-primitives'],
})

let hooks
const react = {
  createElement: (type, props, ...children) => ({ type, props: { ...props, children } }), Fragment: Symbol('Fragment'),
  useRef: initial => hooks.ref(initial), useEffect: (run, deps) => hooks.effect(run, deps), useLayoutEffect() {},
  useMemo: make => make(), useCallback: fn => fn, useState: initial => [initial, () => {}], useId: () => 'id',
  // The bundled Deep View widgets make a React context when their module loads.
  createContext: value => ({ Provider: 'Provider', value }), useContext: context => context.value,
}

function mount(component) {
  const slots = []
  return (props) => {
    let at = 0
    const effects = []
    hooks = {
      ref: initial => (slots[at++] ??= { current: initial }),
      effect: (run, deps) => {
        const i = at++
        if (slots[i] !== undefined && deps.every((value, index) => value === slots[i][index])) return
        slots[i] = deps
        effects.push(run)
      },
    }
    const tree = component(props)
    hooks = undefined
    for (const run of effects) run()
    return tree
  }
}

// One page load: a fresh copy of the client modules, under the app bridge it was given.
function page(anbotApp, documentStub = {}, globals = {}) {
  const module = { exports: {} }
  runInNewContext(outputFiles[0].text, {
    module, exports: module.exports,
    require: name => (name === 'react' ? react : {}),
    window: { innerWidth: 1280, addEventListener() {}, removeEventListener() {} },
    document: { addEventListener() {}, removeEventListener() {}, querySelector: () => null, documentElement: { setAttribute() {}, removeAttribute() {} }, ...documentStub },
    setTimeout: () => 0, clearTimeout() {},
    ...(anbotApp === undefined ? {} : { anbotApp }),
    ...globals,
  })
  return module.exports
}

const BEFORE_STATE = { ready: false, mainBotId: null, bots: [], rooms: [], agents: [], byId: {}, roomsById: {}, agentOf: {} }
const main = { id: 'main', name: 'DeepSeek', createdAt: 1 }
const TEAM = { ...BEFORE_STATE, ready: true, revision: 1, mainBotId: 'main', mainBotIds: ['main'], bots: [main], byId: { main } }

const sidebarProps = roster => ({
  wide: true, actions: { landOn() {} },
  useRoster: pick => pick(roster), useUi: pick => pick({ unread: {} }), useRegistry: pick => pick({}),
  useSessions: pick => pick({ ids: [], byId: {} }), useUpdate: () => ({}),
})
const returnProps = (mode, roster) => ({ wide: true, actions: {}, useSurface: pick => pick({ mode }), useRoster: pick => pick(roster) })

// The team column's content sits inside the frame's column, under a Fragment.
const drawsSide = node => node !== null && typeof node === 'object'
  && (node.props?.className === 'bt-side' || (node.props?.children ?? []).flat().some(drawsSide))

function readyCalls() {
  const calls = []
  return { calls, app: { ready: (...args) => { calls.push(args) } } }
}

test('the desktop app hears once that the team sidebar drew the first state', async () => {
  const { calls, app } = readyCalls()
  const { TeamSidebar } = page(app)
  const sidebar = mount(TeamSidebar)
  sidebar(sidebarProps(BEFORE_STATE))
  await setImmediate()
  assert.deepEqual(calls, [], 'the sidebar is not ready before the first state')
  sidebar(sidebarProps(TEAM))
  await setImmediate()
  assert.deepEqual(calls, [[]])
  sidebar(sidebarProps({ ...TEAM, revision: 2 }))
  mount(TeamSidebar)(sidebarProps(TEAM))
  await setImmediate()
  assert.deepEqual(calls, [[]], 'later states and a second mount report nothing more')
})

// The Main Bot's avatar in the team column, as the page finds it once the start window lets go.
const whaleTeam = { ...TEAM, byId: { main: { ...main, color: 'deepseek', avatar: { shape: 'whale' } } } }
const avatarPage = app => page(app, {
  querySelector: selector => (selector === '.bt-side [data-bot-id="main"] .bt-mark' ? { checkVisibility: () => true, getBoundingClientRect: () => ({ left: 98, top: 70, width: 60, height: 60 }) } : null),
  documentElement: { clientWidth: 1280, clientHeight: 800, setAttribute() {}, removeAttribute() {} },
})

test('the report says only that the team is ready, whatever the Main Bot looks like', async () => {
  for (const avatar of [{ shape: 'whale' }, { shape: 'star' }, { shape: 'whale', image: 'data:image/png;base64,AA' }]) {
    const { calls, app } = readyCalls()
    mount(avatarPage(app).TeamSidebar)(sidebarProps({ ...whaleTeam, byId: { main: { ...main, color: 'deepseek', avatar } } }))
    await setImmediate()
    assert.deepEqual(calls, [[]], JSON.stringify(avatar))
  }
})

test('in Agent mode the return button reports what the team sidebar would', async () => {
  const { calls, app } = readyCalls()
  const { BotReturn, TeamSidebar } = page(app)
  const button = mount(BotReturn)
  assert.equal(button(returnProps('bot', TEAM)), null)
  button(returnProps('agent', BEFORE_STATE))
  await setImmediate()
  assert.deepEqual(calls, [])
  button(returnProps('agent', TEAM))
  mount(TeamSidebar)(sidebarProps(TEAM))
  await setImmediate()
  assert.deepEqual(calls, [[]])
})

// With `anbot:native-sidebar` on, the shell mounts DSH's own panel rows instead of the team
// column, so the native rows are what reports; installShell decides that, and the source
// test in bot-panels.test.js keeps the two together.
function rosterSource(initial) {
  let snapshot = initial
  const listeners = new Set()
  return {
    getSnapshot: () => snapshot,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    set(next) { snapshot = next; for (const listener of listeners) listener() },
  }
}

test('with the native sidebar on and no team column, the native rows report once the roster is ready', async () => {
  const { calls, app } = bridge()
  const one = entrancePage(app)
  const roster = rosterSource(BEFORE_STATE)
  const stop = one.installNativeReady(roster)
  await setImmediate()
  assert.deepEqual(calls, [], 'nothing is reported before the team is known')
  assert.equal(one.document.documentElement.dataset.btEnter, undefined, 'the page is not held before the report')

  roster.set({ ...TEAM, revision: 2 })
  await setImmediate()
  assert.deepEqual(calls, ['onHandoff', 'onHandoffGo', 'ready'])
  assert.equal(one.document.documentElement.dataset.btEnter, 'pre', 'the page is held for the start window')

  roster.set({ ...TEAM, revision: 3 })
  await setImmediate()
  assert.deepEqual(calls, ['onHandoff', 'onHandoffGo', 'ready'], 'later roster states report nothing more')

  app.handoff(handed)
  app.go({ first: true })
  assert.equal(one.nativeMark.style.opacity, '0', "she lands on the Main Bot's row in DSH's sidebar")
  assert.equal(one.mark.style.opacity, undefined, "the old column's avatar is not the landing place")
  await setImmediate()
  one.pending().at(-1)()
  stop()
})

test('the return button says where it goes, and a click goes back to the Bot surface', () => {
  const { app } = readyCalls()
  const { BotReturn } = page(app)
  const text = node => (typeof node === 'string' ? node : [node?.props?.children].flat().filter(Boolean).map(text).join(''))
  const modes = []
  const wide = mount(BotReturn)({ ...returnProps('agent', TEAM), actions: { setSurface: mode => modes.push(mode) } })
  assert.equal(wide.props['aria-label'], 'Back to Anbot')
  assert.equal(text(wide), 'Back to Anbot')
  wide.props.onClick()
  assert.deepEqual(modes, ['bot'])
  // The narrow footer keeps the whale alone; the name stays in the label and tooltip.
  const narrow = mount(BotReturn)({ ...returnProps('agent', TEAM), wide: false })
  assert.equal(narrow.props['aria-label'], 'Back to Anbot')
  assert.equal(narrow.props.title, 'Back to Anbot')
  assert.equal(text(narrow), '')
})

test('without the app bridge or its ready() the sidebar draws as before', async () => {
  for (const app of [undefined, {}]) {
    const { TeamSidebar, clientErrors } = page(app)
    const tree = mount(TeamSidebar)(sidebarProps(TEAM))
    await setImmediate()
    assert.ok(drawsSide(tree))
    assert.equal(clientErrors().length, 0)
  }
})

test('a ready() that throws is noted and the sidebar stays', async () => {
  const { TeamSidebar, clientErrors } = page({ ready: () => { throw new Error('bridge gone') } })
  const tree = mount(TeamSidebar)(sidebarProps(TEAM))
  await setImmediate()
  assert.ok(drawsSide(tree))
  assert.deepEqual(Array.from(clientErrors(), entry => entry.text), ['app ready: bridge gone'])
})

// The desktop app's start window hands its figure over where it stands (entrance.js): the page
// is held for the start window and parks the figure; on the go its parts come in, and on a first
// start she flies onto the avatar.
function entrancePage(app, globals = {}) {
  const made = []
  const element = () => {
    const el = { style: {}, children: [], attributes: {}, animations: [], removed: false }
    el.append = child => { el.children.push(child) }
    el.setAttribute = (name, value) => { el.attributes[name] = value }
    el.remove = () => { el.removed = true }
    el.animate = (frames, timing) => { const run = { frames, timing, finished: Promise.resolve() }; el.animations.push(run); return run }
    el.getAnimations = () => el.animations
    made.push(el)
    return el
  }
  const body = { ...element(), dataset: {} }
  // The hand-off can come while the column still slides in: she lands where it comes to rest.
  const column = { offsetLeft: 0, offsetTop: 0, getBoundingClientRect: () => ({ left: -40, top: 0 }) }
  const mark = { ...element(), closest: selector => (selector === '.bt-leftcol' ? column : null), getBoundingClientRect: () => ({ left: 58, top: 70, width: 60, height: 60 }) }
  // The Main Bot's glyph in DSH's own panel list, where the native sidebar draws it.
  const nativeMark = { ...element(), closest: () => null, getBoundingClientRect: () => ({ left: 120, top: 80, width: 18, height: 18 }) }
  const timeouts = new Map()
  const document = {
    addEventListener() {}, removeEventListener() {}, body,
    querySelector: selector => (selector === '.bt-side [data-bot-id="main"] .bt-mark' ? mark
      : selector === '.bt-bot-face-panel[data-bot-id="main"] .bt-mark' ? nativeMark : null),
    querySelectorAll: () => [],
    documentElement: { dataset: {} },
    createElement: element, createElementNS: element,
  }
  const { TeamSidebar, clientErrors, FLIGHT, installNativeReady } = page(app, document, {
    getComputedStyle: () => ({ display: 'block' }),
    setTimeout: (run) => { timeouts.set(run, run); return run },
    clearTimeout: (run) => { timeouts.delete(run) },
    ...globals,
  })
  return { TeamSidebar, clientErrors, FLIGHT, installNativeReady, mark, nativeMark, body, document, pending: () => [...timeouts.values()], made }
}
const bridge = () => {
  const calls = []
  const app = {
    ready: () => { calls.push('ready') },
    onHandoff: (run) => { calls.push('onHandoff'); app.handoff = run },
    onHandoffGo: (run) => { calls.push('onHandoffGo'); app.go = run },
  }
  return { calls, app }
}
const handed = { x: 584, y: 307, size: 112, image: 'data:image/png;base64,AAAA', first: true }

test('a figure handed over stands where she was given until the go; on a first start she then flies onto the Main Bot\'s avatar', async () => {
  const { calls, app } = bridge()
  const one = entrancePage(app)
  mount(one.TeamSidebar)(sidebarProps(whaleTeam))
  const base = one.pending().length
  await setImmediate()
  // Listening before the report goes, so a quick hand-off is not missed; the page is held meanwhile.
  assert.deepEqual(calls, ['onHandoff', 'onHandoffGo', 'ready'])
  assert.equal(one.document.documentElement.dataset.btEnter, 'pre')
  app.handoff(handed)
  const [layer] = one.body.children
  assert.equal(layer.className, 'bt-enter-flight')
  const [figure] = layer.children
  assert.deepEqual([figure.style.transform, figure.style.width, figure.style.height, figure.src], ['translate(584px, 307px)', '112px', '112px', handed.image])
  assert.equal(figure.animations.length, 0, 'she stands still while the windows change over')
  assert.equal(one.mark.style.opacity, undefined, 'the avatar shows until she is on it')

  app.go({ first: true })
  assert.equal(one.document.documentElement.dataset.btEnter, undefined, 'the parts come in')
  assert.equal(one.mark.style.opacity, '0')
  const [flight, giveWay] = figure.animations
  assert.equal(flight.frames.length, one.FLIGHT.frames + 1)
  assert.equal(flight.frames[0].transform, 'translate(584px,307px) scale(1,1)')
  // She lands on the avatar's lower right, where the column comes to rest, at half her size.
  assert.equal(flight.frames.at(-1).transform, `translate(96px,${String(70 + 60 * 0.84 - 56)}px) scale(0.5,0.5)`)
  assert.deepEqual({ delay: giveWay.timing.delay, duration: giveWay.timing.duration }, { delay: one.FLIGHT.ms, duration: one.FLIGHT.settle })
  assert.deepEqual(layer.children.slice(1).map(star => star.attributes.class), ['bt-enter-star', 'bt-enter-star', 'bt-enter-star'])
  await setImmediate()
  assert.equal(one.pending().length, base + 1, 'the timer of the start window is gone; the one for her landing remains')
  one.pending().at(-1)()
  assert.equal(layer.removed, true)
  assert.equal(one.mark.style.opacity, '')
  assert.equal(one.mark.animations[0].frames[0].transform, 'scale(1.08, .92)')
  assert.deepEqual(Array.from(one.clientErrors(), entry => entry.text), [])
})

test('on a later start, or where motion is quiet, the figure handed over only fades', async () => {
  for (const [signal, motion] of [[{ first: false }, 'normal'], [{ first: true }, 'quiet']]) {
    const { app } = bridge()
    const one = entrancePage(app)
    one.body.dataset.btMotion = motion
    mount(one.TeamSidebar)(sidebarProps(whaleTeam))
    await setImmediate()
    app.handoff(handed)
    const [layer] = one.body.children
    const [figure] = layer.children
    app.go(signal)
    assert.equal(one.document.documentElement.dataset.btEnter, undefined)
    assert.equal(one.mark.style.opacity, undefined, 'nothing lands on the avatar')
    await setImmediate()
    assert.deepEqual([...figure.animations[0].frames].map(frame => ({ ...frame })), [{ opacity: 1 }, { opacity: 0 }])
    assert.equal(layer.children.length, 1, 'no stars follow')
    one.pending().at(-1)()
    assert.equal(layer.removed, true)
  }
})

test('a start window that never lets go does not leave the page held', async () => {
  const { app } = bridge()
  const one = entrancePage(app)
  mount(one.TeamSidebar)(sidebarProps(whaleTeam))
  const base = one.pending().length
  await setImmediate()
  assert.equal(one.document.documentElement.dataset.btEnter, 'pre')
  assert.equal(one.pending().length, base + 1)
  one.pending().at(-1)()
  assert.equal(one.document.documentElement.dataset.btEnter, undefined)
  // A go that comes after all this changes nothing.
  app.go({ first: true })
  assert.deepEqual(Array.from(one.clientErrors(), entry => entry.text), [])
})

test('landingPlan keeps a stable key across unrelated roster updates and tracks room part switches', () => {
  const { landingPlan } = page()
  const chief = { id: 'chief', name: 'Chief', sessionId: 'p2', parts: ['p1'] }
  const ops = { id: 'room-1', name: 'Ops', sessionId: 'r2', ownParts: ['r1'] }
  const roster1 = {
    ready: true, revision: 1, mainBotId: 'chief',
    byId: { chief, p1: chief, p2: chief },
    roomsById: { 'room-1': ops, r1: ops, r2: ops },
    agentOf: {},
  }
  const roster2 = { ...roster1, revision: 2 }
  // Following a Bot part switch produces the same key across unrelated roster updates.
  const follow1 = landingPlan({ mainView: 'p1|0', roster: roster1, last: null })
  const follow2 = landingPlan({ mainView: 'p1|0', roster: roster2, last: follow1.nextLast })
  assert.equal(follow1.kind, 'follow-bot')
  assert.equal(follow1.key, follow2.key)
  // After an archived part clears mainView, the home recovery key stays stable for the same target.
  const home1 = landingPlan({ mainView: '', roster: roster1, last: follow1.nextLast })
  const home2 = landingPlan({ mainView: '', roster: roster2, last: home1.nextLast })
  assert.equal(home1.kind, 'home')
  assert.equal(home1.delay, 0)
  assert.equal(home1.key, home2.key)
  // A group chat moving to a fresh part also keeps lastChat so archiving its old part follows it.
  const roomPlan = landingPlan({ mainView: 'r1|0', roster: roster1, last: null })
  assert.equal(roomPlan.kind, 'follow-room')
  assert.deepEqual({ ...roomPlan.nextLast }, { kind: 'room', id: 'room-1', roomId: 'room-1', sessionId: 'r1' })
  const roomHome = landingPlan({ mainView: '', roster: roster1, last: roomPlan.nextLast })
  assert.equal(roomHome.kind, 'home')
  assert.equal(roomHome.delay, 0)
  assert.equal(roomHome.last.id, 'room-1')
  // An unindexed non-blank session that later appears in roster as a Bot or Room changes plan.key so lastChat updates.
  const unindexed = { ready: true, mainBotId: 'chief', byId: { chief: { id: 'chief', sessionId: 'chief' } }, roomsById: {}, agentOf: {} }
  const beforeBot = landingPlan({ mainView: 'p2|0', roster: unindexed, last: null })
  const afterBot = landingPlan({ mainView: 'p2|0', roster: roster1, last: beforeBot.nextLast })
  assert.equal(beforeBot.kind, 'stay')
  assert.equal(afterBot.kind, 'stay')
  assert.equal(beforeBot.nextLast, null)
  assert.equal(afterBot.nextLast.id, 'chief')
  assert.notEqual(beforeBot.key, afterBot.key)
  // Moving between two non-current parts updates key so lastChat.sessionId stays accurate.
  const multiPartRoster = {
    ready: true, mainBotId: 'chief',
    byId: { chief: { id: 'chief', sessionId: 'p3' }, p1: { id: 'chief', sessionId: 'p3' }, p2: { id: 'chief', sessionId: 'p3' }, p3: { id: 'chief', sessionId: 'p3' } },
    roomsById: {}, agentOf: {},
  }
  const followP1 = landingPlan({ mainView: 'p1|0', roster: multiPartRoster, last: null })
  const followP2 = landingPlan({ mainView: 'p2|0', roster: multiPartRoster, last: followP1.nextLast })
  assert.notEqual(followP1.key, followP2.key)
  assert.equal(followP2.nextLast.sessionId, 'p2')
})
