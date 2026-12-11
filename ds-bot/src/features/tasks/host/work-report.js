// The six-state report of a work ticket (ADR-018): progress, waiting, ready, blocked,
// failed, dropped. A report is not a second store: it is read off the facts the host
// already keeps on a work, so a work saved before reports existed reads the same way as
// a new one. `ready` is the one state with a rule of its own: it needs executed evidence,
// and what a Bot only said is no evidence.
import { headOf } from '../../../host/text.js'

export const REPORT_STATES = Object.freeze(['progress', 'waiting', 'ready', 'blocked', 'failed', 'dropped'])

// Why a verified work with nothing behind the verification waits instead of being ready.
export const READY_WITHOUT_EVIDENCE = 'A ready report needs executed evidence, and this attempt left none.'

// How many evidence rows a view carries next to a report.
export const REPORT_EVIDENCE_MAX = 8
const REPORT_EVIDENCE_SUMMARY_MAX = 200

const text = value => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined)
const list = value => (Array.isArray(value) ? value : [])
// When the report's fact happened: the stored time of that fact, else the work's own
// start. A record from before times existed carries no `at` rather than a made-up one.
const atOf = (work, ...candidates) => {
  for (const value of candidates) if (Number.isInteger(value)) return value
  return Number.isInteger(work?.at) ? work.at : undefined
}
const atField = at => (at === undefined ? {} : { at })

// What can carry a ready report: a command a tool ran, an artifact or a diff, left in
// the current attempt. A record from before attempts existed has no attempt to scope by.
export const provingEvidenceOf = (work) => {
  const attemptId = work?.attempt?.id
  return list(work?.evidence).filter(item => (item?.state === 'executed' || item?.kind === 'verified')
    && (attemptId === undefined || item.attemptId === attemptId))
}

// A ticket demands evidence when it has a required typed check, or says in words what
// evidence the receiver must leave.
export const demandsEvidence = work => list(work?.checks).some(check => check?.required !== false)
  || text(work?.evidenceRequired) !== undefined

// The report of an open work, or of a closed ticket. A closed ticket keeps the report it
// closed with; one closed before reports existed is read off its status.
export function reportOf(work) {
  if (work === null || typeof work !== 'object') return undefined
  if (REPORT_STATES.includes(work.report?.state)) return work.report
  const evidenceIds = provingEvidenceOf(work).map(item => item.id)
  const kept = evidenceIds.length === 0 ? {} : { evidenceIds }
  if (work.status === 'cancelled') return { state: 'dropped', at: work.at, ...(text(work.reason) === undefined ? {} : { reason: text(work.reason) }) }
  // Answered and closed: a person's review unless a typed check verified it.
  if (work.status !== undefined) return { state: 'ready', at: work.at, ...(work.verified === true ? { verified: true } : { manual: true }) }
  const state = work.state ?? 'open'
  if (state === 'need_input') return { state: 'waiting', ...atField(atOf(work, work.questionAt)), reason: text(work.question) ?? 'Waiting for the Bot that assigned this work to answer.', ...kept }
  if (state === 'paused') return { state: 'waiting', ...atField(atOf(work, work.paused?.at, work.questionAt)), reason: text(work.paused?.reason) ?? 'Waiting for the user to continue this work.', ...kept }
  const status = work.attempt?.status
  if (status === 'failed') return { state: 'failed', ...atField(atOf(work, work.failure?.at, work.attempt?.updatedAt)), reason: text(work.failure?.message) ?? text(work.failure) ?? 'The work failed.', ...kept }
  // Acceptance that ran out of reworks, a stalled attempt, a wait a restart left
  // unmatched, or a record whose state itself says the review is needed: the work goes
  // no further until the layer above looks at it.
  const recovery = list(work.recovery).findLast(item => item?.kind === 'needs-review')
  if (state === 'needs-review' || work.verification?.state === 'needs-review' || status === 'needs-review' || status === 'stalled' || recovery !== undefined) {
    return { state: 'blocked', ...atField(atOf(work, work.verification?.at, work.checkpoint?.at, recovery?.at)), reason: text(work.verification?.reason) ?? text(work.checkpoint?.summary) ?? text(recovery?.summary) ?? 'The acceptance needs a review.', ...kept }
  }
  if (work.verification?.state === 'verified') {
    const at = atField(atOf(work, work.verification?.verifiedAt, work.checkpoint?.at))
    return evidenceIds.length === 0 ? { state: 'waiting', ...at, reason: READY_WITHOUT_EVIDENCE } : { state: 'ready', ...at, evidenceIds }
  }
  return { state: 'progress', ...atField(atOf(work, work.checkpoint?.at)), ...(text(work.checkpoint?.summary) === undefined ? {} : { summary: text(work.checkpoint.summary) }), ...kept }
}

// The ready report for what the attempt left, or undefined when the ticket demands
// evidence and the attempt left none. A ticket that asked for no evidence is accepted by
// a person, and the report says so.
export function readyReportOf(work, now = Date.now()) {
  const evidenceIds = provingEvidenceOf(work).map(item => item.id)
  if (evidenceIds.length === 0 && demandsEvidence(work)) return undefined
  return { state: 'ready', at: now, ...(evidenceIds.length === 0 ? { manual: true } : { evidenceIds }) }
}

// The report a work closes with. `extra` says how it closed: `abandoned` (the wait was
// given up), `failed` or `stopped` (the worker's turn), else the verification it carries.
export function closeReportOf(work, extra = {}, now = Date.now()) {
  const kept = readyReportOf(work, now)
  const evidence = kept?.evidenceIds
  const withEvidence = report => (evidence === undefined ? report : { ...report, evidence })
  if (extra.abandoned === true) {
    // Who gave the wait up: the user, a restart, or the target Bot being deleted.
    const by = text(extra.abandonedReason) ?? 'user'
    const reason = by === 'restart'
      ? 'The work did not complete before DeepSeek Harness restarted.'
      : by === 'gone' ? 'The Bot this work was handed to is no longer on the team.' : 'The user gave up waiting for this work.'
    return withEvidence({ state: 'dropped', at: now, reason, by })
  }
  if (extra.failed === true) return withEvidence({ state: 'failed', at: now, reason: text(extra.reason) ?? 'The worker turn failed before it could finish.' })
  if (extra.stopped === true) return withEvidence({ state: 'dropped', at: now, reason: text(extra.reason) ?? 'The worker turn was stopped before it could finish.', by: text(extra.by) ?? 'user' })
  const verification = extra.verification ?? work?.verification
  if (verification?.state === 'needs-review') return withEvidence({ state: 'blocked', at: now, reason: text(verification.reason) ?? 'The acceptance was not met.' })
  // Verified with nothing behind it, or a close that brought no evidence to a ticket
  // that asked for some: not a ready.
  if (kept === undefined || (verification?.state === 'verified' && evidence === undefined)) {
    return withEvidence({ state: 'blocked', at: now, reason: READY_WITHOUT_EVIDENCE })
  }
  return verification?.state === 'verified' ? { ...kept, verified: true } : kept
}

// The evidence a view lists under a report: the newest of the attempt, newest first,
// each with its first line only.
export function evidenceRowsOf(work) {
  return provingEvidenceOf(work).slice(-REPORT_EVIDENCE_MAX).reverse().map(item => ({
    id: item.id,
    at: typeof item?.at === 'number' ? item.at : null,
    summary: headOf(String(item.summary ?? '').split('\n')[0].trim(), REPORT_EVIDENCE_SUMMARY_MAX),
    source: item.source,
  }))
}
