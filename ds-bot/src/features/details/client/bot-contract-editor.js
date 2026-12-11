import { createElement as h, useState } from 'react'
import { ChevronRightIcon } from '../../../client/icons.js'
import { InlineText } from '../../bot-settings/client.bot-settings.js'
import { t } from '../../../client/i18n.js'

// The fields of a job contract, in the order the editor shows them. Each is one line
// per item; a field saved as one piece of text reads back as the same lines.
const FIELDS = [
  ['domain', 'Domain'],
  ['notResponsible', 'Not responsible for'],
  ['inputs', 'Inputs'],
  ['deliverables', 'Deliverables'],
  ['dod', 'Definition of done'],
  ['escalation', 'Escalation'],
  ['stopRules', 'Stop rules'],
]

const linesOf = value => (Array.isArray(value) ? value : value === undefined ? [] : [value]).join('\n')
const itemsOf = text => text.split('\n').map(line => line.trim()).filter(Boolean)
const ITEMS_MAX = 12
const FIELD_MAX = 600

// The Bot's job contract in its details, folded to one line until opened. A field saves
// on blur like the Bot's other details; the host keeps the fields the editor leaves out.
export function BotContractEditor({ bot, actions, run, readOnly }) {
  const [open, setOpen] = useState(false)
  const spec = bot.spec ?? {}
  const set = Object.values(spec).filter(Boolean).length
  const save = (name, text) => run(actions.saveBotContract(bot.id, { [name]: itemsOf(text) }))
  return h('section', { className: 'bt-contract', 'aria-label': t('Job contract') },
    h('button', {
      type: 'button', className: 'bt-contract-head', 'aria-expanded': open || undefined,
      onClick: () => setOpen(value => !value),
    },
    h('span', { className: 'bt-contract-chevron', 'data-open': open || undefined, 'aria-hidden': true }, h(ChevronRightIcon)),
    h('span', { className: 'bt-section-title' }, t('Job contract')),
    h('span', { className: 'bt-contract-count' }, set === 0 ? t('Not set') : t('{count} of {total} fields', { count: set, total: FIELDS.length }))),
    open ? h('div', { className: 'bt-contract-body' },
      h('p', { className: 'bt-note' }, t('What this Bot owns, hands back, and treats as done. One line per item, up to {items} lines and {max} characters.', { items: ITEMS_MAX, max: FIELD_MAX })),
      FIELDS.map(([name, label]) => h('label', { key: name, className: 'bt-set-row bt-bs-row bt-bs-stack' },
        h('span', { className: 'bt-bs-label' }, t(label)),
        readOnly
          ? h('span', { className: 'bt-contract-text' }, linesOf(spec[name]) || '—')
          : h(InlineText, { label: t(label), value: linesOf(spec[name]), multiline: true, maxLength: FIELD_MAX, className: 'bt-bs-input bt-bs-area', onSave: text => save(name, text) })))) : null)
}

export const BOT_CONTRACT_CSS = `
.bt-contract{margin-top:18px}
.bt-contract-head{display:flex;align-items:center;gap:8px;width:100%;padding:0 0 6px;border:0;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer}
.bt-contract-head .bt-section-title{margin:0}
.bt-contract-chevron{display:inline-flex;color:var(--bt-ink-3);transition:transform .16s ease}
.bt-contract-chevron[data-open]{transform:rotate(90deg)}
.bt-contract-count{margin-left:auto;font-size:12px;line-height:16px;color:var(--bt-ink-3)}
.bt-contract-body{display:flex;flex-direction:column;gap:10px}
.bt-contract-body .bt-note{margin:0 0 2px}
.bt-contract-text{white-space:pre-wrap;font-size:13px;line-height:19px;color:var(--bt-ink-2)}
@media (prefers-reduced-motion:reduce){.bt-contract-chevron{transition:none}}
`
