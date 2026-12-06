import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { test } from 'node:test'
import {
  FIELDS, TYPES, contentHashOf, fileNameOf, idOfFileName, isRecordId, metaOf, newRecordId,
  normalizeRecord, parseRecord, recordIdFor, recordUpdatedAt, scopeKind, scopeOf, serializeRecord, slugOf, summarize,
} from '../src/host/data-source/record.js'

const refuse = (run, pattern) => assert.throws(run, error => error?.code === 'bot/invalid' && pattern.test(error.message))
const made = (patch = {}) => normalizeRecord({ type: 'knowledge', scope: 'anbot', title: 'Deploy checks', body: 'Run the real checks before a deploy.', device: 'device-a', created: 1_000, ...patch })
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

test('a new record id is a UUIDv7 that sorts by time; a bundled document gets the same id on every device', async () => {
  const first = newRecordId()
  assert.match(first, /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  assert.notEqual(newRecordId(), first)
  // Two ids in the same millisecond sort by their random bits; the next one is later.
  await new Promise(done => setTimeout(done, 2))
  assert.ok(newRecordId() > first)
  assert.equal(isRecordId(first), true)
  assert.equal(isRecordId('kn_abc'), false)
  assert.equal(isRecordId(first.toUpperCase()), false)
  assert.match(recordIdFor('anbot:skills/ds-bot-manual/SKILL.md'), /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  assert.equal(recordIdFor('anbot:skills/ds-bot-manual/SKILL.md'), recordIdFor('anbot:skills/ds-bot-manual/SKILL.md'))
  assert.notEqual(recordIdFor('anbot:skills/ds-bot-manual/SKILL.md'), recordIdFor('anbot:skills/ds-bot-manual/references/bots.md'))
})

test('a scope is named by its kind: anbot, shared, a project by id or by folder, or a memory scope', () => {
  assert.equal(scopeOf('anbot'), 'anbot')
  assert.equal(scopeOf('shared'), 'shared')
  assert.equal(scopeOf(`project:${resolve('/tmp/a/../b')}`), `project:${resolve('/tmp/b')}`)
  assert.equal(scopeOf('project:proj-a'), 'project:proj-a')
  // Memory keeps its own scopes; the library does not store them.
  assert.equal(scopeOf('team'), undefined)
  assert.deepEqual(['anbot', 'shared', `project:${resolve('/tmp/b')}`, 'project:proj-a', 'team', 'bot:m1', 'group:r1', '', 'project:', 'bot:', 'work:'].map(scopeKind),
    ['anbot', 'shared', 'project', 'project', 'team', 'bot', 'group', undefined, undefined, undefined, undefined])
})

test('a record round-trips through its file: header fields, times in milliseconds, the body exactly', () => {
  const record = normalizeRecord({
    id: recordIdFor('anbot:x'), type: 'doc', scope: 'shared', title: '手册: read me "first" #1', summary: 'One line: yes',
    body: '# Title\n\nLine one\nline two\n\n- a\n', created: 1_000, device: 'device-b',
    sources: [{ kind: 'skill', ref: 'skills/ds-bot-manual/SKILL.md' }],
    updated: { title: { at: 1_000, device: 'device-a' }, body: { at: 2_000, device: 'device-b' } },
  })
  assert.match(record.id, UUID)
  assert.equal(record.updated.title.at, 1_000)
  assert.equal(record.updated.title.device, 'device-a')
  assert.equal(record.updated.body.at, 2_000)
  assert.equal(record.updated.summary.at, 2_000, 'a field without its own version takes the latest version of the record')
  const text = serializeRecord(record)
  assert.match(text, /^---\nid: [0-9a-f-]+\ntype: doc\nscope: shared\n/)
  assert.match(text, /\ncreated: 1970-01-01T00:00:01.000Z\n/)
  assert.equal(text.endsWith('---\n# Title\n\nLine one\nline two\n\n- a\n'), true)
  assert.deepEqual(parseRecord(text), record)
  assert.deepEqual(Object.keys(record.updated).sort(), [...FIELDS].sort())
})

test('a tombstone and a restored record keep their marks, and fields this version does not know survive a rewrite', () => {
  const gone = made({ deleted: true, deletedAt: 5_000, deletedBy: 'device-b', 'x-later': { keep: true } })
  assert.equal(gone.deleted, true)
  const text = serializeRecord(gone)
  assert.match(text, /\ndeleted: true\ndeletedAt: 1970-01-01T00:00:05.000Z\ndeletedBy: device-b\n/)
  assert.match(text, /\nx-later:\n  keep: true\n/)
  assert.deepEqual(parseRecord(text), gone)
  const back = made({ restored: { at: 6_000, device: 'device-c' } })
  assert.deepEqual(parseRecord(serializeRecord(back)), back)
  assert.equal(back.restored.at, 6_000)
})

test('the record of the design note parses as it is written there', () => {
  const parsed = parseRecord([
    '---',
    'id: 019a2f1e-7c3d-7d21-9e5a-2f1c0a6b8d40',
    'type: knowledge            # memory | knowledge | doc | term | norm',
    'scope: project:proj-a',
    'title: 部署前先跑真实检查',
    'created: 2026-12-05T09:00:00Z',
    'updated:',
    '  title: { at: 2026-12-05T09:00:00Z, device: device-a }',
    '  body:  { at: 2026-12-05T10:00:00Z, device: device-b }',
    'sources:',
    '  - { kind: command, ref: "npm test" }',
    'device: device-b',
    'deleted: false',
    '---',
    '正文；一条记录只讲一件事。链接用 [[id]] 或相对路径。',
    '',
  ].join('\n'))
  assert.equal(parsed.id, '019a2f1e-7c3d-7d21-9e5a-2f1c0a6b8d40')
  assert.equal(parsed.type, 'knowledge')
  assert.equal(parsed.scope, 'project:proj-a')
  assert.equal(parsed.title, '部署前先跑真实检查')
  assert.equal(parsed.created, Date.parse('2026-12-05T09:00:00Z'))
  assert.deepEqual(parsed.updated.title, { at: Date.parse('2026-12-05T09:00:00Z'), device: 'device-a' })
  assert.deepEqual(parsed.updated.body, { at: Date.parse('2026-12-05T10:00:00Z'), device: 'device-b' })
  assert.equal(parsed.updated.scope.at, Date.parse('2026-12-05T10:00:00Z'))
  assert.deepEqual(parsed.sources, [{ kind: 'command', ref: 'npm test' }])
  assert.equal(parsed.device, 'device-b')
  assert.equal(parsed.deleted, false)
  assert.equal(parsed.body, '正文；一条记录只讲一件事。链接用 [[id]] 或相对路径。\n')
  assert.equal(parsed.summary, '正文；一条记录只讲一件事。链接用 [[id]] 或相对路径。')
  assert.equal(recordUpdatedAt(parsed), Date.parse('2026-12-05T10:00:00Z'))
})

test('the file name is the id and a short title, and the id comes back out of it', () => {
  const record = made({ id: recordIdFor('anbot:x') })
  assert.equal(fileNameOf(record), `${record.id}-deploy-checks.md`)
  assert.equal(idOfFileName(`${record.id}-deploy-checks.md`), record.id)
  assert.equal(fileNameOf(made({ id: record.id, title: '部署前先跑真实检查' })), `${record.id}.md`)
  assert.equal(fileNameOf(made({ id: record.id, title: 'Read me first: the long way' })), `${record.id}-read-me-first-the-long.md`)
  assert.equal(slugOf('  Multiple   spaces—and dashes! '), 'multiple-spaces-and-dashes')
  assert.equal(idOfFileName('notes.md'), undefined)
  assert.equal(idOfFileName(`${record.id}.tmp`), undefined)
})

test('the content hash follows what a record says, not when or where it was written', () => {
  const one = made({ body: 'Same words' })
  const two = made({ body: 'Same words', device: 'device-z', created: 9_000, updated: { body: { at: 9_999, device: 'device-z' } } })
  assert.equal(contentHashOf(one), contentHashOf(two))
  assert.match(contentHashOf(one), /^[0-9a-f]{64}$/)
  assert.notEqual(contentHashOf(one), contentHashOf(made({ body: 'Other words' })))
  assert.notEqual(contentHashOf(one), contentHashOf(made({ body: 'Same words', title: 'Other title' })))
  assert.notEqual(contentHashOf(one), contentHashOf(made({ body: 'Same words', scope: 'shared' })))
})

test('a summary is the first paragraph of the body, on one line and no longer than 200 characters', () => {
  assert.equal(summarize('# Title\n\n<!-- note -->\n\nFirst para\nsecond line\n\nSecond para\n'), 'First para second line')
  assert.equal(summarize('```\ncode\n```\n\nAfter the code\n'), 'After the code')
  assert.equal(summarize(''), '')
  assert.equal(summarize(`${'字'.repeat(240)}\n`), `${'字'.repeat(199)}…`)
  assert.equal(made({ body: 'Body words here' }).summary, 'Body words here')
  assert.equal(made({ body: 'Body words here', summary: '  Given   summary ' }).summary, 'Given summary')
})

test('a record that cannot be stored is refused with the reason', () => {
  refuse(() => made({ scope: undefined }), /scope/i)
  refuse(() => made({ scope: 'project:' }), /scope/i)
  refuse(() => made({ type: 'norm' }), /Norms/i)
  refuse(() => made({ type: 'memory' }), /memory\.js|memory module/i)
  refuse(() => made({ type: 'nope' }), /type/i)
  refuse(() => made({ title: '  ' }), /title/i)
  assert.equal(made({ title: 'Two\n  lines' }).title, 'Two lines')
  refuse(() => made({ id: 'kn_abc' }), /id/i)
  refuse(() => made({ body: 42 }), /body/i)
  refuse(() => made({ device: 'bad device' }), /device/i)
  refuse(() => made({ sources: [{ kind: 'Bad Kind', ref: 'x' }] }), /source/i)
  refuse(() => made({ deleted: true }), /deletedAt/i)
  assert.deepEqual([...TYPES], ['knowledge', 'doc', 'term'])
  assert.throws(() => parseRecord('no header here'), /header|frontmatter/i)
  assert.throws(() => parseRecord('---\n- just\n- a list\n---\n'), /header|fields/i)
  assert.throws(() => parseRecord('---\nid: kn_x\ntype: doc\nscope: anbot\ntitle: T\n---\nbody'), /id/i)
})

test('the meta of a record is what a list shows, without the body', () => {
  const record = made({ sources: [{ kind: 'skill', ref: 'a/b.md' }] })
  const meta = metaOf(record)
  assert.equal('body' in meta, false)
  assert.equal(meta.id, record.id)
  assert.equal(meta.title, 'Deploy checks')
  assert.equal(meta.summary, 'Run the real checks before a deploy.')
  assert.equal(meta.createdAt, 1_000)
  assert.equal(meta.updatedAt, 1_000)
  assert.equal('updated' in meta, false)
  assert.equal('deletedAt' in meta, false)
  assert.equal(metaOf(made({ deleted: true, deletedAt: 5_000 })).deletedAt, 5_000)
  assert.equal(meta.contentHash, contentHashOf(record))
  assert.deepEqual(meta.sources, [{ kind: 'skill', ref: 'a/b.md' }])
})
