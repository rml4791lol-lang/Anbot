import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DAY_MS, evaluateGrade, isGrade, needsFor, replayGrade, wilson } from '../src/features/growth/host/growth-grade.js'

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

test('F start, every unit clean: 6 E, 12 D, 24 C, 50 B, 120 A (table row 1)', () => {
  const result = run('F', Array.from({ length: 400 }, () => OK))
  assert.equal(result.letter, 'A')
  assert.equal(result.changes, '6:F>E 12:E>D 24:D>C 50:C>B 120:B>A')
})

test('B start, every unit clean: 120 A, and no earlier change (table row 2)', () => {
  const result = run('B', Array.from({ length: 400 }, () => OK))
  assert.equal(result.letter, 'A')
  assert.equal(result.changes, '120:B>A')
})

test('B start, every unit fails: 32 C, 47 D, 68 E (table row 3)', () => {
  const result = run('B', Array.from({ length: 90 }, () => FAIL))
  assert.equal(result.letter, 'E')
  assert.equal(result.changes, '32:B>C 47:C>D 68:D>E')
})

test('B start, fit never clean: 32 C, 47 D, 68 E (table row 3)', () => {
  const result = run('B', Array.from({ length: 90 }, () => DIRTY))
  assert.equal(result.letter, 'E')
  assert.equal(result.changes, '32:B>C 47:C>D 68:D>E')
})

test('A start, everything fails: 50 B, 51 C, and 120 pseudo-counts hold it there (table row 4)', () => {
  // A start is 120 successful pseudo-counts now: 60 failures move it two grades and no further.
  const result = run('A', Array.from({ length: 60 }, () => BAD))
  assert.equal(result.letter, 'C')
  assert.equal(result.changes, '50:A>B 51:B>C')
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
      : '7:F>E 12:E>D 24:D>C 50:C>B')
  })
}

test('F start, success rate 95%: the 120th task reaches A (table row 8)', () => {
  const result = run('F', spread(19, 20, 400))
  assert.equal(result.letter, 'A')
  assert.equal(result.changes, '7:F>E 12:E>D 24:D>C 50:C>B 120:B>A')
})

test('F start, success rate 90% with fit always clean: the 129th task reaches A (table row 9)', () => {
  const result = run('F', Array.from({ length: 400 }, (_, k) => ((k * 9) % 10 < 9 ? OK : FAIL)))
  assert.equal(result.letter, 'A')
  assert.equal(result.changes, '6:F>E 12:E>D 24:D>C 50:C>B 129:B>A')
})

test('after A, five failures keep it and forty drop one grade to B (table row 10)', () => {
  // A short bad stretch is not enough to overrule the evidence that earned the grade.
  const few = run('F', [...Array.from({ length: 130 }, () => OK), ...Array.from({ length: 5 }, () => FAIL)])
  assert.equal(few.letter, 'A')
  assert.equal(few.changes, '6:F>E 12:E>D 24:D>C 50:C>B 120:B>A')
  const many = run('F', [...Array.from({ length: 130 }, () => OK), ...Array.from({ length: 40 }, () => FAIL)])
  assert.equal(many.letter, 'B')
  assert.equal(many.changes, '6:F>E 12:E>D 24:D>C 50:C>B 120:B>A 166:A>B')
})

test('B start, alternating clean and failed: one drop to C, then steady (table row 11)', () => {
  const outcomes = Array.from({ length: 240 }, (_, index) => (index % 2 === 0 ? OK : FAIL))
  const result = run('B', outcomes)
  assert.equal(result.letter, 'C')
  assert.equal(result.changes, '126:B>C')
})

test('B start, 60 clean then idle 200 days: grade stays; 80 failures then drop to E (table row 12)', () => {
  const clean = pointsOf(Array.from({ length: 60 }, () => OK))
  const idle = replayGrade({ start: 'B', points: clean, now: 260 * DAY_MS })
  assert.equal(idle.letter, 'B')
  const thenFail = replayGrade({
    start: 'B',
    points: [...clean, ...pointsOf(Array.from({ length: 80 }, () => FAIL), 260)],
    now: 340 * DAY_MS,
  })
  assert.equal(thenFail.letter, 'E')
})

test('B start, 60 clean then everything fails: 98 C (grade-sim extra)', () => {
  const result = run('B', [...Array.from({ length: 60 }, () => OK), ...Array.from({ length: 60 }, () => BAD)])
  assert.equal(result.letter, 'C')
  assert.equal(result.changes, '98:B>C')
})

test('F start, one failure in six: reaches B (grade-sim extra)', () => {
  const outcomes = Array.from({ length: 480 }, (_, index) => (index % 6 === 5 ? FAIL : OK))
  const result = run('F', outcomes)
  assert.equal(result.letter, 'B')
  assert.equal(result.changes, '6:F>E 12:E>D 24:D>C 50:C>B')
})

test('F start, 120 clean then fit dirty: A, then B, then C (grade-sim extra)', () => {
  const result = run('F', [...Array.from({ length: 120 }, () => OK), ...Array.from({ length: 80 }, () => DIRTY)])
  assert.equal(result.letter, 'C')
  assert.equal(result.changes, '6:F>E 12:E>D 24:D>C 50:C>B 120:B>A 161:A>B 185:B>C')
})

test('B start, fit dirty 60 then clean 120: C (grade-sim extra)', () => {
  const result = run('B', [...Array.from({ length: 60 }, () => DIRTY), ...Array.from({ length: 120 }, () => OK)])
  assert.equal(result.letter, 'C')
  assert.equal(result.changes, '32:B>C 47:C>D 177:D>C')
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
  assert.deepEqual(grade.next, {
    letter: 'E',
    need: [
      { kind: 'samples', dim: 'completion', left: 6 },
      { kind: 'samples', dim: 'fit', left: 6 },
      { kind: 'days', left: 2 },
    ],
  })
})

test('at A the next grade is closed', () => {
  const grade = evaluateGrade({ start: 'A', points: [], now: 0 })
  assert.equal(grade.letter, 'A')
  assert.deepEqual(grade.next, { letter: 'A', need: [{ kind: 'closed' }] })
})

test('the next need names a bound below the line once the samples are there', () => {
  // 9 of 12 on both dimensions is E: D's minimum samples (12) are there, but both
  // lower bounds are still under its 0.60 line.
  const points = pointsOf([...Array.from({ length: 3 }, () => BAD), ...Array.from({ length: 9 }, () => OK)])
  const grade = evaluateGrade({ start: 'F', points, now: 12 * DAY_MS })
  assert.equal(grade.letter, 'E')
  assert.deepEqual(grade.next, { letter: 'D', need: [
    { kind: 'bound', dim: 'completion', lower: wilson(9, 12).lower, line: 0.6 },
    { kind: 'bound', dim: 'fit', lower: wilson(9, 12).lower, line: 0.6 },
  ] })
})

test('the window leaving can only take a grade down, never promote without new evidence', () => {
  // Six clean units reach E on day 6. Two hundred days later every one of them has left the
  // window: the grade falls back to F rather than staying on evidence nobody can point at.
  const clean = pointsOf(Array.from({ length: 6 }, () => OK))
  const fresh = replayGrade({ start: 'F', points: clean, now: 6 * DAY_MS })
  assert.equal(fresh.letter, 'E')
  const idle = replayGrade({ start: 'F', points: clean, now: 200 * DAY_MS })
  assert.equal(idle.letter, 'F')
  assert.deepEqual(idle.changes.map(change => `${change.from}>${change.to}@${Math.round(change.at / DAY_MS)}`), ['F>E@6', 'E>F@200'])
  assert.deepEqual(idle.dims.map(dim => dim.samples), [0, 0])
  // Half clean, half failed holds F; as the window turns over it is never promoted.
  const mixed = pointsOf(Array.from({ length: 12 }, (_, index) => (index % 2 === 0 ? OK : BAD)))
  const held = replayGrade({ start: 'F', points: mixed, now: 400 * DAY_MS })
  assert.equal(held.letter, 'F')
  assert.deepEqual(held.changes, [])
})

test('a dimension with no applicable samples does not cap the other dimension', () => {
  // A workflow run has completion but no fit item; six clean runs are E, not F.
  const runs = Array.from({ length: 6 }, (_, index) => ({ at: (index + 1) * DAY_MS, completion: true, fit: null }))
  const six = replayGrade({ start: 'F', points: runs, now: 7 * DAY_MS })
  assert.equal(six.letter, 'E')
  assert.equal(six.cappedBy, null)
  assert.deepEqual(six.dims.map(dim => [dim.key, dim.samples, dim.passed]), [['completion', 6, 6], ['fit', 0, 0]])
  assert.deepEqual(six.next, { letter: 'D', need: [{ kind: 'samples', dim: 'completion', left: 6 }] })
  // 120 clean runs reach A on the dimension that has samples.
  const many = Array.from({ length: 120 }, (_, index) => ({ at: (index + 1) * DAY_MS, completion: true, fit: null }))
  const hundred = replayGrade({ start: 'F', points: many, now: 121 * DAY_MS })
  assert.equal(hundred.letter, 'A')
  assert.equal(hundred.cappedBy, null)
})

test('wilson is the one-sided 95% interval of the design note', () => {
  assert.deepEqual(wilson(0, 0), { lower: 0, upper: 1 })
  const interval = wilson(3, 3)
  assert.ok(interval.lower > 0.4 && interval.lower < 0.6)
  assert.equal(interval.upper, 1)
  assert.ok(isGrade('A') && !isGrade('S') && !isGrade(undefined))
})

test('the transition list names both grades of each change', () => {
  const result = replayGrade({ start: 'F', points: pointsOf(Array.from({ length: 6 }, () => OK)), now: 6 * DAY_MS })
  assert.equal(result.letter, 'E')
  assert.deepEqual(result.changes, [{ at: 6 * DAY_MS, from: 'F', to: 'E' }])
})

test('a short board caps the grade and names which dimension set it', () => {
  // Clean completion for a while, then fit starts failing: the combined grade is
  // held one above the weak dimension, so the cap names fit.
  const result = replayGrade({
    start: 'F',
    points: pointsOf(Array.from({ length: 80 }, (_, index) => (index % 2 === 0 ? OK : DIRTY))),
    now: 80 * DAY_MS,
  })
  assert.equal(result.letter, 'E')
  assert.equal(result.cappedBy, 'fit')
  assert.deepEqual(result.next, { letter: 'D', need: [
    { kind: 'bound', dim: 'fit', lower: wilson(40, 80).lower, line: 0.6 },
  ] })
})

test('a grade the weak dimension holds down names it, even when it last changed long before', () => {
  // Every other unit's fit is dirty from the first day. The weighted bound alone would allow
  // B at fifty units, and fit holds the grade at E from the sixth on. The grade never changes
  // again, so a reason recorded only at a change would stay empty.
  const outcomes = Array.from({ length: 80 }, (_, index) => (index % 2 === 0 ? OK : DIRTY))
  const result = replayGrade({ start: 'F', points: pointsOf(outcomes), now: 80 * DAY_MS })
  assert.equal(result.letter, 'E')
  assert.deepEqual(result.changes, [{ at: 6 * DAY_MS, from: 'F', to: 'E' }])
  assert.equal(result.cappedBy, 'fit')
})

test('a grade needs its evidence on several days: sixty clean units on one day stay F', () => {
  // One afternoon of clean work proves the Bot can do the work, not that it keeps doing it.
  const points = Array.from({ length: 60 }, () => ({ at: DAY_MS, completion: true, fit: true }))
  const result = replayGrade({ start: 'F', points, now: DAY_MS })
  assert.equal(result.letter, 'F')
  assert.equal(result.days, 1)
  assert.deepEqual(result.next.need, [{ kind: 'days', left: 1 }])
  // The same sixty units at twenty a day reach E on the second day and D on the third.
  const paced = Array.from({ length: 60 }, (_, index) => ({ at: (Math.floor(index / 20) + 1) * DAY_MS, completion: true, fit: true }))
  const spread = replayGrade({ start: 'F', points: paced, now: 3 * DAY_MS })
  assert.equal(spread.letter, 'D')
  assert.equal(spread.days, 3)
  assert.deepEqual(spread.changes, [
    { at: 2 * DAY_MS, from: 'F', to: 'E' },
    { at: 3 * DAY_MS, from: 'E', to: 'D' },
  ])
})

test('the day bar only gates upgrades: a bunch of evidence never takes a grade down', () => {
  // Twelve clean units on one day: no E, and the grade that a start brings is untouched.
  const points = Array.from({ length: 12 }, () => ({ at: DAY_MS, completion: true, fit: true }))
  const started = replayGrade({ start: 'B', points, now: DAY_MS })
  assert.equal(started.letter, 'B')
  assert.deepEqual(started.changes, [])
})

test('needsFor without a span reports the samples alone', () => {
  // A caller that holds only the dimensions still gets the old shape; the host always passes
  // the span, so the page can say how many days are missing.
  const dims = [
    { key: 'completion', lower: 0.9, upper: 1, samples: 4, passed: 4 },
    { key: 'fit', lower: 0.9, upper: 1, samples: 4, passed: 4 },
  ]
  assert.deepEqual(needsFor('F', dims).need, [
    { kind: 'samples', dim: 'completion', left: 2 },
    { kind: 'samples', dim: 'fit', left: 2 },
  ])
  assert.deepEqual(needsFor('F', dims, 1).need, [
    { kind: 'samples', dim: 'completion', left: 2 },
    { kind: 'samples', dim: 'fit', left: 2 },
    { kind: 'days', left: 1 },
  ])
})

