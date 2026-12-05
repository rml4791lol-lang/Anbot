import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'

// The hook bundled with a small React stand-in whose effects follow their dependency
// arrays, so a rerender alone does not read the host again.
const { outputFiles } = await build({
  stdin: {
    contents: "export { leadLineOf, useLeadNotes } from './src/client/lead-line.js'",
    resolveDir: fileURLToPath(new URL('..', import.meta.url)),
  },
  bundle: true, format: 'cjs', platform: 'browser', write: false, logLevel: 'silent',
  external: ['react', 'react-dom', '@deepseek-ai/dsh-client-ui-primitives'],
})
let states = []
let stateCursor = 0
let effectCursor = 0
let effectDeps = []
let pending = []
const react = {
  createElement: () => null, Fragment: Symbol('Fragment'), useMemo: make => make(),
  useState(initial) {
    const i = stateCursor++
    if (!(i in states)) states[i] = typeof initial === 'function' ? initial() : initial
    return [states[i], (next) => { states[i] = typeof next === 'function' ? next(states[i]) : next }]
  },
  useEffect(effect, deps = []) {
    const i = effectCursor++
    const before = effectDeps[i]
    if (before === undefined || deps.some((value, index) => !Object.is(value, before[index]))) {
      pending.push(() => {
        effectDeps[i] = deps
        return effect()
      })
    }
  },
}
const module = { exports: {} }
runInNewContext(outputFiles[0].text, {
  module, exports: module.exports, window: {}, document: {},
  require: name => (name === 'react' ? react : {}),
})
const { leadLineOf, useLeadNotes } = module.exports

function mount(leads, actions, revision) {
  stateCursor = 0
  effectCursor = 0
  pending = []
  const notes = useLeadNotes(leads, actions, revision)
  for (const run of pending) run()
  return notes
}
const tick = () => new Promise(resolve => setTimeout(resolve, 0))

const stages = (...list) => list.map(state => ({ state }))
const route = (...list) => ({ stages: stages(...list) })

test('a lead line names the paths and what waits in them', () => {
  assert.equal(leadLineOf({ routes: [], summary: { routes: 0, working: 0, blocked: 0 } }), '')
  assert.equal(leadLineOf({ routes: [route('working'), route('done')], summary: { routes: 2, working: 1, blocked: 0 } }), '2 paths · 1 in progress')
  assert.equal(leadLineOf({ routes: [route('blocked'), route('working')], summary: { routes: 2, working: 1, blocked: 1 } }), '2 paths · 1 blocked')
  assert.equal(leadLineOf({ routes: [route('done'), route('pending', 'pending')], summary: { routes: 2, working: 0, blocked: 0 } }), '2 paths · 1/3 done')
})

test('a response without a summary counts its own stages', () => {
  assert.equal(leadLineOf([route('done'), route('pending')]), '2 paths · 1/2 done')
  assert.equal(leadLineOf([route('blocked')]), '1 path · 1 blocked')
})

test('a route that arrives after mount updates the line when the roster revision moves', async () => {
  const calls = []
  let answer = { routes: [], summary: { routes: 0, working: 0, blocked: 0 } }
  const actions = { botRoutes: async (id) => { calls.push(id); return answer } }
  assert.equal(mount(['chef'], actions, 0).chef ?? '', '')
  await tick()
  assert.equal(mount(['chef'], actions, 0).chef ?? '', '')
  assert.deepEqual(calls, ['chef'])
  // Same lead ids, same revision: a rerender does not read the host again.
  assert.equal(mount(['chef'], actions, 0).chef ?? '', '')
  assert.deepEqual(calls, ['chef'])
  // A Goal or task changes the roster revision; the line arrives without an id change.
  answer = { routes: [route('working')], summary: { routes: 1, working: 1, blocked: 0 } }
  mount(['chef'], actions, 1)
  await tick()
  assert.deepEqual(calls, ['chef', 'chef'])
  assert.equal(mount(['chef'], actions, 1).chef, '1 path · 1 in progress')
})
