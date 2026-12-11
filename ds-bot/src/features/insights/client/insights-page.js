// The runtime page: Anbot's own record of how its turns went, in three layers that each
// answer on their own. The day in one object; one Bot's or one conversation's turns for the
// day; where the raw files are. Read-only: the page writes nothing and deletes nothing.
//
// Each read answers `enabled` first. Switched off, the host says so with an empty answer
// that may still carry a field or two, so nothing here reads past `enabled` when it is not
// true.
import { createElement as h, useCallback, useEffect, useRef, useState } from 'react'
import { useFeature } from '../../../client/features.js'
import { BotAvatar } from '../../../client/mark.js'
import { dateLocale, t } from '../../../client/i18n.js'
import { INSIGHTS_CSS } from './insights-css.js'

const DASH = '—'

// The raw reads name files, never their content. Diagnostics files carry no day.
const RAW_KINDS = [
  { id: 'turns', label: 'Turn records' },
  { id: 'digest', label: 'Daily digests' },
  { id: 'diagnostics', label: 'Diagnostics' },
]

// One row of the second layer: a turn line, with the values the ledger left out as a dash.
const COLUMNS = [
  { key: 'at', label: 'Time', cell: row => clockOf(row.at, true) },
  { key: 'out', label: 'Outcome', cell: row => outcomeOf(row.out) },
  { key: 'code', label: 'Code', cell: row => row.code ?? DASH, mono: true },
  { key: 'ms', label: 'Took', cell: row => durationOf(row.ms) },
  { key: 'model', label: 'Model', cell: row => row.model ?? DASH },
  { key: 'tokens', label: 'Tokens in / out', cell: row => `${countOf(row.tin)} / ${countOf(row.tout)}` },
  { key: 'ctx', label: 'Context', cell: row => countOf(row.ctx) },
  { key: 'tools', label: 'Tools', cell: row => countOf(row.tools) },
]

const reasonOf = failure => (typeof failure?.message === 'string' && failure.message !== '' ? failure.message : String(failure ?? 'error'))

function clockOf(at, seconds = false) {
  if (!Number.isFinite(at)) return DASH
  try {
    return new Date(at).toLocaleTimeString(dateLocale(), seconds
      ? { hour: '2-digit', minute: '2-digit', second: '2-digit' }
      : { hour: '2-digit', minute: '2-digit' })
  } catch {
    return DASH
  }
}

const countOf = value => (Number.isFinite(value) ? value.toLocaleString(dateLocale()) : DASH)

/** How long a turn took, in the shortest unit that says it. */
export function durationOf(ms) {
  if (!Number.isFinite(ms) || ms < 0) return DASH
  const seconds = Math.round(ms / 1000)
  if (seconds < 1) return t('<1s')
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

/** Bytes as the storage page writes them: whole GB from 10, one decimal above 1 GB, whole MB under that. */
export function sizeOf(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return DASH
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 2 ** 20) return `${Math.floor(bytes / 1024)} KB`
  if (bytes < 2 ** 30) return `${Math.floor(bytes / 2 ** 20)} MB`
  const gb = bytes / 2 ** 30
  return gb >= 10 ? `${Math.floor(gb)} GB` : `${(Math.floor(gb * 10) / 10).toFixed(1)} GB`
}

const outcomeOf = out => (out === 'ok' ? t('Succeeded') : out === 'failed' ? t('Failed') : out === 'cancelled' ? t('Cancelled') : DASH)

function Outcome({ out }) {
  return h('span', { className: 'bt-ins-out', 'data-out': out }, h('i', { className: 'bt-ins-dot', 'aria-hidden': true }), outcomeOf(out))
}

function Stat({ label, value, tone }) {
  return h('div', { className: 'bt-ins-stat', 'data-tone': tone },
    h('div', { className: 'bt-ins-stat-value' }, value),
    h('div', { className: 'bt-ins-stat-label' }, label))
}

// The failures of one target, by code. A layer that does not carry the breakdown shows none.
function Codes({ list }) {
  if (!Array.isArray(list) || list.length === 0) return null
  return h('ul', { className: 'bt-ins-codes' }, list.map(({ code, n }) => h('li', { key: code, className: 'bt-ins-code' },
    h('code', null, code), h('b', null, countOf(n)))))
}

function Off({ actions }) {
  return h('div', { className: 'bt-ins-off', role: 'status' },
    h('p', { className: 'bt-ins-off-title' }, t('Runtime insights is switched off')),
    h('p', { className: 'bt-ins-note' }, t('The record keeps being written. Turn the plugin on in Settings › Plugins to read it.')),
    typeof actions?.openPlugins === 'function'
      ? h('button', { type: 'button', className: 'bt-ins-btn', onClick: () => actions.openPlugins() }, t('Open plugin settings'))
      : null)
}

// The third layer: where the records are, loaded only when asked and closed again.
function RawPanel({ raw, kind, onKind }) {
  const files = Array.isArray(raw?.files) ? raw.files : []
  const body = raw === 'reading'
    ? h('p', { className: 'bt-ins-note' }, t('Loading…'))
    : raw?.failed !== undefined
      ? h('p', { className: 'bt-ins-error' }, t('Could not read the records: {reason}', { reason: raw.failed }))
      : [
        h('p', { key: 'note', className: 'bt-ins-note' }, t('The files that hold these records. Their content stays in the files.')),
        // The answer echoes a day only when one was asked for; the page asks for none.
        typeof raw?.from === 'string' ? h('p', { key: 'from', className: 'bt-ins-note' }, t('From {day}', { day: raw.from })) : null,
        files.length === 0
          ? h('p', { key: 'empty', className: 'bt-ins-empty' }, t('No file yet'))
          : h('ul', { key: 'files', className: 'bt-ins-files' }, files.map((file, index) => h('li', { key: `${file.path}-${index}`, className: 'bt-ins-file' },
            h('div', { className: 'bt-ins-file-top' },
              h('code', { className: 'bt-ins-file-name' }, file.name ?? DASH),
              h('span', { className: 'bt-ins-file-meta' }, [typeof file.day === 'string' ? file.day : null, sizeOf(file.bytes)].filter(part => part !== null).join(' · '))),
            h('div', { className: 'bt-ins-file-path' }, file.path ?? '')))),
        raw?.truncated === true ? h('p', { key: 'truncated', className: 'bt-ins-note' }, t('Older files are left out.')) : null,
      ]
  return h('section', { className: 'bt-ins-raw' },
    h('div', { className: 'bt-ins-raw-head' },
      h('h3', null, t('Raw records')),
      h('div', { className: 'bt-ins-kinds', role: 'group', 'aria-label': t('Kinds of records') },
        RAW_KINDS.map(one => h('button', {
          key: one.id,
          type: 'button',
          className: 'bt-ins-kind',
          'aria-pressed': one.id === kind,
          onClick: () => onKind(one.id),
        }, t(one.label))))),
    body)
}

// The second layer: one target's turns for the day, newest first, with the way into the raw
// files under them.
function TurnsPanel({ title, answer, onHide, rawOpen, raw, kind, onRaw, onKind }) {
  const rows = Array.isArray(answer?.rows) ? answer.rows : []
  const failed = Array.isArray(answer?.failedByCode) && answer.failedByCode.length > 0 ? answer.failedByCode : null
  const body = answer === 'reading'
    ? h('p', { className: 'bt-ins-note' }, t('Loading…'))
    : answer?.failed !== undefined
      ? h('p', { className: 'bt-ins-error' }, t('Could not read the turns: {reason}', { reason: answer.failed }))
      : rows.length === 0
        ? h('p', { className: 'bt-ins-empty' }, t('No turns recorded here today'))
        : [
          h('p', { key: 'note', className: 'bt-ins-note' }, t('Counts and ids only; no message text is recorded.')),
          answer.truncated === true
            ? h('p', { key: 'truncated', className: 'bt-ins-note' }, t('The newest {count} turns are shown; older ones today are left out.', { count: rows.length }))
            : null,
          failed === null ? null : h('div', { key: 'codes', className: 'bt-ins-expand-codes' }, h('h4', null, t('Failures by code')), h(Codes, { list: failed })),
          h('div', { key: 'table', className: 'bt-ins-table-wrap' }, h('table', { className: 'bt-ins-table' },
            h('thead', null, h('tr', null, COLUMNS.map(column => h('th', { key: column.key, scope: 'col' }, t(column.label))))),
            h('tbody', null, rows.map((row, index) => h('tr', { key: `${row.at}-${index}` }, COLUMNS.map(column => h('td', { key: column.key, className: column.mono === true ? 'mono' : undefined },
              column.key === 'out' ? h(Outcome, { out: row.out }) : column.cell(row)))))))),
        ]
  return h('section', { className: 'bt-ins-expand' },
    h('div', { className: 'bt-ins-expand-head' },
      h('h3', null, title),
      h('button', { type: 'button', className: 'bt-ins-btn', onClick: onHide }, t('Hide turns'))),
    body,
    h('div', { className: 'bt-ins-actions' },
      h('button', { type: 'button', className: 'bt-ins-btn', 'aria-expanded': rawOpen, onClick: onRaw },
        rawOpen ? t('Close') : t('Show where the raw records are'))),
    rawOpen ? h(RawPanel, { raw, kind, onKind }) : null)
}

export function InsightsPanel({ useRoster, actions }) {
  const on = useFeature('anbot:insights')
  const readRoster = useRoster ?? (() => null)
  const roster = readRoster(value => value)
  const bots = Array.isArray(roster?.bots) ? roster.bots : []
  const nameOf = id => bots.find(bot => bot.id === id)?.name ?? id
  // undefined: not read yet. { enabled: false }: the switch is off. { enabled: true, digest }: the day.
  const [summary, setSummary] = useState(undefined)
  const [error, setError] = useState(undefined)
  const [open, setOpen] = useState(null)
  const [turns, setTurns] = useState(undefined)
  const [rawOpen, setRawOpen] = useState(false)
  const [raw, setRaw] = useState(undefined)
  const [kind, setKind] = useState('turns')
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])

  // A read that answers "off" while the page is open puts the page in its off state.
  const switchedOff = useCallback(() => {
    setSummary({ enabled: false })
    setOpen(null)
    setTurns(undefined)
    setRawOpen(false)
    setRaw(undefined)
  }, [])

  const load = useCallback(async () => {
    setError(undefined)
    try {
      const value = await actions.insightSummary()
      if (alive.current) setSummary(value ?? { enabled: false })
    } catch (failure) {
      if (alive.current) setError(reasonOf(failure))
    }
  }, [actions])

  useEffect(() => {
    if (on) void load()
  }, [on, load])

  const hide = useCallback(() => {
    setOpen(null)
    setTurns(undefined)
    setRawOpen(false)
    setRaw(undefined)
  }, [])

  // `from` is the card that asked: the same Bot can be named by the slowest turn, the
  // fullest context and the Bot list, and the layer opens only where it was asked for.
  const show = useCallback(async (target, id, from) => {
    setOpen({ target, id, from })
    setTurns('reading')
    setRawOpen(false)
    setRaw(undefined)
    try {
      // The second layer asks for level 2: it is the one that carries the failures by code.
      const value = await actions.insightExpand({ target, id, level: 2 })
      if (!alive.current) return
      if (value?.enabled !== true) { switchedOff(); return }
      setTurns(value)
    } catch (failure) {
      if (alive.current) setTurns({ failed: reasonOf(failure) })
    }
  }, [actions, switchedOff])

  const readRaw = useCallback(async (nextKind) => {
    setKind(nextKind)
    setRawOpen(true)
    setRaw('reading')
    try {
      const value = await actions.insightRaw({ kind: nextKind })
      if (!alive.current) return
      if (value?.enabled !== true) { switchedOff(); return }
      setRaw(value)
    } catch (failure) {
      if (alive.current) setRaw({ failed: reasonOf(failure) })
    }
  }, [actions, switchedOff])

  const refresh = () => {
    hide()
    void load()
  }

  const toggleRaw = () => {
    if (!rawOpen) { void readRaw(kind); return }
    setRawOpen(false)
    setRaw(undefined)
  }

  const onBack = () => { if (typeof actions?.selectPanel === 'function') actions.selectPanel('workbench') }
  const digest = summary?.enabled === true ? (summary.digest ?? {}) : undefined
  const panel = (title) => h(TurnsPanel, { title, answer: turns, onHide: hide, rawOpen, raw, kind, onRaw: toggleRaw, onKind: nextKind => { void readRaw(nextKind) } })
  const isOpen = (target, id, from) => open?.target === target && open?.id === id && open?.from === from
  const titleOf = (target, id) => (target === 'bot' ? t("{name}'s turns today", { name: nameOf(id) }) : t('Conversation {id}: turns today', { id }))

  const extreme = (key, title, entry, metaOf) => {
    const botId = typeof entry?.bot === 'string' ? entry.bot : null
    const sid = typeof entry?.sid === 'string' ? entry.sid : null
    const opened = isOpen('bot', botId, key) || isOpen('session', sid, key)
    return h('section', { key, className: 'bt-ins-card' },
      h('h2', null, title),
      entry === null || entry === undefined
        ? h('p', { className: 'bt-ins-empty' }, t('No turns recorded today'))
        : [
          h('div', { key: 'main', className: 'bt-ins-extreme-main' },
            h('span', { className: 'bt-ins-extreme-name' }, botId === null ? DASH : nameOf(botId)),
            h(Outcome, { out: entry.out })),
          h('p', { key: 'meta', className: 'bt-ins-extreme-meta' }, metaOf(entry)),
          h('div', { key: 'actions', className: 'bt-ins-actions' },
            botId === null ? null : h('button', { type: 'button', className: 'bt-ins-btn', onClick: () => (isOpen('bot', botId, key) ? hide() : void show('bot', botId, key)) }, t("Show this Bot's turns")),
            sid === null ? null : h('button', { type: 'button', className: 'bt-ins-btn', onClick: () => (isOpen('session', sid, key) ? hide() : void show('session', sid, key)) }, t("Show this conversation's turns"))),
        ],
      opened ? panel(titleOf(open.target, open.id)) : null)
  }

  // Not read yet is not the same as switched off: a failed read shows why it failed.
  const off = !on || (summary !== undefined && summary.enabled !== true)
  const body = off
    ? h(Off, { actions })
    : digest === undefined
      ? (error === undefined
        ? h('p', { className: 'bt-ins-note' }, t("Reading today's summary…"))
        : h('p', { className: 'bt-ins-error' }, t('Could not read the summary: {reason}', { reason: error })))
      : h('div', { className: 'bt-ins-grid' },
        h('section', { key: 'today', className: 'bt-ins-card bt-ins-wide' },
          h('div', { className: 'bt-ins-stats' },
            h(Stat, { label: t('Turns today'), value: countOf(digest.turns) }),
            h(Stat, { label: t('Succeeded'), value: countOf(digest.ok) }),
            h(Stat, { label: t('Failed'), value: countOf(digest.failed), tone: digest.failed > 0 ? 'bad' : undefined }),
            h(Stat, { label: t('Cancelled'), value: countOf(digest.cancelled) }),
            h(Stat, { label: t('Stuck'), value: countOf(digest.stuck), tone: digest.stuck > 0 ? 'bad' : undefined }))),
        h('section', { key: 'codes', className: 'bt-ins-card' },
          h('h2', null, t('Failures by code')),
          Array.isArray(digest.failedByCode) && digest.failedByCode.length > 0
            ? h(Codes, { list: digest.failedByCode })
            : h('p', { className: 'bt-ins-empty' }, t('No turn failed today'))),
        extreme('slowest', t('Slowest turn'), digest.slowest, entry => t('Took {time}', { time: durationOf(entry.ms) })),
        extreme('fullest', t('Fullest context'), digest.contextTop, entry => t('{count} tokens of context', { count: countOf(entry.ctx) })),
        h('section', { key: 'corrections', className: 'bt-ins-card' },
          h('h2', null, t('Corrections')),
          h('p', { className: 'bt-ins-note' }, t('What the user did next after a turn')),
          h('div', { className: 'bt-ins-stats bt-ins-spaced' },
            h(Stat, { label: t('Said it was wrong'), value: countOf(digest.corrections?.explicit) }),
            h(Stat, { label: t('Sent again'), value: countOf(digest.corrections?.resend) }),
            h(Stat, { label: t('Gave up'), value: countOf(digest.corrections?.abandon) }))),
        h('section', { key: 'diagnostics', className: 'bt-ins-card' },
          h('h2', null, t('Diagnostics')),
          h('div', { className: 'bt-ins-stats' },
            h(Stat, { label: t('Warnings'), value: countOf(digest.diagnostics?.warn) }),
            h(Stat, { label: t('Errors'), value: countOf(digest.diagnostics?.error), tone: digest.diagnostics?.error > 0 ? 'bad' : undefined }),
            h(Stat, { label: t('Entries'), value: countOf(digest.diagnostics?.total) }))),
        // The host does not collect quota, and a zero would read like plenty left, so it says so.
        digest.quota?.known === true ? null : h('section', { key: 'quota', className: 'bt-ins-card' },
          h('h2', null, t('Quota')),
          h('p', { className: 'bt-ins-note' }, t('Not collected on this computer'))),
        h('section', { key: 'bots', className: 'bt-ins-card bt-ins-wide' },
          h('h2', null, t('Bots')),
          bots.length === 0
            ? h('p', { className: 'bt-ins-empty' }, t('No Bot yet'))
            : h('div', { className: 'bt-ins-bots' }, bots.map((bot) => {
              const opened = isOpen('bot', bot.id, 'bots')
              return h('div', { key: bot.id, className: 'bt-ins-bot' },
                h('div', { className: 'bt-ins-bot-row' },
                  h(BotAvatar, { bot, size: 20, badge: false, live: false }),
                  h('span', { className: 'bt-ins-bot-name' }, bot.name),
                  h('button', { type: 'button', className: 'bt-ins-btn', 'aria-expanded': opened, onClick: () => (opened ? hide() : void show('bot', bot.id, 'bots')) }, opened ? t('Hide turns') : t('Show turns'))),
                opened ? panel(titleOf('bot', bot.id)) : null)
            }))))

  return h('div', { className: 'bt-ins' },
    h('style', { key: 'css' }, INSIGHTS_CSS),
    h('nav', { key: 'crumb', className: 'bt-crumb', 'aria-label': t('Where this page is') },
      h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: onBack }, t('Workbench')),
      h('span', { 'aria-hidden': true }, '›'),
      h('span', { 'aria-current': 'page' }, t('Runtime'))),
    h('header', { key: 'head', className: 'bt-ins-head' },
      h('h1', null, t('Runtime')),
      h('p', { className: 'bt-ins-what' }, t("How Anbot's own turns went")),
      h('div', { className: 'bt-ins-head-right' },
        digest?.at === undefined ? null : h('span', { className: 'bt-ins-counted' }, t('Counted at {time}', { time: clockOf(digest.at) })),
        on ? h('button', { type: 'button', className: 'bt-ins-btn', onClick: refresh }, t('Refresh')) : null)),
    body)
}
