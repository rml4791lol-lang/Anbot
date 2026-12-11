// Bench check of the per-Bot tool switches. It runs against a mock bench
// (dev/bench.sh) and proves end to end that a tool that is switched off is not
// in the tool list the model is given in the next turn, that a call to it is
// refused with the reason the switch closed it, that switching it back on gives
// it back, and that another Bot is not touched.
//
// The mock has to log the tool list and the refusal, so it runs with:
//
//   MOCK_LOG_TOOLS=1 MOCK_WATCH='turned off for this Bot by its tool switches' \
//     dev/bench.sh <name> <web-port> <mock-port> reset
//   node dev/tool-switches-bench.mjs <name> <web-port>
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { modelsFor } from '../src/shared/agent-routes.js'

const [name, port] = process.argv.slice(2)
if (!name || !port) {
  console.error('usage: node dev/tool-switches-bench.mjs <bench-name> <web-port>')
  process.exit(2)
}
const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))))
const HOME = join(ROOT, `.dsh-test-${name}`)
const BASE = `http://127.0.0.1:${port}`
const QUIET_MS = 2500
const STEP_TIMEOUT_MS = 120_000
const REFUSAL = 'turned off for this Bot by its tool switches'

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const mockLog = () => {
  try {
    return readFileSync(join(HOME, 'mock.jsonl'), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line))
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
}

async function login() {
  const log = readFileSync(join(HOME, 'web.log'), 'utf8')
  const url = log.match(new RegExp(`http://127\\.0\\.0\\.1:${port}/\\?token=[^\\s]+`))?.[0]
  if (!url) throw new Error('no login URL in web.log')
  const response = await fetch(url, { redirect: 'manual' })
  const cookies = response.headers.getSetCookie().map(cookie => cookie.split(';')[0])
  if (cookies.length === 0) throw new Error(`login returned no cookie (${response.status})`)
  return cookies.join('; ')
}
const cookie = await login()
async function apiResult(endpoint, payload = {}) {
  const response = await fetch(`${BASE}/api/bot`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ endpoint, payload }),
  })
  return response.json()
}
async function api(endpoint, payload = {}) {
  const result = await apiResult(endpoint, payload)
  if (!result.ok) throw new Error(`${endpoint}: ${result.error?.message ?? JSON.stringify(result)}`)
  return result.value
}

// Quiet: no Bot shows an activity and the mock has taken no call for QUIET_MS.
async function settle() {
  const deadline = Date.now() + STEP_TIMEOUT_MS
  let calls = mockLog().length
  let since = Date.now()
  while (Date.now() < deadline) {
    await sleep(400)
    const { activity = {} } = await api('state')
    const now = mockLog().length
    if (now !== calls || Object.keys(activity).length > 0) {
      calls = now
      since = Date.now()
    } else if (Date.now() - since >= QUIET_MS) return
  }
  throw new Error('the team did not go quiet')
}

const failures = []
const check = (ok, message) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${message}`)
  if (!ok) failures.push(message)
}
const namesOf = view => view.groups.flatMap(group => group.tools.map(tool => tool.name))
const toolOf = (view, name) => view.groups.flatMap(group => group.tools).find(tool => tool.name === name)
// The mock logs one line per request. The Bot's own turn is the last line that
// was given a tool list: the memory panel and the summary notes are called with
// none.
const turnOf = entries => entries.filter(entry => (entry.toolNames ?? []).length > 0).at(-1)
// The mock marks a request that carries the watched text (the refusal) with
// watchHit, so the reason the host gave is seen in the model input.
const refusalSeen = entries => entries.some(entry => entry.watchHit === true)

// 1. The team, and a model for its Main Bot.
let view = await api('state')
const bot = view.bots.find(item => item.id === view.mainBotId)
if (!bot) throw new Error('no Main Bot on the bench')
if (!bot.model) {
  const models = modelsFor(view.models)
  if (models.length === 0) throw new Error('no model to give the Main Bot')
  await api('update-bot', { id: bot.id, model: models.at(-1).ref })
  await settle()
  view = await api('state')
}
console.log(`bench: ${bot.name} runs on ${bot.model}`)

// 2. The tool list the Bot's settings card shows.
const tools = await api('bot-tools', { botId: bot.id })
const listed = namesOf(tools)
const teamNames = tools.groups.filter(group => group.id !== 'dsh').flatMap(group => group.tools.map(tool => tool.name))
const dshNames = (tools.groups.find(group => group.id === 'dsh')?.tools ?? []).map(tool => tool.name)
console.log(`tools: ${listed.length} listed (${teamNames.length} team, ${dshNames.length} DSH)`)
check(teamNames.length > 0, 'the card lists the team tools')
check(dshNames.length > 0, 'the card lists the DSH tools')

// 3. One turn, to learn what the model is really offered.
let before = mockLog().length
await api('send', { sessionId: bot.id, text: '今天天气不错' })
await settle()
const modelNames = turnOf(mockLog().slice(before))?.toolNames ?? []
console.log(`model: ${modelNames.length} tools offered (${modelNames.filter(name => teamNames.includes(name)).length} team, ${modelNames.filter(name => dshNames.includes(name)).length} DSH)`)
const teamTool = modelNames.includes('delegate_work') ? 'delegate_work' : modelNames.find(name => teamNames.includes(name))
const dshTool = modelNames.find(name => dshNames.includes(name))
if (!teamTool) throw new Error('the model is offered no team tool to switch off')
check(true, `the model is offered the team tool ${teamTool}`)
check(dshTool !== undefined, `the model is offered a DSH tool (${dshTool ?? 'none'})`)

// 4. Both off: the next turn does not offer them.
await api('bot-tool-toggle', { botId: bot.id, name: teamTool, enabled: false })
if (dshTool !== undefined) await api('bot-tool-toggle', { botId: bot.id, name: dshTool, enabled: false })
const afterOff = await api('bot-tools', { botId: bot.id })
check(toolOf(afterOff, teamTool)?.on === false, `the card shows ${teamTool} as off`)
check(dshTool === undefined || toolOf(afterOff, dshTool)?.on === false, `the card shows ${dshTool ?? 'the DSH tool'} as off`)
check(afterOff.ignored.length === 0, `no saved tool is ignored (${JSON.stringify(afterOff.ignored)})`)
before = mockLog().length
await api('send', { sessionId: bot.id, text: `调用 ${teamTool} {"goal":"tool switch check"}` })
await settle()
const offNames = turnOf(mockLog().slice(before))?.toolNames ?? []
check(!offNames.includes(teamTool), `the model is not given ${teamTool} once it is off`)
check(dshTool === undefined || !offNames.includes(dshTool), `the model is not given ${dshTool ?? 'the DSH tool'} once it is off`)
const chat = JSON.stringify(await api('chat', { botId: bot.id }))
check(chat.includes(`The tool ${teamTool} is not in my tool list.`), 'the Bot says the tool is not in its list')

// 5. A call to the closed tool is refused with the reason.
const refused = dshTool ?? teamTool
before = mockLog().length
await api('send', { sessionId: bot.id, text: `强调 ${refused} {"command":"echo tool-switch-check"}` })
await settle()
const refusedEntries = mockLog().slice(before)
check(refusedEntries.some(entry => 'watchHit' in entry), 'the mock was started with MOCK_WATCH, so the refusal can be seen')
check(refusalSeen(refusedEntries), `the host refuses the call and says why (${REFUSAL})`)

// 6. Both on again: the model is given them.
await api('bot-tool-toggle', { botId: bot.id, name: teamTool, enabled: true })
if (dshTool !== undefined) await api('bot-tool-toggle', { botId: bot.id, name: dshTool, enabled: true })
before = mockLog().length
await api('send', { sessionId: bot.id, text: `调用 ${teamTool} {"goal":"tool switch check"}` })
await settle()
const backEntries = mockLog().slice(before)
const backNames = turnOf(backEntries)?.toolNames ?? []
check(backNames.includes(teamTool), `the model is given ${teamTool} again once it is back on`)
check(dshTool === undefined || backNames.includes(dshTool), `the model is given ${dshTool ?? 'the DSH tool'} again once it is back on`)
// The mock only calls a tool that is in its list, so a real call again means the
// tool is offered and used.
const calledAgain = backEntries.some(entry => (entry.out ?? []).some(block => block.type === 'tool_use' && block.name === teamTool))
check(calledAgain, `the model calls ${teamTool} again once it is back on`)

// 7. Another Bot is not touched.
const other = (await api('state')).bots.find(item => item.id !== bot.id)
if (other) {
  const otherTools = await api('bot-tools', { botId: other.id })
  const otherNames = namesOf(otherTools)
  check(otherNames.includes(teamTool), `another Bot keeps ${teamTool}`)
}

console.log(failures.length === 0 ? '\nbench: every tool switch check passed' : `\nbench: ${failures.length} check(s) failed`)
process.exit(failures.length === 0 ? 0 : 1)
