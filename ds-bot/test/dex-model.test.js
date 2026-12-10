import test from 'node:test'
import assert from 'node:assert/strict'
import { DEX_GRADES, detailOf, entriesOf, evidenceRowsOf, filterRows, gradeCounts, sortRoster } from '../src/features/growth/client/dex-model.js'
import { DICTIONARY } from '../src/client/i18n.js'
import { earnedTagsOf } from '../src/features/growth/host/dex-detail.js'

const entry = (id, overrides = {}) => ({
  no: 7, id, name: id, title: '', tier: 'pro', origin: 'builtin', role: 'Engineering', status: 'idle',
  tags: [], avatar: { shape: 'engineer' },
  grade: { letter: 'E', start: 'F', cappedBy: null },
  dims: [{ key: 'completion', lower: 0.61, upper: 0.9, samples: 5, passed: 4 }, { key: 'fit', lower: 0.55, upper: 0.88, samples: 5, passed: 4 }],
  evidence: 5, windowDays: 180, form: null, shiny: false, offers: [], quote: '',
  ...overrides,
})

test('an entry takes the contract shape and keeps only the fields the page reads', () => {
  const shaped = entriesOf([entry('engineer', { extra: 'host-only', tags: [{ kind: 'fixed', text: 'Engineering' }, { kind: 'noise', text: 'x' }] })])
  assert.equal(shaped.length, 1)
  assert.equal(shaped[0].id, 'engineer')
  assert.equal(shaped[0].grade.letter, 'E')
  assert.deepEqual(shaped[0].dims.map(dim => [dim.key, dim.lower, dim.samples, dim.passed]), [
    ['completion', 0.61, 5, 4], ['fit', 0.55, 5, 4],
  ])
  assert.deepEqual(shaped[0].tags, [{ kind: 'fixed', text: 'Engineering' }])
  assert.equal(shaped[0].form, null)
  assert.equal(entriesOf([entry(''), null]).length, 0, 'an entry without an id is not a card')
})

test('a host that cannot fill a field yet still yields an honest card', () => {
  const shaped = entriesOf([{ id: 'new', name: 'New', dims: [], tags: null, offers: null, grade: null }])[0]
  assert.equal(shaped.grade.letter, 'F')
  assert.equal(shaped.grade.start, 'F')
  assert.deepEqual(shaped.dims.map(dim => dim.samples), [0, 0])
  assert.equal(shaped.evidence, 0)
  assert.equal(shaped.windowDays, 180)
  assert.equal(shaped.offers.length, 0)
  assert.equal(shaped.tags.length, 0)
  assert.equal(shaped.origin, null)
})

test('the detail keeps remark, next grade and the no-source fields empty rather than made up', () => {
  const detail = detailOf({
    ...entry('engineer'),
    remark: 'Owns the build',
    lineage: [{ id: 'engineer-base', kind: 'base', name: 'Engineer' }],
    loadout: ['Regression pack', 42],
    quotes: [{ id: 'q1', event: 'complete', text: 'Done.' }],
    entry: 'Works alone at night.',
    next: { letter: 'D', need: [{ kind: 'samples', dim: 'fit', left: 3 }, { kind: 'bound', dim: 'completion', lower: 0.52, line: 0.6 }, { kind: 'days', left: 5 }, { kind: 'closed' }, { kind: 'noise' }] },
  })
  assert.equal(detail.remark, 'Owns the build')
  assert.deepEqual(detail.lineage, [{ id: 'engineer-base', kind: 'base', name: 'Engineer' }])
  assert.deepEqual(detail.loadout, ['Regression pack'])
  assert.equal(detail.entry, 'Works alone at night.')
  assert.deepEqual(detail.next, { letter: 'D', need: [{ kind: 'samples', dim: 'fit', left: 3 }, { kind: 'bound', dim: 'completion', lower: 0.52, line: 0.6 }, { kind: 'days', left: 5 }, { kind: 'closed' }] })
})

test('an earned tag keeps the count its template fills in, and a bad count drops the tag', () => {
  const shaped = entriesOf([entry('engineer', {
    tags: [
      { kind: 'fixed', text: 'research' },
      { kind: 'earned', text: 'First pass ×{count}', count: 7 },
      { kind: 'earned', text: 'First pass ×{count}', count: -1 },
      { kind: 'earned', text: 'First pass ×{count}' },
      { kind: 'earned', text: 'First pass ×{count}', count: '7' },
      { kind: 'earned', text: 'First pass ×{count}', count: 0, extra: 'dropped' },
      { kind: 'remark', text: 'Owns the build', count: 3 },
    ],
  })])[0]
  assert.deepEqual(shaped.tags, [
    { kind: 'fixed', text: 'research' },
    { kind: 'earned', text: 'First pass ×{count}', count: 7 },
    { kind: 'earned', text: 'First pass ×{count}', count: 0 },
    { kind: 'remark', text: 'Owns the build' },
  ])
})

test('a form line keeps each record\'s date, parent and cause, and a record without an id is dropped', () => {
  const detail = detailOf(entry('engineer', {
    lineage: [
      { id: 'base:engineer', kind: 'base', name: 'Engineer', at: '2026-12-01T08:00:00.000Z' },
      { id: 'form:2', kind: 'enhanced', name: 'Engineer', parent: 'base:engineer', at: '2026-12-04T08:00:00.000Z', cause: ['Fit reached B'] },
      { id: 'form:3', kind: 'variant', name: 'Night builder', parent: 'form:2', at: '2026-12-05T08:00:00.000Z', extra: 'host-only' },
      { kind: 'shiny', name: 'No id' },
      null,
    ],
    form: { id: 'form:3', kind: 'variant', name: 'Night builder', extra: 'host-only' },
  }))
  assert.deepEqual(detail.lineage, [
    { id: 'base:engineer', kind: 'base', name: 'Engineer', at: '2026-12-01T08:00:00.000Z' },
    { id: 'form:2', kind: 'enhanced', name: 'Engineer', parent: 'base:engineer', at: '2026-12-04T08:00:00.000Z', cause: ['Fit reached B'] },
    { id: 'form:3', kind: 'variant', name: 'Night builder', parent: 'form:2', at: '2026-12-05T08:00:00.000Z' },
  ])
  assert.deepEqual(detail.form, { id: 'form:3', kind: 'variant', name: 'Night builder' })
  assert.equal(detailOf(entry('engineer', { form: { id: 'x', kind: 'mystery', name: 'X' } })).form.kind, 'base', 'an unknown kind reads as the base kind')
})

test('a quote is shaped by occasion, author and state; one the contract cannot name is dropped', () => {
  const quote = { id: 'q1', event: 'greet', text: 'Ready when you are.', by: 'library', state: 'approved' }
  const detail = detailOf(entry('engineer', {
    quotes: [
      quote,
      { id: 'q2', event: 'complete', text: 'Shipped.', by: 'bot', state: 'pending', formId: 'base:engineer', extra: 'host-only' },
      { id: 'q3', event: 'nonsense', text: 'x', by: 'bot', state: 'pending' },
      { id: 'q4', event: 'fail', text: 'x', by: 'stranger', state: 'pending' },
      { id: 'q5', event: 'fail', text: 'x', by: 'bot', state: 'draft' },
      { id: 'q6', event: 'fail', text: 42, by: 'bot', state: 'pending' },
      { event: 'fail', text: 'no id', by: 'bot', state: 'pending' },
      null,
    ],
  }))
  assert.deepEqual(detail.quotes, [
    quote,
    { id: 'q2', event: 'complete', text: 'Shipped.', by: 'bot', state: 'pending', formId: 'base:engineer' },
  ])
})

test('an offer is shaped with its branches and each branch\'s gate', () => {
  const detail = detailOf(entry('engineer', {
    offers: [
      {
        id: 'offer:1', kind: 'enhanced', at: '2026-12-05T09:00:00.000Z',
        branches: [
          { id: 'b1', title: 'Engineer, reinforced', changes: ['Adds the regression pack', 'Twelve more evaluation cases'] },
          { id: 'b2', title: 'Night builder', changes: ['Signature skill: rebuild'], name: 'Night builder', shape: 'skater', gatedBy: { dim: 'fit', minGrade: 'B' } },
          { id: 'b3', title: 'Overclocked', changes: [], gatedBy: { pack: 'turbo' }, extra: 'host-only' },
          { id: 'b4', title: 'Wrong gate', changes: [], gatedBy: { dim: 'luck', minGrade: 'S' } },
          { id: 'b5', title: 'Wrong gate 2', changes: [], gatedBy: { dim: 'fit' } },
          { id: 'b6', title: 'No list', changes: 'Adds speed' },
          { title: 'No id', changes: [] },
          null,
        ],
        state: 'open',
      },
      { kind: 'variant', branches: [] },
      null,
    ],
  }))
  assert.deepEqual(detail.offers, [{
    id: 'offer:1', kind: 'enhanced', at: '2026-12-05T09:00:00.000Z',
    branches: [
      { id: 'b1', title: 'Engineer, reinforced', changes: ['Adds the regression pack', 'Twelve more evaluation cases'] },
      { id: 'b2', title: 'Night builder', changes: ['Signature skill: rebuild'], name: 'Night builder', shape: 'skater', gatedBy: { dim: 'fit', minGrade: 'B' } },
      { id: 'b3', title: 'Overclocked', changes: [], gatedBy: { pack: 'turbo' } },
      { id: 'b4', title: 'Wrong gate', changes: [] },
      { id: 'b5', title: 'Wrong gate 2', changes: [] },
      { id: 'b6', title: 'No list', changes: [] },
    ],
  }])
  assert.deepEqual(detailOf(entry('engineer', { offers: null })).offers, [])
})

test('a figure keeps the keys of the contract and nothing else; none stays null', () => {
  const { extra: _extra, ...figure } = { frames: 'personas/claude', sizes: [20, 48, 160], layers: 'claude/layers', model: 'claude/model.glb', paletteSeed: 7, extra: 'host-only' }
  assert.deepEqual(entriesOf([entry('engineer', { figure: { ...figure, extra: 'host-only' } })])[0].figure, figure)
  // A size that is not a positive pixel count and a seed that is not a number are not kept.
  assert.deepEqual(entriesOf([entry('engineer', { figure: { sizes: [48, -2, '160'], paletteSeed: 'x' } })])[0].figure, { sizes: [48] })
  assert.equal(entriesOf([entry('engineer', { figure: 'not a figure' })])[0].figure, null)
  assert.equal(entriesOf([entry('engineer')])[0].figure, null)
})

test('every earned tag the host can emit has a word in every language the page speaks', () => {
  const hostTags = earnedTagsOf(Array.from({ length: 5 }, () => ({ fitItems: [{ key: 'firstPass', ok: true }] })))
  assert.equal(hostTags.length, 1)
  for (const [locale, dictionary] of Object.entries(DICTIONARY)) {
    const word = dictionary[hostTags[0].text]
    assert.equal(typeof word, 'string', `${locale} is missing the earned tag`)
    assert.match(word, /\{count\}/, `${locale} keeps the count placeholder`)
    assert.notEqual(word, hostTags[0].text, `${locale} leaves the earned tag untranslated`)
  }
})

test('the filters narrow grade, shiny and evolvable, and keep the selected Bot when it survives', () => {
  const rows = [
    entry('a', { grade: { letter: 'A', start: 'A', cappedBy: null }, shiny: true }),
    entry('b', { grade: { letter: 'C', start: 'B', cappedBy: 'fit' }, offers: [{ id: 'offer', kind: 'enhanced', branches: [] }] }),
    entry('c', { grade: { letter: 'F', start: 'F', cappedBy: null }, evidence: 0 }),
  ]
  assert.deepEqual(filterRows(rows, { grade: 'F' }).map(row => row.id), ['c'])
  assert.deepEqual(filterRows(rows, { shiny: true }).map(row => row.id), ['a'])
  assert.deepEqual(filterRows(rows, { evolvable: true }).map(row => row.id), ['b'])
  assert.deepEqual(filterRows(rows, { grade: 'all' }).map(row => row.id), ['a', 'b', 'c'])
  assert.deepEqual(gradeCounts(rows), [1, 0, 0, 1, 0, 1])
})

test('the roster sorts by grade and evidence in either direction', () => {
  const rows = [
    entry('a', { grade: { letter: 'C', start: 'F', cappedBy: null }, evidence: 9 }),
    entry('b', { grade: { letter: 'A', start: 'A', cappedBy: null }, evidence: 30 }),
    entry('c', { grade: { letter: 'F', start: 'F', cappedBy: null }, evidence: 0 }),
  ]
  assert.deepEqual(sortRoster(rows).map(row => row.id), ['c', 'a', 'b'])
  assert.deepEqual(sortRoster(rows, { grade: 'desc' }).map(row => row.id), ['b', 'a', 'c'])
  assert.deepEqual(sortRoster(rows, { evidence: 'desc' }).map(row => row.id), ['c', 'a', 'b'])
  assert.deepEqual(sortRoster(rows, { grade: 'desc', evidence: 'desc' }).map(row => row.id), ['b', 'a', 'c'])
})

test('evidence rows keep their recorded facts and drop unknown ones', () => {
  const rows = evidenceRowsOf([
    {
      id: 'goal:1', at: '2026-12-04T10:00:00.000Z', source: 'goal', ref: { type: 'stage', id: 's1' },
      outcome: 'done', completion: true,
      fit: { rework: 1, corrections: 0, violations: 2, overBudget: null, overTime: false, ok: false },
      fitItems: [{ key: 'firstPass', ok: false, ref: 'task-1' }, { key: 'blindSpot', ok: true }],
      blind: false, difficulty: 2, predict: { info: 0.2, success: 0.9, by: 'assessor', at: '2026-12-01' },
      model: 'test-model',
    },
    { id: '', at: 'x' },
  ])
  assert.equal(rows.length, 1)
  assert.deepEqual(rows[0].fit, { rework: 1, corrections: 0, violations: 2, overBudget: null, overTime: false, ok: false })
  assert.deepEqual(rows[0].fitItems, [{ key: 'firstPass', ok: false, ref: 'task-1' }])
  assert.deepEqual(rows[0].predict, { info: 0.2, success: 0.9, by: 'assessor', at: '2026-12-01' })
  assert.equal('model' in rows[0], false, 'host-only fields stay out of the page')
})

test('an empty host answer is an empty page, not an error', () => {
  assert.deepEqual(entriesOf(null), [])
  assert.deepEqual(evidenceRowsOf(undefined), [])
  assert.equal(detailOf({}).grade.letter, 'F')
  assert.deepEqual(DEX_GRADES, ['F', 'E', 'D', 'C', 'B', 'A'])
})
