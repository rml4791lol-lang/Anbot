import { createElement as h, useEffect, useState } from 'react'
import { t } from '../../../client/i18n.js'
import { Switch } from '../../ui-kit/client.widgets.js'
import { localizedField } from './plugins-page.js'

// Anbot's own page on DSH's Plugins page (#303): one section under the bundle, listing the
// features that can be switched off without uninstalling the plugin. The switches write the
// plugin store Anbot's own plugin page reads, so every surface shows the same state.

const EMPTY = []
const ANBOT_PACKAGE = 'ds-bot'
const PREFIX = 'anbot:'

const featureName = item => localizedField(item, 'name')
const featureDescription = item => localizedField(item, 'description')

// The section draws its own chrome: the page owns the title and the switch of the bundle,
// and puts the sections after its source block.
function Section({ title, hint, children }) {
  return h('section', { className: 'bt-anbot-feat-section' },
    h('h4', { className: 'bt-anbot-feat-head' }, title),
    hint ? h('p', { className: 'bt-anbot-feat-hint' }, hint) : null,
    children)
}

function FeatureRow({ feature, enabled, onToggle }) {
  const name = featureName(feature)
  const description = featureDescription(feature)
  return h('div', { className: 'bt-anbot-feat-row' },
    h('span', { className: 'bt-anbot-feat-what' },
      h('span', { className: 'bt-anbot-feat-name' }, name),
      h('span', { className: 'bt-anbot-feat-hint' }, description || t('An Anbot feature.'))),
    h(Switch, { on: enabled, label: name, onChange: onToggle }))
}

// One row of a read-only list; the click goes to the page that owns the row.
function ListRow({ label, hint, onClick }) {
  return h('button', {
    type: 'button', className: 'bt-anbot-feat-row bt-anbot-feat-link', onClick,
  }, h('span', { className: 'bt-anbot-feat-what' },
    h('span', { className: 'bt-anbot-feat-name' }, label),
    hint ? h('span', { className: 'bt-anbot-feat-hint' }, hint) : null))
}

// A Main Bot after the first one has a lead page of its own; every Bot has a card page.
function openBot(bot, main, actions) {
  if (main.slice(1).includes(bot.id)) actions.openLead(bot.id)
  else actions.openBot(bot.id)
}

function TeamRows({ useRoster, actions }) {
  const bots = useRoster(snapshot => (Array.isArray(snapshot?.bots) ? snapshot.bots : EMPTY))
  const main = useRoster(snapshot => (Array.isArray(snapshot?.mainBotIds) ? snapshot.mainBotIds : EMPTY))
  const rows = bots.filter(bot => bot && typeof bot.id === 'string' && bot.hidden !== true)
  if (rows.length === 0) return h('p', { className: 'bt-anbot-feat-hint' }, t('No Bots yet.'))
  return h('div', { className: 'bt-anbot-feat-list' }, rows.map(bot => h('button', {
    key: bot.id, type: 'button', className: 'bt-anbot-feat-row bt-anbot-feat-link',
    onClick: () => openBot(bot, main, actions),
  },
  h('span', { className: 'bt-anbot-feat-what' },
    h('span', { className: 'bt-anbot-feat-name' }, bot.name ?? bot.id),
    bot.role ? h('span', { className: 'bt-anbot-feat-hint' }, bot.role) : null),
  main.includes(bot.id) ? h('span', { className: 'bt-anbot-feat-tag' }, t('Main Bot')) : null)))
}

// The features read the same host list Anbot's own plugin page reads, so the rows carry the
// names, descriptions and locales the host already holds. The list reloads after a switch so
// every row shows what the host answered, not what the click hoped.
function useFeatures(actions) {
  const [features, setFeatures] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    Promise.resolve(actions.pluginsList()).then(
      view => { if (live) setFeatures(readFeatures(view)) },
      () => { if (live) setFeatures(EMPTY) },
    )
    return () => { live = false }
  }, [])
  const setEnabled = (id, enabled) => {
    setError('')
    setFeatures(rows => rows?.map(feature => (feature.id === id ? { ...feature, enabled } : feature)) ?? rows)
    Promise.resolve(actions.pluginsToggle(id, enabled))
      .then(() => actions.pluginsList())
      .then(view => setFeatures(readFeatures(view)), () => {
        setFeatures(rows => rows?.map(feature => (feature.id === id ? { ...feature, enabled: !enabled } : feature)) ?? rows)
        setError(t('Could not change this plugin.'))
      })
  }
  return { features, error, setEnabled }
}

function readFeatures(view) {
  const items = Array.isArray(view?.plugins) ? view.plugins : EMPTY
  return items.filter(item => typeof item?.id === 'string' && item.id.startsWith(PREFIX) && item.kind === 'provider')
}

function AnbotFeatures({ actions, useRoster }) {
  const { features, error, setEnabled } = useFeatures(actions)
  const rows = features === null
    ? h('p', { className: 'bt-anbot-feat-hint' }, t('Loading…'))
    : features.length === 0
      ? h('p', { className: 'bt-anbot-feat-hint' }, t('No features yet.'))
      : h('div', { className: 'bt-anbot-feat-list' }, features.map(feature => h(FeatureRow, {
        key: feature.id,
        feature,
        enabled: feature.enabled !== false,
        onToggle: on => setEnabled(feature.id, on),
      })))
  return h('div', { className: 'bt-anbot-feat' },
    h(Section, { title: t('Features'), hint: t('Turn an Anbot module off without uninstalling the plugin.') }, rows),
    error ? h('p', { className: 'bt-anbot-feat-error', role: 'alert' }, error) : null,
    h(Section, { title: t('Bot team') }, h(TeamRows, { useRoster, actions })),
    h(Section, { title: t('Workflows and schedules') },
      h('div', { className: 'bt-anbot-feat-list' },
        h(ListRow, { label: t('Workflows'), onClick: () => actions.selectPanel('workbench') }),
        h(ListRow, { label: t('Scheduled tasks'), onClick: () => actions.openAutomation() }))))
}

// The slot renders on every plugin page, so the section keeps quiet for any subject but the
// Anbot bundle. The bundle's package name is stable in the web build and the desktop app.
function isAnbotBundle(subject) {
  return subject?.kind === 'bundle' && subject.pkg?.name === ANBOT_PACKAGE
}

export function registerAnbotFeatures(ctx, { face }) {
  const component = props => (isAnbotBundle(props.subject) ? h(AnbotFeatures, props) : null)
  return ctx.slots.inject('plugins.detail.section', () => ctx.slots.register({
    name: 'plugins.detail.section',
    id: 'anbot-features',
    order: 100,
    label: () => t('Features'),
    inject: () => ({ ...face() }),
  }, component))
}

export const ANBOT_FEATURES_CSS = [
  '.bt-anbot-feat{display:flex;flex-direction:column;gap:14px;padding:2px 0 4px}',
  '.bt-anbot-feat-section{display:flex;flex-direction:column;gap:2px}',
  '.bt-anbot-feat-head{margin:4px 0 0;font-size:12px;line-height:17px;font-weight:600;color:var(--bt-ink-3)}',
  '.bt-anbot-feat-list{display:flex;flex-direction:column}',
  '.bt-anbot-feat-row{display:flex;align-items:center;justify-content:space-between;gap:12px;width:100%;padding:8px 0;border:0;border-top:.5px solid var(--bt-line);background:none;color:inherit;font:inherit;text-align:left}',
  '.bt-anbot-feat-link{cursor:pointer;border-radius:6px}',
  '.bt-anbot-feat-link:hover{background:var(--bt-hover)}',
  '.bt-anbot-feat-link:hover .bt-anbot-feat-name{color:var(--bt-accent)}',
  '.bt-anbot-feat-what{display:flex;flex-direction:column;gap:2px;min-width:0}',
  '.bt-anbot-feat-name{font-size:13px;line-height:18px;font-weight:600;color:var(--bt-ink);overflow-wrap:anywhere}',
  '.bt-anbot-feat-hint{margin:0;font-size:12px;line-height:17px;color:var(--bt-ink-2)}',
  '.bt-anbot-feat-tag{flex:none;font-size:11px;line-height:16px;padding:1px 6px;border-radius:6px;background:var(--bt-accent-soft);color:var(--bt-accent)}',
  '.bt-anbot-feat-error{margin:0;font-size:12px;line-height:17px;color:var(--bt-danger)}',
].join('\n')
