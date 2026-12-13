import { createElement as h, useEffect, useState } from 'react'
import { language, t } from '../../../client/i18n.js'
import { Switch } from '../../ui-kit/client.widgets.js'
import { localizedField } from './plugins-page.js'

// Anbot's own page on DSH's Plugins page (#303, #319): one section under the bundle listing
// every Anbot module, grouped the way the module manifests group them. A module with a switch
// can be turned off here; a core module is built in and says so. The switches write the plugin
// store Anbot's own plugin page reads, so every surface shows the same state.

const EMPTY = []
const ANBOT_PACKAGE = 'ds-bot'
const PREFIX = 'anbot:'

const CATEGORY_ORDER = ['control', 'orchestration', 'workflow', 'memory', 'skills', 'ui']
const CATEGORY_LABEL = {
  control: 'Control',
  orchestration: 'Orchestration',
  workflow: 'Workflow',
  memory: 'Memory',
  skills: 'Skills',
  ui: 'Interface',
}

const chinese = () => language().toLowerCase().startsWith('zh')
const moduleName = module => (chinese() ? module.zh || module.name : module.name)
const moduleDescription = module => (chinese() ? module.zhDescription || module.description : module.description)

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

function FeatureRow({ feature, enabled, onToggle, sub }) {
  const name = featureName(feature)
  const description = featureDescription(feature)
  return h('div', { className: sub ? 'bt-anbot-feat-row bt-anbot-feat-subrow' : 'bt-anbot-feat-row' },
    h('span', { className: 'bt-anbot-feat-what' },
      h('span', { className: 'bt-anbot-feat-name' }, name),
      h('span', { className: 'bt-anbot-feat-hint' }, description || t('An Anbot feature.'))),
    h(Switch, { on: enabled, label: name, onChange: onToggle }))
}

// One module row: a switch when the module can be turned off, a built-in chip when it cannot.
function ModuleRow({ module, feature, onToggle }) {
  const name = moduleName(module)
  const description = moduleDescription(module)
  const control = module.core === true
    ? h('span', { className: 'bt-anbot-feat-tag bt-anbot-feat-builtin' }, t('Built in'))
    : module.switchable === true && feature
      ? h(Switch, { on: feature.enabled !== false, label: name, onChange: on => onToggle(module.switch, on) })
      : null
  return h('div', { className: 'bt-anbot-feat-row' },
    h('span', { className: 'bt-anbot-feat-what' },
      h('span', { className: 'bt-anbot-feat-name' }, name),
      description ? h('span', { className: 'bt-anbot-feat-hint' }, description) : null),
    control)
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

// The page reads the same host list Anbot's own plugin page reads: `modules` is every module,
// `plugins` the rows that carry a switch. The list reloads after a switch so every row shows
// what the host answered, not what the click hoped. `modules` is undefined until the host
// answers, and null from a host that predates the module list and sends only the switch rows.
function useFeatures(actions) {
  const [modules, setModules] = useState(undefined)
  const [features, setFeatures] = useState(EMPTY)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    Promise.resolve(actions.pluginsList()).then(
      view => {
        if (!live) return
        setModules(readModules(view))
        setFeatures(readFeatures(view))
      },
      () => { if (live) setModules(EMPTY) },
    )
    return () => { live = false }
  }, [])
  const setEnabled = (id, enabled) => {
    setError('')
    setFeatures(rows => rows.map(feature => (feature.id === id ? { ...feature, enabled } : feature)))
    Promise.resolve(actions.pluginsToggle(id, enabled))
      .then(() => actions.pluginsList())
      .then(view => {
        setModules(readModules(view))
        setFeatures(readFeatures(view))
      }, () => {
        setFeatures(rows => rows.map(feature => (feature.id === id ? { ...feature, enabled: !enabled } : feature)))
        setError(t('Could not change this plugin.'))
      })
  }
  return { modules, features, error, setEnabled }
}

function readModules(view) {
  if (!Array.isArray(view?.modules)) return null
  return view.modules.filter(module => typeof module?.id === 'string')
}

function readFeatures(view) {
  const items = Array.isArray(view?.plugins) ? view.plugins : EMPTY
  return items.filter(item => typeof item?.id === 'string' && item.id.startsWith(PREFIX) && item.kind === 'provider')
}

function groupModules(modules) {
  const groups = new Map(CATEGORY_ORDER.map(category => [category, []]))
  for (const module of modules) {
    const category = groups.has(module.category) ? module.category : 'ui'
    groups.get(category).push(module)
  }
  return [...groups].filter(([, rows]) => rows.length > 0)
}

function ModuleList({ modules, features, onToggle }) {
  const byId = new Map(features.map(feature => [feature.id, feature]))
  return groupModules(modules).map(([category, rows]) => h('div', { className: 'bt-anbot-feat-group', key: category },
    h('h5', { className: 'bt-anbot-feat-subhead' }, t(CATEGORY_LABEL[category])),
    h('div', { className: 'bt-anbot-feat-list' }, rows.flatMap(module => {
      const rendered = [h(ModuleRow, { key: module.id, module, feature: byId.get(module.switch), onToggle })]
      // A module may serve a second feature that has its own switch (session memory).
      for (const id of Array.isArray(module.extraSwitches) ? module.extraSwitches : EMPTY) {
        const extra = byId.get(id)
        if (extra) {
          rendered.push(h(FeatureRow, {
            key: `${module.id}:${id}`,
            feature: extra,
            enabled: extra.enabled !== false,
            onToggle: on => onToggle(id, on),
            sub: true,
          }))
        }
      }
      return rendered
    }))))
}

// The rows under the Features title. A host that predates the module list sends only the
// switch rows, and the section then draws those, as it did before the module list: a page
// opened across an update keeps its switches.
function featureRows(modules, features, onToggle) {
  if (modules === undefined) return h('p', { className: 'bt-anbot-feat-hint' }, t('Loading…'))
  if ((modules ?? features).length === 0) return h('p', { className: 'bt-anbot-feat-hint' }, t('No features yet.'))
  if (modules === null) {
    return h('div', { className: 'bt-anbot-feat-list' }, features.map(feature => h(FeatureRow, {
      key: feature.id, feature, enabled: feature.enabled !== false, onToggle: on => onToggle(feature.id, on),
    })))
  }
  return h(ModuleList, { modules, features, onToggle })
}

function AnbotFeatures({ actions, useRoster }) {
  const { modules, features, error, setEnabled } = useFeatures(actions)
  return h('div', { className: 'bt-anbot-feat' },
    h(Section, { title: t('Features'), hint: t('Turn an Anbot module off without uninstalling the plugin.') }, featureRows(modules, features, setEnabled)),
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
  '.bt-anbot-feat-group{display:flex;flex-direction:column;gap:2px}',
  '.bt-anbot-feat-subhead{margin:8px 0 0;font-size:11px;line-height:16px;font-weight:600;color:var(--bt-ink-3);text-transform:uppercase;letter-spacing:.04em}',
  '.bt-anbot-feat-list{display:flex;flex-direction:column}',
  '.bt-anbot-feat-row{display:flex;align-items:center;justify-content:space-between;gap:12px;width:100%;padding:8px 0;border:0;border-top:.5px solid var(--bt-line);background:none;color:inherit;font:inherit;text-align:left}',
  '.bt-anbot-feat-subrow{padding-left:18px}',
  '.bt-anbot-feat-link{cursor:pointer;border-radius:6px}',
  '.bt-anbot-feat-link:hover{background:var(--bt-hover)}',
  '.bt-anbot-feat-link:hover .bt-anbot-feat-name{color:var(--bt-accent)}',
  '.bt-anbot-feat-what{display:flex;flex-direction:column;gap:2px;min-width:0}',
  '.bt-anbot-feat-name{font-size:13px;line-height:18px;font-weight:600;color:var(--bt-ink);overflow-wrap:anywhere}',
  '.bt-anbot-feat-hint{margin:0;font-size:12px;line-height:17px;color:var(--bt-ink-2)}',
  '.bt-anbot-feat-tag{flex:none;font-size:11px;line-height:16px;padding:1px 6px;border-radius:6px;background:var(--bt-accent-soft);color:var(--bt-accent)}',
  '.bt-anbot-feat-builtin{background:var(--bt-line);color:var(--bt-ink-3)}',
  '.bt-anbot-feat-error{margin:0;font-size:12px;line-height:17px;color:var(--bt-danger)}',
].join('\n')
