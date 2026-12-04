// One professional Bot up close: who it is, who manages it, what it is doing, the evidence for
// that, and its settings. The lowest tier has no chat of its own (docs/plans/2026-12-03), so the
// way to reach it is through its lead: 「告诉{lead}」 opens that lead's chat about this Bot.
import { createElement as h, useMemo, useState } from 'react'
import { BotAvatar } from '@client/mark.js'
import { BotSettingsForm } from '@client/bot-settings.js'
import { t } from '@client/i18n.js'
import { clock } from './goals-demo.js'

const CheckIcon = () => h('svg', { width: 12, height: 12, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('path', { d: 'M4.5 10.5l3.5 3.5 7.5-8' }))
const CrossIcon = () => h('svg', { width: 12, height: 12, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', 'aria-hidden': true }, h('path', { d: 'M6 6l8 8M14 6l-8 8' }))
const TASK_WORD = { working: 'Working', reported: 'Waiting for review', done: 'Done', 'needs-review': 'Stuck', pending: 'To do' }
const TASK_DOT = { working: 'now', reported: 'wait', done: 'done', 'needs-review': 'bad', pending: 'todo' }

// What a Bot carries right now, read from the Goals: one line a task.
export function tasksOf(goals, botId) {
  return goals.flatMap(goal => goal.stages.flatMap((stage, index) => (stage.tasks ?? [])
    .filter(task => task.botId === botId)
    .map(task => ({ key: `${goal.id}:${index}`, goal: goal.title, stage: stage.title, task: task.task, status: task.status }))))
}
// The evidence a Bot's work left, newest first.
export function evidenceOf(goals, botId) {
  return goals.flatMap(goal => (goal.stages ?? []).flatMap(stage => (stage.tasks ?? []).flatMap(task => (task.evidence ?? []).filter(row => row.actor === botId))))
    .sort((a, b) => (b.at ?? 0) - (a.at ?? 0))
}

function Recent({ bot, said, roster, goals, onTell, onDex, onArchive }) {
  const [all, setAll] = useState(false)
  const [asking, setAsking] = useState(false)
  const tasks = useMemo(() => tasksOf(goals, bot.id), [goals, bot.id])
  const rows = useMemo(() => evidenceOf(goals, bot.id), [goals, bot.id])
  const leads = (bot.managers ?? []).map(id => roster.byId[id]).filter(Boolean)
  const own = leads[0] ?? (roster.byId[bot.createdBy] && !roster.mainBotIds.includes(bot.id) ? roster.byId[bot.createdBy] : null)
  const isLead = roster.mainBotIds.includes(bot.id)
  return h('div', { className: 'bt-bc-recent' },
    bot.archived === true ? h('p', { className: 'bt-bc-archived', role: 'status' }, t('Archived: it takes no new work, and everything it did stays.'), ' ', h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: () => onArchive(bot.id, false) }, t('Restore'))) : null,
    leads.length > 1 ? h('p', { className: 'bt-bc-managed' }, t('Managed by several leads: {names}', { names: leads.map(lead => lead.name).join('、') })) : null,
    h('section', null,
      h('h2', null, t('What it is doing'), tasks.length > 0 ? h('span', null, tasks.length) : null),
      tasks.length === 0
        ? h('p', { className: 'bt-bc-none' }, isLead || bot.archived === true ? t('Nothing assigned.') : t('No task yet. Its lead gives it a first small one.'))
        : h('ul', { className: 'bt-bc-tasks' }, tasks.map(item => h('li', { key: item.key },
          h('i', { className: `bt-dot ${TASK_DOT[item.status]}`, 'aria-hidden': true }),
          h('span', { className: 'bt-bc-path' }, item.goal, ' › ', item.stage), h('b', null, item.task), h('span', { className: 'bt-bc-state' }, t(TASK_WORD[item.status])))))),
    h('section', null,
      h('h2', null, t('Evidence log'), rows.length > 0 ? h('span', null, rows.length) : null, rows.length > 8 ? h('button', { type: 'button', className: 'bt-bc-more', onClick: () => setAll(value => !value) }, all ? t('Collapse') : t('See all {count}', { count: rows.length })) : null),
      rows.length === 0
        ? h('p', { className: 'bt-bc-none' }, t('No evidence yet. Until there is some, its grade stays {grade}.', { grade: bot.grade ?? 'F' }))
        : h('ol', { className: 'bt-bc-log' }, (all ? rows : rows.slice(0, 8)).map(row => h('li', { key: row.id },
          h('time', null, row.at ? clock(row.at) : ''), h('span', null, row.summary), row.state === 'reported' ? h(CrossIcon) : h(CheckIcon))))),
    (bot.skillShortlist ?? []).length > 0 ? h('section', null, h('h2', null, t('Skills')), h('div', { className: 'bt-bc-skills' }, bot.skillShortlist.map(skill => h('span', { key: skill }, skill)))) : null,
    said ? h('section', { className: 'bt-bc-say' }, h('h2', null, t('Its own words')), h('p', null, said)) : null,
    h('div', { className: 'bt-bc-act' },
      own && !isLead ? h('button', { type: 'button', className: 'bt-soft', onClick: () => onTell(own.id, bot.id) }, t('Tell {name}', { name: own.name })) : null,
      h('button', { type: 'button', className: 'bt-soft', onClick: () => onDex(bot.id) }, t('See it in the dex')),
      isLead || bot.id === roster.mainBotId || bot.archived === true ? null : asking
        ? h('span', { className: 'bt-bc-ask' }, t('Archive it?'), h('button', { type: 'button', className: 'bt-soft', onClick: () => onArchive(bot.id, true) }, t('Archive')), h('button', { type: 'button', className: 'bt-soft', onClick: () => setAsking(false) }, t('Not this time')))
        : h('button', { type: 'button', className: 'bt-soft', onClick: () => setAsking(true) }, t('Archive'))))
}

// `saying` is the last line of the Bot's own chat, as the real roster would carry it.
export function BotCard({ botId, saying = '', roster, goals, actions, run, onTell, onDex, onArchive }) {
  const [tab, setTab] = useState('recent')
  const bot = roster.byId[botId]
  const said = bot?.saying ?? saying
  if (!bot) return null
  const leads = (bot.managers ?? []).map(id => roster.byId[id]).filter(Boolean)
  return h('div', { className: 'bt-bc' },
    h('header', { className: 'bt-bc-head' },
      h(BotAvatar, { bot, size: 56, badge: false }),
      h('div', { className: 'bt-bc-who' },
        h('h1', null, bot.name),
        h('p', null, [bot.role, leads.length > 0 ? t('managed by {names}', { names: leads.map(lead => lead.name).join('、') }) : null].filter(Boolean).join(' · '))),
      bot.grade ? h('span', { className: 'bt-grade bt-bc-grade', 'data-g': bot.grade, role: 'img', 'aria-label': t('Rank {grade}', { grade: bot.grade }) }, bot.grade) : null,
      h('div', { className: 'bt-mapseg bt-bc-tabs', role: 'group', 'aria-label': t('What is shown') },
        h('button', { type: 'button', 'aria-pressed': tab === 'recent', onClick: () => setTab('recent') }, t('Recent')),
        h('button', { type: 'button', 'aria-pressed': tab === 'settings', onClick: () => setTab('settings') }, t('Settings')))),
    h('div', { className: 'bt-bc-body' }, tab === 'recent'
      ? h(Recent, { bot, said, roster, goals, onTell, onDex, onArchive })
      : h('div', { className: 'bt-settings-form' }, h(BotSettingsForm, { key: bot.id, bot, roster, actions, run }))))
}

export const BOT_CARD_CSS = `
.bt-bc{flex:1;min-height:0;display:flex;flex-direction:column;padding:18px 46px 0 28px}
.bt-bc-head{flex:none;display:flex;align-items:center;gap:14px;min-height:60px}
.bt-bc-who{flex:1;min-width:0}
.bt-bc-who h1{margin:0;font-size:20px;line-height:26px;font-weight:600;letter-spacing:-.01em}
.bt-bc-who p{margin:1px 0 0;color:var(--bt-ink-2);font-size:12px;line-height:16px}
.bt-bc-grade{width:24px;height:24px;font-size:13px}
.bt-bc-tabs{flex:none;margin-left:6px}
.bt-bc-body{flex:1;min-height:0;margin-top:14px;overflow-y:auto;scrollbar-width:thin}
.bt-bc-recent{max-width:760px;padding-bottom:28px}
.bt-bc-archived{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:0 0 12px;padding:8px 12px;border-radius:10px;background:var(--bt-hover);color:var(--bt-ink-2);font-size:13px;line-height:18px}
.bt-bc-managed{margin:0 0 12px;padding:8px 12px;border-radius:10px;background:var(--bt-hover);color:var(--bt-ink-2);font-size:13px;line-height:18px}
.bt-bc-recent section{padding:12px 0;border-top:1px solid var(--bt-line)}
.bt-bc-recent section:first-of-type{border-top:0}
.bt-bc-recent h2{display:flex;align-items:baseline;gap:8px;margin:0 0 6px;color:var(--bt-ink-2);font-size:12px;line-height:16px;font-weight:500}
.bt-bc-recent h2 span{color:var(--bt-ink-3);font-weight:400}
.bt-bc-more{margin-left:auto;padding:0;border:0;background:transparent;color:var(--bt-ink);font:inherit;font-size:12px;cursor:pointer}
.bt-bc-more:hover{text-decoration:underline}
.bt-bc-none{margin:0;color:var(--bt-ink-2);font-size:13px;line-height:19px}
.bt-bc-tasks{margin:0;padding:0;list-style:none}
.bt-bc-tasks li{display:grid;grid-template-columns:12px minmax(0,1fr) auto;gap:6px;align-items:baseline;padding:5px 0;font-size:13px;line-height:19px}
.bt-bc-tasks li .bt-dot{grid-column:1;grid-row:1;align-self:center}
.bt-bc-path{grid-column:2;grid-row:1;min-width:0;color:var(--bt-ink-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bt-bc-tasks li b{grid-column:2;grid-row:2;min-width:0;font-weight:400}
.bt-bc-state{grid-column:3;grid-row:1/3;color:var(--bt-ink-2);font-size:12px;white-space:nowrap}
.bt-bc-log{margin:0;padding:0;list-style:none}
.bt-bc-log li{display:grid;grid-template-columns:84px minmax(0,1fr) 12px;gap:8px;align-items:start;padding:3px 0;color:var(--bt-ink-2);font-size:13px;line-height:19px}
.bt-bc-log time{color:var(--bt-ink-3);font-variant-numeric:tabular-nums;white-space:nowrap}
.bt-bc-log svg{margin-top:4px;color:var(--bt-green)}
.bt-bc-skills{display:flex;flex-wrap:wrap;gap:6px}
.bt-bc-skills span{padding:3px 10px;border-radius:999px;background:var(--bt-hover);color:var(--bt-ink);font-size:12px;line-height:16px}
.bt-bc-say p{margin:0;color:var(--bt-ink);font-size:14px;line-height:22px}
.bt-bc-act{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}
.bt-bc-ask{display:inline-flex;align-items:center;gap:6px;color:var(--bt-ink-2);font-size:12px}
.bt-bc .bt-settings-form{max-width:720px;padding-bottom:28px}
`
