import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRuntime } from '../index.js'
import { fakeContext } from './fake-ctx.js'
import { removeHome } from './tmp-home.mjs'

const TEAM = {
  version: 1,
  mainBotIds: ['m1'],
  revision: 1,
  bots: {
    m1: { id: 'm1', sessionId: 'm1', name: 'Chief', role: 'Chief of Staff', instructions: '', createdAt: 1 },
    w1: { id: 'w1', sessionId: 'w1', name: 'Writer', role: '', instructions: '', createdAt: 2 },
  },
  rooms: {},
  exchanges: [],
  exchangeTurns: {},
  questions: {},
}
const ROOM = { id: 'g1', name: 'Drafts', named: true, members: ['m1', 'w1'], admin: 'm1', mode: 'admin', notice: '', createdAt: 4, sessions: {} }
// The day memory.js writes into an entry's `added`, and a day so many days from it.
const DAY = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' })
const today = () => DAY.format(new Date())
const dayFrom = (offset) => { const date = new Date(); date.setDate(date.getDate() + offset); return DAY.format(date) }
// An entry as another device's copy shows it.
const fromPeer = (id, body, added = '2026-11-01') => ({ id, type: 'memory', scope: 'team', body, extra: { by: 'm1', source: 'bot_remember', added } })
const journal = home => readFileSync(join(home, 'memory', 'journal.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line))

function setup(t, config = {}) {
  const home = mkdtempSync(join(tmpdir(), 'dsb-data-source-memory-'))
  writeFileSync(join(home, 'state.json'), JSON.stringify({ ...TEAM, ...(config.room === true ? { rooms: { g1: ROOM } } : {}) }))
  if (config.readOnly) writeFileSync(join(home, 'state.lock'), JSON.stringify({ pid: process.ppid, host: hostname(), token: 'other' }))
  const ctx = fakeContext()
  const rt = createRuntime(ctx, { home, ...(config.memory === undefined ? {} : { memory: config.memory }) })
  t.after(async () => { await ctx.dispose(); removeHome(home) })
  return { home, rt, ds: rt.dataSource }
}
const ownView = rt => rt.memoryEndpoint('memory-view', { botId: 'm1' })

test('memory goes through memory.js: the entry is in its file, in its change log and in its own view', async (t) => {
  const { home, rt, ds } = setup(t)
  const meta = await ds.put('team', { body: 'The user prefers short answers.' })
  assert.match(meta.id, /^[0-9a-f]{4,6}$/, 'an entry keeps the short id memory.js gives')
  assert.equal(meta.type, 'memory')
  assert.equal(meta.scope, 'team')
  assert.equal(meta.title, 'The user prefers short answers.')
  assert.equal(meta.extra.source, 'unified data source')
  assert.equal(meta.extra.by, 'user')
  assert.equal(meta.extra.added, today())
  assert.match(readFileSync(join(home, 'memory', 'team', 'MEMORY.md'), 'utf8'), new RegExp(`- The user prefers short answers\\. \\[id: ${meta.id}; source: unified data source; by: user; added: \\d{4}-\\d{2}-\\d{2}\\]`))
  const last = journal(home).at(-1)
  assert.equal(last.op, 'add')
  assert.equal(last.scope, 'team')
  assert.equal(last.actor, 'user')
  const shown = (await ownView(rt)).entries.find(entry => entry.id === meta.id)
  assert.equal(shown.text, 'The user prefers short answers.')
  assert.equal(shown.scope, 'team')

  assert.equal((await ds.get('team', meta.id)).body, 'The user prefers short answers.')
  assert.equal(await ds.get('team', 'ffff'), undefined)
  assert.deepEqual((await ds.list('team')).map(entry => entry.id), [meta.id])
  assert.equal('body' in (await ds.list('team'))[0], false)
  assert.equal((await ds.list('team', { bodies: true }))[0].body, 'The user prefers short answers.')
  assert.deepEqual((await ds.list('team', { type: 'knowledge' })), [])
  assert.deepEqual((await ds.search('team', 'short answers')).map(hit => hit.id), [meta.id])
  assert.deepEqual(await ds.search('team', 'zebra'), [])

  const next = await ds.put('team', { id: meta.id, body: 'The user prefers very short answers.' })
  assert.equal(next.id, meta.id)
  assert.equal((await ownView(rt)).entries.find(entry => entry.id === meta.id).text, 'The user prefers very short answers.')
  assert.equal(journal(home).at(-1).op, 'replace')
  assert.equal(journal(home).at(-1).scope, 'team')
  // The same words again change nothing.
  await ds.put('team', { id: meta.id, body: 'The user prefers very short answers.' })
  assert.equal(journal(home).length, 2)
  // An entry that says nothing is refused.
  await assert.rejects(ds.put('team', { body: '   ' }), /Write the entry/i)
})

test('where memory is turned off, a memory scope changes nothing and writes nothing', async (t) => {
  const { home, ds } = setup(t, { memory: false })
  await assert.rejects(ds.put('team', { body: 'Nothing here.' }), /Memory is turned off/i)
  await assert.rejects(ds.list('team'), /Memory is turned off/i)
  assert.equal(existsSync(join(home, 'memory')), false)
})

test('the checks of the tools hold for the data source too: no key, and one short fact', async (t) => {
  const { home, ds } = setup(t)
  await assert.rejects(ds.put('team', { body: 'The root password is hunter2' }), /key, token, password/i)
  await assert.rejects(ds.put('team', { body: 'x'.repeat(301) }), /300 characters/i)
  await assert.rejects(ds.put('team', { body: 'Fine', topic: 'memory' }), /topic/i)
  await assert.rejects(ds.put('team', { body: 'Fine', type: 'knowledge' }), /type memory/i)
  await assert.rejects(ds.put('team', { id: 'abcd', body: 'No such entry' }), /no such record/i)
  assert.deepEqual(await ds.list('team'), [])
  assert.equal(existsSync(join(home, 'memory', 'team')), false)
})

test('a Bot and a group chat have their own memory scopes, and a scope that is not there is refused', async (t) => {
  const { home, ds } = setup(t, { room: true })
  const own = await ds.put('bot:w1', { body: 'Writer works in the mornings.' })
  const group = await ds.put('group:g1', { body: 'Drafts are reviewed on Fridays.' })
  assert.match(readFileSync(join(home, 'memory', 'bots', 'w1', 'MEMORY.md'), 'utf8'), /- Writer works in the mornings\. /)
  assert.match(readFileSync(join(home, 'memory', 'groups', 'g1', 'MEMORY.md'), 'utf8'), /- Drafts are reviewed on Fridays\. /)
  assert.deepEqual((await ds.list('bot:w1')).map(entry => entry.id), [own.id])
  assert.deepEqual((await ds.list('group:g1')).map(entry => entry.id), [group.id])
  assert.deepEqual(await ds.list('team'), [])
  assert.deepEqual((await ds.search('group:g1', 'fridays')).map(hit => hit.id), [group.id])
  await assert.rejects(ds.put('bot:ghost', { body: 'No Bot' }), /Unknown Bot/i)
  await assert.rejects(ds.put('group:ghost', { body: 'No group' }), /Unknown group chat/i)
})

test('a host that only reads the team changes no memory', async (t) => {
  const { ds } = setup(t, { readOnly: true })
  await assert.rejects(ds.put('team', { body: 'Not now.' }), /cannot change now/i)
  await assert.rejects(ds.merge('team', [fromPeer('a1b2', 'Not now.')]), /cannot change now/i)
})

test('a merge adds what another copy remembers, takes the later change, and keeps both sides of one made the same day', async (t) => {
  const { home, rt, ds } = setup(t)
  const fresh = fromPeer('a1b2', 'Deploy on Tuesdays.')
  assert.deepEqual(await ds.merge('team', [fresh]), { added: ['a1b2'], updated: [], removed: [], conflicts: [] })
  assert.equal((await ds.get('team', 'a1b2')).body, 'Deploy on Tuesdays.')
  assert.equal((await ds.get('team', 'a1b2')).extra.added, '2026-11-01')
  assert.equal(journal(home).at(-1).op, 'add')
  // The same copy again is a no-op.
  assert.deepEqual(await ds.merge('team', [fresh]), { added: [], updated: [], removed: [], conflicts: [] })
  assert.equal(journal(home).length, 1)

  const here = await ds.put('team', { body: 'Standups start at nine.' })
  const later = fromPeer(here.id, 'Standups start at ten sharp.', dayFrom(1))
  assert.deepEqual(await ds.merge('team', [later]), { added: [], updated: [here.id], removed: [], conflicts: [] })
  assert.equal((await ownView(rt)).entries.find(entry => entry.id === here.id).text, 'Standups start at ten sharp.')
  // An older copy does not undo it.
  assert.deepEqual(await ds.merge('team', [fromPeer(here.id, 'Standups start at eight.', dayFrom(-1))]), { added: [], updated: [], removed: [], conflicts: [] })
  assert.equal((await ds.get('team', here.id)).body, 'Standups start at ten sharp.')

  // Changed on both sides the same day: both devices keep the same one, the larger text, and the other is kept in a conflict file.
  const sameDay = fromPeer(here.id, 'Standups start at ten thirty.', dayFrom(1))
  assert.equal(sameDay.body > 'Standups start at ten sharp.', true)
  const conflicted = await ds.merge('team', [sameDay])
  assert.deepEqual(conflicted.updated, [here.id])
  assert.equal(conflicted.conflicts.length, 1)
  assert.equal(conflicted.conflicts[0].id, here.id)
  const text = readFileSync(join(home, conflicted.conflicts[0].file), 'utf8')
  assert.equal(text.includes('Standups start at ten sharp.'), true)
  assert.equal(text.includes('Standups start at ten thirty.'), true)
  assert.equal((await ds.get('team', here.id)).body, 'Standups start at ten thirty.')

  await assert.rejects(ds.merge('team', 'not a list'), /list/i)
  await assert.rejects(ds.merge('team', [{ id: 'a1b2', type: 'knowledge', body: 'No' }]), /type memory/i)
  await assert.rejects(ds.merge('team', [{ id: 'a1b2', scope: 'bot:w1', body: 'No' }]), /own scope/i)
  await assert.rejects(ds.merge('team', [{ body: 'No id' }]), /id/i)
  await assert.rejects(ds.merge('team', [fromPeer('c3d4', 'The root password is hunter2')]), /key, token, password/i)
})

test('a merge takes only the short id memory.js gives an entry, so no id can name a path', async (t) => {
  const { home, ds } = setup(t)
  await assert.rejects(ds.merge('team', [fromPeer('../../../../../outside-177', 'Not a memory entry.')]), /id/i)
  await assert.rejects(ds.merge('team', [fromPeer('a/b', 'Not a memory entry.')]), /id/i)
  await assert.rejects(ds.merge('team', [fromPeer('a'.repeat(80), 'Not a memory entry.')]), /id/i)
  assert.deepEqual(await ds.list('team'), [])
  assert.equal(existsSync(join(home, 'library', 'conflicts')), false)
})

test('a delete made here wins over a copy that still has the entry, and a copy changed after it is kept in a conflict file', async (t) => {
  const { home, rt, ds } = setup(t)
  const gone = await ds.put('team', { body: 'Old news, soon gone.' })
  const oldCopy = fromPeer(gone.id, 'Old news, soon gone.', today())
  const deleted = await ds.put('team', { id: gone.id, deleted: true })
  assert.equal(deleted.deleted, true)
  assert.equal(deleted.deletedAt <= Date.now(), true)
  assert.equal((await ownView(rt)).entries.some(entry => entry.id === gone.id), false)
  assert.equal(journal(home).at(-1).op, 'remove')
  assert.deepEqual(await ds.list('team'), [])
  // The copy that still has it does not bring it back.
  assert.deepEqual(await ds.merge('team', [oldCopy]), { added: [], updated: [], removed: [], conflicts: [] })
  assert.deepEqual(await ds.list('team'), [])
  // A copy changed after the delete is not revived either, but it is kept for the person.
  const changedAfter = fromPeer(gone.id, 'Changed after the delete.', dayFrom(1))
  const result = await ds.merge('team', [changedAfter])
  assert.deepEqual([result.added, result.updated, result.removed], [[], [], []])
  assert.equal(result.conflicts.length, 1)
  assert.match(readFileSync(join(home, result.conflicts[0].file), 'utf8'), /Changed after the delete\./)
  assert.deepEqual(await ds.list('team'), [])
  await assert.rejects(ds.put('team', { id: gone.id, body: 'Quietly back' }), /restore/i)
  await assert.rejects(ds.put('team', { id: gone.id, deleted: true }), /no such record/i)
  // An explicit restore brings the entry back under its id; a copy from an older day then changes nothing.
  await ds.put('team', { id: gone.id, deleted: false, body: 'Back on purpose.' })
  assert.equal((await ds.get('team', gone.id)).body, 'Back on purpose.')
  assert.deepEqual(await ds.merge('team', [fromPeer(gone.id, 'Very old words.', dayFrom(-1))]), { added: [], updated: [], removed: [], conflicts: [] })
  assert.equal((await ds.get('team', gone.id)).body, 'Back on purpose.')
})
