import assert from 'node:assert/strict'
import { removeHome } from './tmp-home.mjs'
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { normalizeSpec, normalizeSpecPatch, orderedSpec, sameSpec, SPEC_FIELD_MAX, validateSpec } from '../src/features/bot-spec/host/bot-contract.js'
import { install as installStore } from '../src/host/store.js'

// A saved team: one Bot without a contract (the old shape), one with a contract, and a
// second Bot for the permission case.
function team(spec) {
  return {
    version: 1,
    mainBotIds: ['chief'],
    bots: {
      chief: { id: 'chief', name: 'Chief', role: 'Chief of Staff', instructions: 'Run the team.' },
      old: { id: 'old', name: 'Old', role: 'Writer', instructions: 'Write.' },
      ...(spec === undefined ? {} : { contract: { id: 'contract', name: 'Backend', role: 'Backend', instructions: 'Ship the API.', spec } }),
    },
    rooms: {},
    sections: [],
    capabilities: { items: {} },
    prefs: {},
  }
}

// The store alone, enough to load and save a team.
function store(t, saved) {
  const home = mkdtempSync(join(tmpdir(), 'anbot-contract-'))
  if (saved !== undefined) writeFileSync(join(home, 'state.json'), JSON.stringify(saved))
  const ctx = { logger: { warn() {} }, effect() {} }
  const rt = { ctx, home, statePath: join(home, 'state.json'), autoRoomName: () => 'Room', retitleRoom: async () => {}, warn() {} }
  installStore(rt)
  t.after(() => removeHome(home))
  return { rt, home }
}

const CONTRACT = {
  domain: 'Code migrations',
  notResponsible: ['Frontend work', 'Release notes'],
  inputs: ['The repository', 'The failing logs'],
  deliverables: 'A focused diff and the test results.',
  dod: ['The focused tests pass', 'The diff touches only the named files'],
  escalation: 'A production key is needed.',
  stopRules: ['The same command fails twice'],
}

test('a contract keeps its known fields in a fixed order, and drops unknown ones', () => {
  const spec = normalizeSpec({ ...CONTRACT, tools: ['bash'], triggers: 'daily' })
  assert.deepEqual(Object.keys(spec), ['domain', 'notResponsible', 'inputs', 'deliverables', 'dod', 'escalation', 'stopRules'])
  assert.equal(spec.tools, undefined)
  assert.equal(spec.triggers, undefined)
  assert.equal(normalizeSpec({ domain: '   Too   many\nspaces  ' }).domain, 'Too many spaces')
  assert.equal(normalizeSpec({ domain: [], notResponsible: '  ' }), undefined)
  assert.equal(normalizeSpec(null), undefined)
  assert.equal(normalizeSpec(undefined), undefined)
  assert.throws(() => normalizeSpec({ domain: { text: 'x' } }), { code: 'bot/invalid' })
  assert.throws(() => normalizeSpec({ domain: ['ok', 3] }), { code: 'bot/invalid' })
  assert.throws(() => normalizeSpec('domain'), { code: 'bot/invalid' })
})

test('a contract over its limits is refused, not cut', () => {
  assert.throws(() => normalizeSpec({ domain: 'x'.repeat(SPEC_FIELD_MAX + 1) }), { code: 'bot/invalid' })
  assert.throws(() => normalizeSpec({ dod: Array.from({ length: 13 }, () => 'x') }), { code: 'bot/invalid' })
  assert.equal(normalizeSpec({ domain: 'x'.repeat(SPEC_FIELD_MAX) }).domain.length, SPEC_FIELD_MAX)
  // Lines may be split differently as long as the field stays within the limit.
  assert.deepEqual(normalizeSpec({ dod: ['a', 'b'] }).dod, ['a', 'b'])
  // A saved team is cleaned instead of refused: over-long text is cut on load.
  assert.equal(validateSpec({ domain: 'x'.repeat(SPEC_FIELD_MAX + 50) }).domain.length, SPEC_FIELD_MAX)
})

test('a contract change writes only the fields it names, and clears the ones it empties', () => {
  assert.deepEqual(normalizeSpecPatch({ dod: ['Tests pass'] }), { dod: ['Tests pass'] })
  assert.deepEqual(normalizeSpecPatch({ dod: '' }), { dod: undefined })
  assert.equal(Object.hasOwn(normalizeSpecPatch({ dod: '' }), 'domain'), false)
  assert.deepEqual(Object.keys(normalizeSpecPatch(null)).length, 7)
  assert.ok(Object.values(normalizeSpecPatch(null)).every(value => value === undefined))
  assert.throws(() => normalizeSpecPatch({ dod: Array.from({ length: 13 }, () => 'x') }), { code: 'bot/invalid' })
})

test('a damaged saved contract is dropped field by field instead of failing the load', () => {
  assert.deepEqual(validateSpec({ domain: 'Kept', dod: 7, notResponsible: ['Still here'] }), { domain: 'Kept', notResponsible: ['Still here'] })
  assert.equal(validateSpec('broken'), undefined)
  assert.equal(validateSpec({ dod: 7 }), undefined)
})

test('a field this version does not know is kept on load and saved back', async (t) => {
  const { rt, home } = store(t, team({ domain: 'Kept', tools: ['bash'] }))
  await rt.load()
  assert.deepEqual(rt.state.bots.contract.spec, { domain: 'Kept', tools: ['bash'] })
  await rt.save()
  const written = JSON.parse(readFileSync(join(home, 'state.json'), 'utf8')).bots.contract.spec
  assert.deepEqual(written, { domain: 'Kept', tools: ['bash'] })
})

test('the saved order of a contract is fixed, so a reload never reads it as a change', () => {
  const shuffled = { dod: ['d'], domain: 'a', stopRules: 's' }
  assert.deepEqual(Object.keys(orderedSpec(shuffled)), ['domain', 'dod', 'stopRules'])
  // Fields this version knows nothing about follow, in their own order.
  assert.deepEqual(Object.keys(orderedSpec({ tools: ['bash'], dod: ['d'], domain: 'a' })), ['domain', 'dod', 'tools'])
  assert.equal(sameSpec({ dod: ['d'], domain: 'a' }, { domain: 'a', dod: ['d'] }), true)
  assert.equal(sameSpec({ domain: 'a' }, { domain: 'b' }), false)
  assert.equal(sameSpec(undefined, undefined), true)
})

test('a saved contract survives a new host loading the same team, without a rewrite', async (t) => {
  const first = store(t, team(normalizeSpec(CONTRACT)))
  await first.rt.load()
  first.rt.state.bots.contract.spec = normalizeSpec({ ...CONTRACT, domain: 'Kept after save' })
  await first.rt.save()
  const written = JSON.parse(readFileSync(join(first.home, 'state.json'), 'utf8')).bots.contract.spec
  assert.equal(written.domain, 'Kept after save')

  const second = store(t, JSON.parse(readFileSync(join(first.home, 'state.json'), 'utf8')))
  await second.rt.load()
  assert.deepEqual(second.rt.state.bots.contract.spec, normalizeSpec({ ...CONTRACT, domain: 'Kept after save' }))
  assert.equal(second.rt.state.bots.old.spec, undefined)
})

test('loading a team whose contract is already clean writes nothing', async (t) => {
  // A team this host wrote itself: the first load fills in every default field, and the
  // second must find nothing to do — a contract whose keys were saved in another order
  // is the one thing that could still read as a change, and it must not.
  const first = store(t, team(undefined))
  await first.rt.load()
  first.rt.state.bots.contract = { id: 'contract', name: 'Backend', role: 'Backend', capabilities: [], packs: [], capability: 'bot', agentPreset: 'anbot-bot', spec: { dod: ['b'], domain: 'a', stopRules: 's' } }
  await first.rt.save()
  const saved = JSON.parse(readFileSync(join(first.home, 'state.json'), 'utf8'))
  assert.equal(saved.bots.contract.spec.domain, 'a')

  const second = store(t, saved)
  const before = statSync(join(second.home, 'state.json')).mtimeMs
  await second.rt.load()
  await new Promise(resolve => setTimeout(resolve, 30))
  assert.equal(statSync(join(second.home, 'state.json')).mtimeMs, before)
  assert.equal(second.rt.state.revision, saved.revision)
  assert.deepEqual(second.rt.state.bots.contract.spec, { domain: 'a', dod: ['b'], stopRules: 's' })
})

test('a contract saved in an old team is cleaned up on load, and a broken one is dropped', async (t) => {
  const { rt } = store(t, team({ domain: 'Kept', dod: '   ' }))
  await rt.load()
  assert.deepEqual(rt.state.bots.contract.spec, { domain: 'Kept' })
  const broken = store(t, team({ dod: 7 }))
  await broken.rt.load()
  assert.equal(broken.rt.state.bots.contract.spec, undefined)
})
