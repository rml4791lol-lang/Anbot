// The workbench's first screen: what is running, grouped by project. The
// module wall stays one step away. The left bar does not grow a module list.
import { createElement as h } from 'react'
import { t } from './i18n.js'
import { relativeShort } from './text.js'
import { taskStatusLabel } from './bot-tasks.js'
import { mattersOf } from './matters-model.js'

function openMatter(actions, item) {
  if (typeof actions?.openSession === 'function' && item.chatId) actions.openSession(item.chatId)
  if (typeof actions?.openTask === 'function' && item.chatId && item.botId && item.id) actions.openTask(item.chatId, item.botId, item.id)
}

function kindOf(item) {
  if (item.status === 'waiting_approval') return 'waiting'
  if (item.active) return 'active'
  if (item.status === 'failed' || item.status === 'interrupted') return 'failed'
  return 'settled'
}

export function MattersView({ roster, actions, onModules }) {
  const model = mattersOf(roster)
  return h('div', { className: 'bt-matters' },
    h('header', { className: 'bt-matters-head' },
      h('h1', null, t('My matters')),
      model.active > 0 ? h('span', { className: 'bt-matters-count' }, t('{count} in progress', { count: model.active })) : null,
      h('button', { type: 'button', className: 'bt-matters-modules', onClick: onModules }, t('Modules')),
      typeof actions?.openPlugins === 'function'
        ? h('button', { type: 'button', className: 'bt-matters-modules', onClick: () => actions.openPlugins() }, t('Plugins'))
        : null),
    model.items.length === 0
      ? h('div', { className: 'bt-matters-empty' },
          h('p', null, t('Nothing is running right now.')),
          h('button', {
            type: 'button', className: 'bt-soft',
            onClick: () => actions?.openSession?.(roster?.mainBotId ?? roster?.bots?.[0]?.id),
          }, t('New task')))
      : model.groups.map(group => {
          const running = group.items.filter(item => item.active).length
          return h('section', { key: group.id || 'ungrouped', className: 'bt-matters-group' },
            h('div', { className: 'bt-matters-group-head' },
              h('h2', null, group.label || t('Ungrouped')),
              running > 0 ? h('span', { className: 'bt-matters-count' }, t('{count} in progress', { count: running })) : null),
            group.items.map(item => h('button', {
              key: `${item.botId}:${item.id}`,
              type: 'button',
              className: 'bt-matters-row',
              'data-kind': kindOf(item),
              onClick: () => openMatter(actions, item),
            },
            h('span', { className: 'bt-matters-line' },
              h('span', { className: 'bt-matters-dot', 'aria-hidden': true }),
              h('span', { className: 'bt-matters-title' }, item.title),
              h('span', { className: 'bt-matters-status' }, taskStatusLabel(item.status))),
            item.step === '' ? null : h('span', { className: 'bt-matters-step' }, item.step),
            h('span', { className: 'bt-matters-meta' },
              item.botName === '' ? null : h('span', null, item.botName),
              item.startedAt === undefined ? null : h('span', null, relativeShort(item.startedAt))),
            item.subtasks.length === 0 ? null : h('span', { className: 'bt-matters-subs' },
              item.subtasks.map(sub => h('span', { key: sub.title, className: 'bt-matters-sub' }, sub.title))))))
        }))
}
