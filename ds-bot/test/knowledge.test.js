import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRuntime } from '../index.js'
import { createFileShelf } from '../src/host/knowledge/store.js'
import { fakeContext } from './fake-ctx.js'
import { removeHome } from './tmp-home.mjs'

const TEAM = {
  version: 1,
  mainBotIds: ['m1'],
  bots: { m1: { id: 'm1', sessionId: 'm1', name: 'Anbot', role: '', instructions: '', createdAt: 1 } },
  rooms: {},
  exchanges: [],
  exchangeTurns: {},
  questions: {},
}

function setup(team = TEAM) {
  const home = mkdtempSync(join(tmpdir(), 'dsb-knowledge-'))
  writeFileSync(join(home, 'state.json'), JSON.stringify(team))
  const ctx = fakeContext()
  const register = ctx.connection.fetch.register
  ctx.connection.fetch.register = (route) => { ctx.route = route; return register(route) }
  const rt = createRuntime(ctx, { home })
  const call = async (endpoint, payload) => (await ctx.route.fetch(new Request('http://localhost/api/bot', { method: 'POST', body: JSON.stringify({ endpoint, payload }) }))).json()
  return { ctx, home, call, rt }
}

// A second device's copy of a record: the same file, then edited through its own
// shelf with a clock after the first shelf's.
function copyRecord(home, peerDir, id) {
  const text = readFileSync(join(home, 'knowledge', 'records', `${id}.md`), 'utf8')
  mkdirSync(join(peerDir, 'records'), { recursive: true })
  writeFileSync(join(peerDir, 'records', `${id}.md`), text)
}

function peerShelf(peerDir, at) {
  return createFileShelf({ dir: peerDir, now: () => at })
}

test('the four kinds write, read and list by scope and kind', async (t) => {
  const { ctx, home, call } = setup()
  t.after(async () => { await ctx.dispose(); removeHome(home) })
  const project = join(home, 'project-folder')
  const written = {}
  for (const kind of ['memory', 'glossary', 'knowledge', 'document']) {
    const answer = await call('knowledge-write', { scope: 'anbot', kind, title: `${kind} title`, body: `${kind} body` })
    assert.equal(answer.ok, true, JSON.stringify(answer))
    written[kind] = answer.value.record
    assert.match(written[kind].id, /^kn_/)
    // The file is one record with the stable id, kind and timestamp in its header.
    const file = readFileSync(join(home, 'knowledge', 'records', `${written[kind].id}.md`), 'utf8')
    assert.match(file, new RegExp(`id: ${written[kind].id}`))
    assert.match(file, new RegExp(`kind: ${kind}`))
    assert.match(file, /updatedAt: \d+/)
    assert.equal(file.includes(`${kind} body`), true)
  }
  const projectAnswer = await call('knowledge-write', {
    scope: `project:${project}`, kind: 'knowledge', title: 'Project note', body: 'project body',
  })
  assert.equal(projectAnswer.ok, true, JSON.stringify(projectAnswer))

  const all = await call('knowledge-list', { scope: 'anbot' })
  assert.deepEqual(all.value.records.map(record => record.kind).sort(), ['document', 'glossary', 'knowledge', 'memory'])
  assert.deepEqual(Object.keys(all.value.records[0]).sort(), ['createdAt', 'id', 'kind', 'scope', 'title', 'updatedAt'])
  const onlyMemory = await call('knowledge-list', { scope: 'anbot', kind: 'memory' })
  assert.deepEqual(onlyMemory.value.records.map(record => record.id), [written.memory.id])
  const projectList = await call('knowledge-list', { scope: `project:${project}` })
  assert.deepEqual(projectList.value.records.map(record => record.title), ['Project note'])
  for (const kind of Object.keys(written)) {
    const read = await call('knowledge-read', { id: written[kind].id })
    assert.equal(read.value.record.body, `${kind} body`)
  }
  assert.equal((await call('knowledge-read', { id: 'kn_unknown' })).error.code, 'bot/not-found')
})

test('a record body is kept exactly, including its newlines', async (t) => {
  const { ctx, home, call } = setup()
  t.after(async () => { await ctx.dispose(); removeHome(home) })
  const written = (await call('knowledge-write', { scope: 'anbot', kind: 'document', title: 'Exact', body: 'line\nsecond line' })).value.record
  assert.equal((await call('knowledge-read', { id: written.id })).value.record.body, 'line\nsecond line')
})

test('the index is only the directory, so a rescan lists the same and picks up a file', async (t) => {
  const { ctx, home, call, rt } = setup()
  t.after(async () => { await ctx.dispose(); removeHome(home) })
  await call('knowledge-write', { scope: 'anbot', kind: 'memory', title: 'First', body: 'first body' })
  const listed = (await call('knowledge-list', { scope: 'anbot' })).value
  // Another writer puts a record on disk behind this host's index.
  const direct = createFileShelf({ dir: join(home, 'knowledge'), now: () => 5_000 })
  const second = await direct.write({ scope: 'anbot', kind: 'glossary', title: 'Second', body: 'second body' })
  assert.equal((await call('knowledge-list', { scope: 'anbot' })).value.records.length, 1)
  await rt.knowledgeReindex()
  const rebuilt = (await call('knowledge-list', { scope: 'anbot' })).value
  assert.equal(rebuilt.records.length, 2)
  assert.deepEqual(
    rebuilt.records.map(record => record.id).sort(),
    [...listed.records.map(record => record.id), second.id].sort(),
  )
})

test('a merge keeps one copy of an id and puts both sides of a changed field in a conflict file', async (t) => {
  const { ctx, home, call } = setup()
  t.after(async () => { await ctx.dispose(); removeHome(home) })
  const original = (await call('knowledge-write', { scope: 'anbot', kind: 'memory', title: 'Shared', body: 'original body' })).value.record
  const peerDir = join(home, 'peer-shelf')
  copyRecord(home, peerDir, original.id)
  const peer = peerShelf(peerDir, 9_999_999_999_999)

  assert.equal((await call('knowledge-write', { id: original.id, body: 'main edited' })).ok, true)
  assert.equal((await peer.write({ id: original.id, body: 'peer edited' })).body, 'peer edited')

  const merged = await call('knowledge-merge', { otherShelfPath: peerDir })
  assert.equal(merged.ok, true, JSON.stringify(merged))
  const { added, updated, removed, conflicts, records } = merged.value
  assert.deepEqual(added, [])
  assert.deepEqual(removed, [])
  assert.deepEqual(updated, [original.id])
  assert.equal(records, 1)
  assert.equal(conflicts.length, 1)
  assert.deepEqual(conflicts[0].fields, ['body'])
  const conflict = readFileSync(join(home, 'knowledge', 'conflicts', `${original.id}.md`), 'utf8')
  assert.equal(conflict.includes('main edited'), true)
  assert.equal(conflict.includes('peer edited'), true)

  const listed = (await call('knowledge-list', { scope: 'anbot' })).value.records
  assert.deepEqual(listed.map(record => record.id), [original.id])
  const read = (await call('knowledge-read', { id: original.id })).value.record
  assert.equal(['main edited', 'peer edited'].includes(read.body), true)
  // Merging again keeps the same single record.
  const again = await call('knowledge-merge', { otherShelfPath: peerDir })
  assert.equal(again.ok, true, JSON.stringify(again))
  assert.equal(again.value.records, 1)
})

test('different fields merged from two copies both survive without a conflict', async (t) => {
  const { ctx, home, call } = setup()
  t.after(async () => { await ctx.dispose(); removeHome(home) })
  const original = (await call('knowledge-write', { scope: 'anbot', kind: 'knowledge', title: 'Original title', body: 'original body' })).value.record
  const peerDir = join(home, 'peer-shelf')
  copyRecord(home, peerDir, original.id)
  const peer = peerShelf(peerDir, 9_999_999_999_999)
  await call('knowledge-write', { id: original.id, title: 'Main title' })
  await peer.write({ id: original.id, body: 'peer body' })
  const merged = await call('knowledge-merge', { otherShelfPath: peerDir })
  assert.equal(merged.ok, true, JSON.stringify(merged))
  assert.equal(merged.value.conflicts.length, 0)
  const read = (await call('knowledge-read', { id: original.id })).value.record
  assert.equal(read.title, 'Main title')
  assert.equal(read.body, 'peer body')
})

test('a delete on one copy is a tombstone and the merge does not bring the record back', async (t) => {
  const { ctx, home, call } = setup()
  t.after(async () => { await ctx.dispose(); removeHome(home) })
  const original = (await call('knowledge-write', { scope: 'anbot', kind: 'document', title: 'Removed', body: 'gone' })).value.record
  const peerDir = join(home, 'peer-shelf')
  copyRecord(home, peerDir, original.id)
  assert.equal((await call('knowledge-remove', { id: original.id })).value.removed, true)
  assert.equal(existsSync(join(home, 'knowledge', 'tombstones', original.id)), true)
  const merged = await call('knowledge-merge', { otherShelfPath: peerDir })
  assert.equal(merged.ok, true, JSON.stringify(merged))
  assert.deepEqual(merged.value.removed, [original.id])
  assert.equal(merged.value.records, 0)
  assert.equal(merged.value.tombstones, 1)
  assert.equal((await call('knowledge-list', { scope: 'anbot' })).value.records.length, 0)
  // The other copy still has its file; only this shelf's merge result decides.
  assert.equal(existsSync(join(peerDir, 'records', `${original.id}.md`)), true)
})

test('merge refuses a shelf outside the Anbot data directory', async (t) => {
  const { ctx, home, call } = setup()
  const outside = mkdtempSync(join(tmpdir(), 'dsb-knowledge-outside-'))
  t.after(async () => { await ctx.dispose(); removeHome(home); removeHome(outside) })
  await call('knowledge-write', { scope: 'anbot', kind: 'memory', title: 'Mine', body: 'mine' })
  const refused = await call('knowledge-merge', { otherShelfPath: outside })
  assert.equal(refused.ok, false)
  assert.equal(refused.error.code, 'bot/invalid')
  assert.match(refused.error.message, /data directory/)
})

test('a reading host still lists and reads, and refuses every write', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'dsb-knowledge-'))
  writeFileSync(join(home, 'state.json'), JSON.stringify(TEAM))
  const pre = createFileShelf({ dir: join(home, 'knowledge'), now: () => 1_000 })
  const record = await pre.write({ scope: 'anbot', kind: 'memory', title: 'Saved', body: 'saved body' })
  writeFileSync(join(home, 'state.lock'), JSON.stringify({ pid: process.ppid, host: hostname(), token: 'other' }))
  const ctx = fakeContext()
  const register = ctx.connection.fetch.register
  ctx.connection.fetch.register = (route) => { ctx.route = route; return register(route) }
  createRuntime(ctx, { home })
  const call = async (endpoint, payload) => (await ctx.route.fetch(new Request('http://localhost/api/bot', { method: 'POST', body: JSON.stringify({ endpoint, payload }) }))).json()
  t.after(async () => { await ctx.dispose(); removeHome(home) })
  const listed = await call('knowledge-list', { scope: 'anbot' })
  assert.equal(listed.ok, true, JSON.stringify(listed))
  assert.deepEqual(listed.value.records.map(item => item.id), [record.id])
  assert.equal((await call('knowledge-read', { id: record.id })).value.record.body, 'saved body')
  assert.equal((await call('knowledge-write', { scope: 'anbot', kind: 'memory', title: 'New', body: 'new' })).error.code, 'bot/read-only')
  assert.equal((await call('knowledge-remove', { id: record.id })).error.code, 'bot/read-only')
  assert.equal((await call('knowledge-merge', { otherShelfPath: join(home, 'peer') })).error.code, 'bot/read-only')
})

test('a project scope asks the trust hook and refuses a folder it declines', async (t) => {
  const { ctx, home, call, rt } = setup()
  t.after(async () => { await ctx.dispose(); removeHome(home) })
  const project = join(home, 'project-folder')
  rt.knowledgeProjectTrust = async () => false
  const refused = await call('knowledge-write', { scope: `project:${project}`, kind: 'knowledge', title: 'No', body: 'no' })
  assert.equal(refused.ok, false)
  assert.match(refused.error.message, /not a trusted project/)
  rt.knowledgeProjectTrust = async () => true
  assert.equal((await call('knowledge-write', { scope: `project:${project}`, kind: 'knowledge', title: 'Yes', body: 'yes' })).ok, true)
})

test('a remote caller may read but not write', async (t) => {
  const { ctx, home, call, rt } = setup()
  t.after(async () => { await ctx.dispose(); removeHome(home) })
  await call('knowledge-write', { scope: 'anbot', kind: 'memory', title: 'Local', body: 'local' })
  await assert.rejects(rt.knowledgeEndpoint('knowledge-write', { scope: 'anbot', kind: 'memory', title: 'Far', body: 'far' }, { remote: true }), error => error.code === 'bot/refused')
  await assert.rejects(rt.knowledgeEndpoint('knowledge-remove', { id: 'kn_none' }, { remote: true }), error => error.code === 'bot/refused')
  assert.equal((await call('knowledge-list', { scope: 'anbot' })).value.records.length, 1)
})
