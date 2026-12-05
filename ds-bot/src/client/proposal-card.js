// The Bot proposal card (design §12, #98): Anbot drafts a Bot in its chat, the user
// agrees, changes something or forgets it. The card reads the record from
// `state.proposals` every render, so a revision or a name conflict shows at once.
import { createElement as h, useState } from 'react'
import { BotAvatar } from './mark.js'
import { t } from './i18n.js'
import { CellEmpty } from './cell-empty.js'

// A revision is an ordinary user message in the same conversation; the model reads
// the id from it and calls revise_bot_proposal with only the fields the sentence changes.
export const revisionMessage = (id, text) => `Revise the Bot proposal (id: ${id}): ${text}`

// The card follows its call first; older records without a call id are found by the
// session that submitted them, the newest one first.
export function findProposal(proposals, sessionId, callId) {
  const records = Object.values(proposals ?? {}).filter(record => record !== null && typeof record === 'object')
  if (callId !== undefined) {
    const own = records.find(record => record.callId === callId)
    if (own !== undefined) return own
  }
  return records
    .filter(record => record.sessionId === sessionId)
    .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))[0]
}

function Row({ label, children, wide = false }) {
  return h('div', { className: wide ? 'bt-prop-row bt-prop-row-wide' : 'bt-prop-row' },
    h('span', { className: 'bt-prop-label' }, label),
    h('div', { className: 'bt-prop-value' }, children))
}

function Task({ task }) {
  return h('div', { className: 'bt-prop-task' },
    h('b', null, task.task),
    h('span', null, t('Done when: {text}', { text: task.done })),
    h('span', null, t('Evidence: {text}', { text: task.evidence })))
}

function modelLabel(roster, ref) {
  const served = (roster.models ?? []).find(model => model.ref === ref)
  return served?.name ?? served?.label ?? ref
}

function Lead({ lead }) {
  const bot = lead ?? { id: 'unknown-lead', name: '…', color: 'gray' }
  return h('span', { className: 'bt-prop-lead' }, h(BotAvatar, { bot, size: 18, badge: false, live: false }), h('span', null, bot.name))
}

export function ProposalCard({ proposal, roster, actions, sessionId }) {
  const [text, setText] = useState('')
  const [editing, setEditing] = useState(false)
  if (proposal === null || typeof proposal !== 'object') return null
  const lead = roster.byId?.[proposal.leadId]
  if (proposal.state === 'dropped') return h('p', { className: 'bt-prop-dropped' }, t('All right, not for now.'))
  if (proposal.state === 'created') {
    return h('div', { className: 'bt-prop bt-prop-done', role: 'status' },
      h('span', null, t('{name} is on the team now, under {lead}.', { name: proposal.name, lead: lead?.name ?? '…' })),
      proposal.botId ? h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: () => actions.openSettings('bots', proposal.botId) }, t('See it')) : null)
  }
  const conflict = proposal.conflict === 'name'
  const skills = Array.isArray(proposal.skills) ? proposal.skills : []
  const tasks = Array.isArray(proposal.firstTasks) ? proposal.firstTasks : []
  const changes = Array.isArray(proposal.changes) ? proposal.changes : []
  const send = (event) => {
    event.preventDefault()
    const sentence = text.trim()
    if (sentence === '') return
    void actions.send(sessionId, revisionMessage(proposal.id, sentence))
    setText('')
    setEditing(false)
  }
  const skillValue = skills.length === 0
    ? '—'
    : h('span', { className: 'bt-prop-skills' }, skills.map(skill => h('span', { key: skill.name }, skill.name)))
  const taskValue = tasks.length === 0 ? '—' : tasks.map((task, index) => h(Task, { key: index, task }))
  return h('article', { className: 'bt-prop', 'aria-label': t('A new Bot, as Anbot would set it up') },
    h('h3', null, t('I would set it up like this')),
    h('div', { className: 'bt-prop-grid' },
      h(Row, { label: t('Name') }, h('b', null, proposal.name)),
      h(Row, { label: t('Does') }, proposal.does),
      h(Row, { label: t('Does not') }, proposal.not),
      h(Row, { label: t('Lead') }, h(Lead, { lead })),
      h(Row, { label: t('Its model') }, proposal.model === undefined || proposal.model === null ? '—' : modelLabel(roster, proposal.model)),
      h(Row, { label: t('Skills') }, skillValue),
      h(Row, { label: t('What counts as done') }, proposal.done),
      h(Row, { label: t('Runs on') }, t(proposal.engine === 'local' ? 'Local agent' : 'Model')),
      h(Row, { label: t('First two tasks'), wide: true }, taskValue)),
    h('p', { className: 'bt-prop-why' }, h('span', null, t('Why')), proposal.why),
    proposal.ask ? h('p', { className: 'bt-prop-ask' }, h('span', null, t('Yours to decide')), t('{what}: {value}', { what: proposal.ask.what, value: proposal.ask.value })) : null,
    changes.length > 0
      ? h('p', { className: 'bt-prop-changes' }, `${t('Revised')}: ${changes.map(change => `${t(change.field)} ${change.from} → ${change.to}`).join('; ')}`)
      : null,
    conflict ? h('p', { className: 'bt-prop-conflict' }, t('{name} is already on the team', { name: proposal.name })) : null,
    editing ? h('form', { className: 'bt-prop-edit', onSubmit: send },
      h('input', {
        autoFocus: true, value: text, placeholder: t('What should change? For example: call it 顺风耳, put it under 厨师'),
        'aria-label': t('What should change'), onChange: event => setText(event.target.value),
      }),
      h('button', { type: 'submit', className: 'bt-send bt-soft-sm' }, t('Send'))) : null,
    h('div', { className: 'bt-prop-act' },
      h('button', { type: 'button', className: 'bt-send bt-soft-sm', disabled: conflict, onClick: () => actions.proposalAgree(proposal.id) }, t('Agree')),
      h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: () => setEditing(value => !value) }, t('Change something')),
      h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: () => actions.proposalDrop(proposal.id) }, t('Forget it'))))
}

// The propose_bot call in the transcript. Until the record reaches the roster the
// cell is empty; the roster's proposals field changes when the record lands.
export function ProposalCall({ sessionId, callId, roster, actions }) {
  const record = findProposal(roster.proposals, sessionId, callId)
  if (record === undefined) return h(CellEmpty)
  return h(ProposalCard, { key: record.id, proposal: record, roster, actions, sessionId })
}

export const PROPOSE_CSS = `
.bt-prop{max-width:min(560px, 100%);margin:4px 0 2px;padding:14px 16px 12px;border-radius:16px;background:var(--bt-card);box-shadow:inset 0 0 0 .5px var(--bt-line-2);color:var(--bt-ink);font-size:13px;line-height:19px}
.bt-prop h3{margin:0 0 8px;color:var(--bt-ink);font-size:13px;line-height:19px;font-weight:500}
.bt-prop-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:6px 18px}
.bt-prop-row{display:grid;grid-template-columns:76px minmax(0,1fr);gap:8px;align-items:baseline}
.bt-prop-row-wide{grid-column:1 / -1}
.bt-prop-label{color:var(--bt-ink-3);font-size:12px;line-height:17px}
.bt-prop-value{min-width:0;display:flex;flex-wrap:wrap;align-items:center;gap:4px;color:var(--bt-ink)}
.bt-prop-value b{font-weight:500}
.bt-prop-lead{display:inline-flex;align-items:center;gap:6px;min-width:0}
.bt-prop-skills{display:flex;flex-wrap:wrap;gap:4px}
.bt-prop-skills span{padding:1px 8px;border-radius:999px;background:var(--bt-hover);color:var(--bt-ink);font-size:12px;line-height:16px}
.bt-prop-task{display:flex;flex-direction:column;gap:2px;min-width:0}
.bt-prop-task b{font-weight:500}
.bt-prop-task span{color:var(--bt-ink-2);font-size:12px;line-height:17px}
.bt-prop-why{display:grid;grid-template-columns:76px minmax(0,1fr);gap:8px;margin:10px 0 0;padding-top:8px;border-top:1px solid var(--bt-line);color:var(--bt-ink-2)}
.bt-prop-why span{color:var(--bt-ink-3);font-size:12px;line-height:17px}
.bt-prop-ask{display:grid;grid-template-columns:76px minmax(0,1fr);gap:8px;margin:6px 0 0;padding:6px 10px 6px 0;border-radius:8px;color:var(--bt-ink)}
.bt-prop-ask span{color:var(--bt-warn);font-size:12px;font-weight:500}
.bt-prop-changes{margin:8px 0 0;padding:6px 10px;border-radius:8px;background:var(--bt-hover);color:var(--bt-ink-2);font-size:12px;line-height:17px}
.bt-prop-conflict{margin:8px 0 0;color:var(--bt-warn);font-size:12px;line-height:17px}
.bt-prop-edit{display:flex;gap:6px;margin-top:10px}
.bt-prop-edit input{flex:1;min-width:0;height:32px;padding:0 12px;border:0;border-radius:10px;background:var(--bt-main);box-shadow:inset 0 0 0 1px var(--bt-line-2);color:var(--bt-ink);font:inherit;font-size:13px;outline:none}
.bt-prop-edit input::placeholder{color:var(--bt-ink-3)}
.bt-prop-act{display:flex;gap:6px;margin-top:12px}
.bt-prop-done{display:flex;align-items:center;gap:10px;padding:10px 14px;color:var(--bt-ink)}
.bt-prop-dropped{margin:0;color:var(--bt-ink-2);font-size:13px}
`
