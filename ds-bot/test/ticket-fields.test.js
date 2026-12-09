// A work the lead hands down is a ticket: what must be done, what counts as done, what
// evidence it must leave, how far it reaches and what it may spend (ADR-018). The four
// fields travel with `delegate_work` onto the work record and into the receiver's
// request. A field that was not given is not there; nothing is filled in for it.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { startTicketHost, team, textOf } from './ticket-host.mjs'

const goalOf = 'Draft the release note'
// The work a delegation opened from the lead to Writer. Its `goal` is the start of the
// whole request, so the goal is matched as a prefix.
const ticketIn = (host, goal = goalOf) => Object.values(host.rt.state.works).find(work => work.from === 'lead' && work.to === 'writer' && String(work.goal ?? '').startsWith(goal))
// The newest message a Session was sent, as text.
const lastSentTo = (host, sessionId) => {
  const last = host.agentOf(sessionId).calls.findLast(([kind]) => kind === 'followup' || kind === 'steer' || kind === 'prompt')
  return last === undefined ? '' : textOf(last[1].content ?? last[1].message?.content)
}

test('acceptance: the done-when travels to the work and into the request', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  const answer = await host.tool('delegate_work', { to: 'Writer', goal: goalOf, acceptance: 'The note names every change.' }, 'lead')
  assert.match(answer, /Delegated/)
  assert.equal(ticketIn(host).acceptance, 'The note names every change.')
  assert.match(lastSentTo(host, 'writer'), /\[Acceptance\]\nThe note names every change\./)
})

test('evidenceRequired: what the ticket asks the receiver to leave', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  const answer = await host.tool('delegate_work', { to: 'Writer', goal: goalOf, evidence_required: 'The test output and the changed files.' }, 'lead')
  assert.match(answer, /Delegated/)
  assert.equal(ticketIn(host).evidenceRequired, 'The test output and the changed files.')
  assert.match(lastSentTo(host, 'writer'), /\[Evidence required\]\nThe test output and the changed files\./)
})

test('scope: what the ticket covers and what it leaves alone', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  const answer = await host.tool('delegate_work', { to: 'Writer', goal: goalOf, scope: 'Only the docs folder; no code changes.' }, 'lead')
  assert.match(answer, /Delegated/)
  assert.equal(ticketIn(host).scope, 'Only the docs folder; no code changes.')
  assert.match(lastSentTo(host, 'writer'), /\[Scope\]\nOnly the docs folder; no code changes\./)
})

test('budget: what the ticket may spend, recorded as given', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  const answer = await host.tool('delegate_work', { to: 'Writer', goal: goalOf, budget: '30 min' }, 'lead')
  assert.match(answer, /Delegated/)
  assert.equal(ticketIn(host).budget, '30 min')
  assert.match(lastSentTo(host, 'writer'), /\[Budget\]\n30 min/)
})

test('all four together, each in its own block after the goal', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  await host.tool('delegate_work', {
    to: 'Writer', goal: goalOf, acceptance: 'The note names every change.', evidence_required: 'The test output',
    scope: 'Only the docs folder', budget: '30 min',
  }, 'lead')
  const work = ticketIn(host)
  // `goal` keeps the start of the whole request, the ticket blocks included.
  assert.ok(work.goal.startsWith(goalOf), work.goal)
  assert.deepEqual([work.acceptance, work.evidenceRequired, work.scope, work.budget],
    ['The note names every change.', 'The test output', 'Only the docs folder', '30 min'])
  const sent = lastSentTo(host, 'writer')
  const blocks = [...sent.matchAll(/\n\[(Acceptance|Evidence required|Scope|Budget)\]/g)].map(match => match[1])
  assert.deepEqual(blocks, ['Acceptance', 'Evidence required', 'Scope', 'Budget'], sent)
  assert.ok(sent.indexOf(goalOf) < sent.indexOf('[Acceptance]'), sent)
})

test('a field that was not given is not on the work: no empty string, no default', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  await host.tool('delegate_work', { to: 'Writer', goal: goalOf }, 'lead')
  const work = ticketIn(host)
  assert.equal(Object.hasOwn(work, 'acceptance'), false)
  assert.equal(Object.hasOwn(work, 'evidenceRequired'), false)
  assert.equal(Object.hasOwn(work, 'scope'), false)
  assert.equal(Object.hasOwn(work, 'budget'), false)
  assert.equal(/Acceptance|Evidence required|Scope|Budget/.test(lastSentTo(host, 'writer')), false)
})

test('a ticket with typed checks still carries the three new fields beside them', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  await host.tool('delegate_work', {
    to: 'Writer', goal: goalOf, evidence_required: 'The test output', scope: 'docs only', budget: '30 min',
    checks: [{ id: 'tests', kind: 'command', command: 'npm test' }],
  }, 'lead')
  const work = ticketIn(host)
  assert.equal(work.checks.length, 1)
  assert.equal(work.evidenceRequired, 'The test output')
  assert.equal(work.scope, 'docs only')
  assert.equal(work.budget, '30 min')
})

test('a field past its limit is refused and nothing is sent', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  const long = 'x'.repeat(2001)
  for (const [field, value, label] of [['acceptance', long, 'acceptance description'], ['evidence_required', long, 'required evidence'], ['scope', long, 'scope'], ['budget', 'x'.repeat(1001), 'budget']]) {
    const answer = await host.tool('delegate_work', { to: 'Writer', goal: goalOf, [field]: value }, 'lead')
    assert.match(answer, new RegExp(`The ${label} is too long`), answer)
  }
  assert.equal(ticketIn(host), undefined)
  assert.equal(host.agentOf('writer').calls.length, 0)
})

test('a reply meant for the user has no work record, so it cannot carry a ticket', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  for (const [field, value] of [['acceptance', 'Done when complete.'], ['evidence_required', 'The output'], ['scope', 'docs only'], ['budget', '30 min']]) {
    const answer = await host.tool('delegate_work', { to: 'Anbot', goal: goalOf, deliver_to: 'user', [field]: value }, 'lead')
    assert.match(answer, /A ticket needs deliver_to "me"/, answer)
  }
  assert.equal(Object.values(host.rt.state.works).length, 0)
})

test('openWork keeps a field it is given and leaves out one it is not', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  await host.rt.openWork('w1', { from: 'lead', to: 'writer', goal: 'Draft', acceptance: 'Done when complete.', evidenceRequired: 'The output', scope: 'docs/', budget: '10 min' })
  const full = host.rt.state.works.w1
  assert.deepEqual([full.acceptance, full.evidenceRequired, full.scope, full.budget], ['Done when complete.', 'The output', 'docs/', '10 min'])
  await host.rt.openWork('w2', { from: 'lead', to: 'writer', goal: 'Draft', evidenceRequired: '  ', scope: '', budget: undefined })
  const bare = host.rt.state.works.w2
  assert.equal(Object.hasOwn(bare, 'acceptance'), false)
  assert.equal(Object.hasOwn(bare, 'evidenceRequired'), false)
  assert.equal(Object.hasOwn(bare, 'scope'), false)
  assert.equal(Object.hasOwn(bare, 'budget'), false)
})

test('a request that joins an unread work brings its ticket fields onto that work', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  await host.rt.openWork('w1', { from: 'lead', to: 'writer', goal: 'Draft' })
  await host.rt.setWorkAcceptance('w1', [], 'Done when complete.', { evidenceRequired: 'The output', scope: 'docs/', budget: '10 min' })
  const work = host.rt.state.works.w1
  assert.deepEqual([work.acceptance, work.evidenceRequired, work.scope, work.budget], ['Done when complete.', 'The output', 'docs/', '10 min'])
  // A later change that names no field leaves the stored one alone.
  await host.rt.setWorkAcceptance('w1', [], '')
  assert.equal(host.rt.state.works.w1.evidenceRequired, 'The output')
})
