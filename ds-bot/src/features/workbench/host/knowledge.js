// The knowledge base: the manuals and technical notes Anbot ships with, registered as
// records of the unified data source in the anbot scope (issue #160), with the tool a Bot
// reads them by and the three reads its page makes.
//
// The notes are read from the plugin package: every skill under src/features/skills/host/skills/ (its
// SKILL.md and its references) and the copies of the technical notes in knowledge/
// (scripts/build-knowledge.mjs). The first read of a knowledge base registers them, once
// per run of the host: a new note is added, a changed one rewritten and one the bundle
// no longer has retired. The records are the person's after that: nothing here imports
// what is in the person's own DSH, and a note deleted by hand stays deleted.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { contentHashOf, invalid, isRecordId, metaOf, normalizeRecord, recordIdFor, summarize } from '../../../host/data-source/record.js'
import { SEARCH_MAX } from '../../../host/data-source/search.js'

// The only scope the knowledge base reads and writes in this version.
export const SCOPE = 'anbot'
// Where a bundled note comes from: a skill (its SKILL.md and references) or a technical
// note. The page groups the notes by it.
export const KINDS = ['manual', 'tech-doc']

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..')
const FRONT = /^---\n([\s\S]*?)\n---\n?/
const markdown = folder => (existsSync(folder) ? readdirSync(folder).filter(name => name.endsWith('.md')).sort() : [])
const NOTHING = { added: [], updated: [], removed: [], restored: [] }

// "ds-bot-manual" reads as "DS Bot manual".
const titleOfName = (name) => {
  const words = name.replace(/ds-bot/g, 'Anbot').split(/[-_\s]+/).filter(Boolean)
  return words.map((word, at) => (at > 0 || word === 'Anbot' ? word : word.charAt(0).toUpperCase() + word.slice(1))).join(' ')
}

// One bundled file as the record it is registered as. The title is the note's heading, or
// a skill's name; the summary is a skill's description or the first paragraph; the body
// is what follows the frontmatter. A skill's frontmatter is read a line at a time, as
// the skill loaders read it: a description may hold a colon.
function noteOf(file, ref, kind) {
  const text = readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
  const front = FRONT.exec(text)
  const body = (front === null ? text : text.slice(front[0].length)).trim()
  const meta = Object.fromEntries((front?.[1] ?? '').split('\n').map(line => /^(\w[\w-]*):\s*(.+)$/.exec(line.trim())?.slice(1) ?? []).filter(pair => pair.length === 2))
  const heading = /^# (.+)$/m.exec(body)?.[1]?.trim()
  const summary = String(meta.description ?? '').replace(/\s+/g, ' ').trim()
  return {
    id: recordIdFor(ref),
    type: 'knowledge',
    scope: SCOPE,
    title: heading || titleOfName(String(meta.name ?? ref)),
    summary: summary || summarize(body),
    body,
    sources: [{ kind, ref }],
    bundled: true,
  }
}

// Every note of the bundle, skills first, in the order of their folders.
export function bundledNotes() {
  const skills = join(PLUGIN, 'src', 'features', 'skills', 'host', 'skills')
  const notes = []
  for (const skill of readdirSync(skills).sort()) {
    if (!existsSync(join(skills, skill, 'SKILL.md'))) continue
    notes.push(noteOf(join(skills, skill, 'SKILL.md'), `skills/${skill}/SKILL.md`, 'manual'))
    for (const name of markdown(join(skills, skill, 'references'))) notes.push(noteOf(join(skills, skill, 'references', name), `skills/${skill}/references/${name}`, 'manual'))
  }
  for (const name of markdown(join(PLUGIN, 'knowledge'))) notes.push(noteOf(join(PLUGIN, 'knowledge', name), `knowledge/${name}`, 'tech-doc'))
  return notes
}

export const kindOf = note => note.sources?.[0]?.kind ?? 'note'

// Brings the knowledge base in step with a bundle. A record the bundle gave has
// `bundled: true`; a delete the sync made has `retired: true` on top, which is what
// tells it from a delete a person made.
export async function syncKnowledge(dataSource, notes) {
  const result = { added: [], updated: [], removed: [], restored: [] }
  const live = new Map((await dataSource.list(SCOPE, { type: 'knowledge' })).map(note => [note.id, note]))
  const tombs = new Map((await dataSource.list(SCOPE, { type: 'knowledge', deleted: true })).map(note => [note.id, note]))
  const bundled = new Set()
  for (const note of notes) {
    bundled.add(note.id)
    const current = live.get(note.id)
    if (current !== undefined) {
      if (current.contentHash !== contentHashOf(normalizeRecord(note, { device: SCOPE }))) {
        await dataSource.put(SCOPE, note)
        result.updated.push(note.id)
      }
      continue
    }
    const tomb = tombs.get(note.id)
    // Deleted by hand: that stands, whatever the bundle says now.
    if (tomb !== undefined && tomb.retired !== true) continue
    await dataSource.put(SCOPE, tomb === undefined ? note : { ...note, deleted: false, retired: false })
    result[tomb === undefined ? 'added' : 'restored'].push(note.id)
  }
  for (const [id, note] of live) {
    if (bundled.has(id) || note.bundled !== true) continue
    await dataSource.put(SCOPE, { id, deleted: true, retired: true })
    result.removed.push(id)
  }
  return result
}

// ---- What a Bot reads -------------------------------------------------------

const LIST_MAX = 80
const HITS_MAX = 12
const SNIPPET_MAX = 200
const READ_MAX = 16000
const QUERY_MAX = 120
const LABELS = { manual: 'Bot manuals', 'tech-doc': 'Technical docs' }
const output = { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: String(value) }] }
const short = note => note.id.slice(0, 8)
const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`
const escapeRe = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// The words around the first of the search words in the body, or the summary when only
// the title and the summary have them.
function snippetOf(note, terms) {
  const at = terms.map(term => note.body.search(new RegExp(escapeRe(term), 'i'))).filter(found => found !== -1).sort((a, b) => a - b)[0]
  if (at === undefined) return note.summary
  const from = Math.max(0, at - 60)
  const to = Math.min(note.body.length, at + SNIPPET_MAX - (at - from))
  return `${from > 0 ? '…' : ''}${note.body.slice(from, to).replace(/\s+/g, ' ').trim()}${to < note.body.length ? '…' : ''}`
}

function listText(notes) {
  if (notes.length === 0) return 'The knowledge base is empty.'
  const groups = new Map()
  for (const note of notes.slice(0, LIST_MAX)) groups.set(kindOf(note), [...(groups.get(kindOf(note)) ?? []), note])
  const more = notes.length - Math.min(notes.length, LIST_MAX)
  return [
    `The knowledge base has ${count(notes.length, 'note')}. Search with query, or read one whole with its id.`,
    ...[...groups].flatMap(([kind, items]) => ['', `${LABELS[kind] ?? kind} (${items.length})`, ...items.map(note => `- ${note.title} [id ${short(note)}]`)]),
    ...(more > 0 ? ['', `(${count(more, 'more note')} not listed; a search finds them.)`] : []),
  ].join('\n')
}

async function searchText(dataSource, query) {
  const hits = await dataSource.search(SCOPE, query, HITS_MAX)
  if (hits.length === 0) return `No note matches "${query}". Call read_knowledge with no arguments to list the notes.`
  const terms = [...new Set(query.toLowerCase().split(/\s+/).filter(Boolean))]
  const lines = []
  for (const hit of hits) {
    const record = await dataSource.get(SCOPE, hit.id)
    lines.push(`- ${hit.title} [id ${short(hit)}]`, `  ${record === undefined ? hit.summary : snippetOf(record, terms)}`)
  }
  const more = hits.length === HITS_MAX ? ' More may match: add a word to narrow it.' : ''
  return [`${hits.length} note${hits.length === 1 ? ' matches' : 's match'} "${query}", best first. Read one whole with its id.${more}`, '', ...lines].join('\n')
}

// A note by its id, or by enough of its id to name only one.
async function byId(dataSource, id) {
  const record = isRecordId(id) ? await dataSource.get(SCOPE, id) : undefined
  if (record !== undefined) return { record }
  const near = (await dataSource.list(SCOPE, { type: 'knowledge' })).filter(note => note.id.startsWith(id))
  return near.length === 1 ? { record: await dataSource.get(SCOPE, near[0].id) } : near.length === 0 ? {} : { several: true }
}

async function readText(dataSource, id, from) {
  const { record, several } = await byId(dataSource, id)
  if (record === undefined) {
    return several === true
      ? `Several notes start with "${id}". Use more of it.`
      : `No note has the id "${id}". Call read_knowledge with no arguments to list the notes.`
  }
  const source = record.sources[0]
  const head = `${record.title} (${source === undefined ? 'note' : `${source.kind}, ${source.ref}`})${from === 0 ? '' : `, from ${from}`}`
  if (from >= record.body.length) return `${head}\n\nThat is the end of the note.`
  const part = record.body.slice(from, from + READ_MAX)
  const end = from + part.length
  return [
    head, '', part,
    ...(end < record.body.length ? ['', `(${end.toLocaleString('en-US')} of ${record.body.length.toLocaleString('en-US')} characters. Read on with read_knowledge, id "${short(record)}", from ${end}.)`] : []),
  ].join('\n')
}

// The notes of each kind, the kinds Anbot bundles first.
function kindsOf(notes) {
  const counts = new Map()
  for (const note of notes) counts.set(kindOf(note), (counts.get(kindOf(note)) ?? 0) + 1)
  return [...counts].map(([kind, total]) => ({ kind, count: total }))
    .sort((a, b) => (KINDS.includes(a.kind) ? KINDS.indexOf(a.kind) : KINDS.length) - (KINDS.includes(b.kind) ? KINDS.indexOf(b.kind) : KINDS.length))
}

export function install(rt) {
  // The bundle is registered once per run of the host, at the first read. A host that
  // only reads the team cannot write: it lists what the library already holds. A
  // registration that fails is logged and tried again at the next read.
  let done
  const seed = () => {
    const task = rt.readOnly?.() !== undefined ? Promise.resolve(NOTHING) : syncKnowledge(rt.dataSource, bundledNotes())
    done = task.catch((error) => {
      rt.warn?.('ds-bot: the knowledge base could not be registered: %s', error?.message ?? error)
      done = undefined
    })
    return task
  }
  // Resolves when the knowledge base can be read, whether or not the registration went
  // through.
  const ready = () => done ?? (seed(), done)

  const all = async () => {
    await ready()
    return rt.dataSource.list(SCOPE, { type: 'knowledge' })
  }
  // `notes` is every note; `kind` narrows them, and has to be a kind the base knows.
  const ofKind = async (notes, kind) => {
    if (kind === undefined || kind === '') return notes
    if (!KINDS.includes(kind) && !notes.some(note => kindOf(note) === kind)) throw invalid(`No note is of the kind "${kind}"`)
    return notes.filter(note => kindOf(note) === kind)
  }

  Object.assign(rt, {
    knowledgeSeed: seed,
    knowledgeReady: ready,
    async knowledgeEndpoint(endpoint, body = {}) {
      const { kind } = body
      if (kind !== undefined && typeof kind !== 'string') throw invalid('A kind is a word such as manual or tech-doc')
      switch (endpoint) {
        case 'knowledge-list': {
          const notes = await all()
          return { notes: await ofKind(notes, kind), kinds: kindsOf(notes) }
        }
        case 'knowledge-search': {
          const query = typeof body.query === 'string' ? body.query.trim().slice(0, QUERY_MAX) : ''
          const notes = await all()
          if (query === '') return { notes: [] }
          await ofKind(notes, kind)
          const found = await rt.dataSource.search(SCOPE, query, SEARCH_MAX)
          return { notes: await ofKind(found, kind) }
        }
        case 'knowledge-read': {
          if (!isRecordId(body.id)) throw invalid('A note id is a UUID')
          await ready()
          const record = await rt.dataSource.get(SCOPE, body.id)
          if (record === undefined) throw invalid('No such note')
          return { note: { ...metaOf(record), body: record.body } }
        }
        default:
          throw invalid('No such knowledge read')
      }
    },
  })

  rt.teamTools.push(defineTool({
    name: 'read_knowledge',
    description: 'Search the knowledge base, Anbot\'s own manuals and technical notes, or read one note whole. Use it before explaining how Anbot works or how a feature is built. With no arguments, it lists what is there.',
    parameters: {
      query: { type: 'string', description: 'Words to look for, separated by spaces. The notes that match best come first' },
      id: { type: 'string', description: 'The id of one note to read whole, as a search or the list shows' },
      from: { type: 'integer', description: 'Where to continue a long note, as the previous result says; omit for the start' },
    },
    output,
    async execute(args, exec) {
      await rt.load()
      if (rt.botOf(rt.selfOf(exec.agent?.id)) === undefined) return 'Only Bots on the team read the knowledge base.'
      await ready()
      const ds = rt.dataSource
      const id = typeof args.id === 'string' ? args.id.trim() : ''
      const query = typeof args.query === 'string' ? args.query.trim().slice(0, QUERY_MAX) : ''
      const from = Number.isFinite(args.from) ? Math.max(0, Math.trunc(args.from)) : 0
      if (id !== '') return readText(ds, id, from)
      if (query !== '') return searchText(ds, query)
      return listText(await ds.list(SCOPE, { type: 'knowledge' }))
    },
  }))
}
