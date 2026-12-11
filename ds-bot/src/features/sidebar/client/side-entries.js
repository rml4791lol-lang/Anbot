import { createElement as h } from 'react'
import { ClockIcon, DexIcon, GridIcon } from '../../../client/icons.js'
import { t } from '../../../client/i18n.js'

// The column's fixed entries, in order. Plugins has no row of its own: it is reached from 工作台. A module never adds a row here: it lives on 工作台,
// which is one of these entries.
export const SIDE_ENTRIES = [
  { id: 'workbench', label: 'Workbench', icon: GridIcon, open: actions => actions.selectPanel('workbench') },
  { id: 'schedules', label: 'Automation', icon: ClockIcon, open: actions => actions.selectPanel('schedules') },
  { id: 'dex', label: 'Dex', icon: DexIcon, open: actions => actions.selectPanel('dex') },
]

// A module page lights 工作台: its panel id starts with `module:`. The runtime page is
// reached from 工作台's 运行 card, so it lights the same entry.
export function panelForEntry(panelId) {
  const id = String(panelId ?? '')
  return id.startsWith('module:') || id === 'insights' ? 'workbench' : id
}

export function sideEntries(activePanel, actions) {
  return SIDE_ENTRIES.map(entry => ({ ...entry, active: panelForEntry(activePanel) === entry.id, open: () => entry.open(actions) }))
}

function SideEntry({ rail, active, icon, label, onClick }) {
  return h('button', {
    type: 'button', className: rail ? 'bt-side-entry rail' : 'bt-side-entry', onClick,
    'aria-label': rail ? label : undefined, title: rail ? label : undefined, 'aria-current': active ? 'page' : undefined,
  }, h('span', { className: 'bt-side-entry-ic', 'aria-hidden': true }, h(icon)), rail ? null : h('span', { className: 'bt-side-entry-label' }, label))
}

export function SideEntries({ rail = false, activePanel, actions }) {
  return sideEntries(activePanel, actions).map(entry => h(SideEntry, {
    key: entry.id, rail, active: entry.active, icon: entry.icon, label: t(entry.label), onClick: entry.open,
  }))
}
