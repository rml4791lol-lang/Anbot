// API-level smoke test of the Bot team on a mock bench (dev/bench.sh). It drives the main
// flows through POST /api/bot, waits for the team to go quiet after each step, and checks
// the saved state and the mock model's log. Run it on a freshly reset bench whose check
// line is low enough for a few long replies to cross it, yet well above the ~16k tokens
// of system prompt and tools, so a condensed part can fall back below it:
//
//   CONTEXT_WINDOW=100000 CHECK_RATIO=0.45 dev/bench.sh smoke 3096 8796 reset && node dev/smoke.mjs smoke 3096
//
// The bench defaults to the Anbot workflow engine with the journal, resume, questions and
// holes on; `ENGINE=ptc` keeps DSH's base engine and cannot run the workflow steps.
//
// `--out <file>` writes a normalized transcript (names instead of ids, sorted where the
// order depends on timing), so two runs, before and after a refactor, can be diffed.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { modelsFor } from '../src/shared/agent-routes.js'
import { HOLEY, LONG, SURVEY } from './workflow-scripts.mjs'

const [name, port, ...rest] = process.argv.slice(2)
if (!name || !port) {
  console.error('usage: node dev/smoke.mjs <bench-name> <web-port> [--out <file>]')
  process.exit(2)
}
const outFile = rest[0] === '--out' ? rest[1] : undefined
const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))))
const HOME = join(ROOT, `.dsh-test-${name}`)
const BASE = `http://127.0.0.1:${port}`
const QUIET_MS = 2500
const STEP_TIMEOUT_MS = 120_000
// A request the host leaves unanswered this long is not a busy team: the step's clock
// stops while it waits, and the step says how long that was.
const HOST_ANSWER_MS = 5_000

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const readJson = path => JSON.parse(readFileSync(path, 'utf8'))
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

const state = () => readJson(join(HOME, 'bot', 'state.json'))
const botNamed = wanted => Object.values(state().bots).find(bot => bot.name === wanted)
const roomNamed = wanted => Object.values(state().rooms).find(room => room.name === wanted)

// Quiet: no Bot shows an activity and the mock has taken no call for QUIET_MS. Deliveries
// start a moment after a turn ends, so activity alone is not enough. Returns how long
// the host left a request unanswered while waiting.
async function settle() {
  let deadline = Date.now() + STEP_TIMEOUT_MS
  let calls = mockLog().length
  let since = Date.now()
  let silent = 0
  while (Date.now() < deadline) {
    await sleep(400)
    const asked = Date.now()
    const { activity = {} } = await api('state')
    const waited = Date.now() - asked
    if (waited > HOST_ANSWER_MS) {
      deadline += waited
      silent += waited
    }
    const now = mockLog().length
    if (now !== calls || Object.keys(activity).length > 0) {
      calls = now
      since = Date.now()
    } else if (Date.now() - since >= QUIET_MS) {
      return silent
    }
  }
  throw new Error(silent > 0 ? `the team did not go quiet (the host took ${Math.round(silent / 1000)} s to answer)` : 'the team did not go quiet')
}

// Ids differ between runs, so the transcript names Bots, groups and Sessions by owner.
function normalized() {
  const current = state()
  const nameOf = id => current.bots[id]?.name ?? current.rooms[id]?.name ?? (id ? 'unknown' : null)
  const sessionOwner = (sessionId) => {
    for (const bot of Object.values(current.bots)) {
      if (bot.id === sessionId || bot.sessionId === sessionId || (bot.segments ?? []).some(part => part.sessionId === sessionId)) return bot.name
    }
    for (const room of Object.values(current.rooms)) {
      if (room.id === sessionId) return `group ${room.name}`
      for (const [botId, groupSession] of Object.entries(room.sessions ?? {})) {
        if (groupSession === sessionId) return `${nameOf(botId)} in ${room.name}`
      }
    }
    return 'unknown'
  }
  const sorted = list => [...list].sort()
  return {
    bots: Object.values(current.bots).map(bot => ({
      name: bot.name,
      role: bot.role,
      model: bot.model ?? null,
      main: current.mainBotIds.includes(bot.id),
      pinned: bot.pinned === true,
      hidden: bot.hidden === true,
      parts: 1 + (bot.segments ?? []).length,
      createdBy: nameOf(bot.createdBy),
    })).sort((a, b) => a.name.localeCompare(b.name)),
    rooms: Object.values(current.rooms).map(room => ({
      name: room.name,
      members: sorted(room.members.map(nameOf)),
      admin: nameOf(room.admin),
      mode: room.mode,
      notice: room.notice,
      log: sorted((room.log ?? []).map(line => `${line.kind ?? 'say'} ${line.who}: ${String(line.text).slice(0, 48)}`)),
      groupSessions: sorted(Object.keys(room.sessions ?? {}).map(nameOf)),
    })),
    exchanges: sorted(current.exchanges.map(entry => `${entry.role} ${nameOf(entry.from) ?? 'You'} -> ${nameOf(entry.to)}: ${entry.text.slice(0, 40)}`)),
    questions: sorted(Object.keys(current.questions ?? {}).map(sessionOwner)),
  }
}

// What the mock said during a step, without timing-dependent order, clock times or filler
// length.
const said = calls => calls.flatMap(call => (call.out ?? []).map(block => (block.type === 'tool_use'
  ? `tool ${block.name} ${JSON.stringify(block.input).slice(0, 60)}`
  : block.type === 'text' ? `text ${block.text.replace(/…\(\d+\)$/, '…').replace(/\d\d-\d\d \d\d:\d\d/g, 'MM-DD hh:mm').slice(0, 60)}` : block.type))).sort()

const transcript = []
const failures = []
async function step(title, run, check) {
  const before = mockLog().length
  const started = Date.now()
  let value
  try {
    value = await run()
    const silent = await settle()
    if (silent > 0) console.log(`note  the host took ${(silent / 1000).toFixed(1)} s to answer while the step waited for quiet`)
  } catch (error) {
    failures.push(`${title}: ${error.message}`)
    console.log(`FAIL ${title}: ${error.message}`)
    return undefined
  }
  const calls = mockLog().slice(before)
  const problem = await (async () => {
    try { return await check?.(value, calls) } catch (error) { return error.message }
  })()
  transcript.push({ step: title, said: said(calls), state: normalized() })
  if (problem) {
    failures.push(`${title}: ${problem}`)
    console.log(`FAIL ${title}: ${problem}`)
  } else {
    console.log(`ok   ${title} (${((Date.now() - started) / 1000).toFixed(1)} s, ${calls.length} model calls)`)
  }
  return value
}
const expect = (condition, message) => (condition ? undefined : message)
const saidText = (calls, pattern) => calls.some(call => (call.out ?? []).some(block => block.type === 'text' && pattern.test(block.text)))

const send = (sessionId, text) => api('send', { sessionId, text })
const chief = () => botNamed('Chief')
// D-039: a Main Bot works directly by default (D-238) and hands specialist work on; a
// professional Bot does the work it is given. The work steps below drive the
// professional Bot: the user asks Chief, Chief hands the job over, and the professional
// Bot runs it. The run, its approval and its report are its own.
const worker = () => botNamed('Coder')
const workerSession = () => worker().sessionId ?? worker().id
const workerRuns = () => api('workflow-runs', { botId: worker().id })
const handOver = goal => send(chief().id, `转告 ${worker().name}：${goal}`)

let models = []
// The workflow steps exercise the engine's journal, resume, questions and holes, which
// the base engine lacks. A bench started with ENGINE=ptc would fail them with messages
// that read like product bugs, so say what is wrong before any step runs.
const engine = (await api('workflow-engine')).engine
const engineNeed = ['journal', 'resume', 'escalate', 'holes']
if (engine?.name !== 'ds-bot/workflow-engine' || engineNeed.some(name => engine.capabilities?.[name] !== true)) {
  const runs = engine === null ? 'no workflow engine' : `${engine.name} (${JSON.stringify(engine.capabilities)})`
  console.error(`smoke: this bench runs ${runs}; start it with ENGINE=anbot (the default) to run the workflow steps`)
  process.exit(2)
}
await step('bootstrap: Chief takes a model by itself and holds no greeting', () => api('state'), (value, calls) => {
  const current = state()
  const bots = Object.values(current.bots)
  // The model card offers Anbot models only; a CLI found on this machine is no pick there.
  models = modelsFor(value.models)
  return expect(bots.length === 1 && bots[0].name === 'Chief' && current.mainBotIds[0] === bots[0].id, 'expected one Main Bot named Chief')
    ?? expect(typeof bots[0].model === 'string' && bots[0].model.includes('/'), `Chief has no model: ${bots[0].model}`)
    ?? expect(bots[0].kickoff === undefined, 'Chief should hold no greeting')
    ?? expect(value.bots[0].waiting === undefined, 'the view should not show Chief as waiting')
    ?? expect(calls.length === 0, `Chief called the model ${calls.length} times before the user wrote`)
    ?? expect(models.length > 0, 'no models listed')
})

// The first Main Bot is never asked to pick, so a change of its model greets neither.
await step('the user changes Chief\'s model; no greeting goes out', () => api('update-bot', { id: chief().id, model: models.at(-1).ref }), (_value, calls) => {
  return expect(chief().model === models.at(-1).ref, `Chief runs on ${chief().model}`)
    ?? expect(chief().kickoff === undefined, 'a greeting is held')
    ?? expect(calls.length === 0, `Chief called the model ${calls.length} times for a change of model`)
})

// The professional Bot library (#188): the Main Bot finds a matching entry, creates from
// it and tells the user; a kind the library lacks is asked about first.
let libraryQuestion
await step('Chief finds a Writer in the library and creates it from the entry', () => send(chief().id, '找个写手'), async (_value, calls) => {
  const made = botNamed('作家')
  if (!made) return 'no 作家 was created'
  return expect(made.presetId === 'writing', `presetId is ${made.presetId}`)
    ?? expect(made.role === '写作', `role is ${made.role}`)
    ?? expect(Object.values(state().library ?? {}).some(entry => entry.presetId === 'writing' && entry.name === '作家'), 'no user entry left by 作家')
    ?? expect(saidText(calls, /作家|写作/), 'Chief did not tell the user what it found')
})
await step('the library lists the built-in entries and the user entries', () => api('bot-library'), (view) => {
  return expect(view.builtin.length === 17, `${view.builtin.length} built-in entries`)
    ?? expect(view.yours.some(entry => entry.name === '作家' && entry.presetId === 'writing'), '作家 is not in the user entries')
    ?? expect(view.yours.every(entry => entry.sessionId === undefined && entry.workDir === undefined), 'a chat or folder entered the library')
})
await step('Chief asks before creating a kind the library lacks', () => send(chief().id, '建个养花的'), () => {
  const entry = Object.entries(state().questions ?? {}).find(([, question]) => /养花/.test(question.question))
  libraryQuestion = entry?.[1]?.id
  return expect(entry, 'Chief did not show a question card')
    ?? expect(entry[1].options.some(option => option.label === '建一个'), 'the card has no Create option')
})
await step('the user\'s answer lets Chief create the Gardener', () => api('answer-question', {
  sessionId: Object.entries(state().questions ?? {}).find(([, question]) => question.id === libraryQuestion)?.[0],
  questionId: libraryQuestion,
  answer: { selected: ['建一个'] },
}), () => {
  const made = botNamed('园丁')
  if (!made) return 'no 园丁 was created'
  return expect(made.presetId === undefined, `园丁 came from ${made.presetId}`)
    ?? expect(Object.values(state().library ?? {}).some(entry => entry.name === '园丁' && entry.role === '养花'), 'no user entry left by 园丁')
})

await step('the library entries stay after their Bots are deleted', async () => {
  await api('delete-bot', { id: botNamed('作家').id })
  await api('delete-bot', { id: botNamed('园丁').id })
}, () => {
  return expect(!botNamed('作家') && !botNamed('园丁'), 'a library Bot was not deleted')
    ?? expect(Object.values(state().library ?? {}).filter(entry => ['作家', '园丁'].includes(entry.name)).length === 2, 'a library entry went with its Bot')
})

await step('Chief creates Writer, who replies', () => send(chief().id, '创建一个叫Writer的bot'), async () => {
  const writer = botNamed('Writer')
  if (!writer) return 'no Writer'
  // A professional Bot takes no user message (ADR-018); the user chats with Writer
  // through this smoke, so the user makes it a Main Bot.
  await api('set-main', { id: writer.id, main: true })
  const entries = await api('exchange', { a: chief().id, b: writer.id })
  const kinds = entries.map(entry => entry.role)
  return expect(writer.createdBy === chief().id, 'Writer should be created by Chief')
    ?? expect(kinds.includes('request') && kinds.includes('reply'), `expected a request and a reply, got ${kinds}`)
})

// The mock calls dsh's ask_user_question for 阻塞提问 whenever the request offers it.
await step('a Bot is not offered dsh\'s blocking question tool', () => send(botNamed('Writer').id, '阻塞提问'), (_value, calls) => {
  const asked = calls.some(call => (call.out ?? []).some(block => block.type === 'tool_use' && block.name === 'ask_user_question'))
  return expect(!asked, 'Writer called ask_user_question')
    ?? expect(saidText(calls, /^收到：阻塞提问/), 'expected Writer to answer in its reply')
})

const writerChat = () => botNamed('Writer').sessionId ?? botNamed('Writer').id
const pendingQuestion = () => state().questions?.[writerChat()]
const userChoice = '写初稿'
let pendingQuestionId
await step('Writer opens an asynchronous question and ends its turn', () => send(writerChat(), '多选'), (_value, calls) => {
  const question = pendingQuestion()
  pendingQuestionId = question?.id
  return expect(question?.options.some(option => option.label === userChoice) && question.callId, 'Writer did not leave a question card tied to its tool call')
    ?? expect(calls.some(call => call.out?.some(block => block.type === 'tool_use' && block.name === 'ask_user')), 'the native turn did not call ask_user')
})
await step('Chief finishes independent work while Writer waits for an answer', () => send(chief().id, '独立检查问题卡是否阻塞'), (_value, calls) => {
  return expect(saidText(calls, /^收到：独立检查问题卡是否阻塞/), 'Chief did not finish its independent turn')
    ?? expect(pendingQuestionId !== undefined && pendingQuestion()?.id === pendingQuestionId, 'Writer lost its question while Chief worked')
})
await step('answering the card delivers the selected option to Writer', () => api('answer-question', {
  sessionId: writerChat(), questionId: pendingQuestionId, answer: { selected: [userChoice] },
}), async (_value, calls) => {
  // The answer lands in the part that was current when the card was answered; the context
  // steward may move the chat to a fresh part a moment later, so the newest page can already
  // belong to the next part. One or two handoffs is the most such a short wait carries, so
  // turning back three pages reaches the part with the answer.
  let answered = false
  let cursor
  for (let pages = 0; !answered && pages < 3; pages++) {
    const page = await api('chat', { botId: botNamed('Writer').id, cursor })
    answered = page.items.some(item => item.kind === 'answer' && item.answers?.some(answer =>
      answer.id === pendingQuestionId && answer.selected?.length === 1 && answer.selected[0] === userChoice))
    cursor = page.cursor
    if (cursor === null || cursor === undefined) break
  }
  return expect(pendingQuestion() === undefined, 'Writer kept the answered card open')
    ?? expect(answered, 'Writer’s Session did not record the selected option for the original question')
    ?? expect(calls.some(call => call.last?.includes('answer_to_pending_question')), 'the answer did not reach the model')
})

// show_view: an options card waits in state.views. The key is the chat's Session
// id — the Bot id until its chat first moves to a fresh part (chatOf).
await step('Writer shows an options view', () => send(botNamed('Writer').id, '视图选项'), () => {
  const chat = botNamed('Writer').sessionId ?? botNamed('Writer').id
  const view = state().views?.[chat]
  return expect(view?.title === 'Pick a lane' && typeof view.id === 'string', `no pending view (${JSON.stringify(state().views)})`)
    ?? expect(view.callId !== undefined, 'the view does not carry its call')
})
await step('the view answer reaches Writer and clears the card', () => {
  const chat = botNamed('Writer').sessionId ?? botNamed('Writer').id
  return api('view-reply', {
    sessionId: chat,
    viewId: state().views[chat].id,
    action: 'lane',
    values: { selected: ['Ship now'] },
  })
}, (_value, calls) => {
  const chat = botNamed('Writer').sessionId ?? botNamed('Writer').id
  return expect(state().views?.[chat] === undefined, 'the view is still open')
    // DSH may prepend whitespace to the reply payload.
    ?? expect(calls.some(call => call.last?.trimStart().startsWith('{"kind":"answer_to_pending_view"')), 'the answer did not arrive as the Bot\'s next message')
})

// A display-only view just under the byte limit lives on the recorded call; re-reading
// the part brings it back with its arguments. The part is near the check line by now,
// and a view this size pushes it over; the work-under-way marker makes it condense in
// place, so the view stays in the part the chat shows.
await step('Writer shows a view just under the byte limit', () => send(botNamed('Writer').id, '大视图 阶段未完'), (_value, calls) => {
  return expect(calls.some(call => (call.out ?? []).some(block => block.type === 'tool_use' && block.name === 'show_view')), 'Writer did not call show_view')
})
await step('the big view survives a re-read of the part', () => api('chat', { botId: botNamed('Writer').id }), (page) => {
  const found = (page?.items ?? []).find(item => item.kind === 'view' && item.title === 'A long note')
  return expect(found !== undefined, `no view card in the part (${JSON.stringify(page?.items?.length)})`)
    ?? expect(found.view?.children?.length === 4 && found.view.children.every(node => node.type === 'text' && node.text === 'x'.repeat(1900)), 'the view came back without its complete blueprint')
})

await step('user creates Coder, who keeps the default model', () => api('create-bot', { name: 'Coder', role: 'Engineer', instructions: 'Write code.' }), (bot) => {
  const coder = botNamed('Coder')
  return expect(coder && coder.id === bot.id && coder.role === 'Engineer', 'Coder not saved as asked')
    ?? expect(typeof coder.model === 'string' && coder.model.includes('/'), `Coder has no model of its own: ${coder.model}`)
    ?? expect(!Object.values(state().bots).some(entry => 'lab' in entry), 'a Bot still has a lab')
})

// A professional Bot never talks to the user: the user channel refuses its chat.
await step('a professional Bot refuses the user\'s chat', async () => {
  const intern = await api('create-bot', { name: 'Intern', role: 'Tester', instructions: 'Assist.' })
  const refused = await apiResult('send', { sessionId: intern.id, text: '你好' })
  await api('delete-bot', { id: intern.id })
  return expect(refused.ok === false && /professional Bot does not talk with people/i.test(refused.error?.message ?? ''), `send to a professional Bot was ${JSON.stringify(refused).slice(0, 120)}`)
})

await step('Chief creates a group', () => send(chief().id, '建群 研发群: Writer, Coder'), () => {
  const room = roomNamed('研发群')
  if (!room) return 'no group 研发群'
  const names = room.members.map(id => state().bots[id]?.name).sort()
  return expect(names.includes('Writer') && names.includes('Coder'), `members ${names}`)
})

await step('user talks in the group', () => send(roomNamed('研发群').id, '大家好'), () => {
  const log = roomNamed('研发群').log ?? []
  return expect(log.some(line => line.who === 'User' && line.text === '大家好'), 'no user line')
    ?? expect(log.some(line => line.who !== 'User' && line.kind === undefined), 'no Bot answered')
})

await step('admin calls everyone', () => send(roomNamed('研发群').id, '讨论'), () => {
  const log = roomNamed('研发群').log ?? []
  const at = log.findLastIndex(line => line.who === 'User' && line.text === '讨论')
  const answers = log.slice(at + 1).filter(line => line.who !== 'User' && line.kind === undefined)
  return expect(answers.length >= 2, `expected at least two answers, got ${answers.length}`)
})

await step('Chief posts to the group', () => send(chief().id, '群发 研发群: 今天下午开会'), () => {
  const log = roomNamed('研发群').log ?? []
  return expect(log.some(line => line.who === 'Chief' && line.text.includes('今天下午开会')), 'post missing from the group log')
})

await step('Chief sets the group notice', () => send(chief().id, '改群 研发群 公告: 周五交付'), () => expect(roomNamed('研发群').notice === '周五交付', 'notice not set'))

await step('Chief reads the group', () => send(chief().id, '看群 研发群'), (_value, calls) => expect(saidText(calls, /^群里最近/), 'no read_group_chat answer'))

// Group memory: what the group keeps stays in the group.
const groupFact = '研发群的产物放在 out 目录'
const memoryFile = (...path) => {
  try { return readFileSync(join(HOME, 'bot', 'memory', ...path, 'MEMORY.md'), 'utf8') } catch { return '' }
}
await step('the group keeps what the user asks it to remember, in the group memory only', () => send(roomNamed('研发群').id, `记住 ${groupFact}`), () => {
  const room = roomNamed('研发群')
  const elsewhere = [['team'], ...room.members.map(id => ['bots', id])].filter(path => memoryFile(...path).includes(groupFact))
  return expect(memoryFile('groups', room.id).includes(groupFact), 'not in the group memory')
    ?? expect(elsewhere.length === 0, `also in ${elsewhere.map(path => path.join('/')).join(', ')}`)
})
await step('the group memory panel shows it', () => api('memory-view', { roomId: roomNamed('研发群').id }), view => expect(view.entries.some(entry => entry.scope === 'group' && entry.text === groupFact), 'not in the panel'))
await step('members recall it in the group', () => send(roomNamed('研发群').id, '回忆 out'), (_value, calls) => expect(saidText(calls, new RegExp(`记忆里有：[\\s\\S]*\\[group · MEMORY\\.md\\] ${groupFact}`)), 'no member found it'))
await step('a member\'s own chat does not read it', () => send(botNamed('Writer').id, '回忆 out'), (_value, calls) => expect(saidText(calls, /记忆里有：\nNothing in your memory and the team memory mentions "out"/), 'Writer\'s own chat found it'))
await step('a Bot outside the group does not read it', async () => {
  // A message sent before the new Bot's kickoff turn starts runs first, before its
  // session has the memory tools; wait for the kickoff's model call to land.
  const mark = mockLog().length
  const outsider = await api('create-bot', { name: 'Outsider', role: 'Tester', instructions: 'Test.' })
  for (const deadline = Date.now() + STEP_TIMEOUT_MS; Date.now() < deadline; await sleep(200)) {
    if (mockLog().slice(mark).some(entry => String(entry.first).includes('just created you'))) break
  }
  await settle()
  // The user talks to Main Bots only (ADR-018); this Bot is a Main Bot for its one
  // own-chat line, and goes back before it is deleted.
  await api('set-main', { id: outsider.id, main: true })
  return send(outsider.id, '回忆 out')
}, (_value, calls) => expect(saidText(calls, /记忆里有：\nNothing in your memory and the team memory mentions "out"/), 'Outsider found it'))
await step('delete Outsider', async () => {
  const outsider = botNamed('Outsider')
  await api('set-main', { id: outsider.id, main: false })
  await api('delete-bot', { id: outsider.id })
}, () => expect(botNamed('Outsider') === undefined, 'Outsider still there'))

for (const round of [1, 2, 3]) {
  await step(`Writer writes long reply ${round}`, () => send(botNamed('Writer').id, `长文 30 第${round}篇`), round < 3 ? undefined : () => {
    const writer = botNamed('Writer')
    return expect((writer.segments ?? []).length >= 1 && writer.sessionId !== writer.id, 'Writer did not switch to a new part')
  })
}

// The search runs while the part is over the check line; the work-under-way marker
// condenses it in place, so the work below starts in the same part and can itself condense.
await step('Writer searches its own chat across parts', () => send(botNamed('Writer').id, '查记录 长文 阶段未完'), (_value, calls) => expect(saidText(calls, /共 \d+ 段/), 'read_own_chat did not span parts'))

// `earlier` pages backwards from the part the chat shows now.
await step('earlier part pages load', () => api('earlier', { sessionId: botNamed('Writer').sessionId }), page => expect(Array.isArray(page?.items) && page.items.some(item => item.kind === 'user'), `no user lines in the part before (${JSON.stringify(page).slice(0, 80)})`))
await step('the big view survives the switch to an earlier part', async () => {
  let cursor
  do {
    const page = await api('earlier', { sessionId: botNamed('Writer').sessionId, cursor })
    const found = page.items.find(item => item.kind === 'view' && item.title === 'A long note')
    if (found) return found
    cursor = page.cursor
  } while (cursor)
}, found => expect(found?.view?.children?.length === 4 && found.view.children.every(node => node.type === 'text' && node.text === 'x'.repeat(1900)), 'the earlier part lost the view blueprint'))

// Work still under way (the mock steward reads 阶段未完 in the newest message from the
// user or a Bot): the part is condensed in place with Anbot's checkpoint, not switched,
// and the condensed messages stay searchable. Then work that reaches a stopping point
// switches again. Writer runs these as a professional Bot: the user cannot write into
// its chat (ADR-018), so a one-time scheduled reminder wakes it for each turn; a work
// would come back into the same part as a reply and change what is condensed.
await api('set-main', { id: botNamed('Writer').id, main: false })
const writerParts = () => (botNamed('Writer').segments ?? []).length
const partsBeforeWork = writerParts()
const workMark = mockLog().length
async function wakeWriter(title, prompt, seen) {
  const chat = botNamed('Writer').sessionId ?? botNamed('Writer').id
  const mark = mockLog().length
  const at = new Date(Date.now() + 5000).toISOString()
  await api('schedule-create', {
    target: botNamed('Writer').id, title, prompt, when: { kind: 'at', at },
  })
  const deadline = Date.now() + STEP_TIMEOUT_MS
  while (Date.now() < deadline) {
    if (mockLog().slice(mark).some(entry => entry.session === chat && seen(entry))) return
    await sleep(300)
  }
}
const longReply = entry => (entry.out ?? []).some(block => block.type === 'text' && block.text.startsWith('长文第1段'))
const foundReply = entry => (entry.out ?? []).some(block => block.type === 'text' && /私聊里|聊过/.test(block.text))
// The size has a window set by the prompt: the rounds must carry the part past the
// check line, while the turn condensing keeps whole, with the prompt, tools and workspace
// instructions, stays under it. With CONTEXT_WINDOW=100000 and CHECK_RATIO=0.45 the check
// line is 41,400 tokens. The bench mounts the reply renderer as the desktop does, and its
// host prompt and tool add about 1,400 mock tokens to every request; the Writer therefore
// reaches this stage with a bigger history and switches a part earlier. 14k is the 19k
// payload less that added prompt (about 5,000 characters of history by this stage), which
// keeps the original window. The measured rounds move with every change in tool or prompt
// text (#71's two workflow tools, #73's `bot-workflow` segment, #84's expect_skills
// parameter, #113's reading and #162's renderer). The passing run's mock log then shows
// the third round crossing the line and a condense that also stays in place.
for (const round of [1, 2, 3]) {
  await step(`Writer keeps working ${round}`, () => wakeWriter(`Writer work ${round}`, `长文 14 阶段未完 第${round}节`, longReply))
}
await step('Writer condensed in place, not switched', () => api('state'), () => {
  const calls = mockLog().slice(workMark)
  return expect(!state().mainBotIds.includes(botNamed('Writer').id), 'Writer is a Main Bot')
    ?? expect(saidText(calls, /"action":"compact"/), 'the steward did not say compact')
    ?? expect(saidText(calls, /checkpoint 提示词/), 'no checkpoint was written')
    ?? expect(!saidText(calls, /backend 提示词/), 'the backend\'s own summary ran for a Bot')
    ?? expect(writerParts() === partsBeforeWork, `Writer switched (${partsBeforeWork} -> ${writerParts()} earlier parts)`)
})
await step('Writer finds a condensed message', () => wakeWriter('Writer find', '查记录 阶段未完 第1节', foundReply), (_value, calls) => expect(saidText(calls, /聊过 [1-9]\d* 条.*第1节/), 'read_own_chat lost the condensed message'))
const wrapMark = mockLog().length
for (const round of [1, 2, 3, 4]) {
  await step(`Writer wraps up ${round}`, () => wakeWriter(`Writer wrap ${round}`, `长文 30 收尾 第${round}节`, longReply), round < 4 ? undefined : () => {
    const calls = mockLog().slice(wrapMark)
    return expect(saidText(calls, /"action":"switch"/), 'the steward did not say switch')
      ?? expect(writerParts() > partsBeforeWork, 'Writer did not move on after the work was done')
  })
}
// Writer is a Main Bot again: the capability group calls it by name, and the Main Bot
// count test below counts it.
await api('set-main', { id: botNamed('Writer').id, main: true })

await step('exchange log between Chief and Writer', () => api('exchange', { a: chief().id, b: botNamed('Writer').id }), entries => expect(entries.length >= 2, `got ${entries.length}`))

// Writer hands Chief's work on to Coder and waits, and the team view shows it; Coder's
// result goes up to Chief with Writer's answer.
await step('Writer waits for the work it handed on, then answers with it', async () => {
  await send(chief().id, '转告 Writer: 转告 Coder: 慢慢做 3')
  const writer = botNamed('Writer').id
  for (const deadline = Date.now() + STEP_TIMEOUT_MS; Date.now() < deadline; await sleep(200)) {
    const { activity = {}, work = {} } = await api('state')
    if (activity[writer] === 'waiting') return work.waiting?.[writer]
  }
  return undefined
}, async (waiting, calls) => {
  const entries = await api('exchange', { a: chief().id, b: botNamed('Writer').id })
  return expect(waiting?.bots?.includes(botNamed('Coder').id) && waiting.for.includes(chief().id), `Writer did not show that it waits for Coder (${JSON.stringify(waiting)})`)
    ?? expect(saidText(calls, /^Coder 交回了，我把结果交给 Chief/), 'Writer did not go on when Coder answered')
    ?? expect(entries.some(entry => entry.role === 'reply' && entry.from === botNamed('Writer').id && String(entry.text).includes('[Handed back to Writer for this work]')), 'Chief did not get Coder\'s result with Writer\'s answer')
})

await step('update Writer', () => api('update-bot', { id: botNamed('Writer').id, role: 'Copywriter', instructions: 'Write the copy.' }), () => {
  const writer = botNamed('Writer')
  return expect(writer.role === 'Copywriter' && writer.instructions === 'Write the copy.', 'update not saved')
})

// dsh keeps each Session under a folder named after its cwd. A change of working folder
// moves the Bot's own chat on to a fresh part made there; the fresh part then stays put.
// The native realpath is the one Anbot saves; on Windows the JS one keeps 8.3 short names.
const project = realpathSync.native(mkdtempSync(join(tmpdir(), 'anbot-smoke-folder-')))
const folderOf = sessionId => readdirSync(join(HOME, 'sessions')).find(dir => existsSync(join(HOME, 'sessions', dir, sessionId)))
const coderParts = () => (botNamed('Coder').segments ?? []).length
const partsBeforeFolder = coderParts()
await step('Coder works in a folder of its own', () => api('update-bot', { id: botNamed('Coder').id, workDir: project }), () => {
  const coder = botNamed('Coder')
  return expect(coder.workDir === project, `folder not saved (${coder.workDir})`)
    ?? expect(coderParts() === partsBeforeFolder + 1, `Coder has ${coderParts()} earlier parts, not ${partsBeforeFolder + 1}`)
    ?? expect(folderOf(coder.sessionId)?.includes(basename(project)), `Coder's chat is under ${folderOf(coder.sessionId)}`)
})
// Coder is a professional Bot: the user's line goes through a Main Bot that hands it on.
await step('Coder answers from its folder', () => send(chief().id, '转告 Coder：你好'), () => expect(coderParts() === partsBeforeFolder + 1, 'Coder moved on again'))
await step('Coder goes back to the team workspace', () => api('update-bot', { id: botNamed('Coder').id, workDir: '' }), () => {
  const coder = botNamed('Coder')
  return expect(coder.workDir === undefined, 'folder not cleared')
    ?? expect(folderOf(coder.sessionId)?.endsWith('-bot-workspace--'), `Coder's chat is under ${folderOf(coder.sessionId)}`)
})
rmSync(project, { recursive: true, force: true })

await step('pin Coder', () => api('set-flags', { id: botNamed('Coder').id, pinned: true }), () => expect(botNamed('Coder').pinned === true, 'not pinned'))

await step('make Coder a Main Bot and back', async () => {
  await api('set-main', { id: botNamed('Coder').id, main: true })
  const both = state().mainBotIds.length
  await api('set-main', { id: botNamed('Coder').id, main: false })
  return both
}, both => expect(both === 3 && state().mainBotIds.length === 2, `main counts ${both}, ${state().mainBotIds.length}`))

await step('duplicate Coder', () => api('duplicate-bot', { id: botNamed('Coder').id }), copy => expect(copy && state().bots[copy.id] && copy.id !== botNamed('Coder').id, 'no copy'))

await step('set prefs', () => api('set-prefs', { theme: 'dark', accent: '#336699' }), () => expect(state().prefs.theme === 'dark' && state().prefs.accent === '#336699', 'prefs not saved'))

const devRoomId = roomNamed('研发群')?.id
await step('delete the group', () => api('delete-room', { id: devRoomId }), () => expect(Object.keys(state().rooms).length === 0, 'group still there')
  ?? expect(memoryFile('groups', devRoomId) === '', 'the group memory is still in place')
  ?? expect(readdirSync(join(HOME, 'bot', 'memory', 'archive')).some(entry => entry.startsWith(`group-${devRoomId}`)), 'the group memory is not in the archive'))

await step('delete the copy', async () => {
  const copy = Object.values(state().bots).find(bot => bot.name !== 'Coder' && bot.name.startsWith('Coder'))
  if (!copy) throw new Error('no copy to delete')
  await api('delete-bot', { id: copy.id })
  return copy.id
}, id => expect(state().bots[id] === undefined, 'copy still there'))

// The mock answers 查能力 with the mcp__ tools and catalog skills it sees in the request.
const echoName = 'smoke-echo'
const skillName = 'smoke-guide'
const skillDescription = 'Smoke test skill'
const echoServer = join(ROOT, 'ds-bot', 'dev', 'mcp-echo-server.mjs')
const sees = `工具 mcp__${echoName}__echo；技能 ${skillName}（${skillDescription}）`
const seesNothing = '工具 无；技能 无'
const reportOf = (calls, bot) => calls.flatMap(call => call.out ?? []).find(block => block.type === 'text' && block.text.startsWith(`${bot} 能力：`))?.text
const attach = (bot, name, attached) => api('bot-capability', { botId: bot.id, name, attached })
const extensionsOf = async bot => (await api('bot-runtime', { botId: bot.id, sessionId: bot.sessionId ?? bot.id })).extensions
await api('capability-save', { name: echoName, kind: 'mcp', description: 'Smoke test echo server', transport: 'stdio', command: process.execPath, args: [echoServer], env: {} })
await api('capability-save', { name: skillName, kind: 'skill', description: skillDescription, content: 'Use this skill when asked about capability smoke checks.' })
await attach(chief(), echoName, true)
await attach(chief(), skillName, true)

await step('a Main Bot sees its attached MCP tool and skill', () => send(chief().id, '查能力 smoke'), async (_value, calls) => {
  // A Main Bot works directly (D-238), so the capability the user attached to it is
  // offered to it. Switched off, the tool leaves its request again and a call is
  // refused; the skill stays (lead-execution.test.js).
  const report = reportOf(calls, 'Chief')
  const echo = (await extensionsOf(chief())).find(item => item.id === echoName && item.kind === 'mcp')
  return expect(report?.endsWith(sees), `Chief reported ${report}`)
    ?? expect(echo?.observations.authorization.value === 'allowed', 'the runtime did not record the stdio MCP approval')
    ?? expect(echo?.observations.initialConnected.value === true, 'initial MCP connection was not observed')
    ?? expect(echo?.observations.liveness.status === 'unavailable', 'the pinned MCP client cannot establish current liveness')
})

// Coder is a professional Bot: it is the one that does the work in the group below,
// while Chief and Writer answer the user.
const capabilityRoom = await api('create-room', { name: 'Capability smoke', members: [chief().id, botNamed('Writer').id, botNamed('Coder').id], admin: chief().id })
await step('Chief first group turn sees its attached MCP tool and skill', () => send(capabilityRoom.id, '查能力 smoke'), (_value, calls) => {
  const report = reportOf(calls, 'Chief')
  return expect(report?.endsWith(sees), `Chief reported ${report} in the group`)
})

// The capability's tools reach the professional Bot that carries the capability: the
// user asks Chief, Chief hands the check over, and the professional Bot sees both.
await step('a professional Bot sees its attached MCP and skill', async () => {
  await attach(worker(), echoName, true)
  await attach(worker(), skillName, true)
  await handOver('查能力 smoke')
}, (_value, calls) => {
  const report = reportOf(calls, worker().name)
  return expect(report?.endsWith(sees), `the professional Bot reported ${report}`)
})
await attach(worker(), echoName, false)
await attach(worker(), skillName, false)

// The user asks Chief, a Main Bot, to hand the capability check to Coder.
await step('Coder does not inherit Chief capabilities', () => send(chief().id, '转告 Coder：查能力 smoke'), (_value, calls) => {
  const report = reportOf(calls, 'Coder')
  return expect(report?.endsWith(seesNothing), `Coder reported ${report}`)
})

await attach(chief(), echoName, false)
await attach(chief(), skillName, false)
await step('detached capabilities disappear from Chief', () => send(chief().id, '查能力 smoke'), async (_value, calls) => {
  const report = reportOf(calls, 'Chief')
  return expect(report?.endsWith(seesNothing), `Chief reported ${report}`)
    ?? expect(!(await extensionsOf(chief())).some(item => item.id === echoName), 'the detached MCP still appears in the runtime view')
})

const brokenName = 'smoke-failed-mcp'
await api('capability-save', { name: brokenName, kind: 'mcp', transport: 'stdio', command: process.execPath, args: ['-e', 'process.exit(1)'] })
await attach(chief(), brokenName, true)
await step('a failed MCP mount reports failure without giving the model its tools', () => send(chief().id, '查能力 smoke'), async (_value, calls) => {
  const failure = (await extensionsOf(chief())).find(item => item.id === brokenName)
  return expect(reportOf(calls, 'Chief')?.endsWith(seesNothing), 'failed MCP tools reached the model')
    ?? expect(failure?.observations.initialConnected.value === false, 'failed initialization was not observed')
    ?? expect(failure?.observations.liveness.value === 'failed', 'the runtime failed to expose the transport error')
})
await api('capability-delete', { name: brokenName })
await step('uninstalling the failed MCP clears its runtime status', () => send(chief().id, '查能力 smoke'), async (_value, calls) => {
  return expect(reportOf(calls, 'Chief')?.endsWith(seesNothing), 'uninstalled MCP tools reached the model')
    ?? expect(!(await extensionsOf(chief())).some(item => item.id === brokenName), 'the uninstalled MCP still appears in the runtime view')
})

// The skill ledger: the ticket declares an expected skill, the receiver does not load
// it, and its row carries both the miss and the shortlist snapshot taken at dispatch.
await step('a work declaring expected skills records the miss', async () => {
  const coder = botNamed('Coder')
  await api('update-bot', { id: coder.id, skills: [{ name: skillName, purpose: 'check the smoke skill' }] })
  await send(chief().id, `派技能 ${coder.name}: 写一句话总结今天的进度 | ${skillName}`)
  return { coderId: coder.id }
}, async ({ coderId } = {}) => {
  const rows = await api('skill-ledger', { botId: coderId })
  const row = rows.find(item => item.expectSkills.includes(skillName))
  return expect(row !== undefined, `no ledger row among ${rows.length}`)
    ?? expect(row.given.includes(skillName), `the snapshot lost the shortlist (${JSON.stringify(row.given)})`)
    ?? expect(row.loaded.length === 0, `the receiver loaded ${JSON.stringify(row.loaded)}`)
    ?? expect(row.missed.includes(skillName), `the miss was not judged (${JSON.stringify(row.missed)})`)
    ?? expect(row.outcome !== 'open', `the work did not settle (${row.outcome})`)
})

// The turn file behind that row (ledger/skills-<day>.jsonl): the miss above is a turn
// that was offered the skill and did not load it. The work below is answered only after
// the skill is loaded and its check has run, so the host judges that turn a pass.
await step('the ledger file holds the missed turn and a turn that loaded the skill and passed', () => send(chief().id,
  `调用 delegate_work {"to":"${botNamed('Coder').name}","goal":"加载技能 ${skillName} 跑 echo ok","expect_skills":["${skillName}"],"checks":[{"id":"smoke","kind":"command","command":"echo ok"}]}`), async () => {
  const page = await api('skill-ledger-view', { botId: botNamed('Coder').id })
  const missed = page.missedRows.find(row => row.expectSkills.includes(skillName))
  const passed = page.rows.find(row => row.loaded.includes(skillName))
  const skill = page.skills.find(item => item.name === skillName)
  return expect(missed?.missed.includes(skillName), `no missed turn among ${page.turns}`)
    ?? expect(missed.offered.includes(skillName) && missed.notOffered.length === 0, `the missed turn was not offered the skill (${JSON.stringify(missed.offered)})`)
    ?? expect(passed?.outcome === 'pass' && passed.needed === 'yes' && passed.basis === 'rule' && passed.missed.length === 0, `the loaded turn reads ${JSON.stringify(passed)}`)
    ?? expect(skill?.used === 1 && skill.missed === 1 && skill.samples === 1 && skill.successes === 1, `the skill line reads ${JSON.stringify(skill)}`)
})

// The context steward switches a part once its turn ends above the check line, so a
// hand-over opens its own Session. A task fork inherits that Session: its handoff note
// and the last turn, three messages. That is all the context a fork can carry here, so
// three proves it got the Session's context rather than starting empty; more would only
// mean the part had not just switched.
await step('a professional Bot\'s background task inherits the session it was started in, and its report comes back', async () => {
  // A Main Bot does not start a background task (D-039): the professional Bot does the
  // work, in the Session the hand-over opened.
  await handOver('调用 task_start {"title":"后台冒烟","brief":"检查上下文并回报"}')
  const deadline = Date.now() + 60_000
  let task
  while (Date.now() < deadline) {
    const view = await api('state')
    const workerView = view.bots?.find(item => item.id === worker().id)
    task = (workerView?.tasks ?? []).find(item => item.title === '后台冒烟')
    if (task?.status === 'completed') break
    await sleep(300)
  }
  await settle()
  const page = task === undefined ? null : await api('bot-task-read', { botId: worker().id, taskId: task.id })
  const swapBlocked = task === undefined ? false : await api('bot-open-part', { botId: worker().id, sessionId: task.sessionId }).then(() => false, () => true)
  return { task, page, swapBlocked }
}, ({ task, page, swapBlocked }, calls) => {
  const outputs = calls.flatMap(call => call.out ?? []).filter(block => block.type === 'text').map(block => block.text)
  const taskLine = outputs.find(line => line.includes('后台任务已完成，共继承'))
  const inherited = Number(/共继承 (\d+) 条消息/.exec(taskLine ?? '')?.[1] ?? 0)
  const fgReport = outputs.find(line => line.includes('已收到后台任务汇报'))
  return expect(
    task?.status === 'completed'
      && inherited >= 3
      && fgReport !== undefined
      && page?.sessionId === task.sessionId
      && swapBlocked === true,
    `task=${JSON.stringify(task)} inherited=${inherited} fgReport=${fgReport} page=${page?.sessionId} swapBlocked=${swapBlocked}`,
  )
})

await step('explicit move-to-background moves busy foreground into a task and reports back', async () => {
  const oldSid = chief().sessionId ?? chief().id
  const callsBefore = mockLog().length
  await send(chief().id, '慢活 4')
  // Wait until list_bots tool call has been issued (toolCount >= 1) and second model call is in flight.
  const busyDeadline = Date.now() + 10_000
  while (Date.now() < busyDeadline) {
    if (mockLog().length > callsBefore) break
    await sleep(100)
  }
  await sleep(300)
  // User explicitly moves Chief's busy turn to background, then chats freely on the new foreground.
  const moved = await api('bot-move-to-background', { botId: chief().id, sessionId: oldSid })
  await send(chief().id, '前台新问题')
  const newSid = moved?.sessionId ?? (chief().sessionId ?? chief().id)
  const deadline = Date.now() + 25_000
  let movedTask
  while (Date.now() < deadline) {
    const view = await api('state')
    const chiefView = view.bots?.find(item => item.id === chief().id)
    movedTask = (chiefView?.tasks ?? []).find(item => item.sessionId === oldSid)
    if (movedTask?.status === 'completed') break
    await sleep(300)
  }
  await settle()
  return { oldSid, newSid, moved, movedTask }
}, ({ oldSid, newSid, moved, movedTask }, calls) => {
  const outputs = calls.flatMap(call => call.out ?? []).filter(block => block.type === 'text').map(block => block.text)
  const slowDone = outputs.find(line => line.includes('慢活已完成'))
  const fgReport = outputs.find(line => line.includes('已收到后台任务汇报') && line.includes('慢活已完成'))
  return expect(
    moved?.moved === true
      && newSid !== oldSid
      && movedTask?.origin === 'fg-handoff'
      && movedTask?.status === 'completed'
      && slowDone !== undefined
      && fgReport !== undefined,
    `oldSid=${oldSid} newSid=${newSid} moved=${JSON.stringify(moved)} movedTask=${JSON.stringify(movedTask)} slowDone=${slowDone} fgReport=${fgReport}`,
  )
})

await step('peer Bot messaging a busy Bot spawns a bot-handoff task without switching foreground', async () => {
  const fgBefore = chief().sessionId ?? chief().id
  const beforeCount = (chief().tasks ?? []).length
  const callsBefore = mockLog().length
  await send(chief().id, '慢活 6')
  const busyDeadline = Date.now() + 10_000
  while (Date.now() < busyDeadline) {
    if (mockLog().length > callsBefore) break
    await sleep(100)
  }
  await sleep(300)
  // Writer is a Main Bot, so the user can drive its own chat; the peer message is
  // Writer's, not the user's.
  await send(botNamed('Writer').id, '转告 Chief：并行核对接口')
  const deadline = Date.now() + 25_000
  let peerTask
  // Read the foreground when the peer task settles, not after the slow turn ends:
  // that turn's own context check may switch the part afterwards, which says nothing
  // about whether the peer's message did.
  let fgAfter = fgBefore
  while (Date.now() < deadline) {
    const view = await api('state')
    const chiefView = view.bots?.find(item => item.id === chief().id)
    peerTask = (chiefView?.tasks ?? []).slice(beforeCount).find(item => item.origin === 'bot-handoff')
    if (peerTask?.status === 'completed') {
      fgAfter = chiefView?.sessionId ?? chief().id
      break
    }
    await sleep(300)
  }
  await settle()
  return { fgBefore, fgAfter, peerTask }
}, ({ fgBefore, fgAfter, peerTask }, calls) => {
  const outputs = calls.flatMap(call => call.out ?? []).filter(block => block.type === 'text').map(block => block.text)
  const peerReplied = outputs.some(line => line.includes('给 Writer 的回复'))
  return expect(
    fgBefore === fgAfter
      && peerTask?.origin === 'bot-handoff'
      && peerTask?.status === 'completed'
      && peerReplied,
    `fgBefore=${fgBefore} fgAfter=${fgAfter} peerTask=${JSON.stringify(peerTask)} peerReplied=${peerReplied}`,
  )
})

await step('group member runs a background task in a group chat and reports back to the group', async () => {
  // In a group the admin answers the user and hands the job to a professional member
  // (ADR-018); the member's task runs in the group's own context.
  await send(capabilityRoom.id, `@Chief 转告 ${worker().name}：调用 task_start {"title":"群后台冒烟","brief":"检查群上下文并回报"}`)
  const deadline = Date.now() + 60_000
  let task
  while (Date.now() < deadline) {
    const view = await api('state')
    const workerView = view.bots?.find(item => item.id === worker().id)
    task = (workerView?.tasks ?? []).find(item => item.title === '群后台冒烟')
    if (task?.status === 'completed') break
    await sleep(300)
  }
  await settle()
  // The report reaches the group a moment after the task's own turn has ended, which can
  // be later than the team looks quiet: wait for the room's log to show it. The admin may
  // say something after the report, so it need not be the room's last line.
  const reported = () => (roomNamed(capabilityRoom.name)?.log ?? []).some(line => line.who === worker().name && String(line.text).includes('已收到后台任务汇报'))
  const until = Date.now() + 30_000
  while (Date.now() < until && !reported()) await sleep(300)
  await settle()
  const page = task === undefined ? null : await api('bot-task-read', { botId: worker().id, taskId: task.id })
  return { task, reported: reported(), page }
}, ({ task, reported, page }, calls) => {
  const outputs = calls.flatMap(call => call.out ?? []).filter(block => block.type === 'text').map(block => block.text)
  const taskLine = outputs.find(line => line.includes('后台任务已完成，共继承'))
  const groupReport = outputs.find(line => line.includes('已收到后台任务汇报'))
  return expect(
    task?.status === 'completed'
      && task?.roomId === capabilityRoom.id
      && taskLine !== undefined
      && groupReport !== undefined
      && reported
      && page?.sessionId === task.sessionId,
    `task=${JSON.stringify(task)} taskLine=${taskLine} groupReport=${groupReport} reported=${reported} page=${page?.sessionId}`,
  )
})

// Workflows (workflow-runs.js): a professional Bot starts DSH's own `workflow` tool. The
// user asks Chief, Chief hands the job over and the professional Bot calls the tool
// with the script; the mock answers each child agent like any other turn, so a run of
// two readers settles in about a second.
const SURVEY_SCRIPT = SURVEY.script
const workflowOrder = (name, script, phases, extra = {}) => `调用 workflow ${JSON.stringify({ script, meta: { name, description: `Smoke workflow ${name}`, phases }, ...extra })}`
const runViewOf = (run, sessionId = run.sessionId ?? workerSession()) => api('workflow-run', { runId: run.id, sessionId })
// A pending approval shows as activity, so these steps do not settle until it is answered.
async function awaitApproval(tool = 'workflow') {
  const deadline = Date.now() + 20_000
  let approval
  while (Date.now() < deadline && !approval) {
    approval = (await api('state')).work?.approvals?.find(entry => entry.tool === tool)
    if (!approval) await sleep(300)
  }
  return approval
}
// The runs of one Bot (the professional Bot's by default) until one of them matches.
async function runUntil(match, ms = 30_000, botId = worker().id) {
  const deadline = Date.now() + ms
  let found
  while (Date.now() < deadline && !found) {
    found = (await api('workflow-runs', { botId })).find(match)
    if (!found) await sleep(300)
  }
  return found
}
const shapeOf = view => view?.phases.map(phase => [phase.title, phase.state, phase.started, phase.settled].join(',')).join(';')
const saidLine = (calls, pattern) => calls.some(call => (call.out ?? []).some(block => block.type === 'text' && pattern.test(block.text)))

let survey
let longStopped
await step('a workflow the professional Bot starts waits for the user, then runs in the background once approved', async () => {
  await handOver(`调用 workflow ${JSON.stringify(SURVEY)}`)
  const approval = await awaitApproval()
  const waiting = { approval, live: (await api('state')).workflow ?? [], rows: state().workflow?.runs ?? [] }
  if (!approval) return { waiting }
  await api('approval-answer', { id: approval.id, choice: 'allow' })
  survey = await runUntil(run => run.name === 'smoke-survey' && run.status !== 'running')
  return { waiting, survey, view: survey ? await runViewOf(survey) : null }
}, ({ waiting, survey, view }, calls) => {
  const row = state().workflow?.runs.find(entry => entry.id === survey?.id)
  return expect(waiting.approval?.reason === 'Start the workflow "smoke-survey"', `no approval asking for the workflow: ${JSON.stringify(waiting.approval)}`)
    ?? expect(waiting.live.length === 0 && waiting.rows.length === 0, 'a run was recorded before the user agreed')
    ?? expect(survey?.status === 'completed', `the run did not complete: ${JSON.stringify(survey)}`)
    ?? expect(shapeOf(view) === 'Read,done,2,2;Write,done,0,0', `phases ${shapeOf(view)}`)
    ?? expect(view.phases[0].members.every(member => member.state === 'completed' && member.tokens > 0), 'the two readers did not settle with tokens')
    ?? expect(view.tokens === view.phases[0].members.reduce((sum, member) => sum + member.tokens, 0), `the run's tokens are ${view.tokens}`)
    ?? expect(view.log.map(line => line.text).join('|') === 'read 2 notes' && view.script === SURVEY_SCRIPT && JSON.stringify(view.args) === JSON.stringify(SURVEY.args), 'the script, its input or its log line was not kept')
    ?? expect(row?.by === 'model' && row.jobId !== undefined && row.callId === waiting.approval.callId, `index row ${JSON.stringify(row)}`)
    ?? expect(saidLine(calls, /工作流已经在后台跑了。/) && saidLine(calls, /^工作流跑完了：completed。$/), 'the Bot did not report the start and the finish')
})

await step('a workflow asked for in the foreground is refused with the way to retry, and nothing runs', () => handOver(workflowOrder('smoke-fg', 'return 1', [{ title: 'Read' }])), async (_value, calls) => {
  const approvals = (await api('state')).work.approvals.filter(entry => entry.tool === 'workflow')
  return expect(saidLine(calls, /工作流没启动：[\s\S]*run_in_background: true/), 'the Bot was not told to start the workflow in the background')
    ?? expect(approvals.length === 0 && !(await workerRuns()).some(run => run.name === 'smoke-fg'), 'a refused start left an approval or a run')
})

await step('the user stops a running workflow: the chat stayed free and a stopped chat turn left it alone, and what finished stays', async () => {
  await handOver(`调用 workflow ${JSON.stringify(LONG)}`)
  const approval = await awaitApproval()
  if (!approval) return { approval }
  await api('approval-answer', { id: approval.id, choice: 'allow' })
  const running = await runUntil(run => run.name === 'smoke-long' && run.agents >= 3)
  const chatSession = chief().sessionId
  if (chatSession === undefined) throw new Error('Chief has no chat Session id, so its chat request cannot be told from a child call')
  const callsBefore = mockLog().length
  await send(chief().id, '想想')
  // The mock writes a request to its log when it arrives, before it answers. Wait for
  // Chief's own chat request, not for the reply text: a workflow child names its own
  // Session, and its prompt embeds the workspace instructions, whose word "thinking"
  // makes the mock answer 想了一下 too. The old text match passed on child noise and
  // raced the run's next member (see docs/dev/smoke.md).
  const chatDeadline = Date.now() + 15_000
  let replied
  while (Date.now() < chatDeadline && replied === undefined) {
    replied = mockLog().slice(callsBefore).find(call => call.session === chatSession && String(call.last).includes('想想'))
    if (replied === undefined) await sleep(200)
  }
  const during = running === undefined ? undefined : (await workerRuns()).find(run => run.id === running.id)
  // Stopping the chat's own turn leaves the run to its job: a turn that is going is cut,
  // and the run goes on counting its steps.
  await send(chief().id, '慢慢说')
  const slowBefore = mockLog().length
  const slowDeadline = Date.now() + 15_000
  while (Date.now() < slowDeadline && mockLog().length === slowBefore) await sleep(100)
  await sleep(300)
  const turnStopped = await api('stop-chat', { botId: chief().id })
  const kept = running === undefined || during === undefined ? undefined : await runUntil(run => run.id === running.id && run.agents >= during.agents + 2, 20_000)
  // What settled since the chat's turn was cut has to have settled on its own: a subagent
  // that was killed along with the turn shows as failed or cancelled.
  const keptView = kept === undefined ? null : await runViewOf(kept)
  const stopped = running === undefined ? null : await api('workflow-run-cancel', { runId: running.id }).catch(error => ({ error: error.message }))
  const settled = running === undefined ? undefined : await runUntil(run => run.id === running.id && run.status !== 'running')
  longStopped = settled
  const again = settled === undefined ? '' : await api('workflow-run-cancel', { runId: settled.id }).then(() => '', error => error.message)
  return { running, replied: replied === undefined ? undefined : { session: replied.session, last: replied.last }, chatSession, during, turnStopped, kept, cut: (keptView?.phases ?? []).flatMap(phase => phase.members).filter(member => member.state === 'cancelled' || member.state === 'failed').length, stopped, settled, again, view: settled ? await runViewOf(settled) : null }
}, ({ running, replied, chatSession, during, turnStopped, kept, cut, stopped, settled, again, view }) => {
  const members = view?.phases[0].members ?? []
  return expect(running?.status === 'running', `the long run was not going: ${JSON.stringify(running)}`)
    ?? expect(replied !== undefined && during?.status === 'running', `the chat did not answer while the workflow was still going: waited for Session ${JSON.stringify(chatSession)}, matched ${JSON.stringify(replied)}, run ${JSON.stringify(during?.status)}`)
    ?? expect(turnStopped === true, `stopping the chat's turn answered ${JSON.stringify(turnStopped)}`)
    ?? expect(kept?.status === 'running' && kept.agents >= during.agents + 2, `the run did not go on after the chat's turn was stopped: ${JSON.stringify(kept)}`)
    ?? expect(cut === 0, `stopping the chat's turn cut ${cut} subagents of the workflow`)
    ?? expect(stopped?.id === running.id, `stopping answered ${JSON.stringify(stopped)}`)
    ?? expect(settled?.status === 'cancelled', `the stopped run is ${JSON.stringify(settled)}`)
    ?? expect(shapeOf(view).startsWith('Steps,interrupted,') && members.length >= 3 && members.every(member => member.state === 'completed' || member.state === 'cancelled') && members.some(member => member.state === 'completed'), `what finished did not stay: ${JSON.stringify(members.map(member => [member.label, member.state]))}`)
    ?? expect(/already ended/.test(again), `stopping twice answered ${again}`)
})

await step('a stopped workflow run resumes from its journal without starting the subagents that completed', async () => {
  const before = longStopped === undefined ? null : await runViewOf(longStopped)
  if (before === null) return { before }
  const completed = before.phases.flatMap(phase => phase.members).filter(member => member.state === 'completed').length
  const started = await api('workflow-run-resume', { runId: longStopped.id, sessionId: longStopped.sessionId ?? workerSession() })
  const running = await runUntil(run => run.id === started.id && run.agents >= completed + 2, 30_000)
  const view = running === undefined ? null : await runViewOf(running)
  await api('workflow-run-cancel', { runId: started.id }).catch(() => {})
  const settled = await runUntil(run => run.id === started.id && run.status !== 'running')
  const source = await runViewOf(longStopped)
  return { before, completed, started, running, view, settled, source }
}, ({ before, completed, started, running, view, settled, source }) => {
  const reused = (view?.phases ?? []).flatMap(phase => phase.members).filter(member => member.reused === true)
  const reusedSeqs = [...reused].map(member => member.seq).sort((a, b) => a - b)
  return expect(before !== null && completed >= 2, `the stopped run kept ${completed} completed members`)
    ?? expect(started?.id !== undefined && started.id !== longStopped?.id, `no resumed run: ${JSON.stringify(started)}`)
    ?? expect(started.resumedFrom === longStopped.id && started.resumedStep === completed + 1, `resume registration ${JSON.stringify(started)}`)
    ?? expect(running !== undefined && running.agents >= completed + 2, `the resumed run did not go on: ${JSON.stringify(running)}`)
    ?? expect(reused.length >= 2 && reused.every(member => member.state === 'completed'), `reused members ${JSON.stringify(reused.map(member => [member.label, member.state]))}`)
    ?? expect(JSON.stringify(view?.reusedSeqs ?? []) === JSON.stringify(reusedSeqs), `reusedSeqs ${JSON.stringify(view?.reusedSeqs)} vs ${JSON.stringify(reusedSeqs)}`)
    ?? expect(source?.status === 'cancelled' && source.resumedTo === started.id, `the source row ${JSON.stringify(source && { status: source.status, resumedTo: source.resumedTo })}`)
    ?? expect(settled?.status === 'cancelled' || settled?.status === 'completed', `the resumed run did not stop: ${JSON.stringify(settled)}`)
})

await step('a workflow fills a hole and answers a child through its Bot, and the run completes', async () => {
  // Anbot runs workflows in the background only, so the order carries the flag the
  // foreground step proves is required.
  await handOver(workflowOrder('smoke-hole', HOLEY.script, HOLEY.meta.phases, { run_in_background: true }))
  const approval = await awaitApproval()
  if (!approval) return { approval }
  await api('approval-answer', { id: approval.id, choice: 'allow' })
  const holeRun = await runUntil(run => run.name === 'smoke-hole' && run.status === 'running', 20_000)
  // The Bot gets the hole and the question as cards in its own chat and calls its tools.
  const settled = await runUntil(run => run.id === holeRun?.id && run.status !== 'running', 60_000)
  return { approval, holeRun, settled, view: settled ? await runViewOf(settled) : null, calls: mockLog() }
}, ({ approval, holeRun, settled, view, calls }) => {
  const callsWith = name => calls.filter(call => (call.out ?? []).some(block => block.type === 'tool_use' && block.name === name))
  const holes = view?.holes ?? []
  const questions = view?.questions ?? []
  return expect(approval !== undefined, 'no approval for the hole workflow')
    ?? expect(holeRun?.status === 'running', `the holey run did not start: ${JSON.stringify(holeRun)}`)
    ?? expect(settled?.status === 'completed', `the holey run did not complete: ${JSON.stringify(settled)}`)
    ?? expect(callsWith('workflow_fill_hole').length === 1 && callsWith('workflow_answer').length === 1, `fill ${callsWith('workflow_fill_hole').length}, answer ${callsWith('workflow_answer').length}`)
    ?? expect(holes.length === 1 && holes[0].name === 'plan' && holes[0].state === 'filled', `holes ${JSON.stringify(holes)}`)
    ?? expect(questions.length === 1 && questions[0].state === 'answered' && questions[0].answer === 'Use notes/a.md.', `questions ${JSON.stringify(questions)}`)
    ?? expect(view.agents.started === 3, `agents ${JSON.stringify(view.agents)}`)
})

await step('running a finished workflow again starts the same script without asking', async () => {
  const started = await api('workflow-run-again', { runId: survey.id, sessionId: survey.sessionId ?? workerSession() })
  const asked = (await api('state')).work.approvals.filter(entry => entry.tool === 'workflow').length
  const settled = await runUntil(run => run.id === started.id && run.status !== 'running')
  return { started, asked, settled, view: settled ? await runViewOf(settled) : null }
}, ({ started, asked, settled, view }) => {
  const row = state().workflow.runs.find(entry => entry.id === started?.id)
  return expect(started?.id !== undefined && started.id !== survey.id, `no new run: ${JSON.stringify(started)}`)
    ?? expect(asked === 0, 'the rerun asked for approval')
    ?? expect(settled?.status === 'completed' && shapeOf(view) === 'Read,done,2,2;Write,done,0,0', `the rerun did not complete: ${JSON.stringify(settled)}`)
    ?? expect(view.script === SURVEY_SCRIPT && JSON.stringify(view.args) === JSON.stringify(SURVEY.args), 'the rerun did not reuse the script and its input')
    ?? expect(row?.by === 'user', `index row ${JSON.stringify(row)}`)
})

const workflowFile = join(HOME, 'bot', 'workflows', 'smoke-survey.wf.js')
await step('a run is saved as a workflow file that runs again and goes away when removed', async () => {
  const saved = await api('workflow-run-save', { runId: survey.id, sessionId: survey.sessionId ?? workerSession(), name: 'Smoke survey', description: 'Read two notes' })
  const clash = await api('workflow-run-save', { runId: survey.id, sessionId: survey.sessionId ?? workerSession(), name: 'Smoke survey' })
  const listed = await api('workflow-definitions')
  const started = await api('workflow-run-again', { definitionId: 'smoke-survey', botId: worker().id, source: 'global' })
  const settled = await runUntil(run => run.id === started.id && run.status !== 'running')
  const file = existsSync(workflowFile) ? readFileSync(workflowFile, 'utf8') : null
  const removed = await api('workflow-definition-remove', { id: 'smoke-survey', source: 'global' })
  const gone = await api('workflow-definition-remove', { id: 'smoke-survey', source: 'global' }).then(() => 'removed', error => error.message)
  return { saved, clash, listed, settled, file, removed, gone, exists: existsSync(workflowFile) }
}, ({ saved, clash, listed, settled, file, removed, gone, exists }) => {
  const row = state().workflow.runs.find(entry => entry.id === settled?.id)
  return expect(saved?.saved === true && saved.definition?.id === 'smoke-survey', `save ${JSON.stringify(saved)}`)
    ?? expect(file?.startsWith('/* anbot-workflow') && file.includes('"name": "Smoke survey"') && file.includes(SURVEY_SCRIPT), `the file ${JSON.stringify(file?.slice(0, 80))}`)
    ?? expect(clash?.saved === false && clash?.exists === true, `a second save under the same name did not ask first: ${JSON.stringify(clash)}`)
    ?? expect(listed.some(item => item.id === 'smoke-survey' && item.name === 'Smoke survey'), 'the saved workflow is not listed')
    ?? expect(settled?.status === 'completed' && row?.definitionId === 'smoke-survey', `run from the file ${JSON.stringify(settled)}`)
    ?? expect(removed?.removed === true && gone !== 'removed' && exists === false, `remove ${JSON.stringify(removed)}, then ${gone}, exists ${exists}`)
})

// A mounted workflow run by name: the definition lives in the global folder, `workflow_run`
// resolves it from the mount, and the confirmation card carries the name, description,
// parameters, source and content hash.
const namedMeta = {
  name: 'smoke-named',
  description: 'Read two notes by name',
  whenToUse: 'When two notes need reading',
  budget: 50_000,
  phases: SURVEY.meta.phases,
  params: { topics: { type: 'array', required: true } },
}
const namedFile = join(HOME, 'bot', 'workflows', 'smoke-named.wf.js')
let namedMount
await step('a saved workflow is mounted on the professional Bot by name', async () => {
  mkdirSync(join(HOME, 'bot', 'workflows'), { recursive: true })
  writeFileSync(namedFile, `/* anbot-workflow\n${JSON.stringify(namedMeta, null, 2)}\n*/\n${SURVEY_SCRIPT}\n`)
  const definitions = await api('workflow-definitions', { botId: worker().id })
  const entry = definitions.find(item => item.name === 'smoke-named')
  namedMount = await api('workflow-mount', { botId: worker().id, name: 'smoke-named', mode: 'catalog' })
  return { definitions, entry, mount: namedMount, mounts: await api('workflow-mounts', { botId: worker().id }) }
}, ({ definitions, entry, mount, mounts }) => {
  return expect(entry?.source === 'global' && entry?.hash?.length === 64, `definition ${JSON.stringify(entry)}`)
    ?? expect(definitions.filter(item => item.name === 'smoke-named').length === 1, 'the name is listed once')
    ?? expect(mount?.source === 'global' && mount?.mode === 'catalog' && mount?.valid === true && mount?.hash === entry?.hash, `mount ${JSON.stringify(mount)}`)
    ?? expect(mounts.length === 1 && mounts[0].name === 'smoke-named' && mounts[0].hash === entry?.hash, `mounts ${JSON.stringify(mounts)}`)
})

await step('the professional Bot runs the mounted workflow by name after the user confirms', async () => {
  await handOver(`调用 workflow_run ${JSON.stringify({ name: 'smoke-named', args: { topics: ['alpha', 'beta'] } })}`)
  const approval = await awaitApproval('workflow_run')
  const rowsBefore = state().workflow?.runs ?? []
  if (!approval) return { approval }
  await api('approval-answer', { id: approval.id, choice: 'allow' })
  const run = await runUntil(entry => entry.name === 'smoke-named' && entry.status !== 'running')
  return { approval, rowsBefore, run, view: run ? await runViewOf(run) : null }
}, ({ approval, rowsBefore, run, view }, calls) => {
  const card = approval?.detail?.workflow
  const row = state().workflow?.runs.find(entry => entry.id === run?.id)
  return expect(approval?.tool === 'workflow_run' && approval?.reason.includes('smoke-named'), `approval ${JSON.stringify(approval)}`)
    ?? expect(card?.name === 'smoke-named' && card?.description === namedMeta.description && card?.source === 'global' && card?.hash === namedMount?.hash, `card ${JSON.stringify(card)}`)
    ?? expect(JSON.stringify(card?.args) === JSON.stringify({ topics: ['alpha', 'beta'] }) && card?.params?.topics?.required === true, `card parameters ${JSON.stringify(card?.args)}`)
    // The budget is on the definition, so the confirmation card and the run carry it.
    ?? expect(card?.budget === namedMeta.budget && row?.budget === namedMeta.budget && view?.budget === namedMeta.budget, `budget ${card?.budget} / ${row?.budget} / ${view?.budget}`)
    ?? expect(view?.used > 0 && view?.used === view?.tokens, `used ${view?.used} of ${view?.budget}, tokens ${view?.tokens}`)
    ?? expect(!rowsBefore.some(entry => entry.name === 'smoke-named'), 'a run was recorded before the user agreed')
    ?? expect(run?.status === 'completed', `the run did not complete: ${JSON.stringify(run)}`)
    ?? expect(shapeOf(view) === 'Read,done,2,2;Write,done,0,0', `phases ${shapeOf(view)}`)
    ?? expect(row?.definitionId === 'smoke-named' && row?.definitionSource === 'global' && row?.definitionHash === namedMount?.hash, `index row ${JSON.stringify(row)}`)
    ?? expect(JSON.stringify(row?.args) === JSON.stringify({ topics: ['alpha', 'beta'] }) && JSON.stringify(view?.args) === JSON.stringify(row?.args), `run input ${JSON.stringify(row?.args)}`)
    ?? expect(view?.definitionId === 'smoke-named' && view?.definitionHash === namedMount?.hash, 'the run view lost the definition')
    ?? expect(saidLine(calls, /工作流已经在后台跑了。/) && saidLine(calls, /工作流跑完了：completed。$/), 'the Bot did not report the start and the finish')
})

// The authoring skill and a product recipe: the Bot loads the guide, then a product recipe runs
// by name. A product recipe follows its Bot's professional preset (the roster mounts a preset's
// recipes when it makes the Bot), and the bench's Chief was made without one, so the recipe is
// a Bot of its own, made from that preset. It uses only the base engine hooks, so the mock's
// plain-text children drive it to completion.
const authoringSkill = join(ROOT, 'ds-bot', 'src', 'features', 'skills', 'host', 'skills', 'anbot-workflow-authoring', 'SKILL.md')
const authoringBytes = readFileSync(authoringSkill, 'utf8').length
await step('Chief loads the workflow authoring skill', async () => {
  const before = mockLog().length
  let entries = []
  await send(chief().id, '调用 skill {"name":"anbot-workflow-authoring"}')
  for (let deadline = Date.now() + 20_000; Date.now() < deadline; await sleep(300)) {
    entries = mockLog().slice(before)
    if (entries.length >= 2 && entries.some(entry => (entry.out ?? []).some(block => block.type === 'tool_use' && block.name === 'skill'))) break
  }
  const asked = entries.flatMap(entry => entry.out ?? []).some(block => block.type === 'tool_use' && block.name === 'skill' && block.input?.name === 'anbot-workflow-authoring')
  const grew = (entries.at(-1)?.tokens ?? 0) - (entries[0]?.tokens ?? 0)
  return { asked, grew, authoringBytes, entries }
}, ({ asked, grew, authoringBytes }) => {
  return expect(asked, 'the Bot did not ask for the authoring skill')
    ?? expect(grew >= Math.floor(authoringBytes / 6), `the skill body did not reach the model (grew ${grew} tokens for ${authoringBytes} bytes)`)
})

const recipeName = 'collect-merge-verify-sources'
const recipeArgs = { question: 'What changed in the docs?', sources: ['docs/a.md', 'docs/b.md'] }
const recipeBot = await api('create-bot', { name: 'Archivist', role: 'Librarian', instructions: 'Keep the documentation.', preset: 'docs-knowledge' })
let recipeMount
await step('a Bot made from a professional preset starts with that preset\'s product recipe in its catalog', async () => ({
  preset: recipeBot?.preset, mounts: await api('workflow-mounts', { botId: recipeBot.id }),
}), ({ preset, mounts }) => {
  return expect(preset === 'docs-knowledge', `the Bot's preset ${JSON.stringify(preset)}`)
    ?? expect(mounts.some(item => item.name === recipeName && item.preset === 'docs-knowledge' && item.valid === true), `the recipe is not among the Bot's mounts: ${JSON.stringify(mounts)}`)
})

await step('a product recipe from a professional preset is mounted in the catalog', async () => {
  recipeMount = await api('workflow-mount', { botId: recipeBot.id, name: recipeName, mode: 'catalog', source: 'product', preset: 'docs-knowledge' })
  return { mount: recipeMount, mounts: await api('workflow-mounts', { botId: recipeBot.id }) }
}, ({ mount, mounts }) => {
  return expect(mount?.source === 'product' && mount?.preset === 'docs-knowledge' && mount?.valid === true && mount?.mode === 'catalog', `recipe mount ${JSON.stringify(mount)}`)
    ?? expect(mounts.some(item => item.name === recipeName && item.preset === 'docs-knowledge'), 'the recipe is not in the Bot mounts')
})

await step('a Bot runs the product recipe of its preset by name and it completes', async () => {
  // Archivist is made from a professional preset and takes no user message: Chief,
  // a Main Bot, hands it the call, the same tool the user asked for.
  await send(chief().id, `转告 Archivist：调用 workflow_run ${JSON.stringify({ name: recipeName, args: recipeArgs })}`)
  const approval = await awaitApproval('workflow_run')
  if (!approval) return { approval }
  await api('approval-answer', { id: approval.id, choice: 'allow' })
  const run = await runUntil(entry => entry.name === recipeName && entry.status !== 'running', 60_000, recipeBot.id)
  return { approval, run, view: run ? await runViewOf(run, recipeBot.sessionId ?? recipeBot.id) : null }
}, ({ approval, run, view }, calls) => {
  const row = state().workflow?.runs.find(entry => entry.id === run?.id)
  const card = approval?.detail?.workflow
  const phases = 'Collect from each source,done,2,2;Merge the notes,done,1,1;Check each source,done,2,2;Report,done,0,0'
  return expect(approval?.tool === 'workflow_run' && approval?.reason.includes(recipeName), `approval ${JSON.stringify(approval)}`)
    ?? expect(card?.source === 'product' && card?.preset === 'docs-knowledge' && card?.hash === recipeMount?.hash, `card ${JSON.stringify(card)}`)
    ?? expect(card?.params?.question?.required === true && JSON.stringify(card?.args) === JSON.stringify(recipeArgs), `card parameters ${JSON.stringify(card)}`)
    ?? expect(run?.status === 'completed', `the recipe did not complete: ${JSON.stringify(run)}`)
    ?? expect(shapeOf(view) === phases, `phases ${shapeOf(view)}`)
    ?? expect(row?.definitionId === recipeName && row?.definitionSource === 'product' && row?.definitionPreset === 'docs-knowledge' && row?.definitionHash === recipeMount?.hash, `index row ${JSON.stringify(row)}`)
    ?? expect(saidLine(calls, /工作流已经在后台跑了。/) && saidLine(calls, /工作流跑完了：completed。$/), 'the Bot did not report the recipe start and finish')
})
await api('delete-bot', { id: recipeBot.id })

await step('a group chat is not offered workflow_run', () => send(capabilityRoom.id, `@Chief 调用 workflow_run ${JSON.stringify({ name: 'smoke-named' })}`), async (_value, calls) => {
  const called = calls.some(call => (call.out ?? []).some(block => block.type === 'tool_use' && block.name === 'workflow_run'))
  return expect(saidLine(calls, /The tool workflow_run is not in my tool list\./), 'no member said the tool is missing')
    ?? expect(!called, 'a member called workflow_run in a group')
    ?? expect((await api('state')).work.approvals.every(entry => entry.tool !== 'workflow_run'), 'a group round left a workflow_run approval')
})

await step('a group chat is not offered the workflow tool', () => send(capabilityRoom.id, workflowOrder('smoke-group', 'return 1', [{ title: 'Read' }], { run_in_background: true }).replace('调用', '@Chief 调用')), async (_value, calls) => {
  const called = calls.some(call => (call.out ?? []).some(block => block.type === 'tool_use' && block.name === 'workflow'))
  return expect(saidLine(calls, /The tool workflow is not in my tool list\./), 'no member said the tool is missing')
    ?? expect(!called, 'a member called workflow in a group')
    ?? expect((await api('state')).work.approvals.every(entry => entry.tool !== 'workflow'), 'a group round left a workflow approval')
})

// Scheduled workflows (#72): a task bound in Settings starts its workflow when DSH
// delivers the reminder, without a model turn or a confirmation card. A reminder DSH's
// own schedule tool makes has no binding; its turn is an ordinary reminder, and the host
// refuses a workflow the model starts there.
const scheduledMeta = {
  name: 'smoke-scheduled',
  description: 'Read two notes on a schedule',
  phases: SURVEY.meta.phases,
  params: { topics: { type: 'array', default: ['alpha'] } },
}
const scheduledFile = join(HOME, 'bot', 'workflows', 'smoke-scheduled.wf.js')
mkdirSync(join(HOME, 'bot', 'workflows'), { recursive: true })
writeFileSync(scheduledFile, `/* anbot-workflow\n${JSON.stringify(scheduledMeta, null, 2)}\n*/\n${SURVEY_SCRIPT}\n`)

let scheduledTaskId
await step('a scheduled task bound to a workflow starts it by itself', async () => {
  const at = new Date(Date.now() + 5000).toISOString()
  const made = await api('schedule-create', {
    target: worker().id, title: 'Scheduled survey', prompt: 'Start the scheduled survey',
    when: { kind: 'at', at },
    workflow: { name: 'smoke-scheduled', args: { topics: ['alpha', 'beta'] } },
  })
  const listed = made.tasks.find(task => task.title === 'Scheduled survey')
  scheduledTaskId = listed?.id
  const run = await runUntil(entry => entry.name === 'smoke-scheduled' && entry.status !== 'running', 90_000)
  const row = run === undefined ? undefined : state().workflow?.runs.find(entry => entry.id === run.id)
  // A one-time task ends with its delivery; its binding follows on the change DSH
  // publishes for that delivery.
  for (const deadline = Date.now() + 15_000; Date.now() < deadline && scheduledTaskId !== undefined && state().scheduleWorkflows?.[scheduledTaskId] !== undefined;) await sleep(300)
  const view = await api('schedules')
  // The Bot's report of the finished run is a turn of its own, which starts after the run's
  // record is closed: the calls are read once everything is quiet, as in every other step.
  return { listed, run, row, view, binding: scheduledTaskId === undefined ? undefined : state().scheduleWorkflows?.[scheduledTaskId] }
}, ({ listed, run, row, view, binding }, calls) => {
  // The bound workflow starts by itself: the Bot's own Session holds no model turn
  // before the run starts.
  const early = calls.filter(call => call.session === (listed?.target?.sessionId ?? workerSession()) && Date.parse(call.t) < (row?.at ?? 0))
  const shown = view.tasks.find(task => task.id === scheduledTaskId)
  return expect(listed?.workflow?.name === 'smoke-scheduled' && JSON.stringify(listed.workflow.args) === JSON.stringify({ topics: ['alpha', 'beta'] }), `the list lost the workflow: ${JSON.stringify(listed)}`)
    ?? expect(run?.status === 'completed', `the scheduled run did not complete: ${JSON.stringify(run)}`)
    ?? expect(row?.by === 'user' && row?.definitionId === 'smoke-scheduled' && row?.definitionSource === 'global' && row?.definitionHash?.length === 64, `the run record ${JSON.stringify(row)}`)
    ?? expect(early.length === 0, `the Bot ran ${early.length} model turn(s) before the run started`)
    ?? expect(!(state().work?.approvals ?? []).some(entry => entry.tool === 'workflow' || entry.tool === 'workflow_run'), 'a start waited for a confirmation card')
    ?? expect(binding === undefined && shown?.workflow === undefined, 'the ended task still carries its binding')
    ?? expect(saidLine(calls, /工作流跑完了：completed。$/), 'the Bot did not report the finished run')
})

await step('a scheduled reminder’s turn cannot start a workflow from the model', async () => {
  // A Main Bot is the only tier with a chat Session a reminder can reach. It works
  // directly by default (D-238), so its reminder turn is offered the workflow tools and
  // the model tries one; the host refuses a start that comes from a reminder, and the
  // Bot says so. Only a task bound to a workflow starts it, by itself (the step above).
  const at = new Date(Date.now() + 5000).toISOString()
  const made = await api('schedule-create', {
    target: chief().id, title: 'Scheduled refusal', prompt: workflowOrder('smoke-scheduled-denied', 'return 1', [{ title: 'Read' }], { run_in_background: true }),
    when: { kind: 'at', at },
  })
  const mark = mockLog().length
  const deadline = Date.now() + 90_000
  let refused = false
  while (Date.now() < deadline && !refused) {
    refused = mockLog().slice(mark).some(call => (call.out ?? []).some(block => block.type === 'text' && /A scheduled reminder cannot start a workflow\./.test(block.text)))
    if (!refused) await sleep(300)
  }
  return { made, refused }
}, ({ refused }, calls) => {
  const runs = state().workflow?.runs ?? []
  return expect(refused, 'the scheduled reminder did not reach the Bot')
    ?? expect(!runs.some(entry => entry.name === 'smoke-scheduled-denied'), 'a refused start left a run')
    ?? expect((state().work?.approvals ?? []).every(entry => entry.tool !== 'workflow'), 'a refused start left an approval')
    ?? expect(saidLine(calls, /A scheduled reminder cannot start a workflow\./), 'the Bot did not report the refusal')
})

// Intent reader (#113): ordinary chat is recorded as one line and makes no card; a task
// makes a card with the six fields, and the work delegated from that turn carries it.
// A correction wins over the card's first words, and the daily cap stops the call.
let intentCard
const recentIntent = (before) => Object.values(state().intents ?? {})
  .filter(intent => !before.has(intent.id))
  .sort((a, b) => (b.at ?? 0) - (a.at ?? 0))[0]
const workWithIntent = intentId => [...Object.values(state().works ?? {}), ...Object.values(state().closedWorks ?? {})]
  .find(work => work?.intent?.id === intentId)
await step('intent reader: ordinary chat records one line, not a card', async () => {
  // The earlier smoke steps have left their own reads; give this block room before
  // it tests the cap on purpose.
  await api('intent-set', { on: true, tokensPerDay: 100_000 })
  const before = new Set(Object.keys(state().intents ?? {}))
  await send(chief().id, '你好呀，今天心情不错')
  let fresh
  for (const deadline = Date.now() + STEP_TIMEOUT_MS; Date.now() < deadline && fresh === undefined; await sleep(200)) {
    fresh = recentIntent(before)
  }
  const chat = await api('chat', { botId: chief().id })
  return { fresh, cards: chat.items.filter(item => item.kind === 'intent' && !before.has(item.id)) }
}, ({ fresh, cards }) => expect(fresh?.kind === 'chat', `the record is ${fresh?.kind ?? 'missing'}`)
  ?? expect(cards.length === 0, `a card appeared for chat (${cards.length})`))

await step('intent reader: a task makes a card with six fields and its work carries it', async () => {
  const before = new Set(Object.keys(state().intents ?? {}))
  await send(chief().id, '转告 Writer：慢慢做 3，把这周进度整理成一页')
  let found
  for (const deadline = Date.now() + STEP_TIMEOUT_MS; Date.now() < deadline && found === undefined; await sleep(200)) {
    const intent = recentIntent(before)
    if (intent?.kind !== 'task') continue
    const chat = await api('chat', { botId: chief().id })
    const card = chat.items.findLast(item => item.kind === 'intent' && item.id === intent.id)
    const work = workWithIntent(intent.id)
    if (card !== undefined && work !== undefined) found = { intent, card, work }
  }
  intentCard = found?.intent
  return found ?? {}
}, ({ intent, card, work }) => expect(intent?.kind === 'task' && card !== undefined, 'no task card')
  ?? expect(typeof intent.wants === 'string' && intent.wants !== '' && typeof intent.object === 'string', 'the card has no wants or object')
  ?? expect(Array.isArray(intent.constraints) && Array.isArray(intent.missing) && Array.isArray(intent.risks) && Array.isArray(card.constraints) && Array.isArray(card.missing) && Array.isArray(card.risks), 'the card lists are missing')
  ?? expect(intent.lead !== null && state().mainBotIds.includes(intent.lead.botId), `the lead is not a Main Bot: ${JSON.stringify(intent.lead)}`)
  ?? expect(intent.tokens > 0, `the card counted ${intent.tokens} tokens`)
  ?? expect(work?.intent?.id === intent.id && work.intent.wants === intent.wants && work.intent.lead.botId === intent.lead.botId, 'the work does not carry the card'))

await step('intent reader: a correction wins on the card and on the work', async () => {
  const id = intentCard.id
  const text = '不是本周，是下周；做成一页表格'
  const answer = await api('intent-correct', { intentId: id, text })
  const work = workWithIntent(id)
  // The chat comes in pages, newest first: once enough messages follow the card it sits on an
  // earlier page, so the pages are turned until it is found.
  let card
  let cursor
  for (let pages = 0; card === undefined && pages < 20; pages++) {
    const page = await api('chat', { botId: chief().id, cursor })
    card = page.items.findLast(item => item.kind === 'intent' && item.id === id)
    cursor = page.cursor
    if (cursor === null || cursor === undefined) break
  }
  return { answer, work, card, text }
}, ({ answer, work, card, text }) => expect(answer.intent.corrected === true && answer.intent.corrections.includes(text), 'the correction was not kept on the intent')
  ?? expect(work?.intent?.corrected === true && work.intent.corrections.includes(text), 'the work did not take the correction')
  ?? expect(card?.corrected === true && card.corrections.includes(text), 'the card does not show the correction'))

await step('intent reader: the daily cap stops the call', async () => {
  await api('intent-set', { on: true, tokensPerDay: 1 })
  const before = new Set(Object.keys(state().intents ?? {}))
  const mark = mockLog().length
  await send(chief().id, '转告 Writer：把这周的进度整理成一页')
  const deadline = Date.now() + STEP_TIMEOUT_MS
  while (Date.now() < deadline && mockLog().length === mark) await sleep(200)
  return { fresh: recentIntent(before), capped: state().intent.tokensPerDay }
}, ({ fresh, capped }) => expect(capped === 1, `the limit is ${capped}`)
  ?? expect(fresh === undefined, 'the reader ran after its limit'))

await step('intent reader: turned off, it does not run', async () => {
  await api('intent-set', { on: false })
  const before = new Set(Object.keys(state().intents ?? {}))
  const mark = mockLog().length
  await send(chief().id, '你好呀，今天心情不错')
  const deadline = Date.now() + STEP_TIMEOUT_MS
  while (Date.now() < deadline && mockLog().length === mark) await sleep(200)
  return { fresh: recentIntent(before), on: state().intent.on }
}, ({ fresh, on }) => expect(on === false, 'the switch is not off')
  ?? expect(fresh === undefined, 'the reader ran while off'))

// #112: a lead goes through its six steps on the real bench. The mock scripts one
// tool call per message; the Goal, the work order, the watch fact and the report are
// the host's own records, so the acceptance is derived from them, not asserted from
// a flag. The professional Bot Scout is given to Lead at creation.
let leadId
let scoutId
await step('the user makes Lead a lead and gives it Scout', async () => {
  // Writer took the user's lines earlier; it goes back to a professional Bot before
  // the lead's acceptance, which counts no new Main Bot.
  await api('set-main', { id: botNamed('Writer').id, main: false })
  const lead = await api('create-bot', { name: 'Lead', role: '负责人', instructions: 'Lead the release line.' })
  leadId = lead.id
  await api('set-main', { id: lead.id, main: true })
  const scout = await api('create-bot', { name: 'Scout', role: '检查', instructions: 'Check release lists.', managers: [lead.id] })
  scoutId = scout.id
  return { lead: lead.id, scout: scout.id }
}, async ({ lead, scout }) => {
  const current = state()
  const view = await api('state')
  const acceptance = await api('lead-acceptance', { botId: lead })
  const leadRow = view.bots.find(item => item.id === lead)
  return expect(current.mainBotIds.length === 2 && current.mainBotIds[1] === lead, `Main Bots ${current.mainBotIds.length}`)
    ?? expect(current.bots[scout]?.managers?.[0] === lead, 'Scout is not managed by Lead')
    // A lead without a shortlist stays without one: a shortlist hides every profile
    // skill it does not name. The leading skill reaches the lead through its provider.
    ?? expect(current.bots[lead].skillShortlist === undefined, 'a shortlist was made for Lead')
    ?? expect(current.bots[scout].skillShortlist === undefined, 'Scout has a shortlist')
    ?? expect(leadRow?.leadAccepted === false, 'an empty lead already reads as accepted')
    ?? expect(acceptance.accepted === false && acceptance.missing.length === 6, `acceptance ${JSON.stringify(acceptance).slice(0, 120)}`)
})

const leadChat = () => botNamed('Lead').sessionId ?? botNamed('Lead').id
// The leading skill is the lead's: its provider answers a lead's Session and nobody else's.
await step('Lead sees the leading skill', () => send(leadChat(), '查能力 anbot-leading'), (_value, calls) => {
  const report = reportOf(calls, 'Lead')
  return expect(/技能 anbot-leading（/.test(report ?? ''), `Lead reported ${report}`)
})
// Scout is a professional Bot and takes no user message (ADR-018): Lead hands it the
// capability check, and the mock answers it from Scout's own tools.
await step('Scout does not see the leading skill', () => send(leadChat(), '转告 Scout: 查能力 anbot-leading'), (_value, calls) => {
  const report = reportOf(calls, 'Scout')
  return expect(report?.endsWith(seesNothing) === true, `Scout reported ${report}`)
})
await step('lead step 1: takes the goal and drafts it', () => send(leadChat(), '负责人六步 1'), (_value, calls) => {
  const own = state().bots[leadId].goal
  return expect(own?.status === 'drafting' && own.title === '发布检查', `goal ${JSON.stringify(own).slice(0, 100)}`)
    ?? expect(calls.some(call => call.out?.some(block => block.type === 'tool_use' && block.name === 'lead_goal')), 'the lead did not call lead_goal')
})
await step('lead step 2: writes a two-stage own Goal', () => send(leadChat(), '负责人六步 2'), () => {
  const own = state().bots[leadId].goal
  return expect(own?.status === 'active', `goal ${own?.status}`)
    ?? expect(own.stages.length === 2, `stages ${own.stages?.length}`)
    ?? expect(own.stages.every(stage => stage.tasks.length > 0 && stage.tasks.every(task => task.botId === scoutId)), 'a stage has no task for Scout')
})
await step('lead step 3: assigns the task with a work order', () => send(leadChat(), '负责人六步 3'), () => {
  const current = state()
  // The capability check is a work to Scout too; the Goal's task order is the one with
  // a `goalTask`.
  const tickets = [...Object.values(current.works ?? {}), ...Object.values(current.closedWorks ?? {})]
    .filter(work => work.from === leadId && work.to === scoutId)
  const ticket = tickets.find(work => work.goalTask?.taskId?.startsWith('goal:') === true)
  return expect(ticket !== undefined, 'no work order to Scout')
    ?? expect(ticket.goalTask?.taskId?.startsWith('goal:') === true, `work has no goal task: ${JSON.stringify(ticket.goalTask)}`)
})
await step('lead step 4: reads the Goal ledger', () => send(leadChat(), '负责人六步 4'), () => {
  const own = state().bots[leadId].goal
  return expect(own?.events?.some(event => event.kind === 'watch' && event.by === leadId), 'no watch fact on the goal')
})
await step('lead step 5: passes a stage with evidence', () => send(leadChat(), '负责人六步 5'), () => {
  const own = state().bots[leadId].goal
  const stage = own?.stages?.[0]
  return expect(stage?.status === 'passed', `stage ${stage?.status}`)
    ?? expect(typeof stage.evidence === 'string' && stage.evidence.length > 0, 'the stage passed without evidence')
})
await step('lead step 6: reports to Anbot', () => send(leadChat(), '负责人六步 6'), () => {
  const current = state()
  const works = Object.values(current.works ?? {})
  const closed = Object.values(current.closedWorks ?? {})
  const chiefId = current.mainBotIds[0]
  return expect([...works, ...closed].some(work => work.from === leadId && work.to === chiefId), 'no report work order to Chief')
})
await step('lead acceptance: six facts, accepted, and no new Main Bot', async () => {
  const acceptance = await api('lead-acceptance', { botId: leadId })
  const view = await api('state')
  return { acceptance, current: state(), leadRow: view.bots.find(item => item.id === leadId) }
}, ({ acceptance, current, leadRow }) => {
  const items = acceptance.items ?? {}
  return expect(acceptance.accepted === true, `not accepted: ${acceptance.missing?.join(', ')}`)
    ?? expect(['takeGoal', 'split', 'assign', 'watch', 'review', 'report'].every(name => items[name]?.met === true && items[name].evidence.length > 0), `items ${JSON.stringify(items).slice(0, 200)}`)
    ?? expect(leadRow?.leadAccepted === true, 'the roster does not carry leadAccepted')
    ?? expect(current.mainBotIds.length === 2 && current.mainBotIds.includes(leadId) && !current.mainBotIds.includes(scoutId), `Main Bots ${current.mainBotIds.join(', ')}`)
})

// The advisor (#111): off by default, one look at the end of a turn, the opinion it
// leaves in the session, and the daily limit that stops the next look. The look runs
// outside the agent loop, so the opinion lands after the turn is over.
const ADVISOR_RECORD = 'plugin:anbot/advisor-opinion'
// The opinions the host indexed, read from the saved team: one entry per look, saved
// before the session record, so a look that reached the host is on disk.
const advisorOpinions = () => Object.values(state().advisorOpinions ?? {}).filter(opinion => opinion.botId === chief().id)
// Wait for that index to hold an opinion: the look is asked after the turn ends.
async function waitForOpinions(count, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const opinions = advisorOpinions()
    if (opinions.length >= count || Date.now() > deadline) return opinions
    await sleep(300)
  }
}
// One session's events, page by page: the opinion record sits at the end of a long chat.
async function sessionEvents(sessionId) {
  const events = []
  let cursor
  for (let page = 0; page < 20; page += 1) {
    const read = await api('session-events', { sessionId, ...(cursor === undefined ? {} : { cursor }) })
    events.push(...(read.events ?? []))
    if (read.hasMore !== true) break
    cursor = read.cursor
  }
  return events
}
// The record each opinion left in the session it names: the opinion id is the same on both sides.
async function opinionRecords(opinions) {
  const found = []
  for (const opinion of opinions) {
    let events = []
    try { events = await sessionEvents(opinion.sessionId) } catch { events = [] }
    found.push(events.find(event => event.type === ADVISOR_RECORD && event.data?.id === opinion.id))
  }
  return found
}
// The advisor's own model call: one mock request whose prompt names the trigger.
const advisorAsks = from => mockLog().slice(from).filter(call => String(call.last ?? '').includes('Trigger: turnEnd')).length

await step('the advisor is off by default', () => api('advisor-config', { botId: chief().id }), (config) => {
  return expect(config.config.on === false && config.target === null && config.effective === false, `advisor was ${JSON.stringify(config)}`)
    ?? expect(state().bots[chief().id]?.advisor?.on !== true, 'the Bot record carries an advisor layer that is on')
})

await step('the user turns on the advisor and picks a model', () => api('advisor-set', {
  botId: chief().id, on: true, target: { kind: 'model', id: models.at(-1).ref },
  triggers: { plan: false, stage: false, turnEnd: true, failure: false, manual: true },
  scope: 'digest', delivery: 'show', limits: { perTurn: 1, tokensPerDay: 100_000 },
}), (config) => {
  return expect(config.config.on === true && config.target?.id === models.at(-1).ref && config.effective === true, `advisor was ${JSON.stringify(config)}`)
    ?? expect(state().bots[chief().id]?.advisor?.on === true, 'the advisor record was not saved on the Bot')
})

await step('a turn end asks the advisor and records the opinion in the session it looked at', async () => {
  const before = mockLog().length
  await send(chief().id, '顾问看一眼')
  await settle()
  const opinions = await waitForOpinions(1)
  const usage = await api('advisor-usage', { botId: chief().id })
  const records = await opinionRecords(opinions)
  return { usage, opinions, records, asks: advisorAsks(before) }
}, ({ usage, opinions, records, asks }) => {
  return expect(asks >= 1, `the advisor was asked ${asks} times`)
    ?? expect(usage.reviews === asks && usage.tokens > 0, `usage was ${JSON.stringify(usage)} for ${asks} asks`)
    ?? expect(opinions.length === asks, `${opinions.length} opinions for ${asks} asks`)
    ?? expect(opinions.every(opinion => opinion.trigger === 'turnEnd' && opinion.advisor?.kind === 'model' && opinion.advisor?.id === models.at(-1).ref), `opinion ${JSON.stringify(opinions[0])}`)
    ?? expect(opinions.every(opinion => opinion.items?.length === 2 && opinion.items.every(item => ['must', 'suggest', 'optional'].includes(item.level) && item.reason !== '')), `the opinion items are ${JSON.stringify(opinions[0]?.items)}`)
    ?? expect(records.length === opinions.length && records.every(record => record !== undefined), `the sessions hold ${records.filter(Boolean).length} of ${opinions.length} opinion records`)
    ?? expect(new Set(opinions.map(opinion => `${opinion.sessionId}:${opinion.turn}`)).size === opinions.length, 'the same (session, turn) was looked at twice')
})

await step('the daily limit stops the next look', async () => {
  const before = await api('advisor-usage', { botId: chief().id })
  const beforeOpinions = advisorOpinions().length
  await api('advisor-set', { botId: chief().id, limits: { tokensPerDay: before.tokens } })
  const from = mockLog().length
  await send(chief().id, '再问一次顾问')
  await settle()
  const after = await api('advisor-usage', { botId: chief().id })
  const opinions = advisorOpinions()
  const manual = await api('advisor-review', { botId: chief().id })
  return { before, after, beforeOpinions, opinions, asks: advisorAsks(from), manual }
}, ({ before, after, beforeOpinions, opinions, asks, manual }) => {
  return expect(after.exhausted === true && after.tokens === before.tokens && after.reviews === before.reviews, `usage moved to ${JSON.stringify(after)}`)
    ?? expect(asks === 0, `the advisor was asked ${asks} more times`)
    ?? expect(opinions.length === beforeOpinions, `there are ${opinions.length} opinions, were ${beforeOpinions}`)
    ?? expect(manual.reviewed === false && manual.reason === 'quota', `the manual review answered ${JSON.stringify(manual)}`)
})

if (outFile) writeFileSync(outFile, `${JSON.stringify(transcript, null, 2)}\n`)
console.log(failures.length === 0 ? `\nsmoke: all ${transcript.length} steps passed` : `\nsmoke: ${failures.length} failed\n${failures.join('\n')}`)
process.exit(failures.length === 0 ? 0 : 1)
