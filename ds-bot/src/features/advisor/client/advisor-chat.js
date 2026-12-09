// The advisor in the chat: an opinion card on a turn's tail or above the composer, and
// the notes the user adopts. The host writes the opinions (host/advisor.js); the roster's
// `advisor` view carries them here, so a card needs no second read of the session log.
// Settings live in advisor.js; this file is kept apart so a settings-only import never
// pulls in the conversation's own modules.
import { createElement as h, useEffect, useMemo, useState } from 'react'
import { call } from '../../../client/api.js'
import { t } from '../../../client/i18n.js'
import { useTurnFacts } from '../../side-chat/client/btw.js'
import { seqNum } from '../../side-chat/client/btw-model.js'
import { BotMark } from '../../../client/mark.js'
import { CheckIcon, EyeIcon } from '../../../client/icons.js'
import { clock } from '../../../shared/star-model.js'
import { LEVEL_LABELS, TRIGGER_LOOKED, targetName } from './advisor.js'
import { opinionInChat } from './advisor-visibility.js'

const num = value => (typeof value === 'number' && Number.isFinite(value) ? value : 0)
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const opinionTime = at => clock(at).slice(0, 5)
const adoptionOf = (roster, opinionId) => {
  const list = roster?.advisor?.adoptions?.[opinionId]?.itemIndexes
  return Array.isArray(list) ? list.filter(index => Number.isInteger(index)) : []
}

// One opinion: its level and reason per note, which ones were adopted, and the
// foot that says how many there are. Adoption is the user's instruction; the host
// records it and hands the adopted notes to the Bot.
export function AdvisorCardView({ opinion, sessionId, roster }) {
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
      if (result?.failed === true) setError(t('The notes did not reach the Bot. Adopt them again to retry.'))
      else if (Array.isArray(result?.adopted)) setAdopted(result.adopted)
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
    .filter(opinion => opinionInChat(opinion, roster?.byId?.[sessionId]))
    .sort((a, b) => num(a.at) - num(b.at)), [opinions, roster, sessionId, location?.turn])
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
  const bot = roster?.byId?.[sessionId]
  const docked = list.filter(opinion => opinionInChat(opinion, bot)).filter(opinion => {
    if (!Number.isFinite(opinion.turn)) return true
    return closedTurn(facts?.turns, opinion.turn) === undefined
  })
  if (docked.length === 0) return null
  return h('div', { className: 'bt-adv-stack bt-adv-dock' }, docked.map(opinion => h(AdvisorCardView, { key: opinion.id, opinion, sessionId, roster, actions })))
}
