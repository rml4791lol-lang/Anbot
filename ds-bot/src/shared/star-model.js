// A trace as a star map: the session's requests along a trunk, and one star for every place the
// agent went — a file, a site, a command, a sub-agent, a question to the person. Stars are found
// from the tool calls alone, so the map only shows what really happened. Pure: no DOM here.
// Display words are English source keys; a caller passes `t` to render them in the UI language.
import { STAR_ZH } from './star-zh.js'

export const KINDS = {
  web: { word: 'Web', verb: 'open' },
  search: { word: 'Search', verb: 'search' },
  find: { word: 'Find', verb: 'find' },
  file: { word: 'File', verb: 'read' },
  command: { word: 'Command', verb: 'run' },
  agent: { word: 'Subagent', verb: 'dispatch' },
  user: { word: 'Question', verb: 'ask' },
  plan: { word: 'Plan', verb: 'update' },
  tool: { word: 'Other', verb: 'use' },
}

const fill = (text, params) => (params ? String(text).replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match)) : String(text))
// A verb key is lowercase, in every language; the caption starts with a capital.
export const verbOf = (key, t = plainText) => { const word = t(key); return word ? `${word[0].toLocaleUpperCase()}${word.slice(1)}` : word }
const plainText = (key, params) => fill(key, params)
const clip = (text, max) => { const value = String(text ?? '').replace(/\s+/g, ' ').trim(); return value.length > max ? `${value.slice(0, max - 1)}…` : value }
const whole = text => String(text ?? '').replace(/\s+/g, ' ').trim()
const firstString = (object, keys) => { for (const key of keys) { const value = object[key]; if (typeof value === 'string' && value.trim()) return value } return '' }
const parse = raw => {
  if (raw && typeof raw === 'object') return raw
  try { const value = JSON.parse(String(raw ?? '')); return value && typeof value === 'object' ? value : {} } catch { return {} }
}

const USER = /ask_user|user_question|request_input|ask_question|clarify|question/
const PLAN = /todo|update_plan|write_plan|plan$|task_list/
const AGENT = /subagent|spawn|delegate|dispatch|agent|(^|_)task$/
const WEB_SEARCH = /web_search|search_web|websearch|brave|tavily|bing|google_search|internet_search/
const WEB_FETCH = /web_fetch|fetch_url|fetch|browse|open_url|web_open|open_page|navigate|crawl|read_url|reader|http_get|get_url|download/
const FIND = /grep|glob|search_files|find|ripgrep|code_search|search|list_code/
const LISTING = /glob|list_code|(^|_)find( |$)|(^|_)ls$/
const FILE = /(^|_)(read_file|write_file|edit_file|create_file|delete_file|move_file|list_directory|list_dir|str_replace|apply_patch|view_file|file_read|file_write|file_edit|read|write|edit|view|ls|tree|stat|cat|multiedit|notebookedit)(_|$)/
const SHELL = /^(bash|shell|sh|zsh|powershell|pwsh|terminal|run_command|execute_command|run_terminal_cmd|run_shell_command|run_code|execute|exec|run)$|(^|_)(bash|pwsh|shell|terminal)$/
const WRITES = /write|edit|create|patch|str_replace|delete|move|remove|apply|multiedit/
const WITH_SUB = new Set(['npm', 'pnpm', 'yarn', 'bun', 'git', 'node', 'python', 'python3', 'pip', 'cargo', 'go', 'docker', 'brew', 'apt', 'make', 'deno'])

function hostOf(url) {
  try { return new URL(url).host } catch { return clip(url.replace(/^[a-z]+:\/\//i, '').split(/[/?#]/)[0], 24) || 'Web' }
}

// A file pattern in words: "**/*.md" is every Markdown file, not a riddle.
const ANY = ['**/*', '*']
const EVERY_OF = /^\*\*\/\*\.(.+)$/
const INSIDE_EVERY_OF = /^(.+?)\/\*\*\/\*\.(.+)$/
const INSIDE = /^(.+?)\/\*\*\/(.+)$/
const NAMED = /^\*\*\/([^*]+)$/
function wordsFor(pattern, t = plainText) {
  const text = String(pattern)
  if (ANY.includes(text)) return t('All files')
  let found = text.match(EVERY_OF)
  if (found) return t('All .{ext} files', { ext: found[1] })
  found = text.match(INSIDE_EVERY_OF)
  if (found) return t('.{ext} files under {dir}', { ext: found[2], dir: found[1] })
  found = text.match(INSIDE)
  if (found) return t('{pattern} under {dir}', { pattern: found[2], dir: found[1] })
  found = text.match(NAMED)
  if (found) return t('Files named {name}', { name: found[1] })
  return text
}

// What a call touched, from the tool's name and arguments only. `full` keeps every label whole:
// the status bar shows what the model wrote, the star map clips its own labels.
export function placeOf(name, args, t = plainText, full = false) {
  const tool = String(name ?? '')
  const input = parse(args)
  const cut = full ? whole : clip
  const plain = cut(tool.replace(/^mcp__/, '').replace(/__/g, ' · ').replace(/_/g, ' '), 24)
  if (USER.test(tool)) {
    const question = cut(firstString(input, ['question', 'message', 'query', 'text', 'prompt']) || firstString(input, ['questions']) || t('Asks you'), 26)
    return { kind: 'user', key: `user:${question}`, label: question, title: question, did: 'ask' }
  }
  if (PLAN.test(tool)) return { kind: 'plan', key: 'plan', label: t('Plan'), title: t('To-dos and plan'), did: 'update' }
  if (AGENT.test(tool)) {
    const who = cut(firstString(input, ['name', 'role', 'agent', 'to', 'subagent_type', 'type', 'agent_type']) || t('Subagent'), 18)
    return { kind: 'agent', key: `agent:${who}`, label: who, title: cut(firstString(input, ['prompt', 'task', 'instructions', 'message']) || who, 120), did: 'dispatch' }
  }
  if (WEB_SEARCH.test(tool)) {
    // DSH's search takes several queries in one call; they are one errand.
    const asked = [...new Set([].concat(input.queries ?? [], input.query ?? input.q ?? []).map(query => cut(query, 22)).filter(Boolean))]
    const query = asked.join(' · ') || cut(firstString(input, ['search', 'text']) || tool, 22)
    return { kind: 'search', key: `search:web:${query}`, label: query, title: query, did: 'search' }
  }
  if (WEB_FETCH.test(tool)) {
    const url = firstString(input, ['url', 'href', 'link', 'uri'])
    if (!url) return { kind: 'tool', key: `tool:${tool}`, label: plain, title: tool, did: 'use' }
    const host = hostOf(url)
    return { kind: 'web', key: `web:${host}`, label: host, title: host, page: url, did: 'open' }
  }
  if (FIND.test(tool)) {
    const query = cut(firstString(input, ['query', 'pattern', 'q', 'regex', 'search']) || tool, 26)
    const listing = LISTING.test(tool)
    return { kind: 'find', key: `find:${query}`, label: listing ? wordsFor(query, t) : query, title: query, did: listing ? 'find' : 'search' }
  }
  if (FILE.test(tool)) {
    const path = firstString(input, ['path', 'file_path', 'filename', 'filePath', 'target_file', 'file', 'absolute_path', 'notebook_path'])
    if (!path) return { kind: 'tool', key: `tool:${tool}`, label: plain, title: tool, did: 'use' }
    const norm = path.replace(/\\/g, '/').replace(/^\.\//, '')
    const parts = norm.split('/').filter(Boolean)
    const write = WRITES.test(tool)
    return {
      kind: 'file', key: `file:${norm}`, label: cut(parts.at(-1) ?? norm, 24), title: cut(norm, 90),
      dir: cut(parts.slice(-3, -1).join('/'), 40), action: write ? 'write' : 'read',
      did: write ? (/edit|str_replace|patch|multiedit/i.test(tool) ? 'edit' : 'write') : 'read',
    }
  }
  if (SHELL.test(tool)) {
    const command = cut([input.command ?? input.cmd ?? input.script ?? input.commands ?? input.input ?? ''].flat().join(' '), 120)
    const words = command.split(' ').filter(Boolean)
    const head = words.length > 1 && WITH_SUB.has(words[0]) ? `${words[0]} ${words[1]}` : (words[0] ?? tool)
    // The agent writes the purpose of a command next to the command itself.
    const note = cut(firstString(input, ['description']), 48)
    return { kind: 'command', key: `command:${head}`, label: cut(head, 20), title: command, note, did: 'run' }
  }
  return { kind: 'tool', key: `tool:${tool}`, label: plain, title: tool, did: 'use' }
}

export function mapOf(trace, t = plainText) {
  const steps = []
  trace.turns.forEach((turn, turnIndex) => { turn.index = turnIndex; turn.steps.forEach(step => { step.turn = turn; step.gi = steps.length; steps.push(step) }) })

  const stars = []
  const byKey = new Map()
  for (const step of steps) {
    for (const call of step.calls) {
      const place = placeOf(call.name, call.args, t)
      call.place = place
      let star = byKey.get(place.key)
      if (!star) {
        star = { id: `s${stars.length}`, kind: place.kind, key: place.key, label: place.label, title: place.title, dir: place.dir ?? '', visits: [], pages: [], firstGi: step.gi, lastGi: step.gi, written: false, ok: 0, failed: 0, pending: 0 }
        byKey.set(place.key, star)
        stars.push(star)
      }
      const visit = { star, step, call, did: place.did }
      call.visit = visit
      star.visits.push(visit)
      if (place.page && !star.pages.includes(place.page)) star.pages.push(place.page)
      star.lastGi = step.gi
      if (!call.done) star.pending += 1
      else if (call.isError) star.failed += 1
      else star.ok += 1
      if (place.action === 'write') star.written = true
    }
  }
  for (const star of stars) {
    star.state = star.pending > 0 ? 'working' : star.ok === 0 ? 'failed' : star.failed > 0 ? 'mixed' : 'done'
    star.shape = star.kind === 'file' && !star.written ? 'outline' : 'solid'
    star.revisit = star.visits.length - 1
    // The star's name says what the agent did there, in the word of its first visit:
    // Read readme.md, Change text.js, Run npm test, Search slugify.
    const verb = star.visits[0].did
    star.verb = star.kind === 'file' && star.written ? (star.visits.some(visit => visit.did === 'edit') ? 'edit' : 'write') : verb
    star.caption = `${verbOf(star.verb, t)} ${star.label}`
    // What a person wants to find again: a file it changed, something that failed, a page it opened, someone it asked.
    star.major = star.written || star.failed > 0 || star.kind === 'web' || star.kind === 'agent' || star.kind === 'user'
  }

  for (const turn of trace.turns) {
    // How the turn ended, in the agent's own last words.
    const said = [...turn.steps].reverse().find(step => step.text)?.text ?? ''
    turn.report = clip(said.replace(/`/g, ''), 110)
    turn.state = !turn.done ? 'open' : turn.endReason === 'completed' ? 'done' : 'stopped'
  }

  let filled = 0
  const context = steps.map(step => {
    if (step.usage && step.contextWindow) filled = Math.min(1, (step.usage.input + step.usage.cacheRead) / step.contextWindow)
    return { gi: step.gi, ratio: filled, usage: step.usage, window: step.contextWindow }
  })

  const stats = {
    turns: trace.turns.length,
    steps: steps.length,
    places: stars.length,
    majors: stars.filter(star => star.major).length,
    filesWritten: stars.filter(star => star.kind === 'file' && star.written).length,
    failed: stars.reduce((count, star) => count + star.failed, 0),
    calls: trace.calls,
  }
  return { trace, steps, stars, context, stats }
}

// One line on what the agent did at a step, for the caption that follows the growing tip.
const placeFor = (call, t) => call.place ?? placeOf(call.name, call.args, t)

export function captionOf(step, t = plainText) {
  const names = [...new Set(step.calls.map(call => { const place = placeFor(call, t); return `${verbOf(place.did, t)} ${place.label}` }))]
  if (names.length === 1) return names[0]
  if (names.length > 1) return names.length === 2
    ? t('{first}, {second}', { first: names[0], second: names[1] })
    : t('{first}, {second}, and {count} more', { first: names[0], second: names[1], count: names.length })
  if (step.thinking) return t('Thinking: {text}', { text: clip(step.thinking, 40) })
  if (step.text) return t('Saying: {text}', { text: clip(step.text, 40) })
  return t('This step left no record')
}

// How long the replay stays on a step: acting takes longer than thinking, and a step that says
// why takes longer still, so the reason can be read.
export const beatsOf = step => (step.calls.length ? 800 : 420) + (step.thinking ? 360 : 0)

// Why the agent took a step: what it said to itself, or to the person, right before acting.
export function whyOf(step) {
  if (step.thinking) return { text: step.thinking, said: false }
  if (step.text) return { text: step.text, said: true }
  return { text: '', said: false }
}

// The line the bar and the step card put over the reason.
export const whyLabel = (step, t = plainText) => whyOf(step).text || (!step.done ? t('Still thinking…') : t('No reason given'))

// What a step did, in one line.
export function whatOfStep(step, t = plainText) {
  if (!step.calls.length) {
    if (!step.done) return t('Thinking')
    return step.text ? t('Said one sentence to you') : step.thinking ? t('Only thought, did nothing') : t('Left nothing behind')
  }
  const text = captionOf(step, t)
  const note = step.calls.length === 1 ? placeFor(step.calls[0], t).note : ''
  return note ? `${text} · ${note}` : text
}

const TRUNCATED = text => text.length > 480 && text.endsWith('…')
const TOTAL_LINES = /\(End of file - total (\d+) lines\)/
const MATCHES = /^Found (\d+) match(?:es)?\b/m
const TODO = /(\d+) pending, (\d+) in progress, (\d+) completed/
const PASS = /^(✔|ok \d+) /
const FAIL = /^(✖|not ok \d+) /
// The first line of a result that says something: not the script's banner, not a label.
function firstLine(text, t = plainText) {
  for (const line of text.split('\n')) {
    const value = line.replace(/\[exit code:\s*\d+\]/, '').replace(/ \([\d.]+ms\)$/, '').trim()
    if (!value || value.startsWith('>') || value === '[stderr]' || value.startsWith('External web content')) continue
    return clip(value.replace(/^Error:\s*/, '').replace(/\(request_id: \w+\)/, ''), 56)
  }
  return t('No details')
}

// One line on how a call went, taken from its own result: a count where the result carries one,
// its first line where it does not.
export function outcomeOf(call, t = plainText) {
  if (!call.done) return { tone: 'wait', text: t('Working') }
  const text = String(call.result ?? '')
  const cut = TRUNCATED(text)
  const place = placeFor(call, t)
  const kind = place.kind ?? 'tool'
  const file = place.label ?? ''
  const http = call.status ? `HTTP ${call.status}` : ''
  if (kind === 'web') {
    if (call.isError) return { tone: 'bad', text: http ? t('Page did not open · HTTP {status}', { status: call.status }) : t('Page did not open') }
    return { tone: 'ok', text: http ? t('Page opened · HTTP {status}', { status: call.status }) : t('Page opened') }
  }
  if (kind === 'search' && call.isError) return { tone: 'bad', text: http ? t('Search failed · HTTP {status}', { status: call.status }) : t('Search failed') }
  if (kind === 'plan') {
    const todo = text.match(TODO)
    return { tone: 'ok', text: todo
      ? t('{done} done · {active} in progress · {pending} to do', { done: todo[3], active: todo[2], pending: todo[1] })
      : t('Plan updated') }
  }
  if (call.isError) return { tone: 'bad', text: t('Failed · {line}', { line: firstLine(text, t) }) }
  if (kind === 'file' && place.action === 'write') {
    if (place.did === 'edit') return { tone: 'ok', text: t('Changed {file}', { file }) }
    return { tone: 'ok', text: /Created file/.test(text) ? t('Created {file}', { file }) : t('Wrote {file}', { file }) }
  }
  if (kind === 'file') {
    const total = text.match(TOTAL_LINES)
    if (total) return { tone: 'ok', text: t('Read {count} lines', { count: total[1] }) }
    return { tone: 'ok', text: cut ? t('Read the start of {file}', { file }) : t('Read {file}', { file }) }
  }
  if (kind === 'find') {
    const matches = text.match(MATCHES)
    if (matches) return { tone: 'ok', text: t('Found {count} matches', { count: matches[1] }) }
    if (/No matches found/.test(text)) return { tone: 'ok', text: t('Nothing found') }
    if (!cut) return { tone: 'ok', text: t('{count} items', { count: text.split('\n').filter(line => line.trim()).length }) }
    return { tone: 'ok', text: t('Found many items') }
  }
  const body = text.trim()
  if (!body || body === '(no output)') return { tone: 'ok', text: t('No output') }
  if (cut) return { tone: 'ok', text: t('Long output') }
  const lines = body.split('\n').filter(line => line.trim() && !line.startsWith('>'))
  const tally = { pass: 0, fail: 0 }
  for (const line of lines) { if (PASS.test(line)) tally.pass += 1; else if (FAIL.test(line)) tally.fail += 1 }
  if (tally.pass || tally.fail) return { tone: 'ok', text: tally.fail
    ? t('{passed} passed, {failed} failed', { passed: tally.pass, failed: tally.fail })
    : t('{passed} passed', { passed: tally.pass }) }
  if (lines.length === 1) return { tone: 'ok', text: t('Output: {text}', { text: clip(lines[0], 40) }) }
  return { tone: 'ok', text: t('{count} lines of output', { count: lines.length }) }
}

// How a step went: one call says for itself, several are summed, and a step that only spoke says so.
export function outcomeOfStep(step, t = plainText) {
  if (!step.calls.length) return { tone: 'none', text: !step.done ? '—' : step.text ? t('A report') : '—' }
  if (step.calls.length === 1) return outcomeOf(step.calls[0], t)
  const bad = step.calls.filter(call => call.isError).length
  if (step.calls.some(call => !call.done)) return { tone: 'wait', text: t('{count} things, working', { count: step.calls.length }) }
  return { tone: bad ? 'bad' : 'ok', text: bad
    ? t('{count} things, {failed} failed', { count: step.calls.length, failed: bad })
    : t('{count} things all done', { count: step.calls.length }) }
}

// A call's arguments as the agent wrote them, with long text folded to its length.
export function argsOf(call) {
  let value = call.args
  try { value = JSON.parse(call.args) } catch { return String(call.args ?? '') }
  if (!value || typeof value !== 'object') return String(value ?? '')
  const brief = Object.fromEntries(Object.entries(value).map(([key, item]) => [key, typeof item === 'string' && item.length > 160 ? `${item.slice(0, 160)}… (${item.length} chars)` : item]))
  return JSON.stringify(brief, null, 2)
}

export const ms = (from, to) => (from === null || to === null ? null : Math.max(0, to - from))
export const clock = time => { if (time === null) return ''; const date = new Date(time); return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}:${String(date.getSeconds()).padStart(2, '0')}` }

// -------------------------------------------------------------------------
// The text digest: what a person copies from the star map and what an advisor reads. It is the
// same text in both places, so it lives here and not in the client. Its format is fixed and
// Chinese, whatever the interface language is. Fixed labels are DIGEST_ZH; step phrases come
// from STAR_ZH.
export const DIGEST_ZH = {
  turn: '第 {n} 轮',
  request: '请求',
  why: '为了',
  what: '做了',
  outcome: '结果',
  report: '汇报',
  noRequest: '（没有记下这一轮的请求）',
  thinking: '还在想，还没写原因',
  noReason: '没说原因',
  openReport: '还在做，没有汇报。',
  noReport: '没有留下汇报。',
  // A turn that opened with an advisor's notes says so instead of repeating them: an
  // advisor reading the digest never meets its own earlier opinion.
  adoptedRequest: '（用户采纳了顾问的 {n} 条意见，让它照着改）',
  opinionRequest: '（顾问的意见送进了这一轮）',
}
const zh = (key, params) => {
  const text = STAR_ZH[key] ?? key
  return params ? String(text).replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match)) : text
}
const label = (text, params) => (params ? String(text).replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match)) : text)
const digestReport = turn => [...turn.steps].reverse().find(step => step.text)?.text.trim() ?? ''
const requestOf = (turn) => {
  const prompt = turn.prompt
  if (prompt?.advisor === 'adopted') return label(DIGEST_ZH.adoptedRequest, { n: prompt.advisorCount ?? 1 })
  return prompt?.advisor === 'opinion' ? DIGEST_ZH.opinionRequest : (prompt?.text ?? DIGEST_ZH.noRequest)
}
// What a turn's request line says on the star map: an advisor note or an adoption is named,
// not repeated, so the note text stays out of the turn card and the list as it stays out of
// the digest.
export function promptLabelOf(turn, t = plainText) {
  const prompt = turn?.prompt
  if (prompt?.advisor === 'adopted') return t('{count} advisor notes adopted', { count: prompt.advisorCount ?? 1 })
  if (prompt?.advisor === 'opinion') return t('An advisor note')
  return prompt?.text ?? t('This turn recorded no request')
}

export function digestOf(trace) {
  const copy = typeof structuredClone === 'function' ? structuredClone(trace) : JSON.parse(JSON.stringify(trace))
  const model = mapOf(copy, zh)
  const blocks = []
  for (const turn of model.trace.turns) {
    const lines = [`${label(DIGEST_ZH.turn, { n: turn.n })} · ${DIGEST_ZH.request}：${requestOf(turn)}`]
    for (const step of turn.steps) {
      const why = whyOf(step).text || (!step.done ? DIGEST_ZH.thinking : DIGEST_ZH.noReason)
      const what = whatOfStep(step, zh)
      const out = outcomeOfStep(step, zh).text
      lines.push(`${turn.n}.${step.n} ${DIGEST_ZH.why}：${why} · ${DIGEST_ZH.what}：${what} · ${DIGEST_ZH.outcome}：${out}`)
    }
    const report = digestReport(turn)
    lines.push(`${DIGEST_ZH.report}：${report || (turn.state === 'open' ? DIGEST_ZH.openReport : DIGEST_ZH.noReport)}`)
    blocks.push(lines.join('\n'))
  }
  return `${blocks.join('\n\n')}${blocks.length ? '\n' : ''}`
}
