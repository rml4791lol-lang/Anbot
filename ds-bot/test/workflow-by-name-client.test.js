import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// The workflow list, the mounting card, the confirmation card of `workflow_run` and the
// definition facts of a run, drawn with the real React and a real DOM. jsdom comes from
// the harness that test/harness-resolve.mjs found.
const PLUGIN = dirname(dirname(fileURLToPath(import.meta.url)))
const { JSDOM } = createRequire(join(process.env.DSH_HARNESS ?? join(PLUGIN, '..', 'deepseek-harness'), 'package.json'))('jsdom')
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/', pretendToBeVisual: true })
globalThis.window = dom.window
globalThis.document = dom.window.document
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true })
globalThis.requestAnimationFrame = dom.window.requestAnimationFrame?.bind(dom.window) ?? (() => 0)
globalThis.cancelAnimationFrame = dom.window.cancelAnimationFrame?.bind(dom.window) ?? (() => {})
globalThis.IS_REACT_ACT_ENVIRONMENT = true

// What the host answers by endpoint; each request is recorded.
const routes = new Map()
const asked = []
globalThis.fetch = async (route, init) => {
  const { endpoint, payload } = JSON.parse(init.body)
  asked.push({ endpoint, payload })
  const out = routes.has(endpoint) ? await routes.get(endpoint)(payload) : { ok: true, value: null }
  return { ok: true, json: async () => out }
}

const { createElement: h, act } = await import('react')
const { createRoot } = await import('react-dom/client')
const { RunPanelView } = await import('../src/features/workflow/client/workflow-panel.js')
const { WorkflowRunReviewCell } = await import('../src/features/workflow/client/workflow-run.js')
const { BotWorkflowsCard } = await import('../src/features/workflow/client/workflow-settings.js')

async function mount(element) {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  await act(async () => { root.render(element) })
  const setValue = (node, value) => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(node, value)
    node.dispatchEvent(new window.Event('input', { bubbles: true }))
  }
  return {
    container,
    $: selector => container.querySelector(selector),
    $$: selector => [...container.querySelectorAll(selector)],
    click: node => act(async () => { node.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) }),
    type: (node, value) => act(async () => { setValue(node, value) }),
    blur: node => act(async () => { node.dispatchEvent(new window.FocusEvent('focusout', { bubbles: true })) }),
    render: next => act(async () => { root.render(next) }),
    unmount: () => act(async () => { root.unmount(); container.remove() }),
  }
}
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
const textOf = node => node.textContent.replace(/\s+/g, ' ').trim()
const texts = (view, selector) => view.$$(selector).map(textOf)
const hash = prefix => `${prefix}${'0123456789abcdef'.repeat(4)}`.slice(0, 64)

const platform = { id: 'a', name: 'Chief', sessionId: 's1', avatar: { shape: 'anbot' } }
const runAt = extra => ({ id: 'run-by-name', botId: 'a', sessionId: 's1', status: 'completed', phase: null, phases: [], ...extra })

test('the saved list shows all three scopes with their source and hash, and only editable ones can be removed', async (t) => {
  const defs = [
    { id: 'survey', name: 'Survey', description: 'Read repositories', source: 'product', preset: 'research', hash: hash('aaa') },
    { id: 'survey', name: 'Survey', description: 'A project copy', source: 'project', hash: hash('bbb') },
    { id: 'notes', name: 'Notes', description: '', source: 'global', hash: hash('ccc'), params: { scope: { type: 'string', required: true, default: 'all' } } },
    { id: 'topics', name: 'Topics', description: '', source: 'global', hash: hash('ddd'), params: { topic: { type: 'string', required: true } } },
  ]
  const removed = []
  const ran = []
  routes.set('workflow-run', () => ({ ok: true, value: runAt({ id: 'run-by-name', script: 'return 1' }) }))
  routes.set('workflow-definitions', (payload) => ({ ok: true, value: payload?.botId === 'a' ? defs : [] }))
  routes.set('workflow-definition-remove', (payload) => {
    removed.push(payload)
    return { ok: true, value: { removed: true, id: payload.id } }
  })
  t.after(() => { routes.delete('workflow-run'); routes.delete('workflow-definitions'); routes.delete('workflow-definition-remove') })
  const view = await mount(h(RunPanelView, { runId: 'run-by-name', sessionId: 's1', bot: platform, actions: { workflowRunDefinition: (...args) => ran.push(args) } }))
  t.after(view.unmount)
  await view.click(view.$$('.bt-rp-tab')[2])
  await settle()
  // The project scope is this Bot's folder, so the list is read with its id.
  assert.deepEqual(asked.filter(item => item.endpoint === 'workflow-definitions').map(item => item.payload), [{ botId: 'a' }])
  assert.deepEqual(texts(view, '.bt-rp-saved-name'), ['Survey', 'Survey', 'Notes', 'Topics'])
  // Every row names its source and the first twelve characters of the hash.
  assert.deepEqual(texts(view, '.bt-rp-saved-meta'), ['Product · aaa012345678', 'Project · bbb012345678', 'Global · ccc012345678', 'Global · ddd012345678'])
  // The product recipe has no Delete; the other three do.
  assert.equal(view.$$('.bt-rp-saved-row')[0].querySelectorAll('.bt-rp-saved-acts button').length, 1)
  assert.deepEqual(texts(view, '.bt-rp-saved-row').map(row => row.split('Delete').length - 1), [0, 1, 1, 1])
  // A definition whose required parameter has a default still runs from here; one that
  // needs a value it cannot fill has no Run button and points to the Bot.
  assert.equal(textOf(view.$$('.bt-rp-saved-row')[2].querySelector('.bt-rp-saved-acts button')), 'Run')
  assert.equal(view.$$('.bt-rp-saved-row')[2].querySelector('.bt-rp-saved-hint'), null)
  assert.equal(view.$$('.bt-rp-saved-row')[3].querySelector('.bt-rp-saved-acts button').textContent, 'Delete')
  assert.equal(textOf(view.$$('.bt-rp-saved-row')[3].querySelector('.bt-rp-saved-hint')), 'Needs arguments; ask the Bot to run it.')
  await view.click(view.$$('.bt-rp-saved-row')[0].querySelector('.bt-rp-saved-acts button'))
  assert.deepEqual(ran, [['survey', 'a', 'product', 'research']])
  const remove = view.$$('.bt-rp-saved-row')[1].querySelectorAll('.bt-rp-saved-acts button')[1]
  await view.click(remove)
  assert.equal(textOf(remove), 'Confirm delete')
  assert.deepEqual(removed, [])
  await view.click(remove)
  // The source names the file when two scopes hold the same id.
  assert.deepEqual(removed, [{ id: 'survey', botId: 'a', source: 'project' }])
})

const mountFixtures = () => ({
  mounts: [
    { name: 'Survey', definitionId: 'survey', source: 'global', mode: 'always', hash: hash('111'), valid: true, description: 'Read repositories' },
    { name: 'Report', definitionId: 'report', source: 'project', mode: 'catalog', hash: hash('222'), valid: true },
    { name: 'Changed', definitionId: 'changed', source: 'project', mode: 'catalog', hash: hash('333'), currentHash: hash('444'), valid: false, invalidReason: 'changed' },
    { name: 'Gone', definitionId: 'gone', source: 'global', mode: 'catalog', hash: hash('555'), valid: false, invalidReason: 'missing' },
  ],
})
const definitions = [
  { id: 'survey', name: 'Survey', description: 'The product recipe', source: 'product', preset: 'research', hash: hash('aaa') },
  { id: 'extra', name: 'Extra', description: 'Not mounted yet', source: 'project', hash: hash('eee') },
  { id: 'notes', name: 'Notes', source: 'global', hash: hash('fff') },
]
const Card = ({ title, children }) => h('section', null, h('h3', null, title), children)

test('the mounting card changes a mode, mounts again after a change, unmounts a missing file, and mounts a new definition', async (t) => {
  const fixtures = mountFixtures()
  const writes = []
  routes.set('workflow-mounts', payload => ({ ok: true, value: payload?.botId === 'a' ? fixtures.mounts : [] }))
  routes.set('workflow-definitions', payload => ({ ok: true, value: payload?.botId === 'a' ? definitions : [] }))
  routes.set('workflow-mount', (payload) => {
    writes.push(payload)
    const mounted = { name: payload.name, definitionId: payload.id, source: payload.source, mode: payload.mode, hash: hash('777'), valid: true }
    const at = fixtures.mounts.findIndex(item => item.name === payload.name)
    if (at === -1) fixtures.mounts.push(mounted)
    else fixtures.mounts[at] = mounted
    return { ok: true, value: mounted }
  })
  routes.set('workflow-unmount', (payload) => {
    writes.push(payload)
    fixtures.mounts = fixtures.mounts.filter(item => item.name !== payload.name)
    return { ok: true, value: { removed: true, name: payload.name } }
  })
  t.after(() => { for (const endpoint of ['workflow-mounts', 'workflow-definitions', 'workflow-mount', 'workflow-unmount']) routes.delete(endpoint) })
  const view = await mount(h(BotWorkflowsCard, { bot: platform, actions: {}, run: promise => Promise.resolve(promise).then(() => true, () => false), Card }))
  t.after(view.unmount)
  assert.deepEqual(asked.filter(item => item.endpoint === 'workflow-mounts').map(item => item.payload), [{ botId: 'a' }])
  const rows = () => view.$$('.bt-set-row').filter(row => row.querySelector('.bt-wf-facts'))
  // Two valid mounts carry the same three-tier control; the two invalid ones do not.
  assert.deepEqual(rows().map(row => row.querySelector('.bt-bs-label').textContent), ['Survey', 'Report', 'Changed', 'Gone'])
  assert.deepEqual(rows().map(row => row.querySelectorAll('.bt-seg button').length), [3, 3, 0, 0])
  assert.match(textOf(rows()[0]), /Global · 111012345678/)
  // A changed file says so and offers mounting again beside unmounting.
  assert.match(textOf(rows()[2]), /File changed/)
  assert.deepEqual([...rows()[2].querySelectorAll('.bt-wf-actions button')].map(textOf), ['Mount again', 'Unmount'])
  assert.equal(rows()[2].querySelector('.bt-wf-warn svg') !== null, true)
  // A missing definition only offers unmounting.
  assert.match(textOf(rows()[3]), /Definition missing/)
  assert.deepEqual([...rows()[3].querySelectorAll('.bt-wf-actions button')].map(textOf), ['Unmount'])
  // Catalog is a mount with that mode, not a separate endpoint.
  await view.click([...rows()[0].querySelectorAll('.bt-seg button')].find(button => textOf(button) === 'In catalog'))
  await settle()
  assert.deepEqual(writes[0], { botId: 'a', name: 'Survey', id: 'survey', source: 'global', mode: 'catalog' })
  // Off unmounts; the name is the key.
  const after = rows()[0]
  await view.click([...after.querySelectorAll('.bt-seg button')].find(button => textOf(button) === 'Off'))
  await settle()
  assert.deepEqual(writes[1], { botId: 'a', name: 'Survey' })
  // Mounting again rebinds the same definition at its current hash and keeps the mode it
  // was mounted with.
  const changed = rows().find(row => row.querySelector('.bt-wf-warn'))
  await view.click([...changed.querySelectorAll('.bt-wf-actions button')].find(button => textOf(button) === 'Mount again'))
  await settle()
  assert.deepEqual(writes[2], { botId: 'a', name: 'Changed', id: 'changed', source: 'project', mode: 'catalog' })
  // The entry at the top lists what is not mounted and mounts one as always.
  await view.click([...view.$$('.bt-set-row button')].find(button => textOf(button) === 'Mount a workflow'))
  assert.deepEqual(texts(view, '.bt-wf-list .bt-bs-label'), ['Survey', 'Extra', 'Notes'])
  const candidates = view.$$('.bt-wf-list .bt-set-row').filter(row => row.querySelector('.bt-bs-label') !== null)
  assert.match(textOf(candidates[1]), /Project · eee012345678/)
  await view.click([...candidates[1].querySelectorAll('button')].find(button => textOf(button) === 'Mount'))
  await settle()
  assert.deepEqual(writes[3], { botId: 'a', name: 'Extra', id: 'extra', source: 'project', mode: 'always' })
  assert.equal(view.$('.bt-wf-list').textContent.includes('No workflows to mount'), false)
})

test('a product mount shows the package\'s current hash marked changed, and a missing preset says so', async (t) => {
  const mounts = [
    { name: 'Recipe', definitionId: 'recipe', source: 'product', preset: 'research', mode: 'always', hash: hash('888'), currentHash: hash('999'), changed: true, valid: true, description: 'The recipe' },
    { name: 'Old', definitionId: 'old', source: 'product', preset: 'research', mode: 'always', hash: hash('aaa'), valid: false, invalidReason: 'no preset' },
  ]
  routes.set('workflow-mounts', () => ({ ok: true, value: mounts }))
  routes.set('workflow-definitions', () => ({ ok: true, value: [] }))
  t.after(() => { routes.delete('workflow-mounts'); routes.delete('workflow-definitions') })
  const view = await mount(h(BotWorkflowsCard, { bot: platform, actions: {}, Card }))
  t.after(view.unmount)
  const rows = () => view.$$('.bt-set-row').filter(row => row.querySelector('.bt-wf-facts'))
  // The card names the hash the package has now, not the one the mount pinned.
  assert.match(textOf(rows()[0]), new RegExp(`Product · ${hash('999').slice(0, 12)}`))
  assert.match(textOf(rows()[0]), /File changed/)
  // It stays valid: the three tiers are still there, and there is no "Mount again".
  assert.equal(rows()[0].querySelectorAll('.bt-seg button').length, 3)
  assert.equal([...rows()[0].querySelectorAll('.bt-wf-actions button')].some(button => textOf(button) === 'Mount again'), false)
  // Without the Bot's professional preset a product mount cannot be read.
  assert.match(textOf(rows()[1]), /No professional preset recorded/)
  assert.deepEqual([...rows()[1].querySelectorAll('.bt-wf-actions button')].map(textOf), ['Unmount'])
})

test('a start by name waits with its definition facts and answers the approval', async (t) => {
  const args = { name: 'Survey', args: { n: 2, scope: 'all' } }
  const liveArgs = object => ({ text: key => (typeof object[key] === 'string' ? object[key] : undefined), value: key => (typeof object[key] === 'string' ? undefined : object[key]) })
  const call = { kind: 'tool-call', callId: 'c1', name: 'workflow_run', argsRaw: JSON.stringify(args), args: liveArgs(args) }
  const flow = { name: 'Survey', description: 'Read the issues of 22 repositories.', args: { n: 2, scope: 'all' }, source: 'project', hash: hash('abc'), params: { n: { type: 'number', required: true }, scope: { type: 'string', default: 'all' } } }
  const approval = { id: 'ap1', tool: 'workflow_run', callId: 'c1', sessionId: 's1', answerable: true, detail: { text: flow.description, workflow: flow } }
  const useWork = work => select => select(work)
  const answered = []
  const actions = { answerApproval: (...args) => answered.push(args) }
  const view = await mount(h(WorkflowRunReviewCell, { call, sessionId: 's1', useWork: useWork({ approvals: [approval] }), actions }))
  t.after(view.unmount)
  assert.equal(textOf(view.$('.bt-run-title')), 'Survey')
  assert.equal(textOf(view.$('.bt-run-desc')), 'Read the issues of 22 repositories.')
  assert.deepEqual(view.$$('.bt-run-arg').map(row => [textOf(row.querySelector('.bt-run-arg-k')), textOf(row.querySelector('.bt-run-arg-v'))]), [['n', '2'], ['scope', 'all']])
  assert.equal(textOf(view.$('.bt-run-facts')), `Source: ProjectContent hash: ${hash('abc').slice(0, 12)}`)
  assert.deepEqual(view.$$('.bt-run-foot-acts button').map(textOf), ['Cancel', 'Start the workflow'])
  await view.click(view.$$('.bt-run-foot-acts button')[1])
  assert.deepEqual(answered, [['ap1', 'allow']])
  await view.click(view.$$('.bt-run-foot-acts button')[0])
  assert.deepEqual(answered, [['ap1', 'allow'], ['ap1', 'reject']])
  // While Anbot reviews the start, the buttons wait.
  await view.render(h(WorkflowRunReviewCell, { call, sessionId: 's1', useWork: useWork({ approvals: [{ ...approval, review: { status: 'reviewing' } }] }), actions }))
  assert.deepEqual(view.$$('.bt-run-foot-acts button').map(button => button.disabled), [true, true])
  // A refused start leaves one line; a success leaves the run's own card.
  const result = (callId, message) => ({ ...call, kind: 'tool-result', callId, isError: true, content: [{ type: 'text', text: message }] })
  await view.render(h(WorkflowRunReviewCell, { call: { ...call, callId: 'c2' }, sessionId: 's1', useWork: useWork({ approvals: [{ ...approval, callId: 'c2' }] }), actions }))
  await view.click(view.$$('.bt-run-foot-acts button')[0])
  await view.render(h(WorkflowRunReviewCell, { call: result('c2', 'The user rejected this tool call'), sessionId: 's1', useWork: useWork({ approvals: [] }), actions }))
  assert.equal(textOf(view.$('.bt-event')), 'Workflow not started: Survey')
  await view.render(h(WorkflowRunReviewCell, { call: result('c3', 'The workflow "Survey" is not mounted on this Bot. Ask the user to mount it.'), sessionId: 's1', useWork: useWork({ approvals: [] }), actions }))
  assert.equal(textOf(view.$('.bt-event')), 'Could not start the workflow: The workflow "Survey" is not mounted on this Bot. Ask the user to mount it.')
  await view.render(h(WorkflowRunReviewCell, { call: { ...call, callId: 'c4', kind: 'tool-result', isError: false, content: [] }, sessionId: 's1', useWork: useWork({ approvals: [] }), actions }))
  assert.equal(view.container.childElementCount, 0)
})

test('the run detail names the definition source and hash, and the input the run started with', async (t) => {
  routes.set('workflow-run', () => ({ ok: true, value: runAt({ name: 'Survey', definitionId: 'survey', definitionSource: 'product', definitionPreset: 'research', definitionHash: hash('abc'), args: { n: 2, scope: 'all' }, script: 'return 1' }) }))
  t.after(() => routes.delete('workflow-run'))
  const view = await mount(h(RunPanelView, { runId: 'run-by-name', sessionId: 's1', bot: platform, actions: {} }))
  t.after(view.unmount)
  await view.click(view.$$('.bt-rp-tab')[2])
  assert.deepEqual(view.$$('.bt-rp-kv').map(textOf), ['NameSurvey', 'PhasesNo phases were declared', `SourceProduct · ${hash('abc').slice(0, 12)}`, 'Parametersn: 2, scope: all'])
  assert.equal(view.$('.bt-rp-code').textContent, 'return 1')
})

test('the workflows card saves the Bot default budget on blur, refuses a non-count, and clears it when empty', async (t) => {
  const writes = []
  const bot = { ...platform, workflowBudget: 50_000 }
  const view = await mount(h(BotWorkflowsCard, {
    bot, actions: { updateBot: (id, patch) => writes.push([id, patch]) },
    run: promise => Promise.resolve(promise).then(() => true, () => false), Card,
  }))
  t.after(view.unmount)
  await settle()
  const field = view.$('.bt-wf-budget-input')
  assert.equal(field.value, '50000')
  await view.type(field, '120000')
  await view.blur(field)
  assert.deepEqual(writes, [['a', { workflowBudget: 120_000 }]])
  // A value that is not a whole count is refused in place and nothing is written.
  await view.type(field, '1.5')
  await view.blur(field)
  assert.equal(writes.length, 1)
  assert.equal(field.getAttribute('aria-invalid'), 'true')
  // Empty means no default at all.
  await view.type(field, '')
  await view.blur(field)
  assert.deepEqual(writes.at(-1), ['a', { workflowBudget: null }])
})

test('Escape puts the saved budget back instead of saving the draft', async (t) => {
  const writes = []
  const bot = { ...platform, workflowBudget: 50_000 }
  const view = await mount(h(BotWorkflowsCard, {
    bot, actions: { updateBot: (id, patch) => writes.push([id, patch]) },
    run: promise => Promise.resolve(promise).then(() => true, () => false), Card,
  }))
  t.after(view.unmount)
  await settle()
  const field = view.$('.bt-wf-budget-input')
  field.focus()
  await view.type(field, '120000')
  await act(async () => {
    field.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  })
  assert.deepEqual(writes, [])
  assert.equal(field.value, '50000')
})

test('the client wires the mounting card, the confirmation card and the styles', () => {
  const read = name => readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8')
  const settings = read('features/bot-settings/client/bot-settings.js')
  // The Tools card sits between them, so this reads the order, not the adjacency.
  assert.match(settings, /h\(BotCapabilitiesCard, \{ bot, roster, actions, run, Card \}\),[\s\S]{0,200}h\(BotWorkflowsCard, \{ bot, run, actions, Card \}\)/)
  const cells = read('client/cells.js')
  assert.match(cells, /case 'workflow_run':\s+return h\(WorkflowRunReviewCell/)
  const index = read('client/index.js')
  assert.match(index, /WORKFLOW_SETTINGS_CSS/)
})
