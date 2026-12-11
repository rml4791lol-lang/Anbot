import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const repoRoot = dirname(dirname(dirname(fileURLToPath(import.meta.url))))

async function loadBundle(contents) {
  const { outputFiles } = await build({
    stdin: { contents, resolveDir: join(repoRoot, 'ds-bot') },
    bundle: true,
    format: 'cjs',
    platform: 'browser',
    write: false,
    logLevel: 'silent',
    external: ['react', 'react-dom', '@deepseek-ai/dsh-client-ui-primitives'],
  })
  return outputFiles[0].text
}

const bundleCode = await loadBundle("export { BotToolsCard } from './src/features/bot-settings/client/tool-switches.js'")

const VIEW = {
  botId: 'bot-a',
  live: true,
  localAgent: false,
  ignored: [],
  groups: [
    {
      id: 'anbot',
      label: 'Anbot tools',
      tools: [
        { name: 'delegate_work', description: 'Delegate a concrete task to another Bot on the team.', on: true, blocked: false, blockedBy: null },
        { name: 'bash', description: 'Run a shell command.', on: false, blocked: false, blockedBy: null },
      ],
    },
    {
      id: 'anbot:dispatch',
      label: 'Hand-offs',
      locales: { zh: { name: '派活' } },
      tools: [
        { name: 'note_bot', description: 'Leave a one-way silent note.', on: true, blocked: true, blockedBy: 'anbot:dispatch' },
      ],
    },
  ],
}

function mountCard({ view = VIEW } = {}) {
  const states = new Map()
  const effects = new Map()
  let path = ''
  let idx = 0
  const slot = () => `${path}#${idx++}`
  const sameDeps = (a, b) => a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]))

  const React = {
    Fragment: Symbol('Fragment'),
    createElement(type, props, ...children) {
      return { type, props: props ?? {}, children: children.flat(Infinity) }
    },
    useState(init) {
      const k = slot()
      if (!states.has(k)) states.set(k, typeof init === 'function' ? init() : init)
      return [states.get(k), next => states.set(k, typeof next === 'function' ? next(states.get(k)) : next)]
    },
    useEffect(fn, deps) {
      const k = slot()
      const prev = effects.get(k)
      if (!prev || !sameDeps(prev.deps, deps)) {
        prev?.cleanup?.()
        const cleanup = fn()
        effects.set(k, { deps, cleanup: typeof cleanup === 'function' ? cleanup : null })
      }
    },
  }

  function render(node, prefix = 'r') {
    if (node === null || node === undefined || typeof node === 'boolean') return null
    if (typeof node !== 'object') return node
    if (Array.isArray(node)) return node.map((child, i) => render(child, `${prefix}.${i}`))
    if (typeof node.type === 'function') {
      const prevPath = path
      const prevIdx = idx
      path = prefix
      idx = 0
      const out = node.type({ ...node.props, children: node.children })
      path = prevPath
      idx = prevIdx
      return render(out, `${prefix}>`)
    }
    return { ...node, children: (node.children ?? []).map((child, i) => render(child, `${prefix}.${child?.props?.key ?? i}`)).filter(c => c !== null) }
  }

  const mod = { exports: {} }
  new Function('module', 'exports', 'require', bundleCode)(mod, mod.exports, (id) => {
    if (id === '@deepseek-ai/dsh-client-ui-primitives') return {}
    return React
  })
  const { BotToolsCard } = mod.exports

  const calls = []
  const previous = globalThis.fetch
  globalThis.fetch = async (url, options) => {
    const body = JSON.parse(options.body)
    calls.push(body)
    return { ok: true, json: async () => ({ ok: true, value: view }) }
  }
  const Card = ({ title, children }) => React.createElement('section', null, React.createElement('h3', null, title), ...(children ?? []))
  const draw = () => render(React.createElement(BotToolsCard, { bot: { id: 'bot-a', name: 'Alpha' }, Card }))
  return { draw, calls, restore: () => { globalThis.fetch = previous } }
}

function findAll(node, pred, out = []) {
  if (!node || typeof node !== 'object') return out
  if (Array.isArray(node)) { for (const c of node) findAll(c, pred, out); return out }
  if (pred(node)) out.push(node)
  for (const c of node.children ?? []) findAll(c, pred, out)
  return out
}

function textOf(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  return (node.children ?? []).map(textOf).join('')
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0))

test('the Tools card lists every tool with a switch, and a flip asks the host to switch it', async (t) => {
  const { draw, calls, restore } = mountCard()
  t.after(restore)
  draw()
  await flush()
  const tree = draw()

  // Nothing is stale in this view, so the card says nothing about it.
  assert.doesNotMatch(textOf(tree), /no longer exist/)

  const labels = findAll(tree, node => node.props?.className === 'bt-bs-label').map(node => textOf(node))
  assert.ok(labels.includes('delegate_work'), 'the team tool is listed')
  assert.ok(labels.includes('bash'), 'the DSH tool is listed')

  const switches = findAll(tree, node => node.props?.role === 'switch')
  assert.equal(switches.length, 3, 'every tool has a switch')
  const byLabel = Object.fromEntries(switches.map(node => [node.props['aria-label'], node]))
  assert.equal(byLabel.delegate_work.props['aria-checked'], true)
  assert.equal(byLabel.bash.props['aria-checked'], false)
  // A tool the feature already closed cannot be flipped here.
  assert.equal(byLabel.note_bot.props.disabled, true)

  byLabel.delegate_work.props.onClick()
  await flush()
  const toggle = calls.find(call => call.endpoint === 'bot-tool-toggle')
  assert.ok(toggle, 'the switch asks the host')
  assert.deepEqual(toggle.payload, { botId: 'bot-a', name: 'delegate_work', enabled: false })
})

test('the Tools card turns every tool back on', async (t) => {
  const { draw, calls, restore } = mountCard()
  t.after(restore)
  draw()
  await flush()
  const tree = draw()
  const button = findAll(tree, node => node.props?.type === 'button' && textOf(node) === 'Turn all on')[0]
  assert.ok(button, 'the card has a button that turns every tool on')
  button.props.onClick()
  await flush()
  const reset = calls.find(call => call.endpoint === 'bot-tools-reset')
  assert.ok(reset, 'the button asks the host')
  assert.deepEqual(reset.payload, { botId: 'bot-a' })
})

test('the card says a stale saved tool is ignored, and that the switch bites at the next call', async (t) => {
  const { draw, restore } = mountCard({ view: { ...VIEW, ignored: ['gone_tool'] } })
  t.after(restore)
  draw()
  await flush()
  const tree = draw()
  const text = textOf(tree)
  // The stale name is ignored, and it leaves the saved list with the next save.
  assert.match(text, /Some saved tools no longer exist and are ignored\./)
  assert.match(text, /They leave the saved list the next time you change a switch here\./)
  // The switch bites at the next call, also in a turn that is already running.
  assert.match(text, /It takes effect at the next call, even in a turn that is already running/)
})

test('a Bot on a local agent says so instead of showing switches that do nothing', async (t) => {
  const { draw, restore } = mountCard({
    view: { ...VIEW, localAgent: true, groups: [] },
  })
  t.after(restore)
  draw()
  await flush()
  const tree = draw()
  assert.equal(findAll(tree, node => node.props?.role === 'switch').length, 0, 'no switch is shown')
  assert.match(textOf(tree), /local agent/)
})

test('a saved name with no live Session says it cannot be confirmed', async (t) => {
  // An idle Bot cannot tell a tool that is gone from one of a Session that is not
  // running, so the card says so instead of calling the name gone.
  const view = {
    ...VIEW,
    live: false,
    groups: [{ id: 'anbot', label: 'Anbot tools', tools: [{ name: 'bash', description: '', on: false, blocked: false, blockedBy: null, unconfirmed: true }] }],
  }
  const { draw, restore } = mountCard({ view })
  t.after(restore)
  draw()
  await flush()
  const tree = draw()
  assert.match(textOf(tree), /cannot confirm this tool still exists/)
  assert.equal(findAll(tree, node => node.props?.role === 'switch').length, 1, 'it is still a switch, so it can be turned back on')
})
