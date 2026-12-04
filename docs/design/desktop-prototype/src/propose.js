// 建 Bot the way Anbot does it (docs/plans/2026-12-03-evolution-and-grades.md §12): the person
// says one sentence; Anbot sorts out what a Bot needs and says why, asks only for what is the
// person's own to give, and creates it when they agree. Nobody fills in a form.
import { createElement as h, useState } from 'react'
import { BotAvatar } from '@client/mark.js'
import { t } from '@client/i18n.js'

// What a line of work needs. The names are Chinese by default and none is used twice.
const LINES = {
  research: {
    lead: 'bot-detective', model: 'deepseek-v4-flash', folder: '研究', names: ['顺风耳', '千里眼', '夜莺', '路标'], skills: ['调研', '网页读取'],
    does: '每天看 13 个竞品更新了什么，挑出值得跟进的。', not: '不写对比稿，那是侦察员的活。',
    done: '每天早上 8 点前交一份清单：值得跟进的 3 条，每条带链接。',
    why: lead => `${lead.name}手下只有侦察员，它已经满单；这个岗位每天固定跑，适合单独一个。`,
  },
  content: {
    lead: 'bot-chef', model: 'deepseek-v4', folder: '内容', names: ['拾贝', '折页', '小剪刀', '书签'], skills: ['文案', '校对'],
    does: '按选题写出要发的文案，每条带一个开头 3 秒的结论。', not: '不画分镜，不剪片。',
    done: '每篇 600 字以内，厨师通读过才算交。',
    why: lead => `${lead.name}自己写脚本，校对只有编辑一个；写作和校对分开，返工会少。`,
  },
  engineering: {
    lead: 'bot-astro', model: 'deepseek-v4', folder: '工程', names: ['扳手', '螺丝钉', '路灯', '垫片'], skills: ['改代码', '自测'],
    does: '接工程线上的小修：改一个布局、补一个测试。', not: '不碰主干，合并由负责人来做。',
    done: '每个任务都有验收记录，连续 30 次不出错才升品级。',
    why: lead => `${lead.name}手下三个都在忙大件；小的修补单独一个，不占它们的档期。`,
  },
}
let serial = 0

const lineOf = text => /竞品|盯|调研|研究|情报|更新/u.test(text) ? 'research'
  : /代码|修|测|开发|前端|后端|页面|布局/u.test(text) ? 'engineering' : 'content'
// A name the person gives in the sentence (「叫顺风耳」); only letters and digits are taken.
const NAME = /(?:名字叫|叫它|叫)([\u4e00-\u9fa5A-Za-z0-9]{2,6})/u
const DROP = /(?:不要|不用|去掉)([\u4e00-\u9fa5A-Za-z]+)/gu
const ADD = /(?:要|加上|会)([\u4e00-\u9fa5A-Za-z]{2,6})/gu
const given = text => (text.match(NAME) ?? [])[1] ?? null

export function isBotRequest(text) {
  return /(做个|做一个|建个|建一个|加一个|加个).{0,16}(bot|机器人|帮手)|(bot|机器人).{0,6}(帮|替)我/iu.test(text)
}

// One sentence in, one proposal out: the six things a Bot needs, the reason for each choice that
// has one, and the one thing that is the person's to give (here: a folder of its own).
export function draftProposal(text, roster) {
  const line = LINES[lineOf(text)]
  const lead = roster.byId[line.lead]
  const used = new Set(roster.bots.map(bot => bot.name))
  const name = given(text) ?? line.names.find(one => !used.has(one)) ?? '新帮手'
  return {
    key: `proposal-${++serial}`, from: text, state: 'proposed', changes: [],
    name, does: line.does, not: line.not, leadId: lead.id, model: line.model, skills: [...line.skills], done: line.done,
    why: line.why(lead),
    ask: { what: t('A working folder of its own'), value: ['~', 'Anbot', '团队', line.folder, name].join('/') },
  }
}

// 「改一下」 in the person's words: a new name, another lead, a skill in or out. Names are looked
// up as plain text, so a name with a special character in it is still found.
export function reviseProposal(proposal, text, roster) {
  const next = { ...proposal, skills: [...proposal.skills], changes: [] }
  const changed = (field, from, to) => { if (from !== to) next.changes.push({ field, from, to }) }
  const flat = text.replace(/\s+/gu, '')
  const name = given(text)
  if (name) {
    changed('Name', proposal.name, name)
    next.name = name
    next.ask = { ...proposal.ask, value: proposal.ask.value.slice(0, proposal.ask.value.lastIndexOf('/') + 1) + name }
  }
  const lead = roster.bots.find(bot => bot.id !== roster.mainBotId && roster.mainBotIds.includes(bot.id) && flat.indexOf('归' + bot.name + '管') !== -1)
  if (lead) {
    changed('Lead', roster.byId[proposal.leadId].name, lead.name)
    next.leadId = lead.id
    // What follows from the lead: the reason, the model it runs on and the folder it works in.
    const line = Object.values(LINES).find(one => one.lead === lead.id)
    if (line) {
      next.why = line.why(lead)
      changed('Its model', proposal.model, line.model)
      next.model = line.model
      next.ask = { ...proposal.ask, value: ['~', 'Anbot', '团队', line.folder, next.name].join('/') }
    }
  }
  for (const match of text.matchAll(DROP)) {
    const skill = next.skills.find(one => match[1].includes(one))
    if (skill) { next.skills = next.skills.filter(one => one !== skill); changed('Skills', proposal.skills.join('、'), next.skills.join('、') || '—') }
  }
  for (const match of text.matchAll(ADD)) {
    const skill = match[1].replace(/(技能|能力)$/u, '')
    if (!next.skills.includes(skill)) { next.skills.push(skill); changed('Skills', proposal.skills.join('、'), next.skills.join('、')) }
  }
  return next
}

// What the new Bot is in the roster: under its lead, with no grade until there is evidence.
export function botFromProposal(proposal) {
  return {
    id: `bot-${proposal.name}`, name: proposal.name, role: proposal.does.slice(0, 12), avatar: { shape: 'raincoat' },
    instructions: `${proposal.does}${proposal.not}`, createdAt: Date.now(), createdBy: 'bot-anbot', managers: [proposal.leadId], grade: 'F',
    model: proposal.model, workDir: proposal.ask.value, capabilities: [], packs: [], tasks: [], skillShortlist: [...proposal.skills],
    saying: '刚到。先给我两单小的。',
  }
}

function Row({ label, children }) {
  return h('div', { className: 'bt-prop-row' }, h('span', { className: 'bt-prop-label' }, label), h('div', { className: 'bt-prop-value' }, children))
}

export function Proposal({ proposal, roster, onAgree, onRevise, onDrop, onOpenBot }) {
  const [text, setText] = useState('')
  const [editing, setEditing] = useState(false)
  const lead = roster.byId[proposal.leadId]
  if (proposal.state === 'dropped') return h('p', { className: 'bt-prop-dropped' }, t('All right, not for now.'))
  if (proposal.state === 'created') {
    return h('div', { className: 'bt-prop bt-prop-done', role: 'status' },
      h('span', null, t('{name} is on the team now, under {lead}.', { name: proposal.name, lead: lead.name })),
      proposal.botId ? h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: () => onOpenBot(proposal.botId) }, t('See it')) : null)
  }
  const send = event => {
    event.preventDefault()
    if (text.trim() === '') return
    onRevise(proposal, text.trim())
    setText(''); setEditing(false)
  }
  return h('article', { className: 'bt-prop', 'aria-label': t('A new Bot, as Anbot would set it up') },
    h('h3', null, t('I would set it up like this')),
    h('div', { className: 'bt-prop-grid' },
      h(Row, { label: t('Name') }, h('b', null, proposal.name)),
      h(Row, { label: t('Does') }, proposal.does),
      h(Row, { label: t('Does not') }, proposal.not),
      h(Row, { label: t('Lead') }, h(BotAvatar, { bot: lead, size: 18, badge: false, live: false }), h('span', null, lead.name)),
      h(Row, { label: t('Its model') }, roster.models?.find(model => model.ref === proposal.model)?.label ?? proposal.model),
      h(Row, { label: t('Skills') }, proposal.skills.length === 0 ? '—' : h('span', { className: 'bt-bc-skills' }, proposal.skills.map(skill => h('span', { key: skill }, skill)))),
      h(Row, { label: t('What counts as done') }, proposal.done)),
    h('p', { className: 'bt-prop-why' }, h('span', null, t('Why')), proposal.why),
    h('p', { className: 'bt-prop-ask' }, h('span', null, t('Yours to decide')), t('{what}: {value}', { what: proposal.ask.what, value: proposal.ask.value })),
    proposal.changes.length > 0 ? h('p', { className: 'bt-prop-changes' }, t('Revised'), '：', proposal.changes.map(change => `${t(change.field)} ${change.from} → ${change.to}`).join('；')) : null,
    editing ? h('form', { className: 'bt-prop-edit', onSubmit: send },
      h('input', { autoFocus: true, value: text, placeholder: t('What should change? For example: call it 顺风耳, put it under 厨师'), 'aria-label': t('What should change'), onChange: event => setText(event.target.value) }),
      h('button', { type: 'submit', className: 'bt-send bt-soft-sm' }, t('Send'))) : null,
    h('div', { className: 'bt-prop-act' },
      h('button', { type: 'button', className: 'bt-send bt-soft-sm', onClick: () => onAgree(proposal) }, t('Agree')),
      h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: () => setEditing(value => !value) }, t('Change something')),
      h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: () => onDrop(proposal) }, t('Forget it'))))
}

export const PROPOSE_CSS = `
.bt-prop{max-width:560px;margin:4px 0 2px;padding:14px 16px 12px;border-radius:16px;background:var(--bt-card);box-shadow:inset 0 0 0 .5px var(--bt-line-2);font-size:13px;line-height:19px}
.bt-prop h3{margin:0 0 8px;color:var(--bt-ink);font-size:13px;line-height:19px;font-weight:500}
.bt-prop-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:6px 18px}
.bt-prop-row{display:grid;grid-template-columns:76px minmax(0,1fr);gap:8px;align-items:baseline}
.bt-prop-label{color:var(--bt-ink-3);font-size:12px;line-height:17px}
.bt-prop-value{min-width:0;display:flex;flex-wrap:wrap;align-items:center;gap:4px;color:var(--bt-ink)}
.bt-prop-value b{font-weight:500}
.bt-prop-value .bt-bc-skills{padding:1px 8px}
.bt-prop-why{display:grid;grid-template-columns:76px minmax(0,1fr);gap:8px;margin:10px 0 0;padding-top:8px;border-top:1px solid var(--bt-line);color:var(--bt-ink-2)}
.bt-prop-why span{color:var(--bt-ink-3);font-size:12px}
.bt-prop-ask{display:grid;grid-template-columns:76px minmax(0,1fr);gap:8px;margin:6px 0 0;padding:6px 10px 6px 0;border-radius:8px;color:var(--bt-ink)}
.bt-prop-ask span{color:var(--bt-warn);font-size:12px;font-weight:500}
.bt-prop-changes{margin:8px 0 0;padding:6px 10px;border-radius:8px;background:var(--bt-hover);color:var(--bt-ink-2);font-size:12px;line-height:17px}
.bt-prop-edit{display:flex;gap:6px;margin-top:10px}
.bt-prop-edit input{flex:1;min-width:0;height:32px;padding:0 12px;border:0;border-radius:10px;background:var(--bt-main);box-shadow:inset 0 0 0 1px var(--bt-line-2);color:var(--bt-ink);font:inherit;font-size:13px;outline:none}
.bt-prop-edit input::placeholder{color:var(--bt-ink-3)}
.bt-prop-act{display:flex;gap:6px;margin-top:12px}
.bt-prop-done{display:flex;align-items:center;gap:10px;padding:10px 14px;color:var(--bt-ink)}
.bt-prop-dropped{margin:0;color:var(--bt-ink-2);font-size:13px}
`
