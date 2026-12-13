// Anbot's settings pages as sections of DSH's own settings modal (native fusion, #292).
// DSH's ui-settings-general owns the modal and its General section; Anbot adds one section
// per page and draws that page embedded, without its own rail, and routes the page-internal
// navigation inside the section. The label is a thunk and the sections are registered again
// when the interface language changes, so the nav follows the language.
import { createElement as h, useMemo, useState } from 'react'
import { t } from '../../../client/i18n.js'
import { NotificationsRow } from '../../notify/client.notifications.js'
import { SettingsDialog, PAGE_ICONS } from './settings.js'

// The page each section opens, its position among DSH's own sections (account -10, general 0,
// models 10, plugins 15, agent-presets 20), and the nav label. Ids avoid DSH's own section
// ids: Anbot's General, Models and Plugins pages are not those sections.
export const SETTINGS_SECTIONS = [
  { id: 'overview', order: 1, label: 'Overview', page: 'overview', icon: 'overview' },
  { id: 'anbot', order: 2, label: 'Anbot', page: 'general', icon: 'general' },
  { id: 'model-routes', order: 11, label: 'Model routes', page: 'models', icon: 'models' },
  { id: 'appearance', order: 12, label: 'Appearance', page: 'appearance', icon: 'appearance' },
  { id: 'plugin-catalog', order: 16, label: 'Plugin catalog', page: 'plugins', icon: 'plugins' },
  { id: 'team', order: 21, label: 'Team', page: 'bots', icon: 'bots' },
  { id: 'connect', order: 22, label: 'Connect', page: 'connectors', icon: 'connectors' },
  { id: 'tools', order: 23, label: 'Tools', page: 'computer', icon: 'capabilities' },
  { id: 'usage', order: 24, label: 'Usage', page: 'usage', icon: 'usage' },
  { id: 'storage', order: 25, label: 'Storage', page: 'storage', icon: 'storage' },
  { id: 'about', order: 90, label: 'About Anbot', page: 'about', icon: 'about' },
]

// One Anbot page inside DSH's modal. Anbot's own navigation (a storage row that opens usage,
// a back link) moves between pages of this section instead of opening Anbot's dialog on top.
function AnbotSettingsSection({ section, actions, useRoster, useUpdate }) {
  const roster = useRoster(value => value)
  const [route, setRoute] = useState({ page: section.page, id: null })
  const local = useMemo(() => ({
    ...actions,
    openSettings: (page, id) => setRoute({ page: page ?? section.page, id: id ?? null }),
  }), [actions, section.page])
  return h(SettingsDialog, {
    page: route.page,
    id: route.id,
    roster,
    actions: local,
    useUpdate,
    embedded: true,
    partsInSection: true,
  })
}

function sectionIcon(icon) {
  return function AnbotSectionIcon({ size }) {
    return h(PAGE_ICONS[icon], { size })
  }
}

// This window's own notification switches are the one General row Anbot still adds; DSH
// contributes the code work view, version and desktop update rows itself.
function installGeneralItems(ctx, offs) {
  offs.push(ctx.slots.inject('settings.general.item', () => ctx.slots.register({
    name: 'settings.general.item', id: 'notifications', order: 5,
  }, NotificationsRow)))
}

// Registers the sections, their nav icons and the General rows; the section registrations
// are made again on every interface-language change (the modal is DSH's, so its own rows
// re-project on a locale revision and Anbot's follow by being new entries).
export function installSettingsSections(ctx, { face }) {
  const offs = []
  const fibers = []
  let registrations = []
  const register = () => {
    for (const off of registrations) off()
    registrations = []
    for (const section of SETTINGS_SECTIONS) {
      const Icon = sectionIcon(section.icon)
      registrations.push(ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section',
        id: section.id,
        order: section.order,
        label: () => t(section.label),
        inject: () => ({ ...face(), section }),
      }, AnbotSettingsSection)))
      registrations.push(ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
        name: 'settings.section.icon', id: section.id,
      }, Icon)))
    }
  }
  register()
  installGeneralItems(ctx, offs)
  fibers.push(ctx.inject(['locale'], (scope) => scope.effect(() => {
    const stop = scope.locale.subscribe(() => register())
    return () => stop()
  }, 'anbot: settings sections follow the language')))
  return () => {
    for (const off of registrations) off()
    for (const off of offs) off()
    for (const fiber of fibers) fiber.dispose()
  }
}
