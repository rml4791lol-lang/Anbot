// The six-state report of a work ticket (ADR-018) is a pure reading of the facts the
// host already keeps on a work: its legacy state, its verification, its attempt and the
// evidence its Session left. `ready` needs executed evidence; a Bot's own words are no
// evidence. A work written before reports existed reads the same way.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { READY_WITHOUT_EVIDENCE, REPORT_STATES, closeReportOf, demandsEvidence, provingEvidenceOf, readyReportOf, reportOf } from '../src/features/tasks/host/work-report.js'

const executed = (id, attemptId = 'a1') => ({ id, state: 'executed', trust: 'executed', kind: 'executed', attemptId })
const said = (id, attemptId = 'a1') => ({ id, state: 'reported', trust: 'reported', kind: 'reported', attemptId })
const open = (over = {}) => ({ state: 'open', from: 'lead', to: 'writer', attempt: { id: 'a1', status: 'working' }, evidence: [], open: [], results: [], at: 1, ...over })

test('the report has six states, in this order, and nothing else', () => {
  assert.deepEqual([...REPORT_STATES], ['progress', 'waiting', 'ready', 'blocked', 'failed', 'dropped'])
})

test('progress: an open work under way reports its latest checkpoint', () => {
  const work = open({ checkpoint: { at: 5, kind: 'progress', summary: 'Ran the tests.' } })
  assert.deepEqual(reportOf(work), { state: 'progress', at: 5, summary: 'Ran the tests.' })
  // The evidence it left so far rides along; a Bot's own words do not count.
  const withEvidence = open({ checkpoint: { kind: 'executed', summary: 'npm test' }, evidence: [executed('e1'), said('e2')] })
  assert.deepEqual(reportOf(withEvidence), { state: 'progress', at: 1, summary: 'npm test', evidenceIds: ['e1'] })
})

test('waiting: a work that asked its caller, and one paused for the user', () => {
  assert.deepEqual(reportOf(open({ state: 'need_input', question: 'Which file?' })), { state: 'waiting', at: 1, reason: 'Which file?' })
  assert.deepEqual(reportOf(open({ state: 'need_input' })), { state: 'waiting', at: 1, reason: 'Waiting for the Bot that assigned this work to answer.' })
  assert.deepEqual(reportOf(open({ state: 'paused', paused: { reason: 'ask_back_limit', question: 'Which file?', at: 9 } })), { state: 'waiting', at: 9, reason: 'ask_back_limit' })
  assert.deepEqual(reportOf(open({ state: 'paused' })), { state: 'waiting', at: 1, reason: 'Waiting for the user to continue this work.' })
})

test('blocked: acceptance that needs a review, a stalled attempt, or a recovery the restart left', () => {
  assert.deepEqual(reportOf(open({ verification: { state: 'needs-review', reason: 'Acceptance was not met after 2 reworks.' } })), { state: 'blocked', at: 1, reason: 'Acceptance was not met after 2 reworks.' })
  assert.deepEqual(reportOf(open({ attempt: { id: 'a1', status: 'stalled' }, checkpoint: { kind: 'reported', summary: 'No measurable progress in repeated turns.' } })), { state: 'blocked', at: 1, reason: 'No measurable progress in repeated turns.' })
  assert.deepEqual(reportOf(open({ recovery: [{ kind: 'needs-review', summary: 'Session events could not be matched to this hand-off attempt after a restart.' }] })), { state: 'blocked', at: 1, reason: 'Session events could not be matched to this hand-off attempt after a restart.' })
  // A waiting question is still waiting, whatever its verification says.
  assert.equal(reportOf(open({ state: 'need_input', question: 'Which file?', verification: { state: 'needs-review', reason: 'x' } })).state, 'waiting')
  // A saved record can carry the review on its state itself.
  assert.deepEqual(reportOf({ state: 'needs-review', to: 'p1' }), { state: 'blocked', reason: 'The acceptance needs a review.' })
})

test('ready: a verified work carries the evidence its checks were bound to', () => {
  const work = open({ verification: { state: 'verified', evidenceIds: ['e1', 'e2'], checks: [{ id: 'tests', status: 'verified' }] }, evidence: [executed('e1'), executed('e2'), said('e3')] })
  assert.deepEqual(reportOf(work), { state: 'ready', at: 1, evidenceIds: ['e1', 'e2'] })
})

test('a verified work with no evidence behind it is not ready: it waits and says why', () => {
  const work = open({ verification: { state: 'verified', evidenceIds: [], checks: [] }, evidence: [said('e3')] })
  assert.deepEqual(reportOf(work), { state: 'waiting', at: 1, reason: READY_WITHOUT_EVIDENCE })
})

test('failed: an attempt that failed reports why', () => {
  assert.deepEqual(reportOf(open({ attempt: { id: 'a1', status: 'failed', updatedAt: 8 }, failure: { message: 'model call failed (401)' } })), { state: 'failed', at: 8, reason: 'model call failed (401)' })
  assert.deepEqual(reportOf(open({ attempt: { id: 'a1', status: 'failed' } })), { state: 'failed', at: 1, reason: 'The work failed.' })
})

test('what counts as evidence: executed or verified items of the current attempt only', () => {
  const work = open({ attempt: { id: 'a2', status: 'working' }, evidence: [executed('old', 'a1'), executed('now', 'a2'), said('words', 'a2'), { id: 'bare', attemptId: 'a2' }] })
  assert.deepEqual(provingEvidenceOf(work).map(item => item.id), ['now'])
  // A record from before attempts existed has no attempt to scope by.
  assert.deepEqual(provingEvidenceOf({ evidence: [executed('one'), executed('two')] }).map(item => item.id), ['one', 'two'])
  assert.deepEqual(provingEvidenceOf(undefined), [])
})

test('a ticket demands evidence when it has a required check or says what evidence it needs', () => {
  assert.equal(demandsEvidence(open()), false)
  assert.equal(demandsEvidence(open({ checks: [{ id: 'a', required: false }] })), false)
  assert.equal(demandsEvidence(open({ checks: [{ id: 'a', required: true }] })), true)
  assert.equal(demandsEvidence(open({ evidenceRequired: 'The test output' })), true)
  assert.equal(demandsEvidence(open({ evidenceRequired: '   ' })), false)
})

test('a ready report is built from the attempt’s evidence, and refused without any', () => {
  const withEvidence = open({ evidenceRequired: 'The test output', evidence: [executed('e1'), said('e2')] })
  assert.deepEqual(readyReportOf(withEvidence, 50), { state: 'ready', at: 50, evidenceIds: ['e1'] })
  // Nothing was executed and the ticket asks for evidence: refused.
  assert.equal(readyReportOf(open({ evidenceRequired: 'The test output', evidence: [said('e2')] }), 50), undefined)
  assert.equal(readyReportOf(open({ checks: [{ id: 'tests', required: true }] }), 50), undefined)
  // A ticket that asked for no evidence is accepted by a person: the report says so.
  assert.deepEqual(readyReportOf(open(), 50), { state: 'ready', at: 50, manual: true })
  assert.deepEqual(readyReportOf(open({ evidence: [executed('e1')] }), 50), { state: 'ready', at: 50, evidenceIds: ['e1'] })
})

test('the report a work closes with follows how it closed', () => {
  const evidence = [executed('e1')]
  // A verified close reads the same as a closed ticket that carries `verified: true`.
  assert.deepEqual(closeReportOf(open({ evidence }), { verification: { state: 'verified', evidenceIds: ['e1'] } }, 70), { state: 'ready', at: 70, evidenceIds: ['e1'], verified: true })
  assert.deepEqual(closeReportOf(open({ evidence }), {}, 70), { state: 'ready', at: 70, evidenceIds: ['e1'] })
  assert.deepEqual(closeReportOf(open(), {}, 70), { state: 'ready', at: 70, manual: true })
  // A verified close with nothing behind it, or a close with no evidence on a ticket
  // that asked for some, is not a ready.
  assert.deepEqual(closeReportOf(open(), { verification: { state: 'verified', evidenceIds: [] } }, 70), { state: 'blocked', at: 70, reason: READY_WITHOUT_EVIDENCE })
  assert.deepEqual(closeReportOf(open({ evidenceRequired: 'The test output' }), {}, 70), { state: 'blocked', at: 70, reason: READY_WITHOUT_EVIDENCE })
  assert.deepEqual(closeReportOf(open(), { verification: { state: 'needs-review', reason: 'Acceptance was not met after 2 reworks.' } }, 70), { state: 'blocked', at: 70, reason: 'Acceptance was not met after 2 reworks.' })
  assert.deepEqual(closeReportOf(open(), { failed: true, reason: 'model call failed (401)' }, 70), { state: 'failed', at: 70, reason: 'model call failed (401)' })
  assert.deepEqual(closeReportOf(open(), { stopped: true, reason: 'The worker turn was stopped.' }, 70), { state: 'dropped', at: 70, reason: 'The worker turn was stopped.', by: 'user' })
  assert.deepEqual(closeReportOf(open(), { stopped: true, reason: 'The harness restarted.', by: 'restart' }, 70), { state: 'dropped', at: 70, reason: 'The harness restarted.', by: 'restart' })
  // A dropped report says who dropped it and why.
  assert.deepEqual(closeReportOf(open(), { abandoned: true }, 70), { state: 'dropped', at: 70, reason: 'The user gave up waiting for this work.', by: 'user' })
  assert.deepEqual(closeReportOf(open(), { abandoned: true, abandonedReason: 'restart' }, 70), { state: 'dropped', at: 70, reason: 'The work did not complete before DeepSeek Harness restarted.', by: 'restart' })
  // A stopped or abandoned turn is never a ready, whatever its verification says.
  assert.equal(closeReportOf(open(), { abandoned: true, verification: { state: 'verified' } }, 70).state, 'dropped')
  assert.equal(closeReportOf(open(), { failed: true, verification: { state: 'verified' } }, 70).state, 'failed')
})

test('a closed ticket keeps the report it closed with', () => {
  const closed = { id: 'w1', status: 'closed', at: 70, report: { state: 'blocked', at: 70, reason: 'Acceptance was not met after 2 reworks.' } }
  assert.deepEqual(reportOf(closed), closed.report)
  assert.equal(reportOf(undefined), undefined)
  assert.equal(reportOf(null), undefined)
})

test('old states read as one of the six: open, need_input, paused, closed, cancelled', () => {
  // A work saved before this version has no report: its state alone decides.
  assert.equal(reportOf({ state: 'open', attempt: { id: 'a1', status: 'working' }, evidence: [] }).state, 'progress')
  assert.equal(reportOf({ state: 'open' }).state, 'progress')
  assert.equal(reportOf({ state: 'need_input', question: 'Which file?' }).state, 'waiting')
  assert.equal(reportOf({ state: 'paused', paused: { reason: 'idle_loop' } }).state, 'waiting')
  // A closed ticket: answered is ready for a person's review, cancelled is dropped.
  assert.deepEqual(reportOf({ status: 'closed', at: 70 }), { state: 'ready', at: 70, manual: true })
  assert.deepEqual(reportOf({ status: 'closed', at: 70, verified: true }), { state: 'ready', at: 70, verified: true })
  assert.deepEqual(reportOf({ status: 'cancelled', at: 70, reason: 'The user stopped it.' }), { state: 'dropped', at: 70, reason: 'The user stopped it.' })
  // Every old state lands in the six.
  for (const work of [{ state: 'open' }, { state: 'need_input' }, { state: 'paused' }, { status: 'closed' }, { status: 'cancelled' }]) {
    assert.ok(REPORT_STATES.includes(reportOf(work).state), `${JSON.stringify(work)} left the six`)
  }
})
