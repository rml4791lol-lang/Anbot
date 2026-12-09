// Growth evidence: one record for a unit of work that reached a terminal state.
// Written by the host, never by a Bot, appended to a day file:
//
//   <home>/ledger/evidence-<day>.jsonl
//
// A record's id is `source:unit`; an id is written once, so replaying a start, a
// page or an archive never counts the same unit twice. Reads are for the dex.
// The rules are §2 of docs/plans/2026-12-03-evolution-and-grades.md.
import { appendFileSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { taskDay } from '../features/tasks/host/task-ledger.js'
import { WINDOW_DAYS, WINDOW_MS } from './growth-grade.js'

export const EVIDENCE_SOURCES = Object.freeze(['handoff', 'goal', 'run', 'blind', 'eval'])
export const EVIDENCE_OUTCOMES = Object.freeze(['done', 'failed', 'dropped', 'unjudged'])
const SOURCE = new Set(EVIDENCE_SOURCES)
const OUTCOME = new Set(EVIDENCE_OUTCOMES)
const FIT_KEYS = Object.freeze(['firstPass', 'noCorrection', 'inScope', 'inBudget'])
const FIT_KEY = new Set(FIT_KEYS)
const FILE_RE = /^evidence-\d{4}-\d{2}-\d{2}\.jsonl$/

const iso = (time) => {
  const ms = typeof time === 'string' ? Date.parse(time) : time
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined
}
const difficultyOf = value => (Number.isInteger(value) && value >= 1 && value <= 3 ? value : 1)

const modelOf = (rt, botId) => {
  const bot = rt.botOf?.(botId)
  const ref = bot?.model ?? bot?.appliedModel
  return typeof ref === 'string' ? ref : ''
}

const requiredChecks = (list) => {
  if (!Array.isArray(list)) return []
  return list.filter(check => check !== null && typeof check === 'object' && check.required !== false)
}

const cleanFitItem = (item) => {
  if (item === null || typeof item !== 'object' || !FIT_KEY.has(item.key) || typeof item.ok !== 'boolean') return undefined
  return { key: item.key, ok: item.ok, ...(typeof item.ref === 'string' && item.ref !== '' ? { ref: item.ref } : {}) }
}

// The record the data contract's Evidence table describes, with the host's own
// `model` as the only extra field. A malformed record is never written.
export function cleanEvidence(record) {
  if (record === null || typeof record !== 'object') return undefined
  const id = String(record.id ?? '')
  const botId = String(record.botId ?? '')
  const at = iso(record.at)
  if (id === '' || botId === '' || at === undefined) return undefined
  if (!SOURCE.has(record.source) || !OUTCOME.has(record.outcome)) return undefined
  if (record.completion !== null && typeof record.completion !== 'boolean') return undefined
  const ref = record.ref !== null && typeof record.ref === 'object' && typeof record.ref.type === 'string' && typeof record.ref.id === 'string'
    ? { type: record.ref.type, id: record.ref.id }
    : undefined
  if (ref === undefined) return undefined
  const fit = record.fit !== null && typeof record.fit === 'object' ? record.fit : {}
  const fitItems = Array.isArray(record.fitItems) ? record.fitItems.map(cleanFitItem).filter(Boolean) : []
  const fitOk = fitItems.length === 0 ? null : fitItems.every(item => item.ok === true)
  const predict = record.predict !== null && typeof record.predict === 'object'
    && Number.isFinite(record.predict.info) && Number.isFinite(record.predict.success)
    && typeof record.predict.by === 'string'
    ? { info: record.predict.info, success: record.predict.success, by: record.predict.by, at: iso(record.predict.at) ?? at }
    : undefined
  return {
    id,
    botId,
    at,
    source: record.source,
    ref,
    outcome: record.outcome,
    completion: record.completion,
    fit: {
      rework: Number.isInteger(fit.rework) && fit.rework >= 0 ? fit.rework : 0,
      corrections: Number.isInteger(fit.corrections) && fit.corrections >= 0 ? fit.corrections : 0,
      violations: Number.isInteger(fit.violations) && fit.violations >= 0 ? fit.violations : 0,
      overBudget: typeof fit.overBudget === 'boolean' ? fit.overBudget : null,
      overTime: typeof fit.overTime === 'boolean' ? fit.overTime : null,
      ok: fitOk,
    },
    fitItems,
    blind: record.blind === true,
    difficulty: difficultyOf(record.difficulty),
    ...(predict === undefined ? {} : { predict }),
    model: String(record.model ?? ''),
  }
}

const outcomeOf = completion => (completion === true ? 'done' : completion === false ? 'failed' : 'unjudged')

// One hand-off that closed. A work with no executable checks and no upstream
// verdict is not evidence: nothing was accepted, so nothing can be judged.
export function handoffEvidence({ id, work, verification, abandoned = false, at = Date.now(), model = '' }) {
  if (work === null || typeof work !== 'object' || id === undefined) return undefined
  if (work.from === undefined || work.to === undefined || work.room !== undefined || work.child !== undefined) return undefined
  const checks = requiredChecks(work.checks)
  const state = (verification ?? work.verification)?.state
  const hasVerdict = state === 'verified' || state === 'needs-review'
  if (checks.length === 0 && !hasVerdict) return undefined
  const reworks = Number.isInteger(work.reworkCount) && work.reworkCount >= 0 ? work.reworkCount : 0
  let completion = null
  if (state === 'verified') completion = true
  else if (state === 'needs-review') completion = false
  else if (!abandoned) return undefined
  // The rework record exists only on a work that declared checks; without it the
  // first-pass item is not applicable.
  const fitItems = Number.isInteger(work.reworkCount) ? [{ key: 'firstPass', ok: reworks === 0, ref: `work:${id}` }] : []
  return cleanEvidence({
    id: `handoff:${id}`,
    botId: work.to,
    at,
    source: 'handoff',
    ref: { type: 'work', id: String(id) },
    outcome: completion === null ? 'dropped' : outcomeOf(completion),
    completion,
    fit: { rework: reworks, corrections: 0, violations: 0, overBudget: null, overTime: null },
    fitItems,
    blind: work.blind === true,
    difficulty: difficultyOf(work.difficulty),
    ...(work.predict !== null && typeof work.predict === 'object' ? { predict: work.predict } : {}),
    model,
  })
}

const stageStartOf = (goal, index) => {
  if (index <= 0) return Number.isFinite(goal.startedAt) ? goal.startedAt : (Number.isFinite(goal.createdAt) ? goal.createdAt : 0)
  const previous = goal.stages?.[index - 1]
  return Number.isFinite(previous?.passedAt) ? previous.passedAt : (Number.isFinite(goal.startedAt) ? goal.startedAt : 0)
}

// Corrections during a stage: a revision of the goal, or a return of that stage.
const correctionsOf = (goal, stage, index, at) => {
  if (!Array.isArray(goal.events)) return undefined
  const from = stageStartOf(goal, index)
  const to = Number.isFinite(stage.passedAt) ? stage.passedAt : at
  return goal.events.filter(event => Number.isFinite(event?.at) && event.at >= from && event.at <= to
    && (event.kind === 'revise' || (event.kind === 'rework' && event.stage === stage.id)))
}

// The tasks of a goal that reached a terminal state: a stage passed (its acceptance
// is the upstream verdict, typed or manual), or two returns without a pass.
export function goalEvidence({ goal, botOf, at = Date.now(), modelOf: modelFor }) {
  if (goal === null || typeof goal !== 'object' || !Array.isArray(goal.stages)) return []
  const records = []
  goal.stages.forEach((stage, index) => {
    const reworks = Number.isInteger(stage.reworks) && stage.reworks >= 0 ? stage.reworks : 0
    const passed = stage.status === 'passed'
    const needsReview = stage.verification?.state === 'needs-review' || reworks >= 2
    if (!passed && !needsReview) return
    const completion = passed
    const corrections = correctionsOf(goal, stage, index, at)
    const fitItems = Number.isInteger(stage.reworks) ? [{ key: 'firstPass', ok: reworks === 0, ref: `goal:${goal.id}:${stage.id}` }] : []
    if (corrections !== undefined) fitItems.push({ key: 'noCorrection', ok: corrections.length === 0, ref: `goal:${goal.id}:events` })
    for (const task of Array.isArray(stage.tasks) ? stage.tasks : []) {
      const botId = String(task?.botId ?? '')
      if (botId === '' || botOf(botId) === undefined) continue
      const unit = `goal:${goal.id}:${stage.id}:${task.id ?? 'task'}`
      records.push(cleanEvidence({
        id: unit,
        botId,
        at,
        source: 'goal',
        ref: { type: 'goal', id: String(goal.id) },
        outcome: outcomeOf(completion),
        completion,
        fit: { rework: reworks, corrections: corrections?.length ?? 0, violations: 0, overBudget: null, overTime: null },
        fitItems,
        blind: false,
        difficulty: 1,
        model: modelFor(botId),
      }))
    }
  })
  return records.filter(Boolean)
}

// A workflow run that ended. Its own end status is the verdict; a run stopped or
// interrupted before the end was dropped, not judged.
export function runEvidence({ entry, at = Date.now(), model = '' }) {
  if (entry === null || typeof entry !== 'object' || typeof entry.id !== 'string' || entry.id === '') return undefined
  if (typeof entry.botId !== 'string' || entry.botId === '') return undefined
  if (entry.status === 'running' || !['completed', 'failed', 'cancelled', 'interrupted'].includes(entry.status)) return undefined
  const completion = entry.status === 'completed' ? true : entry.status === 'failed' ? false : null
  return cleanEvidence({
    id: `run:${entry.id}`,
    botId: entry.botId,
    at,
    source: 'run',
    ref: { type: 'run', id: entry.id },
    outcome: completion === null ? 'dropped' : outcomeOf(completion),
    completion,
    fit: { rework: 0, corrections: 0, violations: 0, overBudget: null, overTime: null },
    fitItems: [],
    blind: false,
    difficulty: 1,
    model,
  })
}

const parseRow = (line) => {
  if (line === '') return undefined
  let row
  try { row = JSON.parse(line) } catch { return undefined }
  const clean = cleanEvidence(row)
  if (clean === undefined) return undefined
  const atMs = Date.parse(clean.at)
  if (!Number.isFinite(atMs)) return undefined
  return { ...clean, atMs }
}

export function install(rt) {
  const dir = join(rt.home, 'ledger')
  const writes = () => rt.readOnly?.() === undefined
  /** @type {Map<string, {key: string, rows: object[]}>} */
  const cache = new Map()
  /** @type {Set<string> | null} */
  let knownIds = null

  const readAll = () => {
    let names
    try {
      names = readdirSync(dir).filter(name => FILE_RE.test(name)).sort()
    } catch (error) {
      if (error?.code !== 'ENOENT') rt.warn?.('ds-bot: the evidence ledger could not be read: %s', error?.message ?? error)
      return []
    }
    const rows = []
    for (const name of names) {
      let key
      try {
        const stat = statSync(join(dir, name))
        key = `${stat.size}:${stat.mtimeMs}`
      } catch (error) {
        if (error?.code !== 'ENOENT') rt.warn?.('ds-bot: evidence file %s could not be read: %s', name, error?.message ?? error)
        cache.delete(name)
        continue
      }
      let parsed = cache.get(name)
      if (parsed?.key !== key) {
        let text
        try {
          text = readFileSync(join(dir, name), 'utf8')
        } catch (error) {
          if (error?.code !== 'ENOENT') rt.warn?.('ds-bot: evidence file %s could not be read: %s', name, error?.message ?? error)
          cache.delete(name)
          continue
        }
        const parsedRows = []
        for (const line of text.split('\n')) {
          const row = parseRow(line)
          if (row !== undefined) parsedRows.push(row)
        }
        parsed = { key, rows: parsedRows }
        cache.set(name, parsed)
      }
      for (const row of parsed.rows) rows.push(row)
    }
    return rows
  }

  const ids = () => {
    if (knownIds === null) knownIds = new Set(readAll().map(row => row.id))
    return knownIds
  }

  const record = (evidence) => {
    if (!writes()) return false
    const clean = cleanEvidence(evidence)
    if (clean === undefined) return false
    if (ids().has(clean.id)) return false
    const time = Date.parse(clean.at)
    const day = taskDay(time, rt.config?.timeZone)
    const name = `evidence-${day}.jsonl`
    try {
      mkdirSync(dir, { recursive: true })
      appendFileSync(join(dir, name), `${JSON.stringify(clean)}\n`)
      knownIds.add(clean.id)
      cache.delete(name)
      return true
    } catch (error) {
      rt.warn?.('ds-bot: growth evidence for %s was not written: %s', clean.id, error?.message ?? error)
      return false
    }
  }

  const rowsForBot = (botId, { since = 0, until = Date.now() } = {}) => readAll()
    .filter(row => row.botId === botId && row.atMs >= since && row.atMs <= until)
    .sort((a, b) => a.atMs - b.atMs)

  // The files' size and mtime without reading them: a grade cache can reuse its
  // answer while the signature and the next expiry stand.
  const signature = () => {
    let names
    try {
      names = readdirSync(dir).filter(name => FILE_RE.test(name)).sort()
    } catch (error) {
      if (error?.code !== 'ENOENT') rt.warn?.('ds-bot: the evidence ledger could not be read: %s', error?.message ?? error)
      return ''
    }
    const parts = []
    for (const name of names) {
      try {
        const stat = statSync(join(dir, name))
        parts.push(`${name}:${stat.size}:${stat.mtimeMs}`)
      } catch (error) {
        if (error?.code !== 'ENOENT') rt.warn?.('ds-bot: evidence file %s could not be read: %s', name, error?.message ?? error)
      }
    }
    return parts.join('|')
  }

  const growthEvidence = {
    record,
    rowsForBot,
    signature,
    listAll: ({ since = 0, until = Date.now() } = {}) => readAll()
      .filter(row => row.atMs >= since && row.atMs <= until)
      .sort((a, b) => a.atMs - b.atMs),
    windowOf: now => ({ since: now - WINDOW_MS, until: now, days: WINDOW_DAYS }),
    clear: () => { cache.clear(); knownIds = null },
  }
  rt.growthEvidence = growthEvidence

  // The three writers. Each computes the records from the record it is handed and
  // lets `record` decide what is new.
  rt.noteGrowthHandoff = ({ id, work, verification, abandoned = false, at = Date.now() }) => {
    if (!writes() || id === undefined || work === undefined) return false
    const evidence = handoffEvidence({ id, work, verification, abandoned, at, model: modelOf(rt, work.to) })
    return evidence === undefined ? false : record(evidence)
  }
  rt.noteGrowthGoal = (room, goal, at = Date.now()) => {
    if (!writes() || goal === undefined) return false
    let wrote = false
    for (const evidence of goalEvidence({ goal, botOf: id => rt.botOf?.(id), at, modelOf: id => modelOf(rt, id) })) {
      if (record(evidence)) wrote = true
    }
    return wrote
  }
  rt.noteGrowthRun = (entry, at = Date.now()) => {
    if (!writes() || entry === undefined) return false
    const evidence = runEvidence({ entry, at, model: modelOf(rt, entry.botId) })
    return evidence === undefined ? false : record(evidence)
  }
}
