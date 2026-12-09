// The Bot draft card in a chat (design §12, #98). Anbot drafts a Bot from the user's
// sentence; the user reads it at a glance, opens the detail, changes any part in place,
// and agrees or forgets it. The card is drawn from the record the host keeps
// (`roster.proposals`), so a revision, a taken name or the outcome show at once.
import { createElement as h, useRef, useState } from 'react'
import { BotAvatar } from '../../../client/mark.js'
import { ChevronRightIcon } from '../../../client/icons.js'
import { isLocalRoute } from '../../local-agents/client/agent-routes.js'
import { useMorph } from '../../../client/motion.js'
import { t } from '../../../client/i18n.js'
import { contentText, toolArgs } from '../../../client/text.js'
import { CellEmpty } from '../../../client/cell-empty.js'

const lines = value => (Array.isArray(value) ? value.join('\n') : String(value ?? ''))
const firstLine = value => lines(value).split('\n')[0] ?? ''
// What the draft runs on: the model the user named, else what its first lead runs on. A
// lead on a local agent hands nothing down, since that move is the user's alone.
const modelRefOf = (proposal, roster) => {
  if (proposal.model !== undefined && proposal.model !== null) return proposal.model
  const inherited = roster?.byId?.[proposal.leads?.[0]]?.model
  return inherited !== undefined && !isLocalRoute(inherited) ? inherited : undefined
}
const modelLabel = (roster, ref) => (ref === undefined ? '—' : (roster?.models ?? []).find(model => model.ref === ref)?.name ?? String(ref))
const leadNames = (proposal, roster) => (Array.isArray(proposal.leads) ? proposal.leads : []).map(id => roster?.byId?.[id]?.name ?? id).join(', ') || '—'
const skillNames = proposal => (Array.isArray(proposal.skills) ? proposal.skills : []).map(skill => skill?.name).filter(Boolean)

// The layer read at a glance: the rows of the confirmed prototype.
export function glanceRows(proposal, roster = {}) {
  const spec = proposal.spec ?? {}
  return [
    { key: 'name', label: t('Name'), text: String(proposal.name ?? '') },
    { key: 'spec.domain', label: t('Does'), text: firstLine(spec.domain) },
    { key: 'spec.notResponsible', label: t('Does not'), text: firstLine(spec.notResponsible) },
    { key: 'leads', label: t('Reports to'), text: leadNames(proposal, roster) },
    { key: 'model', label: t('Its model'), text: modelLabel(roster, modelRefOf(proposal, roster)) },
    { key: 'skills', label: t('Skills'), text: skillNames(proposal).join(', ') || '—' },
    { key: 'spec.dod', label: t('What counts as done'), text: firstLine(spec.dod) },
  ].map(row => ({ ...row, all: row.key.startsWith('spec.') ? lines(spec[row.key.slice(5)]) : row.text }))
}

// The layer opened for the detail: the two orders, then the rest of the job contract.
export function detailRows(proposal) {
  const spec = proposal.spec ?? {}
  const tasks = (Array.isArray(proposal.firstTasks) ? proposal.firstTasks : []).slice(0, 2)
  return [
    ...tasks.map((task, index) => ({ key: `firstTasks.${index}`, label: t(index === 0 ? 'First order' : 'Second order'), text: String(task?.task ?? ''), task })),
    ...[['inputs', 'Inputs'], ['deliverables', 'Deliverables'], ['escalation', 'Escalation'], ['stopRules', 'Stop rules']]
      .map(([field, label]) => ({ key: `spec.${field}`, label: t(label), text: lines(spec[field]) || '—' })),
  ].map(row => ({ ...row, all: row.text }))
}

// A change made on the card goes to Anbot as the user's message, one line per part. While
// another draft waits in the same chat the line names the draft it changes, in quotes.
export function rowMessage({ proposal, label, value, named }) {
  return named
    ? t('{label} of "{name}": {value}', { label, name: proposal.name, value })
    : t('{label}: {value}', { label, value })
}

// The card follows its own call first; a record without a call id is found by the chat
// that submitted it, the newest one first.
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
const rivals = (proposals, sessionId, id) => Object.values(proposals ?? {})
  .some(record => record?.id !== id && record?.state === 'proposed' && record?.sessionId === sessionId)

function Row({ label, wide = false, className = '', children }) {
  return h('div', { className: ['bt-prop-row', wide ? 'bt-prop-row-wide' : '', className].filter(Boolean).join(' ') },
    h('span', { className: 'bt-prop-label' }, label),
    h('div', { className: 'bt-prop-value' }, children))
}

// One input with the part's current text: Enter or Send posts the change, Escape closes it.
function Editor({ label, text, area, disabled, onChange, onSubmit, onCancel, placeholder }) {
  const stop = event => { event.preventDefault(); event.stopPropagation(); onCancel() }
  return h('form', { className: 'bt-prop-row-edit', onSubmit: (event) => { event.preventDefault(); if (!disabled) onSubmit() }, onKeyDown: (event) => { if (event.key === 'Escape') stop(event) } },
    area
      ? h('textarea', { autoFocus: true, value: text, rows: Math.min(6, text.split('\n').length + 1), 'aria-label': label, placeholder, onChange: event => onChange(event.target.value) })
      : h('input', { autoFocus: true, value: text, 'aria-label': label, placeholder, onChange: event => onChange(event.target.value) }),
    h('button', { type: 'submit', className: 'bt-send bt-soft-sm', disabled }, t('Send')),
    h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: onCancel }, t('Cancel')))
}

function Part({ row, children, start }) {
  return h('button', { type: 'button', className: 'bt-prop-row bt-prop-part', 'aria-label': t('Change {label}', { label: row.label }), onClick: () => start(row) },
    h('span', { className: 'bt-prop-label' }, row.label),
    h('div', { className: 'bt-prop-value' }, children))
}

export function ProposalCard({ proposal, roster, actions, sessionId }) {
  // `editing` is the part being changed ('free' for a sentence of the user's own), with its text.
  const [more, setMore] = useState(false)
  const [editing, setEditing] = useState(null)
  const card = useRef(null)
  useMorph(card, `${more}:${editing?.key ?? ''}`)
  if (proposal === null || typeof proposal !== 'object') return null
  if (proposal.state === 'dropped') return h('p', { className: 'bt-prop-dropped' }, t('All right, not for now.'))
  if (proposal.state === 'created') {
    return h('div', { className: 'bt-prop bt-prop-done', role: 'status' },
      h('span', null, t('{name} is on the team now, under {lead}.', { name: proposal.name, lead: leadNames(proposal, roster) })),
      proposal.botId && typeof actions.openBot === 'function'
        ? h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: () => actions.openBot(proposal.botId) }, t('See it'))
        : null)
  }

  const glance = glanceRows(proposal, roster)
  const detail = detailRows(proposal)
  const named = rivals(roster.proposals, sessionId, proposal.id)
  const open = row => setEditing({ key: row.key, label: row.label, text: row.all })
  const close = () => setEditing(null)
  const send = () => {
    const value = editing.text.trim()
    if (value === '') return
    void actions.send(sessionId, editing.key === 'free' ? value : rowMessage({ proposal, label: editing.label, value, named }))
    close()
  }
  const editor = row => h(Row, { label: row.label },
    h(Editor, { label: row.label, text: editing.text, area: row.all.includes('\n'), disabled: editing.text.trim() === '', onChange: text => setEditing({ ...editing, text }), onSubmit: send, onCancel: close }))
  const valueOf = row => (row.key === 'leads'
    ? [h(BotAvatar, { key: 'avatar', bot: roster.byId?.[proposal.leads[0]] ?? { name: '…', color: 'gray' }, size: 18, badge: false, live: false }), row.text]
    : row.key === 'skills' && row.text !== '—'
      ? [h('span', { key: 'pills', className: 'bt-prop-skills' }, skillNames(proposal).map(name => h('span', { key: name }, name)))]
      : row.key === 'name' ? [h('b', { key: 'name' }, row.text)] : row.text)
  // What is the user's own to decide; the Agree on the card is the answer to each.
  const decides = [
    ...(proposal.workDir ? [t('{what}: {value}', { what: t('A working folder of its own'), value: proposal.workDir })] : []),
    ...(proposal.ask ? [t('{what}: {value}', { what: proposal.ask.what, value: proposal.ask.value })] : []),
  ]
  const changes = Array.isArray(proposal.changes) ? proposal.changes : []
  const taken = proposal.conflict === 'name'
  const order = row => (editing?.key === row.key ? editor(row)
    : h(Part, { key: row.key, row, start: open },
      row.task ? [h('span', { key: 'task', className: 'bt-prop-task' },
        h('b', null, row.task.task),
        h('span', null, t('Done when: {text}', { text: row.task.done })),
        h('span', null, t('Evidence: {text}', { text: row.task.evidence }))) ] : [row.text === '—' ? '—' : row.text]))

  return h('article', { ref: card, className: 'bt-prop', 'aria-label': t('A new Bot, as Anbot would set it up') },
    h('div', { className: 'bt-prop-head' },
      h('h3', null, t('I would set it up like this')),
      h('button', { type: 'button', className: 'bt-prop-more', 'aria-expanded': more, onClick: () => setMore(value => !value) },
        h('span', { className: 'bt-prop-more-caret', 'data-open': more || undefined, 'aria-hidden': true }, h(ChevronRightIcon)),
        more ? t('Show less') : t('Details'))),
    h('div', { className: 'bt-prop-grid' }, glance.map(row => (editing?.key === row.key ? editor(row) : h(Part, { key: row.key, row, start: open }, valueOf(row))))),
    h('p', { className: 'bt-prop-why' }, h('span', null, t('Why this way')), h('span', null, proposal.why)),
    more ? h('div', { className: 'bt-prop-more-detail' },
      h('h4', { className: 'bt-prop-sub' }, t('First two orders')),
      detail.filter(row => row.task !== undefined).map(order),
      h('h4', { className: 'bt-prop-sub' }, t('The rest of the job')),
      detail.filter(row => row.task === undefined).map(order)) : null,
    decides.length > 0 ? h('div', { className: 'bt-prop-ask' }, h('span', null, t('Yours to decide')), h('div', null, decides.map(line => h('p', { key: line }, line)))) : null,
    changes.length > 0
      ? h('p', { className: 'bt-prop-changes' }, `${t('Revised')}: ${changes.map(change => `${t(change.field)} ${change.from} → ${change.to}`).join('; ')}`)
      : null,
    taken ? h('p', { className: 'bt-prop-conflict', role: 'alert' }, t('{name} is already on the team', { name: proposal.name })) : null,
    editing?.key === 'free'
      ? h('form', { className: 'bt-prop-edit', onSubmit: (event) => { event.preventDefault(); send() }, onKeyDown: (event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close() } } },
        h('input', {
          autoFocus: true, value: editing.text, placeholder: t('What should change? For example: call it 顺风耳, put it under 厨师'),
          'aria-label': t('What should change'), onChange: event => setEditing({ ...editing, text: event.target.value }),
        }),
        h('button', { type: 'submit', className: 'bt-send bt-soft-sm', disabled: editing.text.trim() === '' }, t('Send')))
      : null,
    h('div', { className: 'bt-prop-act' },
      h('button', { type: 'button', className: 'bt-send bt-soft-sm', disabled: taken, onClick: () => actions.proposalAgree(proposal.id) }, t('Agree')),
      h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: () => setEditing(editing?.key === 'free' ? null : { key: 'free', label: '', text: '' }) }, t('Change something')),
      h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: () => actions.proposalDrop(proposal.id) }, t('Forget it'))))
}

// The propose_bot call in the transcript. Until its record reaches the roster the cell is
// empty; a call that proposed nothing, or whose record is gone, leaves one line.
export function ProposalCall({ sessionId, callId, call, roster, actions }) {
  const record = findProposal(roster.proposals, sessionId, callId)
  if (record !== undefined) return h(ProposalCard, { key: record.id, proposal: record, roster, actions, sessionId })
  if (call?.kind !== 'tool-result') return h(CellEmpty)
  const result = contentText(call.content).trim()
  if (result.startsWith('Not proposed:')) return h('div', { className: 'bt-event' }, result.slice('Not proposed:'.length).trim())
  return h('div', { className: 'bt-event' }, t('Drafted {name}', { name: toolArgs(call).text('name') || t('a Bot') }))
}

export const PROPOSE_CSS = `
.bt-prop{max-width:min(560px,100%);margin:4px 0 2px;padding:14px 16px 12px;border-radius:16px;background:var(--bt-card);box-shadow:inset 0 0 0 .5px var(--bt-line-2);color:var(--bt-ink);font-size:13px;line-height:19px;overflow:hidden}
.bt-prop h3{margin:0 0 8px;color:var(--bt-ink);font-size:13px;line-height:19px;font-weight:500}
.bt-prop-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px}
.bt-prop-head h3{margin:0}
.bt-prop-more{display:inline-flex;align-items:center;gap:2px;height:28px;margin:-5px -6px -5px 0;padding:0 6px;border:0;border-radius:8px;background:none;color:var(--bt-ink-3);font:inherit;font-size:12px;line-height:17px;cursor:pointer;transition:background-color .12s ease,color .12s ease}
.bt-prop-more:hover{background:var(--bt-hover);color:var(--bt-ink)}
.bt-prop-more-caret{display:inline-flex;transition:transform .16s ease}
.bt-prop-more-caret[data-open]{transform:rotate(90deg)}
.bt-prop-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(240px,100%),1fr));gap:2px 18px}
.bt-prop-row{display:grid;grid-template-columns:76px minmax(0,1fr);gap:8px;align-items:baseline;min-width:0;margin:0 -8px;padding:2px 8px;border-radius:8px}
.bt-prop-label{color:var(--bt-ink-3);font-size:12px;line-height:17px}
.bt-prop-value{min-width:0;display:flex;flex-wrap:wrap;align-items:center;gap:4px;color:var(--bt-ink);white-space:pre-wrap;overflow-wrap:anywhere}
.bt-prop-value b{font-weight:500}
.bt-prop-skills{display:flex;flex-wrap:wrap;gap:4px}
.bt-prop-skills span{padding:1px 8px;border-radius:999px;background:var(--bt-hover);color:var(--bt-ink);font-size:12px;line-height:16px}
.bt-prop-task{display:flex;flex-direction:column;gap:2px;min-width:0}
.bt-prop-task b{font-weight:500}
.bt-prop-task span{color:var(--bt-ink-2);font-size:12px;line-height:17px}
.bt-prop-part{border:0;background:none;font:inherit;color:inherit;text-align:left;cursor:pointer;transition:background-color .12s ease}
.bt-prop-part:hover{background:var(--bt-hover)}
.bt-prop-part:focus-visible,.bt-prop-more:focus-visible{outline:2px solid var(--bt-accent);outline-offset:2px}
.bt-prop-row-edit{display:flex;flex:1;align-items:center;gap:6px;min-width:0;margin:0 -8px;padding:2px 8px}
.bt-prop-row-edit input,.bt-prop-row-edit textarea{flex:1;min-width:0;min-height:32px;padding:4px 12px;border:0;border-radius:10px;background:var(--bt-main);box-shadow:inset 0 0 0 1px var(--bt-line-2);color:var(--bt-ink);font:inherit;font-size:13px;outline:none;resize:vertical}
.bt-prop-row-edit input::placeholder,.bt-prop-row-edit textarea::placeholder,.bt-prop-edit input::placeholder{color:var(--bt-ink-3)}
.bt-prop-why{display:grid;grid-template-columns:76px minmax(0,1fr);gap:8px;margin:10px 0 0;padding-top:8px;border-top:1px solid var(--bt-line);color:var(--bt-ink-2)}
.bt-prop-why span:first-child{color:var(--bt-ink-3);font-size:12px;line-height:17px}
.bt-prop-more-detail{display:flex;flex-direction:column;gap:2px;margin-top:8px;padding-top:8px;border-top:1px solid var(--bt-line);animation:bt-veil-in .22s ease-out}
.bt-prop-sub{margin:4px 0 2px;color:var(--bt-ink-3);font-size:12px;line-height:17px;font-weight:500}
.bt-prop-ask{display:grid;grid-template-columns:76px minmax(0,1fr);gap:8px;margin:8px 0 0;padding:6px 10px 6px 0;border-radius:8px;color:var(--bt-ink)}
.bt-prop-ask span{color:var(--bt-warn);font-size:12px;font-weight:500}
.bt-prop-ask p{margin:0}
.bt-prop-changes{margin:8px 0 0;padding:6px 10px;border-radius:8px;background:var(--bt-hover);color:var(--bt-ink-2);font-size:12px;line-height:17px;overflow-wrap:anywhere}
.bt-prop-conflict{margin:8px 0 0;color:var(--bt-warn);font-size:12px;line-height:17px}
.bt-prop-edit{display:flex;gap:6px;margin-top:10px}
.bt-prop-edit input{flex:1;min-width:0;height:32px;padding:0 12px;border:0;border-radius:10px;background:var(--bt-main);box-shadow:inset 0 0 0 1px var(--bt-line-2);color:var(--bt-ink);font:inherit;font-size:13px;outline:none}
.bt-prop-act{display:flex;gap:6px;margin-top:12px}
.bt-prop-done{display:flex;align-items:center;gap:10px;padding:10px 14px;border-radius:16px;background:var(--bt-card);box-shadow:inset 0 0 0 .5px var(--bt-line-2);color:var(--bt-ink);font-size:13px;line-height:19px}
.bt-prop-dropped{margin:0;color:var(--bt-ink-2);font-size:13px;line-height:19px}
@media (prefers-reduced-motion:reduce){.bt-prop-more-caret,.bt-prop-part,.bt-prop-more{transition:none}.bt-prop-more-detail{animation:none}}
`
