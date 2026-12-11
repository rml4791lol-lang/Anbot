// The app's own way out in Settings → About Anbot: the window can end the app and start it
// again. The entries are there only where the app offers them; DSH Web and DSH Desktop have
// no quit of their own.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'

const react = {
  createContext: (initial) => { const ctx = { value: initial }; ctx.Provider = ({ value, children }) => { ctx.value = value; return children }; return ctx },
  useContext: ctx => ctx.value,
  useMemo: make => make(),
  useCallback: fn => fn,
  useId: () => 'dv-id',
  useSyncExternalStore: (subscribe, getSnapshot) => getSnapshot(),
  createElement: (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat(Infinity) }),
  Fragment: 'fragment',
  useState: initial => [initial, () => {}],
  useEffect: () => {},
  useRef: current => ({ current }),
  useLayoutEffect: () => {},
}
const load = (bundle) => {
  const module = { exports: {} }
  runInNewContext(bundle.outputFiles[0].text, {
    module, exports: module.exports, URL, URLSearchParams, setTimeout, clearTimeout, Promise,
    require: (name) => (name === 'react' ? react : {}),
  })
  return module.exports
}
const { AboutPage } = load(await build({
  entryPoints: [fileURLToPath(new URL('../src/features/updates/client/about.js', import.meta.url))],
  bundle: true, format: 'cjs', platform: 'node', write: false,
  external: ['react', 'react-dom', '@deepseek-ai/dsh-client-ui-primitives'],
}))
const { appLifecycleActions } = load(await build({
  entryPoints: [fileURLToPath(new URL('../src/client/app-lifecycle.js', import.meta.url))],
  bundle: true, format: 'cjs', platform: 'node', write: false,
}))

// The About page of a bridge: the rows of the app's own way out, and what their buttons call.
function page(bridge) {
  const calls = []
  const actions = {
    repoStars: async () => null,
    ...appLifecycleActions(bridge === null ? undefined : {
      quit: bridge.quit ? () => { calls.push('quit'); return Promise.resolve(true) } : undefined,
      restart: bridge.restart ? () => { calls.push('restart'); return Promise.resolve(true) } : undefined,
    }),
  }
  const tree = AboutPage({ useUpdate: select => select({}), actions, run: promise => promise, Section: 'section', Row: 'row', Switch: 'switch' })
  const find = (node, pick) => (Array.isArray(node) ? node.flatMap(one => find(one, pick))
    : node && typeof node === 'object' ? [...pick(node), ...find(node.children, pick)] : [])
  const row = label => find(tree, node => (node.props?.label === label ? [node] : []))[0]
  const buttons = label => find(row(label)?.children ?? [], node => (node.type === 'button' ? [node] : []))
  return { quit: buttons('Quit Anbot'), restart: buttons('Restart Anbot'), calls }
}

test('the app bridge ends the app and starts it again', () => {
  const actions = appLifecycleActions({ quit: () => Promise.resolve(true), restart: () => Promise.resolve(true) })
  assert.equal(typeof actions.quitApp, 'function')
  assert.equal(typeof actions.restartApp, 'function')
  const plain = appLifecycleActions(undefined)
  assert.equal(plain.quitApp, undefined)
  assert.equal(plain.restartApp, undefined)
})

test('the entries are there only where the bridge offers them', () => {
  const both = page({ quit: true, restart: true })
  assert.equal(both.quit.length, 1)
  assert.equal(both.restart.length, 1)

  const quitOnly = page({ quit: true })
  assert.equal(quitOnly.quit.length, 1)
  assert.equal(quitOnly.restart.length, 0)

  const none = page(null)
  assert.equal(none.quit.length, 0)
  assert.equal(none.restart.length, 0)
})

test('the buttons call the bridge', () => {
  const view = page({ quit: true, restart: true })
  view.quit[0].props.onClick()
  assert.deepEqual(view.calls, ['quit'])
  view.restart[0].props.onClick()
  assert.deepEqual(view.calls, ['quit', 'restart'])
})
