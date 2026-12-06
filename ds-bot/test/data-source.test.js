import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { createRuntime } from '../index.js'
import { fakeContext } from './fake-ctx.js'
import { removeHome } from './tmp-home.mjs'
import { recordIdFor } from '../src/host/data-source/record.js'

const TEAM = {
  version: 1,
  mainBotIds: ['m1'],
  bots: { m1: { id: 'm1', sessionId: 'm1', name: 'Anbot', role: '', instructions: '', createdAt: 1 } },
  rooms: {},
  exchanges: [],
  exchangeTurns: {},
  questions: {},
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const PEER = 'device-peer0001'
const VERSION = (at, device) => ({ title: { at, device }, summary: { at, device }, body: { at, device }, type: { at, device }, scope: { at, device } })
const T = Date.parse('2026-12-06T08:00:00Z')
// A record only another device's copy holds.
const fromPeer = ({ id, at = T, device = PEER, ...patch }) => ({ id: id ?? recordIdFor(`anbot:${patch.title}`), type: 'knowledge', scope: 'anbot', body: `About ${patch.title}`, created: T, updated: VERSION(at, device), device, ...patch })
// What another device changed in a record this one has: one field, a little later.
const changedOn = (here, field, value, device = PEER) => ({ ...here, [field]: value, updated: { ...here.updated, [field]: { at: here.updated[field].at + 60_000, device } }, device })
const whole = async ds => ds.list('anbot', { bodies: true })
const titles = async (ds, scope = 'anbot') => (await ds.list(scope)).map(meta => meta.title).sort()

// One library on its own data directory, as one device has it.
function copy(t, { readOnly = false } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'dsb-data-source-'))
  writeFileSync(join(home, 'state.json'), JSON.stringify(TEAM))
  if (readOnly) writeFileSync(join(home, 'state.lock'), JSON.stringify({ pid: process.ppid, host: hostname(), token: 'other' }))
  const ctx = fakeContext()
  const rt = createRuntime(ctx, { home })
  t.after(async () => { await ctx.dispose(); removeHome(home) })
  return { home, ctx, ds: rt.dataSource }
}

test('put, get and list: one record is one file under library/, with its versions in the header', async (t) => {
  const { home, ds } = copy(t)
  const meta = await ds.put('anbot', { type: 'knowledge', title: 'Deploy checks', body: 'Run the real checks before a deploy.', sources: [{ kind: 'command', ref: 'npm test' }] })
  const device = await ds.device()
  assert.match(meta.id, UUID)
  assert.equal(meta.scope, 'anbot')
  assert.equal(meta.type, 'knowledge')
  assert.equal(meta.title, 'Deploy checks')
  assert.equal(meta.summary, 'Run the real checks before a deploy.')
  assert.equal(meta.deleted, false)
  assert.equal('body' in meta, false)
  assert.match(meta.contentHash, /^[0-9a-f]{64}$/)
  assert.equal(Number.isFinite(meta.createdAt) && Number.isFinite(meta.updatedAt), true)
  assert.equal(meta.device, device)
  assert.deepEqual(meta.sources, [{ kind: 'command', ref: 'npm test' }])
  assert.equal(meta.path, `library/scopes/anbot/knowledge/${meta.id}-deploy-checks.md`)

  const text = readFileSync(join(home, meta.path), 'utf8')
  assert.match(text, /^---\nid: [0-9a-f-]+\ntype: knowledge\nscope: anbot\ntitle: Deploy checks\nsummary: Run the real checks before a deploy\.\ncreated: .+\nupdated:\n  title:\n    at: .+\n    device: device-[0-9a-f]{8}\n/)
  assert.match(text, /\nsources:\n  - kind: command\n    ref: npm test\ndevice: device-[0-9a-f]{8}\ndeleted: false\n---\nRun the real checks before a deploy\.$/)

  const record = await ds.get('anbot', meta.id)
  assert.equal(record.id, meta.id)
  assert.equal(record.body, 'Run the real checks before a deploy.')
  assert.equal(record.device, meta.device)
  assert.equal(record.updated.body.device, meta.device)
  const listed = await ds.list('anbot')
  assert.equal(listed.length, 1)
  assert.equal(listed[0].id, meta.id)
  // Nothing else is left in a scope folder: no temporary file, no index.
  assert.deepEqual(readdirSync(join(home, 'library', 'scopes', 'anbot', 'knowledge')), [`${meta.id}-deploy-checks.md`])
  assert.deepEqual(readdirSync(join(home, 'library', 'scopes', 'anbot')).sort(), ['INDEX.md', 'knowledge'])
})

test('a second put changes what it names; a put that changes nothing writes nothing', async (t) => {
  const { home, ds } = copy(t)
  const first = await ds.put('anbot', { type: 'knowledge', title: 'Deploy checks', body: 'Run the real checks.' })
  const file = join(home, first.path)
  const before = readFileSync(file, 'utf8')
  const again = await ds.put('anbot', { id: first.id, body: 'Run the real checks.' })
  assert.equal(again.contentHash, first.contentHash)
  assert.equal(readFileSync(file, 'utf8'), before)
  const next = await ds.put('anbot', { id: first.id, body: 'Run the real checks, then deploy.' })
  assert.notEqual(next.contentHash, first.contentHash)
  assert.ok(next.updatedAt > first.updatedAt)
  const record = await ds.get('anbot', first.id)
  // What the put did not name stays, with the version it had.
  assert.equal(record.title, 'Deploy checks')
  assert.equal(record.updated.title.at, first.createdAt)
  assert.equal(record.updated.body.at, next.updatedAt)
  assert.equal(record.summary, 'Run the real checks, then deploy.')
  // A type has its own folder; the record keeps its file name.
  const moved = await ds.put('anbot', { id: first.id, type: 'doc' })
  assert.equal(moved.path, `library/scopes/anbot/docs/${first.id}-deploy-checks.md`)
  assert.equal(existsSync(file), false)
  assert.equal(existsSync(join(home, moved.path)), true)
  assert.equal((await ds.list('anbot', { type: 'doc' })).length, 1)
  assert.equal((await ds.list('anbot', { type: 'knowledge' })).length, 0)
})

test('a delete is a tombstone: the file stays, nothing lists it, and only an explicit restore brings it back', async (t) => {
  const { home, ds } = copy(t)
  const first = await ds.put('anbot', { type: 'knowledge', title: 'Gone soon', body: 'Still here.' })
  const gone = await ds.put('anbot', { id: first.id, deleted: true })
  assert.equal(gone.deleted, true)
  assert.equal(Number.isFinite(gone.deletedAt), true)
  assert.equal(gone.deletedBy, await ds.device())
  assert.equal(await ds.get('anbot', first.id), undefined)
  assert.deepEqual(await ds.list('anbot'), [])
  const text = readFileSync(join(home, first.path), 'utf8')
  assert.match(text, /\ndeleted: true\ndeletedAt: .+\ndeletedBy: device-[0-9a-f]{8}\n/)
  assert.equal(text.includes('Still here.'), true, 'the words stay in the file, as a way back')
  await assert.rejects(ds.put('anbot', { id: first.id, body: 'Quietly back' }), /restore/i)
  const back = await ds.put('anbot', { id: first.id, deleted: false, body: 'Back on purpose.' })
  assert.equal(back.deleted, false)
  const restored = await ds.get('anbot', first.id)
  assert.equal(restored.body, 'Back on purpose.')
  assert.equal(restored.restored.at, back.updatedAt)
  // Deleting what is not there, or what is already deleted, is refused.
  await assert.rejects(ds.put('anbot', { id: recordIdFor('anbot:never'), deleted: true }), /no such record/i)
  await ds.put('anbot', { id: first.id, deleted: true })
  await assert.rejects(ds.put('anbot', { id: first.id, deleted: true }), /no such record/i)
})

test('the tombstones of a scope can be listed, and a delete can say why it was made', async (t) => {
  const { home, ds } = copy(t)
  const one = await ds.put('anbot', { type: 'knowledge', title: 'One', body: 'First.' })
  const two = await ds.put('anbot', { type: 'knowledge', title: 'Two', body: 'Second.' })
  await ds.put('shared', { type: 'knowledge', title: 'Elsewhere', body: 'Not this scope.' })
  assert.deepEqual(await ds.list('anbot', { deleted: true }), [], 'nothing is deleted yet')
  const gone = await ds.put('anbot', { id: one.id, deleted: true, retired: true })
  assert.equal(gone.retired, true, 'a delete keeps the extra fields it names')
  assert.match(readFileSync(join(home, gone.path), 'utf8'), /\ndeletedBy: device-[0-9a-f]{8}\nretired: true\n/)
  const tombs = await ds.list('anbot', { deleted: true })
  assert.deepEqual(tombs.map(tomb => tomb.id), [one.id])
  assert.equal(tombs[0].deleted, true)
  assert.equal(tombs[0].deletedAt, gone.deletedAt)
  assert.equal(tombs[0].retired, true)
  assert.equal('body' in tombs[0], false)
  assert.deepEqual((await ds.list('anbot')).map(meta => meta.id), [two.id], 'the tombstone is not among the live records')
  // Only this scope's tombstones, in the order of the live records.
  const other = await ds.put('anbot', { type: 'knowledge', title: 'Three', body: 'Third.' })
  await ds.put('anbot', { id: other.id, deleted: true })
  assert.deepEqual((await ds.list('anbot', { deleted: true, type: 'knowledge' })).map(tomb => tomb.id).sort(), [one.id, other.id].sort())
  assert.deepEqual((await ds.list('anbot', { deleted: true, limit: 1 })).length, 1)
})

test('a read goes from the most specific scope to the widest, and the same id is read once', async (t) => {
  const { ds } = copy(t)
  const id = recordIdFor('anbot:shared-id')
  const project = resolve('/tmp/projects/one')
  await ds.put('anbot', { id, type: 'knowledge', title: 'Anbot copy', body: 'The wide one.' })
  await ds.put('anbot', { type: 'knowledge', title: 'Only Anbot has', body: 'wide' })
  await ds.put('shared', { id, type: 'knowledge', title: 'Shared copy', body: 'The middle one.' })
  await ds.put('shared', { type: 'term', title: 'Bot', body: 'A Bot is a long-lived identity.' })
  await ds.put(`project:${project}`, { id, type: 'knowledge', title: 'Project copy', body: 'The narrow one.' })
  await ds.put(`project:${project}`, { type: 'doc', title: 'Project doc', body: 'narrow' })
  await ds.put('project:proj-b', { type: 'knowledge', title: 'Other project', body: 'elsewhere' })

  assert.equal((await ds.get('anbot', id)).title, 'Anbot copy')
  assert.equal((await ds.get('shared', id)).title, 'Shared copy')
  assert.equal((await ds.get(`project:${project}`, id)).title, 'Project copy')
  // Another project reads the wider scopes too, so it finds the shared copy.
  assert.equal((await ds.get('project:proj-b', id)).title, 'Shared copy')
  assert.equal(await ds.get('anbot', recordIdFor('anbot:nope')), undefined)
  assert.equal(await ds.get('anbot', 'kn_x'), undefined)
  const seen = await ds.list(`project:${project}`)
  // The same id appears once: the copy in the narrowest scope that has it.
  assert.deepEqual(seen.map(meta => `${meta.title}|${meta.scope}`).sort(), [
    ['Project copy', `project:${project}`],
    ['Project doc', `project:${project}`],
    ['Bot', 'shared'],
    ['Only Anbot has', 'anbot'],
  ].map(([title, scope]) => `${title}|${scope}`).sort())
  assert.equal(seen.filter(meta => meta.id === id).length, 1)
  assert.deepEqual(await titles(ds, 'shared'), ['Bot', 'Only Anbot has', 'Shared copy'])
  assert.deepEqual((await ds.list('shared', { type: 'term' })).map(meta => meta.title), ['Bot'])
  assert.deepEqual(await titles(ds), ['Anbot copy', 'Only Anbot has'])
  assert.deepEqual(await titles(ds, 'project:proj-b'), ['Bot', 'Only Anbot has', 'Other project', 'Shared copy'])
})

test('a merge adds what another copy has, and takes the change that copy made', async (t) => {
  const { home, ds } = copy(t)
  await ds.put('anbot', { type: 'knowledge', title: 'Shared', body: 'Base words.' })
  const here = (await whole(ds))[0]
  const fresh = fromPeer({ title: 'From the peer' })
  const result = await ds.merge('anbot', [fresh, changedOn(here, 'body', 'Peer words.')])
  assert.deepEqual(result, { added: [fresh.id], updated: [here.id], removed: [], conflicts: [] })
  assert.deepEqual(await titles(ds), ['From the peer', 'Shared'])
  const merged = await ds.get('anbot', here.id)
  assert.equal(merged.body, 'Peer words.')
  assert.equal(merged.device, PEER)
  assert.equal(merged.updated.body.device, PEER)
  const file = join(home, (await ds.list('anbot')).find(meta => meta.id === here.id).path)
  // The same two records again: nothing is written.
  const before = readFileSync(file, 'utf8')
  assert.deepEqual(await ds.merge('anbot', [fresh, changedOn(here, 'body', 'Peer words.')]), { added: [], updated: [], removed: [], conflicts: [] })
  assert.equal(readFileSync(file, 'utf8'), before)
  assert.equal(existsSync(join(home, 'library', 'conflicts')), false)
})

test('two copies that changed the same record keep both changes; the same time leaves a conflict file', async (t) => {
  const { home, ds } = copy(t)
  await ds.put('anbot', { type: 'knowledge', title: 'Title here', body: 'Body here.' })
  const here = (await whole(ds))[0]
  const later = changedOn(here, 'title', 'Title there')
  const merged = await ds.merge('anbot', [later])
  assert.deepEqual(merged.updated, [here.id])
  const record = await ds.get('anbot', here.id)
  assert.equal(record.title, 'Title there')
  assert.equal(record.body, 'Body here.')
  assert.equal(existsSync(join(home, 'library', 'conflicts')), false)

  // The same moment on a device that sorts after this copy's: it wins, and the other copy is kept.
  const local = (await ds.get('anbot', here.id)).device
  const laterDevice = `z-${local}`
  const sameTime = { ...here, body: 'Body at the same time.', updated: { ...here.updated, body: { at: here.updated.body.at, device: laterDevice } }, device: laterDevice }
  const conflicted = await ds.merge('anbot', [sameTime])
  assert.deepEqual(conflicted.updated, [here.id])
  assert.equal(conflicted.conflicts.length, 1)
  assert.equal(conflicted.conflicts[0].id, here.id)
  assert.deepEqual(conflicted.conflicts[0].fields, ['body'])
  assert.match(conflicted.conflicts[0].file, new RegExp(`^library/conflicts/${here.id}-${local}-\\d+\\.md$`))
  const file = join(home, conflicted.conflicts[0].file)
  const text = readFileSync(file, 'utf8')
  assert.equal(text.includes('Body here.'), true)
  assert.equal(text.includes('Body at the same time.'), true)
  assert.equal((await ds.get('anbot', here.id)).body, 'Body at the same time.')
  // The same copy again changes nothing: the conflict was settled the same way on both
  // sides, and the one file that was written for the person stays as it was.
  const before = readFileSync(file, 'utf8')
  assert.deepEqual(await ds.merge('anbot', [sameTime]), { added: [], updated: [], removed: [], conflicts: [] })
  assert.equal(readFileSync(file, 'utf8'), before)
  assert.equal(readdirSync(join(home, 'library', 'conflicts')).length, 1)
})

test('a delete on one copy wins over a change on the other, and the change is kept in a conflict file', async (t) => {
  const { home, ds } = copy(t)
  await ds.put('anbot', { type: 'knowledge', title: 'Doomed', body: 'Original.' })
  const here = (await whole(ds))[0]
  const edited = { ...here, body: 'Changed elsewhere.', updated: { ...here.updated, body: { at: here.updated.body.at, device: PEER } }, device: PEER }
  const deletedElsewhere = { ...here, deleted: true, deletedAt: here.updated.body.at, deletedBy: PEER }
  const result = await ds.merge('anbot', [deletedElsewhere, edited])
  assert.deepEqual(result.removed, [here.id])
  assert.equal(result.conflicts.length, 1)
  assert.equal(result.conflicts[0].fields.includes('body'), true)
  const text = readFileSync(join(home, result.conflicts[0].file), 'utf8')
  assert.equal(text.includes('Changed elsewhere.'), true)
  assert.equal(await ds.get('anbot', here.id), undefined)
  // A restore here after that delete is later than the tombstone, so it stays.
  await ds.put('anbot', { id: here.id, deleted: false, body: 'Restored here.' })
  assert.deepEqual(await ds.merge('anbot', [edited]), { added: [], updated: [], removed: [], conflicts: [] })
  assert.equal((await ds.get('anbot', here.id)).body, 'Restored here.')
})

test('two merges at once, and merges beside puts: every record of every side is there afterwards', async (t) => {
  const here = copy(t)
  const a = copy(t)
  const b = copy(t)
  const shared = recordIdFor('anbot:races')
  await here.ds.put('anbot', { id: shared, type: 'knowledge', title: 'Shared', body: 'Base.' })
  const base = await whole(here.ds)
  await a.ds.merge('anbot', base)
  await b.ds.merge('anbot', base)
  await a.ds.put('anbot', { id: shared, body: 'Edited on A.' })
  await a.ds.put('anbot', { type: 'knowledge', title: 'Only on A', body: 'a' })
  await b.ds.put('anbot', { id: shared, title: 'Title on B' })
  await b.ds.put('anbot', { type: 'knowledge', title: 'Only on B', body: 'b' })

  // Both merges read their copy first and then run together.
  const [fromA, fromB] = await Promise.all([
    whole(a.ds).then(records => here.ds.merge('anbot', records)),
    whole(b.ds).then(records => here.ds.merge('anbot', records)),
  ])
  assert.equal(fromA.added.length + fromB.added.length, 2, 'each side added its own record')
  assert.deepEqual(await titles(here.ds), ['Only on A', 'Only on B', 'Title on B'])
  const merged = await here.ds.get('anbot', shared)
  assert.equal(merged.body, 'Edited on A.')
  assert.equal(merged.title, 'Title on B')

  // Many writes at once: puts beside merges, and two merges that touch the same id.
  const same = recordIdFor('anbot:same')
  const writes = [here.ds.put('anbot', { type: 'knowledge', title: 'Racing put', body: 'put' })]
  for (let at = 0; at < 15; at += 1) {
    writes.push(here.ds.merge('anbot', [fromPeer({ title: `Merged ${at}` })]))
    writes.push(here.ds.put('anbot', { type: 'knowledge', title: `Put ${at}`, body: `Put body ${at}` }))
  }
  writes.push(here.ds.merge('anbot', [fromPeer({ id: same, title: 'Left', at: T + 1_000, device: 'device-aaaa0001' })]))
  writes.push(here.ds.merge('anbot', [fromPeer({ id: same, title: 'Right', at: T + 2_000, device: 'device-bbbb0001' })]))
  await Promise.all(writes)
  assert.equal((await here.ds.list('anbot')).length, 3 + 31 + 1)
  // Whichever merge ran first, the later version is what remains.
  assert.equal((await here.ds.get('anbot', same)).title, 'Right')
  const files = readdirSync(join(here.home, 'library', 'scopes', 'anbot', 'knowledge'))
  assert.equal(files.length, 35, 'no temporary file is left behind')
})

test('a host that only reads the team lists and reads the library, and changes nothing', async (t) => {
  const { home, ds } = copy(t, { readOnly: true })
  await assert.rejects(ds.put('anbot', { type: 'knowledge', title: 'No', body: 'no' }), /cannot change now/i)
  await assert.rejects(ds.merge('anbot', [fromPeer({ title: 'No' })]), /cannot change now/i)
  assert.deepEqual(await ds.list('anbot'), [])
  assert.equal(existsSync(join(home, 'library')), false)
})

test('what cannot be a scope, a type or a merge of another scope is refused with the reason', async (t) => {
  const { ds } = copy(t)
  await assert.rejects(ds.put('work:x', { type: 'knowledge', title: 'No' }), /scope/i)
  await assert.rejects(ds.put('anbot', { type: 'norm', title: 'No' }), /Norms/i)
  await assert.rejects(ds.put('anbot', { type: 'memory', title: 'No' }), /memory/i)
  await assert.rejects(ds.put('anbot', { title: 'No type' }), /type/i)
  await assert.rejects(ds.put('anbot', { id: 'kn_x', type: 'knowledge', title: 'No' }), /UUID/i)
  await assert.rejects(ds.list('nope'), /scope/i)
  await assert.rejects(ds.merge('shared', [fromPeer({ title: 'Elsewhere' })]), /scope/i)
  await assert.rejects(ds.merge('anbot', [{ id: recordIdFor('anbot:x'), type: 'doc', scope: 'anbot', title: 'No device' }]), /device/i)
  await assert.rejects(ds.merge('anbot', 'not a list'), /list/i)
  assert.deepEqual(await ds.merge('anbot', []), { added: [], updated: [], removed: [], conflicts: [] })
  // A merge record says its own scope; the merge names where it lands.
  const other = fromPeer({ title: 'Landed', scope: 'shared' })
  assert.deepEqual(await ds.merge('shared', [other]), { added: [other.id], updated: [], removed: [], conflicts: [] })
  assert.equal((await ds.get('shared', other.id)).title, 'Landed')
})

test('the device id is made once per data directory, and is the same after a restart', async (t) => {
  const first = copy(t)
  const id = await first.ds.device()
  assert.match(id, /^device-[0-9a-f]{8}$/)
  await first.ds.put('anbot', { type: 'knowledge', title: 'One', body: 'one' })
  await first.ctx.dispose()
  const again = fakeContext()
  const restarted = createRuntime(again, { home: first.home })
  t.after(() => again.dispose())
  assert.equal(await restarted.dataSource.device(), id)
  assert.notEqual(await copy(t).ds.device(), id)
})

test('the human index of the library is written from the records and follows them', async (t) => {
  const { home, ds } = copy(t)
  const one = await ds.put('anbot', { type: 'doc', title: 'Workbench notes', body: 'How the workbench works.' })
  await ds.put('shared', { type: 'term', title: 'Bot', body: 'A Bot is a long-lived identity.' })
  const scope = readFileSync(join(home, 'library', 'scopes', 'anbot', 'INDEX.md'), 'utf8')
  assert.match(scope, /^# Anbot\n\nThis index is written by Anbot from the records\. Do not edit it\.\n\n- \[Workbench notes\]\(docs\/[0-9a-f-]+-workbench-notes\.md\) · doc · .+\n$/)
  const root = readFileSync(join(home, 'library', 'INDEX.md'), 'utf8')
  assert.match(root, /- anbot: 1\n/)
  assert.match(root, /- shared: 1\n/)
  await ds.put('anbot', { id: one.id, deleted: true })
  assert.equal(readFileSync(join(home, 'library', 'scopes', 'anbot', 'INDEX.md'), 'utf8').includes('Workbench notes'), false)
})
