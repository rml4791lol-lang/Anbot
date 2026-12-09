import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DAY_MS, evaluateGrade, isGrade, replayGrade, wilson } from '../src/features/growth/host/growth-grade.js'

// The scenarios of ds-bot/dev/grade-sim.py, with the results of the design note's
// table (docs/plans/2026-12-03-evolution-and-grades.md §3). Each row of that table is
// named in the test it becomes.
const OK = [1, 1]
const FAIL = [0, 1]
const DIRTY = [1, 0]
const BAD = [0, 0]

const pointsOf = (outcomes, startDay = 0) => outcomes.map(([completion, fit], index) => ({
  at: (startDay + index + 1) * DAY_MS,
  completion: completion === 0 ? false : true,
  fit: fit === 0 ? false : true,
}))

const run = (start, outcomes, { startDay = 0 } = {}) => {
  const points = pointsOf(outcomes, startDay)
  const result = replayGrade({ start, points, now: points.length > 0 ? points[points.length - 1].at : startDay * DAY_MS })
  return {
    letter: result.letter,
    changes: result.changes.map(change => `${Math.round(change.at / DAY_MS)}:${change.from}>${change.to}`).join(' '),
  }
}

// Exactly numerator/denominator of the units succeed, spread evenly; a failed unit
// is also not fit-clean (grade-sim.py's `spread`).
const spread = (numerator, denominator, count) => Array.from({ length: count }, (_, k) => ((k * numerator) % denominator < numerator ? OK : BAD))

test('F start, every unit clean: 3 E, 5 D, 8 C, 12 B, 30 A (table row 1)', () => {
  const result = run('F', Array.from({ length: 80 }, () => OK))
  assert.equal(result.letter, 'A')
  assert.equal(result.changes, '3:F>E 5:E>D 8:D>C 12:C>B 30:B>A')
})

test('B start, every unit clean: 30 A, and no earlier change (table row 2)', () => {
  const result = run('B', Array.from({ length: 80 }, () => OK))
  assert.equal(result.letter, 'A')
  assert.equal(result.changes, '30:B>A')
})

test('B start, every unit fails: 11 C, 15 D, 22 E (table row 3)', () => {
  const result = run('B', Array.from({ length: 60 }, () => FAIL))
  assert.equal(result.letter, 'E')
  assert.equal(result.changes, '11:B>C 15:C>D 22:D>E')
})

test('B start, fit never clean: 11 C, 15 D, 22 E (table row 3)', () => {
  const result = run('B', Array.from({ length: 60 }, () => DIRTY))
  assert.equal(result.letter, 'E')
  assert.equal(result.changes, '11:B>C 15:C>D 22:D>E')
})

test('A start, everything fails: 12 B, 13 C, 21 D, 31 E (table row 4)', () => {
  const result = run('A', Array.from({ length: 40 }, () => BAD))
  assert.equal(result.letter, 'E')
  assert.equal(result.changes, '12:A>B 13:B>C 21:C>D 31:D>E')
})

test('F start, success rate 50%: stays F (table row 5)', () => {
  const result = run('F', spread(1, 2, 400))
  assert.equal(result.letter, 'F')
  assert.equal(result.changes, '')
})

test('F start, success rate 70%: reaches D (table row 6)', () => {
  const result = run('F', spread(7, 10, 400))
  assert.equal(result.letter, 'D')
  assert.equal(result.changes, '17:F>E 61:E>D')
})

for (const rate of [85, 90, 93]) {
  test(`F start, success rate ${rate}%: reaches B (table row 7)`, () => {
    const numerator = rate === 85 ? 17 : rate === 90 ? 9 : 93
    const denominator = rate === 85 ? 20 : rate === 90 ? 10 : 100
    const result = run('F', spread(numerator, denominator, 400))
    assert.equal(result.letter, 'B')
    assert.equal(result.changes, rate === 85 ? '7:F>E 12:E>D 27:D>C 174:C>B'
      : rate === 90 ? '7:F>E 9:E>D 18:D>C 48:C>B'
        : '7:F>E 9:E>D 13:D>C 28:C>B')
  })
}

test('F start, success rate 95%: the 100th task reaches A (table row 8)', () => {
  const result = run('F', spread(19, 20, 400))
  assert.equal(result.letter, 'A')
  assert.equal(result.changes, '7:F>E 9:E>D 13:D>C 20:C>B 100:B>A')
})

test('F start, success rate 90% with fit always clean: the 129th task reaches A (table row 9)', () => {
  const result = run('F', Array.from({ length: 400 }, (_, k) => ((k * 9) % 10 < 9 ? OK : FAIL)))
  assert.equal(result.letter, 'A')
  assert.equal(result.changes, '5:F>E 7:E>D 10:D>C 21:C>B 129:B>A')
})

test('after A, 14 failures in a row drop one grade to B (table row 10)', () => {
  const result = run('F', [...Array.from({ length: 40 }, () => OK), ...Array.from({ length: 25 }, () => FAIL)])
  assert.equal(result.letter, 'B')
  assert.equal(result.changes, '3:F>E 5:E>D 8:D>C 12:C>B 30:B>A 54:A>B')
})

test('B start, alternating clean and failed: one drop to C, then steady (table row 11)', () => {
  const outcomes = Array.from({ length: 120 }, (_, index) => (index % 2 === 0 ? OK : FAIL))
  const result = run('B', outcomes)
  assert.equal(result.letter, 'C')
  assert.equal(result.changes, '48:B>C')
})

test('B start, 20 clean then idle 200 days: grade stays; 15 failures then drop to D (table row 12)', () => {
  const clean = pointsOf(Array.from({ length: 20 }, () => OK))
  const idle = replayGrade({ start: 'B', points: clean, now: 220 * DAY_MS })
  assert.equal(idle.letter, 'B')
  const thenFail = replayGrade({
    start: 'B',
    points: [...clean, ...pointsOf(Array.from({ length: 15 }, () => FAIL), 220)],
    now: 235 * DAY_MS,
  })
  assert.equal(thenFail.letter, 'D')
})

test('B start, 20 clean then everything fails: 34 C (grade-sim extra)', () => {
  const result = run('B', [...Array.from({ length: 20 }, () => OK), ...Array.from({ length: 20 }, () => BAD)])
  assert.equal(result.letter, 'C')
  assert.equal(result.changes, '34:B>C')
})

test('F start, one failure in six: reaches B (grade-sim extra)', () => {
  const outcomes = Array.from({ length: 240 }, (_, index) => (index % 6 === 5 ? FAIL : OK))
  const result = run('F', outcomes)
  assert.equal(result.letter, 'B')
  assert.equal(result.changes, '3:F>E 5:E>D 10:D>C 29:C>B')
})

test('F start, 60 clean then fit dirty: A, then B, then C (grade-sim extra)', () => {
  const result = run('F', [...Array.from({ length: 60 }, () => OK), ...Array.from({ length: 40 }, () => DIRTY)])
  assert.equal(result.letter, 'C')
  assert.equal(result.changes, '3:F>E 5:E>D 8:D>C 12:C>B 30:B>A 83:A>B 97:B>C')
})

test('B start, fit dirty 30 then clean 60: D (grade-sim extra)', () => {
  const result = run('B', [...Array.from({ length: 30 }, () => DIRTY), ...Array.from({ length: 60 }, () => OK)])
  assert.equal(result.letter, 'D')
  assert.equal(result.changes, '11:B>C 15:C>D 22:D>E 75:E>D')
})

test('zero samples is F, with the first road to E spelled out', () => {
  const grade = evaluateGrade({ start: 'F', points: [], now: 0 })
  assert.equal(grade.letter, 'F')
  assert.equal(grade.start, 'F')
  assert.equal(grade.cappedBy, null)
  assert.deepEqual(grade.dims, [
    { key: 'completion', lower: 0, upper: 1, samples: 0, passed: 0 },
    { key: 'fit', lower: 0, upper: 1, samples: 0, passed: 0 },
  ])
  assert.deepEqual(grade.next, { letter: 'E', need: [{ kind: 'samples', dim: 'completion', left: 3 }, { kind: 'samples', dim: 'fit', left: 3 }] })
})

test('at A the next grade is closed', () => {
  const grade = evaluateGrade({ start: 'A', points: [], now: 0 })
  assert.equal(grade.letter, 'A')
  assert.deepEqual(grade.next, { letter: 'A', need: [{ kind: 'closed' }] })
})

test('the next need names a bound below the line once the samples are there', () => {
  // 6 of 7 on both dimensions is E: D's minimum samples (5) are there, but both
  // lower bounds are still under its 0.60 line.
  const points = pointsOf([BAD, ...Array.from({ length: 6 }, () => OK)])
  const grade = evaluateGrade({ start: 'F', points, now: 7 * DAY_MS })
  assert.equal(grade.letter, 'E')
  assert.deepEqual(grade.next, { letter: 'D', need: [
    { kind: 'bound', dim: 'completion', lower: wilson(6, 7).lower, line: 0.6 },
    { kind: 'bound', dim: 'fit', lower: wilson(6, 7).lower, line: 0.6 },
  ] })
})

test('the window leaving can only take a grade down, never promote without new evidence', () => {
  // Three failures on days 0-2 and three passes on days 179-181: at day 185 the old
  // failures are out of the window, but the final expiry evaluation must not turn the
  // F they held into an E on its own.
  const points = [
    ...pointsOf(Array.from({ length: 3 }, () => BAD)),
    ...pointsOf(Array.from({ length: 3 }, () => OK), 179),
  ]
  const result = replayGrade({ start: 'F', points, now: 185 * DAY_MS })
  assert.equal(result.letter, 'F')
  assert.deepEqual(result.changes, [])
  assert.deepEqual(result.dims.map(dim => dim.samples), [3, 3])
  assert.deepEqual(result.next, { letter: 'E', need: [] })
})

test('a dimension with no applicable samples does not cap the other dimension', () => {
  // A workflow run has completion but no fit item; three clean runs are E, not F.
  const runs = Array.from({ length: 3 }, (_, index) => ({ at: (index + 1) * DAY_MS, completion: true, fit: null }))
  const three = replayGrade({ start: 'F', points: runs, now: 4 * DAY_MS })
  assert.equal(three.letter, 'E')
  assert.equal(three.cappedBy, null)
  assert.deepEqual(three.dims.map(dim => [dim.key, dim.samples, dim.passed]), [['completion', 3, 3], ['fit', 0, 0]])
  assert.deepEqual(three.next, { letter: 'D', need: [{ kind: 'samples', dim: 'completion', left: 2 }] })
  // Thirty clean runs reach A on the dimension that has samples.
  const many = Array.from({ length: 30 }, (_, index) => ({ at: (index + 1) * DAY_MS, completion: true, fit: null }))
  const thirty = replayGrade({ start: 'F', points: many, now: 31 * DAY_MS })
  assert.equal(thirty.letter, 'A')
  assert.equal(thirty.cappedBy, null)
})

test('wilson is the one-sided 95% interval of the design note', () => {
  assert.deepEqual(wilson(0, 0), { lower: 0, upper: 1 })
  const interval = wilson(3, 3)
  assert.ok(interval.lower > 0.4 && interval.lower < 0.6)
  assert.equal(interval.upper, 1)
  assert.ok(isGrade('A') && !isGrade('S') && !isGrade(undefined))
})

test('the transition list names both grades of each change', () => {
  const result = replayGrade({ start: 'F', points: pointsOf([OK, OK, OK]), now: 3 * DAY_MS })
  assert.equal(result.letter, 'E')
  assert.deepEqual(result.changes, [{ at: 3 * DAY_MS, from: 'F', to: 'E' }])
})

test('a short board caps the grade and names which dimension set it', () => {
  // Clean completion for a while, then fit starts failing: the combined grade is
  // held one above the weak dimension, so the cap names fit.
  const result = replayGrade({
    start: 'F',
    points: pointsOf([...Array.from({ length: 30 }, () => OK), ...Array.from({ length: 15 }, () => DIRTY)]),
    now: 45 * DAY_MS,
  })
  assert.equal(result.letter, 'B')
  assert.equal(result.cappedBy, 'fit')
  assert.deepEqual(result.next, { letter: 'A', need: [
    { kind: 'bound', dim: 'fit', lower: wilson(30, 45).lower, line: 0.9 },
  ] })
})

test('a grade the weak dimension holds down names it, even when it last changed long before', () => {
  // Three clean units take it to E. From then on every other unit's fit is dirty: the
  // weighted bound alone would allow D, and fit holds the grade at E. The grade never
  // changes again, so a reason recorded only at a change would stay empty.
  const outcomes = [...Array(3).fill(OK), ...Array.from({ length: 27 }, (_, index) => (index % 2 === 0 ? OK : DIRTY))]
  const result = replayGrade({ start: 'F', points: pointsOf(outcomes), now: 30 * DAY_MS })
  assert.equal(result.letter, 'E')
  assert.deepEqual(result.changes, [{ at: 3 * DAY_MS, from: 'F', to: 'E' }])
  assert.equal(result.cappedBy, 'fit')
})
