import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  DIRECT_CAP,
  canAddDirect,
  directCategoryEligible,
  directCheck,
  directCountOf,
  ownerOf,
  pyramidOf,
  routeOf,
  routeSummaryOf,
  stageStateOf,
  tierOf,
} from '../src/shared/left-column.js'

const bot = (id, extra = {}) => ({ id, name: id.toUpperCase(), createdAt: 1, ...extra })

// Anbot and two leads, with one professional Bot per layer of the pyramid.
function team(extra = {}) {
  return {
    mainBotIds: ['anbot', 'leadA', 'leadB'],
    bots: {
      anbot: bot('anbot', { role: 'communication' }),
      leadA: bot('leadA'),
      leadB: bot('leadB'),
      pA: bot('pA', { createdBy: 'leadA', managers: ['leadA'] }),
      pB: bot('pB', { createdBy: 'leadB', managers: ['leadB', 'leadA'] }),
      pDirect: bot('pDirect', { createdBy: 'anbot', managers: ['anbot'] }),
      pChain: bot('pChain', { createdBy: 'anbot', managers: ['anbot', 'leadA'] }),
      pUnassigned: bot('pUnassigned', { createdBy: 'leadA' }),
      pNoCreator: bot('pNoCreator', { createdBy: null }),
      ...extra,
    },
  }
}

test('the three tiers come from mainBotIds', () => {
  const roster = team()
  assert.equal(tierOf(roster, 'anbot'), 'anbot')
  assert.equal(tierOf(roster, 'leadA'), 'lead')
  assert.equal(tierOf(roster, 'pA'), 'professional')
  assert.equal(tierOf(roster, 'unknown'), undefined)
})

test('a professional Bot belongs to its first manager, else its creator, else Anbot', () => {
  const roster = team()
  assert.equal(ownerOf(roster, 'pA'), 'leadA')
  assert.equal(ownerOf(roster, 'pB'), 'leadB')
  assert.equal(ownerOf(roster, 'pUnassigned'), 'leadA')
  assert.equal(ownerOf(roster, 'pNoCreator'), 'anbot')
  assert.equal(ownerOf(roster, 'pDirect'), 'anbot')
  assert.equal(ownerOf(roster, 'leadA'), undefined)
})

test('the pyramid folds the professional Bots under their first manager', () => {
  const roster = team()
  const pyramid = pyramidOf(roster)
  assert.equal(pyramid.anbotId, 'anbot')
  assert.deepEqual(pyramid.leads.map(lead => lead.id), ['leadA', 'leadB'])
  assert.deepEqual(pyramid.leads[0].bots.map(b => b.id), ['pA'])
  assert.deepEqual(pyramid.leads[1].bots.map(b => b.id), ['pB'])
  // Anbot-direct: managers hold only Anbot; unassigned old data is listed there too.
  assert.deepEqual(pyramid.direct.map(b => b.id), ['pDirect', 'pChain', 'pUnassigned', 'pNoCreator'])
  assert.deepEqual(pyramid.unassigned.map(b => b.id), ['pUnassigned', 'pNoCreator'])
  // A lead and Anbot are never professional records.
  assert.equal(pyramid.leads.some(lead => lead.bots.some(b => b.id === 'anbot' || b.id === 'leadA' || b.id === 'leadB')), false)
})

test('the cap counts Anbot-direct and unassigned professional Bots, not a shared list', () => {
  // pDirect and two unassigned Bots: three. pChain lists Anbot second, so it is not direct.
  assert.equal(directCountOf(team()), 3)
  assert.equal(canAddDirect(team()), false)
  const below = team({
    pDirect: bot('pDirect', { managers: ['anbot'] }),
    pUnassigned: bot('pUnassigned', { createdBy: 'leadA', managers: ['leadA'] }),
    pNoCreator: bot('pNoCreator', { createdBy: null, managers: ['leadB'] }),
    pA: bot('pA', { managers: [] }),
  })
  assert.equal(directCountOf(below), 2)
  assert.equal(canAddDirect(below), true)
})

test('directCheck refuses at the cap or without a research or thinking category', () => {
  const atCap = team({
    pA: bot('pA', { managers: ['leadA'] }),
    pUnassigned: bot('pUnassigned', { createdBy: null }),
    pNoCreator: bot('pNoCreator', { createdBy: null }),
    pDirect: bot('pDirect', { createdBy: null }),
    // pB and pChain do not count toward the cap.
  })
  const belowCap = team({
    pA: bot('pA', { managers: ['leadA'] }),
    pUnassigned: bot('pUnassigned', { managers: ['leadA'] }),
    pNoCreator: bot('pNoCreator', { managers: ['leadB'] }),
    pDirect: bot('pDirect', { createdBy: null }),
  })
  assert.deepEqual(directCheck(belowCap, 'pA', { category: 'research' }), { ok: true })
  assert.deepEqual(directCheck(belowCap, 'pA', { category: 'thinking' }), { ok: true })
  const cap = directCheck(atCap, 'pA', { category: 'research' })
  assert.equal(cap.ok, false)
  assert.equal(cap.reason, 'cap')
  assert.equal(cap.code, 'bot/direct-cap')
  assert.equal(cap.message, `Anbot can lead at most ${DIRECT_CAP} professional Bots directly; this one would be one more. Give it to a lead instead.`)
  for (const category of [undefined, 'industry', 'product']) {
    const refused = directCheck(belowCap, 'pA', { category })
    assert.equal(refused.ok, false)
    assert.equal(refused.reason, 'category')
    assert.equal(refused.code, 'bot/direct-category')
  }
  assert.equal(DIRECT_CAP, 3)
  assert.equal(directCategoryEligible('research'), true)
  assert.equal(directCategoryEligible('thinking'), true)
  assert.equal(directCategoryEligible('industry'), false)
  assert.equal(directCategoryEligible(undefined), false)
})

// One stage per row of the table in docs/plans/2026-12-03-evolution-and-grades.md §10.3.
const goalWith = (stages, extra = {}) => ({ id: 'g1', title: 'Route', status: 'active', stages, ...extra })
const stage = (id, title, status, tasks = [], extra = {}) => ({ id, title, acceptance: `accept ${id}`, status, tasks, ...extra })
const task = (id, status, extra = {}) => ({ id, botId: `b-${id}`, task: `work ${id}`, status, ...extra })
const work = (taskId, state) => ({ id: `w-${taskId}`, state, goalTask: { taskId } })

test('a stage state follows only the facts of its stage', () => {
  const passed = goalWith([stage('s1', 'Done', 'passed', [task('t1', 'done', { evidence: [{ at: 1, summary: 'ok' }] })], { evidence: 'All checks passed.' })])
  assert.equal(stageStateOf(passed, 0), 'done')

  assert.equal(stageStateOf(goalWith([stage('s1', 'Later', 'pending', [task('t1', 'pending')])]), 0), 'pending')

  const working = goalWith([stage('s1', 'Now', 'active', [task('t1', 'working'), task('t2', 'pending')])])
  assert.equal(stageStateOf(working, 0), 'working')

  const reported = goalWith([stage('s1', 'Now', 'active', [task('t1', 'reported'), task('t2', 'reported')])])
  assert.equal(stageStateOf(reported, 0), 'acceptance')

  const reworked = goalWith([stage('s1', 'Now', 'active', [task('t1', 'reported'), task('t2', 'needs-review')])])
  assert.equal(stageStateOf(reworked, 0), 'stuck')

  const unstarted = goalWith([stage('s1', 'Now', 'active', [task('t1', 'pending'), task('t2', 'pending')])])
  assert.equal(stageStateOf(unstarted, 0), 'pending')
})

test('a work ticket or a waiting approval marks the stage stuck', () => {
  const active = goalWith([stage('s1', 'Now', 'active', [task('t1', 'working')])])
  const taskId = 'goal:g1:s1:t1'
  assert.equal(stageStateOf(active, 0, { works: [work(taskId, 'needs-review')] }), 'stuck')
  assert.equal(stageStateOf(active, 0, { works: { w: work(taskId, 'need_input') } }), 'stuck')
  assert.equal(stageStateOf(active, 0, { works: [work(taskId, 'open')] }), 'working')
  assert.equal(stageStateOf(active, 0, { works: [work('goal:g1:s2:t9', 'needs-review')] }), 'working')
  assert.equal(stageStateOf(active, 0, { approvals: [{ botId: 'b-t1', roomId: 'r1' }], roomId: 'r1' }), 'stuck')
  assert.equal(stageStateOf(active, 0, { approvals: [{ botId: 'b-t1', roomId: 'r2' }], roomId: 'r1' }), 'working')
  assert.equal(stageStateOf(active, 0, { approvals: [{ botId: 'b-other', roomId: 'r1' }], roomId: 'r1' }), 'working')
})

test('a roster may carry its Bots as the client list, not only the host map', () => {
  const bots = [bot('anbot'), bot('lead'), bot('p', { managers: ['lead'] })]
  const roster = { mainBotIds: ['anbot', 'lead'], bots }
  assert.equal(tierOf(roster, 'p'), 'professional')
  assert.equal(ownerOf(roster, 'p'), 'lead')
  assert.deepEqual(pyramidOf(roster).leads[0].bots.map(b => b.id), ['p'])
})

test('a route carries the Goal and its stages, with the last stage marked as the end', () => {
  const goal = goalWith([
    stage('s1', 'Done', 'passed', [task('t1', 'done', { evidence: [{ at: 1 }, { at: 2 }] })], { evidence: 'passed' }),
    stage('s2', 'Now', 'active', [task('t2', 'working')]),
    stage('s3', 'Later', 'pending', [task('t3', 'pending')]),
  ])
  const route = routeOf(goal)
  assert.equal(route.id, 'g1')
  assert.equal(route.title, 'Route')
  assert.equal(route.status, 'active')
  assert.equal(route.goal, goal)
  assert.deepEqual(route.stages.map(s => s.state), ['done', 'working', 'pending'])
  assert.deepEqual(route.stages.map(s => s.end), [false, false, true])
  assert.deepEqual(route.stages.map(s => s.evidenceCount), [2, 0, 0])
  assert.equal(route.stages[0].evidence, 'passed')
  assert.deepEqual(route.stages[1].tasks, [{ id: 't2', botId: 'b-t2', task: 'work t2', status: 'working' }])
})

test('the one-line summary counts paths, working stages and stuck stages', () => {
  const routes = [
    routeOf(goalWith([stage('s1', 'A', 'passed', [task('t1', 'done')]), stage('s2', 'B', 'active', [task('t2', 'working')])])),
    routeOf(goalWith([stage('s3', 'C', 'active', [task('t3', 'reported')]), stage('s4', 'D', 'pending', [task('t4', 'pending')])])),
  ]
  assert.deepEqual(routeSummaryOf(routes), { routes: 2, working: 1, stuck: 0 })
  const stuck = routes.concat(routeOf(goalWith([stage('s5', 'E', 'active', [task('t5', 'needs-review')])])))
  assert.deepEqual(routeSummaryOf(stuck), { routes: 3, working: 1, stuck: 1 })
  assert.deepEqual(routeSummaryOf([]), { routes: 0, working: 0, stuck: 0 })
})
