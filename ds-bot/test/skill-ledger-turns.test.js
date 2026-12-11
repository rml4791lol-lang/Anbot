// The skill ledger's turn file: one appended line for each turn a Bot finishes, the
// three states the turn's work ends in, the proficiency read from those lines, and the
// missed triggers picked out of them (#84). The file is only ever appended to; a later
// judgement of a turn is a new line for the same turn.
import assert from 'node:assert/strict'
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRuntime } from '../index.js'
import { SKILL_LEDGER_DAYS, SKILL_LEDGER_FILE_LINES, SKILL_LEDGER_ROWS, SKILL_PROFICIENCY_MIN, missesOf, notOfferedOf, proficiencyOf, skillStats } from '../src/features/skills/host/skill-ledger.js'
import { taskDay } from '../src/features/tasks/host/task-ledger.js'
import { wilson } from '../src/features/growth/host/growth-grade.js'
import { fakeContext } from './fake-ctx.js'
import { removeHome } from './tmp-home.mjs'

const seed = () => ({
  version: 1,
  mainBotIds: ['a'],
  bots: {
    a: { id: 'a', name: 'Chief', role: '', instructions: '', sessionId: 'a', createdAt: 1 },
    b: {
      id: 'b', name: 'Helper', role: '', instructions: '', sessionId: 'b', createdAt: 2,
      skillShortlist: [
        { name: 'alpha', purpose: 'use alpha when the task calls for it' },
        { name: 'beta', purpose: 'use beta when the task calls for it' },
      ],
    },
    c: { id: 'c', name: 'Other', role: '', instructions: '', sessionId: 'c', createdAt: 3 },
  },
  rooms: {},
  agents: {},
  exchanges: [],
  exchangeTurns: {},
  questions: {},
  works: {},
  prefs: {},
  revision: 1,
})

// One host on `home`, as DSH would drive it: every `session/event` listener hears each
// event in registration order, and a Session resolves to an Agent with an inbox.
async function start(home, services) {
  const ctx = fakeContext({ services })
  const agents = new Map()
  const agentOf = (sessionId) => {
    if (!agents.has(sessionId)) {
      agents.set(sessionId, {
        session: { id: sessionId }, calls: [],
        inbox: { nextStep: [], nextTurn: [], remove: () => false },
        followup() {}, steer() {}, cancel() {},
      })
    }
    return agents.get(sessionId)
  }
  Object.assign(ctx, {
    llm: { listProviders: () => [], listModels: async () => [], resolveModelInfo: async () => ({}) },
    workspaceRegistry: { get: () => undefined, resolveByPath: async () => undefined, create: async path => ({ id: 'w1', path }), archiveSession: async () => {} },
    sessionController: {
      create: async () => ({ sessionId: 's1' }),
      resolveAgent: async sessionId => ({ agent: agentOf(sessionId) }),
      selectModel: async () => {},
      inspect: async () => ({ events: [] }),
    },
    sessionTitle: { rename: async () => {} },
    sessions: { flush: async () => {} },
  })
  let route
  const register = ctx.connection.fetch.register
  ctx.connection.fetch.register = (options) => { route = options; return register(options) }
  const rt = createRuntime(ctx, { home })
  let seq = 0
  const emit = (id, type, data) => {
    for (const listener of ctx.listeners.get('session/event') ?? []) {
      if (listener.length >= 2) listener(agentOf(id).session, { type, seq: ++seq, data })
    }
  }
  const call = async (endpoint, payload) => (await route.fetch(new Request('http://localhost/api/bot', {
    method: 'POST',
    body: JSON.stringify({ endpoint, payload }),
  }))).json()
  await rt.load()
  return { ctx, rt, emit, call, stop: () => ctx.dispose() }
}

const fresh = (t, state = seed(), services) => {
  const home = mkdtempSync(join(tmpdir(), 'dsb-skill-ledger-turns-'))
  writeFileSync(join(home, 'state.json'), JSON.stringify(state))
  const hosts = []
  t.after(async () => {
    await Promise.all(hosts.map(host => host.stop()))
    removeHome(home)
  })
  return { home, start: async () => { const host = await start(home, services); hosts.push(host); return host } }
}

const text = (message) => ({ type: 'text', text: message })
const skillCall = (callId, name) => ({ callId, name: 'skill', arguments: JSON.stringify({ name }) })
const skillResult = (callId, ok = true) => ({ callId, message: { ok, content: [text(`<skill_content name="x">body</skill_content>`)] } })
// A shell command that ran and passed: the executed evidence an acceptance check reads.
const commandCall = (callId, command) => ({ callId, name: 'bash', arguments: JSON.stringify({ command }) })
const commandResult = (callId) => ({ callId, message: { ok: true, content: [text('ok')] } })
const request = exchangeId => ({ kind: 'bot', role: 'request', exchangeId, senderSessionId: 'a' })

// A turn in `sessionId`: number `turn`, opened by `message`, loading the `skills`, running
// the shell `runs`, ending with `reason` after it says `said` (`said: null` is a turn that
// gives no answer). The events reach every listener, so the host hands the answer back
// and judges the work as it would live.
function turn(host, sessionId, turnNumber, { message = { kind: 'user' }, skills = [], runs = [], reason = { kind: 'completed' }, said, awaitOffer = false } = {}) {
  host.emit(sessionId, 'turn/start', { turn: turnNumber })
  const finish = () => {
    host.emit(sessionId, 'user/message', { content: [text('do the work')], source: message })
    skills.forEach((name, index) => {
      host.emit(sessionId, 'tool/call', skillCall(`s${turnNumber}-${index}`, name))
      host.emit(sessionId, 'tool/result', skillResult(`s${turnNumber}-${index}`))
    })
    runs.forEach((command, index) => {
      host.emit(sessionId, 'tool/call', commandCall(`k${turnNumber}-${index}`, command))
      host.emit(sessionId, 'tool/result', commandResult(`k${turnNumber}-${index}`))
    })
    if (said !== null) host.emit(sessionId, 'assistant/message', { message: { content: [text(said ?? 'Done.')] } })
    host.emit(sessionId, 'turn/end', { turn: turnNumber, reason })
  }
  // A catalog read is asynchronous in a live Session; a test that checks `offered`
  // waits a tick after `turn/start` before the rest of the turn.
  if (awaitOffer) return new Promise(resolve => setImmediate(resolve)).then(finish)
  finish()
}

// The turns the day files hold, oldest first. A line cut short is no turn.
const lines = (home) => readdirSync(join(home, 'ledger'))
  .filter(name => name.startsWith('skills-'))
  .sort()
  .flatMap(name => readFileSync(join(home, 'ledger', name), 'utf8').split('\n'))
  .flatMap((line) => {
    try { return [JSON.parse(line)] } catch { return [] }
  })
const dayFile = (home) => join(home, 'ledger', `skills-${taskDay(Date.now())}.jsonl`)
const raw = (home) => readdirSync(join(home, 'ledger')).filter(name => name.startsWith('skills-')).map(name => readFileSync(join(home, 'ledger', name), 'utf8')).join('')
// A line as another host would leave it.
const appendLines = (home, rows) => appendFileSync(dayFile(home), rows.map(row => `${JSON.stringify(row)}\n`).join(''))

test('a finished turn appends one line with the ledger’s fields', async (t) => {
  const { home, start } = fresh(t)
  const host = await start()
  // The shortlist is only half of what a turn is offered; the Session's own catalog
  // must have the name too.
  host.rt.sessionSkillCatalog = async () => ({ complete: true, names: ['alpha', 'beta', 'gamma'] })
  await turn(host, 'b', 1, { skills: ['alpha'], awaitOffer: true })

  const files = readdirSync(join(home, 'ledger'))
  assert.deepEqual(files, [`skills-${taskDay(Date.now())}.jsonl`])
  const [row] = lines(home)
  assert.deepEqual(Object.keys(row), ['at', 'botId', 'sessionId', 'turn', 'offered', 'loaded', 'outcome', 'needed', 'basis', 'ticketId', 'expectSkills'])
  assert.ok(Number.isFinite(Date.parse(row.at)), row.at)
  assert.equal(row.botId, 'b')
  assert.equal(row.sessionId, 'b')
  assert.equal(row.turn, 1)
  assert.deepEqual(row.offered, ['alpha', 'beta'])
  assert.deepEqual(row.loaded, ['alpha'])
  assert.equal(row.outcome, 'unjudged')
  assert.equal(row.needed, 'unknown')
  assert.equal(row.basis, null)
  assert.equal(row.ticketId, null)
  assert.deepEqual(row.expectSkills, [])
})

test('a failed load, a turn that did not finish, and a turn only replayed write nothing', async (t) => {
  const { home, start } = fresh(t)
  const host = await start()
  // The load failed: the turn is written, with nothing loaded.
  host.emit('c', 'turn/start', { turn: 1 })
  host.emit('c', 'user/message', { content: [text('hi')], source: { kind: 'user' } })
  host.emit('c', 'tool/call', skillCall('s1', 'alpha'))
  host.emit('c', 'tool/result', skillResult('s1', false))
  host.emit('c', 'assistant/message', { message: { content: [text('Done, the ordinary way.')] } })
  host.emit('c', 'turn/end', { turn: 1, reason: { kind: 'completed' } })
  // Stopped before it finished: nothing it did counts.
  turn(host, 'c', 2, { skills: ['alpha'], reason: { kind: 'aborted', reason: { kind: 'user' } } })
  // An end DSH replays for a turn this host never saw start.
  host.emit('c', 'turn/end', { turn: 3, reason: { kind: 'completed' } })

  const rows = lines(home)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].turn, 1)
  assert.deepEqual(rows[0].loaded, [])
  // A Bot without a shortlist is offered its Session's catalog; none could be read here.
  assert.equal(rows[0].offered, null)
})

test('a Bot without a shortlist is offered its Session’s catalog once DSH has created its Agent', async (t) => {
  const skills = { snapshot: async () => ({ complete: true, skills: [{ name: 'gamma' }, { name: 'delta', invocation: { modelInvocable: true } }] }) }
  const { home, start } = fresh(t, seed(), { skills })
  const host = await start()
  const quick = async (number) => {
    host.emit('c', 'turn/start', { turn: number })
    await new Promise(resolve => setImmediate(resolve))
    host.emit('c', 'turn/end', { turn: number, reason: { kind: 'completed' } })
  }
  // Nothing is resolved for a Session whose Agent this host never saw: the catalog is not known.
  await quick(1)
  assert.equal(lines(home)[0].offered, null)

  for (const listener of host.ctx.listeners.get('agent/created') ?? []) {
    await listener({ agent: { session: { id: 'c' }, ctx: { effect: () => () => {} } } })
  }
  await quick(2)
  assert.deepEqual(lines(home)[1].offered, ['delta', 'gamma'])
})

test('a Bot without a shortlist is offered the model-facing names of its Session’s catalog', async (t) => {
  const { home, start } = fresh(t)
  const host = await start()
  let reads = 0
  host.rt.sessionSkillCatalog = async () => { reads += 1; return { complete: true, names: ['delta', 'gamma', 'delta'] } }
  let catalog = 'as it was'
  host.rt.skillCatalogSignature = () => catalog
  const quick = async (number) => {
    host.emit('c', 'turn/start', { turn: number })
    await new Promise(resolve => setImmediate(resolve))
    host.emit('c', 'turn/end', { turn: number, reason: { kind: 'completed' } })
  }
  await quick(1)
  assert.deepEqual(lines(home)[0].offered, ['delta', 'gamma'])
  // Read once for the Session; the same catalog stands for its next turn.
  await quick(2)
  assert.deepEqual(lines(home)[1].offered, ['delta', 'gamma'])
  assert.equal(reads, 1)

  // A catalog that did not finish reading says nothing: absence cannot be claimed.
  host.rt.sessionSkillCatalog = async () => ({ complete: false, names: ['delta'] })
  catalog = 'moved'
  await quick(3)
  assert.equal(lines(home)[2].offered, null)
})

test('a Bot with a shortlist is offered only the names its catalog and shortlist both give', async (t) => {
  const { home, start } = fresh(t)
  const host = await start()
  host.rt.sessionSkillCatalog = async () => ({ complete: true, names: ['gamma', 'alpha', 'delta'] })
  const quick = async (number) => {
    host.emit('b', 'turn/start', { turn: number })
    await new Promise(resolve => setImmediate(resolve))
    host.emit('b', 'turn/end', { turn: number, reason: { kind: 'completed' } })
  }
  await quick(1)
  // beta is shortlisted but the catalog does not give it; gamma and delta are in the
  // catalog but not in the shortlist.
  assert.deepEqual(lines(home)[0].offered, ['alpha'])

  // A catalog that was not read makes no claim, not even the shortlist.
  host.rt.sessionSkillCatalog = async () => ({ complete: false, names: ['alpha', 'beta'] })
  host.rt.skillCatalogSignature = () => 'moved'
  await quick(2)
  assert.equal(lines(home)[1].offered, null)
})

test('the Session catalog the ledger reads is the scoped snapshot, without the skills the model may not call', async (t) => {
  const reads = []
  const snapshot = async (options) => {
    reads.push(options)
    return {
      complete: true,
      skills: [
        { name: 'plain', invocation: { modelInvocable: true } },
        { name: 'bare' },
        { name: 'masked', invocation: { modelInvocable: false } },
        { name: 'plain' },
      ],
    }
  }
  const agent = { session: { id: 'c', header: { cwd: '/team' } }, ctx: { effect: () => () => {} } }
  // DSH creates the Agent, and the capabilities module tracks it from that moment.
  const created = async host => { for (const listener of host.ctx.listeners.get('agent/created') ?? []) await listener({ agent }) }
  const seen = await fresh(t, seed(), { skills: { snapshot } }).start()
  await created(seen)
  assert.deepEqual(await seen.rt.sessionSkillCatalog('c'), { complete: true, names: ['plain', 'bare'] })
  // The host's own catalog refresh reads without a scope; this read carries the Session's.
  assert.equal(reads[0].scope, undefined)
  assert.equal(reads.at(-1).scope, agent)
  assert.equal(reads.at(-1).cwd, '/team')

  // A DSH without the skill service, or one that answers nothing usable, says unknown.
  const bare = await fresh(t).start()
  await created(bare)
  assert.equal(await bare.rt.sessionSkillCatalog('c'), undefined)
  const partial = await fresh(t, seed(), { skills: { snapshot: async () => ({ complete: false }) } }).start()
  await created(partial)
  assert.equal(await partial.rt.sessionSkillCatalog('c'), undefined)
  const unfinished = await fresh(t, seed(), { skills: { snapshot: async () => ({ complete: false, skills: [{ name: 'x' }] }) } }).start()
  await created(unfinished)
  assert.deepEqual(await unfinished.rt.sessionSkillCatalog('c'), { complete: false, names: ['x'] })
})

test('a turn on work that named expected skills says which, and on what basis', async (t) => {
  const { home, start } = fresh(t)
  const host = await start()
  await host.rt.openWork('w1', { from: 'a', to: 'b', goal: 'do it', expectSkills: ['alpha', 'beta'] })
  turn(host, 'b', 1, { message: request('w1'), skills: ['alpha'] })

  const [row] = lines(home)
  assert.equal(row.ticketId, 'w1')
  assert.deepEqual(row.expectSkills, ['alpha', 'beta'])
  assert.equal(row.needed, 'yes')
  assert.equal(row.basis, 'rule')
  assert.equal(row.outcome, 'unjudged')
})

test('verified work passes its turns, work sent back or not accepted fails them, and the rest stays unjudged', async (t) => {
  const { home, start } = fresh(t)
  const host = await start()
  const { rt } = host
  const checks = [{ id: 'test', kind: 'command', command: 'npm test' }]
  const of = number => lines(home).filter(row => row.turn === number).map(row => row.outcome)

  // Verified: the turn ran its check and left the evidence. It passed.
  await rt.openWork('v1', { from: 'a', to: 'b', goal: 'verify me', checks, expectSkills: ['alpha'] })
  turn(host, 'b', 1, { message: request('v1'), skills: ['alpha'], runs: ['npm test'] })
  assert.deepEqual(of(1), ['unjudged', 'pass'])
  assert.equal(rt.workStateOf('v1'), undefined)

  // Sent back for rework: the turn answered in prose and left no evidence. It failed,
  // and each later attempt's turn is judged apart.
  await rt.openWork('r1', { from: 'a', to: 'b', goal: 'rework me', checks, expectSkills: ['alpha'] })
  turn(host, 'b', 2, { message: request('r1'), skills: ['alpha'], said: 'Done, trust me.' })
  assert.deepEqual(of(2), ['unjudged', 'fail'])
  assert.equal(rt.workStateOf('r1'), 'open')
  // The second attempt gives no answer: sent back once more.
  turn(host, 'b', 3, { message: { ...request('r1'), attemptId: 'r1:a2' }, skills: ['alpha'], said: null })
  assert.deepEqual(of(3), ['unjudged', 'fail'])
  assert.equal(rt.workStateOf('r1'), 'open')
  // The last attempt gives no answer either: the work is not accepted, and that turn failed too.
  turn(host, 'b', 4, { message: { ...request('r1'), attemptId: 'r1:a3' }, skills: ['alpha'], said: null })
  assert.deepEqual(of(4), ['unjudged', 'fail'])
  assert.equal(rt.workStateOf('r1'), undefined)

  // Answered where nobody judges: nothing is claimed.
  await rt.openWork('u1', { from: 'a', to: 'b', goal: 'no checks', expectSkills: ['alpha'] })
  turn(host, 'b', 5, { message: request('u1'), skills: ['alpha'] })
  assert.deepEqual(of(5), ['unjudged'])

  const states = Object.fromEntries(rt.skillLedgerTurns('b').rows.map(row => [row.turn, row.outcome]))
  assert.deepEqual(states, { 5: 'unjudged', 4: 'fail', 3: 'fail', 2: 'fail', 1: 'pass' })
})

test('work given up on or dropped is no verdict: its turns stay as they were', async (t) => {
  const { home, start } = fresh(t)
  const host = await start()
  const { rt } = host
  turn(host, 'b', 1, { skills: ['alpha'] })
  // Turns another host wrote for work that is still open.
  const row = (number, ticketId) => ({
    at: new Date(Date.now() + number).toISOString(), botId: 'b', sessionId: 'b', turn: number,
    offered: ['alpha', 'beta'], loaded: ['alpha'], outcome: 'unjudged', needed: 'yes', basis: 'rule', ticketId, expectSkills: ['alpha'],
  })
  await rt.openWork('g1', { from: 'a', to: 'b', goal: 'give up', expectSkills: ['alpha'] })
  await rt.openWork('g2', { from: 'a', to: 'b', goal: 'drop me', expectSkills: ['alpha'] })
  appendLines(home, [row(7, 'g1'), row(8, 'g2')])
  rt.closeWork('g1', 'Helper', 'gone', { abandoned: true })
  await rt.dropWork('g2')
  assert.deepEqual(lines(home).map(line => [line.turn, line.outcome]), [[1, 'unjudged'], [7, 'unjudged'], [8, 'unjudged']])
})

test('the file is only appended to: a replayed turn or verdict, also after a restart, adds no line', async (t) => {
  const { home, start } = fresh(t)
  const first = await start()
  await first.rt.openWork('w1', { from: 'a', to: 'b', goal: 'do it', checks: [{ id: 'test', kind: 'command', command: 'npm test' }], expectSkills: ['alpha'] })
  turn(first, 'b', 1, { message: request('w1'), skills: ['alpha'], runs: ['npm test'] })
  const written = raw(home)
  assert.deepEqual(lines(home).map(row => row.outcome), ['unjudged', 'pass'])

  // DSH hands the same end over again, and the verdict the work closed with comes again.
  first.emit('b', 'turn/end', { turn: 1, reason: { kind: 'completed' } })
  first.rt.skillLedgerOutcome('w1', 'answered', { state: 'verified' })
  assert.equal(raw(home), written)

  // A restart reads the file back; the same turn and the same verdict are still known.
  await first.stop()
  const second = await start()
  second.emit('b', 'turn/start', { turn: 1 })
  second.emit('b', 'turn/end', { turn: 1, reason: { kind: 'completed' } })
  second.rt.skillLedgerOutcome('w1', 'answered', { state: 'verified' })
  assert.equal(raw(home), written)
  // A new turn of the same Session is a new line.
  turn(second, 'b', 2, {})
  assert.equal(lines(home).length, 3)
  assert.ok(raw(home).startsWith(written))
})

test('proficiency is the Wilson lower bound over judged turns that needed the skill and loaded it', () => {
  const row = (botId, outcome, loaded, needed = 'yes') => ({ botId, outcome, loaded, needed })
  const five = Array.from({ length: SKILL_PROFICIENCY_MIN }, () => row('b', 'pass', ['alpha']))

  const [alpha] = proficiencyOf(five)
  assert.equal(alpha.name, 'alpha')
  assert.equal(alpha.samples, SKILL_PROFICIENCY_MIN)
  assert.equal(alpha.successes, SKILL_PROFICIENCY_MIN)
  assert.equal(alpha.lower, wilson(5, 5).lower)
  assert.ok(alpha.lower > 0.64 && alpha.lower < 0.66, String(alpha.lower))

  // One short of the minimum: counted, but no number is shown.
  const [short] = proficiencyOf(five.slice(0, 4))
  assert.equal(short.samples, 4)
  assert.equal(short.lower, null)

  // A miss is not a sample, and neither is a turn nobody judged or one that needed nothing.
  const [mixed] = proficiencyOf([
    ...five,
    row('b', 'pass', [], 'yes'),
    row('b', 'unjudged', ['alpha']),
    row('b', 'fail', ['alpha'], 'unknown'),
    row('b', 'fail', ['alpha'], 'no'),
  ])
  assert.deepEqual([mixed.samples, mixed.successes], [5, 5])

  // Every skill a needed turn loaded is a sample of that skill.
  const both = proficiencyOf([...five, row('b', 'fail', ['alpha', 'beta'])])
  assert.deepEqual(both.map(skill => [skill.name, skill.samples, skill.successes]), [['alpha', 6, 5], ['beta', 1, 0]])

  // A Bot's turns say nothing about another Bot.
  const split = proficiencyOf([...five, ...five.map(item => ({ ...item, botId: 'c', outcome: 'fail' }))])
  assert.deepEqual(split.map(skill => [skill.botId, skill.samples, skill.successes]), [['b', 5, 5], ['c', 5, 0]])
  assert.ok(split[1].lower < 1e-9, String(split[1].lower))

  assert.deepEqual(proficiencyOf([]), [])
})

test('a missed trigger is an expected skill the turn did not load, and is not offered when it was not in what the turn was given', () => {
  assert.deepEqual(missesOf({ expectSkills: ['alpha', 'beta'], loaded: ['alpha'] }), ['beta'])
  assert.deepEqual(missesOf({ expectSkills: [], loaded: [] }), [])
  assert.deepEqual(missesOf(undefined), [])

  assert.deepEqual(notOfferedOf({ expectSkills: ['beta'], loaded: [], offered: ['alpha'] }), ['beta'])
  assert.deepEqual(notOfferedOf({ expectSkills: ['beta'], loaded: [], offered: ['alpha', 'beta'] }), [])
  // The catalog was not read: whether the skill was offered is not known.
  assert.deepEqual(notOfferedOf({ expectSkills: ['beta'], loaded: [], offered: null }), [])
  // A skill that did load was no miss, whatever the shortlist said.
  assert.deepEqual(notOfferedOf({ expectSkills: ['beta'], loaded: ['beta'], offered: [] }), [])

  const [stat] = skillStats([
    { outcome: 'pass', needed: 'yes', loaded: ['alpha'], expectSkills: ['alpha', 'beta'], offered: ['alpha', 'beta'] },
    { outcome: 'unjudged', needed: 'yes', loaded: ['alpha'], expectSkills: ['alpha', 'beta'], offered: ['alpha'] },
    { outcome: 'unjudged', needed: 'yes', loaded: ['alpha'], expectSkills: ['alpha', 'beta'], offered: null },
    { outcome: 'fail', needed: 'unknown', loaded: ['alpha'], expectSkills: [], offered: null },
  ])
  assert.deepEqual(stat, { name: 'alpha', offered: 2, used: 4, expected: 3, missed: 0, notOffered: 0 })
})

test('the page read lists the newest turns, the missed ones apart, and one line per skill', async (t) => {
  const { home, start } = fresh(t)
  const host = await start()
  const { rt, call } = host
  // The shortlisted names the Session catalog gives; gamma is not one of them.
  host.rt.sessionSkillCatalog = async () => ({ complete: true, names: ['alpha', 'beta'] })

  await rt.openWork('m1', { from: 'a', to: 'b', goal: 'miss one', checks: [{ id: 'test', kind: 'command', command: 'npm test' }], expectSkills: ['alpha', 'beta'] })
  await turn(host, 'b', 1, { message: request('m1'), skills: ['alpha'], runs: ['npm test'], awaitOffer: true })
  await rt.openWork('m2', { from: 'a', to: 'b', goal: 'miss an unoffered one', expectSkills: ['gamma'] })
  turn(host, 'b', 2, { message: request('m2') })
  turn(host, 'b', 3, { skills: ['beta', 'alpha'] })
  // Another Bot's turns stay out.
  turn(host, 'c', 9, { skills: ['alpha'] })

  const answer = await call('skill-ledger-view', { botId: 'b' })
  assert.equal(answer.ok, true, JSON.stringify(answer))
  const page = answer.value
  assert.equal(page.botId, 'b')
  assert.equal(page.turns, 3)
  assert.equal(page.missed, 2)
  // The turns that were marked as needing a skill: the missed count is drawn from
  // them, and a zero of them would say nothing was ever judged (#009).
  assert.equal(page.needed, 2)
  assert.equal(page.since, lines(home)[0].at)
  assert.deepEqual(page.rows.map(row => row.turn), [3, 2, 1])
  assert.deepEqual(page.missedRows.map(row => row.turn), [2, 1])
  assert.deepEqual(page.rows[2].missed, ['beta'])
  assert.deepEqual(page.rows[2].notOffered, [])
  assert.deepEqual(page.rows[1].missed, ['gamma'])
  assert.deepEqual(page.rows[1].notOffered, ['gamma'])
  assert.equal(page.rows[2].outcome, 'pass')
  assert.equal(page.rows[2].needed, 'yes')
  assert.equal(page.rows[2].basis, 'rule')
  assert.equal(page.rows[2].ticketId, 'm1')
  // The page names the work as the Bots quote it, and says how many judged uses a
  // proficiency number takes.
  assert.equal(page.rows[2].workRef, `#${rt.workRefOf('m1')}`)
  assert.equal(page.rows[0].workRef, null)
  assert.equal(page.min, SKILL_PROFICIENCY_MIN)
  const skills = Object.fromEntries(page.skills.map(skill => [skill.name, skill]))
  assert.deepEqual(skills.alpha, { name: 'alpha', offered: 3, used: 2, expected: 1, missed: 0, notOffered: 0, samples: 1, successes: 1, lower: null })
  assert.deepEqual(skills.beta, { name: 'beta', offered: 3, used: 1, expected: 1, missed: 1, notOffered: 0, samples: 0, successes: 0, lower: null })
  assert.deepEqual(skills.gamma, { name: 'gamma', offered: 0, used: 0, expected: 1, missed: 1, notOffered: 1, samples: 0, successes: 0, lower: null })
  // The most used come first, then the most missed, then by name.
  assert.deepEqual(page.skills.map(skill => skill.name), ['alpha', 'beta', 'gamma'])

  const unknown = await call('skill-ledger-view', { botId: 'nope' })
  assert.equal(unknown.ok, false)
  assert.equal(unknown.error.code, 'bot/not-found')

  rt.readOnly = () => 'Another host holds the team.'
  const readonly = await call('skill-ledger-view', { botId: 'b' })
  assert.equal(readonly.ok, true, JSON.stringify(readonly))
  assert.equal(readonly.value.turns, 3)
})

test('the page read keeps the newest rows only and follows a file another host appends to', async (t) => {
  const { home, start } = fresh(t)
  const host = await start()
  turn(host, 'b', 1, { skills: ['alpha'] })
  // Lines as another host leaves them while this one is open: the read follows the file.
  appendLines(home, Array.from({ length: SKILL_LEDGER_ROWS + 4 }, (_, index) => ({
    at: new Date(Date.now() + index + 1).toISOString(), botId: 'b', sessionId: 'b', turn: index + 2,
    offered: ['alpha', 'beta'], loaded: [], outcome: 'unjudged', needed: 'yes', basis: 'rule', ticketId: 'x', expectSkills: ['alpha'],
  })))
  const page = await host.call('skill-ledger-view', { botId: 'b' })
  assert.equal(page.value.turns, SKILL_LEDGER_ROWS + 5)
  assert.equal(page.value.missed, SKILL_LEDGER_ROWS + 4)
  assert.equal(page.value.rows.length, SKILL_LEDGER_ROWS)
  assert.equal(page.value.missedRows.length, SKILL_LEDGER_ROWS)
  assert.equal(page.value.rows[0].turn, SKILL_LEDGER_ROWS + 5)
  assert.equal(page.value.skills[0].missed, SKILL_LEDGER_ROWS + 4)

  // A line cut off by an interruption is no turn, and does not swallow the next line.
  appendFileSync(dayFile(home), '{"at":"2026-12-06T0')
  turn(host, 'b', 999, { skills: ['beta'] })
  const after = lines(home)
  assert.equal(after.length, SKILL_LEDGER_ROWS + 6)
  assert.equal(after.at(-1).turn, 999)
  assert.deepEqual(after.at(-1).loaded, ['beta'])
})

test('a day file keeps the newest turn lines only', async (t) => {
  const { home, start } = fresh(t)
  const host = await start()
  mkdirSync(join(home, 'ledger'), { recursive: true })
  const prefill = SKILL_LEDGER_FILE_LINES + 20
  appendLines(home, Array.from({ length: prefill }, (_, index) => ({
    at: new Date(Date.now() + index + 1).toISOString(), botId: 'b', sessionId: 'b', turn: index + 1,
    offered: null, loaded: [], outcome: 'unjudged', needed: 'unknown', basis: null, ticketId: null, expectSkills: [],
  })))
  turn(host, 'b', 9999)

  const kept = readFileSync(dayFile(home), 'utf8').trimEnd().split('\n').map(line => JSON.parse(line))
  assert.equal(kept.length, SKILL_LEDGER_FILE_LINES)
  // The 21 oldest lines went first; the turn that just finished stayed.
  assert.equal(kept[0].turn, prefill - SKILL_LEDGER_FILE_LINES + 2)
  assert.equal(kept.at(-1).turn, 9999)
})

test('the turn files keep only the newest days, and the page does not fold older ones', async (t) => {
  const { home, start } = fresh(t)
  mkdirSync(join(home, 'ledger'), { recursive: true })
  const extra = 5
  const dates = Array.from({ length: SKILL_LEDGER_DAYS + extra }, (_, index) => taskDay(Date.now() - (index + 1) * 86_400_000))
  // Oldest first as file names, each with one turn for the same Bot.
  dates.reverse().forEach((date, index) => {
    writeFileSync(join(home, 'ledger', `skills-${date}.jsonl`), `${JSON.stringify({
      at: `${date}T00:00:00.000Z`, botId: 'b', sessionId: 'b', turn: index + 1,
      offered: null, loaded: [], outcome: 'unjudged', needed: 'unknown', basis: null, ticketId: null, expectSkills: [],
    })}\n`)
  })
  const host = await start()
  turn(host, 'b', 999)

  const names = readdirSync(join(home, 'ledger')).filter(name => name.startsWith('skills-')).sort()
  assert.equal(names.length, SKILL_LEDGER_DAYS)
  assert.ok(!names.includes(`skills-${dates[0]}.jsonl`), 'the oldest day file is gone')
  const page = await host.call('skill-ledger-view', { botId: 'b' })
  assert.equal(page.value.turns, SKILL_LEDGER_DAYS)
  assert.equal(page.value.rows[0].turn, 999)
})
