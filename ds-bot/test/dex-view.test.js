import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'

// The dex page rendered with real React into a jsdom document, so effects and focus
// behave as they do in the browser.
const PLUGIN = dirname(dirname(fileURLToPath(import.meta.url)))
const { JSDOM } = createRequire(join(process.env.DSH_HARNESS ?? join(PLUGIN, '..', 'deepseek-harness'), 'package.json'))('jsdom')
const dom = new JSDOM('<!doctype html><body></body>', { pretendToBeVisual: true, url: 'http://localhost/' })
globalThis.window = dom.window
globalThis.document = dom.window.document
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true })
globalThis.HTMLElement = dom.window.HTMLElement
globalThis.Node = dom.window.Node
globalThis.Event = dom.window.Event
globalThis.FocusEvent = dom.window.FocusEvent
globalThis.MutationObserver = dom.window.MutationObserver
globalThis.requestAnimationFrame = dom.window.requestAnimationFrame
globalThis.cancelAnimationFrame = dom.window.cancelAnimationFrame
globalThis.IS_REACT_ACT_ENVIRONMENT = true
dom.window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })

const React = await import('react')
const { createRoot } = await import('react-dom/client')

const { outputFiles } = await build({
  stdin: {
    contents: "export { DexView, InviteDialog, DEX_CSS } from './src/client/dex-view.js'; export { installLocale } from './src/client/i18n.js'; export { resetDexDemo } from './src/client/dex-demo.js'",
    resolveDir: PLUGIN,
  },
  bundle: true, format: 'cjs', platform: 'browser', write: false, logLevel: 'silent',
  external: ['react', 'react-dom', '@deepseek-ai/dsh-client-ui-primitives'],
})
const module = { exports: {} }
runInNewContext(outputFiles[0].text, {
  module, exports: module.exports, document: dom.window.document, window: dom.window,
  navigator: dom.window.navigator, MutationObserver: dom.window.MutationObserver,
  requestAnimationFrame: dom.window.requestAnimationFrame, cancelAnimationFrame: dom.window.cancelAnimationFrame,
  setTimeout, clearTimeout, console,
  require: name => (name === 'react' ? React : {}),
})
const { DexView, InviteDialog, DEX_CSS, installLocale, resetDexDemo } = module.exports
beforeEach(() => { resetDexDemo() })

async function mount(Component, props = {}) {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  await React.act(async () => { root.render(React.createElement(Component, props)) })
  return {
    container,
    rerender: async () => React.act(async () => { root.render(React.createElement(Component, props)) }),
    unmount: async () => { await React.act(async () => { root.unmount() }); container.remove() },
  }
}
const click = async node => { assert.ok(node, 'the control is on screen'); await React.act(async () => { node.click() }) }
const button = (container, text) => [...container.querySelectorAll('button')].find(node => node.textContent.trim() === text)
const card = (container, name) => [...container.querySelectorAll('.bt-dex-card')].find(node => node.querySelector('.bt-dex-name')?.textContent === name)

function fakeLocale() {
  let active = 'en'
  const dicts = new Map()
  const listeners = new Set()
  const catalog = [{ id: 'zh', label: '中文', fallback: 'en' }, { id: 'en', label: 'English' }]
  return {
    dicts,
    setActive(next) { active = next; for (const fn of listeners) fn() },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    addLanguage(def) { catalog.push(def); return () => { const index = catalog.indexOf(def); if (index >= 0) catalog.splice(index, 1) } },
    register(ns, localeOrMap, dict) {
      const pairs = typeof localeOrMap === 'string' ? [[localeOrMap, dict]] : Object.entries(localeOrMap ?? {})
      if (!dicts.has(ns)) dicts.set(ns, new Map())
      for (const [loc, value] of pairs) dicts.get(ns).set(loc.toLowerCase(), value)
      return () => { for (const [loc] of pairs) dicts.get(ns)?.delete(loc.toLowerCase()) }
    },
    bind: ns => (key, params) => {
      const text = (active !== 'en' ? dicts.get(ns)?.get(active.toLowerCase())?.[key] : undefined) ?? key
      return params ? text.replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match)) : text
    },
    getLocale: () => ({ active, locales: catalog }),
  }
}

test('the page pads its top for the frame chrome, and the leading edge only when needed', () => {
  const base = DEX_CSS.match(/\.bt-dex\{[^}]*\}/)[0]
  assert.match(base, /var\(--dsh-frame-top-clearance,0px\)/)
  assert.doesNotMatch(base, /var\(--dsh-frame-leading-clearance,0px\)/)
  const leading = DEX_CSS.match(/\.bt-dex\[data-leading-clearance\]\{[^}]*\}/)
  assert.ok(leading, 'the leading clearance has its own rule')
  assert.match(leading[0], /var\(--dsh-frame-leading-clearance,0px\)/)
})

test('the leading clearance is applied only with the team column in rail or hidden', async () => {
  const use = pref => select => select(pref)
  const open = await mount(DexView, { useSidebarPref: use('open') })
  assert.equal(open.container.querySelector('.bt-dex').hasAttribute('data-leading-clearance'), false)
  await open.unmount()
  for (const pref of ['rail', 'hidden']) {
    const view = await mount(DexView, { useSidebarPref: use(pref) })
    assert.equal(view.container.querySelector('.bt-dex').hasAttribute('data-leading-clearance'), true, pref)
    await view.unmount()
  }
})

test('an edited remark stays on screen after the edit', async () => {
  const view = await mount(DexView)
  await click(card(view.container, 'Chef'))
  const remark = view.container.querySelector('.bt-dex-tag.remark.as-button')
  assert.equal(remark.textContent.trim(), 'Owns short video')
  await click(remark)
  const input = view.container.querySelector('.bt-dex-input')
  assert.equal(input.value, 'Owns short video')
  await React.act(async () => {
    input.focus()
    input.value = 'Keep the kitchen tidy'
    input.dispatchEvent(new dom.window.FocusEvent('focusout', { bubbles: true }))
  })
  assert.equal(view.container.querySelector('.bt-dex-tag.remark.as-button').textContent.trim(), 'Keep the kitchen tidy')
  await click(view.container.querySelector('.bt-dex-tag.remark.as-button'))
  const again = view.container.querySelector('.bt-dex-input')
  assert.equal(again.value, 'Keep the kitchen tidy')
  await React.act(async () => {
    again.focus()
    again.value = ''
    again.dispatchEvent(new dom.window.FocusEvent('focusout', { bubbles: true }))
  })
  assert.equal(view.container.querySelector('.bt-dex-tag.remark.as-button').textContent.trim(), 'Add a remark')
  await view.unmount()
})

test('the dialog keeps focus on every step and returns it to the opener', async () => {
  const view = await mount(DexView)
  await click(card(view.container, 'Engineer'))
  const opener = button(view.container, 'See the branches')
  await click(opener)
  const dialog = view.container.querySelector('.bt-dex-dialog')
  assert.equal(document.activeElement, dialog)
  const controls = () => [...dialog.querySelectorAll('button:not([disabled]), input:not([disabled])')]
  const shiftTab = () => React.act(async () => {
    dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }))
  })
  await shiftTab()
  assert.equal(document.activeElement, controls().at(-1), 'Shift+Tab from the dialog wraps to its last control')
  await click(button(dialog, 'Choose this'))
  assert.equal(document.activeElement, dialog)
  await shiftTab()
  assert.equal(document.activeElement, controls().at(-1), 'Shift+Tab after a step change stays in the dialog')
  await click(button(dialog, 'Let me think'))
  assert.equal(document.activeElement, dialog)
  await click(button(dialog, 'Cancel'))
  assert.equal(document.activeElement, opener)
  await view.unmount()
})

test('accepting a branch shows the result and clears the invitation', async () => {
  const view = await mount(DexView)
  await click(card(view.container, 'Engineer'))
  await click(button(view.container, 'See the branches'))
  await click(button(view.container.querySelector('.bt-dex-dialog'), 'Choose this'))
  await click(button(view.container.querySelector('.bt-dex-dialog'), 'Evolve'))
  assert.equal(view.container.querySelector('.bt-dex-dialog h2').textContent, 'Evolution complete')
  await click(button(view.container.querySelector('.bt-dex-dialog'), 'See it'))
  assert.equal(view.container.querySelector('.bt-dex-invite'), null)
  assert.equal(button(view.container, 'See the branches'), undefined)
  assert.equal(document.activeElement, view.container.querySelector('.bt-dex-id h3'), 'focus lands on the specimen')
  await view.unmount()
})

test('the done dialog survives a parent re-render and closes cleanly', async () => {
  const locale = fakeLocale()
  const off = installLocale(locale)
  try {
    const view = await mount(DexView)
    await click(card(view.container, 'Engineer'))
    await click(button(view.container, 'See the branches'))
    await click(button(view.container.querySelector('.bt-dex-dialog'), 'Choose this'))
    await click(button(view.container.querySelector('.bt-dex-dialog'), 'Evolve'))
    assert.equal(view.container.querySelector('.bt-dex-dialog h2').textContent, 'Evolution complete')
    locale.setActive('zh')
    await view.rerender()
    const dialog = view.container.querySelector('.bt-dex-dialog')
    assert.ok(dialog, 'the open dialog is still there after the language switch')
    assert.equal(dialog.querySelector('h2').textContent, '进化完成')
    await click(dialog.querySelector('button'))
    assert.equal(view.container.querySelector('.bt-dex-dialog'), null)
    assert.equal(document.activeElement, view.container.querySelector('.bt-dex-id h3'), 'focus lands on the specimen')
    await view.unmount()
  } finally {
    off()
  }
})

test('a failed accept shows a notice instead of throwing', async () => {
  const entry = {
    id: 'engineer', name: 'Engineer', avatar: { shape: 'overalls' }, shiny: false,
    offers: [{ id: 'offer-engineer-1', branches: [{ id: 'enhanced', kind: 'enhanced', title: 'Engineer, reinforced', changes: ['Adds the regression-test pack'] }] }],
  }
  const view = await mount(InviteDialog, { entry, onEvolve: () => { throw new Error('dex: unknown offer or branch') }, onClose() {} })
  await click(button(view.container, 'Choose this'))
  await click(button(view.container, 'Evolve'))
  const notice = view.container.querySelector('.bt-dex-notice')
  assert.equal(notice.textContent, 'The evolution is no longer available.')
  assert.match(view.container.querySelector('.bt-dex-dialog h2').textContent, /Evolve into/)
  await view.unmount()
})

test('a language switch relabels the page and its data', async () => {
  const locale = fakeLocale()
  const off = installLocale(locale)
  try {
    const view = await mount(DexView)
    assert.equal(view.container.querySelector('.bt-dex-head h2').textContent, 'Dex')
    assert.equal(card(view.container, 'Chef').querySelector('.bt-dex-name').textContent, 'Chef')
    locale.setActive('zh')
    await view.rerender()
    assert.equal(view.container.querySelector('.bt-dex-head h2').textContent, '图鉴')
    assert.ok([...view.container.querySelectorAll('.bt-dex-name')].some(node => node.textContent === '厨师'))
    locale.setActive('es')
    await view.rerender()
    assert.equal(view.container.querySelector('.bt-dex-head h2').textContent, 'Colección')
    await view.unmount()
  } finally {
    off()
  }
})
