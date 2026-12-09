import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fakeContext } from './fake-ctx.js'
import { removeHome } from './tmp-home.mjs'
import { install as installEvidence, handoffEvidence, goalEvidence, runEvidence } from '../src/features/growth/host/growth-evidence.js'
import { install as installHandoffs } from '../src/features/dispatch/host/handoffs.js'
import { install as installGoals } from '../src/features/goals/host/goals.js'
import { install as installWorkflowRuns } from '../src/features/workflow/host/workflow-runs.js'

const AT = Date.UTC(2026, 0, 1, 12)
const DAY = 'evidence-2026-01-01.jsonl'
const bots = { a: { id: 'a', name: 'Chief', model: 'deepseek/chat' }, b: { id: 'b', name: 'Writer', model: 'deepseek/chat' } }

const evidenceRts = (t, { readOnly, state, home: given } = {}) => {
  const home = given ?? mkdtempSync(join(tmpdir(), 'ds-bot-growth-'))
  if (given === undefined) {
    t.after(async () => {
      await rt.ctx?.dispose?.()
      removeHome(home)
    })
  }
  const warnings = []
  const rt = {
    home,
    config: { timeZone: 'UTC' },
    state: state ?? { bots, mainBotIds: [], works: {}, closedWorks: {}, pairLoops: {} },
    botOf: id => bots[id],
    readOnly: () => readOnly,
    save: async () => {},
    load: async () => {},
    warn: (...args) => warnings.push(args),
    teamTools: [],
    roomOf: id => rt.state.rooms?.[id],
    logRoom: () => {},
    stopRoomWork: async () => {},
    deliver: async () => {},
    hasRoomReportFor: () => false,
    clearRoomIdleStreak: () => {},
    groupOwners: new Map(),
    taskOwners: new Map(),
    chatOwners: new Map(),
    live: new Map(),
  }
  installEvidence(rt)
  return { home, rt, warnings, path: name => join(home, 'ledger', name) }
}

const workRecord = (extra = {}) => ({
  ref: 'W1',
  from: 'a',
  to: 'b',
  state: 'open',
  checks: [{ id: 'c1', kind: 'command', command: 'npm test' }],
  reworkCount: 0,
  verification: { state: 'verified', checks: [{ id: 'c1', status: 'verified' }] },
  evidence: [],
  ...extra,
})

test('a verified hand-off is one done record with its first-pass item', () => {
  const record = handoffEvidence({ id: 'W1', work: workRecord(), verification: workRecord().verification, at: AT, model: 'deepseek/chat' })
  assert.equal(record.id, 'handoff:W1')
  assert.equal(record.botId, 'b')
  assert.equal(record.source, 'handoff')
  assert.deepEqual(record.ref, { type: 'work', id: 'W1' })
  assert.equal(record.outcome, 'done')
  assert.equal(record.completion, true)
  assert.deepEqual(record.fit, { rework: 0, corrections: 0, violations: 0, overBudget: null, overTime: null, ok: true })
  assert.deepEqual(record.fitItems, [{ key: 'firstPass', ok: true, ref: 'work:W1' }])
  assert.equal(record.model, 'deepseek/chat')
  assert.equal(record.at, '2026-01-01T12:00:00.000Z')
})

test('a hand-off that failed its checks after reworks is a failed record', () => {
  const work = workRecord({ reworkCount: 2, verification: { state: 'needs-review' } })
  const record = handoffEvidence({ id: 'W1', work, verification: work.verification, at: AT, model: 'deepseek/chat' })
  assert.equal(record.outcome, 'failed')
  assert.equal(record.completion, false)
  assert.equal(record.fit.rework, 2)
  assert.deepEqual(record.fitItems, [{ key: 'firstPass', ok: false, ref: 'work:W1' }])
})

test('a hand-off with no executable check and no upstream verdict is not evidence', () => {
  const work = { from: 'a', to: 'b', checks: [], verification: { state: 'pending', manual: true } }
  assert.equal(handoffEvidence({ id: 'W2', work, verification: work.verification, at: AT, model: 'm' }), undefined)
})

test('an abandoned checked hand-off is dropped, not judged', () => {
  const work = workRecord({ verification: { state: 'pending' } })
  const record = handoffEvidence({ id: 'W3', work, verification: work.verification, abandoned: true, at: AT, model: 'm' })
  assert.equal(record.outcome, 'dropped')
  assert.equal(record.completion, null)
})

test('a passed goal stage writes one record per task, each fit item pointing at its record', () => {
  const goal = {
    id: 'g1',
    startedAt: 1,
    events: [{ at: 1, kind: 'start' }, { at: 6, kind: 'pass', stage: 's1' }],
    stages: [{
      id: 's1', status: 'passed', reworks: 0, passedAt: 6, verification: { state: 'verified' },
      tasks: [{ id: 't1', botId: 'b' }, { id: 't2', botId: 'a' }],
    }],
  }
  const records = goalEvidence({ goal, botOf: id => bots[id], at: 7, modelOf: id => bots[id].model })
  assert.equal(records.length, 2)
  const [first, second] = records
  assert.equal(first.id, 'goal:g1:s1:t1')
  assert.equal(first.botId, 'b')
  assert.equal(first.ref.id, 'g1')
  assert.equal(first.outcome, 'done')
  assert.deepEqual(first.fitItems, [
    { key: 'firstPass', ok: true, ref: 'goal:g1:s1' },
    { key: 'noCorrection', ok: true, ref: 'goal:g1:events' },
  ])
  assert.equal(second.botId, 'a')
  assert.deepEqual(first.fit, { rework: 0, corrections: 0, violations: 0, overBudget: null, overTime: null, ok: true })
})

test('a stopped goal after two returns writes the stage as failed', () => {
  const goal = {
    id: 'g1',
    startedAt: 1,
    events: [{ at: 1, kind: 'start' }, { at: 3, kind: 'rework', stage: 's1' }, { at: 5, kind: 'revise' }, { at: 8, kind: 'rework', stage: 's1' }],
    stages: [{ id: 's1', status: 'active', reworks: 2, verification: { state: 'pending' }, tasks: [{ id: 't1', botId: 'b' }] }],
  }
  const [record] = goalEvidence({ goal, botOf: id => bots[id], at: 9, modelOf: id => bots[id].model })
  assert.equal(record.outcome, 'failed')
  assert.equal(record.completion, false)
  assert.equal(record.fit.rework, 2)
  assert.equal(record.fit.corrections, 3)
  assert.deepEqual(record.fitItems, [
    { key: 'firstPass', ok: false, ref: 'goal:g1:s1' },
    { key: 'noCorrection', ok: false, ref: 'goal:g1:events' },
  ])
})

test('a passed stage without typed checks is accepted upstream, so it is evidence', () => {
  const goal = {
    id: 'g1', startedAt: 1, events: [{ at: 1, kind: 'start' }],
    stages: [{ id: 's1', status: 'passed', reworks: 0, passedAt: 2, verification: { state: 'pending', manual: true }, tasks: [{ id: 't1', botId: 'b' }] }],
  }
  const [record] = goalEvidence({ goal, botOf: id => bots[id], at: 3, modelOf: () => 'm' })
  assert.equal(record.completion, true)
  assert.equal(record.outcome, 'done')
})

test('a workflow run uses its end status as the verdict', () => {
  const done = runEvidence({ entry: { id: 'r1', botId: 'b', status: 'completed' }, at: AT, model: 'm' })
  assert.equal(done.id, 'run:r1')
  assert.equal(done.outcome, 'done')
  assert.equal(done.completion, true)
  assert.deepEqual(done.fit, { rework: 0, corrections: 0, violations: 0, overBudget: null, overTime: null, ok: null })
  assert.equal(runEvidence({ entry: { id: 'r2', botId: 'b', status: 'failed' }, at: AT, model: 'm' }).outcome, 'failed')
  const cancelled = runEvidence({ entry: { id: 'r3', botId: 'b', status: 'cancelled' }, at: AT, model: 'm' })
  assert.equal(cancelled.outcome, 'dropped')
  assert.equal(cancelled.completion, null)
  assert.equal(runEvidence({ entry: { id: 'r4', botId: 'b', status: 'running' }, at: AT, model: 'm' }), undefined)
})

test('the ledger writes a day file and one id only once', (t) => {
  const { rt, path, warnings } = evidenceRts(t)
  const record = handoffEvidence({ id: 'W1', work: workRecord(), verification: workRecord().verification, at: AT, model: 'deepseek/chat' })
  assert.equal(rt.growthEvidence.record(record), true)
  assert.equal(rt.growthEvidence.record(record), false)
  const lines = readFileSync(path(DAY), 'utf8').trim().split('\n')
  assert.equal(lines.length, 1)
  assert.equal(JSON.parse(lines[0]).id, 'handoff:W1')
  assert.deepEqual(warnings, [])
  assert.deepEqual(rt.growthEvidence.rowsForBot('b', { since: AT - 1000, until: AT + 1000 }).map(row => row.id), ['handoff:W1'])
  assert.deepEqual(rt.growthEvidence.rowsForBot('a'), [])
})

test('a replay after a restart does not write the same id again', (t) => {
  const first = evidenceRts(t)
  const record = handoffEvidence({ id: 'W1', work: workRecord(), verification: workRecord().verification, at: AT, model: 'm' })
  assert.equal(first.rt.growthEvidence.record(record), true)
  const second = evidenceRts(t, { home: first.home })
  assert.equal(second.rt.growthEvidence.record(record), false)
  assert.equal(readFileSync(first.path(DAY), 'utf8').trim().split('\n').length, 1)
})

test('a read-only host writes no evidence', (t) => {
  const { rt, path } = evidenceRts(t, { readOnly: 'another host owns the team' })
  const record = handoffEvidence({ id: 'W1', work: workRecord(), verification: workRecord().verification, at: AT, model: 'm' })
  assert.equal(rt.growthEvidence.record(record), false)
  assert.equal(existsSync(path(DAY)), false)
})

test('torn and malformed lines are skipped, valid rows are read', (t) => {
  const { home, rt, path } = evidenceRts(t)
  mkdirSync(join(home, 'ledger'), { recursive: true })
  const good = handoffEvidence({ id: 'W1', work: workRecord(), verification: workRecord().verification, at: AT, model: 'm' })
  writeFileSync(path(DAY), [JSON.stringify(good), '{torn', JSON.stringify({ id: 'bad' }), ''].join('\n'))
  assert.deepEqual(rt.growthEvidence.rowsForBot('b', { since: 0, until: AT + 1 }).map(row => row.id), ['handoff:W1'])
})

test('closing a checked hand-off writes its record from the hand-off module', async (t) => {
  const { rt } = evidenceRts(t, { state: { bots, mainBotIds: [], works: { W1: workRecord() }, closedWorks: {}, pairLoops: {}, workSeq: 1, exchanges: [] } })
  installHandoffs(rt)
  await rt.closeWork('W1', 'Writer', 'done', { verification: workRecord().verification })
  const rows = rt.growthEvidence.rowsForBot('b', { since: 0, until: Date.now() + 1 })
  assert.equal(rows.length, 1)
  assert.equal(rows[0].id, 'handoff:W1')
  assert.equal(rows[0].outcome, 'done')
  assert.deepEqual(rows[0].fitItems, [{ key: 'firstPass', ok: true, ref: 'work:W1' }])
})

test('a group_goal pass writes the tasks of the passed stage', async (t) => {
  const room = {
    id: 'r1', name: 'Ops', members: ['a', 'b'], admin: 'a', mode: 'admin', named: true,
    goal: {
      id: 'g1', status: 'active', title: 'T', objective: 'O', acceptance: 'A', constraints: [], current: 0,
      nudges: 0, createdAt: 1, startedAt: 1, updatedAt: 1, revision: 1, events: [{ at: 1, kind: 'start' }],
      stages: [{ id: 's1', title: 'S', acceptance: 'done', status: 'active', reworks: 0, tasks: [{ id: 't1', botId: 'b', task: 'work', status: 'pending' }] }],
    },
  }
  const { rt } = evidenceRts(t, { state: { bots, mainBotIds: [], rooms: { r1: room }, works: {}, closedWorks: {}, pairLoops: {} } })
  installGoals(rt)
  rt.isMain = () => false
  rt.isAdminOf = (target, id) => target.admin === id
  rt.selfOf = () => 'a'
  rt.groupOwners.set('ga', { roomId: 'r1' })
  const goalTool = rt.teamTools.find(tool => tool.name === 'group_goal')
  const answer = await goalTool.execute({ action: 'pass', evidence: 'done' }, { agent: { id: 'ga' } })
  assert.match(answer, /Every stage passed/)
  const rows = rt.growthEvidence.rowsForBot('b', { since: 0, until: Date.now() + 1 })
  assert.equal(rows.length, 1)
  assert.equal(rows[0].id, 'goal:g1:s1:t1')
  assert.equal(rows[0].outcome, 'done')
})

test('a workflow run end writes one record from the workflow module', async (t) => {
  const { rt } = evidenceRts(t, { state: { bots, mainBotIds: [], workflow: { runs: [{ id: 'r1', botId: 'b', sessionId: 'chat', status: 'running', at: 1 }] } } })
  rt.ctx = fakeContext()
  rt.chatOwners = new Map([['chat', 'b']])
  rt.selfOf = id => rt.chatOwners.get(id)
  installWorkflowRuns(rt)
  for (const listener of rt.ctx.listeners.get('session/event') ?? []) {
    listener({ id: 'chat' }, { type: 'tool-workflow/run-end', seq: 10, time: AT, data: { runId: 'r1', stopReason: 'completed' } })
  }
  const rows = rt.growthEvidence.rowsForBot('b', { since: 0, until: Date.now() + 1 })
  assert.equal(rows.length, 1)
  assert.equal(rows[0].id, 'run:r1')
  assert.equal(rows[0].outcome, 'done')
})
