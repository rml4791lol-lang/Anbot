import { createElement as h, Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { inkText } from '../../../client/inks.js'
import { dayLabel } from '../../../client/text.js'
import { colorOf, BotMark } from '../../../client/mark.js'
import { stripLongNote } from '../../reply-view/client.fold.js'
import { useEscape } from '../../../client/overlay-hooks.js'
import { layoutOf } from '../../../client/themes.js'
import { WorkPauseCard } from '../../dispatch/client.work-pause-card.js'
import { t } from '../../../client/i18n.js'

const SHEET_EXIT_MS = 220
const EMPTY = []
const useNullWork = () => EMPTY

// What a person reads of a hand-off: no work number and no bracketed section tag
// ([Acceptance], [Scope]…) — those are the Bots' own bookkeeping.
const TAG_LINE = /^[ \t]*\[[^\]\n]{2,48}\][ \t]*/gm
const BOOKKEEPING_LINE = /^[ \t]*(?:-\s*)?brief-file artifact\s*[:：][^\n]*\n?|^Run every required check in this work[^\n]*\n?/gm
// Internal bookkeeping inside a message (t190): attempt ids, check fields such as
// checks[0].path, sha256 digests, and the absolute path of the app's own workspace.
const ATTEMPT = /[（(]\s*attempt[.\s]+[\w-]+(?:\s+of\s+\d+)?\s*[)）]|(?:，|,)?\s*attemptId\s*与当前尝试一致/gi
const CHECK_FIELD = /\b(?:checks\[\d+\]\.\w+|expect\.digest)(\s*[=:：]\s*(?:"[^"\n]*"|'[^'\n]*'|`[^`\n]*`))?/g
const HEX = /["'`]?(?:sha256:)?\b[0-9a-f]{32,}\b(?:…|\.\.\.)?["'`]?/gi
const DIGEST_WORD = /(?:(?:，|,|、)\s*)?\b(?:sha256|digest)\b(?:\s*[=:：]\s*)?/gi
const WORKSPACE_PATH = /\/(?:private\/)?tmp\/(?:[^\/\s`"'()（）]+\/){1,4}bot\/workspace\/|\/private\/tmp\/(?:…|\.\.\.)\//g
// Session ids and the app's own data folders under /tmp are bookkeeping too (t210).
// "typed check" is the Bots' own term for an acceptance check.
const TYPED_CHECK = /\btyped[ -]checks?\b/gi
const SESSION_ID = /\bsession-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi
const HOME_PATH = /\/(?:private\/)?tmp\/anbot-[\w-]*home\/(?:bot\/)?(?:sessions\/--[^\/\s]*--\/|workspace\/)?/g
export const plainBrief = text => String(text ?? '')
  .replace(/[ \t]*#W\d+\b/g, '')
  .replace(TAG_LINE, '')
  .replace(BOOKKEEPING_LINE, '')
  .replace(ATTEMPT, '')
  .replace(CHECK_FIELD, '')
  .replace(HEX, '')
  .replace(DIGEST_WORD, '')
  .replace(WORKSPACE_PATH, '')
  .replace(SESSION_ID, '')
  .replace(HOME_PATH, '')
  .replace(TYPED_CHECK, '检查项')
  .replace(/[（(]\s*[)）]/g, '')
  .replace(/（\s*(?:或去掉该检查、?)?改用\s*对绝对路径）/g, '（或去掉该检查）')
  .replace(/（路径与\s*见上）/g, '')
  .replace(/，\s*用\s+(?=（)/g, '，')
  .replace(/[、，,]\s*(?=[；;。\n]|$)/gm, '')
  .replace(/[ \t]+([，。；、）)])/g, '$1')
  .replace(/[ \t]{2,}/g, ' ')
  .replace(/\n{3,}/g, '\n\n')
  .trim()
const oneLine = (text, max = 60) => {
  const line = plainBrief(text).split('\n').find(part => part.trim() !== '') ?? ''
  return line.length > max ? line.slice(0, max - 1) + '…' : line
}

// Where the professional Bot stands, in two plain lines: what it does now and what is next,
// from its recorded tasks and from the exchange itself. null while nothing was handed to it.
export function progressOf({ entries, tasks, lead, pro }) {
  const list = Array.isArray(entries) ? entries : []
  let at = -1
  list.forEach((entry, index) => { if (entry.role === 'request' && entry.to === pro.id) at = index })
  if (at < 0) return null
  const after = list.slice(at + 1).filter(entry => entry.from === pro.id)
  const replied = after.some(entry => entry.role === 'reply')
  const asking = !replied && after.length > 0 && after[after.length - 1].role === 'ask_back'
  const own = Array.isArray(tasks) ? tasks : []
  const working = own.find(item => item.state === 'working')
  const stuck = own.find(item => item.state === 'needs-review')
  const reported = own.find(item => item.state === 'reported')
  const pending = own.filter(item => item.state === 'pending')
  const handBack = t('Next: hand the result to {lead} to check', { lead: lead.name })
  if (replied && working === undefined) return { now: t('Finished. {lead} has the result.', { lead: lead.name }), next: null, done: true }
  if (asking) return { now: t('Waiting for {lead} to answer a question', { lead: lead.name }), next: null, done: false }
  if (stuck !== undefined) return { now: t('Stuck, waiting for {lead}', { lead: lead.name }), next: null, done: false }
  if (reported !== undefined && working === undefined) return { now: t('Waiting for {lead} to check the result', { lead: lead.name }), next: null, done: false }
  const now = working !== undefined && oneLine(working.task) !== '' ? t('Now: {task}', { task: oneLine(working.task) }) : t('Working on the task {lead} gave it', { lead: lead.name })
  const next = pending.length > 0 && oneLine(pending[0].task) !== '' ? t('Next: {task}', { task: oneLine(pending[0].task) }) : handBack
  return { now, next, done: false }
}

const roleTagOf = (role) => {
  switch (role) {
    case 'note': return t('Silent note')
    case 'ask_back': return t('Question')
    case 'answer': return t('Answer')
    case 'reply': return t('Completed')
    default: return null
  }
}

// `Bubbles` is the chat bubble list, passed by the shell (client/overlays.js): the reply
// registry draws it, and this dialog must not import the registry it is drawn from.
export function ExchangeDialog({ pair, paneLeft, roster, actions, useWork, Bubbles }) {
  const [entries, setEntries] = useState(null)
  const [tasks, setTasks] = useState(null)
  const [briefOpen, setBriefOpen] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const useReadWork = useWork ?? useNullWork
  const pausedAll = useReadWork(state => state.paused ?? EMPTY)
  const pausedHere = pausedAll.filter(item =>
    (item.from === pair[0] && item.to === pair[1]) || (item.from === pair[1] && item.to === pair[0]))
  const log = useRef(null)
  const atEnd = useRef(true)
  useLayoutEffect(() => {
    if (entries !== null && atEnd.current && log.current) log.current.scrollTop = log.current.scrollHeight
  }, [entries, pausedHere.length])
  // The sheet slides back down before it unmounts.
  const close = () => {
    if (leaving) return
    setLeaving(true)
    setTimeout(() => actions.closeOverlay(), SHEET_EXIT_MS)
  }
  useEscape(close)
  useEffect(() => {
    let stop = false
    let timer
    let seen = null
    atEnd.current = true
    setEntries(null)
    const mains = Array.isArray(roster.mainBotIds) ? roster.mainBotIds : []
    const proId = mains.includes(pair[0]) && !mains.includes(pair[1]) ? pair[1] : mains.includes(pair[1]) && !mains.includes(pair[0]) ? pair[0] : null
    setBriefOpen(false)
    setTasks(null)
    const load = async () => {
      const result = await actions.exchange(pair[0], pair[1])
      const card = proId === null ? null : await Promise.resolve(actions.botCard?.(proId)).catch(() => null)
      if (stop) return
      const key = JSON.stringify([result ?? [], card?.tasks ?? null])
      if (key !== seen) { seen = key; setEntries(result ?? []); setTasks(Array.isArray(card?.tasks) ? card.tasks : null) }
      timer = setTimeout(load, document.hidden ? 8000 : 2000)
    }
    void load()
    return () => { stop = true; clearTimeout(timer) }
  }, [pair[0], pair[1]])
  const left = roster.byId[pair[0]]
  const right = roster.byId[pair[1]]
  const flat = layoutOf(roster.prefs) === 'flat'
  const mains = Array.isArray(roster.mainBotIds) ? roster.mainBotIds : []
  const leadBot = left && right ? (mains.includes(left.id) && !mains.includes(right.id) ? left : mains.includes(right.id) && !mains.includes(left.id) ? right : null) : null
  const proBot = leadBot === null ? null : leadBot === left ? right : left
  const progress = leadBot !== null && entries !== null ? progressOf({ entries, tasks, lead: leadBot, pro: proBot }) : null
  let briefShown = false
  let lastDay = 0
  return h('div', { className: 'bt-pane bt-exchange', style: { left: paneLeft }, 'data-leaving': leaving || undefined },
    h('div', { className: 'bt-dialog', role: 'dialog', 'aria-label': t('Bot exchange') },
      h('div', { className: 'bt-head' }, h('span', { className: 'bt-pill', style: { cursor: 'default' } },
        left ? h(BotMark, { bot: left, size: 22 }) : null, left?.name ?? '?',
        h('span', { className: 'bt-swap' }, '⇄'),
        right ? h(BotMark, { bot: right, size: 22 }) : null, right?.name ?? '?')),
      h('div', { ref: log, className: 'bt-dialog-log', role: 'log', 'aria-label': t('Bot exchange transcript'), onScroll: (event) => {
        const node = event.currentTarget
        atEnd.current = node.scrollHeight - node.scrollTop - node.clientHeight < 2
      } },
        entries === null ? h('div', { className: 'bt-hint' }, t('Loading…'))
          : entries.length === 0 && pausedHere.length === 0 ? h('div', { className: 'bt-hint' }, t('No messages yet'))
            : h(Fragment, null,
              progress === null ? null : h('div', { className: 'bt-hint', role: 'status', style: { display: 'flex', flexDirection: 'column', gap: '2px', padding: '8px 12px', margin: '0 0 8px', borderRadius: '10px', background: 'var(--bt-card)' } },
                h('span', { style: { fontWeight: 600 } }, progress.now),
                progress.next === null ? null : h('span', null, progress.next)),
              entries.map((entry) => {
                // The long brief a lead gave the Bot is folded behind one line until opened.
                if (leadBot !== null && entry.role === 'request' && entry.to === proBot.id) {
                  if (briefShown) return null
                  briefShown = true
                  const briefs = entries.filter(item => item.role === 'request' && item.to === proBot.id)
                  return h('div', { key: 'brief', className: 'bt-group-msg' },
                    h('button', { type: 'button', className: 'bt-soft bt-soft-sm', 'aria-expanded': briefOpen, onClick: () => setBriefOpen(value => !value) },
                      t('The task {lead} gave {name}', { lead: leadBot.name, name: proBot.name }), ' ', briefOpen ? '▾' : '▸'),
                    briefOpen ? h(Bubbles, { texts: briefs.map(item => plainBrief(stripLongNote(item.text))), roster, selfId: leadBot.id, actions, lead: null }) : null)
                }
                const bot = roster.byId[entry.from] ?? { id: entry.from, name: t('You'), color: 'gray' }
                const showDay = entry.time - lastDay > 30 * 60 * 1000
                lastDay = entry.time
                if (entry.role === 'cancelled' || entry.role === 'stopped') {
                  const ref = ''
                  const label = entry.role === 'cancelled'
                    ? t('{name} cancelled work{ref}: {reason}', { name: bot.name, ref, reason: stripLongNote(entry.text) })
                    : t('{name} stopped the turn: {reason}', { name: bot.name, reason: stripLongNote(entry.text) })
                  return h(Fragment, { key: entry.id },
                    showDay ? h('time', { className: 'bt-time' }, dayLabel(entry.time)) : null,
                    h('div', { className: 'bt-event' }, label))
                }
                // A long message comes with its start only; the rest is read on request.
                const whole = entry.length === undefined ? undefined : { length: entry.length, load: () => actions.exchangeText(entry.id, entry.from, entry.to) }
                const lead = h('span', { className: 'bt-lead' }, h(BotMark, { bot: bot, size: 22 }))
                const tag = roleTagOf(entry.role)
                return h(Fragment, { key: entry.id },
                  showDay ? h('time', { className: 'bt-time' }, dayLabel(entry.time)) : null,
                  h('div', { className: 'bt-group-msg' },
                    h('span', { className: 'bt-group-name', style: flat ? undefined : { color: inkText(colorOf(bot)) } },
                      flat ? lead : null,
                      bot.name,
                      tag ? h('span', { className: 'bt-tag', style: { marginLeft: '4px' } }, tag) : null),
                    h(Bubbles, { texts: [plainBrief(stripLongNote(entry.text))], roster, selfId: bot.id, actions, whole, lead: flat ? null : lead })))
              }),
              pausedHere.map(item => h(WorkPauseCard, { key: item.id, work: item, roster, actions, inline: true })))),
      h('div', { className: 'bt-dialog-foot' }, h('button', { type: 'button', className: 'bt-soft', onClick: close }, t('Close Chat')))))
}
