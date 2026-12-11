// The storage page. It answers two things only: it renders the summary the host built from
// the providers, and it hands the user's click back as an action. It never reads a folder,
// never decides what may be deleted, and never names another module's path.
import { createElement as h, useCallback, useEffect, useRef, useState } from 'react'
import { Switch } from '../../bot-settings/client.bot-settings.js'
import { dateLocale, t } from '../../../client/i18n.js'
import { STORAGE_CSS } from './storage-css.js'
import { cleanStorage, loadStorage, recountStorage, revealStorage, setSmartClean } from './storage-data.js'

// A count of what a provider holds reads as one phrase: "3 conversations", not "3".
const UNIT_ONE = {
  conversation: 'One conversation',
  backup: 'One backup',
  worktree: 'One worktree',
  file: 'One file',
  folder: 'One folder',
  plugin: 'One plugin',
}
const UNIT_MANY = {
  conversation: '{count} conversations',
  backup: '{count} backups',
  worktree: '{count} worktrees',
  file: '{count} files',
  folder: '{count} folders',
  plugin: '{count} plugins',
}

const countedOf = (row) => {
  if (row.items === undefined) return row.text
  const one = UNIT_ONE[row.unit]
  const many = UNIT_MANY[row.unit]
  const items = row.items === 1
    ? (one === undefined ? t('One item') : t(one))
    : (many === undefined ? t('{count} items', { count: row.items }) : t(many, { count: row.items }))
  return row.text === undefined ? items : row.text + ' · ' + items
}

const clockOf = (at) => {
  try {
    return new Date(at).toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' })
  } catch {
    return ''
  }
}

function Row({ row, color, busy, asking, onAsk, onClean, onReveal, onManage }) {
  const working = busy === row.id
  const confirm = asking === row.id
  const meta = countedOf(row)
  const lines = [
    h('div', { className: 'bt-storage-row-top', key: 'top' },
      h('span', { className: 'bt-storage-row-name' }, t(row.name)),
      h('span', { className: 'bt-storage-row-meta' }, meta)),
    h('p', { className: 'bt-storage-row-what', key: 'what' }, t(row.what)),
  ]
  if (row.failed) {
    lines.push(h('p', { className: 'bt-storage-row-failed', key: 'failed' }, t('Could not count this one: {reason}', { reason: row.error })))
  } else if (row.cleanable) {
    // What cleaning costs is on the row itself, before any button is pressed.
    lines.push(h('p', { className: 'bt-storage-row-loss', key: 'loss' }, t('Cleaning it loses: {loss}', { loss: t(row.loss) })))
  } else if (row.noCleanBecause) {
    lines.push(h('p', { className: 'bt-storage-row-why', key: 'why' }, t(row.noCleanBecause)))
  }
  if (confirm) {
    lines.push(h('div', { className: 'bt-storage-confirm', key: 'confirm' },
      h('p', {}, t(row.loss)),
      h('div', { className: 'bt-storage-confirm-actions' },
        h('button', { type: 'button', className: 'bt-storage-btn', onClick: () => onAsk(undefined) }, t('Cancel')),
        h('button', { type: 'button', className: 'bt-storage-btn bt-storage-danger', disabled: working, onClick: () => onClean(row.id, true) }, t('Clean it up')))))
  }
  const action = h('div', { className: 'bt-storage-row-action', key: 'action' }, [
    row.cleanable && !confirm
      ? h('button', {
        type: 'button',
        className: 'bt-storage-btn',
        disabled: working || row.bytes === 0,
        onClick: () => (row.needsConfirm ? onAsk(row.id) : onClean(row.id, false)),
        key: 'clean',
      }, working ? t('Cleaning…') : t('Clean up now'))
      : null,
    row.action === 'reveal'
      ? h('button', { type: 'button', className: 'bt-storage-btn', onClick: () => onReveal(row.id), key: 'reveal' }, t('Open folder'))
      : null,
    row.action === 'manage'
      ? h('button', { type: 'button', className: 'bt-storage-btn', onClick: () => onManage(row), key: 'manage' }, t('Manage'))
      : null,
  ].filter(Boolean))
  return h('div', { className: 'bt-storage-row', 'data-provider': row.id },
    h('span', { className: 'bt-storage-dot', 'data-color': color, 'aria-hidden': true }),
    h('div', { className: 'bt-storage-row-body' }, lines),
    action)
}

export function StoragePage({ onManage }) {
  const [summary, setSummary] = useState(undefined)
  const [error, setError] = useState(undefined)
  const [notice, setNotice] = useState(undefined)
  const [busy, setBusy] = useState(undefined)
  const [asking, setAsking] = useState(undefined)
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])

  const show = useCallback((next) => {
    if (!alive.current || next === undefined) return
    setSummary(next)
  }, [])

  const load = useCallback(() => {
    const run = async () => {
      try {
        show(await loadStorage())
      } catch (failure) {
        if (alive.current) setError(failure.message)
      }
    }
    void run()
  }, [show])

  useEffect(load, [load])

  const recount = async () => {
    setError(undefined)
    setNotice(undefined)
    setBusy('recount')
    try {
      show(await recountStorage())
    } catch (failure) {
      if (alive.current) setError(failure.message)
    } finally {
      if (alive.current) setBusy(undefined)
    }
  }

  const clean = async (id, confirm) => {
    setError(undefined)
    setNotice(undefined)
    setBusy(id)
    try {
      const answer = await cleanStorage(id, confirm)
      setAsking(undefined)
      show(answer.summary)
      setNotice(t('{name} is cleaned up: {size} freed.', { name: t(answer.cleaned.name), size: answer.cleaned.text }))
    } catch (failure) {
      if (alive.current) setError(failure.message)
    } finally {
      if (alive.current) setBusy(undefined)
    }
  }

  const reveal = async (id) => {
    setError(undefined)
    try {
      await revealStorage(id)
    } catch (failure) {
      if (alive.current) setError(failure.message)
    }
  }

  const flipSmartClean = async (on) => {
    setError(undefined)
    try {
      const answer = await setSmartClean(on)
      if (answer?.prefs !== undefined) setSummary(current => (current === undefined ? current : { ...current, prefs: answer.prefs }))
    } catch (failure) {
      if (alive.current) setError(failure.message)
    }
  }

  const manage = (row) => {
    if (typeof onManage === 'function') onManage(row)
  }

  if (summary === undefined) {
    return h('div', { className: 'bt-storage' },
      h('style', { key: 'css' }, STORAGE_CSS),
      h('h2', { className: 'bt-storage-title' }, t('Storage')),
      error === undefined
        ? h('p', { className: 'bt-storage-empty' }, t('Counting what is on this computer…'))
        : h('p', { className: 'bt-storage-error' }, error))
  }

  const categories = summary.categories.filter(category => category.bytes > 0)
  const shown = summary.providers.filter(row => row.bytes > 0 || row.failed)
  const smart = summary.prefs?.smartClean === true

  return h('div', { className: 'bt-storage' },
    h('style', { key: 'css' }, STORAGE_CSS),
    h('h2', { className: 'bt-storage-title' }, t('Storage')),
    h('section', { key: 'device' },
      h('h3', { className: 'bt-storage-section-title' }, t('This device')),
      h('div', { className: 'bt-storage-card' },
        h('div', { className: 'bt-storage-head' },
          h('div', { key: 'copy' },
            h('div', { className: 'bt-storage-headline' }, t('Anbot uses {size}', { size: summary.totalText ?? '0 B' })),
            h('div', { className: 'bt-storage-sub' }, t('The app data, the conversations and the project worktrees on this computer.'))),
          h('div', { className: 'bt-storage-head-right' },
            h('span', { className: 'bt-storage-counted' }, t('Counted at {time}', { time: clockOf(summary.countedAt) })),
            h('button', { type: 'button', className: 'bt-storage-btn', disabled: busy === 'recount', onClick: recount }, busy === 'recount' ? t('Counting…') : t('Count again')))),
        h('div', { className: 'bt-storage-bar', role: 'img', 'aria-label': t('How the space is used, by kind') },
          categories.map(category => h('span', {
            key: category.id,
            className: 'bt-storage-seg',
            'data-color': category.color,
            style: { width: Math.max(category.share * 100, category.bytes > 0 ? 0.6 : 0) + '%' },
            title: t(category.label) + ' ' + category.text,
          }))),
        h('div', { className: 'bt-storage-legend' },
          categories.map(category => h('span', { className: 'bt-storage-legend-item', key: category.id },
            h('span', { className: 'bt-storage-dot', 'data-color': category.color, 'aria-hidden': true }),
            t(category.label) + ' ' + category.text))))),
    notice === undefined ? null : h('p', { className: 'bt-storage-notice', key: 'notice' }, notice),
    error === undefined ? null : h('p', { className: 'bt-storage-error', key: 'error' }, error),
    h('section', { key: 'details' },
      h('h3', { className: 'bt-storage-section-title' }, t('Storage details')),
      h('div', { className: 'bt-storage-card' },
        shown.length === 0
          ? h('div', { className: 'bt-storage-group' }, h('p', { className: 'bt-storage-empty' }, t('Nothing is stored on this computer yet.')))
          : summary.categories.map(category => {
            const rows = summary.providers.filter(row => row.category === category.id && (row.bytes > 0 || row.failed))
            if (rows.length === 0) return null
            const block = [
              h('div', { className: 'bt-storage-group', key: category.id },
                h('div', { className: 'bt-storage-group-head' },
                  h('span', { className: 'bt-storage-dot', 'data-color': category.color, 'aria-hidden': true }),
                  h('span', { className: 'bt-storage-group-name' }, t(category.label)),
                  h('span', { className: 'bt-storage-group-size' }, category.text)),
                h('p', { className: 'bt-storage-group-what' }, t(category.description)),
                rows.map(row => h(Row, {
                  key: row.id,
                  row,
                  color: category.color,
                  busy,
                  asking,
                  onAsk: setAsking,
                  onClean: clean,
                  onReveal: reveal,
                  onManage: manage,
                }))),
            ]
            // The smart-clean switch sits with the cache it would sweep, as on the device card.
            if (category.id === 'cache') {
              block.push(h('div', { className: 'bt-storage-group', key: 'smart' },
                h('div', { className: 'bt-storage-switch-row' },
                  h('div', { key: 'copy' },
                    h('div', { className: 'bt-storage-switch-label' }, t('Smart clean')),
                    h('div', { className: 'bt-storage-switch-hint' }, t('Cleans up expired data on its own, at start. Only what a module calls safe to remove is touched.'))),
                  h(Switch, { on: smart, label: t('Smart clean'), onChange: flipSmartClean }))))
            }
            return block
          }))))
}
