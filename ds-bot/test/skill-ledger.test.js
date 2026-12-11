// The skill ledger on the host: a work ticket records which skills its Bot was given,
// which ones it loaded with the `skill` tool, which ones were expected, and what
// became of the work. The row is a fact, not a judgement: `missed` is empty unless
// the delegator declared an expectation.
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRuntime } from '../index.js'
import { SOURCE_KIND } from '../src/host/constants.js'
import { SKILL_LEDGER_MAX, loadedSkillsFromEvents, missedSkills } from '../src/features/skills/host/skill-ledger.js'
import { fakeContext } from './fake-ctx.js'
import { removeHome } from './tmp-home.mjs'

const TEAM = {
  version: 1,
  mainBotIds: ['a'],
  bots: {
    a: { id: 'a', name: 'Chief', role: '', instructions: '', sessionId: 'dm-a', createdAt: 1 },
    b: {
      id: 'b', name: 'Helper', role: '', instructions: '', sessionId: 'dm-b', createdAt: 2,
      skillShortlist: [
        { name: 'alpha', purpose: 'use alpha when the task calls for it' },
        { name: 'beta', purpose: 'use beta when the task calls for it' },
      ],
    },
    c: { id: 'c', name: 'Other', role: '', instructions: '', sessionId: 'dm-c', createdAt: 3 },
  },
  rooms: {},
  exchanges: [],
  exchangeTurns: {},
  questions: {},
  works: {},
  prefs: {},
  revision: 1,
}

function setup(team = TEAM) {
  const home = mkdtempSync(join(tmpdir(), 'dsb-skill-ledger-'))
  writeFileSync(join(home, 'state.json'), JSON.stringify(team))
  const ctx = fakeContext()
  const register = ctx.connection.fetch.register
  ctx.connection.fetch.register = (route) => {
    ctx.route = route
    return register(route)
  }
  const rt = createRuntime(ctx, { home })
  const call = async (endpoint, payload) => (await ctx.route.fetch(new Request('http://localhost/api/bot', {
    method: 'POST',
    body: JSON.stringify({ endpoint, payload }),
  }))).json()
  return { ctx, home, rt, call }
}

const callEvent = (callId, name, args) => ({
  type: 'tool/call',
  data: { callId, name, arguments: JSON.stringify(args) },
})
const resultEvent = (callId, ok, text = '') => ({
  type: 'tool/result',
  data: { callId, message: { ok, content: [{ type: 'text', text }] } },
})

const rowOf = (rows, ticketId) => rows.find(row => row.ticketId === ticketId)

test('a ticket records its given snapshot, its loaded skills, and the outcome it closed with', async (t) => {
  const { ctx, home, rt } = setup()
  t.after(async () => { await ctx.dispose(); removeHome(home) })
  await rt.load()

  await rt.openWork('w1', { from: 'a', to: 'b', goal: 'do the work' })
  const opening = rowOf(rt.skillLedgerView('b'), 'w1')
  assert.equal(opening.ticketId, 'w1')
  assert.equal(typeof opening.at, 'number')
  assert.deepEqual(opening.given, ['alpha', 'beta'])
  assert.deepEqual(opening.loaded, [])
  assert.deepEqual(opening.expectSkills, [])
  assert.deepEqual(opening.missed, [])
  assert.equal(opening.outcome, 'open')

  // The snapshot is the shortlist at dispatch: changing it later does not rewrite it.
  rt.botOf('b').skillShortlist = [{ name: 'gamma', purpose: 'use gamma' }]
  assert.deepEqual(rowOf(rt.skillLedgerView('b'), 'w1').given, ['alpha', 'beta'])

  // Only a successful `skill` call in the doing Session counts as loaded.
  const info = { kind: SOURCE_KIND, role: 'request', exchangeId: 'w1' }
  rt.noteWorkEvidence('dm-b', callEvent('c1', 'skill', { name: 'alpha' }), info)
  rt.noteWorkEvidence('dm-b', resultEvent('c1', true, '<skill_content name="alpha">alpha body</skill_content>'), info)
  rt.noteWorkEvidence('dm-b', callEvent('c2', 'skill', { name: 'unknown' }), info)
  rt.noteWorkEvidence('dm-b', resultEvent('c2', false), info)
  rt.noteWorkEvidence('dm-b', callEvent('c3', 'bash', { command: 'ls' }), info)
  rt.noteWorkEvidence('dm-b', resultEvent('c3', true, 'files'), info)
  assert.deepEqual(rowOf(rt.skillLedgerView('b'), 'w1').loaded, ['alpha'])

  // The outcome follows the ticket: a live work shows its state, a closed one its end.
  rt.closeWork('w1', 'Helper', 'done')
  const closed = rowOf(rt.skillLedgerView('b'), 'w1')
  assert.equal(closed.outcome, 'answered')

  await rt.openWork('w2', { from: 'a', to: 'b', goal: 'give up' })
  rt.closeWork('w2', 'Helper', 'gone', { abandoned: true })
  assert.equal(rowOf(rt.skillLedgerView('b'), 'w2').outcome, 'abandoned')

  await rt.openWork('w3', { from: 'a', to: 'b', goal: 'wait', state: 'paused' })
  assert.equal(rowOf(rt.skillLedgerView('b'), 'w3').outcome, 'paused')
  rt.closeWork('w3', 'Helper', 'done')
  assert.equal(rowOf(rt.skillLedgerView('b'), 'w3').outcome, 'answered')

  await rt.openWork('w4', { from: 'a', to: 'b', goal: 'drop' })
  await rt.dropWork('w4')
  assert.equal(rowOf(rt.skillLedgerView('b'), 'w4').outcome, 'dropped')
})

test('a work a Bot opens for its own task is that Bot’s ticket and records its loads', async (t) => {
  const { ctx, home, rt } = setup()
  t.after(async () => { await ctx.dispose(); removeHome(home) })
  await rt.load()

  await rt.openWork('task:1', { from: 'b', toTaskId: 't1', toSession: 's-task', name: 'task "write"', child: 't1' })
  const row = rowOf(rt.skillLedgerView('b'), 'task:1')
  assert.deepEqual(row.given, ['alpha', 'beta'])

  rt.taskBySession = () => ({ task: { workId: 'task:1' } })
  const info = { kind: SOURCE_KIND, role: 'task', taskId: 't1' }
  rt.noteWorkEvidence('s-task', callEvent('t1', 'skill', { name: 'beta' }), info)
  rt.noteWorkEvidence('s-task', resultEvent('t1', true, '<skill_content name="beta">beta body</skill_content>'), info)
  assert.deepEqual(rowOf(rt.skillLedgerView('b'), 'task:1').loaded, ['beta'])
})

test('an expectation judges misses only when one was given', async (t) => {
  const { ctx, home, rt } = setup()
  t.after(async () => { await ctx.dispose(); removeHome(home) })
  await rt.load()

  await rt.openWork('w1', { from: 'a', to: 'b', expectSkills: ['alpha', 'beta'] })
  const info = { kind: SOURCE_KIND, role: 'request', exchangeId: 'w1' }
  rt.noteWorkEvidence('dm-b', callEvent('c1', 'skill', { name: 'alpha' }), info)
  rt.noteWorkEvidence('dm-b', resultEvent('c1', true, '<skill_content name="alpha">alpha body</skill_content>'), info)
  const judged = rowOf(rt.skillLedgerView('b'), 'w1')
  assert.deepEqual(judged.expectSkills, ['alpha', 'beta'])
  assert.deepEqual(judged.missed, ['beta'])

  await rt.openWork('w2', { from: 'a', to: 'b' })
  assert.deepEqual(rowOf(rt.skillLedgerView('b'), 'w2').missed, [])

  // An expectation the work met judges nothing.
  await rt.openWork('w3', { from: 'a', to: 'b', expectSkills: ['beta'] })
  const met = { kind: SOURCE_KIND, role: 'request', exchangeId: 'w3' }
  rt.noteWorkEvidence('dm-b', callEvent('c3', 'skill', { name: 'beta' }), met)
  rt.noteWorkEvidence('dm-b', resultEvent('c3', true, '<skill_content name="beta">beta body</skill_content>'), met)
  const metRow = rowOf(rt.skillLedgerView('b'), 'w3')
  assert.deepEqual(metRow.expectSkills, ['beta'])
  assert.deepEqual(metRow.missed, [])

  assert.deepEqual(missedSkills({ expectSkills: [], loaded: ['alpha'] }), [])
  assert.deepEqual(missedSkills({ expectSkills: ['alpha', 'beta'], loaded: ['beta', 'gamma'] }), ['alpha'])
  assert.deepEqual(missedSkills({ expectSkills: ['alpha', 'alpha'], loaded: [] }), ['alpha'])
  assert.deepEqual(missedSkills(undefined), [])
})

test('crediting a load needs the call and a non-error result', () => {
  const events = [
    callEvent('c1', 'skill', { name: 'alpha' }),
    resultEvent('c1', true, '<skill_content name="alpha">body</skill_content>'),
    callEvent('c2', 'skill', { name: 'unknown' }),
    resultEvent('c2', false),
    callEvent('c3', 'bash', { command: 'ls' }),
    resultEvent('c3', true, '<skill_content name="beta">not a skill call</skill_content>'),
    resultEvent('c4', true),
  ]
  assert.deepEqual(loadedSkillsFromEvents(events), ['alpha'])
})

test('the ledger keeps the newest 200 rows for one Bot', async (t) => {
  const { ctx, home, rt } = setup()
  t.after(async () => { await ctx.dispose(); removeHome(home) })
  await rt.load()

  for (let index = 0; index < SKILL_LEDGER_MAX + 5; index += 1) {
    rt.skillLedgerOpen(`w${index}`, { to: 'b', at: 1_000 + index, state: 'open' }, [])
  }
  const rows = rt.skillLedgerView('b')
  assert.equal(rows.length, SKILL_LEDGER_MAX)
  assert.equal(rows[0].ticketId, `w${SKILL_LEDGER_MAX + 4}`)
  assert.equal(rows.at(-1).ticketId, 'w5')
})

test('a read-only host answers skill-ledger and another Bot’s rows do not leak in', async (t) => {
  const { ctx, home, rt, call } = setup()
  t.after(async () => { await ctx.dispose(); removeHome(home) })
  await rt.load()
  await rt.openWork('w1', { from: 'a', to: 'b' })

  rt.readOnly = () => 'Another host holds the team.'
  const answer = await call('skill-ledger', { botId: 'b' })
  assert.equal(answer.ok, true, JSON.stringify(answer))
  assert.equal(answer.value.length, 1)
  assert.equal(answer.value[0].ticketId, 'w1')

  const unknown = await call('skill-ledger', { botId: 'nope' })
  assert.equal(unknown.ok, false)
  assert.equal(unknown.error.code, 'bot/not-found')

  const other = await call('skill-ledger', { botId: 'c' })
  assert.equal(other.ok, true)
  assert.deepEqual(other.value, [])
})
