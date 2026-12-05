import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'

const PLUGIN = dirname(dirname(fileURLToPath(import.meta.url)))

// The card draws in the chat and has no container of its own; this bundle is rendered
// with the minimal React stand-in the other client tests use, hooks numbered by the
// order the render expands them.
const { outputFiles } = await build({
  stdin: { contents: "export { ProposalCard, ProposalCall, findProposal, revisionMessage } from './src/client/proposal-card.js'", resolveDir: PLUGIN },
  bundle: true, format: 'cjs', platform: 'browser', write: false, logLevel: 'silent',
  external: ['react', 'react-dom', '@deepseek-ai/dsh-client-ui-primitives'],
})
let slots = []
let idx = 0
let tree = null
let props = {}
const expand = (node) => {
  if (node === null || node === undefined || node === false || node === true) return node
  if (Array.isArray(node)) return node.map(expand)
  if (typeof node !== 'object') return node
  if (typeof node.type === 'function') return expand(node.type(node.props))
  return { ...node, props: { ...node.props, children: expand(node.props?.children) } }
}
const rerender = () => { idx = 0; tree = expand(module.exports.ProposalCard(props)) }
const react = {
  createElement: (type, p, ...children) => ({ type, props: { ...p, children } }),
  Fragment: 'fragment',
  useCallback: fn => fn,
  useMemo: make => make(),
  useEffect() {}, useLayoutEffect() {},
  useId: () => 'prop-id',
  useState: (initial) => {
    const i = idx++
    if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial
    return [slots[i], (value) => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; rerender() }]
  },
  useRef: (current) => {
    const i = idx++
    if (!(i in slots)) slots[i] = { current }
    return slots[i]
  },
}
const module = { exports: {} }
runInNewContext(outputFiles[0].text, {
  module, exports: module.exports,
  document: { hidden: false },
  window: { matchMedia: () => ({ matches: false }), addEventListener() {}, removeEventListener() {} },
  require: name => (name === 'react' ? react : name === 'react-dom' ? { createPortal: node => node } : {}),
})
const { findProposal, revisionMessage } = module.exports

const text = (node) => {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(text).join('')
  if (typeof node.type === 'function') return text(node.type(node.props))
  return text(node.props?.children)
}
const all = (node, cls, out = []) => {
  if (Array.isArray(node)) { node.forEach(child => all(child, cls, out)); return out }
  if (node === null || node === undefined || typeof node !== 'object') return out
  if (typeof node.type === 'function') return all(node.type(node.props), cls, out)
  if (String(node.props?.className ?? '').split(/\s+/).includes(cls)) out.push(node)
  return all(node.props?.children, cls, out)
}
const button = (label) => {
  const out = []
  const walk = (node) => {
    if (Array.isArray(node)) { node.forEach(walk); return }
    if (node === null || node === undefined || typeof node !== 'object') return
    if (node.type === 'button' && text(node) === label) out.push(node)
    walk(node.props?.children)
  }
  walk(tree)
  return out[0]
}

const lead = { id: 'anbot', name: 'Anbot', color: 'blue', avatar: { shape: 'whale' } }
const record = (extra = {}) => ({
  id: 'proposal-1', state: 'proposed', name: 'Scout', does: 'Watch competitors every day.', not: 'Write comparison posts.',
  leadId: 'anbot', model: 'deepseek/flash', skills: [{ name: 'research', purpose: 'Search the web' }, { name: 'reading', purpose: 'Read pages' }],
  done: 'A short list before 8am, each with a link.', why: 'The lead is full.',
  firstTasks: [
    { task: 'Follow three competitors', done: 'A list with links', evidence: 'The links themselves' },
    { task: 'Write the first brief', done: 'The brief is read', evidence: 'The brief file' },
  ],
  engine: 'model', ask: { what: 'A working folder of its own', value: '/team/scout' }, changes: [], by: 'anbot', sessionId: 's1', callId: 'call-1',
  createdAt: 10, updatedAt: 10, ...extra,
})
const roster = (proposals) => ({ byId: { anbot: lead }, models: [{ ref: 'deepseek/flash', name: 'Flash' }], proposals })
const actions = () => {
  const calls = []
  return {
    calls,
    openSettings: (...args) => calls.push(['settings', ...args]),
    proposalAgree: id => calls.push(['agree', id]),
    proposalDrop: id => calls.push(['drop', id]),
    send: (sessionId, message) => { calls.push(['send', sessionId, message]); return Promise.resolve() },
  }
}
const render = (proposal, act = actions()) => {
  slots.length = 0
  props = { proposal, roster: roster({ 'proposal-1': proposal }), actions: act, sessionId: 's1' }
  rerender()
  return act
}

test('the proposed card names every part of the draft and both first tasks', () => {
  render(record())
  const shown = text(tree)
  for (const part of ['I would set it up like this', 'Scout', 'Watch competitors every day.', 'Write comparison posts.',
    'Anbot', 'Flash', 'research', 'reading', 'A short list before 8am, each with a link.',
    'Follow three competitors', 'A list with links', 'The links themselves',
    'Write the first brief', 'The brief is read', 'The brief file',
    'Model', 'The lead is full.', 'A working folder of its own', '/team/scout', 'Agree', 'Change something', 'Forget it']) {
    assert.match(shown, new RegExp(part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), part)
  }
  // Nine rows: name, does, does not, lead, its model, skills, done, first two tasks, runs on.
  assert.equal(all(tree, 'bt-prop-row').length, 9)
  assert.equal(all(tree, 'bt-prop-task').length, 2)
})

test('with no ask there is no Yours to decide row at all', () => {
  render(record({ ask: undefined }))
  const shown = text(tree)
  assert.doesNotMatch(shown, /Yours to decide/)
  assert.equal(all(tree, 'bt-prop-ask').length, 0)
})

test('a local engine reads Local agent, and changes name their field and both values', () => {
  render(record({ engine: 'local', changes: [{ field: 'Name', from: 'Scout', to: 'Echo' }, { field: 'Skills', from: 'research', to: 'reading' }] }))
  const shown = text(tree)
  assert.match(shown, /Local agent/)
  assert.match(shown, /Revised: Name Scout → Echo; Skills research → reading/)
})

test('Change something opens one input; Send posts the fixed revision sentence in the same chat', async () => {
  const act = render(record())
  button('Change something').props.onClick()
  const form = all(tree, 'bt-prop-edit')[0]
  assert.ok(form)
  assert.equal(all(tree, 'bt-prop-edit')[0].props.children[1].props.disabled, undefined)
  const input = all(tree, 'bt-prop-edit')[0].props.children[0]
  input.props.onChange({ target: { value: 'call it Echo' } })
  all(tree, 'bt-prop-edit')[0].props.onSubmit({ preventDefault() {} })
  await Promise.resolve()
  assert.deepEqual(act.calls, [['send', 's1', 'Revise the Bot proposal (id: proposal-1): call it Echo']])
  assert.equal(all(tree, 'bt-prop-edit').length, 0, 'the input closes after it sends')
})

test('Agree calls proposal-agree and Forget it calls proposal-drop with this record id', () => {
  const act = render(record())
  button('Agree').props.onClick()
  button('Forget it').props.onClick()
  assert.deepEqual(act.calls, [['agree', 'proposal-1'], ['drop', 'proposal-1']])
})

test('a taken name is said on the card and Agree stays disabled until a revision', () => {
  render(record({ conflict: 'name' }))
  const shown = text(tree)
  assert.match(shown, /Scout is already on the team/)
  assert.equal(button('Agree').props.disabled, true)
  // The host clears the conflict when a revision changes the name.
  render(record())
  assert.equal(button('Agree').props.disabled, false)
})

test('created says who owns it and See it opens that Bot; dropped says one line', () => {
  const act = render(record({ state: 'created', botId: 'bot-scout' }))
  assert.match(text(tree), /Scout is on the team now, under Anbot\./)
  button('See it').props.onClick()
  assert.deepEqual(act.calls, [['settings', 'bots', 'bot-scout']])
  render(record({ state: 'dropped' }))
  const dropped = text(tree)
  assert.match(dropped, /All right, not for now\./)
  assert.doesNotMatch(dropped, /Agree/)
})

test('the card finds its call first, then the newest submission in the session', () => {
  const records = {
    a: record({ id: 'a', callId: 'call-a', createdAt: 5, sessionId: 's1' }),
    b: record({ id: 'b', callId: 'call-b', createdAt: 9, sessionId: 's1' }),
    c: record({ id: 'old', callId: undefined, createdAt: 2, sessionId: 's1' }),
  }
  assert.equal(findProposal(records, 's1', 'call-b').id, 'b')
  assert.equal(findProposal(records, 's1', 'call-other').id, 'b')
  assert.equal(findProposal({}, 's1', 'call-a'), undefined)
})

test('the call cell stays empty until the record reaches the roster', () => {
  props = { sessionId: 's1', callId: 'call-1', roster: { proposals: {} }, actions: actions() }
  const empty = module.exports.ProposalCall(props)
  assert.equal(empty.type.name, 'CellEmpty')
  const found = module.exports.ProposalCall({ ...props, roster: roster({ 'proposal-1': record() }) })
  assert.equal(found.type.name, 'ProposalCard')
})

test('the revision sentence keeps the exact shape the model reads', () => {
  assert.equal(revisionMessage('proposal-9', 'call it Echo'), 'Revise the Bot proposal (id: proposal-9): call it Echo')
})
