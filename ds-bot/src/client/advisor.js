// The advisor on a Bot: its configuration in the details panel and in Settings,
// the opinion card on a turn's tail or above the composer, and the notes a look
// leaves. The host writes the opinions (host/advisor.js); the roster's `advisor`
// view carries them here, so a card needs no second read of the session log.
import { createElement as h, Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { call } from './api.js'
import { t } from './i18n.js'
import { Segmented, SPRING_SHAPE, SPRING_TAP, SPRING_POP, spring } from './motion.js'
import { useAnchoredMenu } from './model-menu.js'
import { BotMark } from './mark.js'
import { ChevronDownIcon, CheckIcon, EyeIcon } from './icons.js'
import { useTurnFacts } from './btw.js'
import { seqNum } from './btw-model.js'
import { clock } from '../shared/star-model.js'

const TRIGGERS = ['plan', 'stage', 'turnEnd', 'failure', 'manual']
const TRIGGER_KEYS = {
  plan: 'After a plan is set',
  stage: 'After a stage passes',
  turnEnd: 'Before a turn ends',
  failure: 'On failure or when stuck',
  manual: 'When I ask',
}
const TRIGGER_LOOKED = {
  plan: 'after a plan was set',
  stage: 'after a stage passed',
  turnEnd: 'before the turn ended',
  failure: 'after a failure',
  manual: 'when you asked',
}
const SCOPE_LABELS = [['digest', 'Digest'], ['digest-and-changes', '+ Changes'], ['digest-changes-tests', '+ Tests']]
const DELIVERY_LABELS = [['show', 'Only me'], ['send', 'Also the Bot'], ['block', 'Stop on must']]
const LEVEL_LABELS = { must: 'Must', suggest: 'Suggest', optional: 'Optional' }
const PER_TURN = [1, 2, 3, 5, 10]

const num = value => (typeof value === 'number' && Number.isFinite(value) ? value : 0)
const fmt = value => num(value).toLocaleString('en-US')
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const opinionTime = at => clock(at).slice(0, 5)

// The roster's advisor view, or an empty one before the host has answered.
function opinionsOf(roster) {
  const opinions = roster?.advisor?.opinions
  if (!isRecord(opinions)) return []
  return Object.values(opinions).filter(opinion => isRecord(opinion) && typeof opinion.id === 'string')
}
const adoptionOf = (roster, opinionId) => {
  const list = roster?.advisor?.adoptions?.[opinionId]?.itemIndexes
  return Array.isArray(list) ? list.filter(index => Number.isInteger(index)) : []
}
const targetName = (roster, target) => {
  if (target === null || target === undefined) return t('Pick a model or Bot')
  if (target.kind === 'bot') return roster?.byId?.[target.id]?.name ?? roster?.bots?.find(bot => bot.id === target.id)?.name ?? target.id
  const served = (roster?.models ?? []).find(model => model.ref === target.id)
  return served?.name ?? target.id
}

// A switch matching the one every settings row uses.
function AdvisorSwitch({ on, label, disabled, onChange }) {
  return h('button', { type: 'button', role: 'switch', className: 'bt-switch', 'aria-checked': on, 'aria-label': label, disabled, onClick: () => onChange(!on) },
    h('span', { className: 'bt-switch-knob', 'aria-hidden': true }))
}

// The saved advisor record and today's use. Every write returns the cleaned record,
// so the section shows what the host kept rather than what was typed.
function useAdvisorRecord(bot, roster) {
  const [read, setRead] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const botId = bot?.id
  useEffect(() => {
    if (botId === undefined) return undefined
    let live = true
    Promise.all([call('advisor-config', { botId }), call('advisor-usage', { botId })]).then(
      ([config, usage]) => { if (live) { setRead({ config, usage }); setError('') } },
      failure => { if (live) setError(failure?.message ?? String(failure)) },
    )
    return () => { live = false }
  }, [botId])
  const save = (patch) => {
    if (botId === undefined) return
    setBusy(true)
    setError('')
    Promise.all([call('advisor-set', { botId, ...patch }), call('advisor-usage', { botId })]).then(
      ([config, usage]) => { setRead(current => ({ config, usage: usage ?? current?.usage })) },
      failure => setError(failure?.message ?? String(failure)),
    ).finally(() => setBusy(false))
  }
  const refreshUsage = () => {
    if (botId === undefined) return
    call('advisor-usage', { botId }).then(
      usage => setRead(current => (current === null ? current : { ...current, usage })),
      () => {},
    )
  }
  return { read, setRead, busy, setBusy, error, setError, save, refreshUsage }
}

// The picker of who advises: another Bot, or one model the team can run.
function TargetPicker({ bot, roster, target, inherited, disabled, onPick }) {
  const { isOpen, shownPlace, leaving, button, menu, open, close } = useAnchoredMenu(240)
  const bots = (roster?.bots ?? []).filter(entry => entry.id !== bot.id)
  const models = roster?.models ?? []
  const current = target
  const pick = (next) => { close(); onPick(next) }
  return h(Fragment, null,
    h('button', {
      type: 'button', ref: button, className: 'bt-adv-pick', 'aria-haspopup': 'menu', 'aria-expanded': isOpen,
      'aria-label': t('Pick who advises {name}', { name: bot.name }), disabled,
      onClick: () => (isOpen ? close() : open()),
    },
    current === null
      ? h('span', { className: 'bt-adv-pick-val bt-adv-placeholder' }, t('Pick a model or Bot'))
      : target.kind === 'bot'
        ? h('span', { className: 'bt-adv-mark' }, h(BotMark, { bot: roster.byId?.[current.id] ?? { id: current.id, name: targetName(roster, current) }, size: 18 }))
        : h('span', { className: 'bt-adv-mark', 'aria-hidden': true }, h(EyeIcon)),
    h('span', { className: 'bt-adv-pick-val' }, targetName(roster, current)),
    inherited && current !== null ? h('span', { className: 'bt-adv-tag' }, t('Manager')) : null,
    h('span', { className: 'bt-adv-chevron', 'aria-hidden': true }, h(ChevronDownIcon))),
    shownPlace ? createPortal(h('div', { ref: menu, className: 'bt-menu bt-adv-menu', role: 'menu', 'aria-label': t('Who advises {name}', { name: bot.name }), style: shownPlace, 'data-leaving': leaving || undefined },
      bots.length > 0 ? h('h4', null, t('Bots')) : null,
      bots.map(entry => h('button', {
        key: `bot:${entry.id}`, type: 'button', role: 'menuitemradio', 'aria-checked': current?.kind === 'bot' && current.id === entry.id,
        onClick: () => pick({ kind: 'bot', id: entry.id }),
      }, h('span', { className: 'bt-adv-mark' }, h(BotMark, { bot: entry, size: 18 })), h('span', { className: 'bt-adv-menu-name' }, entry.name))),
      models.length > 0 ? h('h4', null, t('Models')) : null,
      models.map(model => h('button', {
        key: `model:${model.ref}`, type: 'button', role: 'menuitemradio', 'aria-checked': current?.kind === 'model' && current.id === model.ref,
        onClick: () => pick({ kind: 'model', id: model.ref }),
      }, h('span', { className: 'bt-adv-mark', 'aria-hidden': true }, h(EyeIcon)), h('span', { className: 'bt-adv-menu-name' }, model.name ?? model.ref))),
      current !== null ? h(Fragment, null, h('div', { className: 'bt-menu-sep', role: 'separator' }), h('button', { type: 'button', onClick: () => pick(null) }, h('span', { className: 'bt-adv-menu-name' }, t('Follow its manager')))) : null), document.body) : null)
}

// The configuration section: a switch, who advises, the five moments, what it reads,
// where the notes go, the limits, and today's use. `card` draws it as one settings
// card; otherwise it sits flat in the details panel.
export function AdvisorSection({ bot, roster, actions, run, card = false }) {
  const record = useAdvisorRecord(bot, roster)
  const [asking, setAsking] = useState(false)
  const [status, setStatus] = useState(null)
  const readOnly = roster?.readOnly === true
  const read = record.read
  const data = read?.config
  const usage = read?.usage
  const config = data?.config
  const on = config?.on === true
  const target = data?.target ?? null
  const inherited = data?.targetSource === 'manager'
  const effective = data?.effective === true
  const error = record.error
  const busy = record.busy

  const save = (patch) => {
    if (!readOnly) record.save(patch)
  }

  const setOn = (value) => {
    if (readOnly) return
    save({ on: value })
    if (!value) setStatus(null)
  }
  const pickTarget = (next) => { if (!readOnly) save({ target: next }) }
  const loadUsage = () => record.refreshUsage()

  const ask = async () => {
    if (asking || readOnly || bot.id === undefined) return
    setAsking(true)
    setStatus(null)
    try {
      const result = await call('advisor-review', { botId: bot.id, sessionId: bot.sessionId })
      if (result?.reviewed === true) {
        setStatus(result.empty === true ? { kind: 'empty' } : { kind: 'left', count: Array.isArray(result.opinion?.items) ? result.opinion.items.length : 0 })
        if (result.usage !== undefined) record.setRead(current => (current === null ? current : { ...current, usage: result.usage }))
      } else {
        setStatus({ kind: result?.reason === 'quota' ? 'quota' : 'failed' })
      }
    } catch {
      setStatus({ kind: 'failed' })
    } finally {
      setAsking(false)
    }
  }
  const statusText = status === null
    ? ''
    : status.kind === 'empty' ? t('The advisor looked and had nothing to remark.')
      : status.kind === 'failed' ? t('The advisor could not answer this time.')
        : status.kind === 'quota' ? t('Today’s limit is used up.')
          : status.kind === 'left' ? t(status.count === 1 ? 'Left {count} note.' : 'Left {count} notes.', { count: status.count }) : ''

  if (read === null && error === '') {
    return h('section', { className: card ? 'bt-adv-card' : 'bt-adv-sec', 'aria-label': t('Advisor') },
      h('div', { className: 'bt-adv-top' }, h('span', { className: 'bt-adv-note' }, t('Loading…'))))
  }
  if (read === null) {
    return h('section', { className: card ? 'bt-adv-card' : 'bt-adv-sec', 'aria-label': t('Advisor') },
      h('div', { className: 'bt-adv-top' }, h('span', { className: 'bt-adv-note' }, t('The advisor settings could not be read.')), h(AdvisorSwitch, { on: false, label: t('Advisor'), disabled: true, onChange: () => {} })))
  }
  const today = usage === undefined
    ? ''
    : usage.exhausted
      ? t('Today’s limit is used up.')
      : t('Today: {used} of {limit} tokens · {looks}', { used: fmt(usage.tokens), limit: fmt(usage.limit), looks: usage.reviews })
  const gate = on && target === null
  const manual = config?.triggers?.manual === true
  const perTurn = PER_TURN.includes(config?.limits?.perTurn) ? config.limits.perTurn : 1
  return h('section', { className: card ? 'bt-adv-card' : 'bt-adv-sec', 'aria-label': t('Advisor') },
    h('div', { className: 'bt-adv-top' },
      h('span', { className: 'bt-adv-note' }, on ? null : t('Another model or Bot looks at its work and leaves up to five notes.')),
      on ? h(TargetPicker, { bot, roster, target, inherited, disabled: busy || readOnly, onPick: pickTarget }) : null,
      h(AdvisorSwitch, { on, label: t('Advisor'), disabled: busy || readOnly, onChange: setOn })),
    error !== '' ? h('div', { className: 'bt-adv-error', role: 'alert' }, error) : null,
    on && gate ? h('p', { className: 'bt-adv-note bt-adv-gate' }, t('Pick who advises first.')) : null,
    on && !gate ? h(Fragment, null,
      h('div', { className: 'bt-adv-sub' }, t('Look when')),
      TRIGGERS.map(name => h('div', { key: name, className: 'bt-adv-row' },
        h('span', { className: 'bt-adv-label' }, t(TRIGGER_KEYS[name])),
        h(AdvisorSwitch, {
          on: config?.triggers?.[name] === true, label: t(TRIGGER_KEYS[name]), disabled: busy || readOnly,
          onChange: enabled => save({ triggers: { [name]: enabled } }),
        }))),
      h('div', { className: 'bt-adv-sub' }, t('Reads')),
      h('div', { className: 'bt-adv-seg' }, h(Segmented, { label: t('Reads'), value: config?.scope ?? 'digest' },
        SCOPE_LABELS.map(([value, label]) => h('button', {
          key: value, type: 'button', 'aria-pressed': (config?.scope ?? 'digest') === value, disabled: readOnly,
          onClick: () => save({ scope: value }),
        }, t(label))))),
      h('div', { className: 'bt-adv-sub' }, t('Notes go to')),
      h('div', { className: 'bt-adv-seg' }, h(Segmented, { label: t('Notes go to'), value: config?.delivery ?? 'show' },
        DELIVERY_LABELS.map(([value, label]) => h('button', {
          key: value, type: 'button', 'aria-pressed': (config?.delivery ?? 'show') === value, disabled: readOnly,
          onClick: () => save({ delivery: value }),
        }, t(label))))),
      h('div', { className: 'bt-adv-sub' }, t('Limits')),
      h('div', { className: 'bt-adv-row' }, h('span', { className: 'bt-adv-label' }, t('Per turn')),
        h('select', {
          className: 'bt-adv-select', 'aria-label': t('Per turn'), disabled: busy || readOnly,
          value: perTurn, onChange: event => save({ limits: { perTurn: Number(event.target.value) } }),
        }, PER_TURN.map(value => h('option', { key: value, value }, value)))),
      h('div', { className: 'bt-adv-row' }, h('span', { className: 'bt-adv-label' }, t('Tokens a day')),
        h('span', { className: 'bt-adv-control' },
          h('input', {
            className: 'bt-adv-num', type: 'text', inputMode: 'numeric', defaultValue: fmt(config?.limits?.tokensPerDay ?? 0),
            'aria-label': t('Tokens a day'), disabled: busy || readOnly,
            onKeyDown: (event) => { if (event.key === 'Enter' && !event.nativeEvent?.isComposing && event.keyCode !== 229) event.currentTarget.blur() },
            onBlur: (event) => {
              const value = Number(String(event.target.value).replace(/[^\d]/g, ''))
              if (value > 0 && value !== config?.limits?.tokensPerDay) save({ limits: { tokensPerDay: value } })
              event.target.value = fmt(value > 0 ? value : config?.limits?.tokensPerDay ?? 0)
              loadUsage()
            },
          }), h('span', { className: 'bt-adv-unit' }, t('tokens')))),
      today !== '' ? h('div', { className: 'bt-adv-today' }, today) : null,
      manual ? h('div', { className: 'bt-adv-foot' },
        h('button', { type: 'button', className: 'bt-soft bt-soft-sm', disabled: asking || readOnly || usage?.exhausted === true, onClick: () => void ask() },
          asking ? t('The advisor is looking…') : t('Ask the advisor to look')),
        statusText === '' ? null : h('span', { className: 'bt-adv-status', role: 'status', 'data-tone': status.kind === 'failed' || status.kind === 'quota' ? 'bad' : undefined }, statusText)) : null) : null)
}

// The line the chat draws where the user adopted an opinion: the note text itself stays out
// of the transcript, as it stays out of the star-map digest.
export function AdvisorNoteLine({ count }) {
  const n = num(count)
  return h('div', { className: 'bt-event bt-adv-event' },
    h('span', { className: 'bt-adv-event-ico', 'aria-hidden': true }, h(EyeIcon)),
    t(n === 1 ? 'Adopted {count} advisor note' : 'Adopted {count} advisor notes', { count: n }))
}

// The settings card, with the same section inside it.
export function AdvisorCard({ bot, roster, actions, run, Card }) {
  return h(Card, { title: t('Advisor') }, h(AdvisorSection, { bot, roster, actions, run, card: true }))
}

// One opinion: its level and reason per note, which ones were adopted, and the
// foot that says how many there are. Adoption is the user's instruction; the host
// records it and hands the adopted notes to the Bot.
export function AdvisorCardView({ opinion, sessionId, roster, actions, compact = false }) {
  const base = adoptionOf(roster, opinion.id)
  const [adopted, setAdopted] = useState(base)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const key = base.join(',')
  useEffect(() => { setAdopted(base) }, [key])
  const botId = opinion.botId ?? roster?.byId?.[sessionId]?.id
  const target = opinion.advisor
  const who = target === null || target === undefined ? t('Advisor') : targetName(roster, target)
  const mark = target?.kind === 'bot' && roster?.byId?.[target.id] !== undefined
    ? h(BotMark, { bot: roster.byId[target.id], size: 18 })
    : target === null || target === undefined ? h(EyeIcon) : null
  const trigger = TRIGGER_LOOKED[opinion.trigger] ?? TRIGGER_LOOKED.manual
  const items = Array.isArray(opinion.items) ? opinion.items : []
  const adopt = async (indexes) => {
    if (busy || botId === undefined) return
    const next = [...new Set(indexes)].sort((a, b) => a - b)
    setBusy(true)
    setError('')
    try {
      const result = await call('advisor-adopt', { botId, opinionId: opinion.id, itemIndexes: next })
      if (Array.isArray(result?.adopted)) setAdopted(result.adopted)
      else setAdopted(next)
    } catch (failure) {
      setError(failure?.message ?? String(failure))
    } finally {
      setBusy(false)
    }
  }
  const all = items.length > 0 && adopted.length >= items.length
  return h('section', { className: 'bt-adv', role: 'region', 'aria-label': `${t('Advisor')} · ${t(trigger)}` },
    h('div', { className: 'bt-adv-head' },
      mark === null ? null : h('span', { className: 'bt-adv-mark', 'aria-hidden': true }, mark),
      h('span', { className: 'bt-adv-who' }, who),
      h('span', { className: 'bt-adv-when', title: opinion.detail ?? undefined }, t('The advisor looked'), ' · ', t(trigger)),
      h('time', { className: 'bt-adv-time' }, opinionTime(opinion.at))),
    opinion.stopped ? h('div', { className: 'bt-adv-stop' }, h('span', { className: 'bt-adv-stop-mark', 'aria-hidden': true }, h(EyeIcon)), t('This turn stopped for you to decide.')) : null,
    h('ul', { className: 'bt-adv-items' }, items.map((item, index) => {
      const isAdopted = adopted.includes(index)
      const reason = opinion.unreadable === true ? t('The advisor’s answer could not be read.') : String(item.reason ?? '')
      return h('li', { key: index, className: 'bt-adv-item', 'data-level': item.level, 'data-adopted': isAdopted || undefined },
        h('span', { className: 'bt-adv-lv', 'data-level': item.level }, t(LEVEL_LABELS[item.level] ?? 'Optional')),
        h('span', { className: 'bt-adv-text' }, reason,
          item.where === undefined || item.where === '' ? null : h('span', { className: 'bt-adv-where' }, String(item.where))),
        h('button', {
          type: 'button', className: 'bt-adv-adopt', 'aria-pressed': isAdopted, disabled: busy || isAdopted,
          'aria-label': `${isAdopted ? t('Adopted') : t('Adopt')}: ${reason}`,
          onClick: () => adopt([...adopted, index]),
        }, isAdopted ? h('span', { className: 'bt-adv-check', 'aria-hidden': true }, h(CheckIcon)) : null, isAdopted ? t('Adopted') : t('Adopt')))
    })),
    error !== '' ? h('div', { className: 'bt-adv-error', role: 'alert' }, error) : null,
    items.length > 0 ? h('div', { className: 'bt-adv-foot' },
      h('span', { className: 'bt-adv-count' }, all ? t('{count} notes · all adopted', { count: items.length }) : t('{count} notes · {adopted} adopted', { count: items.length, adopted: adopted.length })),
      all ? null : h('button', { type: 'button', className: 'bt-adv-more', disabled: busy, onClick: () => adopt(items.map((_, index) => index)) }, t('Adopt all'))) : null)
}

function closedTurn(turns, number) {
  if (turns === undefined || turns === null || typeof turns.values !== 'function') return undefined
  for (const location of turns.values()) {
    if (location?.turn !== number) continue
    if (seqNum(location?.end) !== undefined) return location
  }
  return undefined
}

// A look on a closed turn sits on that turn's tail, after its rows.
export function AdvisorTurnTail({ turn: location, sessionId, useRoster, actions }) {
  const opinions = useRoster(value => value.advisor?.opinions)
  const roster = useRoster(value => value)
  const list = useMemo(() => Object.values(isRecord(opinions) ? opinions : {})
    .filter(opinion => opinion?.sessionId === sessionId && opinion.turn === location?.turn)
    .sort((a, b) => num(a.at) - num(b.at)), [opinions, sessionId, location?.turn])
  // A look on an open turn belongs to the dock above the composer; the tail waits until
  // the turn closes, so the same opinion is never drawn in both places.
  const facts = useTurnFacts(sessionId, actions, list.length > 0)
  if (list.length === 0 || closedTurn(facts?.turns, location?.turn) === undefined) return null
  return h('div', { className: 'bt-adv-stack' }, list.map(opinion => h(AdvisorCardView, { key: opinion.id, opinion, sessionId, roster, actions })))
}

// A look on a turn that is still open, or one that no closed turn owns, stays by the
// composer until its turn closes.
export function AdvisorDock({ sessionId, useRoster, actions }) {
  const opinions = useRoster(value => value.advisor?.opinions)
  const roster = useRoster(value => value)
  const list = useMemo(() => Object.values(isRecord(opinions) ? opinions : {})
    .filter(opinion => opinion?.sessionId === sessionId)
    .sort((a, b) => num(a.at) - num(b.at)), [opinions, sessionId])
  const facts = useTurnFacts(sessionId, actions, list.length > 0)
  const docked = list.filter(opinion => {
    if (!Number.isFinite(opinion.turn)) return true
    return closedTurn(facts?.turns, opinion.turn) === undefined
  })
  if (docked.length === 0) return null
  return h('div', { className: 'bt-adv-stack bt-adv-dock' }, docked.map(opinion => h(AdvisorCardView, { key: opinion.id, opinion, sessionId, roster, actions, compact: true })))
}

export const ADVISOR_CSS = `
.bt-adv-sec{display:flex;flex-direction:column;gap:2px;min-width:0}
.bt-adv-card{display:flex;flex-direction:column;gap:2px;min-width:0;padding:2px 0}
.bt-adv-top{display:flex;align-items:center;gap:12px;min-height:28px}
.bt-adv-note{flex:1;min-width:0;margin:0;font-size:12px;line-height:16px;color:var(--bt-ink-3)}
.bt-adv-gate{margin:4px 0 0;flex:none}
.bt-adv-error{font-size:12px;line-height:16px;color:var(--bt-danger)}
.bt-adv-sub{font-size:12px;line-height:16px;color:var(--bt-ink-2);margin:8px 0 2px}
.bt-adv-row{display:flex;align-items:center;gap:12px;min-height:28px}
.bt-adv-label{flex:1;min-width:0;font-size:13px;line-height:18px}
.bt-adv-control{flex:none;display:flex;align-items:center;gap:6px}
.bt-adv-select{height:28px;padding:0 22px 0 10px;border:.5px solid var(--bt-line-2);border-radius:8px;background-color:var(--bt-hover);color:var(--bt-ink);font:inherit;font-size:13px;appearance:none;background-image:linear-gradient(45deg,transparent 50%,var(--bt-ink-3) 50%),linear-gradient(135deg,var(--bt-ink-3) 50%,transparent 50%);background-position:right 12px center,right 8px center;background-size:4px 4px,4px 4px;background-repeat:no-repeat}
.bt-adv-num{width:84px;height:28px;padding:0 9px;border:.5px solid var(--bt-line-2);border-radius:8px;background:var(--bt-card);color:var(--bt-ink);font:inherit;font-size:13px;font-variant-numeric:tabular-nums;outline:none;text-align:right}
.bt-adv-num:focus{border-color:var(--bt-accent);box-shadow:0 0 0 2px color-mix(in srgb,var(--bt-accent) 22%,transparent)}
.bt-adv-unit{font-size:12px;color:var(--bt-ink-3)}
.bt-adv-today{font-size:12px;line-height:16px;color:var(--bt-ink-2);font-variant-numeric:tabular-nums;margin-top:6px}
.bt-adv-foot{display:flex;flex-direction:column;align-items:flex-start;gap:6px;margin-top:8px;min-height:28px}
.bt-adv-status{font-size:12px;line-height:16px;color:var(--bt-ink-2)}
.bt-adv-status[data-tone=bad]{color:var(--bt-danger)}
.bt-adv-seg{width:100%}
.bt-adv-pick{display:flex;align-items:center;gap:6px;flex:1;min-width:0;height:28px;padding:0 8px 0 6px;border:0;border-radius:8px;background:none;color:var(--bt-ink);font:inherit;font-size:13px;font-weight:500;white-space:nowrap;text-align:left;cursor:pointer}
.bt-adv-pick:hover,.bt-adv-pick[aria-expanded=true]{background:var(--bt-hover)}
.bt-adv-pick:disabled{opacity:.45}
.bt-adv-pick-val{min-width:0;overflow:hidden;text-overflow:ellipsis}
.bt-adv-placeholder{color:var(--bt-ink-3);font-weight:400}
.bt-adv-chevron{color:var(--bt-ink-3);display:inline-flex;margin-left:auto}
.bt-adv-tag{flex:none;font-size:12px;line-height:16px;padding:1px 6px;border-radius:4px;background:var(--bt-tag-bg);color:var(--bt-tag-ink);white-space:nowrap}
.bt-adv-mark{flex:none;display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;border-radius:50%;background:var(--bt-hover);color:var(--bt-ink-2)}
.bt-adv-menu{--bt-origin:top right}
.bt-adv-menu h4{margin:6px 8px 2px;font-size:11px;line-height:16px;font-weight:500;color:var(--bt-ink-3)}
.bt-adv-menu-name{min-width:0;overflow:hidden;text-overflow:ellipsis}
.bt-adv-stack{display:flex;flex-direction:column;gap:6px;width:100%}
.bt-adv-dock{width:100%;max-width:var(--dsh-chat-content-width,748px);margin:0 auto;box-sizing:border-box}
.bt-adv{box-sizing:border-box;width:100%;padding:10px 14px 6px;border:1px solid var(--bt-line);border-radius:12px;background:var(--bt-card);color:var(--bt-ink);transform-origin:top center;animation:bt-adv-in ${SPRING_SHAPE.duration}ms ${SPRING_SHAPE.easing}}
@keyframes bt-adv-in{from{opacity:0;transform:translateY(6px) scale(.985)}}
.bt-adv-head{display:flex;align-items:center;gap:6px;min-width:0;font-size:12px;line-height:16px;color:var(--bt-ink-2)}
.bt-adv-who{color:var(--bt-ink);font-weight:600;font-size:13px}
.bt-adv-when{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bt-adv-time{flex:none;margin-left:auto;color:var(--bt-ink-3);font-size:11px;font-variant-numeric:tabular-nums}
.bt-adv-stop{display:flex;align-items:center;gap:6px;margin-top:6px;font-size:12px;line-height:16px;color:var(--bt-warn)}
.bt-adv-stop-mark{display:inline-flex;color:var(--bt-warn)}
.bt-adv-items{list-style:none;margin:4px 0 0;padding:0}
.bt-adv-item{display:grid;grid-template-columns:max-content minmax(0,1fr) auto;align-items:start;column-gap:10px;padding:6px 0}
.bt-adv-item+.bt-adv-item{border-top:.5px solid var(--bt-line)}
.bt-adv-lv{justify-self:start;margin-top:1px;font-size:11px;line-height:16px;padding:0 6px;border-radius:4px;white-space:nowrap}
.bt-adv-lv[data-level=must]{background:color-mix(in srgb,var(--bt-danger) 10%,transparent);color:var(--bt-danger)}
.bt-adv-lv[data-level=suggest]{background:color-mix(in srgb,var(--bt-warn) 14%,transparent);color:var(--bt-warn)}
.bt-adv-lv[data-level=optional]{background:var(--bt-tag-bg);color:var(--bt-tag-ink)}
.bt-adv-text{font-size:13px;line-height:18px;overflow-wrap:anywhere}
.bt-adv-where{display:block;margin-top:2px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;line-height:16px;color:var(--bt-ink-3)}
.bt-adv-item[data-adopted] .bt-adv-text{color:var(--bt-ink-2)}
.bt-adv-adopt{display:inline-flex;align-items:center;justify-content:center;gap:4px;min-width:56px;height:28px;margin-top:-5px;padding:0 8px;border:0;border-radius:999px;background:var(--bt-hover);color:var(--bt-ink-2);font:inherit;font-size:12px;line-height:16px;font-weight:500;white-space:nowrap;cursor:pointer;transition:background-color .12s ease,color .12s ease,${spring(SPRING_TAP, 'scale')}}
.bt-adv-adopt:hover:not(:disabled){background:var(--bt-active);color:var(--bt-ink)}
.bt-adv-adopt[aria-pressed=true]{background:color-mix(in srgb,var(--bt-accent) 12%,transparent);color:var(--bt-ink)}
.bt-adv-adopt:disabled{opacity:.45;cursor:default}
.bt-adv-check{display:inline-flex;animation:bt-adv-pop ${SPRING_POP.duration}ms ${SPRING_POP.easing}}
@keyframes bt-adv-pop{from{transform:scale(.4);opacity:0}}
.bt-adv-adopt:active:not(:disabled){scale:.94}
.bt-adv-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:22px;margin-top:-2px;padding-top:6px;border-top:.5px solid var(--bt-line);font-size:12px;line-height:16px;color:var(--bt-ink-3);font-variant-numeric:tabular-nums}
.bt-adv-count{min-width:0}
.bt-adv-more{display:inline-flex;align-items:center;height:28px;margin:0 -6px;padding:0 6px;border:0;border-radius:6px;background:none;color:var(--bt-ink-3);font:inherit;font-size:12px;line-height:16px;cursor:pointer}
.bt-adv-more:hover:not(:disabled){color:var(--bt-ink)}
.bt-adv-more:disabled{opacity:.45;cursor:default}
.bt-adv-dock .bt-adv{padding:8px 12px 4px}
.bt-adv-dock .bt-adv-item{padding:4px 0}
.bt-adv-event{display:flex;justify-content:center;align-items:center;gap:6px;min-height:24px;margin:12px 0 2px;font-size:12px;line-height:16px;color:var(--bt-ink-2)}
.bt-adv-event-ico{display:inline-flex;width:14px;height:14px;color:var(--bt-accent)}
@media (prefers-reduced-motion:reduce){.bt-adv,.bt-adv-check{animation:none}}
`
