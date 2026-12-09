import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRuntime } from '../index.js'
import { fakeContext } from './fake-ctx.js'
import { removeHome } from './tmp-home.mjs'
import { recordIdFor } from '../src/host/data-source/record.js'
import { bundledNotes, syncKnowledge } from '../src/features/workbench/host/knowledge.js'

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
const SKILLS = new URL('../src/features/skills/host/skills/', import.meta.url)
const files = (folder, test) => existsSync(folder) ? readdirSync(folder).filter(name => name.endsWith('.md') && test(name)) : []
const skillFiles = readdirSync(SKILLS).flatMap(skill => ['SKILL.md', ...files(new URL(`./${skill}/references/`, SKILLS), () => true)].map(name => `skills/${skill}/${name === 'SKILL.md' ? name : `references/${name}`}`))
const noteFiles = files(new URL('../knowledge/', import.meta.url), () => true).map(name => `knowledge/${name}`)

// A note as a bundle gives it, small and made up.
const note = (ref, body = `About ${ref}.`, patch = {}) => ({ id: recordIdFor(ref), type: 'knowledge', scope: 'anbot', title: ref, summary: body, body, sources: [{ kind: 'manual', ref }], bundled: true, ...patch })
const count = result => [result.added, result.updated, result.removed, result.restored]

function setup(t, { readOnly = false } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'dsb-knowledge-'))
  writeFileSync(join(home, 'state.json'), JSON.stringify(TEAM))
  if (readOnly) writeFileSync(join(home, 'state.lock'), JSON.stringify({ pid: process.ppid, host: hostname(), token: 'other' }))
  const ctx = fakeContext()
  const register = ctx.connection.fetch.register
  ctx.connection.fetch.register = (route) => { ctx.route = route; return register(route) }
  const rt = createRuntime(ctx, { home })
  const call = async (endpoint, payload = {}) => (await ctx.route.fetch(new Request('http://localhost/api/bot', { method: 'POST', body: JSON.stringify({ endpoint, payload }) }))).json()
  t.after(async () => { await ctx.dispose(); removeHome(home) })
  return { home, rt, call }
}
const read = (rt, args, sessionId = 'm1') => rt.teamTools.find(tool => tool.name === 'read_knowledge').execute(args, { agent: { id: sessionId } })
// Runs `run` with the warnings of the host collected in `lines`.
async function withWarnings(rt, lines, run) {
  const warn = rt.warn
  rt.warn = (...args) => lines.push(args.map(arg => (typeof arg === 'string' ? arg : arg?.message ?? String(arg))).join(' '))
  try {
    return await run()
  } finally {
    rt.warn = warn
  }
}

test('the bundle is every skill with its references and every technical note, each with a stable id and a title', () => {
  const notes = bundledNotes()
  assert.deepEqual(notes.map(item => item.sources[0].ref).sort(), [...skillFiles, ...noteFiles].sort())
  assert.equal(new Set(notes.map(item => item.id)).size, notes.length)
  for (const item of notes) {
    assert.equal(item.id, recordIdFor(item.sources[0].ref))
    assert.equal(item.type, 'knowledge')
    assert.equal(item.scope, 'anbot')
    assert.match(item.title, /\S/, item.sources[0].ref)
    assert.equal(item.title.length <= 200, true)
    assert.match(item.summary, /\S/, item.sources[0].ref)
    assert.match(item.body, /\S/, item.sources[0].ref)
    assert.deepEqual(Object.keys(item.sources[0]).sort(), ['kind', 'ref'])
    assert.equal(item.sources[0].kind, item.sources[0].ref.startsWith('skills/') ? 'manual' : 'tech-doc')
  }
  // A skill is titled by its heading, or by its name when it has none; its summary is its description.
  const skill = notes.find(item => item.sources[0].ref === 'skills/ds-bot-manual/SKILL.md')
  assert.equal(skill.title, 'Anbot manual')
  assert.match(skill.summary, /^Read the DS Bot user manual/)
  assert.equal(skill.body.startsWith('---'), false, 'the frontmatter is not part of what a reader reads')
  assert.equal(skill.body.startsWith('# Anbot manual\n'), true)
  const bare = notes.find(item => item.sources[0].ref === 'skills/anbot-assets/SKILL.md')
  assert.equal(bare.title, 'Anbot assets')
  assert.match(bare.summary, /^Produce or update Anbot visual assets/)
  const doc = notes.find(item => item.sources[0].ref === 'knowledge/dex.md')
  assert.equal(doc.title, 'Dex and growth (host and client)')
  const paragraph = doc.body.split('\n\n').map(part => part.replace(/\n/g, ' ').trim()).find(part => part !== '' && !part.startsWith('#'))
  assert.equal(doc.summary, paragraph.length > 200 ? `${paragraph.slice(0, 199)}…` : paragraph, 'a technical note is summed up by its first paragraph')
  // The same bundle gives the same ids, so two devices agree on what a note is.
  assert.deepEqual(bundledNotes().map(item => item.id), notes.map(item => item.id))
})

test('the first read registers Anbot\'s own notes in the anbot scope, and reads after that change nothing', async (t) => {
  const { home, rt } = setup(t)
  const bundled = bundledNotes()
  assert.equal(existsSync(join(home, 'library')), false, 'nothing is written before anything reads the knowledge base')
  const first = await rt.knowledgeReady()
  assert.deepEqual(count(first), [bundled.map(item => item.id), [], [], []])
  const metas = await rt.dataSource.list('anbot', { type: 'knowledge' })
  assert.deepEqual(metas.map(meta => meta.id).sort(), bundled.map(item => item.id).sort())
  // Only the anbot scope is written to (a wider scope reads it, so `shared` is not asked).
  assert.deepEqual(readdirSync(join(home, 'library', 'scopes')), ['anbot'])
  const doc = bundled.find(item => item.sources[0].ref === 'knowledge/workbench.md')
  const record = await rt.dataSource.get('anbot', doc.id)
  assert.equal(record.body, doc.body)
  assert.equal(record.title, doc.title)
  assert.deepEqual(record.sources, doc.sources)
  const file = readFileSync(join(home, metas.find(item => item.id === doc.id).path), 'utf8')
  assert.match(file, /^---\nid: [0-9a-f-]+\ntype: knowledge\nscope: anbot\ntitle: Workbench and module pages\n/)
  assert.match(file, /\nsources:\n  - kind: tech-doc\n    ref: knowledge\/workbench\.md\n/)
  assert.match(file, /\ndeleted: false\nbundled: true\n---\n# Workbench and module pages\n/)
  // Reading again, or syncing again, writes nothing.
  assert.equal(await rt.knowledgeReady(), first)
  assert.deepEqual(count(await rt.knowledgeSeed()), [[], [], [], []])
  for (const meta of await rt.dataSource.list('anbot', { type: 'knowledge' })) assert.equal(meta.updatedAt, metas.find(item => item.id === meta.id).updatedAt)
})

test('a sync adds what is new, rewrites what changed, retires what the bundle dropped, and brings a retired note back', async (t) => {
  const { rt } = setup(t)
  const ds = rt.dataSource
  const alpha = note('alpha', 'The first note.')
  const beta = note('beta', 'The second note.')
  const mine = await ds.put('anbot', { type: 'knowledge', title: 'Written here', body: 'Not from the bundle.', sources: [{ kind: 'command', ref: 'notes add' }] })
  assert.deepEqual(count(await syncKnowledge(ds, [alpha, beta])), [[alpha.id, beta.id], [], [], []])
  assert.deepEqual(count(await syncKnowledge(ds, [alpha, beta])), [[], [], [], []])
  assert.equal((await ds.get('anbot', alpha.id)).body, 'The first note.')
  // A new version of a note keeps its id and takes the new words.
  const changed = note('alpha', 'The first note, corrected.')
  assert.deepEqual(count(await syncKnowledge(ds, [changed])), [[], [alpha.id], [beta.id], []])
  assert.equal((await ds.get('anbot', alpha.id)).body, 'The first note, corrected.')
  assert.equal(await ds.get('anbot', beta.id), undefined)
  const tomb = (await ds.list('anbot', { deleted: true })).find(item => item.id === beta.id)
  assert.equal(tomb.retired, true, 'the sync says which deletes are its own')
  assert.equal(tomb.bundled, true)
  // What was written here by hand is not the bundle's to retire.
  assert.equal((await ds.get('anbot', mine.id)).body, 'Not from the bundle.')
  // The note returns in a later bundle: it is back with its new words.
  const back = note('beta', 'The second note, back.')
  assert.deepEqual(count(await syncKnowledge(ds, [changed, back])), [[], [], [], [beta.id]])
  assert.equal((await ds.get('anbot', beta.id)).body, 'The second note, back.')
  assert.deepEqual((await ds.list('anbot', { deleted: true })).map(item => item.id), [])
})

test('a note a person deleted stays deleted, whatever the bundle says', async (t) => {
  const { rt } = setup(t)
  const ds = rt.dataSource
  const alpha = note('alpha')
  await syncKnowledge(ds, [alpha])
  await ds.put('anbot', { id: alpha.id, deleted: true })
  assert.deepEqual(count(await syncKnowledge(ds, [note('alpha', 'Changed meanwhile.')])), [[], [], [], []])
  assert.equal(await ds.get('anbot', alpha.id), undefined)
  assert.equal((await ds.list('anbot', { deleted: true }))[0].retired, undefined)
})

test('a host that only reads the team registers nothing, and still answers what is there', async (t) => {
  const { home, rt, call } = setup(t, { readOnly: true })
  assert.deepEqual(count(await rt.knowledgeReady()), [[], [], [], []])
  assert.equal(existsSync(join(home, 'library')), false)
  const listed = await call('knowledge-list', {})
  assert.equal(listed.ok, true, JSON.stringify(listed))
  assert.deepEqual(listed.value, { notes: [], kinds: [] })
  assert.equal(await read(rt, {}), 'The knowledge base is empty.')
})

test('a registration that fails is not remembered as done: the next read tries again', async (t) => {
  const { rt } = setup(t)
  const { put } = rt.dataSource
  const warnings = []
  rt.dataSource.put = async () => { throw new Error('disk full') }
  await withWarnings(rt, warnings, () => rt.knowledgeReady())
  assert.deepEqual(await rt.dataSource.list('anbot'), [])
  assert.equal(warnings.some(line => /disk full/.test(line)), true)
  rt.dataSource.put = put
  await withWarnings(rt, warnings, () => rt.knowledgeReady())
  assert.equal((await rt.dataSource.list('anbot', { type: 'knowledge' })).length, bundledNotes().length)
  assert.equal(warnings.length, 1, 'the second registration goes through')
})

test('read_knowledge lists the knowledge base for a Bot, searches it, and reads one note whole', async (t) => {
  const { rt } = setup(t)
  const long = note('long', `${'A long note.\n\n'.repeat(1500)}The end.`)
  assert.equal(long.body.length > 16000, true)
  await rt.knowledgeSeed()
  await syncKnowledge(rt.dataSource, [...bundledNotes(), long, note('zebra', 'The zebra lives in the savanna.')])
  const manual = bundledNotes().find(item => item.sources[0].ref === 'skills/ds-bot-manual/SKILL.md')
  const dex = bundledNotes().find(item => item.sources[0].ref === 'knowledge/dex.md')

  assert.equal(await read(rt, {}, 'root-1'), 'Only Bots on the team read the knowledge base.')
  const list = await read(rt, {})
  const lines = list.split('\n')
  assert.match(lines[0], /^The knowledge base has \d+ notes\. Search with query, or read one whole with its id\.$/)
  assert.equal(lines.filter(line => /^Bot manuals \(\d+\)$/.test(line)).length, 1)
  assert.equal(lines.filter(line => /^Technical docs \(\d+\)$/.test(line)).length, 1)
  assert.equal(lines.includes(`- Anbot manual [id ${manual.id.slice(0, 8)}]`), true)
  assert.equal(lines.includes(`- ${dex.title} [id ${dex.id.slice(0, 8)}]`), true)
  assert.equal(list.includes(long.body.slice(0, 40)), false, 'a list names the notes and does not read them')

  const found = await read(rt, { query: 'zebra savanna' })
  assert.equal(found, `1 note matches "zebra savanna", best first. Read one whole with its id.\n\n- zebra [id ${recordIdFor('zebra').slice(0, 8)}]\n  The zebra lives in the savanna.`)
  const ranked = await read(rt, { query: 'workbench module' })
  assert.match(ranked, /^\d+ notes? match(es)? "workbench module", best first\. Read one whole with its id\.\n\n- .+ \[id [0-9a-f]{8}\]\n  .+/)
  assert.equal(ranked.includes(dex.id.slice(0, 8)) || ranked.includes(bundledNotes().find(item => item.sources[0].ref === 'knowledge/workbench.md').id.slice(0, 8)), true, 'a note that says workbench and module is among the hits')
  assert.equal(await read(rt, { query: 'qqqqzzzz' }), 'No note matches "qqqqzzzz". Call read_knowledge with no arguments to list the notes.')

  const whole = await read(rt, { id: manual.id })
  assert.equal(whole, `${manual.title} (manual, skills/ds-bot-manual/SKILL.md)\n\n${manual.body}`)
  assert.equal(await read(rt, { id: manual.id.slice(0, 8) }), whole, 'a short id reads the same note')
  assert.equal(await read(rt, { id: manual.id, query: 'workbench' }), whole, 'an id reads that note, whatever the query says')
  const cut = await read(rt, { id: long.id })
  const size = 16000
  assert.equal(cut.startsWith(`${long.title} (manual, long)\n\n${long.body.slice(0, size)}`), true)
  assert.match(cut, new RegExp(`\\n\\n\\(${size.toLocaleString('en-US')} of ${long.body.length.toLocaleString('en-US')} characters\\. Read on with read_knowledge, id "${long.id.slice(0, 8)}", from ${size}\\.\\)$`))
  const rest = await read(rt, { id: long.id, from: size })
  assert.equal(rest, `${long.title} (manual, long), from ${size}\n\n${long.body.slice(size)}`)
  assert.equal((await read(rt, { id: long.id, from: long.body.length })).includes('The end.'), false)
  assert.equal(await read(rt, { id: 'never' }), 'No note has the id "never". Call read_knowledge with no arguments to list the notes.')
})

test('the three reads of the page answer through the channel', async (t) => {
  const { rt, call } = setup(t)
  const bundled = bundledNotes()
  const listed = await call('knowledge-list', {})
  assert.equal(listed.ok, true, JSON.stringify(listed))
  const manuals = bundled.filter(item => item.sources[0].kind === 'manual').length
  assert.deepEqual(listed.value.kinds, [{ kind: 'manual', count: manuals }, { kind: 'tech-doc', count: bundled.length - manuals }])
  assert.deepEqual(listed.value.notes.map(item => item.id).sort(), bundled.map(item => item.id).sort())
  assert.equal('body' in listed.value.notes[0], false)
  assert.equal(listed.value.notes[0].title.length > 0, true)
  assert.equal(typeof listed.value.notes[0].updatedAt, 'number')
  const tech = await call('knowledge-list', { kind: 'tech-doc' })
  assert.equal(tech.value.notes.length, bundled.length - manuals)
  assert.equal(tech.value.notes.every(item => item.sources[0].kind === 'tech-doc'), true)
  assert.deepEqual(tech.value.kinds, listed.value.kinds, 'the counts are of the whole knowledge base')

  const found = await call('knowledge-search', { query: 'workbench module' })
  assert.equal(found.ok, true, JSON.stringify(found))
  assert.equal(found.value.notes.length > 0, true)
  assert.equal(found.value.notes.some(item => item.id === bundled.find(note_ => note_.sources[0].ref === 'knowledge/workbench.md').id), true)
  assert.equal(found.value.notes.every(item => typeof item.score === 'number'), true)
  assert.equal(found.value.notes[0].score >= found.value.notes.at(-1).score, true)
  assert.equal('body' in found.value.notes[0], false)
  assert.deepEqual((await call('knowledge-search', { query: 'workbench', kind: 'tech-doc' })).value.notes.every(item => item.sources[0].kind === 'tech-doc'), true)
  assert.deepEqual((await call('knowledge-search', { query: '   ' })).value.notes, [])

  const doc = bundled.find(item => item.sources[0].ref === 'knowledge/workbench.md')
  const one = await call('knowledge-read', { id: doc.id })
  assert.equal(one.ok, true, JSON.stringify(one))
  assert.equal(one.value.note.id, doc.id)
  assert.equal(one.value.note.title, doc.title)
  assert.equal(one.value.note.body, doc.body)
  assert.equal(typeof one.value.note.updatedAt, 'number')

  const missing = await call('knowledge-read', { id: recordIdFor('never-bundled') })
  assert.equal(missing.ok, false)
  assert.match(missing.error.message, /No such note/)
  assert.equal((await call('knowledge-list', { kind: 'nope' })).ok, false)
  assert.equal((await call('knowledge-read', {})).ok, false)
  assert.equal((await call('knowledge-read', { id: 'nope' })).ok, false)
  // Reading changes nothing.
  assert.deepEqual(count(await rt.knowledgeSeed()), [[], [], [], []])
})

test('the knowledge module has a provider and its line is the number of notes', async (t) => {
  const { rt, call } = setup(t)
  const notes = (await call('modules', {})).value.find(module => module.id === 'notes')
  assert.equal(notes.plugin, 'builtin:notes')
  assert.deepEqual(notes.line, { kind: 'knowledge', count: bundledNotes().length })
  assert.equal(notes.on, false)
  assert.equal(rt.teamTools.find(tool => tool.name === 'read_knowledge').description.length > 20, true)
})
