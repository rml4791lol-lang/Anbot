// The Bot draft card in a chat (design §12, #98): a layer to read at a glance and one to
// open for the detail, every part of it changeable in place, Agree as the main action and
// Forget it beside it. The card is drawn from the record the host keeps, so a revision, a
// taken name or the outcome show at once. Bundled once and rendered with a minimal React:
// components run as plain functions and hooks are numbered by the order a render expands them.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'

const PLUGIN = dirname(dirname(fileURLToPath(import.meta.url)))
const { outputFiles } = await build({
  stdin: { contents: "export { ProposalCard, ProposalCall, findProposal, rowMessage, glanceRows, detailRows, PROPOSE_CSS } from './src/features/proposals/client/proposal-card.js'", resolveDir: PLUGIN },
  bundle: true, format: 'cjs', platform: 'browser', write: false, logLevel: 'silent',
  external: ['react', 'react-dom', '@deepseek-ai/dsh-client-ui-primitives', './mark.js'],
})
let slots = []
let idx = 0
const react = {
  createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
  Fragment: 'fragment',
  useCallback: fn => fn,
  useEffect() {}, useLayoutEffect() {}, useId: () => 'prop-id',
  useMemo: make => make(),
  useState: (initial) => {
    const i = idx++
    if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial
    return [slots[i], (value) => { slots[i] = typeof value === 'function' ? value(slots[i]) : value }]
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
  require: name => (name === 'react' ? react
    : name === 'react-dom' ? { createPortal: node => node }
      : name === './mark.js' ? { BotAvatar: props => ({ type: 'avatar', props }) }
        : {}),
})
const { ProposalCard, ProposalCall, findProposal, rowMessage, glanceRows, detailRows, PROPOSE_CSS } = module.exports

// A full render: function components run with their props, hooks take their slots in order.
const expand = (node) => {
  if (node === null || node === undefined || node === false || node === true) return null
  if (Array.isArray(node)) return node.map(expand)
  if (typeof node !== 'object') return node
  if (typeof node.type === 'function') return expand(node.type(node.props))
  return { ...node, props: { ...node.props, children: expand(node.props?.children) } }
}
const text = (node) => {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(text).join('')
  return text(node.props?.children)
}
const findAll = (node, match) => {
  const found = []
  const visit = (entry) => {
    if (Array.isArray(entry)) { entry.forEach(visit); return }
    if (!entry || typeof entry !== 'object') return
    if (match(entry)) found.push(entry)
    visit(entry.props?.children)
  }
  visit(node)
  return found
}
const withClass = (node, cls) => findAll(node, each => String(each.props?.className ?? '').split(/\s+/).includes(cls))
const button = (label) => findAll(tree, each => each.type === 'button' && text(each) === label)[0]

const SPEC = {
  domain: '按选题写出要发的文案', notResponsible: '不画分镜，不剪片', inputs: '选题和字数',
  deliverables: '一篇可发布的文案', dod: '每篇 600 字以内', escalation: '涉及价格时交回用户', stopRules: '素材不全时先停下来说明',
}
const record = (extra = {}) => ({
  id: 'proposal-1', state: 'proposed', name: '折页', leads: ['lead'], spec: SPEC,
  why: '写作和校对分开，返工会少。',
  firstTasks: [
    { task: '写第一篇', done: '600 字以内', evidence: '文案文件' },
    { task: '挑错字', done: '一张错字表', evidence: '错字表文件' },
  ],
  skills: [{ name: 'copywriting', purpose: 'Write copy' }],
  model: 'ds/flash', changes: [], by: 'anbot', sessionId: 's1', callId: 'call-1', createdAt: 10, updatedAt: 10, ...extra,
})
const lead = { id: 'lead', name: '厨师', color: 'orange', avatar: { shape: 'raincoat' }, model: 'ds/v4' }
const rosterFor = (proposals, extra = {}) => ({ byId: { lead }, bots: [lead], models: [{ ref: 'ds/flash', name: 'Flash' }, { ref: 'ds/v4', name: 'V4' }], proposals, ...extra })

let tree = null
let props = {}
// A state change does not render by itself here: hooks take their slots in call order, so
// every redraw starts the count again.
const redraw = () => { idx = 0; tree = expand(ProposalCard(props)) }
const render = (proposal, { roster = rosterFor({ 'proposal-1': proposal }), act, sessionId = 's1' } = {}) => {
  slots.length = 0
  idx = 0
  const actions = act ?? {
    calls: [],
    proposalAgree: id => actions.calls.push(['agree', id]),
    proposalDrop: id => actions.calls.push(['drop', id]),
    openBot: id => actions.calls.push(['open', id]),
    send: (id, message) => { actions.calls.push(['send', id, message]); return Promise.resolve(true) },
  }
  props = { proposal, roster, actions, sessionId }
  redraw()
  return actions
}

test('the first layer reads at a glance: the draft, why, what is the user’s own to decide, and three actions', () => {
  render(record({ ask: { what: 'Run on Claude Code', value: 'Yes' }, workDir: '/team/copy' }))
  const shown = text(tree)
  for (const part of ['I would set it up like this', 'Name', '折页', 'Does', SPEC.domain, 'Does not', SPEC.notResponsible, 'Reports to', '厨师',
    'Its model', 'Flash', 'Skills', 'copywriting', 'What counts as done', SPEC.dod, 'Why', '写作和校对分开，返工会少。',
    'Yours to decide', 'A working folder of its own: /team/copy', 'Run on Claude Code: Yes', 'Agree', 'Change something', 'Forget it', 'Details']) {
    assert.ok(shown.includes(part), `the card does not say: ${part}`)
  }
  assert.equal(tree.type, 'article')
  assert.equal(tree.props['aria-label'], 'A new Bot, as Anbot would set it up')
  // Seven rows, as the confirmed prototype: name, does, does not, lead, model, skills, done.
  assert.equal(withClass(tree, 'bt-prop-row').length, 7)
  // The detail stays closed until it is opened.
  for (const hidden of ['写第一篇', '挑错字', '选题和字数', '一篇可发布的文案', '涉及价格时交回用户', '素材不全时先停下来说明', 'Done when:', 'Evidence:']) {
    assert.equal(shown.includes(hidden), false, `the first layer shows detail: ${hidden}`)
  }
})

test('with nothing of the user’s own to decide, that line is not drawn', () => {
  render(record())
  assert.equal(text(tree).includes('Yours to decide'), false)
  assert.equal(withClass(tree, 'bt-prop-ask').length, 0)
})

test('Details opens the second layer: the two orders with their checks, and the rest of the job contract', () => {
  render(record())
  const toggle = button('Details')
  assert.equal(toggle.props['aria-expanded'], false)
  toggle.props.onClick()
  redraw()
  const shown = text(tree)
  for (const part of ['First order', '写第一篇', 'Done when: 600 字以内', 'Evidence: 文案文件', 'Second order', '挑错字', 'Done when: 一张错字表', 'Evidence: 错字表文件',
    'Inputs', '选题和字数', 'Deliverables', '一篇可发布的文案', 'Escalation', '涉及价格时交回用户', 'Stop rules', '素材不全时先停下来说明']) {
    assert.ok(shown.includes(part), `the detail does not say: ${part}`)
  }
  // The first layer is still whole above it: its seven rows and the six of the detail.
  assert.equal(withClass(tree, 'bt-prop-row').length, 7 + 6)
  // Every part of the detail can be changed in place, and so can every row of the first layer.
  assert.equal(withClass(tree, 'bt-prop-more-detail').length, 1)
  assert.equal(button('Show less').props['aria-expanded'], true)
  assert.equal(withClass(tree, 'bt-prop-part').length, 7 + 6)
})

test('a part changes in place: one input with the current text, and Send posts one line that names that part', () => {
  const act = render(record())
  const nameRow = withClass(tree, 'bt-prop-part').find(node => text(node) === `Name折页`)
  nameRow.props.onClick()
  redraw()
  const form = withClass(tree, 'bt-prop-row-edit')[0]
  assert.ok(form, 'the row did not open an editor')
  const input = findAll(form, each => each.type === 'input')[0]
  assert.equal(input.props.value, '折页')
  input.props.onChange({ target: { value: '顺风耳' } })
  redraw()
  withClass(tree, 'bt-prop-row-edit')[0].props.onSubmit({ preventDefault() {} })
  assert.deepEqual(act.calls, [['send', 's1', 'Name: 顺风耳']])
  redraw()
  assert.equal(withClass(tree, 'bt-prop-row-edit').length, 0, 'the editor closes after it sends')
})

// The editor form is the row's own value, not a form nested in a wrapper: a rule written
// for `.bt-prop-row-edit form` never applies, and the input's intrinsic width then pushes
// Send under the next column, where a click misses it. The form itself must shrink.
test('the inline editor fits its column, so its Send stays inside it', () => {
  render(record())
  withClass(tree, 'bt-prop-part').find(node => text(node) === `Name折页`).props.onClick()
  redraw()
  const row = withClass(tree, 'bt-prop-row')[0]
  const value = withClass(row, 'bt-prop-value')[0]
  assert.equal(findAll(value, node => node.props?.className === 'bt-prop-row-edit').length, 1)
  const rule = /\.bt-prop-row-edit\{([^}]*)\}/.exec(PROPOSE_CSS)[1]
  assert.match(rule, /flex:1/)
  assert.match(rule, /min-width:0/)
})

test('Escape closes the editor without sending', () => {
  const act = render(record())
  withClass(tree, 'bt-prop-part').find(node => text(node) === `Name折页`).props.onClick()
  redraw()
  withClass(tree, 'bt-prop-row-edit')[0].props.onKeyDown({ key: 'Escape', preventDefault() {}, stopPropagation() {} })
  redraw()
  assert.equal(withClass(tree, 'bt-prop-row-edit').length, 0)
  assert.deepEqual(act.calls, [])
})

test('a part of the second layer changes the same way, with its lines kept', () => {
  const act = render(record({ spec: { ...SPEC, inputs: ['选题', '字数'] } }))
  button('Details').props.onClick()
  redraw()
  withClass(tree, 'bt-prop-part').find(node => text(node).startsWith('Inputs')).props.onClick()
  redraw()
  const area = findAll(withClass(tree, 'bt-prop-row-edit')[0], each => each.type === 'textarea')[0]
  assert.equal(area.props.value, '选题\n字数')
  area.props.onChange({ target: { value: '选题\n字数\n语气' } })
  redraw()
  withClass(tree, 'bt-prop-row-edit')[0].props.onSubmit({ preventDefault() {} })
  assert.deepEqual(act.calls, [['send', 's1', 'Inputs: 选题\n字数\n语气']])
})

test('while another draft waits in the same chat, the line names the draft it changes', () => {
  const act = render(record(), { roster: rosterFor({ 'proposal-1': record(), 'proposal-2': record({ id: 'proposal-2', name: '书签', createdAt: 20 }) }) })
  withClass(tree, 'bt-prop-part').find(node => text(node) === `Name折页`).props.onClick()
  redraw()
  const input = findAll(withClass(tree, 'bt-prop-row-edit')[0], each => each.type === 'input')[0]
  input.props.onChange({ target: { value: '顺风耳' } })
  redraw()
  withClass(tree, 'bt-prop-row-edit')[0].props.onSubmit({ preventDefault() {} })
  assert.deepEqual(act.calls, [['send', 's1', 'Name of "折页": 顺风耳']])
})

test('Change something opens one input, and Send posts the sentence exactly as it was typed', () => {
  const act = render(record())
  button('Change something').props.onClick()
  redraw()
  const form = withClass(tree, 'bt-prop-edit')[0]
  const input = findAll(form, each => each.type === 'input')[0]
  input.props.onChange({ target: { value: '  叫顺风耳，归厨师管  ' } })
  redraw()
  withClass(tree, 'bt-prop-edit')[0].props.onSubmit({ preventDefault() {} })
  redraw()
  assert.deepEqual(act.calls, [['send', 's1', '叫顺风耳，归厨师管']])
  // An empty line sends nothing and stays open.
  button('Change something').props.onClick()
  redraw()
  withClass(tree, 'bt-prop-edit')[0].props.onSubmit({ preventDefault() {} })
  redraw()
  assert.equal(withClass(tree, 'bt-prop-edit').length, 1)
  assert.deepEqual(act.calls, [['send', 's1', '叫顺风耳，归厨师管']])
})

test('Agree and Forget it call the host with this draft’s id', () => {
  const act = render(record())
  assert.equal(button('Agree').props.className, 'bt-send bt-soft-sm')
  button('Agree').props.onClick()
  button('Forget it').props.onClick()
  assert.deepEqual(act.calls, [['agree', 'proposal-1'], ['drop', 'proposal-1']])
})

test('a taken name is said on the card, and Agree waits for a new name', () => {
  render(record({ conflict: 'name' }))
  assert.ok(text(tree).includes('折页 is already on the team'))
  assert.equal(button('Agree').props.disabled, true)
  render(record())
  assert.equal(button('Agree').props.disabled, false)
})

test('what was changed is listed on the card', () => {
  render(record({ changes: [{ field: 'Name', from: '拾贝', to: '折页' }, { field: 'Reports to', from: '侦察', to: '厨师' }] }))
  assert.ok(text(tree).includes('Revised: Name 拾贝 → 折页; Reports to 侦察 → 厨师'))
})

test('created says who owns it and See it opens that Bot; dropped says one line', () => {
  let act = render(record({ state: 'created', botId: 'bot-1' }))
  assert.equal(tree.props.role, 'status')
  assert.ok(text(tree).includes('折页 is on the team now, under 厨师.'))
  button('See it').props.onClick()
  assert.deepEqual(act.calls, [['open', 'bot-1']])
  act = render(record({ state: 'dropped' }))
  assert.equal(text(tree), 'All right, not for now.')
  assert.equal(text(tree).includes('Agree'), false)
})

test('a draft with no model of its own shows what its first lead runs on; several leads are all named', () => {
  render(record({ model: undefined, leads: ['lead', 'lead2'] }), { roster: rosterFor({ 'proposal-1': record({ model: undefined, leads: ['lead', 'lead2'] }) }, { byId: { lead, lead2: { id: 'lead2', name: '侦察', color: 'blue', model: 'local-agent/x' } } }) })
  const shown = text(tree)
  assert.ok(shown.includes('Its modelV4'), `the lead's model is not shown: ${shown.slice(0, 200)}`)
  assert.ok(shown.includes('厨师') && shown.includes('侦察'))
})

test('the row helpers name each part and read lists as lines', () => {
  const proposal = record({ spec: { ...SPEC, inputs: ['选题', '字数'] } })
  const plain = rows => JSON.parse(JSON.stringify(rows.map(row => [row.key, row.label, row.text])))
  assert.deepEqual(plain(glanceRows(proposal, rosterFor({}))), [
    ['name', 'Name', '折页'], ['spec.domain', 'Does', SPEC.domain], ['spec.notResponsible', 'Does not', SPEC.notResponsible],
    ['leads', 'Reports to', '厨师'], ['model', 'Its model', 'Flash'], ['skills', 'Skills', 'copywriting'], ['spec.dod', 'What counts as done', SPEC.dod],
  ])
  assert.deepEqual(plain(detailRows(proposal)), [
    ['firstTasks.0', 'First order', '写第一篇'], ['firstTasks.1', 'Second order', '挑错字'], ['spec.inputs', 'Inputs', '选题\n字数'],
    ['spec.deliverables', 'Deliverables', '一篇可发布的文案'], ['spec.escalation', 'Escalation', '涉及价格时交回用户'], ['spec.stopRules', 'Stop rules', '素材不全时先停下来说明'],
  ])
  assert.equal(rowMessage({ proposal, label: 'Name', value: '顺风耳', named: false }), 'Name: 顺风耳')
  assert.equal(rowMessage({ proposal, label: 'Name', value: '顺风耳', named: true }), 'Name of "折页": 顺风耳')
})

test('the call cell follows its call, then the newest draft of the chat, and says what was drafted once the record is gone', () => {
  const records = {
    a: record({ id: 'a', callId: 'call-a', createdAt: 5 }),
    b: record({ id: 'b', callId: 'call-b', createdAt: 9 }),
  }
  assert.equal(findProposal(records, 's1', 'call-b').id, 'b')
  assert.equal(findProposal(records, 's1', 'call-other').id, 'b')
  assert.equal(findProposal(records, 's2', 'call-other'), undefined)
  assert.equal(findProposal({}, 's1', 'call-a'), undefined)

  const call = (callId, { args = { name: '折页' }, content = 'Proposed 折页 under 厨师 as proposal x.', done = true } = {}) => (done
    ? { kind: 'tool-result', name: 'propose_bot', callId, call: { name: 'propose_bot', argsRaw: JSON.stringify(args) }, content: [{ type: 'text', text: content }] }
    : { phase: 'start', name: 'propose_bot', callId, argsRaw: JSON.stringify(args) })
  const found = ProposalCall({ sessionId: 's1', callId: 'call-b', call: call('call-b'), roster: rosterFor(records), actions: {} })
  assert.equal(found.type.name, 'ProposalCard')
  assert.equal(ProposalCall({ sessionId: 's1', callId: 'call-c', call: call('call-c', { done: false }), roster: rosterFor({}), actions: {} }).type.name, 'CellEmpty')
  // A record pruned from the index, or a call that proposed nothing: one line, never an empty seat.
  const gone = text(ProposalCall({ sessionId: 's1', callId: 'call-z', call: call('call-z'), roster: rosterFor({}), actions: {} }))
  assert.equal(gone, 'Drafted 折页')
  const refused = text(ProposalCall({ sessionId: 's1', callId: 'call-y', call: call('call-y', { content: 'Not proposed: A Bot named 折页 is already on the team. Give it another name.' }), roster: rosterFor({}), actions: {} }))
  assert.equal(refused, 'A Bot named 折页 is already on the team. Give it another name.')
})
