// The file library's page asks the host for the team's folders only while anbot:files is
// on. With the switch off it shows the plugin's note and sends no request.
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
const { ModulePanel } = await import('../src/features/workbench/client/workbench.js')
const { setFeatures } = await import('../src/client/features.js')

async function mount(element) {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  await act(async () => { root.render(element) })
  const view = {
    container,
    $: selector => container.querySelector(selector),
    flush: () => act(async () => { await new Promise(resolve => setTimeout(resolve, 40)) }),
    unmount: () => act(async () => { root.unmount(); container.remove() }),
  }
  await view.flush()
  return view
}

test('the file library page asks the host for folders only while anbot:files is on', async (t) => {
  const asked = []
  const actions = {
    modules: async () => [{ id: 'files', plugin: 'builtin:files', on: true, bots: [], line: null }],
    folders: () => { asked.push('folders'); return Promise.resolve({ team: null, folders: [] }) },
  }
  t.after(() => setFeatures({}))

  setFeatures({ 'anbot:files': false })
  const off = await mount(h(ModulePanel, { moduleId: 'files', actions }))
  await off.flush()
  assert.ok(off.$('.bt-feature-off') !== null, 'the page shows the plugin\'s note')
  assert.deepEqual(asked, [], 'no folders request with the switch off')
  await off.unmount()

  setFeatures({ 'anbot:files': true })
  const on = await mount(h(ModulePanel, { moduleId: 'files', actions }))
  await on.flush()
  assert.deepEqual(asked, ['folders'], 'one folders request with the switch on')
  assert.equal(on.$('.bt-feature-off'), null)

  await act(async () => { setFeatures({ 'anbot:files': false }) })
  await on.flush()
  assert.deepEqual(asked, ['folders'], 'turning the switch off while the page is open sends no further request')
  assert.ok(on.$('.bt-feature-off') !== null)
  await on.unmount()
})
