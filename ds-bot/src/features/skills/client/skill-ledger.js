// One Bot's skill ledger as a page of the main area (docs/plans/2026-12-05-skills-system.md
// §5 and §6). The host's `skill-ledger-view` read is the only source: each skill with how
// often it was offered, loaded, expected and missed, and its proficiency; the Bot's newest
// finished turns, the missed ones apart; and what one turn was given, loaded and judged.
// The Skills card of a Bot's settings opens it; it adds no entry to the left column.
import { createElement as h, useEffect, useState } from 'react'
import { ChevronLeftIcon, CloseIcon } from '../../../client/icons.js'
import { t, dateLocale } from '../../../client/i18n.js'
import { call } from '../../../client/api.js'
import { SPRING_SHAPE, Segmented, spring } from '../../../client/motion.js'
import { BotAvatar } from '../../../client/mark.js'
import { clockLabel } from '../../../client/text.js'
import { frameLayout } from '../../../client/frame-layout.js'
import { panelRegistered } from '../../../client/main-panel.js'

const panelKey = (botId) => `skill-ledger:${botId}`

// ── What a turn and a skill say ──

// A row shows the clock for today and the date for an earlier day, as a message stamp
// does; the detail holds the full moment.
export function turnStamp(ms, now = Date.now()) {
  const date = new Date(ms)
  return date.toDateString() === new Date(now).toDateString()
    ? date.toLocaleTimeString(dateLocale(), { hour: 'numeric', minute: '2-digit' })
    : date.toLocaleDateString(dateLocale(), { month: 'short', day: 'numeric' })
}

// A skill's proficiency: a number only once the host has `min` judged uses to stand on,
// and otherwise the reason there is none.
export function judgeOf(skill, min) {
  const samples = skill?.samples ?? 0
  if (samples >= min && Number.isFinite(skill?.lower)) {
    const percent = Math.round(skill.lower * 100)
    return { percent, text: `${percent}%`, title: t('At least {percent}% of {count} judged uses passed', { percent, count: samples }) }
  }
  if (samples > 0) return { percent: null, text: t('Not enough samples'), title: t('{count} of {min} judged uses so far', { count: samples, min }) }
  return { percent: null, text: t('Not judged yet'), title: t('No use of this skill has been judged') }
}

// A turn's tags: each expected skill by what came of it, then the rest the turn loaded.
//   ok      expected, and loaded
//   missed  expected, not loaded
//   absent  expected, and not even offered to this Bot
//   extra   loaded without being expected
export function tagsOf(row) {
  const loaded = new Set(Array.isArray(row?.loaded) ? row.loaded : [])
  const expected = Array.isArray(row?.expectSkills) ? row.expectSkills : []
  const absent = new Set(Array.isArray(row?.notOffered) ? row.notOffered : [])
  const tags = expected.map(name => [name, loaded.has(name) ? 'ok' : absent.has(name) ? 'absent' : 'missed'])
  for (const name of loaded) if (!expected.includes(name)) tags.push([name, 'extra'])
  return tags
}

// Why a missed turn's skill was not given: never offered, offered but not loaded, or not
// known, when the catalog was not read for that turn and no absence can be claimed.
export const kindOf = (row) => {
  if ((row?.notOffered?.length ?? 0) > 0) return 'never'
  return Array.isArray(row?.offered) ? 'offered' : 'unknown'
}

// The turns a view lists. `scope` is the view's own list narrowed to one skill; the kinds
// split that scope, so a chip's number is what pressing the chip shows. A skill finds the
// turns that expected it and those that loaded it on their own.
export function rowsShown(page, { view, kind, skill }) {
  // oxlint-disable-next-line eslint/no-unsafe-optional-chaining -- the missed branch keeps its bare chain: a fallback would change what a page without missedRows does here.
  const scope = (view === 'missed' ? page?.missedRows : page?.rows ?? [])
    .filter(row => skill === null || row.expectSkills?.includes(skill) || row.loaded?.includes(skill))
  const kinds = { never: [], offered: [], unknown: [] }
  for (const row of scope) kinds[kindOf(row)].push(row)
  return { scope, ...kinds, shown: kind === null ? scope : kinds[kind] ?? [] }
}

const tagWhy = state => (state === 'missed' ? t('Expected for the work, not loaded')
  : state === 'absent' ? t('Expected, and not even offered to this Bot')
    : state === 'extra' ? t('Loaded') : t('Expected, and loaded'))
const outcomeWhy = outcome => (outcome === 'pass' ? t('The work was accepted on executed evidence.')
  : outcome === 'fail' ? t('The work was sent back or not accepted.') : t('Nothing has judged this turn.'))
const outcomeWord = outcome => (outcome === 'pass' ? t('Passed') : outcome === 'fail' ? t('Failed') : t('Not judged'))
const kindLabel = (kind, count) => (kind === 'never' ? t('Never offered {count}', { count })
  : kind === 'offered' ? t('Offered, not loaded {count}', { count }) : t('Not known {count}', { count }))
const KINDS = [['never', 'danger'], ['offered', 'warn'], ['unknown', null]]

// The page is read once per Bot and again on each roster revision, so a turn that ended
// since the page opened reaches it. What was read stays until the new read lands.
function useLedger(botId, actions, revision) {
  const [page, setPage] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    setError('')
    if (typeof actions?.skillLedgerView !== 'function') return undefined
    let live = true
    const controller = typeof AbortController === 'function' ? new AbortController() : undefined
    Promise.resolve(actions.skillLedgerView(botId, controller?.signal)).then(
      value => { if (live) setPage(value) },
      failure => { if (live && failure?.name !== 'AbortError') setError(failure?.message ?? String(failure)) },
    )
    return () => { live = false; controller?.abort() }
  }, [botId, actions, revision])
  return { page, error }
}

const tag = ([name, state]) => h('span', { className: 'bt-sl-tag', key: name, ...(state === 'ok' ? null : { 'data-state': state }), title: tagWhy(state) }, name)
// A space between tags, so the text reads copied the way it reads on the page.
const spaced = nodes => nodes.flatMap((node, index) => (index === 0 ? [node] : [' ', node]))
const chips = names => (Array.isArray(names) && names.length > 0 ? spaced(names.map(name => h('span', { className: 'bt-sl-tag', key: name }, name))) : t('Nothing'))

function detailOf(row) {
  return h('dl', null,
    h('dt', null, t('Turn ended')), h('dd', null, h('time', { dateTime: row.at }, clockLabel(Date.parse(row.at)))),
    h('dt', null, t('Outcome')), h('dd', null, outcomeWord(row.outcome), ' · ', outcomeWhy(row.outcome)),
    h('dt', null, t('Needed')), h('dd', null, row.needed === 'yes'
      ? [row.expectSkills.join(', '), ' — ', t('named by the Bot that handed out this work')]
      : t('No skill was named for this turn.')),
    h('dt', null, t('Loaded')), h('dd', null, chips(row.loaded)),
    h('dt', null, t('Given')), h('dd', null, Array.isArray(row.offered) ? chips(row.offered) : t('Catalog not read for this turn')))
}

function Ledger({ botId, actions, useRoster, useSidebarPref, useFrame, useUi }) {
  const roster = useRoster?.(value => value) ?? null
  const bot = roster?.byId?.[botId]
  const { page, error: readError } = useLedger(botId, actions, roster?.revision)
  const [view, setView] = useState('all')
  const [kind, setKind] = useState(null)
  const [skill, setSkill] = useState(null)
  const [open, setOpen] = useState(null)
  const [rest, setRest] = useState(false)
  const pref = useSidebarPref?.(value => value)
  const frame = useFrame?.(value => value)
  const drawer = useUi?.(value => value.leftDrawer === true)
  const column = frame ? frameLayout({ viewport: frame.viewport, sidebarWidth: frame.sidebarWidth, pref, drawer, panel: null }).left : 'open'
  if (bot === undefined) return null

  const turns = page?.turns ?? 0
  const missed = page?.missed ?? 0
  // The turns that were marked as needing a skill. Without one, no turn was ever
  // judged for a skill, and a missed count of zero says nothing (#009).
  const needed = page?.needed ?? 0
  const since = page?.since ?? null
  const min = page?.min ?? 5
  const skills = Array.isArray(page?.skills) ? page.skills : []
  const active = skills.filter(item => item.used > 0 || item.expected > 0)
  const idle = skills.filter(item => item.used === 0 && item.expected === 0)
  const maxUsed = Math.max(1, ...skills.map(item => item.used))
  const { never, offered, unknown, shown } = rowsShown(page, { view, kind, skill })
  const isOpen = row => open !== null && open.sessionId === row.sessionId && open.turn === row.turn
  const chooseView = (next) => { setView(next); setKind(null); setOpen(null) }
  const toggle = (set, value) => { set(current => (current === value ? null : value)); setOpen(null) }
  const subtitle = turns === 0 ? t('Skill ledger') : [
    t('Skill ledger'),
    turns === 1 ? t('{count} turn', { count: turns }) : t('{count} turns', { count: turns }),
    missed > 0 ? t('{count} with a missed skill', { count: missed }) : null,
    since ? t('since {date}', { date: new Date(since).toLocaleDateString(dateLocale(), { month: 'short', day: 'numeric' }) }) : null,
  ].filter(Boolean).join(' · ')
  const others = (Array.isArray(roster?.bots) ? roster.bots : []).filter(item => typeof item?.id === 'string' && typeof item.name === 'string')
  const state = (title, line) => h('p', { className: 'bt-sl-state' }, h('b', null, title), line)

  let body
  if (turns === 0) {
    body = state(t('No turn recorded yet.'), t('A line is written each time this Bot finishes a turn.'))
  } else if (shown.length === 0) {
    body = view === 'missed' && kind === null && skill === null
      ? (needed === 0
        ? state(t('Not judged yet'), t('No skill was named for this turn.'))
        : state(t('No missed skill in these turns.'), t('Every skill a work named was loaded.')))
      : state(t('No turn here matches.'), t('Clear the filter, or pick another skill.'))
  } else {
    // A list cut at its newest rows says so; under a filter the count would mislead.
    const foot = skill === null && kind === null
      ? (view === 'all' && turns > shown.length ? t('Showing the latest {count} of {total} turns.', { count: shown.length, total: turns })
        : view === 'missed' && missed > shown.length ? t('Showing the latest {count} of {total} missed turns.', { count: shown.length, total: missed }) : null)
      : null
    body = [
      h('ul', { className: 'bt-sl-list', key: 'list', onKeyDown: (event) => { if (event.key === 'Escape') setOpen(null) } }, shown.map((row) => {
        const shownOpen = isOpen(row)
        const tags = tagsOf(row)
        return h('li', { className: 'bt-sl-item', key: `${row.sessionId}:${row.turn}`, ...(shownOpen ? { 'data-open': '' } : null) },
          h('button', {
            type: 'button', className: 'bt-sl-row', 'aria-expanded': shownOpen, 'data-turn': row.turn, 'data-session': row.sessionId,
            onClick: () => setOpen(shownOpen ? null : { sessionId: row.sessionId, turn: row.turn }),
          },
          h('time', { className: 'bt-sl-time', dateTime: row.at }, turnStamp(Date.parse(row.at))),
          h('i', { className: 'bt-sl-dot', 'data-out': row.outcome, 'aria-hidden': true }),
          h('span', { className: 'bt-sl-tags' }, tags.length ? tags.map(tag) : h('span', { className: 'bt-sl-quiet' }, t('No skill loaded'))),
          h('span', { className: 'bt-sl-out', 'data-out': row.outcome }, outcomeWord(row.outcome), row.workRef ? [' ', h('b', { key: 'ref' }, row.workRef)] : null)),
          // Closed, the detail is inert: neither read nor tabbed into while it is hidden.
          h('div', { className: 'bt-sl-detail', inert: !shownOpen }, h('div', null, detailOf(row))))
      })),
      foot ? h('p', { className: 'bt-sl-foot', key: 'foot' }, foot) : null,
    ]
  }

  return h('main', {
    className: 'bt-sl',
    'aria-label': t('Skill ledger'),
    'data-leading-clearance': column === 'open' ? undefined : '',
  },
  h('header', { className: 'bt-sl-head' },
    h('button', { type: 'button', className: 'bt-sl-back', 'aria-label': t('Back to conversation'), title: t('Back to conversation'), onClick: () => actions.skillLedgerBack?.() }, h(ChevronLeftIcon)),
    h(BotAvatar, { bot, size: 40, badge: false }),
    h('div', { className: 'bt-sl-who' }, h('h1', null, bot.name), h('p', null, subtitle)),
    h('div', { className: 'bt-sl-pick' },
      h('select', { className: 'bt-select', 'aria-label': t('Show another Bot'), value: botId, onChange: event => actions.openSkillLedger?.(event.target.value) },
        others.map(other => h('option', { key: other.id, value: other.id }, other.name))))),

  h('div', { className: 'bt-sl-body' },
    h('nav', { className: 'bt-sl-skills', 'aria-label': t('Skills') },
      turns === 0 ? null : [
        h('h2', { className: 'bt-sl-h2', key: 'title' }, t('Skills'), h('b', null, active.length), h('span', { className: 'bt-sl-hint' }, t('Proficiency'))),
        h('ul', { className: 'bt-sl-list-skills', key: 'skills' }, active.map((item) => {
          const judge = judgeOf(item, min)
          return h('li', { key: item.name },
            h('button', { type: 'button', className: 'bt-sl-skill', 'data-skill': item.name, 'aria-pressed': skill === item.name, title: judge.title, onClick: () => toggle(setSkill, item.name) },
              h('span', { className: 'bt-sl-skill-name' }, item.name),
              h('span', { className: 'bt-sl-skill-judge', ...(judge.percent === null ? { 'data-few': '' } : null) }, judge.text),
              h('span', { className: 'bt-sl-skill-meta' },
                t('Used {count} times', { count: item.used }),
                item.missed > 0 ? [' · ', h('i', { key: 'missed' }, t('missed {count}', { count: item.missed }))] : null,
                item.notOffered > 0 ? [' · ', h('i', { key: 'absent', 'data-absent': '' }, t('never offered {count}', { count: item.notOffered }))] : null,
                item.samples > 0 && judge.percent === null ? [' · ', t('{count} of {min} judged', { count: item.samples, min })] : null),
              h('span', { className: 'bt-sl-bar', 'aria-hidden': true }, h('i', { style: { width: `${Math.round(item.used / maxUsed * 100)}%` } }))))
        })),
        idle.length ? [
          h('button', { type: 'button', className: 'bt-sl-rest', key: 'rest', 'aria-expanded': rest, onClick: () => setRest(value => !value) },
            t('{count} more offered, never loaded', { count: idle.length })),
          rest ? h('ul', { className: 'bt-sl-rest-tags', key: 'tags' }, idle.map(item => h('li', { key: item.name }, h('span', null, item.name), item.offered > 0 ? [' ', h('span', { className: 'bt-sl-quiet' }, `×${item.offered}`)] : null))) : null,
        ] : null,
        h('p', { className: 'bt-sl-note', key: 'note' }, t('Proficiency is the share of judged uses that passed, read at its lower bound. It takes {min} judged uses before a number shows.', { min })),
      ]),
    h('section', { className: 'bt-sl-turns', 'aria-label': t('Turns') },
      h('div', { className: 'bt-sl-tools' },
        h(Segmented, { label: t('What is shown'), value: view, className: 'bt-sl-seg' },
          h('button', { type: 'button', 'aria-pressed': view === 'all', 'data-view': 'all', onClick: () => chooseView('all') }, t('All {count}', { count: turns })),
          h('button', { type: 'button', 'aria-pressed': view === 'missed', 'data-view': 'missed', onClick: () => chooseView('missed') }, needed === 0 ? t('Not judged yet') : t('Missed {count}', { count: missed }))),
        view === 'missed' ? KINDS.map(([name, tone]) => {
          const count = name === 'never' ? never.length : name === 'offered' ? offered.length : unknown.length
          // A kind nobody turned up in is not offered as a chip; zero is shown but inert.
          if (name === 'unknown' && count === 0) return null
          return h('button', {
            type: 'button', key: name, className: 'bt-sl-kind', 'data-kind': name, ...(tone === null ? null : { 'data-tone': tone }),
            'aria-pressed': kind === name, disabled: count === 0, onClick: () => toggle(setKind, name),
          }, kindLabel(name, count))
        }) : null,
        skill !== null ? h('span', { className: 'bt-sl-filter' }, h('span', null, skill),
          h('button', { type: 'button', 'aria-label': t('Clear the skill filter'), onClick: () => { setSkill(null); setOpen(null) } }, h(CloseIcon))) : null),
      readError ? h('div', { className: 'bt-error', role: 'alert' }, readError) : null,
      page === null && !readError ? state(t('Loading…'), '') : null,
      page === null ? null : body)))
}

// One page per Bot: the key changes with the Bot, so its view, filters and open turn start
// fresh and the last Bot's read is cancelled.
export function SkillLedger(props) {
  return h(Ledger, { key: props.botId, ...props })
}

// A main-area page for every Bot, Main Bots too, under `skill-ledger:<id>`, the way a
// professional Bot's card gets `bot:<id>`. The roster decides which keys are live; a Bot
// that leaves the roster takes its page with it.
export function installSkillLedgerPanels({ ctx, roster, face }) {
  const held = new Map()
  const sync = () => {
    const snapshot = roster.getSnapshot()
    const ids = (Array.isArray(snapshot?.bots) ? snapshot.bots : [])
      .map(item => item?.id)
      .filter(id => typeof id === 'string' && id !== '')
    for (const [id, dispose] of held) if (!ids.includes(id)) { dispose(); held.delete(id) }
    for (const id of ids) {
      if (held.has(id)) continue
      held.set(id, ctx.slots.inject('main', () => ctx.slots.register({
        name: 'main', key: panelKey(id), inject: () => ({ ...face(), botId: id }),
      }, SkillLedger)))
    }
  }
  const off = roster.subscribe(sync)
  sync()
  return () => { off(); for (const dispose of held.values()) dispose(); held.clear() }
}

export const skillLedgerActions = ({ ctx, actions }) => ({
  skillLedgerView: (botId, signal) => call('skill-ledger-view', { botId }, signal),
  // The roster lists a Bot a beat before its page is registered, and selecting a key that
  // nothing registered throws in DSH: until then the click does nothing.
  openSkillLedger: (botId) => {
    if (typeof botId !== 'string' || botId === '' || !panelRegistered(ctx, panelKey(botId))) return
    // The settings dialog covers the main area: it closes first, or the click looks dead.
    actions.closeSettings?.()
    ctx.layout.selectPanel(panelKey(botId))
  },
  skillLedgerBack: () => ctx.layout.selectPanel(null),
})

export const SKILL_LEDGER_CSS = `
.bt-sl{position:relative;flex:1;min-height:0;min-width:0;display:flex;flex-direction:column;padding:calc(18px + var(--dsh-frame-top-clearance,0px)) 46px 0 28px;color:var(--bt-ink);font-family:var(--bt-font);container:bt-sl / inline-size}
.bt-sl[data-leading-clearance]{padding-left:calc(28px + var(--dsh-frame-leading-clearance,0px))}
.bt-sl-head{flex:none;display:flex;align-items:center;gap:14px;min-height:60px}
.bt-sl-back{display:grid;place-items:center;flex:none;width:32px;height:32px;border:0;border-radius:50%;background:transparent;color:var(--bt-ink);cursor:pointer;transition:background-color .12s ease}
.bt-sl-back:hover{background:var(--bt-hover)}
.bt-sl-back svg{width:16px;height:16px}
.bt-sl-who{flex:1;min-width:0}
.bt-sl-who h1{margin:0;font-size:17px;line-height:24px;font-weight:500;letter-spacing:-.01em;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.bt-sl-who p{margin:2px 0 0;color:var(--bt-ink-2);font-size:12px;line-height:16px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bt-sl-pick{flex:none}
.bt-sl-pick .bt-select{min-width:132px;max-width:220px}
.bt-sl-body{flex:1;min-height:0;margin-top:14px;display:grid;grid-template-columns:264px minmax(0,1fr);gap:32px}

.bt-sl-skills{min-height:0;overflow-y:auto;scrollbar-width:thin;scrollbar-color:var(--bt-line-2) transparent}
.bt-sl-h2{display:flex;align-items:baseline;gap:6px;margin:0 0 2px;font-size:13px;line-height:18px;font-weight:600}
.bt-sl-h2 b{color:var(--bt-ink-3);font-weight:400}
.bt-sl-hint{flex:1;text-align:right;color:var(--bt-ink-3);font-size:12px;line-height:16px;font-weight:400}
.bt-sl-list-skills{margin:0;padding:0;list-style:none}
.bt-sl-skill{display:grid;grid-template-columns:minmax(0,1fr) auto;grid-template-areas:"name judge" "meta meta" "bar bar";row-gap:1px;column-gap:8px;align-items:baseline;width:100%;box-sizing:border-box;margin:0;padding:7px 8px;border:0;border-radius:8px;background:transparent;color:var(--bt-ink);font:inherit;text-align:left;cursor:pointer;transition:background-color .12s ease}
.bt-sl-skill:hover{background:var(--bt-hover)}
.bt-sl-skill[aria-pressed=true]{background:var(--bt-active)}
.bt-sl-skill-name{grid-area:name;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font-family:var(--bt-mono);font-size:13px;line-height:18px}
.bt-sl-skill[aria-pressed=true] .bt-sl-skill-name{font-weight:600}
.bt-sl-skill-judge{grid-area:judge;color:var(--bt-ink);font-size:12px;line-height:18px;font-variant-numeric:tabular-nums;white-space:nowrap}
.bt-sl-skill-judge[data-few]{color:var(--bt-ink-3)}
.bt-sl-skill-meta{grid-area:meta;display:flex;min-width:0;overflow:hidden;white-space:nowrap;color:var(--bt-ink-2);font-size:12px;line-height:16px;font-variant-numeric:tabular-nums}
.bt-sl-skill-meta i{font-style:normal;color:var(--bt-warn)}
.bt-sl-skill-meta i[data-absent]{color:var(--bt-danger)}
.bt-sl-bar{grid-area:bar;display:block;height:2px;margin-top:6px;border-radius:999px;background:var(--bt-line);overflow:hidden}
.bt-sl-bar i{display:block;height:100%;border-radius:inherit;background:var(--bt-ink-2);transition:width .12s ease}
.bt-sl-rest{margin:4px 0 0;padding:6px 8px;border:0;border-radius:8px;background:transparent;color:var(--bt-ink-3);font:inherit;font-size:12px;line-height:16px;text-align:left;cursor:pointer}
.bt-sl-rest:hover{background:var(--bt-hover);color:var(--bt-ink-2)}
.bt-sl-rest-tags{display:flex;flex-wrap:wrap;gap:6px;margin:0;padding:0 8px 8px;list-style:none}
.bt-sl-rest-tags li{display:inline-flex;align-items:baseline;gap:4px;max-width:100%;padding:1px 7px;border-radius:4px;background:var(--bt-tag-bg);color:var(--bt-ink-2);font-family:var(--bt-mono);font-size:12px;line-height:16px;overflow-wrap:anywhere}
.bt-sl-note{margin:12px 8px 0;color:var(--bt-ink-3);font-size:12px;line-height:16px}

.bt-sl-turns{min-width:0;min-height:0;display:flex;flex-direction:column}
.bt-sl-tools{flex:none;display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-height:32px}
.bt-sl-seg button{flex:none;height:28px;padding:0 10px;font-size:12px}
.bt-sl-kind{height:28px;padding:0 10px;border:0;border-radius:999px;background:transparent;color:var(--bt-ink-2);font:inherit;font-size:12px;line-height:16px;white-space:nowrap;cursor:pointer;font-variant-numeric:tabular-nums;transition:background-color .12s ease}
.bt-sl-kind:hover:not(:disabled){background:var(--bt-hover)}
.bt-sl-kind[data-tone=warn]{color:var(--bt-warn)}
.bt-sl-kind[data-tone=danger]{color:var(--bt-danger)}
.bt-sl-kind[aria-pressed=true]{background:var(--bt-active)}
.bt-sl-kind:disabled{opacity:.4;cursor:default}
.bt-sl-filter{display:inline-flex;align-items:center;gap:4px;height:28px;max-width:220px;padding:0 4px 0 10px;border-radius:999px;background:var(--bt-active);color:var(--bt-ink);font-family:var(--bt-mono);font-size:12px;line-height:16px;white-space:nowrap}
.bt-sl-filter span{min-width:0;overflow:hidden;text-overflow:ellipsis}
.bt-sl-filter button{display:grid;place-items:center;width:28px;height:28px;margin:0 -2px 0 0;padding:0;border:0;border-radius:50%;background:transparent;color:var(--bt-ink-2);cursor:pointer}
.bt-sl-filter button:hover{background:var(--bt-hover);color:var(--bt-ink)}
.bt-sl-filter svg{width:12px;height:12px}
.bt-sl button:focus-visible{outline:2px solid var(--bt-accent);outline-offset:2px}
.bt-sl-row:focus-visible{outline-offset:-2px}

.bt-sl-list{flex:1;min-height:0;margin:4px 0 0;padding:0;overflow-y:auto;scrollbar-width:thin;scrollbar-color:var(--bt-line-2) transparent;list-style:none}
.bt-sl-item{margin:0;padding:0}
.bt-sl-row{display:grid;grid-template-columns:60px 10px minmax(0,1fr) auto;column-gap:10px;align-items:center;width:100%;box-sizing:border-box;min-height:38px;padding:4px 10px;border:0;border-radius:8px;background:transparent;color:var(--bt-ink);font:inherit;text-align:left;cursor:pointer;transition:background-color .12s ease}
.bt-sl-row:hover{background:var(--bt-hover)}
.bt-sl-item[data-open]>.bt-sl-row{background:var(--bt-active)}
.bt-sl-time{color:var(--bt-ink-3);font-size:12px;line-height:16px;font-variant-numeric:tabular-nums;white-space:nowrap}
.bt-sl-dot{display:block;width:8px;height:8px;border-radius:50%;corner-shape:round;background:var(--bt-line-2)}
.bt-sl-dot[data-out=pass]{background:var(--bt-green)}
.bt-sl-dot[data-out=fail]{background:var(--bt-danger)}
.bt-sl-tags{display:flex;flex-wrap:wrap;gap:2px 6px;min-width:0;align-items:center}
.bt-sl-tag{flex:none;max-width:min(200px,100%);box-sizing:border-box;padding:1px 7px;border-radius:4px;background:var(--bt-tag-bg);color:var(--bt-ink);font-family:var(--bt-mono);font-size:12px;line-height:16px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bt-sl-tag[data-state=missed]{color:var(--bt-warn)}
.bt-sl-tag[data-state=absent]{color:var(--bt-danger)}
.bt-sl-tag[data-state=extra]{color:var(--bt-ink-2)}
.bt-sl-quiet{min-width:0;color:var(--bt-ink-3);font-size:12px;line-height:16px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bt-sl-out{display:flex;align-items:center;gap:8px;color:var(--bt-ink-2);font-size:12px;line-height:16px;white-space:nowrap;font-variant-numeric:tabular-nums}
.bt-sl-out b{font-weight:400;color:var(--bt-ink-3)}
.bt-sl-out[data-out=pass]{color:var(--bt-ink)}
.bt-sl-out[data-out=fail]{color:var(--bt-danger)}

.bt-sl-detail{display:grid;grid-template-rows:0fr;transition:${spring(SPRING_SHAPE, 'grid-template-rows')}}
.bt-sl-item[data-open]>.bt-sl-detail{grid-template-rows:1fr}
.bt-sl-detail>div{min-height:0;overflow:hidden}
.bt-sl-detail dl{display:grid;grid-template-columns:76px minmax(0,1fr);align-items:baseline;gap:3px 12px;margin:0;padding:2px 10px 12px 100px;animation:bt-sl-in .22s ease-out backwards}
.bt-sl-detail dt{color:var(--bt-ink-3);font-size:12px;line-height:16px}
.bt-sl-detail dd{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 6px;min-width:0;margin:0;color:var(--bt-ink);font-size:13px;line-height:18px;overflow-wrap:anywhere}
.bt-sl-detail i{font-style:normal;color:var(--bt-ink-2)}
@keyframes bt-sl-in{from{opacity:0;transform:translateY(-3px)}}
.bt-sl-state{display:flex;flex-direction:column;gap:2px;margin:0;padding:26px 12px;color:var(--bt-ink-2);font-size:13px;line-height:18px;text-align:center}
.bt-sl-state b{color:var(--bt-ink);font-weight:500}
.bt-sl-foot{margin:8px 10px 0;color:var(--bt-ink-3);font-size:12px;line-height:16px}

@container bt-sl (max-width:760px){
  .bt-sl{padding:14px 16px 0}
  .bt-sl-head{min-height:52px;gap:8px}
  .bt-sl-pick .bt-select{min-width:0;max-width:124px;padding-right:26px}
  .bt-sl-body{grid-template-columns:minmax(0,1fr);grid-template-rows:auto minmax(0,1fr);gap:8px}
  .bt-sl-skills{display:flex;gap:6px;overflow-x:auto;overflow-y:hidden;scrollbar-width:none;padding-bottom:4px}
  .bt-sl-h2,.bt-sl-rest,.bt-sl-note{display:none}
  .bt-sl-list-skills{display:flex;flex:none;gap:6px;margin:0}
  .bt-sl-skill{flex:none;display:flex;align-items:baseline;gap:8px;width:auto;max-width:260px;padding:5px 10px;border-radius:999px}
  .bt-sl-bar{display:none}
  .bt-sl-skill-name{flex:none}
  .bt-sl-skill-meta{flex:1}
  .bt-sl-skill-judge{flex:none}
  .bt-sl-detail dl{padding-left:10px}
}
@container bt-sl (max-width:520px){
  .bt-sl-head>.bt-mark{display:none}
  .bt-sl-pick .bt-select{max-width:104px}
  .bt-sl-row{column-gap:8px;padding:4px 6px}
  .bt-sl-out b{display:none}
}
@media (prefers-reduced-motion:reduce){.bt-sl-detail{transition:none}.bt-sl-detail dl{animation:none}}
`
