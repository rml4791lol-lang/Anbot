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

// D-117: every star has a name, and the names do not pile on each other. The canvas is drawn here
// against a context that measures text the way a real font does, and every word it writes is
// checked where it landed: no two words may share a place, and every star must be named.
const sessionEvents = JSON.parse(readFileSync(new URL('./fixtures/star-map/session-events.json', import.meta.url), 'utf8'))
const measureOf = (text, size) => [...String(text)].reduce((width, char) => width + (char.codePointAt(0) > 0x2e80 ? size : size * 0.585), 0)

async function paintedLabels(width, height, model) {
  const { mountStarTree } = await import('../src/features/star-map/client/star-view.js')
  const host = document.createElement('div')
  document.body.append(host)
  Object.defineProperty(host, 'clientWidth', { get: () => width, configurable: true })
  Object.defineProperty(host, 'clientHeight', { get: () => height, configurable: true })
  const words = []
  let font = '400 13px sans-serif'
  let align = 'left'
  const sizeOf = () => Number((font.match(/(\d+(?:\.\d+)?)px/) ?? [0, 13])[1])
  const context = new Proxy({}, {
    get(target, property) {
      if (property === 'measureText') return text => ({ width: measureOf(text, sizeOf()) })
      if (property === 'createRadialGradient' || property === 'createLinearGradient') return () => ({ addColorStop() {} })
      if (property === 'fillText') return (text, x, y) => words.push({ text: String(text), x, y, size: sizeOf(), align })
      if (!(property in target)) target[property] = () => {}
      return target[property]
    },
    set(target, property, value) {
      if (property === 'font') font = String(value)
      if (property === 'textAlign') align = String(value)
      target[property] = value
      return true
    },
  })
  dom.window.HTMLCanvasElement.prototype.getContext = () => context
  const mounted = mountStarTree(host, model, { t: key => key, title: 'T' })
  // The stars pop in over about half a second; record one settled frame after that.
  await new Promise(done => setTimeout(done, 900))
  words.length = 0
  mounted.refresh()
  await new Promise(done => setTimeout(done, 120))
  mounted.destroy()
  host.remove()
  const boxOf = word => {
    const textWidth = measureOf(word.text, word.size)
    const left = word.align === 'center' ? word.x - textWidth / 2 : word.align === 'right' ? word.x - textWidth : word.x
    return { ...word, left, right: left + textWidth, top: word.y - word.size * 0.8, bottom: word.y + word.size * 0.25 }
  }
  // The map draws again every animation frame at the same places: one entry a word.
  const unique = new Map()
  for (const word of words) {
    if (!word.text.trim()) continue
    const label = boxOf(word)
    const key = word.text + '|' + Math.round(label.left / 2) + '|' + Math.round(label.top / 2)
    if (!unique.has(key)) unique.set(key, label)
  }
  return [...unique.values()]
}
const namedOnMap = (labels, star) => labels.some(label => label.text === star.caption || (label.text.endsWith('…') && star.caption.startsWith(label.text.slice(0, -1))))
const covers = (one, other) => one.left < other.right - 0.5 && other.left < one.right - 0.5 && one.top < other.bottom - 0.5 && other.top < one.bottom - 0.5
const clashesOf = labels => {
  const found = []
  for (let i = 0; i < labels.length; i += 1) for (let j = i + 1; j < labels.length; j += 1) if (covers(labels[i], labels[j])) found.push(labels[i].text + ' / ' + labels[j].text)
  return found
}

test('every star is named, and no two words are drawn over each other', async () => {
  const model = mapOf(traceOf(sessionEvents))
  for (const [width, height] of [[1280, 720], [1024, 640], [760, 560]]) {
    const labels = await paintedLabels(width, height, model)
    for (const star of model.stars) assert.ok(namedOnMap(labels, star), 'at ' + width + 'x' + height + ' the star ' + star.caption + ' has no name on the map')
    assert.deepEqual(clashesOf(labels), [], 'at ' + width + 'x' + height + ' these words overlap')
  }
})

test('a crowded session still names every place without piling the words', async () => {
  // 24 turns of 6 steps, each going to a differently named file: the shape of a long working day,
  // where the names have the least room.
  const crowded = []
  let seq = 0
  for (let n = 1; n <= 24; n += 1) {
    crowded.push({ type: 'turn/start', seq: seq++, time: n * 1000, data: { turn: n } })
    crowded.push({ type: 'user/message', seq: seq++, time: n * 1000, data: { content: [{ type: 'text', text: '第 ' + n + ' 轮的请求' }] } })
    for (let step = 1; step <= 6; step += 1) {
      crowded.push({ type: 'step/start', seq: seq++, time: n * 1000 + step, data: { turn: n, step } })
      const callId = 'c' + n + '-' + step
      crowded.push({ type: 'tool/call', seq: seq++, time: n * 1000 + step, data: { callId, name: 'read_file', arguments: JSON.stringify({ path: 'src/features/star-map/client/component-' + n + '-' + step + '.js' }) } })
      crowded.push({ type: 'tool/result', seq: seq++, time: n * 1000 + step, data: { message: { toolCallId: callId, content: [{ type: 'text', text: '(End of file - total 120 lines)' }] } } })
      crowded.push({ type: 'step/end', seq: seq++, time: n * 1000 + step, data: { turn: n, step } })
    }
    crowded.push({ type: 'turn/end', seq: seq++, time: n * 1000 + 9, data: { turn: n, reason: { kind: 'completed' } } })
  }
  const model = mapOf(traceOf(crowded))
  const labels = await paintedLabels(1280, 720, model)
  for (const star of model.stars) assert.ok(namedOnMap(labels, star), star.caption + ' has no name')
  assert.deepEqual(clashesOf(labels), [])
})

