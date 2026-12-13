// The Claude Code engine: one process per session, stream-json both ways.
// stdin takes user/control JSON messages; stdout streams the assistant's
// events until a `result` ends the turn.
import { readdirSync, realpathSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve, sep } from 'node:path'
import { engineEnv, findEngineExecutable, missingExecutableMessage, spawnAgent, terminateChild } from './discover.js'
import { lineSplitter } from './lines.js'

// Claude Code tools that only read; the rest may change files or run something.
const READ_TOOLS = new Set(['Read', 'Glob', 'Grep', 'LS', 'WebFetch', 'WebSearch', 'TodoWrite', 'NotebookRead'])
const TERMINAL_RESULTS = new Set(['success', 'error_during_execution', 'error_max_turns', 'error_max_budget_usd', 'error_max_structured_output_retries'])

// Checkers that only look at a file. A review of a finished file must not stop
// on an approval card, and reading a file is not the call worth refusing.
const READ_ONLY_COMMANDS = ['md5', 'md5sum', 'shasum', 'ffprobe', 'stat', 'wc']

// The team's gate scripts: the checks a review runs on work it did not write
// (research-gate.sh and its neighbours). Each rule names one file that exists on
// disk, read from the folder at session start. A shell pattern would also match a
// path that climbs out of the folder, so no pattern is used.
const atlasHome = join(homedir(), 'Desktop', 'Atlas')
export const GATE_SCRIPT_DIRS = [
  join(atlasHome, '内容', 'bin'),
  join(atlasHome, '任务标准规范规则', 'bin'),
]

const gateScriptsIn = (dir) => {
  let entries
  try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return [] }
  const root = realpathSync(dir)
  const scripts = []
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.sh') || entry.name.startsWith('.')) continue
    let path
    try { path = realpathSync(join(dir, entry.name)) } catch { continue }
    // A link that leaves the folder is not one of the team's gate scripts.
    if (path.startsWith(`${root}${sep}`)) scripts.push(path)
  }
  return scripts
}

// Claude Code's prefix rule for one script: `Bash(bash <path>:*)` runs that file
// with the arguments it is given, and no other command.
export const gateScriptTools = (dirs = GATE_SCRIPT_DIRS) =>
  [...new Set(dirs.flatMap(gateScriptsIn))].sort().map(path => `Bash(bash ${path}:*)`)

// Claude Code's prefix rules for those checkers, plus `ffmpeg -i`, which probes
// its input before any output is named, plus the team's gate scripts.
export const readOnlyTools = (dirs = GATE_SCRIPT_DIRS) => [
  ...READ_ONLY_COMMANDS.map(command => `Bash(${command}:*)`),
  'Bash(ffmpeg -i:*)',
  ...gateScriptTools(dirs),
]

// What Claude may run without asking. A Main Bot that only coordinates gets the
// team tools alone: its process is not pre-approved for the read-only shell, and a
// tool that still asks is refused by the adapter. A Main Bot that works directly
// (on by default, D-238) keeps the checkers, like a professional Bot.
export const claudeAllowedTools = ({ mcp, coordinationOnly } = {}) => [
  ...(mcp === undefined ? [] : ['mcp__anbot']),
  ...(coordinationOnly === true ? [] : readOnlyTools()),
]

// A refusal must come back as a deny the CLI can parse. `{ behavior: 'deny' }`
// alone is rejected as an invalid permission result, and the turn hangs.
const DENY_MESSAGE = 'The user denied this action.'

// The control_response for one can_use_tool request, in the shape the
// stream-json protocol expects.
export const permissionResponse = (requestId, optionId, input) => ({
  type: 'control_response',
  response: {
    subtype: 'success',
    request_id: requestId,
    response: optionId === 'allow'
      ? { behavior: 'allow', updatedInput: input ?? {} }
      : { behavior: 'deny', message: DENY_MESSAGE },
  },
})

// The effort levels `claude --effort` takes. A level outside this set (an ACP
// agent's own vocabulary, a level a future CLI adds) is not sent.
const CLAUDE_EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max'])

export class ClaudeEngine {
  constructor(route, engine, { findExecutable }) {
    this.route = route
    this.engine = engine
    this.findExecutable = findExecutable
    this.sessions = new Map()
  }

  // A live process holds its own event queue; the adapter drains it.
  open(dshSessionId, { cwd, resumeId, system, mode, mcp, model, effort, coordinationOnly }) {
    let session = this.sessions.get(dshSessionId)
    if (session !== undefined && session.dead) session = undefined
    if (session === undefined) {
      session = new ClaudeSession(this, dshSessionId)
      this.sessions.set(dshSessionId, session)
    }
    return session.start({ cwd, resumeId, system, mode, mcp, model, effort, coordinationOnly })
  }

  prompt(session, blocks, { signal } = {}) {
    return session.prompt(blocks, signal)
  }

  canSteer(session) {
    return session.activePrompt !== undefined
  }

  steer(session, input) {
    return session.steer(input)
  }

  cancel(session) {
    return session.cancel()
  }

  compact(session) {
    return session.compact()
  }

  // The adapter stopped reading this session. A process takes its model and tool
  // server when it starts, so it leaves too; a later open resumes the CLI session.
  forget(dshSessionId) {
    this.sessions.get(dshSessionId)?.kill()
    this.sessions.delete(dshSessionId)
  }

  async listModels() {
    return ['default', 'opus', 'sonnet', 'haiku'].map(id => ({ id, name: id === 'default' ? 'CLI default' : id }))
  }

  async close() {
    for (const session of this.sessions.values()) session.kill()
    this.sessions.clear()
  }
}

class ClaudeSession {
  constructor(engine, dshSessionId) {
    this.engine = engine
    this.dshSessionId = dshSessionId
    this.events = []
    this.waiters = []
    this.dead = false
    this.idWaiters = []
    this.turnCalls = new Set()
  }

  emit(event) {
    const waiter = this.waiters.shift()
    if (waiter !== undefined) waiter(event)
    else this.events.push(event)
  }
  next() {
    if (this.events.length > 0) return Promise.resolve(this.events.shift())
    return new Promise(resolve => this.waiters.push(resolve))
  }

  write(message) {
    if (!this.child?.stdin.writable) return false
    try { this.child.stdin.write(`${JSON.stringify(message)}\n`); return true } catch { this.dead = true; return false }
  }

  async start({ cwd, resumeId, system, mode, mcp, model, effort, coordinationOnly }) {
    if (this.child !== undefined) return this
    const bin = findEngineExecutable(this.engine.engine, name => this.engine.findExecutable(name))
    if (bin === undefined) throw Object.assign(new Error(missingExecutableMessage(this.engine.engine.name, this.engine.engine)), { code: 'NO_ADAPTER' })
    // Fixture scripts in tests ride in spec.args ahead of the real CLI flags.
    // The stream-json formats only exist in print mode: without `--print` the
    // CLI starts an interactive session and never speaks this protocol.
    const args = [...(this.engine.engine.args ?? []), '--print', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose']
    if (resumeId !== undefined) args.push('--resume', resumeId)
    if (system !== undefined) args.push('--append-system-prompt', system)
    if (mode !== undefined) args.push('--permission-mode', mode)
    if (model !== undefined && model !== 'default') args.push('--model', model)
    // A thinking level travels on the command line: print mode has no one to ask
    // later, and a level the user set would otherwise never reach the CLI.
    if (effort !== undefined && CLAUDE_EFFORTS.has(effort)) args.push('--effort', effort)
    // Print mode has no one to ask: without a prompt tool a call that needs
    // permission is refused outright. `stdio` sends it here as a
    // control_request, which becomes the Bot's approval card.
    args.push('--permission-prompt-tool', 'stdio')
    if (mcp !== undefined) {
      args.push('--mcp-config', JSON.stringify({
        mcpServers: { anbot: { type: 'http', url: mcp.url, headers: { Authorization: `Bearer ${mcp.token}` } } },
      }))
    }
    // Isolate keeps the user's own ~/.claude.json MCP servers and skills out of a
    // Bot's turns: without it every Bot silently gains the machine owner's tools.
    if (this.engine.engine.isolateMcp === true) args.push('--strict-mcp-config')
    // Anbot's own team tools need no approval, as for a model-backed Bot:
    // toolsFor() already narrowed what this Bot may call. A professional Bot is
    // also pre-approved for the read-only checkers, so a review never waits on
    // those. A Main Bot is not while it only coordinates: coordinationOnly
    // leaves the shell out.
    const allowed = claudeAllowedTools({ mcp, coordinationOnly })
    if (allowed.length > 0) args.push('--allowedTools', ...allowed)
    this.resumeId = resumeId
    cwd = resolve(cwd ?? process.cwd())
    // A resumed conversation may restore a shell directory we cannot observe.
    this.cwd = resumeId === undefined ? cwd : undefined
    const child = this.child = spawnAgent(bin, args, {
      env: engineEnv(this.engine.engine),
      cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    })
    // stderr is not part of the protocol, but it is where a CLI that cannot
    // start says why; its tail goes into the error the turn shows.
    let stderr = ''
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk) => { stderr = `${stderr}${chunk}`.slice(-4_000) })
    const fail = (message) => Object.assign(
      new Error(stderr.trim() === '' ? message : `${message}: ${stderr.trim().split('\n').slice(-5).join(' ')}`),
      { code: 'LOCAL_AGENT_EXIT' },
    )
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', lineSplitter(line => this.onLine(line)))
    // Writing to a CLI that has already exited fails asynchronously on stdin,
    // not on the child: without this listener the host dies with an unhandled
    // stream error. The failure goes into the session queue instead.
    child.stdin.on('error', (error) => {
      this.dead = true
      this.finishPrompt(false)
      const failure = fail(`${this.engine.engine.name} stopped reading input: ${error.message}`)
      this.rejectStart?.(failure)
      this.rejectStart = undefined
      this.emit({ type: 'error', error: failure })
    })
    child.on('error', (error) => {
      this.dead = true
      this.finishPrompt(false)
      const failure = fail(`${this.engine.engine.name} could not start: ${error.message}`)
      this.rejectStart?.(failure)
      this.rejectStart = undefined
      this.emit({ type: 'error', error: failure })
    })
    child.on('exit', (code, signal) => {
      this.dead = true
      this.finishPrompt(false)
      // Claude Code deletes old conversations; resuming one that is gone exits
      // before init with this line on stderr.
      if (this.resumeId !== undefined && this.cliSessionId === undefined && /no conversation found/i.test(stderr)) this.resumeMissing = true
      for (const resolve of this.idWaiters.splice(0)) resolve(undefined)
      this.emit({ type: 'error', error: fail(`${this.engine.engine.name} exited ${signal === null ? `with code ${code}` : `on ${signal}`}`) })
    })
    // The CLI sends `system/init` only once the first message arrives on stdin,
    // and this engine writes that message after start resolves: waiting for init
    // here would deadlock every turn. A spawned process counts as started; a CLI
    // that cannot start reports it through 'error' instead.
    this.started = new Promise((resolve, reject) => {
      this.rejectStart = reject
      child.once('spawn', () => { this.rejectStart = undefined; resolve() })
    })
    return this.started.then(() => this)
  }

  onLine(line) {
    let event
    try { event = JSON.parse(line) } catch { return }
    switch (event?.type) {
      case 'system':
        if (event.subtype === 'init') {
          this.cliSessionId = event.session_id
          if (typeof event.cwd === 'string' && isAbsolute(event.cwd)) this.cwd = event.cwd
          this.model = event.model
          for (const resolve of this.idWaiters.splice(0)) resolve(this.cliSessionId)
        } else if (event.subtype === 'compact_boundary') this.emit({ type: 'compaction', status: 'completed' })
        else if (event.subtype === 'status' && event.status === 'compacting') this.emit({ type: 'compaction', status: 'started' })
        break
      case 'assistant': {
        // Each response carries its usage, and what it read plus what it wrote is
        // what the context holds now. A subagent's (parent_tool_use_id) is its own.
        const usage = event.message?.usage
        if (usage !== undefined && event.parent_tool_use_id == null) {
          if (typeof event.message?.id === 'string' && event.message.id !== '') this.turnCalls.add(event.message.id)
          const used = ['input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens', 'output_tokens'].reduce((sum, key) => sum + (usage[key] ?? 0), 0)
          if (used > 0) this.emit({ type: 'context', used })
        }
        if (this.activePrompt?.cancelled) break
        for (const block of event.message?.content ?? []) {
          if (block.type === 'text') this.emit({ type: 'text', text: block.text ?? '' })
          else if (block.type === 'thinking') this.emit({ type: 'thought', text: block.thinking ?? '' })
          else if (block.type === 'tool_use') {
            // Shells, subagents and custom tools may change cwd without reporting it.
            if (!READ_TOOLS.has(block.name)) this.cwd = undefined
            this.emit({ type: 'activity', text: `▸ ${claudeActivity(block)}`, ...(String(block.name ?? '').startsWith('mcp__anbot__') ? { team: true } : {}) })
          }
        }
        break
      }
      case 'control_request': {
        const request = event.request ?? {}
        if (request.subtype === 'can_use_tool') {
          if (this.activePrompt?.cancelled) {
            this.write(permissionResponse(event.request_id, null, request.input))
            break
          }
          const tool = request.tool_name ?? 'tool'
          this.emit({
            type: 'permission', id: event.request_id, cwd: this.cwd,
            reply: (optionId) => {
              if (optionId === 'allow' && !READ_TOOLS.has(tool)) this.cwd = undefined
              this.write(permissionResponse(event.request_id, optionId, request.input))
            },
            action: `Run ${tool}`,
            detail: JSON.stringify(request),
            changes: !READ_TOOLS.has(tool),
            options: [{ optionId: 'allow', kind: 'allow_once', name: 'Allow' }, { optionId: 'deny', kind: 'reject_once', name: 'Deny' }],
          })
        }
        break
      }
      case 'result': {
        // A resume of a conversation the CLI no longer has ends at once, before
        // init and with no turn.
        if (this.resumeId !== undefined && this.cliSessionId === undefined && event.is_error === true && (event.num_turns ?? 0) === 0) {
          this.resumeMissing = true
          // It exits next and reads no more input.
          this.dead = true
          this.finishPrompt(false)
          this.emit({ type: 'error', error: Object.assign(new Error(`${this.engine.engine.name} no longer has this conversation`), { code: 'LOCAL_AGENT_EXIT' }) })
          break
        }
        if (this.activePrompt === undefined || !TERMINAL_RESULTS.has(event.subtype)
          || typeof this.cliSessionId !== 'string' || (event.session_id !== undefined && event.session_id !== this.cliSessionId)) break
        const cancelled = this.activePrompt.cancelled
        {
          // modelUsage names each model's window; the session's own model decides.
          const models = Object.entries(event.modelUsage ?? {})
          const size = (models.find(([name]) => name === this.model) ?? models.toSorted((a, b) => (b[1]?.contextWindow ?? 0) - (a[1]?.contextWindow ?? 0))[0])?.[1]?.contextWindow
          if (typeof size === 'number' && size > 0) this.emit({ type: 'context', size })
        }
        const observedCalls = this.turnCalls.size
        this.turnCalls.clear()
        const calls = positiveInt(event.num_turns) ?? (observedCalls > 0 ? observedCalls : undefined)
        this.running = false
        this.finishPrompt(true)
        if (cancelled) break
        this.emit(event.subtype === 'success' || event.is_error !== true
          ? { type: 'done', reason: 'stop', usage: usageOf(event.usage, calls) }
          : { type: 'error', error: new Error(event.result ?? 'the agent failed') })
        break
      }
      default: break
    }
  }

  // The CLI reports its session id with `system/init`, which arrives after
  // start() resolved: callers that must persist it wait here.
  whenSessionId() {
    if (this.cliSessionId !== undefined) return Promise.resolve(this.cliSessionId)
    if (this.dead) return Promise.resolve(undefined)
    return new Promise(resolve => { this.idWaiters.push(resolve) })
  }

  prompt(blocks, signal) {
    if (signal?.aborted) return Promise.resolve(true)
    if (this.activePrompt !== undefined) throw new Error('The previous Claude Code prompt is still stopping')
    if (this.running !== true) this.turnCalls.clear()
    this.running = true
    const active = { settled: Promise.withResolvers(), cancelled: false }
    this.activePrompt = active
    if (!this.write({ type: 'user', message: { role: 'user', content: claudeContent(blocks) } })) {
      this.dead = true
      this.finishPrompt(false)
      this.emit({ type: 'error', error: Object.assign(new Error('Claude Code stopped reading input'), { code: 'LOCAL_AGENT_EXIT' }) })
    }
    return active.settled.promise
  }

  // Input for a turn that is still running joins it; the turn's own result settles
  // the prompt, so the caller must not wait for it.
  steer(input) {
    const blocks = Array.isArray(input) ? input : [{ type: 'text', text: input }]
    if (this.activePrompt === undefined) return this.prompt(blocks)
    if (!this.write({ type: 'user', message: { role: 'user', content: claudeContent(blocks) } })) {
      this.dead = true
      this.finishPrompt(false)
      this.emit({ type: 'error', error: Object.assign(new Error('Claude Code stopped reading input'), { code: 'LOCAL_AGENT_EXIT' }) })
    }
    return Promise.resolve()
  }

  // `/compact` in stream-json runs the CLI's own compaction and ends with a result.
  compact() {
    void this.prompt([{ type: 'text', text: '/compact' }])
    return true
  }

  finishPrompt(terminal) {
    const active = this.activePrompt
    delete this.activePrompt
    active?.settled.resolve(terminal)
  }

  cancel() {
    const active = this.activePrompt
    if (active === undefined) return undefined
    if (!active.cancelled) {
      active.cancelled = true
      this.write({ type: 'control_request', request_id: randomUUID(), request: { subtype: 'interrupt' } })
    }
    return active.settled.promise
  }

  kill() {
    this.dead = true
    this.finishPrompt(false)
    const child = this.child
    this.child = undefined
    terminateChild(child)
  }
}

function claudeActivity(block) {
  const name = block.name ?? 'tool'
  const input = block.input !== null && typeof block.input === 'object' ? block.input : {}
  const command = input.command ?? input.cmd
  const detail = typeof command === 'string' && command.trim() !== ''
    ? `\`${command.trim().slice(0, 160)}\``
    : [input.description, input.file_path, input.path, input.pattern, input.url, input.query]
      .find(value => typeof value === 'string' && value.trim() !== '')?.trim().slice(0, 120)
  return detail ? `${name} ${detail}` : name
}

function claudeContent(blocks) {
  const out = []
  for (const block of blocks) {
    if (block.type === 'image') {
      out.push({
        type: 'image',
        source: {
          type: 'base64',
          media_type: block.mediaType ?? block.mimeType ?? 'image/png',
          data: block.data,
        },
      })
    } else if ((block.text ?? '') !== '') {
      out.push({ type: 'text', text: block.text })
    }
  }
  return out.length > 0 ? out : [{ type: 'text', text: '' }]
}

const positiveInt = value => (Number.isSafeInteger(value) && value > 0 ? value : undefined)

const usageOf = (usage, calls) => (usage === undefined ? undefined : {
  inputTokens: usage.input_tokens ?? 0,
  outputTokens: usage.output_tokens ?? 0,
  ...(usage.cache_read_input_tokens ? { cacheReadTokens: usage.cache_read_input_tokens } : {}),
  ...(usage.cache_creation_input_tokens ? { cacheWriteTokens: usage.cache_creation_input_tokens } : {}),
  ...(calls !== undefined && calls > 1 ? { calls } : {}),
})
