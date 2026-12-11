// A lead's acceptance check names a file the receiver presents, and the lead can be wrong about
// the receiver's folder or spelling. The host must not turn that into a cancelled work and a
// second dispatch: a relative path is anchored at dispatch, and a wrong check is corrected in place.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import { startTicketHost, team, textOf } from './ticket-host.mjs'

const GOAL = 'Write the brief'
const openTicket = (host) => Object.entries(host.rt.state.works).find(([, work]) => work.from === 'lead' && work.to === 'writer')
const closedTicket = (host, id) => host.rt.state.closedWorks[id]
async function handDown(host, fields = {}) {
  host.turns.userTurn('lead', 'have Writer write it')
  await host.tool('delegate_work', { to: 'Writer', goal: GOAL, ...fields }, 'lead')
  host.turns.end('lead', 'asked Writer')
  return openTicket(host)[0]
}

const BRIEF = 'reports/brief.md'
// The lead hands Writer a ticket whose artifact check is relative, as a lead naturally writes it.
const presented = (host, path, digest = 'sha256:brief') => host.emit('writer', 'deliverables/presented', { files: [{ path, digest }] })

test('a relative artifact path is made absolute at dispatch, so the file the receiver presents is accepted without a redispatch', async (t) => {
  const host = await startTicketHost(t, { state: team({ workspaceId: 'w1' }) })
  const workId = await handDown(host, { checks: [{ id: 'brief', kind: 'artifact', path: BRIEF }] })
  const work = host.rt.state.works[workId]
  const declared = host.rt.workDirOf({ botId: 'writer' }) ?? host.rt.teamFolder() ?? host.rt.defaultTeamFolder()
  // The host anchors at the folder as the file system resolves it, so that is where the path must be.
  const folder = await (host.rt.realBeyond?.(declared) ?? declared)
  assert.ok(work.checks[0].path.startsWith('/') || /^[A-Za-z]:/.test(work.checks[0].path), work.checks[0].path)
  assert.ok(work.checks[0].path.endsWith(join('reports', 'brief.md')), work.checks[0].path)
  assert.ok(work.checks[0].path.startsWith(folder), `${work.checks[0].path} is not in ${folder}`)
  // The receiver reads the same absolute path in its request.
  const sent = textOf(host.agentOf('writer').calls.findLast(([kind]) => kind === 'followup' || kind === 'steer')[1].content)
  assert.ok(sent.includes(`brief artifact: ${work.checks[0].path}`), sent)

  host.turns.take('writer')
  presented(host, work.checks[0].path)
  host.turns.end('writer')
  await host.waitFor(() => host.rt.state.works[workId] === undefined)
  const closed = closedTicket(host, workId)
  assert.deepEqual([closed.status, closed.verified, closed.report.state], ['closed', true, 'ready'])
  assert.equal(closed.reworkCount ?? 0, 0)
})

test('a relative artifact path in an old work still accepts the receiver\'s absolute file', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  const workId = await handDown(host)
  // A work opened before paths were made absolute: its check is still the relative spelling.
  host.rt.state.works[workId].checks = [{ id: 'brief', kind: 'artifact', path: BRIEF }]
  host.turns.take('writer')
  presented(host, '/somewhere/real/reports/brief.md')
  host.turns.end('writer')
  await host.waitFor(() => host.rt.state.works[workId] === undefined)
  assert.equal(closedTicket(host, workId).verified, true)
})

test('answer_work corrects a wrong acceptance check in place: no cancel, no new work, the evidence already left counts', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  const workId = await handDown(host, { checks: [{ id: 'brief', kind: 'artifact', path: '/nowhere/else/brief.md' }] })
  const ref = host.rt.state.works[workId].ref
  host.turns.take('writer')
  presented(host, '/real/place/reports/brief.md')
  host.turns.end('writer')
  await host.waitFor(() => host.rt.state.works[workId].reworkCount === 1)
  // The receiver says the check itself cannot be met.
  host.turns.take('writer')
  await host.tool('ask_back', { question: 'The check names /nowhere/else/brief.md; the file is at /real/place/reports/brief.md.' }, 'writer')
  assert.equal(host.rt.state.works[workId].state, 'need_input')
  const worksBefore = Object.keys(host.rt.state.works).length

  host.turns.take('lead')
  const answer = await host.tool('answer_work', {
    answer: 'Use the real path.',
    checks: [{ id: 'brief', kind: 'artifact', path: '/real/place/reports/brief.md' }],
  }, 'lead')
  assert.match(answer, /corrected in place \(the work was not cancelled\); the evidence it already left satisfies/)
  const work = host.rt.state.works[workId]
  // The same work, still open, with the new declaration and a fresh rework budget.
  assert.equal(work.ref, ref)
  assert.equal(work.checks[0].path, '/real/place/reports/brief.md')
  assert.equal(work.reworkCount, 0)
  assert.equal(work.amended.length, 1)
  assert.equal(Object.keys(host.rt.state.works).length, worksBefore)
  assert.equal(host.rt.state.closedWorks[workId], undefined, 'the work was cancelled')
  // The receiver is told the corrected check in the answer it resumes on.
  const resumed = textOf(host.agentOf('writer').calls.findLast(([kind]) => kind === 'followup' || kind === 'steer')[1].content)
  assert.match(resumed, /Acceptance corrected by Lead[\s\S]*brief artifact: \/real\/place\/reports\/brief\.md/)

  host.turns.take('writer')
  host.turns.say('writer', 'Done, same file.')
  host.turns.end('writer')
  await host.waitFor(() => host.rt.state.works[workId] === undefined)
  const closed = closedTicket(host, workId)
  assert.deepEqual([closed.status, closed.verified, closed.report.state], ['closed', true, 'ready'])
})

test('answer_work with a correction that is not a valid check changes nothing', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  const workId = await handDown(host, { checks: [{ id: 'brief', kind: 'artifact', path: '/nowhere/brief.md' }] })
  host.turns.take('writer')
  await host.tool('ask_back', { question: 'Cannot meet the check.' }, 'writer')
  host.turns.take('lead')
  const refused = await host.tool('answer_work', { answer: 'Fix it.', checks: [{ id: 'x', kind: 'artifact' }] }, 'lead')
  assert.match(refused, /needs path/)
  const work = host.rt.state.works[workId]
  assert.equal(work.checks[0].path, '/nowhere/brief.md')
  assert.equal(work.state, 'need_input')
})

test('answer_work with checks: [] clears the typed checks in place and records the clearing', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  const workId = await handDown(host, { checks: [{ id: 'brief', kind: 'artifact', path: '/nowhere/brief.md' }] })
  host.turns.take('writer')
  await host.tool('ask_back', { question: 'I cannot present files; drop the typed check.' }, 'writer')
  host.turns.take('lead')
  const answer = await host.tool('answer_work', { answer: 'Drop the typed check; report in words.', checks: [], acceptance: 'Report the result in words.' }, 'lead')
  assert.match(answer, /corrected in place/)
  const work = host.rt.state.works[workId]
  assert.deepEqual(work.checks, [])
  assert.equal(work.amended.length, 1)
  assert.equal(work.amended[0].cleared, true)
  assert.deepEqual(work.amended[0].checks, [])
  assert.equal(work.acceptance, 'Report the result in words.')

  host.turns.take('writer')
  host.turns.say('writer', 'Done, here is the result in words.')
  host.turns.end('writer')
  await host.waitFor(() => host.rt.state.works[workId] === undefined)
  assert.equal(closedTicket(host, workId).status, 'closed')
})

test('answer_work without checks leaves the typed checks as they are', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  const workId = await handDown(host, { checks: [{ id: 'brief', kind: 'artifact', path: '/nowhere/brief.md' }] })
  host.turns.take('writer')
  await host.tool('ask_back', { question: 'Which file?' }, 'writer')
  host.turns.take('lead')
  await host.tool('answer_work', { answer: 'The same one.' }, 'lead')
  assert.equal(host.rt.state.works[workId].checks.length, 1)
})
