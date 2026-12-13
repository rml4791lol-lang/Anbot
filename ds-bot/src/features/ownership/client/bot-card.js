// One professional Bot up close: the tasks it holds, the evidence those tasks left,
// its skills, the last line of its own chat and its settings. The design is
// docs/plans/2026-12-03-evolution-and-grades.md「专业 Bot 的卡片」; the page follows the
// prototype (removed from the repository on 2026-12-10). The host's `bot-card` read is the
// only source; a field with no source is left out of the page.
import { createElement as h, useEffect, useRef, useState } from 'react'
import { BotAvatar } from '../../../client/mark.js'
import { BotSettingsForm } from '../../bot-settings/client.bot-settings.js'
import { t } from '../../../client/i18n.js'
import { frameLayout } from '../../../client/frame-layout.js'
import { REPORT_DOT, reportStateLabel } from '../../tasks/client.report-state.js'

const TASK_WORD = { working: 'Working', reported: 'Waiting for review', done: 'Done', 'needs-review': 'Stuck', pending: 'To do' }
const TASK_DOT = { working: 'now', reported: 'wait', done: 'done', 'needs-review': 'bad', pending: 'todo' }
const taskWordOf = item => (item.report === undefined ? t(TASK_WORD[item.state] ?? item.state) : reportStateLabel(item.report.state))
const taskDotOf = item => (item.report === undefined ? (TASK_DOT[item.state] ?? 'todo') : (REPORT_DOT[item.report.state] ?? 'todo'))
const taskReportText = item => item.report?.summary ?? item.report?.reason

const CheckIcon = () => h('svg', { width: 12, height: 12, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('path', { d: 'M4.5 10.5l3.5 3.5 7.5-8' }))
const CrossIcon = () => h('svg', { width: 12, height: 12, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', 'aria-hidden': true }, h('path', { d: 'M6 6l8 8M14 6l-8 8' }))

const clockOf = ms => {
  if (ms === null || ms === undefined) return ''
  const date = new Date(ms)
  return `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

// The card is read once per Bot and again on each roster revision, so a Goal that moved
// on, a rework or a new manager reaches a card that stays open. What was read stays
// until the new read arrives, so the page does not blink.
function useBotCard(botId, actions, revision) {
  const [card, setCard] = useState(null)
  const [error, setError] = useState('')
  const previous = useRef(null)
  useEffect(() => {
    if (previous.current !== botId) { previous.current = botId; setCard(null) }
    setError('')
    if (typeof botId !== 'string' || typeof actions?.botCard !== 'function') return undefined
    let live = true
    const controller = typeof AbortController === 'function' ? new AbortController() : undefined
    Promise.resolve(actions.botCard(botId, controller?.signal)).then(
      value => { if (live) setCard(value) },
      failure => { if (live && failure?.name !== 'AbortError') setError(failure?.message ?? String(failure)) },
    )
    return () => { live = false; controller?.abort() }
  }, [botId, actions, revision])
  return { card, error }
}

export function BotCard({ botId, actions, useRoster, useSidebarPref, useFrame, useUi }) {
  const roster = useRoster?.(value => value) ?? null
  const bot = roster?.byId?.[botId]
  const { card, error: readError } = useBotCard(botId, actions, roster?.revision)
  const pref = useSidebarPref?.(value => value)
  const frame = useFrame?.(value => value)
  const drawer = useUi?.(value => value.leftDrawer === true)
  const [tab, setTab] = useState('recent')
  const [all, setAll] = useState(false)
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { setTab('recent'); setAll(false); setAsking(false); setError('') }, [botId])
  if (bot === undefined) return null

  const managers = (Array.isArray(bot.managers) ? bot.managers : []).map(id => roster.byId?.[id]).filter(Boolean)
  const own = managers[0] ?? null
  const mainIds = Array.isArray(roster?.mainBotIds) ? roster.mainBotIds : []
  const isLead = mainIds.includes(bot.id)
  const archived = bot.archived === true
  const grade = typeof card?.grade?.letter === 'string' ? card.grade.letter : null
  const tasks = Array.isArray(card?.tasks) ? card.tasks : []
  const evidence = Array.isArray(card?.evidence) ? card.evidence : []
  const skills = Array.isArray(card?.skills) ? card.skills : []
  const said = typeof card?.said === 'string' && card.said !== '' ? card.said : null
  const column = frame ? frameLayout({ viewport: frame.viewport, sidebarWidth: frame.sidebarWidth, pref, drawer, panel: null }).left : 'open'
  const run = promise => Promise.resolve(promise).then(() => { setError(''); return true }, failure => { setError(failure?.message ?? String(failure)); return false })
  const setArchived = next => run(actions.setFlags(bot.id, { archived: next })).then((ok) => { if (ok) setAsking(false) })
  const choose = next => { setTab(next); setAll(false); setAsking(false) }
  // The card is a page behind the chat; the talk button is the way back that does not
  // depend on the column the card was opened from.
  const talk = () => { actions?.openSession?.(bot.id) }
  const shownEvidence = all ? evidence : evidence.slice(0, 8)
  // What the Bot itself said is listed, but is no evidence and is not counted.
  const counted = evidence.filter(row => row.role !== 'said').length

  return h('main', {
    className: 'bt-bc',
    'aria-label': bot.name,
    'data-leading-clearance': column === 'open' ? undefined : '',
  },
  // The settings tab opens on the settings form's own identity (avatar with its editor,
  // name, label): the page header then keeps only its tabs, so the avatar and name show once.
  h('header', { className: 'bt-bc-head' },
    tab === 'settings' ? null : h(BotAvatar, { bot, size: 56, badge: false }),
    tab === 'settings' ? h('div', { className: 'bt-bc-who' }) : h('div', { className: 'bt-bc-who' },
      h('h1', null, bot.name),
      // Only the human label: the manager's name is an internal link, not a subtitle.
      bot.role ? h('p', null, bot.role) : null),
    grade !== null && tab !== 'settings' ? h('span', { className: 'bt-grade bt-bc-grade', 'data-g': grade, role: 'img', 'aria-label': t('Rank {grade}', { grade }) }, grade) : null,
    h('div', { className: 'bt-mapseg bt-bc-tabs', role: 'group', 'aria-label': t('What is shown') },
      h('button', { type: 'button', 'aria-pressed': tab === 'recent', onClick: () => choose('recent') }, t('Recent')),
      h('button', { type: 'button', 'aria-pressed': tab === 'settings', onClick: () => choose('settings') }, t('Settings'))),
    h('button', { type: 'button', className: 'bt-soft bt-soft-sm bt-bc-chat', onClick: talk }, t('Talk to {name}', { name: bot.name }))),

  h('div', { className: 'bt-bc-body' },
    error || readError ? h('div', { className: 'bt-error', role: 'alert' }, error || readError) : null,
    tab === 'settings'
      ? h('div', { className: 'bt-settings-form' }, h(BotSettingsForm, { key: bot.id, bot, roster, actions, run }))
      : h('div', { className: 'bt-bc-recent' },
        archived
          ? h('p', { className: 'bt-bc-archived', role: 'status' }, t('Archived: it takes no new work, and everything it did stays.'), ' ',
            h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: () => setArchived(false) }, t('Restore')))
          : null,
        managers.length > 1
          ? h('p', { className: 'bt-bc-managed' }, t('Managed by several leads: {names}', { names: managers.map(lead => lead.name).join(t(', ')) }))
          : null,

        h('section', null,
          h('h2', null, t('What it is doing'), tasks.length > 0 ? h('span', null, tasks.length) : null),
          tasks.length === 0
            ? h('p', { className: 'bt-bc-none' }, isLead || archived ? t('Nothing assigned.') : t('No task yet. Its lead gives it a first small one.'))
            : h('ul', { className: 'bt-bc-tasks' }, tasks.map(item => h('li', { key: item.key },
              h('i', { className: `bt-dot ${taskDotOf(item)}`, 'aria-hidden': true }),
              h('span', { className: 'bt-bc-path' }, item.route, ' › ', item.stage),
              h('b', { title: taskReportText(item) ?? '' }, item.task),
              h('span', { className: 'bt-bc-state' }, taskWordOf(item))))) ),

        h('section', null,
          h('h2', null, t('Evidence log'), counted > 0 ? h('span', null, counted) : null,
            evidence.length > 8 ? h('button', { type: 'button', className: 'bt-bc-more', onClick: () => setAll(value => !value) }, all ? t('Collapse') : t('See all {count}', { count: evidence.length })) : null),
          evidence.length === 0
            ? h('p', { className: 'bt-bc-none' }, grade !== null ? t('No evidence yet. Until there is some, its grade stays {grade}.', { grade }) : t('No evidence yet.'))
            : h('ol', { className: 'bt-bc-log' }, shownEvidence.map(row => h('li', { key: row.id, 'data-role': row.role },
              h('time', null, clockOf(row.at)), h('span', { title: row.summary }, row.summary),
              row.role === 'passed' ? h(CheckIcon) : row.role === 'failed' ? h(CrossIcon) : row.role === 'said' ? h('em', { className: 'bt-bc-said' }, t('Said')) : null)))),

        skills.length > 0 ? h('section', null, h('h2', null, t('Skills')), h('div', { className: 'bt-bc-skills' }, skills.map(skill => h('span', { key: skill }, skill)))) : null,
        said !== null ? h('section', { className: 'bt-bc-say' }, h('h2', null, t('Its own words')), h('p', null, said)) : null,

        h('div', { className: 'bt-bc-act' },
          own !== null && !isLead ? h('button', { type: 'button', className: 'bt-soft', onClick: () => actions.tellAbout?.(own.id, bot.id) }, t('Tell {name}', { name: own.name })) : null,
          isLead || bot.id === roster.mainBotId || archived ? null
            : asking
              ? h('span', { className: 'bt-bc-ask' }, t('Archive it?'),
                h('button', { type: 'button', className: 'bt-soft', onClick: () => setArchived(true) }, t('Archive')),
                h('button', { type: 'button', className: 'bt-soft', onClick: () => setAsking(false) }, t('Not this time')))
              : h('button', { type: 'button', className: 'bt-soft', onClick: () => setAsking(true) }, t('Archive')))))
  )
}

export const BOT_CARD_CSS = `
.bt-bc{position:relative;flex:1;min-height:0;min-width:0;display:flex;flex-direction:column;padding:calc(18px + var(--dsh-frame-top-clearance,0px)) 46px 0 28px;color:var(--bt-ink);font-family:var(--bt-font)}
.bt-bc[data-leading-clearance]{padding-left:calc(28px + var(--dsh-frame-leading-clearance,0px))}
.bt-bc-head{flex:none;display:flex;align-items:center;gap:14px;min-height:60px}
.bt-bc-who{flex:1;min-width:0}
.bt-bc-who h1{margin:0;font-size:20px;line-height:26px;font-weight:600;letter-spacing:-.01em}
.bt-bc-who p{margin:1px 0 0;color:var(--bt-ink-2);font-size:12px;line-height:16px}
.bt-bc-grade{width:24px;height:24px;font-size:13px}
.bt-bc-tabs{flex:none;margin-left:6px}
.bt-bc-chat{flex:none;white-space:nowrap}
.bt-bc-body{flex:1;min-height:0;margin-top:14px;overflow-y:auto;scrollbar-width:thin}
.bt-bc-recent{max-width:760px;padding-bottom:28px}
.bt-bc-archived{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:0 0 12px;padding:8px 12px;border-radius:10px;background:var(--bt-hover);color:var(--bt-ink-2);font-size:13px;line-height:18px}
.bt-bc-managed{margin:0 0 12px;padding:8px 12px;border-radius:10px;background:var(--bt-hover);color:var(--bt-ink-2);font-size:13px;line-height:18px}
.bt-bc-recent section{padding:12px 0;border-top:1px solid var(--bt-line)}
.bt-bc-recent section:first-of-type{border-top:0}
.bt-bc-recent h2{display:flex;align-items:baseline;gap:8px;margin:0 0 6px;color:var(--bt-ink-2);font-size:12px;line-height:16px;font-weight:500}
.bt-bc-recent h2 span{color:var(--bt-ink-3);font-weight:400}
.bt-bc-more{margin-left:auto;padding:0;border:0;background:transparent;color:var(--bt-ink);font:inherit;font-size:12px;cursor:pointer}
.bt-bc-more:hover{text-decoration:underline}
.bt-bc-none{margin:0;color:var(--bt-ink-2);font-size:13px;line-height:19px}
.bt-bc-tasks{margin:0;padding:0;list-style:none}
.bt-bc-tasks li{display:grid;grid-template-columns:12px minmax(0,1fr) auto;gap:6px;align-items:baseline;padding:5px 0;font-size:13px;line-height:19px}
.bt-bc-tasks li .bt-dot{grid-column:1;grid-row:1;align-self:center}
.bt-bc-path{grid-column:2;grid-row:1;min-width:0;color:var(--bt-ink-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bt-bc-tasks li b{grid-column:2;grid-row:2;min-width:0;font-weight:400}
.bt-bc-state{grid-column:3;grid-row:1/3;color:var(--bt-ink-2);font-size:12px;white-space:nowrap}
.bt-bc-log{margin:0;padding:0;list-style:none}
.bt-bc-log li{display:grid;grid-template-columns:84px minmax(0,1fr) auto;gap:8px;align-items:start;padding:3px 0;color:var(--bt-ink-2);font-size:13px;line-height:19px}
.bt-bc-log time{color:var(--bt-ink-3);font-variant-numeric:tabular-nums;white-space:nowrap}
.bt-bc-log li>span{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;overflow:hidden;overflow-wrap:anywhere}
.bt-bc-log svg{margin-top:4px;color:var(--bt-green)}
.bt-bc-log li[data-role=failed] svg{color:var(--bt-danger)}
.bt-bc-said{color:var(--bt-ink-3);font-style:normal;white-space:nowrap}
.bt-bc-skills{display:flex;flex-wrap:wrap;gap:6px}
.bt-bc-skills span{padding:3px 10px;border-radius:999px;background:var(--bt-hover);color:var(--bt-ink);font-size:12px;line-height:16px}
.bt-bc-say p{margin:0;color:var(--bt-ink);font-size:14px;line-height:22px}
.bt-bc-act{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}
.bt-bc-ask{display:inline-flex;align-items:center;gap:6px;color:var(--bt-ink-2);font-size:12px}
.bt-bc .bt-settings-form{max-width:720px;padding-bottom:28px}
`
