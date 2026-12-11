// #69 host half (workflow-escalate.js): a subagent's question and a script's hole reach the
// Bot that runs the workflow as a card in its own chat, the Bot answers and fills them through
// its own tools, and the run and the interface see what is waiting and how it ended.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { fakeContext } from './fake-ctx.js'
import { install as installEscalate } from '../src/features/workflow/host/workflow-escalate.js'

const ON = { journal: true, resume: true, escalate: true, holes: true, world: false, report: false, budget: false }
const RUN = randomUUID()
const IN_GROUP = 'Start workflows in your own chat, not in a group chat.'
const NESTED = 'A subagent cannot start a workflow.'

// The host a workflow run works through: one Bot with an own chat and a task, one other Bot,
// and the engine's control as the registry hands it over.
function fixture({ capabilities = ON, live = true, question, hole } = {}) {
  const ctx = fakeContext()
  const delivered = []
  const answered = []
  const filled = []
  const tools = []
  const watchers = []
  const runs = [{ id: RUN, botId: 'bot', sessionId: 'chat', name: 'two', status: 'running' }]
  const bots = { bot: { id: 'bot', name: 'Bot' }, other: { id: 'other', name: 'Other' } }
  const control = {
    live: runId => live && runId === RUN,
    answer: (runId, questionId, answer) => { answered.push([runId, questionId, answer]); return question === undefined || question.questionId === questionId },
    fillHole: (runId, name, code) => { filled.push([runId, name, code]); return hole === undefined || hole.name === name },
  }
  const rt = {
    ctx,
    state: {},
    home: '/tmp',
    teamTools: tools,
    botOf: id => bots[id],
    workflowRunEntry: id => runs.find(entry => entry.id === id),
    workflowRunRecord: () => ({ script: 'x' }),
    workflowEngineView: () => ({ engine: { capabilities } }),
    workflowEngineControl: () => control,
    workflowEngineWatch: (watch) => { watchers.push(watch); return () => {} },
    workflowOwnerOf: sessionId => ({ chat: 'bot', task: 'bot', 'group-task': 'bot', 'other-chat': 'other' })[sessionId],
    workflowOwned: sessionId => ['chat', 'task', 'group-task', 'other-chat'].includes(sessionId),
    workflowStartable: sessionId => sessionId !== 'group-task',
    workflowUnderBot: agent => agent?.session?.header?.origin === 'subagent',
    deliver: async (message) => { delivered.push(message); return message.exchangeId ?? 'x' },
    addTeamTool: (definition) => { tools.push(definition) },
    removeTeamTool: (name) => { const at = tools.findIndex(tool => tool.name === name); if (at !== -1) tools.splice(at, 1) },
  }
  installEscalate(rt)
  const listeners = name => ctx.listeners.get(name) ?? []
  return {
    rt, ctx, delivered, answered, filled, tools, watchers, runs, bots, control,
    // The engine tells the host about a question or a hole of its run.
    fire: (name, payload, id = RUN) => { for (const listener of listeners(name)) listener({ id, meta: { name: 'two' } }, payload) },
    // The tool as a Bot Session calls it.
    call: (name, args, sessionId = 'chat', extra = {}) => {
      const tool = tools.find(entry => entry.name === name)
      assert.ok(tool, `${name} is not registered`)
      return tool.execute(args, { agent: { id: sessionId, session: { id: sessionId } }, ...extra })
    },
    gate: (name, sessionId = 'chat', extra = {}) => listeners('tools/pre-execute')[0]({ name, callId: 'c1', arguments: extra.arguments ?? {}, agent: { id: sessionId, session: { id: sessionId, ...(extra.header === undefined ? {} : { header: extra.header }) } } }, extra.next ?? (async () => undefined)),
    extras: () => rt.workflowRunExtras?.(runs[0], undefined, true) ?? {},
  }
}

test('a question reaches the Bot that ran the workflow, and only its answer goes back to the call', async (t) => {
  const f = fixture({ question: undefined })
  t.after(() => f.ctx.dispose())
  const question = { questionId: `${RUN}:q1`, childId: 'child-2', seq: 2, label: 'b', question: 'Which file is the source?', evidence: 'Two files match the name.' }
  f.runs[0].status = 'running'
  // The engine's run is live; the question is open until the Bot answers it.
  f.control.live = runId => runId === RUN
  f.fire('anbot-workflow/escalate', question)
  assert.equal(f.delivered.length, 1)
  assert.deepEqual({ toId: f.delivered[0].toId, sessionId: f.delivered[0].sessionId, role: f.delivered[0].role, fromName: f.delivered[0].fromName, workflowQuestion: f.delivered[0].workflowQuestion }, {
    toId: 'bot', sessionId: 'chat', role: 'question', fromName: 'two',
    workflowQuestion: { kind: 'question', runId: RUN, runName: 'two', ...question, state: 'waiting' },
  })
  assert.match(f.delivered[0].text, /Which file is the source\?/)
  assert.match(f.delivered[0].text, /Two files match the name\./)
  const waiting = f.extras().questions
  assert.deepEqual(waiting, [{ questionId: question.questionId, seq: 2, label: 'b', question: question.question, evidence: question.evidence, state: 'waiting' }])
  // A question that is not open (another run, or one already settled) answers nothing.
  const own = await f.call('workflow_answer', { questionId: question.questionId, answer: 'Use notes/a.md.' })
  assert.match(own, /Answered the question of subagent “b”/i)
  assert.deepEqual(f.answered, [[RUN, question.questionId, 'Use notes/a.md.']])
  assert.deepEqual(f.extras().questions, [{ questionId: question.questionId, seq: 2, label: 'b', question: question.question, evidence: question.evidence, state: 'answered', answer: 'Use notes/a.md.' }])
  assert.match(await f.call('workflow_answer', { questionId: question.questionId, answer: 'Too late.' }), /no longer open/)
  assert.match(await f.call('workflow_answer', { questionId: question.questionId, answer: 'x' }, 'other-chat'), /Only the Bot that ran this workflow/)
  // The engine announces how each question ended; the state follows it.
  f.fire('anbot-workflow/escalate-settled', { questionId: question.questionId, outcome: 'answered' })
  assert.equal(f.extras().questions[0].state, 'answered')
  assert.match(await f.call('workflow_answer', { questionId: `${RUN}:q9`, answer: 'x' }), /no longer open/)
  assert.match(await f.call('workflow_answer', { questionId: '', answer: 'x' }), /Name the question/)
  assert.match(await f.call('workflow_answer', { questionId: question.questionId }), /Give the answer/)
})

test('a settled or cancelled question is no longer answered, and the card says how it ended', async (t) => {
  const f = fixture()
  t.after(() => f.ctx.dispose())
  const first = { questionId: `${RUN}:q1`, childId: 'child-1', seq: 1, label: 'a', question: 'q', evidence: 'e' }
  f.fire('anbot-workflow/escalate', first)
  f.fire('anbot-workflow/escalate-settled', { questionId: first.questionId, outcome: 'timeout' })
  assert.deepEqual(f.extras().questions.map(item => [item.questionId, item.state]), [[first.questionId, 'timeout']])
  assert.match(await f.call('workflow_answer', { questionId: first.questionId, answer: 'late' }), /no longer open/)
  const second = { ...first, questionId: `${RUN}:q2`, seq: 2, label: 'b' }
  f.fire('anbot-workflow/escalate', second)
  f.fire('anbot-workflow/escalate-settled', { questionId: second.questionId, outcome: 'cancelled' })
  assert.equal(f.extras().questions[1].state, 'cancelled')
  // A question of a run the index no longer keeps is not delivered and not offered.
  f.fire('anbot-workflow/escalate', { ...first, questionId: `${randomUUID()}:q1` }, randomUUID())
  assert.equal(f.delivered.length, 2)
})

test('a hole reaches its Bot too, and the Bot fills it with code through its own tool', async (t) => {
  const f = fixture({ hole: undefined })
  t.after(() => f.ctx.dispose())
  const hole = { name: 'plan', prompt: 'Write the plan from the notes', scope: { notes: 'A' }, line: 3, column: 20 }
  f.fire('anbot-workflow/hole', hole)
  assert.equal(f.delivered.length, 1)
  assert.equal(f.delivered[0].role, 'hole')
  assert.equal(f.delivered[0].fromName, 'two')
  assert.deepEqual(f.delivered[0].workflowHole, { kind: 'hole', runId: RUN, runName: 'two', name: 'plan', prompt: 'Write the plan from the notes' })
  assert.match(f.delivered[0].text, /Write the plan from the notes/)
  assert.deepEqual(f.extras().holes, [{ name: 'plan', prompt: 'Write the plan from the notes', state: 'waiting' }])
  const filled = await f.call('workflow_fill_hole', { runId: RUN, name: 'plan', code: "return 'PLAN'" })
  assert.match(filled, /Filled hole “plan” in run “two”/)
  assert.deepEqual(f.filled, [[RUN, 'plan', "return 'PLAN'"]])
  assert.deepEqual(f.extras().holes, [{ name: 'plan', prompt: 'Write the plan from the notes', state: 'filled' }])
  f.fire('anbot-workflow/hole-filled', { name: 'plan' })
  assert.equal(f.extras().holes[0].state, 'filled')
  // A name that is not a hole of this run, a run that is not the caller's, an empty code.
  assert.match(await f.call('workflow_fill_hole', { runId: RUN, name: 'other', code: 'return 1' }), /not a hole of this run/)
  assert.match(await f.call('workflow_fill_hole', { runId: RUN, name: 'plan', code: '  ' }), /Give the code/)
  assert.match(await f.call('workflow_fill_hole', { runId: RUN, name: 'plan', code: 'return 1' }, 'other-chat'), /Only the Bot that ran this workflow/)
  assert.match(await f.call('workflow_fill_hole', { runId: randomUUID(), name: 'plan', code: 'return 1' }), /no longer kept/)
  // A second fill for the same hole finds nothing waiting and the engine is not asked again.
  assert.match(await f.call('workflow_fill_hole', { runId: RUN, name: 'plan', code: 'return 2' }), /not waiting/)
  assert.equal(f.filled.length, 1)
})

test('with a capability off its tool is not offered, and neither is its card delivered', async (t) => {
  for (const capabilities of [{ ...ON, escalate: false }, { ...ON, holes: false }]) {
    const f = fixture({ capabilities })
    t.after(() => f.ctx.dispose())
    assert.equal(f.tools.some(tool => tool.name === 'workflow_answer'), capabilities.escalate === true)
    assert.equal(f.tools.some(tool => tool.name === 'workflow_fill_hole'), capabilities.holes === true)
    if (capabilities.escalate === false) {
      f.fire('anbot-workflow/escalate', { questionId: `${RUN}:q1`, childId: 'c', seq: 1, label: 'a', question: 'q', evidence: 'e' })
      assert.deepEqual(f.delivered, [])
    }
    if (capabilities.holes === false) {
      f.fire('anbot-workflow/hole', { name: 'plan', prompt: 'p', scope: {}, line: 1, column: 1 })
      assert.deepEqual(f.delivered, [])
    }
  }
  // Turning one on at runtime (the settings page) adds its tool and removes it again.
  const f = fixture({ capabilities: { ...ON, escalate: false, holes: false } })
  t.after(() => f.ctx.dispose())
  assert.deepEqual(f.tools.map(tool => tool.name), [])
  f.rt.workflowEngineView = () => ({ engine: { capabilities: ON } })
  for (const watch of f.watchers) watch()
  assert.deepEqual(f.tools.map(tool => tool.name).sort(), ['workflow_answer', 'workflow_fill_hole'])
  f.rt.workflowEngineView = () => ({ engine: { capabilities: { ...ON, escalate: false, holes: false } } })
  for (const watch of f.watchers) watch()
  assert.deepEqual(f.tools, [])
  assert.deepEqual(f.watchers.length, 1)
})

test('the tools stay out of groups and subagents, and answer only the caller\'s live run', async (t) => {
  const f = fixture({ question: undefined })
  t.after(() => f.ctx.dispose())
  const question = { questionId: `${RUN}:q1`, childId: 'child-1', seq: 1, label: 'a', question: 'q', evidence: 'e' }
  f.fire('anbot-workflow/escalate', question)
  const args = { arguments: { questionId: question.questionId } }
  assert.equal(await f.gate('workflow_answer', 'chat', args), undefined)
  // A pass hands the earlier allow back: returning undefined loses the decision, and the
  // tool pipeline then reads `kind` off nothing.
  assert.deepEqual(await f.gate('workflow_answer', 'chat', { ...args, next: async () => ({ kind: 'allow' }) }), { kind: 'allow' })
  assert.deepEqual(await f.gate('workflow_answer', 'group-task', args), { kind: 'deny', reason: IN_GROUP })
  assert.deepEqual(await f.gate('workflow_answer', 'chat', { ...args, header: { origin: 'subagent', parentSession: 'chat' } }), { kind: 'deny', reason: NESTED })
  const other = await f.gate('workflow_answer', 'other-chat', { ...args, next: async () => ({ kind: 'deny', reason: 'A private Bot does not send this' }) })
  assert.deepEqual(other, { kind: 'deny', reason: 'A private Bot does not send this' })
  // No answer is offered for a question of another Bot's run.
  assert.deepEqual(await f.gate('workflow_answer', 'other-chat', args), { kind: 'deny', reason: 'Only the Bot that ran this workflow can answer its questions.' })
  assert.deepEqual(await f.gate('workflow_answer', 'chat', { ...args, next: async () => ({ kind: 'ask', reason: 'Earlier question' }) }), { kind: 'ask', reason: 'Earlier question' })
  assert.deepEqual(await f.gate('workflow_fill_hole', 'chat', { arguments: { runId: RUN, name: 'plan' } }), { kind: 'deny', reason: 'This workflow run is not waiting at that hole.' })
})

test('a run stopped while it waited leaves no question open, and its view says so', async (t) => {
  const f = fixture()
  t.after(() => f.ctx.dispose())
  const question = { questionId: `${RUN}:q1`, childId: 'child-1', seq: 1, label: 'a', question: 'q', evidence: 'e' }
  f.fire('anbot-workflow/escalate', question)
  // The engine voided the question when the run stopped; the host records the outcome.
  f.fire('anbot-workflow/escalate-settled', { questionId: question.questionId, outcome: 'cancelled' })
  assert.equal(f.extras().questions[0].state, 'cancelled')
  // The run ended; the card data still reads, but no new question is delivered for it.
  f.runs[0].status = 'interrupted'
  f.fire('anbot-workflow/escalate', { ...question, questionId: `${RUN}:q2`, seq: 2, label: 'b' })
  assert.equal(f.delivered.length, 1)
})

test('a delivery that fails does not fail the event, and the question is still on the run', async (t) => {
  const f = fixture({ question: undefined })
  t.after(() => f.ctx.dispose())
  f.rt.deliver = async () => { throw new Error('the Bot chat is gone') }
  const question = { questionId: `${RUN}:q1`, childId: 'child-1', seq: 1, label: 'a', question: 'q', evidence: 'e' }
  f.fire('anbot-workflow/escalate', question)
  assert.equal(f.extras().questions[0].state, 'waiting')
  assert.equal(f.extras().questions[0].questionId, question.questionId)
})
