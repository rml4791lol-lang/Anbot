// The 「我的事项」 tab lives in a right column that DSH keeps mounted across an
// interface-language switch. Its title and body subscribe to the language themselves,
// so the copy changes at once instead of waiting for the next reload.
import assert from 'node:assert/strict'
import { createRequire, registerHooks } from 'node:module'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

const PLUGIN = dirname(dirname(fileURLToPath(import.meta.url)))

// The DSH interface primitives are not in the test harness; the views that draw with
// them are tested against a stub that paints nothing.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@deepseek-ai/dsh-client-ui-primitives') {
      return { url: pathToFileURL(join(PLUGIN, 'test', 'stub-client-ui-primitives.mjs')).href, shortCircuit: true }
    }
    return nextResolve(specifier, context)
  },
})

const { JSDOM } = createRequire(join(process.env.DSH_HARNESS ?? join(PLUGIN, '..', 'deepseek-harness'), 'package.json'))('jsdom')
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/', pretendToBeVisual: true })
globalThis.window = dom.window
globalThis.document = dom.window.document
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true })
globalThis.IS_REACT_ACT_ENVIRONMENT = true
globalThis.requestAnimationFrame = () => 0
globalThis.cancelAnimationFrame = () => {}

const { createElement: h, act } = await import('react')
const { createRoot } = await import('react-dom/client')
const { installLocale } = await import('../src/client/i18n.js')
const { RightMattersTitle } = await import('../src/features/my-matters/client/right-matters.js')
const { MattersView } = await import('../src/features/matters/client/matters.js')
const { fakeLocale } = await import('./fake-locale.js')

async function mount(element) {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  await act(async () => { root.render(element) })
  return {
    container,
    text: () => container.textContent,
    unmount: () => act(async () => { root.unmount(); container.remove() }),
  }
}

test('the 我的事项 tab title follows a language switch in place', async () => {
  const locale = fakeLocale('zh')
  const off = installLocale(locale)
  try {
    const view = await mount(h(RightMattersTitle))
    try {
      assert.equal(view.text(), '我的事项')
      await act(async () => { locale.setActive('en') })
      assert.equal(view.text(), 'My matters', 'the mounted tab re-renders at the new language')
      await act(async () => { locale.setActive('zh') })
      assert.equal(view.text(), '我的事项')
    } finally {
      await view.unmount()
    }
  } finally {
    off()
  }
})

test('the matters view follows a language switch while it stays mounted', async () => {
  const locale = fakeLocale('zh')
  const off = installLocale(locale)
  try {
    const actions = { matters: async () => ({ cards: [], files: [], problems: [] }) }
    const view = await mount(h(MattersView, { roster: {}, actions }))
    try {
      assert.match(view.text(), /我的事项/)
      await act(async () => { locale.setActive('en') })
      assert.match(view.text(), /My matters/, 'the body re-renders at the new language')
      assert.doesNotMatch(view.text(), /我的事项/)
    } finally {
      await view.unmount()
    }
  } finally {
    off()
  }
})
