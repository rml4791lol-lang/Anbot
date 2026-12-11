import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { mapOf } from '../src/shared/star-model.js'
import { traceOf } from '../src/shared/star-trace.js'

const PLUGIN = dirname(dirname(fileURLToPath(import.meta.url)))
const { JSDOM } = createRequire(join(process.env.DSH_HARNESS ?? join(PLUGIN, '..', 'deepseek-harness'), 'package.json'))('jsdom')
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/', pretendToBeVisual: true })
globalThis.window = dom.window
globalThis.document = dom.window.document
globalThis.HTMLCanvasElement = dom.window.HTMLCanvasElement
globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
globalThis.requestAnimationFrame = dom.window.requestAnimationFrame.bind(dom.window)
globalThis.cancelAnimationFrame = dom.window.cancelAnimationFrame.bind(dom.window)

const tokens = {
  '--bt-ink': 'rgb(10, 20, 30)', '--bt-ink-2': 'rgb(100, 110, 120)', '--bt-ink-3': 'rgb(150, 160, 170)',
  '--bt-main': 'rgb(250, 250, 250)', '--bt-line': 'rgb(220, 220, 220)', '--bt-accent': 'rgb(77, 107, 254)',
  '--bt-star': 'rgb(255, 152, 0)', '--bt-k-red': 'rgb(210, 31, 52)', '--bt-k-file': 'rgb(0, 0, 0)',
  '--bt-k-command': 'rgb(11, 143, 95)', '--bt-k-web': 'rgb(53, 101, 240)', '--bt-k-find': 'rgb(114, 80, 230)',
  '--bt-k-agent': 'rgb(194, 86, 10)', '--bt-k-plan': 'rgb(91, 100, 114)',
}
const resolve = value => {
  if (!value.startsWith('var(--')) return value
  return tokens[value.slice(4, -1)] ?? 'rgb(0, 0, 0)'
}
globalThis.getComputedStyle = element => ({
  color: resolve(element?.style?.color ?? ''),
  fontFamily: 'sans-serif',
  getPropertyValue: name => (name === '--bt-font' ? 'sans-serif' : tokens[name] ?? ''),
})

test('a refresh after a theme change reads the new canvas colours', async () => {
  const calls = []
  const gradient = { addColorStop() {} }
  const context = new Proxy({}, {
    get(target, property) {
      if (property === 'measureText') return text => ({ width: String(text).length * 7 })
      if (property === 'createRadialGradient' || property === 'createLinearGradient') return () => gradient
      if (!(property in target)) target[property] = () => {}
      return target[property]
    },
    set(target, property, value) { target[property] = value; calls.push([property, value]); return true },
  })
  dom.window.HTMLCanvasElement.prototype.getContext = () => context
  const events = JSON.parse(readFileSync(new URL('./fixtures/star-map/session-events.json', import.meta.url), 'utf8'))
  const host = document.createElement('div')
  document.body.append(host)
  const { mountStarTree } = await import('../src/features/star-map/client/star-view.js')
  const waitFor = async predicate => {
    const deadline = Date.now() + 2000
    while (Date.now() < deadline) {
      if (predicate()) return true
      await new Promise(resolve => setTimeout(resolve, 25))
    }
    return predicate()
  }
  const tree = mountStarTree(host, mapOf(traceOf(events)), { t: key => key })
  assert.ok(await waitFor(() => calls.some(([property, value]) => property === 'fillStyle' && value === 'rgb(0, 0, 0)')))
  tokens['--bt-k-file'] = 'rgb(9, 9, 9)'
  tree.refresh()
  assert.ok(await waitFor(() => calls.some(([property, value]) => property === 'fillStyle' && value === 'rgb(9, 9, 9)')))
  tree.destroy()
})
