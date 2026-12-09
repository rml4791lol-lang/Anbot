// A 负责人 hands work on to a professional Bot and often cannot run a shell or present a file
// itself. The typed checks on its own ticket are met by what the professional Bot executed on
// the work handed down from it.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { startTicketHost, team } from './ticket-host.mjs'

const presented = (host, id, path, digest = 'sha256:brief') => host.emit(id, 'deliverables/presented', { files: [{ path, digest }] })
const CHECKS = [
  { id: 'brief-file', kind: 'artifact', path: '/w/reports/brief.md' },
  { id: 'brief-cites', kind: 'command', command: 'grep -Eq "来源|出处" reports/brief.md' },
]

async function chain(host) {
  host.turns.userTurn('anbot', 'research it')
  await host.tool('delegate_work', { to: 'Lead', goal: 'brief', checks: CHECKS }, 'anbot')
  host.turns.end('anbot', 'asked')
  host.turns.take('lead')
  await host.tool('delegate_work', { to: 'Writer', goal: 'brief', checks: CHECKS }, 'lead')
  host.turns.end('lead', 'asked writer')
  const idOf = (ref) => Object.entries(host.rt.state.works).find(([, w]) => w.ref === ref)?.[0]
  return { parent: idOf('W1'), child: idOf('W2') }
}

test('a 负责人\'s ticket is verified by the evidence its professional Bot left on the child work', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  const { parent, child } = await chain(host)
  assert.equal(host.rt.state.works[child].parent, parent)
  host.turns.take('writer')
  presented(host, 'writer', '/w/reports/brief.md')
  host.turns.run('writer', 'c1', 'bash', { command: 'grep -Eq "来源|出处" reports/brief.md' })
  host.turns.say('writer', 'Brief written.')
  host.turns.end('writer')
  await host.waitFor(() => Object.values(host.rt.state.closedWorks).some(w => w.ref === 'W2'))
  const closedChild = Object.values(host.rt.state.closedWorks).find(w => w.ref === 'W2')
  assert.equal(closedChild.verified, true)
  assert.equal(closedChild.parent, parent, 'the closed child keeps the work it was handed down from')

  const review = host.rt.reviewWorkAcceptance(parent)
  assert.equal(review.kind, 'verified', JSON.stringify(review.verification))
  assert.deepEqual(review.verification.checks.map(c => c.status), ['verified', 'verified'])
})

test('without anything handed down, a 负责人\'s ticket with typed checks is still not verified', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  const { parent } = await chain(host)
  const review = host.rt.reviewWorkAcceptance(parent)
  assert.notEqual(review.kind, 'verified')
})

const sentTo = (host, id) => host.agentOf(id).calls.filter(([kind]) => kind === 'followup' || kind === 'steer').map(([, m]) => JSON.stringify(m))

test('the 负责人 hands the verified child result back up: its reply closes its own ticket as verified', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  const { parent, child } = await chain(host)
  host.turns.take('writer')
  presented(host, 'writer', '/w/reports/brief.md')
  host.turns.run('writer', 'c1', 'bash', { command: 'grep -Eq "来源|出处" reports/brief.md' })
  host.turns.say('writer', 'Brief written.')
  host.turns.end('writer')
  await host.waitFor(() => Object.values(host.rt.state.closedWorks).some(w => w.ref === 'W2'))
  await host.waitFor(() => sentTo(host, 'lead').some(s => s.includes('Brief written')))
  host.turns.take('lead')
  host.turns.say('lead', '调研 delivered the brief; checks passed. Three conclusions...')
  host.turns.end('lead')
  await new Promise(r => setTimeout(r, 300))
  const closedParent = Object.values(host.rt.state.closedWorks).find(w => w.ref === 'W1')
  console.log('parent open?', host.rt.state.works[parent] !== undefined, 'closed', JSON.stringify(closedParent && { verified: closedParent.verified, status: closedParent.status }))
  console.log('to anbot', sentTo(host, 'anbot').map(s => s.slice(0, 300)))
})

test('the child reply tells the 负责人 that its own typed checks are met by the handed-back evidence', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  await chain(host)
  host.turns.take('writer')
  presented(host, 'writer', '/w/reports/brief.md')
  host.turns.run('writer', 'c1', 'bash', { command: 'grep -Eq "来源|出处" reports/brief.md' })
  host.turns.say('writer', 'Brief written.')
  host.turns.end('writer')
  await host.waitFor(() => sentTo(host, 'lead').some(s => s.includes('Brief written')))
  const reply = sentTo(host, 'lead').find(s => s.includes('Brief written'))
  assert.match(reply, /Acceptance of your own work #W1 is met/)
})

test('no such note when nothing handed down meets the checks', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  await chain(host)
  host.turns.take('writer')
  host.turns.say('writer', 'Brief written.')
  host.turns.end('writer')
  await new Promise(r => setTimeout(r, 400))
  assert.ok(!sentTo(host, 'lead').some(s => s.includes('Acceptance of your own work')))
})

async function verifiedChild(host) {
  host.turns.take('writer')
  presented(host, 'writer', '/w/reports/brief.md')
  host.turns.run('writer', 'c1', 'bash', { command: 'grep -Eq "来源|出处" reports/brief.md' })
  host.turns.say('writer', 'Brief written.')
  host.turns.end('writer')
  await host.waitFor(() => sentTo(host, 'lead').some(s => s.includes('Brief written')))
}

test('#W4 scenario: the 负责人 asks back instead of handing back; the verified child evidence hands its work back up, not paused', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  const { parent } = await chain(host)
  await verifiedChild(host)
  host.turns.take('lead')
  const asked = await host.tool('ask_back', { question: 'I am the Main Bot and have no shell or present; change the typed checks.' }, 'lead')
  host.turns.end('lead')
  await host.waitFor(() => host.rt.state.works[parent] === undefined)
  assert.match(String(asked), /already met by the executed evidence of the work handed down/)
  const closed = Object.values(host.rt.state.closedWorks).find(w => w.ref === 'W1')
  assert.equal(closed.status, 'closed')
  assert.equal(closed.verified, true)
  await host.waitFor(() => sentTo(host, 'anbot').some(s => s.includes('Brief written')))
  const up = sentTo(host, 'anbot').find(s => s.includes('Brief written'))
  assert.match(up, /Acceptance verified: 2\/2 checks/)
})

test('#W4 scenario, second round: the caller answered the ask_back without clearing the checks; the next ask_back still hands the result up', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  const { parent } = await chain(host)
  // First ask_back before anything came back from below: a normal question.
  host.turns.take('lead')
  const first = await host.tool('ask_back', { question: 'Which sources?' }, 'lead')
  host.turns.end('lead')
  assert.match(String(first), /Sent your question/)
  assert.equal(host.rt.state.works[parent].state, 'need_input')
  host.turns.take('anbot')
  await host.tool('answer_work', { answer: 'Use the manual.' }, 'anbot')
  host.turns.end('anbot')
  await verifiedChild(host)
  host.turns.take('lead')
  const second = await host.tool('ask_back', { question: 'Judged failed again; I cannot run the checks.' }, 'lead')
  host.turns.end('lead')
  await new Promise(r => setTimeout(r, 300))
  assert.match(String(second), /already met by the executed evidence of the work handed down/)
  assert.equal(host.rt.state.works[parent], undefined)
  assert.equal(Object.values(host.rt.state.closedWorks).find(w => w.ref === 'W1').verified, true)
})

test('an ask_back on a 负责人 work with nothing handed down is still a question', async (t) => {
  const host = await startTicketHost(t, { state: team() })
  const { parent } = await chain(host)
  host.turns.take('writer')
  host.turns.say('writer', 'Still looking.')
  host.turns.end('writer')
  await new Promise(r => setTimeout(r, 200))
  host.turns.take('lead')
  const asked = await host.tool('ask_back', { question: 'Change the checks.' }, 'lead')
  assert.match(String(asked), /Sent your question/)
  assert.equal(host.rt.state.works[parent].state, 'need_input')
})
