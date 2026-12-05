import test from 'node:test'
import assert from 'node:assert/strict'
import { DEX_GRADES, detailOf, entriesOf, evidenceRowsOf, filterRows, gradeCounts, sortRoster } from '../src/client/dex-model.js'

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
    next: { letter: 'D', need: [{ kind: 'samples', dim: 'fit', left: 3 }, { kind: 'bound', dim: 'completion', lower: 0.52, line: 0.6 }, { kind: 'closed' }, { kind: 'noise' }] },
  })
  assert.equal(detail.remark, 'Owns the build')
  assert.deepEqual(detail.lineage, [{ id: 'engineer-base', kind: 'base', name: 'Engineer' }])
  assert.deepEqual(detail.loadout, ['Regression pack'])
  assert.equal(detail.entry, 'Works alone at night.')
  assert.deepEqual(detail.next, { letter: 'D', need: [{ kind: 'samples', dim: 'fit', left: 3 }, { kind: 'bound', dim: 'completion', lower: 0.52, line: 0.6 }, { kind: 'closed' }] })
})

test('the filters narrow grade, shiny and evolvable, and keep the selected Bot when it survives', () => {
  const rows = [
    entry('a', { grade: { letter: 'A', start: 'A', cappedBy: null }, shiny: true }),
    entry('b', { grade: { letter: 'C', start: 'B', cappedBy: 'fit' }, offers: [{ id: 'offer', branches: [] }] }),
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
