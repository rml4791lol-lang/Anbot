// The team board: one right-hand column answering "who is doing what, right now".
// It draws no data of its own — the mount gives it the roster and work snapshots that
// already arrive through the live feed, so the board moves when they do. The only
// timer here is a one-second display clock that refreshes the "已跑 12s" copy.
import { createElement as h, useEffect, useMemo, useRef, useState } from 'react'
import { BotAvatar, botState } from './mark.js'
import { workPhrase } from './cells.js'
import { currentPart } from './text.js'
import { reducedMotion } from './motion.js'

export const DEFAULT_CONFIG = Object.freeze({ defaultOpen: false, sort: 'section', density: 'two', showHistory: true })

const CONFIG_URL = './team-board.config.json'
const SORTS = new Set(['section', 'role'])
const DENSITIES = new Set(['two', 'one', 'compact'])

const COPY = {
  task: '任务',
  worked: '已跑',
  waited: '等待',
  idleFor: '空闲',
  standby: '',
  noTask: '此刻没有在跑的任务。',
  target: '在哪',
  state: '状态',
  runningWord: '进行中',
  waitingWord: '等你处理',
  empty: '还没有收到名册，团队看板正在等数据',
  history: '最近做过',
  historyPending: '历史记录还没接上',
  close: '收起团队看板',
  ungrouped: '未分组',
}

/** Reads the board config. Missing file, bad JSON or a dead fetch fall back to defaults. */
export async function readBoardConfig(url = CONFIG_URL, fetchImpl) {
  const fallback = { ...DEFAULT_CONFIG }
  const doFetch = fetchImpl ?? (typeof fetch === 'function' ? fetch.bind(globalThis) : null)
  if (typeof doFetch !== 'function') return fallback
  try {
    const response = await doFetch(url, { cache: 'no-store', credentials: 'same-origin' })
    if (!response || response.ok === false) return fallback
    const raw = await response.json()
    const next = { ...fallback }
    if (typeof raw?.defaultOpen === 'boolean') next.defaultOpen = raw.defaultOpen
    if (SORTS.has(raw?.sort)) next.sort = raw.sort
    if (DENSITIES.has(raw?.density)) next.density = raw.density
    if (typeof raw?.showHistory === 'boolean') next.showHistory = raw.showHistory
    return next
  } catch {
    return fallback
  }
}

const doingOf = entry => ({
  tool: entry?.tool,
  said: entry?.said,
  note: entry?.note,
  target: entry?.target,
  switching: entry?.switching,
})

const pad2 = value => String(value).padStart(2, '0')

const durationOf = ms => {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ${pad2(seconds % 60)}s`
  const hours = Math.floor(minutes / 60)
  return `${hours}h ${pad2(minutes % 60)}m`
}

const roleOf = bot => (typeof bot?.role === 'string' ? bot.role : '')

const nameOf = bot => (typeof bot?.name === 'string' && bot.name !== '' ? bot.name : bot?.id ?? '')

/** The board's own reading of a Bot: what the live feed says it is doing right now. */
function entryOf(bot, work) {
  const entries = work?.bots ?? {}
  const doing = entries[bot.id]
  if (doing === undefined || doing === null) return undefined
  return doingOf(doing)
}

function isWaiting(roster, work, bot) {
  const part = currentPart(bot)
  if (roster?.questions && roster.questions[part] !== undefined) return true
  const approvals = work?.approvals ?? []
  return approvals.some(entry => entry?.botId === bot.id)
}

const HISTORY_STATE = { done: '完成', running: '进行中', working: '进行中', waiting: '等待' }
const historyState = state => HISTORY_STATE[state] ?? String(state ?? '')

function visibleBots(roster) {
  const bots = roster?.bots ?? []
  const mainId = roster?.mainBotId
  return bots.filter(bot => bot && (!bot.hidden || bot.id === mainId))
}

function groupBots(bots, roster, sort) {
  if (sort === 'role') {
    const flat = [...bots].sort((a, b) => {
      const byRole = roleOf(a).localeCompare(roleOf(b))
      return byRole !== 0 ? byRole : nameOf(a).localeCompare(nameOf(b))
    })
    return flat.length === 0 ? [] : [{ id: 'role', name: '', bots: flat }]
  }
  const sections = roster?.sections ?? []
  const known = new Set(sections.map(section => section.id))
  const groups = sections.map(section => ({ id: section.id, name: section.name ?? '', bots: [] }))
  const loose = []
  for (const bot of bots) {
    const index = known.has(bot.sectionId) ? groups.findIndex(group => group.id === bot.sectionId) : -1
    if (index >= 0) groups[index].bots.push(bot)
    else loose.push(bot)
  }
  const kept = groups.filter(group => group.bots.length > 0)
  if (loose.length > 0) kept.push({ id: '_loose', name: COPY.ungrouped, bots: loose })
  return kept
}

function Row({ bot, doing, waiting, since, now, main, open, onToggle }) {
  const running = doing !== undefined
  const state = botState(running, running ? 'working' : undefined, waiting)
  const line = running ? `${COPY.worked} ${durationOf(now - since)}` : waiting ? `${COPY.waited} ${durationOf(now - since)}` : COPY.idleFor
  const task = running ? workPhrase(doing) : waiting ? COPY.waitingWord : COPY.standby
  const detailState = running ? `${COPY.runningWord} · ${line}` : waiting ? `${COPY.waitingWord} · ${line}` : COPY.noTask
  return h('article', { className: 'tb-row', 'data-running': running || undefined, 'data-waiting': (!running && waiting) || undefined, 'data-main': main || undefined, 'data-open': open || undefined },
    h('button', { type: 'button', className: 'tb-hit', 'aria-expanded': open, onClick: onToggle },
      h('div', { className: 'tb-avatar' }, h(BotAvatar, { bot, size: main ? 44 : 34, state, live: running, main })),
      h('div', { className: 'tb-body' },
        h('div', { className: 'tb-line' },
          h('span', { className: 'tb-name' }, nameOf(bot)),
          roleOf(bot) === '' ? null : h('span', { className: 'tb-role' }, roleOf(bot)),
          running ? h('span', { className: 'tb-pulse', 'aria-hidden': true }) : null),
        running || waiting
          ? h('div', { className: 'tb-task' }, h('span', { className: 'tb-label' }, `${COPY.task}：`), h('span', { className: 'tb-phrase' }, task))
          : null,
        h('div', { className: 'tb-who' }, line))),
    open
      ? h('div', { className: 'tb-detail' },
        running || waiting ? h('div', { className: 'tb-detail-line' }, h('span', { className: 'tb-label' }, `${COPY.task}：`), h('span', { className: 'tb-detail-text' }, task)) : null,
        running && doing?.target ? h('div', { className: 'tb-detail-line' }, h('span', { className: 'tb-label' }, `${COPY.target}：`), h('span', { className: 'tb-detail-text' }, String(doing.target))) : null,
        h('div', { className: 'tb-detail-line' }, running || waiting ? h('span', { className: 'tb-label' }, `${COPY.state}：`) : null, h('span', { className: 'tb-detail-text' }, detailState)))
      : null)
}

export function TeamBoard({ roster, work, onClose, configUrl = CONFIG_URL, now = Date.now }) {
  const [config, setConfig] = useState(DEFAULT_CONFIG)
  const [tick, setTick] = useState(0)
  const [history, setHistory] = useState({ status: 'loading', rows: [] })
  const [historyOpen, setHistoryOpen] = useState(false)
  const [openId, setOpenId] = useState(null)
  const sinceRef = useRef(new Map())

  useEffect(() => {
    let alive = true
    const load = () => {
      readBoardConfig(configUrl).then(next => {
        if (alive) setConfig(next)
      })
    }
    load()
    const onFocus = () => load()
    window.addEventListener('focus', onFocus)
    return () => {
      alive = false
      window.removeEventListener('focus', onFocus)
    }
  }, [configUrl])

  const bots = useMemo(() => visibleBots(roster), [roster])
  const doingById = useMemo(() => {
    const map = new Map()
    for (const bot of bots) {
      const doing = entryOf(bot, work)
      if (doing !== undefined) map.set(bot.id, doing)
    }
    return map
  }, [bots, work])
  const waitingById = useMemo(() => {
    const map = new Set()
    for (const bot of bots) if (!doingById.has(bot.id) && isWaiting(roster, work, bot)) map.add(bot.id)
    return map
  }, [bots, roster, work, doingById])

  const runningCount = doingById.size
  const waitingCount = waitingById.size
  const runningKey = [...doingById.keys()].sort().join(',')

  useEffect(() => {
    const at = now()
    const since = sinceRef.current
    for (const id of since.keys()) {
      if (!doingById.has(id) && !waitingById.has(id)) since.delete(id)
    }
    for (const id of doingById.keys()) if (!since.has(id)) since.set(id, at)
    for (const id of waitingById.keys()) if (!since.has(id)) since.set(id, at)
  }, [runningKey, waitingCount])

  useEffect(() => {
    if (reducedMotion()) return undefined
    if (runningCount === 0) return undefined
    const timer = setTimeout(() => setTick(value => value + 1), 1000)
    return () => clearTimeout(timer)
  }, [tick, runningCount])

  useEffect(() => {
    const api = globalThis.window?.dsbot?.panelHistory
    if (typeof api !== 'function') {
      setHistory({ status: 'absent', rows: [] })
      return undefined
    }
    let alive = true
    Promise.resolve()
      .then(() => api({ limit: 50 }))
      .then(rows => {
        if (!alive) return
        const list = Array.isArray(rows) ? rows.filter(row => row && typeof row === 'object') : []
        setHistory({ status: list.length > 0 ? 'rows' : 'empty', rows: list })
      })
      .catch(() => {
        if (alive) setHistory({ status: 'empty', rows: [] })
      })
    return () => {
      alive = false
    }
  }, [])

  const at = now()
  const groups = groupBots(bots, roster, config.sort)
    .map(group => ({
      ...group,
      bots: [
        ...group.bots.filter(bot => waitingById.has(bot.id) && !doingById.has(bot.id)),
        ...group.bots.filter(bot => doingById.has(bot.id)),
        ...group.bots.filter(bot => !waitingById.has(bot.id) && !doingById.has(bot.id)),
      ],
    }))
  const showHistory = config.showHistory !== false && history.status !== 'absent'

  return h('section', { className: 'tb-board', 'data-density': config.density, 'aria-label': '团队看板' },
    h('header', { className: 'tb-head' },
      h('div', { className: 'tb-title' }, '团队看板'),
      typeof onClose === 'function'
        ? h('button', { type: 'button', className: 'tb-close', 'aria-label': COPY.close, title: COPY.close, onClick: onClose }, '×')
        : null),
    bots.length === 0
      ? h('div', { className: 'tb-empty', role: 'status' }, COPY.empty)
      : h('div', { className: 'tb-groups' },
        groups.map(group => h('div', { className: 'tb-group', key: group.id },
          group.name === '' ? null : h('div', { className: 'tb-group-name' }, h('span', null, group.name), h('span', { className: 'tb-group-count' }, String(group.bots.length))),
          h('div', { className: 'tb-rows' },
            group.bots.map(bot => h(Row, {
              key: bot.id,
              bot,
              doing: doingById.get(bot.id),
              waiting: waitingById.has(bot.id),
              since: sinceRef.current.get(bot.id) ?? at,
              now: at,
              main: bot.id === (roster?.mainBotId ?? '') || bot.main === true,
              open: openId === bot.id,
              onToggle: () => setOpenId(current => current === bot.id ? null : bot.id),
            })))))),
    showHistory
      ? h('footer', { className: 'tb-history' },
        h('button', {
          type: 'button', className: 'tb-history-toggle', 'aria-expanded': historyOpen,
          onClick: () => setHistoryOpen(value => !value),
        }, h('span', null, COPY.history), h('span', { className: 'tb-history-caret', 'aria-hidden': true }, historyOpen ? '▾' : '▸')),
        historyOpen
          ? history.status === 'rows'
            ? h('ul', { className: 'tb-history-rows' }, history.rows.slice(0, 50).map((row, index) => h('li', { key: `${row?.ts ?? index}:${row?.bot ?? ''}` },
              h('span', { className: 'tb-history-bot' }, String(row?.bot ?? '')),
              h('span', { className: 'tb-history-state' }, historyState(row?.state)),
              row?.doing ? h('span', { className: 'tb-history-doing' }, String(row.doing)) : null)))
            : h('p', { className: 'tb-history-note' }, COPY.historyPending)
          : null)
      : null)
}

export const TEAM_BOARD_CSS = `
.tb-board{display:flex;flex-direction:column;min-height:0;height:100%;color:var(--bt-ink);background:var(--bt-sidebar);font-size:12px;container-type:inline-size}
.tb-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:12px 12px 10px;border-bottom:.5px solid var(--bt-line);position:relative;z-index:2;-webkit-app-region:no-drag;app-region:no-drag}
.tb-title{font-size:12px;font-weight:600;color:var(--bt-ink)}
.tb-close{margin-left:auto;display:inline-flex;align-items:center;justify-content:center;width:30px;height:30px;flex:none;border:0;border-radius:8px;background:none;color:var(--bt-ink-2);font-size:18px;line-height:1;cursor:pointer;pointer-events:auto;-webkit-app-region:no-drag;app-region:no-drag}
.tb-close:hover{background:color-mix(in srgb,var(--bt-ink) 8%,transparent);color:var(--bt-ink)}
.tb-groups{flex:1;min-height:0;overflow:auto;padding:8px 10px 12px}
.tb-group+.tb-group{margin-top:10px}
.tb-group-name{display:flex;align-items:baseline;gap:6px;padding:6px 4px;font-size:11px;font-weight:600;letter-spacing:.02em;color:var(--bt-ink-3)}
.tb-group-count{font-weight:500;color:var(--bt-ink-3);opacity:.72;font-variant-numeric:tabular-nums}
.tb-rows{display:grid;grid-template-columns:minmax(0,1fr);gap:6px}
.tb-board[data-density=two] .tb-rows{grid-template-columns:minmax(0,1fr)}
@container (min-width:560px){.tb-board[data-density=two] .tb-rows{grid-template-columns:repeat(2,minmax(0,1fr))}}
.tb-row{min-width:0;display:flex;flex-direction:column;gap:0;padding:0;border:.5px solid color-mix(in srgb,var(--bt-ink) 10%,transparent);border-radius:10px;background:color-mix(in srgb,var(--bt-main) 60%,transparent);transition:background-color .18s ease,border-color .18s ease}
.tb-hit{display:flex;gap:9px;align-items:flex-start;width:100%;padding:9px 10px;border:0;background:none;font:inherit;color:inherit;text-align:left;cursor:pointer;border-radius:9px}
.tb-hit:hover{background:color-mix(in srgb,var(--bt-ink) 5%,transparent)}
.tb-hit:focus-visible{outline:2px solid var(--bt-accent);outline-offset:-2px}
.tb-detail{display:flex;flex-direction:column;gap:4px;padding:0 10px 10px calc(10px + 34px + 9px);font-size:11.5px;color:var(--bt-ink-2)}
.tb-detail-line{display:flex;gap:6px;min-width:0}
.tb-detail-text{min-width:0;color:var(--bt-ink);overflow-wrap:anywhere}
.tb-row[data-main]{border-color:color-mix(in srgb,var(--bt-accent) 26%,transparent);background:color-mix(in srgb,var(--bt-accent) 5%,transparent);padding:11px 12px}
.tb-row[data-main] .tb-name{font-size:13.5px}
.tb-row[data-running]{border-color:color-mix(in srgb,var(--bt-accent) 42%,transparent);background:color-mix(in srgb,var(--bt-accent) 8%,transparent)}
.tb-row[data-waiting]{border-color:color-mix(in srgb,var(--bt-danger) 42%,transparent)}
.tb-avatar{flex:none;display:flex;align-items:center;justify-content:center}
.tb-body{min-width:0;flex:1;display:flex;flex-direction:column;gap:2px}
.tb-line{display:flex;align-items:center;gap:6px;min-width:0}
.tb-name{font-size:12.5px;font-weight:600;color:var(--bt-ink);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tb-role{flex:none;font-size:10.5px;color:var(--bt-ink-3);padding:0 5px;border-radius:6px;border:.5px solid color-mix(in srgb,var(--bt-ink) 14%,transparent)}
.tb-pulse{flex:none;width:6px;height:6px;border-radius:50%;background:var(--bt-accent);animation:tb-breathe 1.8s ease-in-out infinite}
@keyframes tb-breathe{0%,100%{opacity:.4;transform:scale(.85)}50%{opacity:1;transform:scale(1.15)}}
.tb-task{display:flex;gap:4px;min-width:0;font-size:12px;color:var(--bt-ink-2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tb-task>span:last-child{overflow:hidden;text-overflow:ellipsis}
.tb-label{flex:none;color:var(--bt-ink-3)}
.tb-who{font-size:10.5px;color:var(--bt-ink-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tb-board[data-density=compact] .tb-row{padding:6px 8px}
.tb-board[data-density=compact] .tb-role{display:none}
.tb-empty{padding:24px 14px;color:var(--bt-ink-3);text-align:center;line-height:1.6}
.tb-history{flex:none;border-top:.5px solid var(--bt-line);padding:6px 10px 8px}
.tb-history-toggle{display:flex;width:100%;align-items:center;gap:6px;border:0;background:none;color:var(--bt-ink-2);font:inherit;font-size:11.5px;padding:4px;cursor:pointer;border-radius:6px}
.tb-history-toggle:hover{background:color-mix(in srgb,var(--bt-ink) 6%,transparent);color:var(--bt-ink)}
.tb-history-caret{margin-left:auto;color:var(--bt-ink-3)}
.tb-history-rows{margin:4px 0 0;padding:0;list-style:none;max-height:150px;overflow:auto;display:flex;flex-direction:column;gap:3px}
.tb-history-rows li{display:flex;gap:8px;font-size:11px;color:var(--bt-ink-2)}
.tb-history-bot{flex:none;color:var(--bt-ink)}
.tb-history-state{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--bt-ink-3)}
.tb-history-note{margin:6px 4px;font-size:11px;color:var(--bt-ink-3)}
@media (prefers-reduced-motion:reduce){.tb-row{transition:none}.tb-pulse{animation:none}}
`
