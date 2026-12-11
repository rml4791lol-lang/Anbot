// Grades from evidence: F to A, two dimensions, one window. A pure function and a
// table of constants; nothing here touches storage. The rules are §3 of
// docs/plans/2026-12-03-evolution-and-grades.md, and dev/grade-sim.py replays them.
//
// A dimension is a share of successes with a one-sided 95% Wilson lower and upper
// bound. Upgrades look at the lower bound over real evidence and need each grade's
// minimum samples. Downgrades look at the upper bound over real evidence plus the
// start's pseudo-counts, move one grade at a time, and need the next grade's
// minimum real samples. The combined grade is the lower of the weighted bound
// (0.6 completion, 0.4 fit) and the weaker dimension's grade plus one. The grade also
// names the dimension that holds it down (`cappedBy`) whenever that is what the evidence
// in the window proves now, not only at the moment the grade last changed.

export const GRADES = Object.freeze(['F', 'E', 'D', 'C', 'B', 'A'])
export const LINES = Object.freeze({ E: 0.50, D: 0.60, C: 0.70, B: 0.80, A: 0.90 })
// How much evidence a grade needs: units with a verdict, all of them on this model. A rank is
// supposed to say what a Bot does, so the bars are set where one good afternoon cannot reach
// them (2026-12-10: 3/5/8/12/30 let a Bot climb to A in a day).
export const MIN_SAMPLES = Object.freeze({ F: 0, E: 6, D: 12, C: 24, B: 50, A: 120 })
// How many different days those units must fall on. Passing twelve units in one afternoon shows
// the Bot can do the work, not that it keeps doing it; the span is what a single good day cannot
// fake. Counted in whole UTC days over the same rows, and it gates upgrades only — a grade never
// falls because its evidence is bunched.
export const MIN_DAYS = Object.freeze({ F: 0, E: 2, D: 3, C: 7, B: 14, A: 30 })
export const WEIGHTS = Object.freeze({ completion: 0.6, fit: 0.4 })
export const WINDOW_DAYS = 180
export const DAY_MS = 86_400_000
export const WINDOW_MS = WINDOW_DAYS * DAY_MS
// One-sided 95%: the same constant the design note's simulation uses.
export const Z = 1.645

const INDEX = Object.fromEntries(GRADES.map((grade, index) => [grade, index]))
const DIMENSIONS = Object.freeze(['completion', 'fit'])

export const isGrade = value => typeof value === 'string' && Object.hasOwn(INDEX, value)
export const nextGrade = grade => GRADES[Math.min(INDEX[grade] + 1, GRADES.length - 1)]

// Wilson's interval for `successes` of `samples`, both bounds clamped to [0, 1].
// No samples says nothing: the lower bound is 0 and the upper bound is 1.
export function wilson(successes, samples) {
  if (!Number.isFinite(samples) || samples <= 0) return { lower: 0, upper: 1 }
  const share = successes / samples
  const scale = 1 + (Z * Z) / samples
  const center = (share + (Z * Z) / (2 * samples)) / scale
  const half = (Z * Math.sqrt((share * (1 - share)) / samples + (Z * Z) / (4 * samples * samples))) / scale
  return { lower: Math.max(0, center - half), upper: Math.min(1, center + half) }
}

// The grade a bound proves, with the grade's minimum samples and days when those are given.
export function gradeAt(bound, samples, days) {
  let grade = 'F'
  for (const candidate of GRADES.slice(1)) {
    const enough = (samples === undefined || samples >= MIN_SAMPLES[candidate])
      && (days === undefined || days >= MIN_DAYS[candidate])
    if (bound >= LINES[candidate] && enough) grade = candidate
  }
  return grade
}

// A dimension with no applicable samples does not cap the other: the grade comes from
// the dimension that has samples (the build commander's decision, 2026-12-05).
const combined = (completionBound, completionSamples, fitBound, fitSamples, { gateSamples = true, days } = {}) => {
  const hasCompletion = completionSamples > 0
  const hasFit = fitSamples > 0
  if (!hasCompletion && !hasFit) return { letter: 'F', cappedBy: null }
  const samples = gateSamples ? Math.min(...[completionSamples, fitSamples].filter(count => count > 0)) : undefined
  // Only an upgrade asks how the evidence is spread; a downgrade reads the bound alone.
  const gateDays = gateSamples ? days : undefined
  if (!hasFit) return { letter: gradeAt(completionBound, samples, gateDays), cappedBy: null }
  if (!hasCompletion) return { letter: gradeAt(fitBound, samples, gateDays), cappedBy: null }
  const weakBound = Math.min(completionBound, fitBound)
  const weakest = gradeAt(weakBound, samples, gateDays)
  const weighted = gradeAt(WEIGHTS.completion * completionBound + WEIGHTS.fit * fitBound, samples, gateDays)
  const capped = nextGrade(weakest)
  if (INDEX[capped] < INDEX[weighted]) {
    const weak = completionBound < fitBound ? 'completion' : fitBound < completionBound ? 'fit' : null
    return { letter: capped, cappedBy: weak }
  }
  return { letter: weighted, cappedBy: null }
}

// What an upgrade may reach: the lower bound of real evidence only, over the samples and the
// days that evidence falls on.
export function lowerTarget(completion, fit, days) {
  const c = wilson(completion.passed, completion.samples)
  const f = wilson(fit.passed, fit.samples)
  return combined(c.lower, completion.samples, f.lower, fit.samples, { days })
}

// What a downgrade may fall to: the upper bound over real evidence plus the start's
// pseudo-counts, the start grade's minimum samples counted as all-successful in the
// dimensions that have evidence. A dimension with no samples stays out of the grade,
// so it does not receive pseudo-counts either.
export function upperTarget(completion, fit, pseudo) {
  const c = wilson(completion.passed + (completion.samples > 0 ? pseudo : 0), completion.samples + (completion.samples > 0 ? pseudo : 0))
  const f = wilson(fit.passed + (fit.samples > 0 ? pseudo : 0), fit.samples + (fit.samples > 0 ? pseudo : 0))
  return combined(c.upper, completion.samples, f.upper, fit.samples, { gateSamples: false })
}

// The two dimensions as the view shows them: lower, upper, samples, passed.
export function dimsOf(completion, fit) {
  const c = wilson(completion.passed, completion.samples)
  const f = wilson(fit.passed, fit.samples)
  return [
    { key: 'completion', lower: c.lower, upper: c.upper, samples: completion.samples, passed: completion.passed },
    { key: 'fit', lower: f.lower, upper: f.upper, samples: fit.samples, passed: fit.passed },
  ]
}

// What is missing before the next grade, in the design's four Need shapes. A
// dimension nothing applied to is left out while the other has samples; with no
// samples at all both are named, so the zero-sample first road stays complete.
// `days` is the span the counted evidence covers; omitted, the day bar is not reported (a
// caller that only holds the dimensions). The span is named after the samples: a page that
// says "three more units" and nothing about the days would promise a grade that is not coming.
export function needsFor(letter, dims, days) {
  const next = nextGrade(letter)
  if (letter === 'A' || INDEX[next] <= INDEX[letter]) return { letter: 'A', need: [{ kind: 'closed' }] }
  const applicable = dims.filter(dim => dim.samples > 0)
  const judged = applicable.length > 0 ? applicable : dims
  const need = []
  for (const dim of judged) {
    if (dim.samples < MIN_SAMPLES[next]) need.push({ kind: 'samples', dim: dim.key, left: MIN_SAMPLES[next] - dim.samples })
    else if (dim.lower < LINES[next]) need.push({ kind: 'bound', dim: dim.key, lower: dim.lower, line: LINES[next] })
  }
  if (Number.isFinite(days) && days < MIN_DAYS[next]) need.push({ kind: 'days', left: MIN_DAYS[next] - days })
  return { letter: next, need }
}

const counters = () => ({ completion: { passed: 0, samples: 0 }, fit: { passed: 0, samples: 0 } })

const addPoint = (counts, point) => {
  if (point.completion !== null && point.completion !== undefined) {
    counts.completion.samples += 1
    if (point.completion === true) counts.completion.passed += 1
  }
  if (point.fit !== null && point.fit !== undefined) {
    counts.fit.samples += 1
    if (point.fit === true) counts.fit.passed += 1
  }
}

const removePoint = (counts, point) => {
  if (point.completion !== null && point.completion !== undefined) {
    counts.completion.samples -= 1
    if (point.completion === true) counts.completion.passed -= 1
  }
  if (point.fit !== null && point.fit !== undefined) {
    counts.fit.samples -= 1
    if (point.fit === true) counts.fit.passed -= 1
  }
}

// Replays the whole evidence list: one evaluation at each unit, then one at `now`
// for the window that left. Returns the grade, why a short board capped it, the
// dimensions now, the next grade's needs, and the transitions in the form
// `3:F>E` (the design note's simulation prints the same).
export function replayGrade({ start = 'F', points = [], now = Date.now() } = {}) {
  const startGrade = isGrade(start) ? start : 'F'
  const pseudo = MIN_SAMPLES[startGrade]
  const ordered = points
    .filter(point => point !== null && typeof point === 'object' && Number.isFinite(point.at))
    .map(point => ({ at: point.at, completion: point.completion ?? null, fit: point.fit ?? null }))
    .sort((a, b) => a.at - b.at)
  let letter = startGrade
  let cappedBy = null
  const changes = []
  const counts = counters()
  // How many different days the counted points fall on: one unit per day counts once, twelve
  // units on one afternoon count once too.
  const perDay = new Map()
  const dayOf = at => Math.floor(at / DAY_MS)
  const addDay = (at) => {
    const day = dayOf(at)
    perDay.set(day, (perDay.get(day) ?? 0) + 1)
  }
  const removeDay = (at) => {
    const day = dayOf(at)
    const left = (perDay.get(day) ?? 1) - 1
    if (left <= 0) perDay.delete(day)
    else perDay.set(day, left)
  }
  const evaluate = (at, { upgrade = true } = {}) => {
    const completion = counts.completion
    const fit = counts.fit
    const applicable = [completion.samples, fit.samples].filter(samples => samples > 0)
    const samples = applicable.length > 0 ? Math.min(...applicable) : 0
    const lower = lowerTarget(completion, fit, perDay.size)
    if (upgrade && INDEX[lower.letter] > INDEX[letter]) {
      const before = letter
      letter = lower.letter
      cappedBy = lower.cappedBy
      changes.push({ at, from: before, to: letter })
      return
    }
    // The reason follows the evidence while the grade is the one the lower bounds prove,
    // so a grade that the weaker dimension holds down names it however long ago it changed.
    if (lower.letter === letter) cappedBy = lower.cappedBy
    const below = letter === 'F' ? undefined : GRADES[INDEX[letter] - 1]
    if (below === undefined || samples < MIN_SAMPLES[below]) return
    const upper = upperTarget(completion, fit, pseudo)
    if (INDEX[upper.letter] < INDEX[letter]) {
      const before = letter
      letter = below
      cappedBy = upper.cappedBy
      changes.push({ at, from: before, to: letter })
    }
  }
  let front = 0
  for (let index = 0; index < ordered.length; index += 1) {
    const point = ordered[index]
    addPoint(counts, point)
    addDay(point.at)
    while (front <= index && point.at - ordered[front].at > WINDOW_MS) {
      removePoint(counts, ordered[front])
      removeDay(ordered[front].at)
      front += 1
    }
    evaluate(point.at)
  }
  const lastAt = ordered.length > 0 ? ordered[ordered.length - 1].at : undefined
  if (lastAt === undefined || now > lastAt) {
    while (front < ordered.length && now - ordered[front].at > WINDOW_MS) {
      removePoint(counts, ordered[front])
      removeDay(ordered[front].at)
      front += 1
    }
    // The window leaving may only take grades down; a promotion needs new evidence.
    evaluate(now, { upgrade: false })
  }
  const dims = dimsOf(counts.completion, counts.fit)
  const applicable = dims.map(dim => dim.samples).filter(samples => samples > 0)
  return {
    letter,
    start: startGrade,
    cappedBy,
    dims,
    next: needsFor(letter, dims, perDay.size),
    changes,
    samples: applicable.length > 0 ? Math.min(...applicable) : 0,
    days: perDay.size,
  }
}

// The grade alone, for a caller that does not need the transitions.
export function evaluateGrade(options) {
  const result = replayGrade(options)
  const { changes: _changes, ...rest } = result
  return rest
}

export function install(rt) {
  rt.growthGrade = Object.freeze({ replayGrade, evaluateGrade, wilson, gradeAt, isGrade })
}

export { DIMENSIONS }
