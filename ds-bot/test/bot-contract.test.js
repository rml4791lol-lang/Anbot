import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { normalizeSpec, normalizeSpecPatch, SPEC_FIELD_MAX, validateSpec } from '../src/host/bot-contract.js'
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
  const home = mkdtempSync(join(tmpdir(), 'ds-bot-contract-'))
  if (saved !== undefined) writeFileSync(join(home, 'state.json'), JSON.stringify(saved))
  const ctx = { logger: { warn() {} }, effect() {} }
  const rt = { ctx, home, statePath: join(home, 'state.json'), autoRoomName: () => 'Room', retitleRoom: async () => {}, warn() {} }
  installStore(rt)
  t.after(() => rmSync(home, { recursive: true, force: true, maxRetries: 5 }))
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

test('a contract keeps its known fields, drops unknown ones, and cuts text to the limit', () => {
  const long = 'x'.repeat(SPEC_FIELD_MAX + 200)
  const spec = normalizeSpec({ ...CONTRACT, tools: ['bash'], triggers: 'daily' })
  assert.deepEqual(Object.keys(spec).sort(), ['deliverables', 'dod', 'domain', 'escalation', 'inputs', 'notResponsible', 'stopRules'])
  assert.equal(spec.tools, undefined)
  assert.equal(spec.triggers, undefined)
  assert.equal(normalizeSpec({ domain: long }).domain.length, SPEC_FIELD_MAX)
  // One long value cannot swallow the rest of its field's budget: the field stops at the cap.
  const items = normalizeSpec({ dod: [long, 'second'] }).dod
  assert.equal(items.length, 1)
  assert.equal(items[0].length, SPEC_FIELD_MAX)
  assert.equal(normalizeSpec({ domain: '   Too   many\nspaces  ' }).domain, 'Too many spaces')
  assert.equal(normalizeSpec({ domain: [], notResponsible: '  ' }), undefined)
  assert.equal(normalizeSpec(null), undefined)
  assert.equal(normalizeSpec(undefined), undefined)
  assert.throws(() => normalizeSpec({ domain: { text: 'x' } }), { code: 'bot/invalid' })
  assert.throws(() => normalizeSpec({ domain: ['ok', 3] }), { code: 'bot/invalid' })
  assert.throws(() => normalizeSpec('domain'), { code: 'bot/invalid' })
})

test('a contract change writes only the fields it names, and clears the ones it empties', () => {
  assert.deepEqual(normalizeSpecPatch({ dod: ['Tests pass'] }), { dod: ['Tests pass'] })
  assert.deepEqual(normalizeSpecPatch({ dod: '' }), { dod: undefined })
  assert.equal(Object.hasOwn(normalizeSpecPatch({ dod: '' }), 'domain'), false)
  assert.deepEqual(Object.keys(normalizeSpecPatch(null)).length, 7)
  assert.ok(Object.values(normalizeSpecPatch(null)).every(value => value === undefined))
})

test('a damaged saved contract is dropped field by field instead of failing the load', () => {
  assert.deepEqual(validateSpec({ domain: 'Kept', dod: 7, notResponsible: ['Still here'] }), { domain: 'Kept', notResponsible: ['Still here'] })
  assert.equal(validateSpec('broken'), undefined)
  assert.equal(validateSpec({ dod: 7 }), undefined)
})

test('a saved contract survives a new host loading the same team', async (t) => {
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

test('a contract saved in an old team is cleaned up on load, and a broken one is dropped', async (t) => {
  const { rt } = store(t, team({ domain: 'Kept', tools: ['bash'], dod: '   ' }))
  await rt.load()
  assert.deepEqual(rt.state.bots.contract.spec, { domain: 'Kept' })
  const broken = store(t, team({ dod: 7 }))
  await broken.rt.load()
  assert.equal(broken.rt.state.bots.contract.spec, undefined)
})
