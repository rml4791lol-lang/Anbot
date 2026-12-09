import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { removeHome } from './tmp-home.mjs'
import { fakeContext } from './fake-ctx.js'
import { install } from '../src/features/workflow/host/workflow-runs.js'
import { definitionParams, formatDefinition, parseDefinition, prepareArgs, readDefinition, removeDefinition, saveDefinition } from '../src/features/workflow/host/workflow-definitions.js'

const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms))
const startEvent = (runId, seq, time, extra = {}) => ({ type: 'tool-workflow/run-start', seq, time, data: { runId, name: 'survey', ...extra } })
const runEnd = (runId, stopReason, time) => ({ type: 'tool-workflow/run-end', seq: 300, time, data: { runId, stopReason } })
const header = (meta, script) => formatDefinition({ ...meta, script })
const legacy = (meta, script) => `/* anbot-workflow\n${JSON.stringify(meta, null, 2)}\n*/\n${script}\n`

// One Bot with its own chat, a background task and a group Session; `logs` and `usage`
// are what DSH holds, `jobs` its job registry, and `tools` its tool pipeline.
function fixture({ home, productDir, teamDir, logs = {}, runs, bot = {} } = {}) {
  let f
  const saves = []
  const tools = {
    execute: async (request) => {
      const call = request.calls[0]
      const exec = { name: call.name, callId: call.id, agent: request.agent, arguments: JSON.parse(call.arguments) }
      const decision = await f.decideWorkflow(exec)
      if (decision?.kind !== 'allow') {
        return { results: [{ callId: call.id, result: { isError: true, error: { message: decision?.reason ?? 'denied' } } }] }
      }
      const runId = `run-${saves.length + 1}-${Math.random().toString(16).slice(2, 8)}`
      f.event(request.agent.id, startEvent(runId, 1, 5000))
      f.ctx.emit('workflow/start', { id: runId, meta: exec.arguments.meta })
      const value = { kind: 'background', jobId: `job-${runId}`, runId }
      f.result(exec, { isError: false, value })
      return { results: [{ callId: call.id, result: { isError: false, value } }] }
    },
  }
  const ctx = fakeContext({ services: {
    tools,
    jobs: { get: () => ({ status: 'running' }), kill: () => 'already-finished' },
    sessionQuery: {
      observeSession: async (sessionId, options) => ({
        events: logs[sessionId] ?? [],
        projections: options?.projectionMode === 'none' ? undefined : { values: { tokenUsage: undefined } },
        [Symbol.dispose]() {},
      }),
    },
  } })
  const state = { bots: { bot: { id: 'bot', name: 'Bot', ...bot } }, ...(runs ? { workflow: { runs: structuredClone(runs) } } : {}) }
  const rt = {
    ctx, state, teamTools: [],
    ...(home === undefined ? {} : { home }),
    ...(productDir === undefined ? {} : { productWorkflowsDir: productDir }),
    ...(teamDir === undefined ? {} : { teamFolder: () => teamDir }),
    chatOwners: new Map([['chat', 'bot'], ['task', 'bot'], ['group-task', 'bot']]),
    groupOwners: new Map([['group', { botId: 'bot', roomId: 'room' }]]),
    taskOwners: new Map([['task', { taskId: 't1', botId: 'bot' }], ['group-task', { taskId: 't2', botId: 'bot', roomId: 'room' }]]),
    botOf: id => (id === 'bot' ? state.bots.bot : undefined),
    chatOf: id => (id === 'bot' ? 'chat' : undefined),
    resolveAgent: async id => ({ id, session: { id } }),
    selfOf: id => rt.chatOwners.get(id) ?? rt.groupOwners.get(id)?.botId,
    isBotSession: id => rt.chatOwners.has(id) || rt.groupOwners.has(id),
    isLocalAgentSession: () => false,
    load: async () => {},
    save: async () => { saves.push(structuredClone(state)) },
    warn() {},
  }
  install(rt)
  const listeners = name => ctx.listeners.get(name) ?? []
  f = {
    ctx, rt, state, saves, listeners,
    agent: (id, header) => ({ id, session: { id, ...(header ? { header } : {}) } }),
    // The `workflow` gate, then the `workflow_run` gate, as the pipeline runs them.
    decideWorkflow: (exec, after) => listeners('tools/pre-execute')[0](exec, after ?? (async () => undefined)),
    decideRun: (exec, after) => listeners('tools/pre-execute')[1](exec, after ?? (async () => undefined)),
    event: (sessionId, event) => listeners('session/event')[0]({ id: sessionId }, event),
    result: (exec, result) => listeners('tools/result')[0](exec, result),
  }
  return f
}

function writeWorkflow(dir, id, meta, script) {
  const content = header(meta, script)
  return { dir, id, path: join(dir, `${id}.wf.js`), content, hash: createHash('sha256').update(content).digest('hex'), script }
}

function place(files) {
  for (const file of files) {
    mkdirSync(file.dir, { recursive: true })
    writeFileSync(file.path, file.content, 'utf8')
  }
  return files
}

test('parameters fill from defaults and name the missing or wrongly typed item', () => {
  const def = { params: {
    topics: { type: 'array', required: true },
    count: { type: 'number', default: 3 },
    label: { type: 'string' },
  } }
  assert.deepEqual(prepareArgs(def, {}).args, { count: 3 })
  assert.equal(prepareArgs(def, {}).problem, 'parameter "topics" is required')
  assert.match(prepareArgs(def, { topics: 'alpha' }).problem, /parameter "topics" must be an array/)
  const good = prepareArgs(def, { topics: ['alpha', 'beta'] })
  assert.equal(good.problem, undefined)
  assert.deepEqual(good.args, { count: 3, topics: ['alpha', 'beta'] })
  // A value the declaration does not name still reaches the script.
  assert.deepEqual(prepareArgs(def, { topics: [], extra: 1 }).args, { count: 3, topics: [], extra: 1 })
  // An old definition's args are its defaults, with the type each value has.
  const old = parseDefinition(legacy({ name: 'Old', args: { repos: ['a', 'b'], n: 2 } }, 'return args'), 'old')
  assert.deepEqual(definitionParams(old), {
    repos: { type: 'array', default: ['a', 'b'] },
    n: { type: 'number', default: 2 },
  })
  assert.deepEqual(prepareArgs(old, { repos: ['c'] }).args, { repos: ['c'], n: 2 })
  // The inferred types are checked too, so a wrong value never reaches the script.
  assert.match(prepareArgs(old, { n: 'x' }).problem, /parameter "n" must be a number/)
  assert.match(prepareArgs(old, { repos: 3 }).problem, /parameter "repos" must be an array/)
})

test('a saved run writes params, never args, and the old args stay defaults', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ds-bot-wf-params-'))
  t.after(() => removeHome(dir))
  await saveDefinition(dir, {
    name: 'Param run', description: 'One run', script: 'return args.n', args: { n: 3, tags: ['x'] },
  })
  const raw = readFileSync(join(dir, 'param-run.wf.js'), 'utf8')
  assert.equal(raw.includes('"args"'), false)
  assert.deepEqual(parseDefinition(raw, 'param-run').params, {
    n: { type: 'number', default: 3 },
    tags: { type: 'array', default: ['x'] },
  })
  // Replacing the definition later keeps the header free of args.
  const replaced = await saveDefinition(dir, {
    name: 'Param run', script: 'return args.n', params: { n: { type: 'number', default: 4 } },
  }, { overwrite: true })
  assert.equal(replaced.saved, true)
  assert.equal(readFileSync(join(dir, 'param-run.wf.js'), 'utf8').includes('"args"'), false)
})

test('the three scopes list with source and hash, and product wins a name', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-wf-scopes-'))
  const productDir = join(home, 'package-workflows')
  const teamDir = join(home, 'team')
  t.after(() => removeHome(home))
  const product = writeWorkflow(join(productDir, 'development-debug'), 'shared', { name: 'Shared', description: 'From the package', params: { n: { type: 'number', default: 1 } } }, 'return args.n')
  const project = writeWorkflow(join(teamDir, '.anbot', 'workflows'), 'shared', { name: 'Shared', description: 'From the project' }, 'return 2')
  const global = writeWorkflow(join(home, 'workflows'), 'shared', { name: 'Shared', description: 'From the global folder' }, 'return 3')
  place([product, project, global])
  const f = fixture({ home, productDir, teamDir, bot: { preset: 'development-debug' } })
  await tick()
  const listed = f.rt.workflowDefinitionsView({ botId: 'bot' })
  assert.deepEqual(listed.map(item => [item.source, item.preset, item.name, item.hash.length]).sort(), [
    ['global', undefined, 'Shared', 64],
    ['product', 'development-debug', 'Shared', 64],
    ['project', undefined, 'Shared', 64],
  ].sort())
  // A mount by name pins the product recipe: a project file cannot shadow it.
  const mount = await f.rt.workflowMount({ botId: 'bot', name: 'Shared', mode: 'always' })
  assert.deepEqual([mount.name, mount.source, mount.preset, mount.mode, mount.valid], ['Shared', 'product', 'development-debug', 'always', true])
  assert.deepEqual(mount.params, { n: { type: 'number', default: 1 } })
  assert.deepEqual(f.rt.workflowMountsView('bot').map(item => [item.name, item.source, item.hash]), [['Shared', 'product', product.hash]])
  // The package's recipe cannot be mounted from a project file of the same name.
  const shadow = writeWorkflow(join(teamDir, '.anbot', 'workflows'), 'shared-2', { name: 'Shared' }, 'return 4')
  writeFileSync(shadow.path, shadow.content, 'utf8')
  await assert.rejects(f.rt.workflowMount({ botId: 'bot', name: 'Shared', source: 'project' }), { code: 'bot/invalid' })
  // With the recipe gone, the mount by name finds the project file next.
  const removed = removeDefinition(product.dir, 'shared')
  assert.deepEqual(removed, { removed: true, id: 'shared' })
  const next = await f.rt.workflowMount({ botId: 'bot', name: 'Shared', mode: 'always' })
  assert.deepEqual([next.source, next.preset], ['project', undefined])
  // With the project files gone too, the global one is what the name resolves to.
  removeDefinition(project.dir, 'shared')
  removeDefinition(project.dir, 'shared-2')
  const last = await f.rt.workflowMount({ botId: 'bot', name: 'Shared', mode: 'always' })
  assert.deepEqual([last.source, last.preset], ['global', undefined])
})

test('a mounted workflow is confirmed before it starts, and the run keeps its definition and input', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-wf-run-'))
  const teamDir = join(home, 'team')
  t.after(() => removeHome(home))
  const file = writeWorkflow(join(teamDir, '.anbot', 'workflows'), 'survey', {
    name: 'Survey',
    description: 'Read two notes',
    whenToUse: 'When two notes need reading',
    params: { topics: { type: 'array', required: true }, count: { type: 'number', default: 2 } },
  }, 'return args.topics.length')
  place([file])
  const f = fixture({ home, teamDir, logs: { chat: [runEnd('run-1', 'completed', 9000)] } })
  await tick()
  await f.rt.workflowMount({ botId: 'bot', name: 'Survey', mode: 'catalog' })
  const exec = f.agent('chat')
  const call = { name: 'workflow_run', callId: 'c1', agent: exec, arguments: { name: 'Survey', args: { topics: ['alpha'] } } }
  const asked = await f.decideRun(call)
  assert.equal(asked.kind, 'ask')
  assert.match(asked.reason, /Run the workflow "Survey"/)
  assert.match(asked.reason, /source: project/)
  assert.match(asked.reason, /content hash: [0-9a-f]{64}/)
  const detail = f.rt.workflowRunCallDetail('chat', 'c1')
  assert.equal(detail.text, 'Read two notes')
  assert.deepEqual(detail.workflow, {
    name: 'Survey', description: 'Read two notes', args: { topics: ['alpha'], count: 2 },
    source: 'project', hash: file.hash, params: { topics: { type: 'array', required: true }, count: { type: 'number', default: 2 } },
  })
  // The card's own call is not executed until the user allows it; a refusal leaves no run.
  assert.deepEqual(f.state.workflow?.runs ?? [], [])
  // A missing required item and a wrong type are refused before the card, naming the item.
  assert.match((await f.decideRun({ ...call, callId: 'c2', arguments: { name: 'Survey' } })).reason, /parameter "topics" is required/)
  assert.match((await f.decideRun({ ...call, callId: 'c3', arguments: { name: 'Survey', args: { topics: 3 } } })).reason, /parameter "topics" must be an array/)
  // The user allowed it: the tool starts the run, and the index keeps the definition.
  const started = await f.rt.workflowRunTool({ name: 'Survey', args: { topics: ['alpha'] } }, { agent: exec, callId: 'c4' })
  assert.match(started, /Started the workflow "Survey"/)
  await tick(120)
  const row = f.state.workflow.runs.find(entry => entry.name === 'Survey')
  assert.deepEqual([row.definitionId, row.definitionSource, row.definitionHash, row.by], ['survey', 'project', file.hash, 'model'])
  assert.deepEqual(row.args, { topics: ['alpha'], count: 2 })
  const view = await f.rt.workflowRunView(row.id)
  assert.deepEqual(view.args, { topics: ['alpha'], count: 2 })
  assert.equal(view.definitionSource, 'project')
  assert.equal(view.definitionHash, file.hash)
  // Unmounting forbids the name afterwards, and the list no longer shows it.
  await f.rt.workflowUnmount({ botId: 'bot', name: 'Survey' })
  assert.match((await f.decideRun({ ...call, callId: 'c5' })).reason, /is not mounted on this Bot/)
  assert.equal(f.rt.workflowMountsView('bot').length, 0)
  const listed = await f.rt.workflowListTool({ agent: exec })
  assert.equal(listed, 'No workflows are mounted on this Bot.')
})

test('a project file that changed after mounting is refused until it is mounted again', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-wf-change-'))
  const teamDir = join(home, 'team')
  t.after(() => removeHome(home))
  const file = writeWorkflow(join(teamDir, '.anbot', 'workflows'), 'daily', { name: 'Daily', description: 'One pass' }, 'return 1')
  place([file])
  const f = fixture({ home, teamDir })
  await tick()
  const mounted = await f.rt.workflowMount({ botId: 'bot', name: 'Daily', mode: 'always' })
  assert.equal(mounted.valid, true)
  const exec = { name: 'workflow_run', callId: 'c1', agent: f.agent('chat'), arguments: { name: 'Daily' } }
  assert.equal((await f.decideRun(exec)).kind, 'ask')
  // One byte more in the script is a different file.
  writeFileSync(file.path, `${readFileSync(file.path, 'utf8')}// one more byte\n`, 'utf8')
  const changed = f.rt.workflowMountsView('bot')[0]
  assert.deepEqual([changed.valid, changed.invalidReason], [false, 'changed'])
  assert.notEqual(changed.currentHash, changed.hash)
  assert.match((await f.decideRun({ ...exec, callId: 'c2' })).reason, /changed after it was mounted/)
  assert.equal((await f.rt.workflowListTool({ agent: f.agent('chat') })).includes('File changed'), true)
  // Mounting again pins the new bytes and the name runs again.
  const again = await f.rt.workflowMount({ botId: 'bot', name: 'Daily', mode: 'always' })
  assert.equal(again.valid, true)
  assert.equal(again.hash, changed.currentHash)
  assert.equal((await f.decideRun({ ...exec, callId: 'c3' })).kind, 'ask')
})

test('a product recipe stays mounted after it changes, and the card shows its new hash', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-wf-product-'))
  const productDir = join(home, 'package-workflows')
  t.after(() => removeHome(home))
  const file = writeWorkflow(join(productDir, 'review'), 'recipe', { name: 'Recipe', description: 'Old text' }, 'return 1')
  place([file])
  const f = fixture({ home, productDir, bot: { preset: 'review' } })
  await tick()
  const mounted = await f.rt.workflowMount({ botId: 'bot', name: 'Recipe', mode: 'always' })
  assert.equal(mounted.hash, file.hash)
  // The package upgrades: same recipe, new bytes.
  writeFileSync(file.path, header({ name: 'Recipe', description: 'New text', params: { n: { type: 'number', default: 2 } } }, 'return 2'), 'utf8')
  const after = f.rt.workflowMountsView('bot')[0]
  assert.deepEqual([after.valid, after.hash, after.changed], [true, mounted.hash, true])
  assert.notEqual(after.currentHash, mounted.hash)
  assert.equal(after.description, 'New text')
  const listed = await f.rt.workflowListTool({ agent: f.agent('chat') })
  assert.match(listed, new RegExp(`Hash: ${after.currentHash}`))
  assert.match(listed, /File changed/)
  const asked = await f.decideRun({ name: 'workflow_run', callId: 'c1', agent: f.agent('chat'), arguments: { name: 'Recipe' } })
  assert.equal(asked.kind, 'ask')
  assert.match(asked.reason, new RegExp(`content hash: ${after.currentHash}`))
  assert.deepEqual(f.rt.workflowRunCallDetail('chat', 'c1').workflow.args, { n: 2 })
})

test('product recipes follow the Bot\'s professional preset, and without one they do not list or mount', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-wf-presets-'))
  const productDir = join(home, 'package-workflows')
  t.after(() => removeHome(home))
  const debug = writeWorkflow(join(productDir, 'development-debug'), 'shared', { name: 'Shared', description: 'Debug recipe' }, 'return 1')
  const review = writeWorkflow(join(productDir, 'review'), 'shared', { name: 'Shared', description: 'Review recipe' }, 'return 2')
  place([debug, review])
  const f = fixture({ home, productDir, bot: { preset: 'development-debug' } })
  await tick()
  // Only the Bot's own preset is listed, and its same-name recipe is what a mount finds.
  assert.deepEqual(f.rt.workflowDefinitionsView({ botId: 'bot' }).map(item => [item.source, item.preset, item.description]),
    [['product', 'development-debug', 'Debug recipe']])
  const mounted = await f.rt.workflowMount({ botId: 'bot', name: 'Shared', mode: 'always' })
  assert.deepEqual([mounted.preset, mounted.description], ['development-debug', 'Debug recipe'])
  await f.rt.workflowUnmount({ botId: 'bot', name: 'Shared' })
  // Another preset's recipe of the same name never resolves on this Bot.
  await assert.rejects(f.rt.workflowMount({ botId: 'bot', name: 'Shared', source: 'product', preset: 'review' }), { code: 'bot/not-found' })
  f.state.bots.bot.preset = 'review'
  assert.deepEqual(f.rt.workflowDefinitionsView({ botId: 'bot' }).map(item => [item.preset, item.description]), [['review', 'Review recipe']])
  // A Bot that records no professional preset gets no product recipe at all; a product
  // mount left from before says so instead of looking like a missing file.
  delete f.state.bots.bot.preset
  f.state.bots.bot.workflowMounts = [{ name: 'Shared', definitionId: 'shared', source: 'product', preset: 'review', mode: 'catalog', hash: review.hash, mountedAt: 1 }]
  assert.deepEqual(f.rt.workflowDefinitionsView({ botId: 'bot' }), [])
  const view = f.rt.workflowMountsView('bot')[0]
  assert.deepEqual([view.valid, view.invalidReason], [false, 'no preset'])
  assert.match(await f.rt.workflowListTool({ agent: f.agent('chat') }), /does not record its professional preset/)
  await assert.rejects(f.rt.workflowMount({ botId: 'bot', name: 'Shared' }), { code: 'bot/not-found' })
  const asked = await f.decideRun({ name: 'workflow_run', callId: 'c1', agent: f.agent('chat'), arguments: { name: 'Shared' } })
  assert.equal(asked.kind, 'deny')
  assert.match(asked.reason, /does not record its professional preset/)
})

test('the bot-workflows segment names always mounts, counts catalog ones, and stays out of groups', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-wf-prompt-'))
  const teamDir = join(home, 'team')
  t.after(() => removeHome(home))
  const one = writeWorkflow(join(teamDir, '.anbot', 'workflows'), 'one', { name: 'One', description: 'The first', whenToUse: 'First work', params: { n: { type: 'number', default: 1 } } }, 'return 1')
  const two = writeWorkflow(join(teamDir, '.anbot', 'workflows'), 'two', { name: 'Two', description: 'The second' }, 'return 2')
  place([one, two])
  const f = fixture({ home, teamDir })
  await tick()
  assert.equal(f.rt.workflowSectionText('chat'), '')
  await f.rt.workflowMount({ botId: 'bot', name: 'One', mode: 'always' })
  await f.rt.workflowMount({ botId: 'bot', name: 'Two', mode: 'catalog' })
  const segment = f.rt.workflowSectionText('chat')
  assert.match(segment, /- One — The first\. When: First work\. Parameters: n \(number, default 1\)\./)
  assert.match(segment, /1 more mounted: call workflow_list\./)
  assert.equal(segment.split('\n')[0], '# Workflows')
  assert.equal(segment.includes('The second'), false)
  // A group Session and a group background task get no segment.
  assert.equal(f.rt.workflowSectionText('group'), '')
  assert.equal(f.rt.workflowSectionText('group-task'), '')
  // Swinging one to catalog leaves only the count; unmounting empties the segment.
  await f.rt.workflowMount({ botId: 'bot', name: 'One', mode: 'catalog' })
  assert.equal(f.rt.workflowSectionText('chat'), '# Workflows\n2 more mounted: call workflow_list.')
  await f.rt.workflowUnmount({ botId: 'bot', name: 'One' })
  await f.rt.workflowUnmount({ botId: 'bot', name: 'Two' })
  assert.equal(f.rt.workflowSectionText('chat'), '')
})

test('the workflow_list tool names source, hash and parameters of mounted workflows', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-wf-list-'))
  const teamDir = join(home, 'team')
  t.after(() => removeHome(home))
  const file = writeWorkflow(join(teamDir, '.anbot', 'workflows'), 'one', { name: 'One', description: 'The first', params: { topics: { type: 'array', required: true } } }, 'return 1')
  place([file])
  const f = fixture({ home, teamDir })
  await tick()
  await f.rt.workflowMount({ botId: 'bot', name: 'One', mode: 'always' })
  const text = await f.rt.workflowListTool({ agent: f.agent('chat') })
  assert.match(text, /Workflows mounted on Bot:/)
  assert.match(text, /- One — The first\. Parameters: topics \(array, required\)\. Source: project\. Hash: [0-9a-f]{64}\./)
})

test('a rerun keeps the input that run used, not the definition it came from', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-wf-again-'))
  t.after(() => removeHome(home))
  const dir = join(home, 'workflows')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'one.wf.js'), header({ name: 'One', description: 'The first', params: { n: { type: 'number', default: 7 } } }, 'return args.n'), { encoding: 'utf8', flag: 'w' })
  const f = fixture({
    home,
    logs: { chat: [{ type: 'tool/call', seq: 1, time: 1000, data: { callId: 'c1', name: 'workflow', arguments: JSON.stringify({ script: 'return args.n', meta: { name: 'One', description: 'The first' }, args: { n: 3 }, run_in_background: true }) } }, startEvent('r1', 2, 1000), runEnd('r1', 'completed', 2000)] },
    runs: [{ id: 'r1', botId: 'bot', sessionId: 'chat', name: 'One', status: 'completed', at: 1000, endedAt: 2000, definitionId: 'one', definitionSource: 'global', definitionHash: 'h'.repeat(64), args: { n: 3 } }],
  })
  await tick()
  // The definition's default is 7 now; the run's own input was 3.
  const started = await f.rt.workflowRunAgain({ runId: 'r1', botId: 'bot' })
  assert.equal(started.botId, 'bot')
  await tick(120)
  const row = f.state.workflow.runs.find(entry => entry.id === started.id)
  assert.deepEqual(row.args, { n: 3 })
  assert.equal(row.definitionId, 'one')
  assert.equal(row.definitionHash, 'h'.repeat(64))
  assert.equal(row.by, 'user')
})

test('a run by name carries its definition\'s budget, and a rerun reads the definition again', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-wf-budget-'))
  const teamDir = join(home, 'team')
  t.after(() => removeHome(home))
  const file = writeWorkflow(join(teamDir, '.anbot', 'workflows'), 'survey', { name: 'Survey', description: 'Read two notes', budget: 50_000 }, 'return 1')
  place([file])
  // The Bot's default is for scripts without a definition; it never stands in for one.
  const f = fixture({ home, teamDir, bot: { workflowBudget: 9_000 }, logs: { chat: [runEnd('run-1', 'completed', 9000)] } })
  await tick()
  await f.rt.workflowMount({ botId: 'bot', name: 'Survey', mode: 'catalog' })
  assert.equal((await f.decideRun({ name: 'workflow_run', callId: 'c1', agent: f.agent('chat'), arguments: { name: 'Survey' } })).kind, 'ask')
  assert.equal(f.rt.workflowRunCallDetail('chat', 'c1').workflow.budget, 50_000)
  await f.rt.workflowRunTool({ name: 'Survey' }, { agent: f.agent('chat'), callId: 'c2' })
  await tick(120)
  const row = f.state.workflow.runs[0]
  assert.deepEqual([row.name, row.budget, row.limit], ['Survey', 50_000, undefined])
  const view = await f.rt.workflowRunView(row.id)
  assert.deepEqual([view.budget, view.limit, view.used], [50_000, 50_000, 0])
  // The header is read when a run starts, so an edit before it takes effect on that run.
  writeFileSync(file.path, header({ name: 'Survey', description: 'Read two notes', budget: 80_000 }, 'return 1'))
  await f.rt.workflowMount({ botId: 'bot', name: 'Survey', mode: 'catalog' })
  const rerun = await f.rt.workflowRunAgain({ definitionId: 'survey', botId: 'bot', source: 'project' })
  await tick(120)
  assert.equal(f.state.workflow.runs.find(entry => entry.id === rerun.id).budget, 80_000)
  // A budget named for one run is that run's alone; the file keeps its own.
  const custom = await f.rt.workflowRunAgain({ definitionId: 'survey', botId: 'bot', source: 'project', budget: 7_000 })
  await tick(120)
  assert.equal(f.state.workflow.runs.find(entry => entry.id === custom.id).budget, 7_000)
  assert.equal(readDefinition(join(teamDir, '.anbot', 'workflows'), 'survey').budget, 80_000)
  // A definition without a budget gives its runs none, the Bot's default notwithstanding.
  writeFileSync(file.path, header({ name: 'Survey', description: 'Read two notes' }, 'return 1'))
  await f.rt.workflowMount({ botId: 'bot', name: 'Survey', mode: 'catalog' })
  const plain = await f.rt.workflowRunAgain({ definitionId: 'survey', botId: 'bot', source: 'project' })
  await tick(120)
  assert.equal(f.state.workflow.runs.find(entry => entry.id === plain.id).budget, undefined)
  // A saved run hands the definition the budget it ran under.
  const saved = await f.rt.workflowRunAgain({ definitionId: 'survey', botId: 'bot', source: 'project', budget: 60_000 })
  await tick(120)
  const kept = await f.rt.workflowRunSave({ runId: saved.id, name: 'Budgeted survey' })
  assert.equal(kept.definition.budget, 60_000)
})
