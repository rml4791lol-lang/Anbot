import assert from 'node:assert/strict'
import { removeHome } from './tmp-home.mjs'
import { spawn } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { LAYERED_CARDS, layeredReply } from '../dev/layered-cards.mjs'

const MOCK = fileURLToPath(new URL('../dev/mock-llm.mjs', import.meta.url))
// The three layered cards (dev/layered-cards.mjs) and the word of "分层卡 <word>" that
// asks for each: a finished job, numbers, a decision.
const LAYERED_WORDS = [['活', LAYERED_CARDS.work], ['数', LAYERED_CARDS.numbers], ['定', LAYERED_CARDS.decision]]

// What a Main Bot's identity section looks like (src/host/prompt.js): its rules are headed
// '### Main Bot · <n>'. A professional Bot's rules are numbered plain ('### <n>') under
// '## How your Bot team works', and the mock takes no Main Bot road for it.
const MAIN_BOT = '## You are a 负责人. You answer to Anbot\n### Main Bot · 1. Identity and scope\n- You answer to Anbot.'
const WORKER = '## How your Bot team works\n### 1. Identity and scope\n- Every Bot is its own long-lived conversation with the user.'

// One Anthropic-shaped request, its SSE reply folded into { text, tools }.
async function call(url, messages, names = ['list_bots'], system) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'mock', stream: true, tools: names.map(name => ({ name })), ...(system === undefined ? {} : { system }), messages }),
  })
  assert.equal(res.status, 200)
  const events = (await res.text()).split('\n\n')
    .map(chunk => /^data: (.+)$/m.exec(chunk)?.[1]).filter(Boolean).map(line => JSON.parse(line))
  let text = ''
  const tools = []
  // A tool block's arguments, by the block's index, as the stream carries them.
  const streamed = new Map()
  for (const event of events) {
    if (event.type === 'content_block_start' && event.content_block.type === 'tool_use') tools.push({ id: event.content_block.id, name: event.content_block.name, index: event.index })
    if (event.type === 'content_block_delta' && event.delta.type === 'input_json_delta') streamed.set(event.index, `${streamed.get(event.index) ?? ''}${event.delta.partial_json}`)
    if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') text += event.delta.text
  }
  for (const used of tools) used.input = JSON.parse(streamed.get(used.index) ?? '{}')
  return { text, tools }
}

// Append the reply and its tool results, as the next model request would carry them.
function fold(messages, out) {
  messages.push(
    { role: 'assistant', content: [...(out.text ? [{ type: 'text', text: out.text }] : []), ...out.tools.map(used => ({ type: 'tool_use', id: used.id, name: used.name, input: {} }))] },
    { role: 'user', content: out.tools.map(used => ({ type: 'tool_result', tool_use_id: used.id, content: '[]' })) },
  )
}

async function startMock(t) {
  const home = mkdtempSync(join(tmpdir(), 'dsb-mock-'))
  const mock = spawn(process.execPath, [MOCK], {
    env: { ...process.env, MOCK_PORT: '0', MOCK_LOG: join(home, 'mock.jsonl'), MOCK_DELAY_MS: '5', MOCK_JITTER_MS: '0' },
  })
  t.after(() => { mock.kill(); removeHome(home) })
  // MOCK_PORT=0 lets the kernel pick a free port; the mock prints the real one.
  return new Promise((resolve, reject) => {
    mock.stdout.on('data', chunk => {
      const found = /127\.0\.0\.1:(\d+)\/v1/.exec(String(chunk))
      if (found !== null) resolve(`http://127.0.0.1:${found[1]}/v1/messages`)
    })
    mock.once('exit', code => reject(new Error(`mock-llm exited ${code}`)))
  })
}

// "长任务 N [K]" adds about K×1000 characters per step, defaulting to 4. A missing K once
// parsed as NaN, so every step after the opener silently sent no text block.
test('长任务 writes text on every step when the step size is left out', async (t) => {
  const url = await startMock(t)

  const messages = [{ role: 'user', content: '长任务 3' }]
  let out = await call(url, messages)
  assert.equal(out.text.length, 4000) // 步骤0
  fold(messages, out)

  out = await call(url, messages)
  assert.equal(out.text.length, 4000) // a tool result continues the task
  fold(messages, out)

  // A spliced Bot message mid-task hits the other parse of the same command, and its
  // note comes before the step's text.
  messages.push({ role: 'user', content: '[Message from HelperBot] 进度如何？' })
  out = await call(url, messages)
  const ack = '（已按 HelperBot 的话调整）\n'
  assert.ok(out.text.startsWith(ack), out.text.slice(0, 40))
  assert.equal(out.text.length - ack.length, 4000)
  fold(messages, out)

  out = await call(url, messages)
  assert.match(out.text, /长任务做完了，一共 3 步。/)
})

// A Bot hands work on when a Bot message says 转告, and answers 慢慢做 N after N seconds,
// so the bench can watch a Bot wait for work it handed on.
test('a Bot message hands work on with 转告 and takes its time with 慢慢做', async (t) => {
  const url = await startMock(t)
  const tools = ['list_bots', 'delegate_work']
  const handed = await call(url, [{ role: 'user', content: '[Work #W1 from Chief]\n转告 Coder: 慢慢做 1' }], tools)
  assert.deepEqual(handed.tools.map(used => used.name), ['delegate_work'])
  const started = Date.now()
  const slow = await call(url, [{ role: 'user', content: '[Message from Writer]\n慢慢做 1' }], tools)
  assert.ok(Date.now() - started >= 1000)
  assert.equal(slow.text, '给 Writer 的回复：做完了，用了 1 秒。')
  const back = await call(url, [{ role: 'user', content: '[Reply from Coder · for the work Chief asked you for; your answer goes to Chief once everything you handed on is back]\n做完了' }], tools)
  assert.deepEqual([back.text, back.tools], ['Coder 交回了，我把结果交给 Chief。', []])
})

// A work whose request says 加载技能 makes the receiver load those skills with the skill
// tool and, after 跑, run a shell command that stands as its acceptance evidence, before
// it answers. The skill ledger steps of dev/smoke.mjs read what such a turn was offered
// and loaded.
test('a work that says 加载技能 is answered after the receiver loads the skills and runs the command', async (t) => {
  const url = await startMock(t)
  const tools = ['skill', 'bash', 'delegate_work']
  const asked = '[Work #W3 from Chief]\n加载技能 smoke-guide, smoke-check 跑 echo ok\n\n[Acceptance]\n- c1 command: echo ok (exit 0)'
  const first = await call(url, [{ role: 'user', content: asked }], tools)
  assert.equal(first.text, '')
  // The shell tool refuses a call without a description, as Anbot's own does.
  assert.deepEqual(first.tools.map(used => [used.name, used.input]), [
    ['skill', { name: 'smoke-guide' }],
    ['skill', { name: 'smoke-check' }],
    ['bash', { command: 'echo ok', description: 'run the acceptance check' }],
  ])
  const messages = [{ role: 'user', content: asked }]
  fold(messages, first)
  const answer = await call(url, messages, tools)
  assert.equal(answer.text, '好了。')

  // Without 跑 only the skills are loaded.
  const load = await call(url, [{ role: 'user', content: '[Message from Writer]\n加载技能 smoke-guide' }], tools)
  assert.deepEqual(load.tools.map(used => [used.name, used.input]), [['skill', { name: 'smoke-guide' }]])
  // A Bot that has no skill tool says so instead of pretending to load one.
  const none = await call(url, [{ role: 'user', content: '[Work #W4 from Chief]\n加载技能 smoke-guide' }], ['bash'])
  assert.equal(none.text, 'The tool skill is not in my tool list.')
})

// The think reply answers a user message that opens with 想想, 思考 or think, and
// nothing else. A long prompt that embeds the repository instructions also says
// "thinking"; workflow children must not answer as if the user had asked, or the smoke
// cannot tell their calls from the chat's (dev/smoke.mjs).
test('the think reply only answers a message that opens with it', async (t) => {
  const url = await startMock(t)
  for (const opening of ['想想', '思考一下这个方案', 'think about it', 'Think it through']) {
    const asked = await call(url, [{ role: 'user', content: opening }])
    assert.match(asked.text, /^想了一下/, opening)
  }
  const embedded = await call(url, [{ role: 'user', content: 'Step 1: look around and report\n<system-reminder>\nThe following workspace instructions may be relevant: a Bot has a thinking level.' }])
  assert.match(embedded.text, /^收到：Step 1: look around and report/)
  assert.deepEqual(embedded.tools, [])
  const mid = await call(url, [{ role: 'user', content: '请帮我 think 一下' }])
  assert.match(mid.text, /^收到：请帮我 think 一下/)
  assert.deepEqual(mid.tools, [])
})

// The first message of a Session carries DSH's first-step context after the user's words.
// The brief a new Bot is made with is what the user wrote, never that context: with the
// whole skill catalog in it, the new Bot's chat moved to a fresh part before the smoke read
// its big view back.
test('the brief of a created Bot is the user\'s words, without the first-step context', async (t) => {
  const url = await startMock(t)
  const system = MAIN_BOT
  const plain = await call(url, [{ role: 'user', content: '创建一个叫Writer的bot' }], ['list_bots', 'create_bot'], system)
  const withContext = await call(url, [{ role: 'user', content: '创建一个叫Writer的bot\n<system-reminder>\nThe following workspace instructions may be relevant to your work.\nAGENTS.md: keep it short.\n</system-reminder>' }], ['list_bots', 'create_bot'], system)
  const expected = { name: 'Writer', role: 'er', instructions: '负责Writer相关的一切工作：规划、执行、复盘。', brief: '创建一个叫Writer的bot' }
  assert.deepEqual(plain.tools.map(used => used.input), [expected])
  assert.deepEqual(withContext.tools.map(used => used.input), [expected])
})

// #98: a Bot asked for in words, with no name, is drafted on a card, never created at once.
// Anbot reads the team first so the draft can say who leads the new Bot, and the card is
// one call that holds what a Bot needs.
test('a Bot asked for in words is drafted on a card under a Main Bot of the team', async (t) => {
  const url = await startMock(t)
  const system = MAIN_BOT
  const tools = ['list_bots', 'create_bot', 'propose_bot', 'revise_bot_proposal']
  const messages = [{ role: 'user', content: '帮我建一个写文案的 Bot' }]
  const first = await call(url, messages, tools, system)
  assert.deepEqual(first.tools.map(used => used.name), ['list_bots'])
  const team = ['Bots:', '- Anbot (带团队, model mock, Main Bot, you) — 带团队。', '- 厨师 (做饭, model mock, Main Bot) — 做饭。', '', 'Group chats: none you can see.']
  messages.push(
    { role: 'assistant', content: first.tools.map(used => ({ type: 'tool_use', id: used.id, name: used.name, input: used.input })) },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: first.tools[0].id, content: team.join('\n') }] },
  )
  const draft = await call(url, messages, tools, system)
  assert.deepEqual(draft.tools.map(used => used.name), ['propose_bot'])
  const input = draft.tools[0].input
  assert.deepEqual([input.name, input.leads, input.first_tasks.length, Object.keys(input.spec).sort()], ['笔杆', ['厨师'], 2, ['deliverables', 'dod', 'domain', 'escalation', 'inputs', 'notResponsible', 'stopRules']])
  assert.match(input.spec.domain, /写文案/u)
  // The card is in the chat; the words say that nothing is built until the user agrees.
  messages.push(
    { role: 'assistant', content: draft.tools.map(used => ({ type: 'tool_use', id: used.id, name: used.name, input: used.input })) },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: draft.tools[0].id, content: 'Proposed 笔杆 under 厨师 as proposal proposal-1. The card is in the chat; the Bot is created only when the user agrees.' }] },
  )
  const said = await call(url, messages, tools, system)
  assert.deepEqual(said.tools, [])
  assert.match(said.text, /草案/u)
  // 归 X 管 in the sentence names the lead.
  const asked = await call(url, [{ role: 'user', content: '我想要一个帮我盯竞品的机器人，归侦察管' }], tools, system)
  assert.deepEqual(asked.tools.map(used => used.name), ['list_bots'])
  messages.splice(0, messages.length, { role: 'user', content: '我想要一个帮我盯竞品的机器人，归侦察管' })
  fold(messages, asked)
  const scouted = await call(url, messages, tools, system)
  assert.deepEqual([scouted.tools[0]?.name, scouted.tools[0]?.input.leads], ['propose_bot', ['侦察']])
  // A sentence that names the Bot still creates it, and a Bot without propose_bot sees no change.
  const named = await call(url, [{ role: 'user', content: '创建一个叫Writer的bot' }], tools, system)
  assert.deepEqual(named.tools.map(used => [used.name, used.input.name]), [['create_bot', 'Writer']])
  const other = await call(url, [{ role: 'user', content: '帮我建一个写文案的 Bot' }], ['list_bots', 'create_bot'], system)
  assert.deepEqual(other.tools.map(used => used.name), ['create_bot'])
  // A professional Bot's prompt takes no Main Bot road: the same words make no draft card.
  const worker = await call(url, [{ role: 'user', content: '帮我建一个写文案的 Bot' }], tools, WORKER)
  assert.deepEqual(worker.tools, [])
})

// A change made on the card reaches the model as the user's own line, "<part>: <text>", or
// as a sentence in the user's words. Only a chat that already holds a draft reads it as a
// change, and only the part the line names moves.
test('a line from the draft card revises only the part it names', async (t) => {
  const url = await startMock(t)
  const system = MAIN_BOT
  const tools = ['list_bots', 'propose_bot', 'revise_bot_proposal']
  const draft = {
    leads: ['厨师'], why: '返工少。',
    spec: { domain: '写文案', notResponsible: '不剪片', inputs: '选题', deliverables: '一篇文案', dod: '600 字以内', escalation: '问用户', stopRules: '素材不全就停' },
    first_tasks: [{ task: '写第一篇', done: '600 字以内', evidence: '文案文件' }, { task: '挑错字', done: '一张错字表', evidence: '错字表文件' }],
  }
  const messages = [
    { role: 'user', content: '帮我建一个写文案的 Bot' },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'call-1', name: 'propose_bot', input: draft }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call-1', content: 'Proposed 笔杆 under 厨师 as proposal proposal-1. The card is in the chat; the Bot is created only when the user agrees.' }] },
    { role: 'assistant', content: [{ type: 'text', text: '草案在卡片上。' }] },
  ]
  const skills = ['copywriting', 'proofreading'].map(name => ({ name, purpose: '草案里点名的技能' }))
  for (const [line, patch] of [
    ['名字：顺风耳', { name: '顺风耳' }],
    ['Lead: 侦察', { leads: ['侦察'] }],
    ['「笔杆」的归谁管：厨师', { leads: ['厨师'] }],
    ['Lead of "笔杆": 侦察', { leads: ['侦察'] }],
    ['What counts as done: 每篇 500 字以内', { spec: { dod: '每篇 500 字以内' } }],
    ['需要的输入：选题、字数、品牌语气', { spec: { inputs: '选题、字数、品牌语气' } }],
    ['第二单：挑错字并列表', { first_tasks: [draft.first_tasks[0], { ...draft.first_tasks[1], task: '挑错字并列表' }] }],
    ['Skills: copywriting, proofreading', { skills }],
    ['叫顺风耳，归厨师管', { name: '顺风耳', leads: ['厨师'] }],
    ['call it 顺风耳, put it under 侦察', { name: '顺风耳', leads: ['侦察'] }],
  ]) {
    messages.push({ role: 'user', content: line })
    const out = await call(url, messages, tools, system)
    assert.deepEqual(out.tools.map(used => [used.name, used.input]), [['revise_bot_proposal', patch]], line)
  }
  // The result names what moved; a refusal says why. The reply keeps the details on the
  // card, not in the chat.
  messages.push({ role: 'assistant', content: [{ type: 'tool_use', id: 'call-2', name: 'revise_bot_proposal', input: { name: '顺风耳' } }] })
  const results = await Promise.all([
    call(url, [...messages, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call-2', content: 'Revised proposal proposal-1. Name: 笔杆 → 顺风耳. The card shows it.' }] }], tools, system),
    call(url, [...messages, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call-2', content: 'Not revised: Proposal proposal-1 is created; only a proposed one can change.' }] }], tools, system),
  ])
  assert.equal(results[0].text, '草案改好了，卡上记着改了什么。')
  assert.match(results[1].text, /^没改成：Not revised: Proposal proposal-1 is created/u)
  // With no draft in the chat the same line is a plain message, as before.
  const plain = await call(url, [{ role: 'user', content: '名字：顺风耳' }], tools, system)
  assert.match(plain.text, /^收到：名字：顺风耳/u)
  assert.deepEqual(plain.tools, [])
})

// The first Main Bot sends no hello, so the user's first message is the first step of its
// Session and carries DSH's first-step context. A model reads that as context: a plain message
// is answered as plain, though the context speaks of the team. The mock once listed the Bots
// for every first message, so the packaged app's check never saw its reply.
test('a plain first message is answered as plain, whatever the first-step context says', async (t) => {
  const url = await startMock(t)
  const system = MAIN_BOT
  const context = '\n<system-reminder>\nThe following workspace instructions may be relevant to your work.\nYou lead a team of Bots.\n</system-reminder>\n<system-reminder>\nSkill catalog: create a bot with the team tools.\n</system-reminder>'
  for (const content of ['packaged app check', `packaged app check${context}`]) {
    const out = await call(url, [{ role: 'user', content }], ['list_bots'], system)
    assert.ok(out.text.startsWith('收到：packaged app check'), out.text.slice(0, 60))
    assert.deepEqual(out.tools, [])
  }
})

// #162: "分层卡 活|数|定" answers the way a Bot replies with data: one or two plain
// sentences, then the data as one dsh-ui fence in the same message.
test('分层卡 replies with plain sentences and one dsh-ui fence', async (t) => {
  const url = await startMock(t)
  for (const [word, card] of LAYERED_WORDS) {
    const out = await call(url, [{ role: 'user', content: `分层卡 ${word}` }])
    assert.deepEqual(out.tools, [], word)
    assert.equal(out.text, layeredReply(card), word)
    const fences = [...out.text.matchAll(/```dsh-ui\n([\s\S]*?)\n```/g)]
    assert.equal(fences.length, 1, word)
    assert.deepEqual(JSON.parse(fences[0][1]), card.spec, word)
  }
})

// #162: a card's button sends a [genui-action] message back to the Bot; the mock answers
// it like a Bot that goes along with the choice, without another card.
test('a [genui-action] message is answered with the choice the card sent', async (t) => {
  const url = await startMock(t)
  // The renderer writes the message in the reader's language: English, or Chinese on a
  // Chinese desk.
  for (const action of [
    '[genui-action] decide. The user just triggered this action "decide" in the interface. Carry it out using the component data, then reply with an updated dsh-ui fence. Component data: ',
    '[genui-action] decide。用户刚刚在界面中触发了动作 "decide"，请根据组件数据执行相应操作，并用 dsh-ui 输出更新后的界面。 组件数据: ',
  ]) {
    const out = await call(url, [{ role: 'user', content: action + '{"question":"选一个，我照着做","selected":["A 先补缺的 3 个"],"mode":"single"}' }])
    assert.deepEqual([out.text, out.tools], ['好，就按「A 先补缺的 3 个」办。', []], action.slice(0, 30))
  }
})

// 依次 drives a turn of several real tool calls, one a step, so the chat's status bar has
// a trail to grow: each line after the opener is a call, with what the Bot says or thinks
// before it. Once the lines are used up the turn ends with a count.
test('依次 makes one call a step in the written order and then ends the turn', async (t) => {
  const url = await startMock(t)
  const tools = ['read', 'bash']
  const script = '依次\n想 先看一眼\n说 我先读 a.md\nread {"file_path":"a.md"}\nbash {"command":"echo hi","description":"Say hi"}'
  const messages = [{ role: 'user', content: script }]
  let out = await call(url, messages, tools)
  assert.deepEqual(out.tools.map(used => [used.name, used.input]), [['read', { file_path: 'a.md' }]])
  assert.equal(out.text, '我先读 a.md')
  fold(messages, out)

  out = await call(url, messages, tools)
  assert.deepEqual(out.tools.map(used => [used.name, used.input]), [['bash', { command: 'echo hi', description: 'Say hi' }]])
  assert.equal(out.text, '')
  fold(messages, out)

  out = await call(url, messages, tools)
  assert.deepEqual(out.tools, [])
  assert.match(out.text, /一共 2 步/)
})

test('依次 answers a tool it was not given instead of calling it', async (t) => {
  const url = await startMock(t)
  const out = await call(url, [{ role: 'user', content: '依次\ngrep {"pattern":"x"}' }], ['read'])
  assert.deepEqual(out.tools, [])
  assert.match(out.text, /grep/)
})

// A workflow order carries the child's prompt inside its script. The order is not the
// child's own turn, so it still starts the workflow; only the child's message asks its Bot.
test('a workflow order whose script asks its Bot still starts the workflow', async (t) => {
  const url = await startMock(t)
  const script = "const check = await agent('ask your Bot before the draft', { label: 'check' })"
  const order = `调用 workflow ${JSON.stringify({ script, meta: { name: 'smoke-hole', description: 'Smoke workflow smoke-hole', phases: [{ title: 'Read' }] } })}`
  const started = await call(url, [{ role: 'user', content: order }], ['workflow', 'escalate'])
  assert.deepEqual(started.tools.map(used => used.name), ['workflow'])
  const child = await call(url, [{ role: 'user', content: 'ask your Bot before the draft' }], ['workflow', 'escalate'])
  assert.deepEqual(child.tools.map(used => used.name), ['escalate'])
})
