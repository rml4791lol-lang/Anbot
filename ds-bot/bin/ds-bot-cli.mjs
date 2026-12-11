#!/usr/bin/env node
// Thin CLI for Anbot:
//   anbot doctor [...]             diagnose / fix stale DSH pins (delegates to ds-bot-doctor.mjs)
//   anbot mcp                      stdio <-> Streamable HTTP (/mcp) bridge for external coding agents
//   anbot send --bot|--group ...   send a message or background task and optionally wait/stream
//   anbot bots | groups            list authorized Bots or group chats
//   anbot runs                     list recent Runs
//   anbot run <runId>              inspect, --cancel, or --watch a Run
//   anbot respond <runId>          answer a Run waiting for human input
//   anbot history --bot|--group    read a Bot's or group's recent messages
//   anbot event ...                submit an external untrusted event to POST /v1/events
//   anbot health                   check local API gateway connectivity
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { envValueTrimmed } from '../src/shared/env.js'
import { isLoopbackHost } from '../src/features/api/host/api/auth.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const DOCTOR_BIN = join(HERE, 'ds-bot-doctor.mjs')

function desktopDataDir() {
  const home = homedir()
  const candidates = process.platform === 'darwin'
    ? [join(home, 'Library', 'Application Support', 'Anbot', 'locations.json')]
    : process.platform === 'win32'
      ? [join(process.env.APPDATA || join(home, 'AppData', 'Roaming'), 'Anbot', 'locations.json')]
      : [join(process.env.XDG_CONFIG_HOME || join(home, '.config'), 'Anbot', 'locations.json')]
  for (const file of candidates) {
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8'))
      if (typeof parsed?.dataDir === 'string' && parsed.dataDir.trim() !== '') return parsed.dataDir.trim()
    } catch { /* absent */ }
  }
  return undefined
}

export function discoverEndpoint({ endpoint, home } = {}) {
  const checked = value => {
    let url
    try { url = new URL(value) } catch { throw Object.assign(new Error('Invalid API endpoint URL'), { code: 'cli/invalid-endpoint' }) }
    const authority = /^http:\/\/([^/\\?#]+)/i.exec(value)?.[1]
    if (url.protocol !== 'http:' || !authority || !isLoopbackHost(authority) || url.username || url.password) {
      throw Object.assign(new Error('API endpoint must use HTTP on a loopback host'), { code: 'cli/invalid-endpoint' })
    }
    return value.replace(/\/+$/, '')
  }
  const explicit = endpoint || envValueTrimmed('ANBOT_API_ENDPOINT')
  if (explicit) {
    const baseUrl = checked(explicit)
    return { baseUrl, mcpUrl: `${baseUrl}/mcp` }
  }
  const roots = []
  const explicitHome = home || process.env.ANBOT_HOME?.trim()
  if (explicitHome) {
    roots.push(explicitHome, join(explicitHome, 'bot'))
  }
  if (process.env.DSH_HOME?.trim()) {
    roots.push(join(process.env.DSH_HOME.trim(), 'bot'))
  }
  const appData = desktopDataDir()
  if (appData) roots.push(join(appData, 'bot'))
  roots.push(join(homedir(), '.anbot', 'bot'), join(homedir(), '.dsh', 'bot'))

  for (const dir of roots) {
    const file = join(dir, 'api-endpoint.json')
    if (!existsSync(file)) continue
    let parsed
    try { parsed = JSON.parse(readFileSync(file, 'utf8')) } catch { continue }
    const baseUrl = checked(parsed?.baseUrl)
    const mcpUrl = parsed.mcpUrl ? checked(parsed.mcpUrl) : `${baseUrl}/mcp`
    return { baseUrl, mcpUrl, file }
  }
  return null
}

export function resolveToken({ tokenFile } = {}) {
  if (tokenFile) {
    try {
      const text = readFileSync(tokenFile, 'utf8').trim()
      if (text !== '') return text
    } catch (error) {
      throw new Error(`Cannot read token file ${tokenFile}: ${error?.message ?? error}`)
    }
  }
  const envToken = envValueTrimmed('ANBOT_API_TOKEN')
  if (envToken) return envToken
  return ''
}

// Flags per command; every command also takes the global ones. A value flag given
// without a value, or any flag the command does not know, is a usage error.
const GLOBAL_OPTIONS = ['json', 'endpoint', 'home', 'token-file']
const COMMAND_OPTIONS = {
  mcp: [],
  health: [],
  bots: [],
  groups: [],
  send: ['bot', 'group', 'text', 'title', 'mentions', 'wait', 'idempotency-key', 'on-human', 'task', 'stream'],
  runs: ['status', 'target', 'limit'],
  run: ['cancel', 'watch'],
  respond: ['action-id', 'choice', 'answer', 'action', 'values'],
  history: ['bot', 'group', 'limit', 'cursor'],
  event: ['source', 'type', 'summary', 'payload', 'event-id', 'thread-key', 'title', 'bot', 'group', 'dry-run'],
}
const BOOLEAN_OPTIONS = new Set(['json', 'task', 'stream', 'cancel', 'watch', 'dry-run'])

function parseFlags(argv, allowed) {
  const flags = {}
  const positional = []
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (!arg.startsWith('--')) {
      positional.push(arg)
      continue
    }
    const eq = arg.indexOf('=')
    const name = eq > 2 ? arg.slice(2, eq) : arg.slice(2)
    if (!allowed.has(name)) throw Object.assign(new Error(`Unknown option --${name}`), { code: 'cli/usage', exitCode: 2 })
    if (BOOLEAN_OPTIONS.has(name)) {
      flags[name] = eq > 2 ? arg.slice(eq + 1) !== 'false' : true
      continue
    }
    if (eq > 2) {
      flags[name] = arg.slice(eq + 1)
      continue
    }
    const next = argv[i + 1]
    if (next === undefined || next.startsWith('--')) {
      throw Object.assign(new Error(`--${name} needs a value`), { code: 'cli/usage', exitCode: 2 })
    }
    flags[name] = next
    i += 1
  }
  return { flags, positional }
}

function usage() {
  return [
    'Usage: anbot <command> [options]',
    '',
    'Commands:',
    '  mcp                     Bridge stdio MCP to the local Anbot API (/mcp)',
    '  send                    Send a message or background task to a Bot or group',
    '    --bot <id|name> | --group <id|name> --text "..."',
    '    --task --title <t> --mentions <ids> --wait <sec> --idempotency-key <k>',
    '    --stream [--on-human exit|keep]   exit 3 on a human card unless --on-human keep',
    '  bots                    List authorized Bots',
    '  groups                  List authorized group chats',
    '  runs                    List recent Runs  [--status <s>] [--target <bot|group id>] [--limit <n>]',
    '  run <runId>             Inspect a Run   [--cancel] [--watch]',
    '    --watch               Follow /v1/runs/{id}/events until the Run ends (resumes after a drop)',
    '  respond <runId>         Answer a waiting_human Run  --action-id <id>',
    '    --choice allow|reject     tool approvals',
    '    --answer <text|json>      question answers',
    '    --action <componentId> --values <json>   interactive view cards',
    '  history --bot|--group <id>   Read recent messages  [--limit <n>] [--cursor <json>]',
    '  event                   Submit an external event to /v1/events',
    '  health                  Check local API server health',
    '  doctor [--fix]          Diagnose or repair stale DSH package pins',
    '',
    'Global options:',
    '  --endpoint <url>        Override base URL (default: auto-discover api-endpoint.json)',
    '  --home <dir>            Specify Anbot data directory for endpoint discovery',
    '  --token-file <path>     Read Bearer token from file (default: ANBOT_API_TOKEN env)',
    '  --json                  Output raw JSON; errors print as {"error":{"code","message"}} on stdout',
    '',
    'Exit codes:',
    '  0  the Run completed, or a command that starts no Run succeeded',
    '  1  any other error (transport, server, unexpected)',
    '  2  usage error',
    '  3  the Run is waiting for human input (see respond)',
    '  4  the Run failed or was stopped',
    '  5  missing API token, or the server rejected it',
    '  6  the Run has not finished yet (queued or running)',
  ].join('\n')
}

async function apiRequest({ endpoint, token, method = 'GET', path, body, headers = {} }) {
  const url = `${endpoint.baseUrl}${path}`
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  const text = await res.text()
  let parsed = null
  try { parsed = text ? JSON.parse(text) : null } catch {}
  if (!res.ok) {
    const msg = parsed?.error?.message || text || `HTTP ${res.status}`
    const err = new Error(msg)
    err.status = res.status
    err.code = parsed?.error?.code
    throw err
  }
  return parsed
}

const TERMINAL_EXIT = { completed: 0, failed: 4, stopped: 4, waiting_human: 3 }

// A Run's status decides the exit code: 0 completed, 3 needs a human, 4 failed/stopped,
// 6 still queued or running (`--wait` timed out, or `run` looked too early).
export function exitCodeForRun(run) {
  const status = run?.status
  if (status in TERMINAL_EXIT) return TERMINAL_EXIT[status]
  return status === 'queued' || status === 'running' ? 6 : 1
}

// Only authentication and permission failures mean "fix the token": other 403s
// (an action only the user may answer, a stranger's Origin) are plain errors.
const AUTH_CODES = new Set([
  'api/unauthorized',
  'api/token-in-query',
  'api/token-paused',
  'api/token-expired',
  'api/scope-required',
  'api/target-forbidden',
  'api/forbidden',
])

function exitCodeForError(error) {
  if (typeof error?.exitCode === 'number') return error.exitCode
  const status = error?.status
  if (status === 401) return 5
  if (status === 403 && (AUTH_CODES.has(error?.code) || error?.code === undefined)) return 5
  return 1
}

// One error path for every command: `--json` keeps stdout machine readable, never a stack.
function reportError(command, error, asJson) {
  const message = error?.message ?? String(error)
  if (asJson) {
    const code = typeof error?.code === 'string' && error.code !== '' ? error.code : (error?.status ? `http/${error.status}` : 'cli/error')
    process.stdout.write(`${JSON.stringify({ error: { code, message } })}\n`)
  } else {
    console.error(`anbot ${command}: ${message}`)
  }
  return exitCodeForError(error)
}

function usageError(command, message, asJson) {
  return reportError(command, Object.assign(new Error(message), { code: 'cli/usage', exitCode: 2 }), asJson)
}

function pendingActionLines(pendingAction, runId) {
  if (!pendingAction) return []
  const lines = [`waiting_human (${pendingAction.kind}): ${pendingAction.summary ?? ''}`]
  lines.push(`  actionId: ${pendingAction.actionId}`)
  lines.push(`  kind: ${pendingAction.kind}`)
  lines.push(`  canRespondViaApi: ${pendingAction.canRespondViaApi === true}`)
  if (Array.isArray(pendingAction.options) && pendingAction.options.length > 0) {
    lines.push(`  options: ${pendingAction.options.map(option => typeof option === 'string' ? option : option?.label ?? option?.value).filter(Boolean).join(', ')}`)
  }
  if (pendingAction.canRespondViaApi === true) {
    const action = pendingAction.kind === 'approval'
      ? `--choice allow`
      : pendingAction.kind === 'question' ? '--answer "<text>"' : '--action <componentId> --values <json>'
    lines.push(`  respond with: anbot respond ${runId} --action-id ${pendingAction.actionId} ${action}`)
  }
  return lines
}

function runLines(data) {
  const lines = [`${data.runId} · ${data.status}`]
  if (data.output?.text) lines.push(data.output.text)
  lines.push(...pendingActionLines(data.pendingAction, data.runId))
  if (data.status === 'failed' && data.error?.message) lines.push(`failed: ${data.error.message}`)
  return lines
}

// `history` prints the same item shapes the chat shows, one line each.
function historyLine(item) {
  const time = Number.isFinite(item?.time) ? new Date(item.time).toISOString() : '-'
  const role = item?.kind ?? '-'
  const name = item?.name ?? item?.botId ?? '-'
  const text = String(item?.text ?? '').replace(/\s+/gu, ' ').trim()
  return `${time}\t${role}\t${name}\t${text.length > 200 ? `${text.slice(0, 200)}…` : text}`
}

function parseSseBlock(block, onEvent) {
  let event = 'message'
  let id
  const dataLines = []
  for (const line of block.split(/\r?\n/u)) {
    if (line.startsWith('event:')) event = line.slice(6).trim()
    else if (line.startsWith('id:')) id = line.slice(3).trim()
    else if (line.startsWith('data:')) dataLines.push(line.slice(5).replace(/^ /u, ''))
  }
  const payload = dataLines.join('\n').trim()
  if (payload === '' || payload === '[DONE]') return true
  try { return onEvent(event, JSON.parse(payload), id) } catch { return true }
}

async function readSse(body, onEvent) {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  // Returns false when the handler asked to stop reading.
  const feed = block => parseSseBlock(block, (event, payload, id) => onEvent(event, payload, id)) !== false
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let match
      while ((match = /\r?\n\r?\n/u.exec(buffer)) !== null) {
        if (!feed(buffer.slice(0, match.index))) {
          await reader.cancel().catch(() => {})
          return false
        }
        buffer = buffer.slice(match.index + match[0].length)
      }
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
  buffer += decoder.decode()
  if (buffer.trim() !== '') feed(buffer)
  return true
}

const TERMINAL_EVENTS = new Set(['run.completed', 'run.failed', 'run.stopped'])
const WATCH_ATTEMPTS = 20
// A host restart is the expected reason for a gap: retry often enough to cover it
// well within WATCH_ATTEMPTS without stalling a script for half a minute.
const WATCH_DELAY_MAX_MS = 500
const SHUTDOWN_EVENT = 'shutdown'
// One history page is 60 events on the server (EARLIER_PAGE in src/features/checkpoints/host/parts.js).
const HISTORY_PAGE = 60

// Follows GET /v1/runs/{id}/events to the end. A dropped connection, a failed read or a
// server `shutdown` resumes from the last event id the server sent, so no event is lost
// and none repeats. Gives up after WATCH_ATTEMPTS reconnects in a row.
async function watchRun({ endpoint, token, runId, onEvent }) {
  let lastEventId
  const printed = new Set()
  for (let attempt = 0; ; attempt += 1) {
    let res
    try {
      res = await fetch(`${endpoint.baseUrl}/v1/runs/${encodeURIComponent(runId)}/events`, {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'text/event-stream',
          ...(lastEventId === undefined ? {} : { 'Last-Event-ID': lastEventId }),
        },
      })
    } catch (error) {
      if (attempt >= WATCH_ATTEMPTS) throw error
      await new Promise(resolve => setTimeout(resolve, Math.min(WATCH_DELAY_MAX_MS, 100 * 2 ** attempt)))
      continue
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '')
      let parsed
      try { parsed = text ? JSON.parse(text) : null } catch {}
      const error = new Error(parsed?.error?.message || text || `HTTP ${res.status}`)
      error.status = res.status
      error.code = parsed?.error?.code
      throw error
    }
    let closed = false
    let shutdown = false
    try {
      await readSse(res.body, (event, payload, id) => {
        if (event === SHUTDOWN_EVENT) {
          // The host is going away; the Run's own stream is still the way to its end.
          shutdown = true
          return false
        }
        if (id !== undefined && id !== '') {
          if (printed.has(id)) return true
          printed.add(id)
          lastEventId = id
        }
        onEvent(event, payload)
        // A settled Run's stream stays open for other readers; stop at its end event.
        if (TERMINAL_EVENTS.has(event)) {
          closed = true
          return false
        }
        return true
      })
    } catch {
      // The socket died mid-stream (TypeError: terminated and the like): reconnect.
    }
    if (closed) return
    if (attempt >= WATCH_ATTEMPTS) {
      throw Object.assign(new Error(`Lost the Run event stream after ${WATCH_ATTEMPTS} reconnects`), { code: 'cli/stream-ended' })
    }
    if (!shutdown) await new Promise(resolve => setTimeout(resolve, Math.min(WATCH_DELAY_MAX_MS, 100 * 2 ** attempt)))
  }
}

function watchEventPrint(event, payload, asJson) {
  if (asJson) {
    process.stdout.write(`${JSON.stringify({ event, ...payload })}\n`)
    return
  }
  if (event === 'delta' && typeof payload?.text === 'string') process.stdout.write(payload.text)
  else if (event === 'group.message' && payload?.message) console.log(`${payload.message.name}: ${payload.message.text}`)
  else if (event === 'tool.call' && payload?.name) console.error(`[tool: ${payload.name}]`)
  else if (event === 'human.required') {
    for (const line of pendingActionLines(payload.pendingAction, payload.runId)) console.log(line)
  } else if (event === 'run.resumed') console.log('[human input received]')
}

async function runMcpBridge({ endpoint, token }) {
  const url = endpoint.mcpUrl
  const inFlight = new Set()
  const send = message => process.stdout.write(`${JSON.stringify(message)}\n`)
  const sendError = (id, code, message) => {
    if (id !== undefined) send({ jsonrpc: '2.0', id, error: { code, message } })
  }

  async function forward(raw) {
    let parsed
    try {
      parsed = JSON.parse(raw)
    } catch {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
      return
    }
    const hasId = parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) && parsed.id !== undefined
    let response
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: raw,
      })
    } catch (error) {
      sendError(hasId ? parsed.id : undefined, -32603, error instanceof Error ? error.message : String(error))
      return
    }
    if (response.status === 202 || response.status === 204) {
      await response.body?.cancel().catch(() => {})
      return
    }
    if (!response.ok) {
      const detail = (await response.text().catch(() => '')).trim()
      sendError(hasId ? parsed.id : undefined, -32603, detail || `MCP HTTP ${response.status}`)
      return
    }
    const ct = response.headers.get('content-type') ?? ''
    if (ct.includes('text/event-stream') && response.body !== null) {
      await readSse(response.body, (_event, msg) => send(msg))
      return
    }
    const text = (await response.text()).trim()
    if (text === '') return
    try {
      const data = JSON.parse(text)
      if (Array.isArray(data)) for (const item of data) send(item)
      else send(data)
    } catch {
      if (hasId) sendError(parsed.id, -32603, 'Invalid MCP JSON response')
    }
  }

  return await new Promise((resolve) => {
    const lines = createInterface({ input: process.stdin, crlfDelay: Infinity })
    lines.on('line', (line) => {
      const trimmed = line.trim()
      if (trimmed === '') return
      const task = forward(trimmed).finally(() => inFlight.delete(task))
      inFlight.add(task)
    })
    lines.on('close', () => {
      void Promise.allSettled(inFlight).then(() => resolve(0))
    })
  })
}

export async function main(argv) {
  const [command, ...rest] = argv.slice(2)
  if (!command || command === '--help' || command === '-h' || command === 'help') {
    console.log(usage())
    return command ? 0 : 2
  }
  if (command === 'doctor') {
    const result = spawnSync(process.execPath, [DOCTOR_BIN, 'doctor', ...rest], { stdio: 'inherit' })
    return result.status ?? 1
  }

  const options = COMMAND_OPTIONS[command]
  // How the error path knows to print JSON before the flags are parsed.
  const wantsJson = rest.some(arg => arg === '--json' || arg.startsWith('--json='))
  if (options === undefined) {
    if (wantsJson) reportError('anbot', Object.assign(new Error(`Unknown command "${command}"`), { code: 'cli/usage' }), true)
    else console.error(`anbot: unknown command "${command}"\n\n${usage()}`)
    return 2
  }
  const parsed = (() => {
    try {
      return parseFlags(rest, new Set([...GLOBAL_OPTIONS, ...options]))
    } catch (error) {
      reportError(command, error, wantsJson)
      return null
    }
  })()
  if (parsed === null) return 2
  const { flags, positional } = parsed
  const asJson = flags.json === true
  const endpoint = (() => {
    try {
      return discoverEndpoint({
        endpoint: typeof flags.endpoint === 'string' ? flags.endpoint : undefined,
        home: typeof flags.home === 'string' ? flags.home : undefined,
      })
    } catch (error) {
      return error
    }
  })()
  if (endpoint instanceof Error) return reportError(command, endpoint, asJson)
  if (endpoint === null) {
    const error = Object.assign(new Error('Local API endpoint not found. Enable Settings → API in Anbot, or pass --endpoint <url>.'), { code: 'cli/no-endpoint' })
    return reportError(command, error, asJson)
  }
  let token
  try {
    token = resolveToken({ tokenFile: typeof flags['token-file'] === 'string' ? flags['token-file'] : undefined })
  } catch (error) {
    return reportError(command, error, asJson)
  }
  if (!token) {
    const error = Object.assign(new Error('Missing API token. Set ANBOT_API_TOKEN or pass --token-file <path>.'), { code: 'cli/missing-token' })
    if (asJson) reportError(command, error, true)
    else console.error('anbot: missing API token. Set ANBOT_API_TOKEN or pass --token-file <path>.')
    return 5
  }

  try {
    if (command === 'mcp') {
      return await runMcpBridge({ endpoint, token })
    }
    if (command === 'health') {
      const data = await apiRequest({ endpoint, token, path: '/v1/health' })
      console.log(asJson ? JSON.stringify(data, null, 2) : `ok · v${data.pluginVersion} · ${endpoint.baseUrl}`)
      return 0
    }
    if (command === 'bots') {
      const data = await apiRequest({ endpoint, token, path: '/v1/bots' })
      if (asJson) console.log(JSON.stringify(data, null, 2))
      else for (const b of data.bots ?? []) console.log(`${b.id}\t${b.name}\t${b.role || '-'}\t${b.busy ? 'busy' : 'idle'}`)
      return 0
    }
    if (command === 'groups') {
      const data = await apiRequest({ endpoint, token, path: '/v1/groups' })
      if (asJson) console.log(JSON.stringify(data, null, 2))
      else for (const g of data.groups ?? []) console.log(`${g.id}\t${g.name}\t${(g.members ?? []).length} members\t${g.busy ? 'busy' : 'idle'}`)
      return 0
    }
    if (command === 'runs') {
      const query = new URLSearchParams()
      if (typeof flags.status === 'string') query.set('status', flags.status)
      if (typeof flags.target === 'string') query.set('targetId', flags.target)
      if (flags.limit !== undefined) {
        const limit = Number(flags.limit)
        if (!Number.isSafeInteger(limit) || limit < 1) {
          return usageError('runs', '--limit must be a positive integer', asJson)
        }
        query.set('limit', String(limit))
      }
      const suffix = query.size > 0 ? `?${query}` : ''
      const data = await apiRequest({ endpoint, token, path: `/v1/runs${suffix}` })
      if (asJson) console.log(JSON.stringify(data, null, 2))
      else {
        for (const run of data.runs ?? []) {
          const target = `${run.target?.kind ?? '?'}/${run.target?.name ?? run.target?.id ?? '?'}`
          console.log(`${run.createdAt}\t${run.runId}\t${run.status}\t${target}\t${run.mode ?? '-'}`)
        }
      }
      return 0
    }
    if (command === 'history') {
      const bot = typeof flags.bot === 'string' ? flags.bot : undefined
      const group = typeof flags.group === 'string' ? flags.group : undefined
      if ((!bot && !group) || (bot && group)) {
        return usageError('history', 'specify exactly one of --bot <id|name> or --group <id|name>', asJson)
      }
      const query = new URLSearchParams()
      // The server pages 60 events at a time and then keeps only the newest `limit`
      // of them, so a smaller limit would drop the rest of the page the cursor has
      // already moved past. Ask for at least one full page and print all of it.
      if (flags.limit !== undefined) {
        const limit = Number(flags.limit)
        if (!Number.isSafeInteger(limit) || limit < 1) {
          return usageError('history', '--limit must be a positive integer', asJson)
        }
        query.set('limit', String(Math.max(limit, HISTORY_PAGE)))
      } else {
        query.set('limit', String(HISTORY_PAGE))
      }
      if (typeof flags.cursor === 'string') {
        try { JSON.parse(flags.cursor) } catch {
          return usageError('history', '--cursor must be the cursor JSON a previous page printed', asJson)
        }
        query.set('cursor', flags.cursor)
      }
      const path = bot
        ? `/v1/bots/${encodeURIComponent(bot)}/messages`
        : `/v1/groups/${encodeURIComponent(group)}/messages`
      const data = await apiRequest({ endpoint, token, path: `${path}${query.size > 0 ? `?${query}` : ''}` })
      if (asJson) console.log(JSON.stringify(data, null, 2))
      else {
        for (const item of data.items ?? []) console.log(historyLine(item))
        // The next page needs the cursor back verbatim; it is the only way to ask for it.
        if (data.cursor !== null && data.cursor !== undefined) console.log(`next: --cursor '${JSON.stringify(data.cursor)}'`)
      }
      return 0
    }
    if (command === 'run') {
      const runId = positional[0]
      if (!runId) {
        return usageError('run', 'missing <runId>', asJson)
      }
      if (flags.watch === true && flags.cancel === true) {
        return usageError('run', '--watch and --cancel cannot be used together', asJson)
      }
      if (flags.watch === true) {
        let last = null
        await watchRun({
          endpoint,
          token,
          runId,
          onEvent: (event, payload) => {
            watchEventPrint(event, payload, asJson)
            if (TERMINAL_EVENTS.has(event)) last = payload
          },
        })
        // NDJSON only: each event is already one line, so no trailing pretty-printed copy.
        return last === null ? 0 : exitCodeForRun(last)
      }
      const data = flags.cancel === true
        ? await apiRequest({ endpoint, token, method: 'POST', path: `/v1/runs/${encodeURIComponent(runId)}/cancel` })
        : await apiRequest({ endpoint, token, path: `/v1/runs/${encodeURIComponent(runId)}` })
      if (asJson) console.log(JSON.stringify(data, null, 2))
      else console.log(runLines(data).join('\n'))
      return exitCodeForRun(data)
    }
    if (command === 'respond') {
      const runId = positional[0]
      if (!runId) {
        return usageError('respond', 'missing <runId>', asJson)
      }
      if (typeof flags['action-id'] !== 'string' || flags['action-id'].trim() === '') {
        return usageError('respond', '--action-id <id> is required (see the pendingAction line of `anbot run <runId>`)', asJson)
      }
      if (typeof flags.choice === 'string' && !['allow', 'reject'].includes(flags.choice)) {
        return usageError('respond', '--choice must be "allow" or "reject"', asJson)
      }
      if ((typeof flags.action === 'string') !== (typeof flags.values === 'string')) {
        return usageError('respond', '--action and --values must be given together for an interactive view', asJson)
      }
      let values
      if (typeof flags.values === 'string') {
        try { values = JSON.parse(flags.values) } catch {
          return usageError('respond', '--values must be JSON', asJson)
        }
      }
      let answer
      if (typeof flags.answer === 'string') {
        // A JSON answer keeps its shape ({selected:[...]}, {custom:"..."}) so a
        // multi-select can be sent; any other text is passed through as written.
        let parsed
        try { parsed = JSON.parse(flags.answer) } catch {}
        answer = parsed !== null && typeof parsed === 'object' ? parsed : flags.answer
      }
      const body = {
        actionId: flags['action-id'],
        ...(typeof flags.choice === 'string' ? { choice: flags.choice } : {}),
        ...(answer !== undefined ? { answer } : {}),
        ...(typeof flags.action === 'string' ? { action: flags.action } : {}),
        ...(values !== undefined ? { values } : {}),
      }
      const data = await apiRequest({ endpoint, token, method: 'POST', path: `/v1/runs/${encodeURIComponent(runId)}/respond`, body })
      if (asJson) console.log(JSON.stringify(data, null, 2))
      else console.log(runLines(data).join('\n'))
      return exitCodeForRun(data)
    }
    if (command === 'send') {
      const bot = typeof flags.bot === 'string' ? flags.bot : undefined
      const group = typeof flags.group === 'string' ? flags.group : undefined
      const text = typeof flags.text === 'string' ? flags.text : ''
      if ((!bot && !group) || (bot && group) || text.trim() === '') {
        return usageError('send', 'specify --bot <id|name> or --group <id|name>, and --text "..."', asJson)
      }
      const onHuman = typeof flags['on-human'] === 'string' ? flags['on-human'] : 'exit'
      if (!['exit', 'keep'].includes(onHuman)) {
        return usageError('send', '--on-human must be "exit" or "keep"', asJson)
      }
      const path = bot
        ? `/v1/bots/${encodeURIComponent(bot)}/messages`
        : `/v1/groups/${encodeURIComponent(group)}/messages`
      const headers = {}
      if (typeof flags['idempotency-key'] === 'string') headers['Idempotency-Key'] = flags['idempotency-key']
      const body = {
        text,
        ...(bot && flags.task === true ? { mode: 'task' } : {}),
        ...(typeof flags.title === 'string' ? { title: flags.title } : {}),
        ...(group && typeof flags.mentions === 'string' ? { mentions: flags.mentions.split(',').map(s => s.trim()).filter(Boolean) } : {}),
        ...(flags.wait !== undefined ? { wait: Number(flags.wait) || 0 } : {}),
        ...(flags.stream === true ? { stream: true } : {}),
      }
      if (flags.stream === true) {
        const res = await fetch(`${endpoint.baseUrl}${path}`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'text/event-stream', ...headers },
          body: JSON.stringify(body),
        })
        if (!res.ok) {
          const raw = await res.text()
          let parsed
          try { parsed = raw ? JSON.parse(raw) : null } catch {}
          const error = new Error(parsed?.error?.message || raw || `HTTP ${res.status}`)
          error.status = res.status
          error.code = parsed?.error?.code
          return reportError('send', error, asJson)
        }
        let runId = null
        let human = null
        let terminal = null
        const handle = (event, payload) => {
          if (typeof payload?.runId === 'string') runId = payload.runId
          if (event === SHUTDOWN_EVENT) return false
          if (asJson) console.log(JSON.stringify({ event, ...payload }))
          else if (event === 'delta' && payload.text) process.stdout.write(payload.text)
          else if (event === 'group.message' && payload.message) console.log(`${payload.message.name}: ${payload.message.text}`)
          else if (event === 'human.required') {
            if (!asJson) process.stdout.write('\n')
            for (const line of pendingActionLines(payload.pendingAction, runId ?? payload.runId ?? '<runId>')) console.log(line)
          } else if (event === 'run.completed') { if (!asJson) console.log('') }
          if (TERMINAL_EVENTS.has(event)) {
            terminal = event
            return true
          }
          // `--on-human exit` (the default) stops at the card so a script can answer it;
          // `keep` follows the stream through the answer to the Run's end.
          if (onHuman === 'exit' && event === 'human.required') {
            human = payload
            return false
          }
          return true
        }
        try {
          await readSse(res.body, handle)
        } catch {
          // A broken socket is not the end of the Run; the watch below picks it up.
        }
        if (human !== null) return 3
        if (terminal === null && runId !== null) {
          // The stream ended without a Run terminal event (host shutdown, revoked token,
          // dropped connection): follow the Run's own stream instead of reporting success.
          // Its buffer replays from the start, so only the terminal event is printed.
          await watchRun({ endpoint, token, runId, onEvent: (event, payload) => {
            if (!TERMINAL_EVENTS.has(event)) return
            terminal = event
            if (asJson) console.log(JSON.stringify({ event, ...payload }))
          } })
        }
        if (terminal === null) {
          throw Object.assign(new Error('The Run event stream ended before the Run finished'), { code: 'cli/stream-ended' })
        }
        return terminal === 'run.failed' || terminal === 'run.stopped' ? 4 : 0
      }
      const data = await apiRequest({ endpoint, token, method: 'POST', path, body, headers })
      if (asJson) console.log(JSON.stringify(data, null, 2))
      else console.log(runLines(data).join('\n'))
      return exitCodeForRun(data)
    }
    if (command === 'event') {
      const source = typeof flags.source === 'string' ? flags.source : 'cli'
      const type = typeof flags.type === 'string' ? flags.type : 'external.event'
      let payload
      if (typeof flags.payload === 'string') {
        try { payload = JSON.parse(flags.payload) } catch { payload = flags.payload }
      }
      const body = {
        source,
        type,
        ...(typeof flags['event-id'] === 'string' ? { eventId: flags['event-id'] } : {}),
        ...(typeof flags['thread-key'] === 'string' ? { threadKey: flags['thread-key'] } : {}),
        ...(typeof flags.title === 'string' ? { title: flags.title } : {}),
        ...(typeof flags.summary === 'string' ? { summary: flags.summary } : {}),
        ...(payload !== undefined ? { payload } : {}),
        ...(typeof flags.bot === 'string' ? { target: { kind: 'bot', id: flags.bot } } : {}),
        ...(typeof flags.group === 'string' ? { target: { kind: 'group', id: flags.group } } : {}),
        dryRun: flags['dry-run'] === true,
      }
      const data = await apiRequest({ endpoint, token, method: 'POST', path: '/v1/events', body })
      console.log(asJson ? JSON.stringify(data, null, 2) : `${data.ledgerEventId} · ${data.status}`)
      return 0
    }
    console.error(`anbot: unknown command "${command}"\n\n${usage()}`)
    return 2
  } catch (error) {
    return reportError(command, error, asJson)
  }
}

function invokedDirectly() {
  if (process.argv[1] === undefined) return false
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])
  } catch {
    return import.meta.url === pathToFileURL(process.argv[1]).href
  }
}

if (invokedDirectly()) {
  main(process.argv).then(code => process.exit(code))
}
