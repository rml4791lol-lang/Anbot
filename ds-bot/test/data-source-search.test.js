import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createRuntime } from '../index.js'
import { createLibrary } from '../src/host/data-source/library.js'
import { indexedTerm, rankHits, termsOf } from '../src/host/data-source/search.js'
import { recordIdFor } from '../src/host/data-source/record.js'
import { fakeContext } from './fake-ctx.js'
import { removeHome } from './tmp-home.mjs'

const PLUGIN = dirname(dirname(fileURLToPath(import.meta.url)))
const TEAM = {
  version: 1,
  mainBotIds: ['m1'],
  bots: { m1: { id: 'm1', sessionId: 'm1', name: 'Anbot', role: '', instructions: '', createdAt: 1 } },
  rooms: {}, exchanges: [], exchangeTurns: {}, questions: {},
}
const doc = (id, title, body, summary = '') => ({ id, title, summary, body, updatedAt: Number(id) })
const ids = hits => hits.map(hit => hit.id)

function home() {
  const dir = mkdtempSync(join(tmpdir(), 'dsb-data-source-search-'))
  writeFileSync(join(dir, 'state.json'), JSON.stringify(TEAM))
  return dir
}
function host(t, dir = home()) {
  const ctx = fakeContext()
  const rt = createRuntime(ctx, { home: dir })
  t.after(async () => { await ctx.dispose(); removeHome(dir) })
  return { home: dir, ctx, ds: rt.dataSource }
}

// Every Markdown file Anbot bundles for its Bots, as the knowledge base will hold it.
function bundled() {
  const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap(entry => (entry.isDirectory() ? files(join(dir, entry.name)) : entry.name.endsWith('.md') ? [join(dir, entry.name)] : []))
  const docs = []
  for (const path of [...files(join(PLUGIN, 'src', 'features', 'skills', 'host', 'skills')), ...files(join(PLUGIN, '..', 'docs', 'dev'))]) {
    const text = readFileSync(path, 'utf8')
    const title = /^#{1,6}\s+(.+)$/m.exec(text)?.[1]?.trim() ?? relative(PLUGIN, path)
    docs.push({ ref: relative(PLUGIN, path).split('\\').join('/'), title, text })
  }
  return docs
}
const EXTRA = [
  ['Case', 'Case folding', 'École UEFA İstanbul ΣΣΣ ßstraße. Deploy often.'],
  ['Emoji', 'Emoji and dashes', 'Ship it 🚀 now. A deploy—done—is a deploy… done.'],
  ['Kana', 'かなと漢字', '記憶の検索。ワークフローを実行する。ワークフロー一覧。'],
  ['Memory', '记忆与召回', '记忆由 memory.js 保管。召回按 BM25 排序。工作台里有知识库。'],
  ['Runs', 'Workflow runs', 'workflow_run starts a run. workflow_list lists them. A run can wait.'],
  ['Nothing', 'Nothing to see', 'lorem ipsum dolor sit amet consectetur'],
]
const QUERIES = [
  'memory', '记忆', '召回', '工作台', 'Bot', 'read_own_chat', 'bot_remember', 'deploy', 'Anbot', '群聊', 'the', 'a', 'DSH',
  'workflow run', 'workflow_run', '技能', '评审', 'anbot/ 工作流', 'MCP', 'mcp', 'UI', 'école', 'ECOLE', 'İstanbul', 'ß', '🚀',
  'deploy—now', '検索', 'ワークフロー', 'かな', '。', 'npm test', 'v0.0.6', '§', '🐱', 'workflow', 'Workflow', 'run', 'runs', 'it', 'knowledge base',
  '知识库 记忆', '记忆 召回 BM25', 'x', '__never_there__', '  ', 'ÜEFA', 'ΣΣΣ', 'ınstagram', 'lorem ipsum',
]

test('the words of a query are lower-cased, unique and few; the index takes only words of three or more characters', () => {
  assert.deepEqual(termsOf('  Deploy   checks deploy BOT '), ['deploy', 'checks', 'bot'])
  assert.deepEqual(termsOf(undefined), [])
  assert.equal(termsOf('one two three four five six seven eight nine ten').length, 8)
  assert.equal(indexedTerm('deploy'), true)
  assert.equal(indexedTerm('工作台'), true)
  assert.equal(indexedTerm('ワークフロー'), true)
  assert.equal(indexedTerm('bot_remember'), true)
  assert.equal(indexedTerm('.anbot/'), true, 'the tokenizer keeps every character')
  assert.equal(indexedTerm('记忆'), false, 'two characters are under the trigram')
  assert.equal(indexedTerm('🚀'), false)
  assert.equal(indexedTerm('it'), false)
})
test('records with every word come first, then those with the most; a word in the title counts more', () => {
  const docs = [
    doc('4', 'Deploy', 'Checks before you deploy. Deploy checks.'),
    doc('3', 'Checks', 'Run the checks before a deploy.'),
    doc('2', 'Other', 'Nothing about it here.'),
    doc('1', 'Deploy checks', 'A deploy needs checks.'),
  ]
  assert.deepEqual(rankHits(docs, termsOf('deploy checks')).map(hit => hit.doc.id), ['1', '4', '3'])
  // No record has both words, so every record with one of them is shown, best first:
  // the three with "checks" (a title hit ahead, the longer record behind), then the one
  // that only mentions "nothing" once in its body.
  assert.deepEqual(rankHits(docs, termsOf('checks nothing')).map(hit => hit.doc.id), ['1', '3', '2', '4'])
  assert.deepEqual(rankHits(docs, termsOf('nothing')).map(hit => hit.doc.id), ['2'])
  assert.deepEqual(rankHits(docs, termsOf('')), [])
  assert.deepEqual(rankHits(docs, termsOf('zebra')), [])
  const later = rankHits([{ ...doc('5', 'Same', 'Deploy deploy deploy.'), updatedAt: 9 }, { ...doc('6', 'Same', 'Deploy deploy deploy.'), updatedAt: 10 }], termsOf('deploy'))
  assert.deepEqual(later.map(hit => hit.doc.id), ['6', '5'], 'an equal score goes to the newer record')
})

test('search finds what a scope can see, best first, with what a list shows', async (t) => {
  const { ds } = host(t)
  const project = process.platform === 'win32' ? 'C:\\projects\\search' : '/tmp/projects/search'
  const a = await ds.put('anbot', { type: 'knowledge', title: 'Deploy checks', body: 'Run the real checks before a deploy.' })
  const b = await ds.put('anbot', { type: 'doc', title: 'Release notes', body: 'What changed. Deploy after the checks.' })
  await ds.put('shared', { type: 'knowledge', title: 'Shared rule', body: 'Never deploy on a Friday.' })
  await ds.put(`project:${project}`, { type: 'knowledge', title: 'Project deploy', body: 'This project deploys on Tuesday.' })
  const found = await ds.search('anbot', 'deploy')
  assert.deepEqual(ids(found), [a.id, b.id])
  assert.equal(found[0].title, 'Deploy checks')
  assert.equal(found[0].summary, 'Run the real checks before a deploy.')
  assert.equal(found[0].path, a.path)
  assert.equal(typeof found[0].score, 'number')
  assert.equal('body' in found[0], false)
  assert.deepEqual(ids(await ds.search('shared', 'deploy')).length, 3, 'shared reads anbot too')
  assert.equal((await ds.search(`project:${project}`, 'deploy')).length, 4)
  assert.deepEqual(ids(await ds.search('anbot', 'deploy', 1)), [a.id])
  assert.deepEqual(ids(await ds.search('anbot', 'deploy', { limit: 1 })), [a.id])
  assert.deepEqual(ids(await ds.search('anbot', 'deploy', 0)), [a.id], 'a limit under one still gives one')
  assert.deepEqual(await ds.search('anbot', 'friday'), [], 'a narrower scope does not leak into a wider one')
  assert.deepEqual(await ds.search('anbot', '   '), [])
  assert.deepEqual(await ds.search('anbot', 'zebra'), [])
  await assert.rejects(ds.search('nope', 'x'), /scope/i)
  // A deleted record is not found.
  await ds.put('anbot', { id: a.id, deleted: true })
  assert.deepEqual(ids(await ds.search('anbot', 'deploy')), [b.id])
})

test('a query mixing a short word with a long one finds the same records with and without the index', async (t) => {
  const dir = home()
  const first = host(t, dir)
  const long = await first.ds.put('anbot', { type: 'doc', title: 'Long word only', body: '这里只有知识库。' })
  const short = await first.ds.put('anbot', { type: 'doc', title: 'Short word only', body: '这里只有记忆。' })
  const withIndex = ids(await first.ds.search('anbot', '知识库 记忆', 100)).sort()
  assert.equal(existsSync(join(dir, 'library', '.index', 'library.sqlite')), true, 'the index is there')
  assert.deepEqual(withIndex, [long.id, short.id].sort(), 'a record holding only the short word is found too')
  await first.ctx.dispose()
  const scanned = createLibrary({ home: dir, openIndex: async () => null })
  t.after(() => scanned.close())
  assert.deepEqual(ids(await scanned.search('anbot', '知识库 记忆', 100)).sort(), withIndex, 'without the index the answer is the same')
})

test('the search answers the same with the index, after the index is deleted and rebuilt, and without one', async (t) => {
  const dir = home()
  const first = host(t, dir)
  const sources = [
    ...bundled(),
    ...EXTRA.map(([ref, title, text]) => ({ ref: `extra/${ref}.md`, title, text })),
    { ref: 'extra/Zebra.md', title: 'Added late', text: 'A zebra of a record.' },
  ]
  assert.ok(sources.length > 20, 'the plugin bundles its manuals')
  for (const source of sources) {
    await first.ds.put('anbot', { id: recordIdFor(`anbot:${source.ref}`), type: 'doc', title: source.title, body: source.text, sources: [{ kind: 'skill', ref: source.ref }] })
  }
  const queries = [...QUERIES, 'zebra']
  const answers = {}
  for (const query of queries) answers[query] = ids(await first.ds.search('anbot', query, 100))
  for (const query of ['memory', '记忆', '工作台', 'deploy', 'workflow_run', 'the']) assert.ok(answers[query].length > 0, `${query} finds something`)
  assert.deepEqual(answers.zebra, [recordIdFor('anbot:extra/Zebra.md')])
  assert.deepEqual(answers.__never_there__, [])
  assert.deepEqual(answers['  '], [])
  assert.equal(existsSync(join(dir, 'library', '.index', 'library.sqlite')), true)
  const total = (await first.ds.list('anbot')).length
  assert.equal(total, sources.length)

  const same = async (ds, label) => {
    for (const query of queries) assert.deepEqual(ids(await ds.search('anbot', query, 100)), answers[query], `${label}: ${query}`)
    assert.equal((await ds.list('anbot')).length, total)
  }

  // The index is not the truth: delete it and the next start builds it again from the files.
  await first.ctx.dispose()
  rmSync(join(dir, 'library', '.index'), { recursive: true, force: true })
  const rebuilt = host(t, dir)
  await same(rebuilt.ds, 'rebuilt after the index was deleted')

  // Asked for in place: the index is dropped and made again.
  await rebuilt.ds.reindex()
  await same(rebuilt.ds, 'rebuilt on request')
  await rebuilt.ctx.dispose()

  // Where SQLite is not there, every record is read and the answer is the same.
  const scanned = createLibrary({ home: dir, openIndex: async () => null })
  t.after(() => scanned.close())
  await same(scanned, 'without an index')
  assert.equal(existsSync(join(dir, 'library', '.index', 'library.sqlite')), true, 'reading alone rebuilds nothing')
})
