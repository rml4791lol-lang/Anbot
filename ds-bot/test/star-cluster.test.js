import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const PLUGIN = dirname(dirname(fileURLToPath(import.meta.url)))
const { JSDOM } = createRequire(join(process.env.DSH_HARNESS ?? join(PLUGIN, '..', 'deepseek-harness'), 'package.json'))('jsdom')
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/', pretendToBeVisual: true })
globalThis.window = dom.window
globalThis.document = dom.window.document
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const { createElement: h, act } = await import('react')
const { createRoot } = await import('react-dom/client')
const { STAR_SPOTS, STAR_CLUSTER_CSS, StarCluster } = await import('../src/features/star-map/client/star-cluster.js')

async function render(element) {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  await act(async () => { root.render(element) })
  return { container, unmount: () => act(async () => { root.unmount(); container.remove() }) }
}
const KINDS = ['think', 'look', 'change', 'check']
const stars = count => Array.from({ length: count }, (_, n) => ({ id: `s${n}`, kind: KINDS[n % 4], state: n === count - 1 ? 'run' : 'done' }))
const spotOf = dot => [Number(dot.style.getPropertyValue('--x').replace('px', '')), Number(dot.style.getPropertyValue('--y').replace('px', ''))]

// The folded bar's stars are the twelve most recent steps. A thirteenth step takes the first
// place again, as on the prototype, so the cluster never grows past its box.
test('the cluster keeps the latest twelve stars, each on its own spot', async () => {
  const view = await render(h('span', null, h(StarCluster, { stars: stars(15) })))
  const box = view.container.querySelector('.bt-stars')
  assert.equal(box.getAttribute('data-count'), '12')
  const dots = [...box.querySelectorAll('.bt-star')]
  assert.deepEqual(dots.map(dot => dot.dataset.star), ['s3', 's4', 's5', 's6', 's7', 's8', 's9', 's10', 's11', 's12', 's13', 's14'])
  // The stars keep the place they were given when they arrived: 12..14 sit where 0..2 sat.
  assert.deepEqual(dots.map(spotOf), [3, 4, 5, 6, 7, 8, 9, 10, 11, 0, 1, 2].map(index => STAR_SPOTS[index]))
  assert.deepEqual([dots.at(-1).dataset.state, dots[0].dataset.state], ['run', 'done'])
  await view.unmount()
})

test('a star is marked by what the step was and how it went, and the sheet colors it from the theme', async () => {
  const view = await render(h(StarCluster, { stars: [{ id: 'a', kind: 'look', state: 'done' }, { id: 'b', kind: 'change', state: 'fail' }, { id: 'c', kind: 'check', state: 'stop' }] }))
  const dots = [...view.container.querySelectorAll('.bt-star')]
  assert.deepEqual(dots.map(dot => [dot.dataset.kind, dot.dataset.state]), [['look', 'done'], ['change', 'fail'], ['check', 'stop']])
  // Only one star moves: the one whose step is running.
  assert.equal(view.container.querySelector('.bt-stars').dataset.running, '0')
  for (const [selector, token] of [['data-kind="look"', '--bt-k-web'], ['data-kind="change"', '--bt-k-agent'], ['data-kind="check"', '--bt-k-command'], ['data-kind="think"', '--bt-k-plan'], ['data-state="fail"', '--bt-k-red'], ['data-state="stop"', '--bt-ink-3']]) {
    assert.match(STAR_CLUSTER_CSS, new RegExp(`\\.bt-star\\[${selector}\\][^}]*color:var\\(${token}\\)`), selector)
  }
  await view.unmount()
  const live = await render(h(StarCluster, { stars: [{ id: 'a', kind: 'think', state: 'run' }] }))
  assert.equal(live.container.querySelector('.bt-stars').dataset.running, '1')
  await live.unmount()
})

test('the cluster stays 40 by 30, however many steps the turn took, and is skipped by screen readers', async () => {
  const view = await render(h('p', null, h(StarCluster, { stars: stars(40) })))
  const box = view.container.querySelector('.bt-stars')
  assert.equal(box.getAttribute('aria-hidden'), 'true')
  assert.equal(box.querySelectorAll('.bt-star').length, 12)
  assert.match(STAR_CLUSTER_CSS, /\.bt-stars\{[^}]*width:40px;height:30px/)
  await view.unmount()
})

test('reduced motion keeps the stars still', () => {
  assert.match(STAR_CLUSTER_CSS, /@media \(prefers-reduced-motion:reduce\)\{\s*\.bt-star[^}]*animation:none/)
  assert.match(STAR_CLUSTER_CSS, /body\[data-bt-effects=off\] :is\(\.bt-star,\.bt-star-g\)[^}]*animation:none!important/)
})
