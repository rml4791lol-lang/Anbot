import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'

// The client modules import DSH's browser primitives, so the test bundles them the way the
// client build does and runs the bundle against a minimal React stub.
const plugin = fileURLToPath(new URL('..', import.meta.url))

async function loadBundle() {
  const { outputFiles } = await build({
    stdin: {
      contents: `
        export { installMattersLock, installMattersTab, mattersTabDefinition, MATTERS_TAB_ID, MATTERS_TAB_KIND } from './src/features/my-matters/client/right-matters.js'
        export { installSettingsSections, SETTINGS_SECTIONS } from './src/features/settings/client/settings-sections.js'
      `,
      resolveDir: plugin,
    },
    bundle: true, format: 'cjs', platform: 'browser', write: false, logLevel: 'silent',
    external: ['react', 'react-dom', '@deepseek-ai/dsh-client-ui-primitives'],
  })
  return outputFiles[0].text
}

const react = {
  Component: class { constructor(props) { this.props = props; this.state = {} } setState() {} },
  Fragment: Symbol('Fragment'),
  createElement: (type, props, ...children) => ({
    type, props: { ...props, ...(children.length === 1 ? { children: children[0] } : children.length > 1 ? { children } : {}) },
  }),
  createContext: value => ({ Provider: 'Provider', value }),
  useContext: context => context.value,
  useCallback: fn => fn,
  useEffect() {},
  useId: () => 'id',
  useLayoutEffect() {},
  useMemo: fn => fn(),
  useRef: initial => ({ current: initial }),
  useState: initial => [typeof initial === 'function' ? initial() : initial, () => {}],
}

// `page` replaces the stand-ins a test needs real: a document, a MutationObserver.
function runBundle(bundle, reactRuntime, page = {}) {
  const mod = { exports: {} }
  runInNewContext(bundle, {
    module: mod, exports: mod.exports, console: { log() {}, warn() {}, error() {} },
    document: { body: {}, createElement: () => ({ style: {} }) },
    window: { innerWidth: 1280, matchMedia: () => ({ matches: false }), addEventListener() {}, removeEventListener() {} },
    localStorage: { getItem: () => null, setItem() {} },
    requestAnimationFrame: () => 0, cancelAnimationFrame() {}, setTimeout, clearTimeout, Promise, ...page,
    require: name => (name === 'react' ? reactRuntime : name === 'react-dom' ? { createPortal: node => node } : new Proxy({}, { get: (_, key) => key })),
  })
  return mod.exports
}

// The right column's registry as DSH documents it: one definition per kind per band
// (extension is the default), a duplicate id is rejected, and a collision in the same
// band throws instead of replacing the other plugin's entry.
function fakeTabs() {
  const definitions = []
  return {
    definitions,
    register(definition) {
      const band = definition.priority ?? 'extension'
      if (definitions.some(other => other.id === definition.id)) {
        throw new Error(`sidebarRight: tab type id "${definition.id}" is already registered`)
      }
      if (definitions.some(other => other.band === band && other.kind === definition.kind)) {
        throw new Error(`sidebarRight: tab kind "${definition.kind}" is already registered (${band})`)
      }
      const entry = { ...definition, band }
      definitions.push(entry)
      return () => {
        const index = definitions.indexOf(entry)
        if (index !== -1) definitions.splice(index, 1)
      }
    },
  }
}

function fakeSlots() {
  const entries = []
  return {
    entries,
    register(options, component) {
      if (options.name === 'settings.general.item' && options.id !== undefined
        && entries.some(other => other.name === options.name && other.id === options.id)) {
        throw new Error(`slot "${options.name}" already has an entry with id "${options.id}"`)
      }
      const entry = { ...options, component, disposed: false }
      entries.push(entry)
      return () => { entry.disposed = true }
    },
    inject(name, factory) {
      const off = factory()
      return () => { if (typeof off === 'function') off() }
    },
    of(name) { return entries.filter(entry => entry.name === name) },
  }
}

function fakeContext({ tabs = fakeTabs(), slots = fakeSlots() } = {}) {
  const fibers = []
  let locale = null
  const ctx = {
    slots,
    get(name) { return name === 'sidebarRightTabs' ? tabs : undefined },
    inject(deps, callback) {
      if (deps.includes('locale')) {
        callback({
          locale: { subscribe(fn) { locale = fn; return () => { locale = null } } },
          effect(fn) { const off = fn(); return { dispose: () => { if (typeof off === 'function') off() } } },
        })
      } else if (deps.includes('configForms')) {
        callback({
          configForms: { developerTools: { enabled: () => false, setEnabled: async () => {} }, get: () => ({ getSnapshot: () => ({ value: undefined }) }) },
          effect: (fn) => ({ dispose: fn() ?? (() => {}) }),
        })
      }
      const fiber = { disposed: false, dispose() { this.disposed = true } }
      fibers.push(fiber)
      return fiber
    },
    fireLocale() { locale?.() },
    fibers,
  }
  return ctx
}

const bundle = await loadBundle()
const api = runBundle(bundle, react)

test('我的事项 is one tab type of the native right column, with a guide entry', () => {
  const definition = api.mattersTabDefinition()
  assert.equal(definition.id, api.MATTERS_TAB_ID)
  assert.equal(definition.kind, api.MATTERS_TAB_KIND)
  assert.equal(definition.title(), 'My matters')
  assert.equal(definition.priority, undefined, 'the extension band is DSH\'s default; Anbot names no band')
  assert.equal(definition.guide.length, 1)
  const [entry] = definition.guide
  assert.equal(entry.id, 'matters')
  assert.equal(typeof entry.order, 'number')
  assert.equal(entry.title(), 'My matters')
  assert.equal(typeof entry.description(), 'string')
})

test('installing the tab registers the definition and its body and title by its id', () => {
  const ctx = fakeContext()
  const dispose = api.installMattersTab(ctx, { face: () => ({ hooks: {} }) })
  const [definition] = ctx.get('sidebarRightTabs').definitions
  assert.equal(definition.id, api.MATTERS_TAB_ID)
  assert.equal(definition.band, 'extension')
  const bodies = ctx.slots.of('sidebar.right.pane.tab')
  const titles = ctx.slots.of('sidebar.right.pane.tab.title')
  assert.equal(bodies.length, 1)
  assert.equal(titles.length, 1)
  assert.equal(bodies[0].key, api.MATTERS_TAB_ID)
  assert.equal(titles[0].key, api.MATTERS_TAB_ID)
  dispose()
  assert.equal(bodies[0].disposed, true)
  assert.equal(ctx.get('sidebarRightTabs').definitions.length, 0)
})

test('the installer never takes a band another plugin already holds', () => {
  const tabs = fakeTabs()
  const foreign = { id: 'someone/plan', kind: 'plan', priority: 'builtin', title: () => 'Plan' }
  tabs.register(foreign)
  api.installMattersTab(fakeContext({ tabs }), { face: () => ({ hooks: {} }) })
  assert.deepEqual(
    { id: tabs.definitions[0].id, kind: tabs.definitions[0].kind, band: tabs.definitions[0].band },
    { id: 'someone/plan', kind: 'plan', band: 'builtin' },
    'the other plugin\'s builtin entry keeps its band',
  )
  assert.equal(tabs.definitions[1].kind, api.MATTERS_TAB_KIND)
  assert.equal(tabs.definitions[1].band, 'extension')
  assert.notEqual(api.MATTERS_TAB_KIND, 'plan')
})

test('a second registration of the same kind in the same band throws', () => {
  const ctx = fakeContext()
  api.installMattersTab(ctx, { face: () => ({ hooks: {} }) })
  assert.throws(
    () => api.installMattersTab(ctx, { face: () => ({ hooks: {} }) }),
    /tab type id "anbot\/my-matters" is already registered/,
  )
  // The collision is DSH's guard, not Anbot replacing an entry it does not own.
  assert.equal(ctx.get('sidebarRightTabs').definitions.length, 1)
})

test('without a right column the installer is a no-op', () => {
  const ctx = { get: () => undefined, slots: fakeSlots() }
  const dispose = api.installMattersTab(ctx, { face: () => ({ hooks: {} }) })
  assert.equal(typeof dispose, 'function')
  dispose()
})

test('each Anbot settings page is one section of the native settings modal', () => {
  const ctx = fakeContext()
  api.installSettingsSections(ctx, { face: () => ({ hooks: {} }) })
  const sections = ctx.slots.of('settings.section')
  assert.equal(sections.length, api.SETTINGS_SECTIONS.length)
  const icons = ctx.slots.of('settings.section.icon')
  assert.deepEqual(icons.map(entry => entry.id), Array.from(api.SETTINGS_SECTIONS, section => section.id))
  const ids = sections.map(entry => entry.id)
  assert.deepEqual(ids, Array.from(api.SETTINGS_SECTIONS, section => section.id))
  // DSH owns account/general/models/plugins/agent-presets; Anbot must not claim those ids.
  for (const id of ids) assert.ok(!['account', 'general', 'models', 'plugins', 'agent-presets'].includes(id), id)
  const orders = sections.map(entry => entry.order)
  assert.deepEqual(orders, [...orders].sort((left, right) => left - right), 'nav order follows the section list')
  assert.deepEqual(sections.map(entry => entry.label()), Array.from(api.SETTINGS_SECTIONS, section => section.label))
})

test('a language change registers the sections again with fresh labels', () => {
  const ctx = fakeContext()
  api.installSettingsSections(ctx, { face: () => ({ hooks: {} }) })
  const before = ctx.slots.of('settings.section')
  assert.equal(before.length, api.SETTINGS_SECTIONS.length)
  ctx.fireLocale()
  const after = ctx.slots.of('settings.section')
  assert.equal(after.length, api.SETTINGS_SECTIONS.length * 2, 'a locale revision re-registers the same set')
  for (const entry of before) assert.equal(entry.disposed, true, 'the old registrations are gone first')
})

test('Anbot adds only its notification row to DSH\'s General section', () => {
  const ctx = fakeContext()
  api.installSettingsSections(ctx, { face: () => ({ hooks: {} }) })
  const rows = ctx.slots.of('settings.general.item')
  assert.deepEqual(rows.map(entry => entry.id), ['notifications'])
  assert.equal(rows[0].order, 5)
})

test('disposing the installer removes the sections and every fiber', () => {
  const ctx = fakeContext()
  const dispose = api.installSettingsSections(ctx, { face: () => ({ hooks: {} }) })
  dispose()
  for (const entry of ctx.slots.of('settings.section')) assert.equal(entry.disposed, true)
  for (const fiber of ctx.fibers) assert.equal(fiber.disposed, true, 'the locale and config fibers are disposed')
})

// #321: while the right column is folded the lock shows a small capsule that brings
// 「我的事项」 back. The shell group is put back whenever the sidebar switch flips or the
// surface mode changes, and each time the old lock is stopped: its capsule has to go with it.
test('the lock takes its folded-column capsule with it when it is stopped', () => {
  const { JSDOM } = createRequire(join(process.env.DSH_HARNESS ?? join(plugin, 'dev', 'harness'), 'package.json'))('jsdom')
  const dom = new JSDOM('<!doctype html><body><div class="side_frame" data-rightbar-collapsed></div><div class="bt-head"></div></body>')
  const doc = dom.window.document
  const page = runBundle(bundle, react, { document: doc, MutationObserver: dom.window.MutationObserver })
  const capsules = () => doc.querySelectorAll('.bt-reopen-matters').length
  const stop = page.installMattersLock(doc, () => {})
  assert.equal(capsules(), 1)
  // The shell group is put back: the old lock is stopped and a new one starts.
  stop()
  const stopAgain = page.installMattersLock(doc, () => {})
  assert.equal(capsules(), 1, 'the stopped lock leaves no capsule behind')
  stopAgain()
  assert.equal(capsules(), 0)
})
