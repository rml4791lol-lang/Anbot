// The Bot's own tool switches: which tools this Bot may use. The host owns the
// list (every tool the runtime registers, which is more than one turn is
// offered) and the switch; this card reads it and flips one switch at a time.
import { createElement as h, useEffect, useState } from 'react'
import { call } from '../../../client/api.js'
import { t, language } from '../../../client/i18n.js'
import { Switch } from '../../ui-kit/client.widgets.js'

// A tool's description is a paragraph; the row shows its first sentence, and the
// whole text stays in the row's tooltip.
const shortText = text => {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (flat === '') return ''
  const stop = flat.search(/[.!?](\s|$)/)
  const first = stop === -1 ? flat : flat.slice(0, stop + 1)
  return first.length > 180 ? `${first.slice(0, 179)}…` : first
}

// A group is named in the host's own words, in the language the interface reads
// in; the two plain groups are Anbot's own.
const groupTitle = group => {
  if (group.id === 'anbot') return t('Anbot tools')
  if (group.id === 'dsh') return t('DSH tools')
  const lang = String(language?.() ?? 'en').toLowerCase()
  const locales = group.locales
  if (locales && typeof locales === 'object') {
    const exact = locales[lang]?.name
    if (exact) return exact
    const base = lang.split('-')[0]
    const primary = locales[base]?.name
    if (primary) return primary
  }
  return group.label ?? group.id
}

export function BotToolsCard({ bot, Card }) {
  const [view, setView] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const botId = bot?.id
  useEffect(() => {
    if (botId === undefined) return undefined
    let live = true
    call('bot-tools', { botId }).then(
      value => { if (live) { setView(value); setError('') } },
      failure => { if (live) setError(failure?.message ?? String(failure)) },
    )
    return () => { live = false }
  }, [botId])

  const write = async (endpoint, payload) => {
    setBusy(true)
    try {
      const value = await call(endpoint, { botId, ...payload })
      setView(value)
      setError('')
    } catch (failure) {
      setError(failure?.message ?? String(failure))
    } finally {
      setBusy(false)
    }
  }

  if (error !== '' && view === null) {
    return h(Card, { title: t('Tools') },
      h('div', { className: 'bt-set-row' }, h('span', { className: 'bt-danger bt-set-hint', role: 'alert' }, error)))
  }
  if (view === null) {
    return h(Card, { title: t('Tools') },
      h('div', { className: 'bt-set-row' }, h('span', { className: 'bt-set-hint' }, t('Loading…'))))
  }
  // A Bot on a local agent route runs the CLI's own tools under the CLI's own
  // permission system, so a switch here would do nothing.
  if (view.localAgent) {
    return h(Card, { title: t('Tools') },
      h('div', { className: 'bt-set-row' },
        h('span', { className: 'bt-set-hint' }, t('This Bot runs on a local agent, so its tools are the CLI\'s own. The switches here do not reach them.'))))
  }

  const titleOf = id => {
    const group = view.groups.find(item => item.id === id)
    return group === undefined ? id : groupTitle(group)
  }
  const offCount = view.groups.reduce((total, group) => total + group.tools.filter(tool => tool.on === false).length, 0)

  return h(Card, { title: t('Tools') },
    h('div', { className: 'bt-set-row' },
      h('span', { className: 'bt-set-hint' }, t('A tool that is off is not offered to the model and a call to it is refused. It takes effect at the next call, even in a turn that is already running, and the model is not offered it from the next request on. A call that is already running is not interrupted.'))),
    view.live === false
      ? h('div', { className: 'bt-set-row' },
        h('span', { className: 'bt-set-hint' }, t('This Bot has no live Session, so this list is the default tool set.')))
      : null,
    h('div', { className: 'bt-set-row' },
      h('span', { className: 'bt-set-hint' }, t('Connector tools are in the Bot details\' Connectors, and capability tools in Capabilities below.'))),
    view.ignored.length > 0
      ? h('div', { className: 'bt-set-row' },
        h('span', { className: 'bt-set-hint' }, t('Some saved tools no longer exist and are ignored. They leave the saved list the next time you change a switch here.')))
      : null,
    h('div', { className: 'bt-set-row bt-bs-row' },
      h('span', { className: 'bt-set-copy' },
        h('span', { className: 'bt-bs-label' }, t('Tools')),
        h('span', { className: 'bt-set-hint' }, offCount === 0 ? t('Every tool is on.') : t('Tools off: {count}', { count: offCount }))),
      h('span', { className: 'bt-set-control' },
        h('button', {
          type: 'button',
          className: 'bt-soft bt-soft-sm',
          disabled: busy || offCount === 0,
          onClick: () => { void write('bot-tools-reset', {}) },
        }, t('Turn all on')))),
    view.groups.map(group => h('details', { key: group.id, className: 'bt-bs-skills-fold' },
      h('summary', { className: 'bt-bs-skills-summary' },
        h('span', null, groupTitle(group)),
        h('span', { className: 'bt-set-hint' }, String(group.tools.length))),
      group.tools.map(tool => {
        const blocked = tool.blocked === true
        // An idle Bot cannot confirm that a saved name still exists, so the row says
        // that instead of leaving the description blank.
        const hint = blocked
          ? t('Off with the {name} feature. Turn the feature back on in Settings → Plugins → Bot access.', { name: titleOf(tool.blockedBy) })
          : tool.unconfirmed === true
            ? t('No live Session, so the runtime cannot confirm this tool still exists.')
            : shortText(tool.description)
        return h('div', { key: tool.name, className: 'bt-set-row bt-bs-row', title: tool.description },
          h('span', { className: 'bt-set-copy' },
            h('span', { className: 'bt-bs-label' }, tool.name),
            hint ? h('span', { className: 'bt-set-hint' }, hint) : null),
          h(Switch, {
            on: tool.on === true,
            label: tool.name,
            disabled: busy || blocked,
            onChange: next => { void write('bot-tool-toggle', { name: tool.name, enabled: next }) },
          }))
      }))),
    error !== '' ? h('div', { className: 'bt-set-row' }, h('span', { className: 'bt-danger bt-set-hint', role: 'alert' }, error)) : null)
}
