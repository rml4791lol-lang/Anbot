// The execution journal of one run (#68): append-only, one JSON line per host-side action, each
// record chained to the one before it through its hash. It is the engine's own cache for resume
// and reuse; what happened to a run stays recorded in its Session log.
import { createHash } from 'node:crypto'
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { WorkflowError } from '@deepseek-ai/dsh-workflow'

// A run's journal stops at this size and the run can no longer be resumed: a journal that
// grew without bound would fill the disk on a runaway run.
export const JOURNAL_LIMIT = 20 * 1024 * 1024
// The engine mints run ids as UUIDs; nothing else may become a file name.
const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const HASH_FIELD = ',"hash":'

export const isRunId = (value) => typeof value === 'string' && RUN_ID.test(value)
export const sha256 = (value) => createHash('sha256').update(value).digest('hex')

export function journalPath(dir, runId) {
  if (!isRunId(runId)) throw new WorkflowError(`the workflow journal is named by the run id the engine minted, not "${String(runId)}"`, 'INVALID_ARGUMENT')
  return join(dir, `${runId}.jsonl`)
}

// JSON with its object keys sorted, so two values compare by content and not by key order.
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`
}

/**
 * One run's journal. `append` returns the record it wrote, or undefined once recording
 * stopped (the limit, or a write that failed); the run itself goes on either way.
 */
export class RunJournal {
  constructor({ dir, runId, limit = JOURNAL_LIMIT }) {
    this.dir = dir
    this.path = journalPath(dir, runId)
    this.limit = limit
    this.seq = 0
    this.prev = null
    this.size = 0
    this.reason = undefined
  }

  get off() {
    return this.reason !== undefined
  }

  append(type, data) {
    if (this.off) return undefined
    const record = { seq: this.seq + 1, at: Date.now(), type, data, prev: this.prev }
    const line = lineOf(record)
    // The one record that goes past the limit is the one that says so.
    if (type !== 'overflow' && this.size + Buffer.byteLength(line) > this.limit) {
      this.reason = 'limit'
      return this.write({ seq: this.seq + 1, at: Date.now(), type: 'overflow', data: { bytes: this.size, limit: this.limit }, prev: this.prev })
    }
    return this.write(record)
  }

  write(record) {
    const line = lineOf(record)
    try {
      if (this.size === 0) mkdirSync(this.dir, { recursive: true })
      appendFileSync(this.path, line, { mode: 0o600 })
    } catch {
      this.reason ??= 'write'
      return undefined
    }
    this.seq = record.seq
    this.prev = record.hash
    this.size += Buffer.byteLength(line)
    return record
  }
}

// The hash covers everything before it, so any change to a record shows; the next record
// carries this one's hash, so a record cut out or moved shows there.
function lineOf(record) {
  const { seq, at, type, data, prev } = record
  const text = JSON.stringify({ seq, at, type, data, prev }).slice(0, -1)
  record.hash = sha256(text)
  return `${text}${HASH_FIELD}"${record.hash}"}\n`
}

/**
 * Read and verify one run's journal. Any record whose hash, chain link or sequence number is
 * off makes the whole journal unusable (`corrupt`); a last line the process did not finish
 * writing is left out and the rest still reads.
 * @returns {{ exists: false } | { exists: true, ok: boolean, reason?: 'corrupt' | 'limit', records: object[], brokenAt?: number, overflow: boolean, size: number, torn?: true, stopped?: { reason: string } }}
 */
export function readJournal(dir, runId) {
  if (!isRunId(runId)) return { exists: false }
  let text
  try {
    text = readFileSync(join(dir, `${runId}.jsonl`), 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return { exists: false }
    throw error
  }
  const size = Buffer.byteLength(text)
  const lines = text.split('\n')
  const torn = lines.pop() !== ''
  const records = []
  let prev = null
  for (const [index, line] of lines.entries()) {
    const at = line.lastIndexOf(HASH_FIELD)
    let record
    try {
      record = JSON.parse(line)
    } catch {
      record = undefined
    }
    if (record === undefined || at === -1 || record.seq !== index + 1 || record.prev !== prev
      || typeof record.hash !== 'string' || record.hash !== sha256(line.slice(0, at))) {
      return { exists: true, ok: false, reason: 'corrupt', records: [], brokenAt: index + 1, overflow: false, size }
    }
    prev = record.hash
    records.push(record)
  }
  const base = { exists: true, records, size, ...(torn ? { torn: true } : {}) }
  if (records.at(-1)?.type === 'overflow') return { ...base, ok: false, reason: 'limit', overflow: true }
  const stop = records.findLast(record => record.type === 'stop')
  return { ...base, ok: true, overflow: false, ...(stop === undefined ? {} : { stopped: stop.data }) }
}

// What makes a call to `agent()` the same call: label, prompt, provider, model, schema and phase.
const callKey = ({ label, prompt, options, phase }) => canonical([label, prompt, options?.provider ?? null, options?.model ?? null, options?.schema ?? null, phase ?? null])
const completed = (agent, end) => end?.outcome === 'completed' && end.result !== undefined
  && (agent.options?.schema === undefined || end.result.structured !== undefined)

const refuse = (code, message) => ({ ok: false, problem: new WorkflowError(message, code) })

/**
 * What a run takes from the journal of the run it continues. `resume` continues the same
 * script; `rerun` runs an edited one and keeps the calls that did not change. The plan fails
 * (`ok: false`, with a WorkflowError as `problem`) when the journal is missing, unusable, or
 * was written for another script than the one being resumed.
 */
export function reusePlan(journal, { fromRunId, mode, scriptHash }) {
  if (journal?.exists !== true) return refuse('RESUME_MISSING', `The run ${fromRunId} left no journal, so it cannot be continued from where it stopped.`)
  if (!journal.ok) {
    return journal.reason === 'limit'
      ? refuse('RESUME_CORRUPT', `The journal of run ${fromRunId} reached its size limit, so the run cannot be continued from where it stopped.`)
      : refuse('RESUME_CORRUPT', `The journal of run ${fromRunId} does not verify (its record ${journal.brokenAt} was changed, removed or moved), so the run cannot be continued from where it stopped.`)
  }
  const first = journal.records[0]
  if (first?.type !== 'run') return refuse('RESUME_CORRUPT', `The journal of run ${fromRunId} does not start with its own record, so the run cannot be continued from where it stopped.`)
  if (mode === 'resume' && first.data.scriptHash !== scriptHash) {
    return refuse('RESUME_MISMATCH', `The script is not the one run ${fromRunId} was started with, so that run cannot be resumed from it. Start it as a new run instead.`)
  }
  const agents = new Map()
  const ends = new Map()
  // The last fill each hole got, to run again from there on a resume instead of asking twice.
  const fills = new Map()
  for (const record of journal.records) {
    if (record.type === 'agent') agents.set(record.data.seq, record.data)
    else if (record.type === 'agent-end') ends.set(record.data.seq, record.data)
    else if (record.type === 'hole-filled') fills.set(record.data.name, record.data)
  }
  // The step the run picks up at: the first subagent the journal does not show as completed.
  let step = 1
  while (completed(agents.get(step), ends.get(step))) step += 1
  return { ok: true, mode, fromRunId, agents, ends, fills, step, spent: false, cursor: 1, stopped: journal.stopped?.reason }
}

/**
 * The journal's record of how a subagent ended, when that subagent's work can be taken from the
 * journal instead of run again: its child id and its result. The first call that does not
 * match ends reuse for the rest of the run.
 * @returns {{ seq: number, childId: string, outcome: 'completed', result: object } | undefined}
 */
export function reusableAt(plan, request) {
  if (plan.spent) return undefined
  const old = plan.agents.get(plan.mode === 'resume' ? request.seq : plan.cursor)
  const end = old === undefined ? undefined : plan.ends.get(old.seq)
  if (old === undefined || !completed(old, end) || callKey(old) !== callKey(request)) {
    plan.spent = true
    return undefined
  }
  if (plan.mode === 'rerun') plan.cursor = old.seq + 1
  return end
}
