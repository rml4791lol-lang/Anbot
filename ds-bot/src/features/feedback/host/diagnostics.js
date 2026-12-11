// Diagnostics: what went wrong on this host, kept where the user can see it and report it.
// DSH mounts no exporter for ctx.logger once it has started, so warnings would otherwise
// reach only stderr. Entries are kept in memory and in <home>/logs/diagnostics.jsonl, so
// a report written after a restart still has them. Every text is cleaned of saved keys,
// credential-like strings and the home folder before it is kept and again before it is
// shown, because the report is meant for a public issue.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { appendFile, mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { arch, homedir, platform, release } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { format } from 'node:util'

export const KEEP = 200
// The shape of one entry. Lines written before it existed carry no `v`, `app` or `proc`.
export const ENTRY_VERSION = 1
const LOG_MAX_BYTES = 1 << 20
// The same failure within this window is counted on one line instead of logged again.
const DEDUPE_MS = 5 * 60 * 1000
const STACK_LINES = 8
const TEXT_MAX = 2000
export const REPORT_ENTRIES = 20
// Anbot's own issues: bug reports from this build go to the Anbot repository, not upstream Anbot.
export const ISSUES_REPOSITORY = 'rml4791lol-lang/Anbot'
export const ISSUES_URL = `https://github.com/${ISSUES_REPOSITORY}/issues/new`

const quote = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// Shapes of credentials that are not saved keys: provider keys, bearer tokens, and
// token or key parameters in addresses (the Web login address carries one).
const CREDENTIALS = [
  [/\bsk-[A-Za-z0-9_*.-]{6,}/g, 'sk-[hidden]'],
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{16,}/g, '[hidden]'],
  [/\bgithub_pat_[A-Za-z0-9_]{16,}/g, '[hidden]'],
  [/\bAKIA[0-9A-Z]{16}\b/g, '[hidden]'],
  [/\bxox[baprs]-[A-Za-z0-9-]{8,}/g, '[hidden]'],
  [/\bAIza[A-Za-z0-9_-]{20,}/g, '[hidden]'],
  // JSON web tokens: three base64url parts, the first always starting eyJ.
  [/\beyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}/g, '[hidden]'],
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=*-]{8,}/gi, '$1 [hidden]'],
  [/([?&#](?:token|access_token|api_key|apikey|key|secret|password)=)[^&\s"']+/gi, '$1[hidden]'],
  [/(["']?(?:api[_-]?key|authorization|x-api-key|password|secret)["']?\s*[:=]\s*["']?)[^\s"',}]{6,}/gi, '$1[hidden]'],
]

// DSH names a stored Session's log with its absolute path, and the project folder in
// that path folds the cwd into its name: the user's own folders. Only the log's own
// name is kept, whichever entry point the path reaches. The leading path is bounded
// and anchored behind a separator, so a long text is not rescanned from every offset.
const SESSION_FILE = String.raw`session(?:\.v\d+)?\.jsonl(?:\.zstd)?`
const SESSION_DIR = String.raw`[^\\/\s"'()<>]{1,255}`
const SESSION_TAIL = String.raw`sessions[\\/]{1,2}(?:-{1,2}${SESSION_DIR}-{1,2}|_no-cwd)[\\/]{1,2}${SESSION_DIR}[\\/]{1,2}(${SESSION_FILE})`
// An address keeps its own head: the host names no folder, the path behind it does.
const URL_SESSION = new RegExp(String.raw`([A-Za-z][\w+.-]*:\/\/[^\s"'()<>]+?)\/${SESSION_TAIL}`, 'gu')
const SESSION_PATH = new RegExp(String.raw`(?<=^|[\s"'(<=])(?:[A-Za-z]:)?(?:[^\s"'()<>]{0,512}[\\/]{1,2})?${SESSION_TAIL}`, 'gu')

// One path segment as DSH stores it: safe code units stay, every other unit (and `~`)
// becomes `~XXXX`. Follows encodeSegment in deepseek-harness
// packages/session/session-persistence-jsonl/src/format.ts.
function encodeSegment(raw) {
  if (raw === '.') return '~002E'
  if (raw === '..') return '~002E~002E'
  let out = ''
  for (let at = 0; at < raw.length; at += 1) {
    const code = raw.charCodeAt(at)
    const ch = String.fromCharCode(code)
    out += ch !== '~' && /^[A-Za-z0-9._-]$/u.test(ch) ? ch : `~${code.toString(16).toUpperCase().padStart(4, '0')}`
  }
  return out
}

export function cleanText(text, { redact = value => value, home = homedir() } = {}) {
  let out = redact(String(text ?? ''))
  for (const [pattern, replacement] of CREDENTIALS) out = out.replace(pattern, replacement)
  if (home && home.length > 1) {
    out = out.replace(new RegExp(quote(home), 'g'), '~')
    // JSON and Windows paths spell the same folder with doubled or forward slashes.
    const slashes = home.replace(/\\/g, '/')
    if (slashes !== home) out = out.replace(new RegExp(quote(slashes), 'g'), '~')
    const doubled = home.replace(/\\/g, '\\\\')
    if (doubled !== home) out = out.replace(new RegExp(quote(doubled), 'g'), '~')
    // The same folder folded into one project name, as a filesystem names it. A space
    // or a non-ASCII letter may be written as is or encoded the way a path segment is,
    // so both spellings are tried, with and without a drive. A folded home sits behind
    // a dash or a drive; a word that merely starts the same way (`root-owned`) does not.
    const segments = home.split(/[\\/:]+/u).filter(Boolean)
    const spellings = (parts) => {
      const literal = parts.map(quote)
      const encoded = parts.map(part => quote(encodeSegment(part)))
      return literal.join('\u0000') === encoded.join('\u0000') ? [literal] : [literal, encoded]
    }
    const withDrive = /^[A-Za-z]$/u.test(segments[0] ?? '')
    for (const parts of withDrive ? [segments.slice(1), segments] : [segments]) {
      for (const spelling of spellings(parts)) {
        if (spelling.length === 0) continue
        // The dashes in front of the folded home stay, so a project key keeps its shape;
        // a drive letter is part of the home and goes, and a match never starts inside a
        // run of dashes (`C--Users-bob-` is one folded home, not two).
        const folded = new RegExp(String.raw`(?<![A-Za-z0-9._~-])(?:[A-Za-z]:?)?(-{1,4})${spelling.join('-{1,2}')}-`, 'giu')
        out = out.replace(folded, (_match, dashes) => `${dashes}~-`)
      }
    }
  }
  // After the home rules, which must still see a path with a space in it as it is.
  // A text with no `sessions/` in it cannot hold one, and the rules are not run on it.
  if (out.includes('sessions')) {
    out = out.replace(URL_SESSION, (_match, head, file) => `${head}/${file}`)
    out = out.replace(SESSION_PATH, '$1')
  }
  return out.length > TEXT_MAX ? `${out.slice(0, TEXT_MAX)}…` : out
}

// A canonical generation log name, as DSH writes one: `session.jsonl` for version zero,
// `session.vN.jsonl` after it, either with the `.zstd` suffix of a compressed store.
// Temporary, uppercase, leading-zero and `.v0` names are not canonical and name nothing.
const GENERATION_LOG = /^session(?:\.v([1-9][0-9]*))?\.jsonl(\.zstd)?$/u

// The highest generation of one encoding in a directory listing, or undefined.
const highestGeneration = (files, compressed) => {
  let best
  for (const file of files) {
    const match = GENERATION_LOG.exec(file)
    if (match === null || (match[2] !== undefined) !== compressed) continue
    const version = match[1] === undefined ? 0 : Number(match[1])
    if (!Number.isSafeInteger(version)) continue
    if (best === undefined || version > best.version) best = { file, version }
  }
  return best
}

// The log file a Session's stored history lies in, and its size, for a failure that names
// the Session only. DSH keeps one Session directory per project folder, named as the id
// encoded into one path segment, and reads the numerically highest canonical generation in
// it. What it refuses to read is named by nothing: a directory that holds canonical names
// of both encodings, and an id that lies in more than one project folder. Only the log's
// own name is kept: the project folder above it folds the cwd into its name, which carries
// the user's folders.
export function sessionFileInfo(dshHome, sessionId, { readdir = readdirSync, statOf = statSync } = {}) {
  if (typeof dshHome !== 'string' || dshHome === '' || typeof sessionId !== 'string' || sessionId === '') return undefined
  let folders
  try { folders = readdir(join(dshHome, 'sessions')) } catch { return undefined }
  const name = encodeSegment(sessionId)
  let found
  for (const folder of folders) {
    let files
    try { files = readdir(join(dshHome, 'sessions', folder, name)) } catch { continue }
    const plain = highestGeneration(files, false)
    const compressed = highestGeneration(files, true)
    if (plain !== undefined && compressed !== undefined) return undefined
    const log = plain ?? compressed
    if (log === undefined) continue
    if (found !== undefined) return undefined
    found = { folder, file: log.file }
  }
  if (found === undefined) return undefined
  try {
    return { sessionLog: found.file, sessionBytes: statOf(join(dshHome, 'sessions', found.folder, name, found.file)).size }
  } catch {
    return undefined
  }
}

const errorText = error => `${error.name && error.name !== 'Error' ? `${error.name}: ` : ''}${error.message}`

// One log line, as the downloaded log and the report show it.
// The `{turns=2 tools=0 calls=1 outputTokens=0}` part of a line: only the keys it has.
export function metricsText(entry) {
  const metrics = entry?.metrics
  if (metrics === null || typeof metrics !== 'object') return ''
  const pairs = Object.entries(metrics).filter(([, value]) => Number.isFinite(value)).map(([key, value]) => `${key}=${value}`)
  return pairs.length === 0 ? '' : ` {${pairs.join(' ')}}`
}

// The stored log an entry names and its size, as a line shows it: the facts a corrupt
// Session leaves to act on. Only the keys it has.
export function sessionText(entry) {
  const parts = [
    typeof entry?.sessionLog === 'string' && entry.sessionLog !== '' ? `log=${entry.sessionLog}` : undefined,
    Number.isFinite(entry?.sessionBytes) ? `bytes=${entry.sessionBytes}` : undefined,
  ].filter(Boolean)
  return parts.length === 0 ? '' : ` {${parts.join(' ')}}`
}

export function entryLine(entry) {
  const where = [entry.bot, entry.where].filter(Boolean).join(' · ')
  const code = entry.code ? ` [${entry.code}${entry.status ? ` ${entry.status}` : ''}]` : ''
  const repeat = Number(entry.count) > 1 ? ` (×${entry.count})` : ''
  return `${new Date(entry.time).toISOString()} ${entry.level.toUpperCase()} ${entry.source}${where ? ` (${where})` : ''}${code} ${entry.text}${metricsText(entry)}${sessionText(entry)}${repeat}`
}

// The Markdown block for an issue. `facts` come from this host, `client` from the
// browser that asked; `entries` are already cleaned.
export function reportMarkdown({ facts, client = {}, entries = [], clientEntries = [] }) {
  const row = (label, value) => (value === undefined || value === null || value === '' ? null : `| ${label} | ${String(value).replace(/\|/g, '\\|')} |`)
  const lines = [
    '| | |',
    '|---|---|',
    row('Anbot', facts.botVersion),
    row('DSH', facts.dshVersion),
    row('Surface', client.surface),
    row('OS', facts.os),
    row('Node', facts.node),
    row('Browser', client.userAgent),
    row('Language', client.language),
    row('Team', facts.team),
    row('Models', facts.models),
    row('Read-only', facts.readOnly),
  ].filter(Boolean)
  const recent = entries.slice(-REPORT_ENTRIES)
  const out = [...lines, '']
  out.push(recent.length === 0 ? 'No host errors recorded.' : `Recent host errors (${recent.length} of ${entries.length}, oldest first):`)
  if (recent.length > 0) out.push('```', ...recent.map(entryLine), '```')
  const stacks = recent.filter(entry => entry.stack).slice(-3)
  for (const entry of stacks) out.push('', `<details><summary>Stack: ${entry.text.slice(0, 80).replace(/</g, '&lt;')}</summary>`, '', '```', entry.stack, '```', '</details>')
  if (clientEntries.length > 0) {
    out.push('', `Recent browser errors (${Math.min(clientEntries.length, 10)}):`, '```', ...clientEntries.slice(-10).map(entryLine), '```')
  }
  return out.join('\n')
}

export const botVersion = () => {
  try {
    return JSON.parse(readFileSync(fileURLToPath(new URL('../../../../package.json', import.meta.url)), 'utf8')).version
  } catch {
    return undefined
  }
}

// DSH packages share one version; the LLM package is always beside the plugin.
export const dshVersion = () => {
  try {
    let dir = dirname(fileURLToPath(import.meta.resolve('@deepseek-ai/dsh-llm')))
    for (let depth = 0; depth < 5; depth += 1, dir = dirname(dir)) {
      try {
        const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
        if (manifest.name === '@deepseek-ai/dsh-llm') return manifest.version
      } catch {}
    }
  } catch {}
  return undefined
}

export function install(rt) {
  const { ctx, home, config } = rt
  const logPath = join(home, 'logs', 'diagnostics.jsonl')
  const toFile = config.diagnosticsFile !== false
  // The app that runs this Host names its own version in the environment; a plain DSH has none.
  const appVersion = typeof process.env.ANBOT_APP_VERSION === 'string' && process.env.ANBOT_APP_VERSION !== ''
    ? process.env.ANBOT_APP_VERSION
    : undefined
  const dedupeWindowMs = Number(config.dedupeWindowMs) > 0 ? Number(config.dedupeWindowMs) : DEDUPE_MS
  let fresh = []
  let writing = Promise.resolve()
  let fileFailed = false
  let stopped = false

  // The log is written in the background. A stop waits for what is queued and writes
  // nothing after it, so nothing changes in `home` once the plugin has stopped.
  ctx.effect(() => () => {
    // A warning that is still counting its repeats gets its summary line before the
    // host stops, so the count is not lost.
    for (const kept of repeats.values()) closeRepeat(kept)
    stopped = true
    return writing
  }, 'anbot: diagnostics log')

  const clean = text => cleanText(text, { redact: rt.redactSecrets })

  // Entries from earlier runs, read once; new ones are kept apart until then.
  const earlier = toFile
    ? readFile(logPath, 'utf8').then(text => text.split('\n').filter(Boolean).slice(-KEEP).flatMap((line) => {
        try {
          const entry = JSON.parse(line)
          return typeof entry?.time === 'number' && typeof entry.text === 'string' ? [entry] : []
        } catch {
          return []
        }
      }), () => [])
    : Promise.resolve([])
  let cleared = 0

  const append = (entry) => {
    if (!toFile || stopped) return
    // Serialized now, not when the queued write runs: the line is the entry as it
    // was noted.
    const line = `${JSON.stringify(entry)}\n`
    writing = writing.then(async () => {
      await mkdir(dirname(logPath), { recursive: true })
      const size = await stat(logPath).then(info => info.size, () => 0)
      if (size > LOG_MAX_BYTES) await rename(logPath, `${logPath}.1`)
      await appendFile(logPath, line, 'utf8')
    }).catch((error) => {
      if (fileFailed) return
      fileFailed = true
      console.error('[anbot] diagnostics log not written:', error?.code ?? clean(error?.message ?? String(error)))
    })
  }

  // One count per key that repeated inside its window: the first line was written
  // already, and the rest is one summary line once the window closes.
  let repeats = new Map()
  const closeRepeat = (kept) => {
    if (repeats.get(kept.key) !== kept) return
    if (kept.timer !== undefined) { clearTimeout(kept.timer); kept.timer = undefined }
    repeats.delete(kept.key)
    if (kept.more <= 0) return
    const summary = {
      v: ENTRY_VERSION,
      time: Date.now(),
      level: kept.entry.level,
      source: kept.entry.source,
      proc: kept.entry.proc,
      text: `${kept.entry.text} (repeated ${kept.more} more time${kept.more === 1 ? '' : 's'})`,
      count: kept.more,
      ...(appVersion !== undefined ? { app: appVersion } : {}),
      ...(kept.entry.code ? { code: kept.entry.code } : {}),
      ...(kept.entry.bot ? { bot: kept.entry.bot } : {}),
      ...(kept.entry.where ? { where: kept.entry.where } : {}),
      ...(kept.entry.sessionId ? { sessionId: kept.entry.sessionId } : {}),
    }
    fresh.push(summary)
    if (fresh.length > KEEP) fresh = fresh.slice(-KEEP)
    append(summary)
  }
  const arm = (kept) => {
    kept.timer = setTimeout(() => {
      kept.timer = undefined
      if (repeats.get(kept.key) === kept) closeRepeat(kept)
    }, dedupeWindowMs)
    kept.timer.unref?.()
  }

  // `fields`: source ('host', 'turn', 'api'), level, code, status, bot, where, sessionId, detail, stack.
  // `dedupe` names the key one line counts repeats of: within the window the same key only counts.
  const note = ({ level = 'error', source = 'host', text, stack, dedupe, ...fields }) => {
    const entry = { v: ENTRY_VERSION, time: Date.now(), level, source, proc: 'host', text: clean(text) }
    if (appVersion !== undefined) entry.app = appVersion
    for (const [key, value] of Object.entries(fields)) {
      if (value !== undefined && value !== null && value !== '') entry[key] = typeof value === 'string' ? clean(value) : value
    }
    // Frames only: the first line repeats the message, which is already the text.
    const frames = typeof stack === 'string' ? stack.split('\n').filter(line => /^\s+at /.test(line)).slice(0, STACK_LINES).map(line => line.trim()) : []
    if (frames.length > 0) entry.stack = clean(frames.join('\n'))
    if (typeof dedupe === 'string' && dedupe !== '') {
      const now = Date.now()
      const kept = repeats.get(dedupe)
      if (kept !== undefined && now - kept.at < dedupeWindowMs && kept.timer !== undefined) {
        kept.at = now
        kept.more += 1
        return kept.entry
      }
      if (kept !== undefined) closeRepeat(kept)
      const opened = { key: dedupe, at: now, more: 0, entry, timer: undefined }
      repeats.set(dedupe, opened)
      arm(opened)
    }
    fresh.push(entry)
    if (fresh.length > KEEP) fresh = fresh.slice(-KEEP)
    append(entry)
    return entry
  }

  const warnNote = (key, template, args) => {
    const error = args.find(arg => arg instanceof Error)
    const line = clean(format(template, ...args.map(arg => (arg instanceof Error ? errorText(arg) : arg))))
    const frames = typeof error?.stack === 'string' ? error.stack.split('\n').filter(item => /^\s+at /.test(item)).slice(0, STACK_LINES).map(item => item.trim()) : []
    ctx.logger.warn('%s', line)
    console.error(`[anbot] ${line}${frames.length > 0 ? `\n${clean(frames.join('\n'))}` : ''}`)
    return note({
      level: 'warn',
      source: 'host',
      text: line.replace(/^anbot: /, ''),
      code: typeof error?.code === 'string' ? error.code : undefined,
      stack: error?.stack,
      ...(key === undefined ? {} : { dedupe: key }),
    })
  }
  const warn = (template, ...args) => warnNote(undefined, template, args)
  // A warning that repeats (a skill mask for every step of every Session) is counted
  // once per Session, label and error code: two warnings of one Session stay apart.
  const warnOnce = (sessionId, label, template, ...args) => {
    const error = args.find(arg => arg instanceof Error)
    const code = typeof error?.code === 'string' ? error.code : ''
    warnNote(`${sessionId}\u0000${label}\u0000${code}`, template, args)
  }

  const entries = async () => {
    const old = (await earlier).filter(entry => entry.time > cleared)
    return [...old, ...fresh].slice(-KEEP).map(entry => ({
      ...entry,
      text: clean(entry.text),
      ...(entry.stack ? { stack: clean(entry.stack) } : {}),
    }))
  }

  const facts = () => {
    const bots = Object.values(rt.state.bots)
    const models = [...new Set(bots.map(bot => bot.model ?? bot.appliedModel).filter(Boolean))]
    const count = (n, one, many) => `${n} ${n === 1 ? one : many}`
    const groups = Object.keys(rt.state.rooms).length
    return {
      botVersion: botVersion(),
      dshVersion: dshVersion(),
      os: `${platform()} ${release()} ${arch()}`,
      node: process.version,
      team: `${count(bots.length, 'Bot', 'Bots')}, ${rt.state.mainBotIds.length} Main, ${count(groups, 'group chat', 'group chats')}`,
      models: models.length > 0 ? models.join(', ') : undefined,
      readOnly: rt.readOnly?.() ? 'yes, another dsh holds the team' : undefined,
    }
  }

  const sanitizeClient = (client) => {
    const pick = (value, max) => (typeof value === 'string' ? clean(value.slice(0, max)) : undefined)
    return {
      surface: pick(client?.surface, 40),
      language: pick(client?.language, 20),
      userAgent: pick(client?.userAgent, 200),
    }
  }
  const sanitizeClientEntries = list => (Array.isArray(list) ? list : []).slice(-20).flatMap((item) => {
    if (typeof item?.text !== 'string' || typeof item.time !== 'number') return []
    return [{ time: item.time, level: item.level === 'warn' ? 'warn' : 'error', source: 'browser', text: clean(item.text.slice(0, 500)), ...(typeof item.code === 'string' ? { code: clean(item.code.slice(0, 40)) } : {}), v: Number.isInteger(item.v) ? item.v : ENTRY_VERSION, proc: 'browser' }]
  })

  async function report(body = {}) {
    await rt.loadSecrets?.().catch(() => {})
    const list = await entries()
    const client = sanitizeClient(body.client)
    const clientEntries = sanitizeClientEntries(body.clientErrors)
    const hostFacts = facts()
    return {
      facts: hostFacts,
      entries: list.slice(-50).reverse(),
      total: list.length,
      markdown: reportMarkdown({ facts: hostFacts, client, entries: list, clientEntries }),
      issuesUrl: ISSUES_URL,
    }
  }

  async function logText() {
    await rt.loadSecrets?.().catch(() => {})
    const list = await entries()
    return list.map(entry => (entry.stack ? `${entryLine(entry)}\n${entry.stack.replace(/^/gm, '    ')}` : entryLine(entry))).join('\n')
  }

  async function clear() {
    cleared = Date.now()
    fresh = []
    // A cleared log counts nothing: the next occurrence of a key is a first one again.
    for (const kept of repeats.values()) if (kept.timer !== undefined) clearTimeout(kept.timer)
    repeats = new Map()
    if (!toFile || stopped) return
    writing = writing.then(() => writeFile(logPath, '', 'utf8')).catch(() => {})
    await writing
  }

  const issueFacts = () => {
    const { botVersion, dshVersion, os } = facts()
    return [botVersion && `Anbot: ${botVersion}`, dshVersion && `DSH: ${dshVersion}`, `OS: ${os}`].filter(Boolean).join('\n')
  }
  Object.assign(rt, { warn, warnOnce, noteFailure: note, diagnostics: { report, logText, clear, entries, issueFacts } })
}
