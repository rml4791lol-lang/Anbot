import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { manualDirectory } from '../src/features/skills/host/manual-skills.js'
import { install } from '../src/host/prompt.js'
import { TEAM_TOOLS } from '../src/host/constants.js'
import { leadMayCall } from '../src/features/lead/host/lead-execution.js'
import { fakeContext } from './fake-ctx.js'
import { install as installBuiltinPacks, BUILTIN_PACKS } from '../src/features/skills/host/builtin-packs.js'
import { LAYERED_CARDS } from '../dev/layered-cards.mjs'

function start({ state = { mainBotIds: ['lead'] }, executes = false } = {}) {
  const ctx = fakeContext()
  const bots = new Map([
    ['main', { name: 'Chief' }],
    ['worker', { name: 'Dev', instructions: 'Check files.' }],
  ])
  install({
    ctx,
    state,
    selfOf: id => id === 'group-worker' ? 'worker' : id,
    botOf: id => bots.get(id),
    roomOf: id => id === 'room' ? {} : undefined,
    isMain: id => id === 'main',
    featureEnabledFor: (botId, id) => executes && id === 'anbot:lead-executes',
  })
  const prompt = id => [
    ctx.sections.get('bot-team-rules').text({ agent: { id } }),
    ctx.sections.get('bot-identity').text({ agent: { id } }),
  ].filter(Boolean).join('\n\n')
  return { ctx, prompt }
}

const SECTION_TITLES = [
  '### 1. Identity and scope',
  '### 2. Work loop',
  '### 3. Evidence',
  '### 4. Stop rules',
  '### 5. Delivery',
  '### 6. Collaboration',
  '### 7. Memory',
  '### 8. Failure handling',
]

// 30 team rules and 19 Main Bot rules; a rendered prompt repeats no rule.
const RULE_COUNTS = { main: 49, worker: 30 }

test('Bots get the eight rule sections in order, with every rule exactly once', (t) => {
  const { ctx, prompt } = start()
  t.after(() => ctx.dispose())
  const rules = [
    '- Only for a direct user request in your own chat that needs several steps: make your first tool call in the same response as your text. When the work will take more than a minute or two, open with one short sentence of what you are about to do; when that sentence would only repeat the request or the first command, start with the tool call instead. On long tasks, give brief factual updates only at meaningful milestones, then keep working. Never end with a promise in place of the work.',
    '- Do not narrate tool mechanics or system notices to the user: exit codes, "no output", "saved", a handoff note, a context or memory injection, a checkpoint, or the label you were given. That is plumbing. Report the result the user can act on, or nothing.',
    '- For "[Work …]" or "[Reply from …]" messages, do not write plans or progress updates: use tools silently, then reply with the answer (or [PASS] when a completed work needs nothing told to the user). Simple answers do not need progress messages.',
    '- Before you act on a task, check the skills you were given: if one of them is for this task, call `skill` with its exact name first and then follow what it says. If none of them is, do the work the ordinary way.',
    '- In a group chat, the group sees what you write while you work, not only your final reply. For work that takes more than a quick look, start with one short sentence on what you will do, in the same response as your first tool call. After that, write only when you find something the group should know or finish a part of the work, in a sentence or two, not at every step. End with the result. Simple answers need no updates.',
  ]
  for (const id of ['main', 'worker']) {
    const text = prompt(id)
    const lines = text.split('\n')
    for (const rule of rules) {
      assert.ok(lines.includes(rule))
      assert.equal(text.split(rule).length - 1, 1)
    }
    for (const title of SECTION_TITLES) {
      assert.equal(lines.filter(line => line === title).length, 1)
    }
    const positions = SECTION_TITLES.map(title => lines.indexOf(title))
    assert.deepEqual(positions, [...positions].sort((a, b) => a - b))
    const bullets = lines.filter(line => line.startsWith('- '))
    assert.equal(bullets.length, RULE_COUNTS[id])
    assert.equal(new Set(bullets).size, bullets.length)
  }
  assert.equal(prompt('group-worker'), prompt('worker'))
})

// #009: the rule has to be a trigger and an action a weaker model follows: when to
// look, which name to call, and what to do when nothing fits.
test('Bots are told how to load a skill, once, in the shared prefix', (t) => {
  const { ctx, prompt } = start()
  t.after(() => ctx.dispose())
  for (const id of ['main', 'worker']) {
    const rule = prompt(id).split('\n').filter(line => line.startsWith('- Before you act on a task, check the skills you were given'))
    assert.equal(rule.length, 1)
    assert.match(rule[0], /call `skill` with its exact name first/)
    assert.match(rule[0], /follow what it says/)
    assert.match(rule[0], /If none of them is, do the work the ordinary way/)
  }
  assert.equal(prompt('group-worker'), prompt('worker'))
})

// 公开#1499: a Bot that is handed a saved path and finds `read` closed to a PDF has to know where to go next.
test('Bots are told how to open a PDF the user attached, once, in the shared prefix', (t) => {
  const { ctx, prompt } = start()
  t.after(() => ctx.dispose())
  for (const id of ['main', 'worker']) {
    const rule = prompt(id).split('\n').filter(line => line.startsWith('- A file the user attaches reaches you as a saved path'))
    assert.equal(rule.length, 1)
    assert.match(rule[0], /read tool opens text files only/)
    assert.match(rule[0], /scanned or not/)
    assert.match(rule[0], /office skill/)
    assert.match(rule[0], /office_render/)
    assert.match(rule[0], /never answer only that the file cannot be read/)
  }
  assert.equal(prompt('group-worker'), prompt('worker'))
})

// L1: a note that repeats a question the conversation already answered is not fresh work.
test('Bots are told not to redo a question this conversation already answered, once, in the shared prefix', (t) => {
  const { ctx, prompt } = start()
  t.after(() => ctx.dispose())
  for (const id of ['main', 'worker']) {
    const rule = prompt(id).split('\n').filter(line => line.startsWith('- A note or a message that repeats a question'))
    assert.equal(rule.length, 1)
    assert.match(rule[0], /this conversation already answered/)
    assert.match(rule[0], /same sender, same question/)
    assert.match(rule[0], /is not new work/)
    assert.match(rule[0], /points back to the earlier conclusion/)
    assert.match(rule[0], /genuinely still open/)
  }
  assert.equal(prompt('group-worker'), prompt('worker'))
})

// #162: a reply speaks first, then its data goes in one layered card. The rule says when
// and how; the manual has the three shapes.
test('Bots are told to put the data of a reply in one layered card, once, under Delivery', (t) => {
  const { ctx, prompt } = start()
  t.after(() => ctx.dispose())
  for (const id of ['main', 'worker']) {
    const lines = prompt(id).split('\n')
    const rule = lines.filter(line => line.startsWith('- Data in a reply'))
    assert.equal(rule.length, 1)
    assert.match(rule[0], /one or two plain sentences/)
    assert.match(rule[0], /```dsh-ui fence in the same message/)
    assert.match(rule[0], /not as a render_ui call/)
    assert.match(rule[0], /first layer/)
    assert.match(rule[0], /one layer down/)
    assert.match(rule[0], /No data, no card/)
    assert.match(rule[0], /instead of show_view/)
    assert.match(rule[0], /ask_user/)
    assert.ok(rule[0].includes(JSON.stringify(join(manualDirectory(), 'references', 'replies.md'))))
    assert.ok(lines.indexOf('### 5. Delivery') < lines.indexOf(rule[0]) && lines.indexOf(rule[0]) < lines.indexOf('### 6. Collaboration'), id)
  }
  assert.equal(prompt('group-worker'), prompt('worker'))
})

// A card's shape: every key and every list length, and the fields that pick a component or its look.
const shape = (value) => (Array.isArray(value) ? value.map(shape)
  : value !== null && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, ['type', 'kind', 'size', 'mode', 'mono', 'cols'].includes(key) ? value[key] : shape(value[key])]))
    : typeof value)

test('the manual carries the three card shapes as fixed fences, each with the shape of the prototype', () => {
  const reference = readFileSync(join(manualDirectory(), 'references', 'replies.md'), 'utf8')
  // Either line ending: a checkout on Windows may write the manual with CRLF.
  const fences = [...reference.matchAll(/```dsh-ui\r?\n([\s\S]*?)\r?\n```/g)].map(match => JSON.parse(match[1]))
  assert.deepEqual(fences.map(shape), [LAYERED_CARDS.work, LAYERED_CARDS.numbers, LAYERED_CARDS.decision].map(card => shape(card.spec)))
  // The rule of the prompt, in the manual's words, with the way a card reads where nothing draws it.
  assert.match(reference, /No data, no card/)
  assert.match(reference, /one or two plain sentences/)
  assert.match(reference, /read as the same content in text/)
  const skill = readFileSync(join(manualDirectory(), 'SKILL.md'), 'utf8')
  assert.match(skill, /\]\(references\/replies\.md\)/)
})

test('every Bot can read the manual directly when no skill loader is available', (t) => {
  const { ctx, prompt } = start()
  t.after(() => ctx.dispose())
  for (const id of ['main', 'worker', 'group-worker']) {
    assert.ok(prompt(id).includes(JSON.stringify(join(manualDirectory(), 'SKILL.md'))))
    assert.match(prompt(id), /if you have no skill loader, use your read tool/)
    assert.match(prompt(id), /linked references directly/)
  }
})

test('the overview rule follows the manual rule in the shared team prefix', (t) => {
  const { ctx, prompt } = start()
  t.after(() => ctx.dispose())
  for (const id of ['main', 'worker']) {
    const lines = prompt(id).split('\n')
    const manual = lines.findIndex(line => line.startsWith('- Load the anbot-manual skill'))
    const overview = lines.findIndex(line => line.includes('load the anbot-overview skill first'))
    assert.equal(manual >= 0, true, id)
    assert.equal(overview, manual + 1, id)
    assert.match(lines[overview], /taking on a new goal/)
  }
  assert.equal(prompt('group-worker'), prompt('worker'))
})

test('the group relay and non-Bot sessions do not get progress instructions', (t) => {
  const { ctx, prompt } = start()
  t.after(() => ctx.dispose())
  assert.match(prompt('room'), /end your turn with an empty reply/)
  assert.doesNotMatch(prompt('room'), /progress|milestone/)
  assert.equal(prompt('outside'), '')
})

test('only Main Bot gets the anbot-maintenance and anbot-plugin-dev rules while worker and group-worker stay unchanged', (t) => {
  const lead = start()
  const anbot = start({ state: { mainBotIds: ['main'] } })
  t.after(() => { lead.ctx.dispose(); anbot.ctx.dispose() })
  const leadText = lead.prompt('main')
  const anbotText = anbot.prompt('main')
  assert.match(leadText, /When Anbot asks you to inspect, diagnose, update, back up, migrate, or repair Anbot itself/)
  assert.match(leadText, /delegate_work the repair to a professional Bot/)
  assert.match(leadText, /Report the result to Anbot/)
  assert.match(anbotText, /hand the repair to the 负责人 for that domain/)
  assert.match(anbotText, /Tell the user only the result they report back/)
  assert.equal(leadText.split('anbot-maintenance').length - 1, 1)
  assert.equal(anbotText.split('anbot-plugin-dev').length - 1, 1)
  const worker = lead.prompt('worker')
  assert.doesNotMatch(worker, /anbot-maintenance/)
  assert.doesNotMatch(worker, /anbot-plugin-dev/)
  assert.equal(lead.prompt('group-worker'), worker)
})

// The owner's naming rule: every new Bot gets a plain profession name, not a pun.
test('only Main Bot is told how to name a new Bot and when to ask before creating one', (t) => {
  const { ctx, prompt } = start()
  t.after(() => ctx.dispose())
  const main = prompt('main')
  const naming = main.split('\n').filter(line => line.startsWith('- When you name a new Bot'))
  assert.equal(naming.length, 1)
  assert.match(naming[0], /plain profession or role name/)
  assert.match(naming[0], /two to five Chinese characters/)
  assert.match(naming[0], /no puns, jokes or English code names/)
  const create = main.split('\n').filter(line => line.startsWith('- Before you create a Bot'))
  assert.equal(create.length, 1)
  assert.match(create[0], /list_bots/)
  assert.match(create[0], /list_professional_bots/)
  assert.match(create[0], /ask_user/)
  assert.doesNotMatch(prompt('worker'), /name a new Bot/)
})

test('a Bot that is unsure offers tap-to-answer buttons, and a dispatched task is reported only after it is checked', (t) => {
  const { ctx, prompt } = start()
  t.after(() => ctx.dispose())
  for (const id of ['main', 'worker']) {
    const text = prompt(id)
    assert.match(text, /When you are unsure which of a few options the user wants, call ask_user/)
    assert.match(text, /Do not ask them to type the choice/)
    assert.match(text, /It's running — I'll report back after it's checked/)
    assert.match(text, /report back only after the work has been checked/)
    assert.match(text, /An unchecked claim of done is not a report/)
  }
  assert.match(prompt('main'), /Report the outcome only after it has been checked/)
  assert.match(prompt('main'), /You do not execute the work/)
  assert.match(prompt('main'), /delegate_work it to a professional Bot/)
  assert.match(prompt('main'), /When the user speaks to you in this chat, answer them/)
  assert.match(prompt('main'), /report that result back to Anbot/)
  assert.doesNotMatch(prompt('worker'), /You do not execute the work/)
})

test('switched to work directly, Anbot may do the work and specialist work still goes to a 负责人', (t) => {
  const state = { mainBotIds: ['main'] }
  const off = start({ state })
  const on = start({ state, executes: true })
  t.after(() => { off.ctx.dispose(); on.ctx.dispose() })
  const offText = off.prompt('main')
  const onText = on.prompt('main')
  assert.match(offText, /You do not do the work/)
  assert.match(offText, /You do not execute the work/)
  assert.doesNotMatch(onText, /You do not do the work/)
  assert.doesNotMatch(onText, /You do not execute the work/)
  assert.match(onText, /You may do the work yourself/)
  assert.match(onText, /read and write files, run commands, search, browse, or start a background task/)
  assert.match(onText, /specialist work still goes to the 负责人/)
  assert.match(onText, /repair the code yourself/)
  assert.match(onText, /do the build yourself/)
  // The switch changes no shared rule and no other Bot's prompt.
  assert.equal(off.prompt('worker'), on.prompt('worker'))
  const bullets = onText.split('\n').filter(line => line.startsWith('- '))
  assert.equal(bullets.length, RULE_COUNTS.main)
  assert.equal(new Set(bullets).size, bullets.length)
})

test('switched to work directly, a 负责人 still reports to Anbot and hands specialist work on', (t) => {
  const on = start({ state: { mainBotIds: ['lead'] }, executes: true })
  t.after(() => on.ctx.dispose())
  const text = on.prompt('main')
  assert.match(text, /You may do the work yourself/)
  assert.match(text, /specialist work still goes to the professional Bot for that domain/)
  assert.match(text, /report the result back to Anbot, not the user/)
  assert.doesNotMatch(text, /You do not do the work/)
  assert.doesNotMatch(text, /Do not edit the files yourself/)
  assert.match(text, /repair the code yourself/)
})

test('Anbot tells the user only the result, and a 负责人 reports back to Anbot', (t) => {
  const lead = start()
  const anbot = start({ state: { mainBotIds: ['main'] } })
  t.after(() => { lead.ctx.dispose(); anbot.ctx.dispose() })
  const leadText = lead.prompt('main')
  const anbotText = anbot.prompt('main')
  assert.match(leadText, /You are a 负责人/)
  assert.match(leadText, /When the user speaks to you in this chat, answer them/)
  assert.doesNotMatch(leadText, /You are Anbot, the person's only entry/)
  assert.match(anbotText, /You are Anbot, the person's only entry/)
  assert.match(anbotText, /Hand the work to the 负责人/)
  assert.match(anbotText, /Tell the user only that result/)
  assert.match(anbotText, /You decide which 负责人 takes the work/)
  assert.doesNotMatch(anbotText, /by default you are not driven by the user/)
  assert.match(leadText, /You answer to Anbot/)
  assert.match(leadText, /report back to Anbot/)
  assert.match(leadText, /When Anbot hands you a \[Self-repair\] job/)
  assert.match(leadText, /you do not tell the user/)
  assert.match(anbotText, /Hand it to the named 负责人/)
  assert.match(anbotText, /编制官 when that Bot leads this domain/)
  assert.match(anbotText, /only the result/)
})

test('ordinary Bot prompts never direct calls to team-admin tools', (t) => {
  const { ctx, prompt } = start()
  t.after(() => ctx.dispose())
  for (const id of ['worker', 'group-worker']) {
    for (const name of BUILTIN_PACKS['team-admin'].tools) assert.ok(!prompt(id).includes(name), name)
    assert.match(prompt(id), /update_bot changes your own settings/)
    assert.match(prompt(id), /change the group with update_group/)
  }
  for (const name of BUILTIN_PACKS['team-admin'].tools) assert.ok(prompt('main').includes(name), name)
})

test('role-dependent prompt guidance stays frozen until the next turn in both directions', (t) => {
  const ctx = fakeContext()
  t.after(() => ctx.dispose())
  let main = false
  const rt = { ctx, selfOf: id => id, botOf: () => ({ name: 'Writer' }), roomOf: () => undefined, isMain: () => main, isBotSession: () => true }
  installBuiltinPacks(rt)
  install(rt)
  const prompt = () => [
    ctx.sections.get('bot-team-rules').text({ agent: { id: 'worker' } }),
    ctx.sections.get('bot-identity').text({ agent: { id: 'worker' } }),
  ].filter(Boolean).join('\n\n')
  const emit = type => ctx.listeners.get('session/event')[0]({ id: 'worker' }, { type })
  for (const initial of [false, true]) {
    main = initial
    emit('turn/start')
    const before = prompt()
    main = !initial
    assert.equal(prompt(), before)
    emit('turn/end')
    emit('turn/start')
    assert.notEqual(prompt(), before)
    assert.equal(prompt().includes('create_bot'), !initial)
    emit('turn/end')
  }
})

// #329: a rule may name only a tool the host can really offer a Bot. A tool name is
// spelled as every team tool is, lower case with an underscore (`delegate_work`), or is a
// plain word the rule sets off in backticks (`` `skill` ``). The rules read the same for
// a Bot that has no such tool, so a name nothing registers, like message_bot, only shows
// when the model's call fails.
const SNAKE_CASE = /\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g
// DSH's tools a Main Bot keeps: the list in features/lead/host/lead-execution.js, without
// message_bot, which nothing registers for a Bot.
const MAIN_BOT_HOST_TOOLS = [
  'skill', 'remember', 'forget', 'recall',
  'schedule_create', 'schedule_edit', 'schedule_list', 'schedule_delete',
  'browser_handoff', 'computer_handoff', 'present_file', 'approve_agent_action',
]
// The names in that spelling that are no tool the team registers, and what each one is.
const OTHER_NAMES = {
  work_dir: 'an argument of update_bot', extra_dirs: 'an argument of update_bot', unread_only: 'an argument of read_inbox',
  deliver_to: 'an argument of delegate_work', report_back: 'an argument of post_to_group', dry_run: 'an input of the Release workflow',
  web_search: "DSH's own tool", office_render: "the office skill's tool",
  render_ui: 'the call the card rule forbids (#162)',
}

test('every tool the rules name is one the host can really offer a Bot', (t) => {
  const offered = new Set([...TEAM_TOOLS, ...MAIN_BOT_HOST_TOOLS])
  // The list is a copy, so it stays inside what a Main Bot may call.
  for (const name of MAIN_BOT_HOST_TOOLS) assert.equal(leadMayCall(name), true, name)
  // The scan cannot miss a team tool by its spelling.
  for (const name of TEAM_TOOLS) assert.deepEqual([...name.matchAll(SNAKE_CASE)].map(match => match[0]), [name], name)
  const views = [
    ['team rules', start(), 'worker'],
    ['a Main Bot\'s rules', start(), 'main'],
    ['a Main Bot\'s rules, working directly', start({ executes: true }), 'main'],
    ['Anbot\'s rules', start({ state: { mainBotIds: ['main'] } }), 'main'],
    ['Anbot\'s rules, working directly', start({ state: { mainBotIds: ['main'] }, executes: true }), 'main'],
  ]
  t.after(() => { for (const [, view] of views) view.ctx.dispose() })
  const named = new Set()
  const unknown = []
  for (const [label, view, id] of views) {
    const identity = view.ctx.sections.get('bot-identity').text({ agent: { id } })
    // The manual's path is the checkout's, not a name.
    const rules = [view.ctx.sections.get('bot-team-rules').text({ agent: { id } }), identity.split('\n').filter(line => line.startsWith('- ')).join('\n')]
      .join('\n').replaceAll(JSON.stringify(manualDirectory()), '<manual>')
    const snake = rules.match(SNAKE_CASE) ?? []
    const marked = [...rules.matchAll(/`([a-z][a-z0-9_]*)`/g)].map(match => match[1])
    for (const name of [...snake, ...marked]) {
      named.add(name)
      if (!offered.has(name) && !(name in OTHER_NAMES)) unknown.push(`${label}: ${name}`)
    }
  }
  assert.deepEqual(unknown, [], 'the rules name a tool that no Bot can be offered')
  assert.deepEqual(Object.keys(OTHER_NAMES).filter(name => !named.has(name)), [], 'a name no rule uses any more')
})

// #329 (ADR-018): the host refuses deliver_to "user" for a professional Bot, so the rule
// offers it for another Main Bot alone and says who passes a professional Bot's reply on.
test('deliver_to "user" is for another Main Bot alone, and the caller passes a professional Bot\'s reply on', (t) => {
  const { ctx, prompt } = start()
  t.after(() => ctx.dispose())
  for (const id of ['main', 'worker']) {
    const rule = prompt(id).split('\n').filter(line => line.startsWith('  - When the user wants'))
    assert.equal(rule.length, 1, id)
    assert.match(rule[0], /When the user wants another Main Bot to speak directly to them/)
    assert.match(rule[0], /call delegate_work on that Main Bot with deliver_to "user"/)
    assert.match(rule[0], /A professional Bot never talks with the user/)
    assert.match(rule[0], /do not give deliver_to "user" to a professional Bot/)
    assert.match(rule[0], /Its reply comes back to you, and you tell the user what it said/)
    assert.doesNotMatch(rule[0], /other Bots to speak directly|each Bot answers the user/)
  }
})
