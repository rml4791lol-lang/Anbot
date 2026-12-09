// The memory library (#158): one page over the whole team's memory, the check #42 asks
// for (what each conversation froze into its prompt and what it recalled last), and the
// three actions that already live on the memory panel. The host serves the read as
// `memory-library`; the actions go through the memory endpoints, so memory.js stays the
// only writer. The layout is the confirmed prototype's (memory-library prototype).
import { createElement as h, useEffect, useRef, useState } from 'react'
import { useFeature, FeatureOff } from '../../../client/features.js'
import { ChevronDownIcon, ChevronRightIcon, MemoryIcon, PeopleIcon, PinIcon, SearchIcon, TrashIcon } from '../../../client/icons.js'
import { dateLocale, t } from '../../../client/i18n.js'
import { BotAvatar, RoomAvatar } from '../../../client/mark.js'
import { SPRING_SHAPE, useGlide } from '../../../client/motion.js'

const PAGE_PAD = 72
const MAX_TEXT = 120
const CLOSE_AFTER_MS = 3000
const entryKey = entry => `${entry.scope}:${entry.topic ?? ''}:${entry.id}`
const textOf = entries => entries.reduce((sum, entry) => sum + String(entry.text ?? '').length, 0)
const topicsOf = entries => [...new Set(entries.map(entry => entry.topic).filter(Boolean))]
  .sort()
  .map(topic => ({ topic, entries: entries.filter(entry => entry.topic === topic) }))
const matching = (entries, query) => {
  const wanted = String(query ?? '').trim().toLowerCase()
  return wanted === '' ? entries : entries.filter(entry => String(entry.text ?? '').toLowerCase().includes(wanted))
}
const countWord = (n, one, many) => (n === 1 ? t(one) : t(many, { n }))
const entriesWord = n => (n === 1 ? t('1 entry') : t('{count} entries', { count: n }))
const number = value => Number(value ?? 0).toLocaleString(dateLocale())
const scopeWord = scope => t(scope === 'team' ? 'team' : scope === 'group' ? 'group' : 'own')

function ago(at) {
  if (!Number.isFinite(at)) return null
  const seconds = Math.max(0, Math.round((Date.now() - at) / 1000))
  if (seconds < 60) return null
  const format = new Intl.RelativeTimeFormat(dateLocale(), { numeric: 'auto' })
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return format.format(-minutes, 'minute')
  const hours = Math.round(minutes / 60)
  if (hours < 24) return format.format(-hours, 'hour')
  return format.format(-Math.round(hours / 24), 'day')
}
const when = at => ago(at) ?? t('just now')

const teamEntries = library => library.team?.entries ?? []
const teamLimit = library => library.team?.limit ?? library.limits?.team ?? 0
const teamSize = library => library.team?.size ?? 0

function teamOwner(library) {
  return {
    kind: 'team', id: 'team', name: t('Team'), entries: teamEntries(library),
    size: teamSize(library), limit: teamLimit(library), frozen: null, recall: null,
  }
}

// The team's layer, read through the first Bot whose memory the host could read.
function teamLayer(library) {
  return {
    scope: 'team', title: t('Team memory'), hint: t('Every Bot reads it'),
    entries: teamEntries(library), size: teamSize(library), limit: teamLimit(library),
  }
}

function selectedOwner(library, id) {
  if (library === null) return null
  if (id === 'team') return teamOwner(library)
  return library.owners.find(owner => owner.id === id) ?? library.owners[0] ?? teamOwner(library)
}

function layersOf(owner, library) {
  if (owner.kind === 'team') return [teamLayer(library)]
  if (owner.kind === 'room') {
    return [{ scope: 'group', title: t('Group memory'), hint: t('Only its members read it'), entries: owner.entries, size: owner.size, limit: owner.limit }]
  }
  return [
    { scope: 'own', title: t("{name}'s memory", { name: owner.name }), entries: owner.entries, size: owner.size, limit: owner.limit },
    teamLayer(library),
  ]
}

// How many of the Bots that froze a prompt have one team entry in it.
const frozenBots = library => library.owners.filter(owner => owner.kind === 'bot' && owner.frozen && !owner.frozen.failed)
const reachOf = (library, id) => {
  const bots = frozenBots(library)
  return { in: id === undefined ? 0 : bots.filter(owner => owner.frozen.layers.team.shown.includes(id)).length, total: bots.length }
}

const avatarFor = (owner, roster, size) => {
  if (owner.kind === 'bot') {
    const bot = roster?.byId?.[owner.id] ?? { id: owner.id, name: owner.name, color: owner.color }
    return h(BotAvatar, { bot, size, badge: false, live: false, main: owner.main })
  }
  if (owner.kind === 'room') {
    const room = roster?.roomsById?.[owner.id] ?? { id: owner.id, name: owner.name, members: owner.members ?? [] }
    const people = roster?.byId ? roster : { byId: {} }
    return h(RoomAvatar, { room, roster: people, size })
  }
  return h('span', { className: 'bt-ml-ava', style: { width: size, height: size }, 'aria-hidden': true }, h(PeopleIcon))
}

const bar = (used, limit) => h('span', {
  className: 'bt-ml-bar',
  'data-warn': limit > 0 && used / limit >= 0.8 ? '' : undefined,
  'aria-hidden': true,
}, h('i', { style: { width: limit > 0 ? `${Math.min(100, Math.round(used / limit * 100))}%` : '0%' } }))

const chip = text => h('span', { className: 'bt-chip' }, text)
const charsText = entries => t('{chars} characters', { chars: number(textOf(entries)) })

function ownerLine(owner, roster) {
  if (owner.kind === 'room') return `${t('Group chats')} · ${(owner.members ?? []).map(id => roster?.byId?.[id]?.name ?? id).join(t(', '))}`
  if (owner.kind === 'team') return t('Every Bot reads it')
  const bot = roster?.byId?.[owner.id]
  return [bot?.role, owner.main ? t('Main Bot') : null, owner.private ? t('Private') : null].filter(Boolean).join(' · ')
}

function head(library) {
  const bots = library.owners.filter(owner => owner.kind === 'bot').length
  const rooms = library.owners.length - bots
  const sum = [entriesWord(library.total), countWord(bots, '1 Bot', '{n} Bots'), rooms > 0 ? countWord(rooms, '1 group chat', '{n} group chats') : null].filter(Boolean).join(' · ')
  return h('header', { className: 'bt-ml-head' },
    h('h1', null, t('Memory library')),
    library.total > 0 ? h('p', { className: 'bt-ml-what' }, t('What the team remembers, and what reaches each Bot')) : null,
    library.total > 0 ? h('span', { className: 'bt-ml-sum' }, sum) : null)
}

function crumb(onBack) {
  return h('nav', { className: 'bt-crumb bt-ml-crumb', 'aria-label': t('Where this page is') },
    h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: onBack }, t('Workbench')),
    h('span', { 'aria-hidden': true }, '›'),
    h('span', { 'aria-current': 'page' }, t('Memory library')))
}

function frozenText(owner) {
  if (owner.failed !== undefined) return { main: t('Could not be read'), sub: null, quiet: true }
  if (!owner.frozen) return { main: t('Not in a conversation yet'), sub: null, quiet: true }
  if (owner.frozen.failed !== undefined) return { main: t('Could not be read'), sub: null, quiet: true }
  const { own, team, group } = owner.frozen.layers
  const parts = owner.kind === 'bot' ? [own, team] : [group]
  const left = parts.reduce((sum, part) => sum + part.left, 0)
  const main = owner.kind === 'bot'
    ? t('own {shown}/{total} · team {tshown}/{ttotal}', {
        shown: own.shown.length, total: own.shown.length + own.left,
        tshown: team.shown.length, ttotal: team.shown.length + team.left,
      })
    : t('group {shown}/{total}', { shown: group.shown.length, total: group.shown.length + group.left })
  const sub = [
    owner.kind === 'room' ? h('span', { key: 'sessions' }, t('{n} of {m} members froze it', { n: owner.frozen.sessions, m: (owner.members ?? []).length })) : null,
    left > 0 ? h('span', { key: 'left', className: 'bt-ml-flag', 'data-warn': '' }, t('{n} left out by the window cap', { n: left })) : null,
    h('span', { key: 'when' }, when(owner.frozen.at)),
  ].filter(Boolean)
  return { main, sub, quiet: false }
}

function recallText(owner, library) {
  if (!library.autoRecall) return { main: t('Turned off'), sub: null, quiet: true }
  if (!owner.recall) return { main: t('Nothing recalled yet'), sub: null, quiet: true }
  const hits = owner.recall.hits ?? []
  const scopes = ['own', 'team', 'group']
    .map(scope => [scope, hits.filter(hit => hit.scope === scope).length])
    .filter(([, n]) => n > 0)
    .map(([scope, n]) => t(`{n} ${scope}`, { n }))
    .join(' · ')
  const sub = [
    owner.recall.by ? library.owners.find(one => one.id === owner.recall.by)?.name ?? owner.recall.by : null,
    when(owner.recall.at),
    scopes,
  ].filter(Boolean)
  return { main: hits.length === 0 ? t('No match') : countWord(hits.length, '1 recalled', '{n} recalled'), sub, quiet: hits.length === 0 }
}

function spaceText(owner) {
  const topics = topicsOf(owner.entries ?? []).length
  return {
    main: t('{used} of {limit} characters', { used: number(owner.size), limit: number(owner.limit) }),
    sub: [entriesWord((owner.entries ?? []).length), topics > 0 ? countWord(topics, '1 topic', '{n} topics') : null].filter(Boolean).join(' · '),
  }
}

function factCell(label, fact, extra) {
  return h('span', { className: `bt-ml-c bt-ml-fact${fact.quiet ? ' bt-ml-quiet' : ''}` },
    h('i', { className: 'bt-ml-c-label' }, label),
    h('b', null, fact.main),
    fact.sub ? (Array.isArray(fact.sub) ? h('small', null, fact.sub) : h('small', null, fact.sub)) : null,
    extra ?? null)
}

function checkRows(library, selected, roster, onSelect) {
  return library.owners.map((owner) => {
    const line = ownerLine(owner, roster)
    return h('button', {
      key: owner.id, type: 'button', className: 'bt-ml-tr bt-ml-row', 'data-owner': owner.id,
      'aria-pressed': owner.id === selected ? 'true' : 'false', onClick: () => onSelect(owner.id),
    },
      h('span', { className: 'bt-ml-c bt-ml-c-owner' }, avatarFor(owner, roster, 28), h('span', { className: 'bt-ml-c' },
        h('b', null, owner.name),
        line ? h('small', null, line) : null)),
      factCell(t('Frozen in the prompt'), frozenText(owner)),
      factCell(t('Last recall'), recallText(owner, library)),
      h('span', { className: 'bt-ml-c bt-ml-c-space' },
        h('span', { className: 'bt-ml-c bt-ml-fact' },
          h('i', { className: 'bt-ml-c-label' }, t('Space')),
          h('b', null, spaceText(owner).main),
          h('small', null, spaceText(owner).sub)),
        bar(owner.size, owner.limit)))
  })
}

function checkShell(library, selected, roster, folded, away, onFold, onSelect) {
  return h('section', { key: 'check', className: 'bt-ml-sec', 'data-folded': folded || away ? '' : undefined, 'data-away': away ? '' : undefined },
    h('div', { className: 'bt-ml-sec-head' },
      h('h2', null, t('What actually reaches each Bot')),
      h('p', { className: 'bt-ml-sec-note' }, library.autoRecall ? t('A conversation freezes its memory when it starts. At the first step of each turn, entries related to what was said are recalled.') : t('“Bring up related memory” is off in Settings.')),
      h('button', { type: 'button', className: 'bt-ml-fold', 'aria-expanded': folded ? 'false' : 'true', onClick: onFold },
        h('span', null, folded ? t('Show more') : t('Show less')), h(ChevronDownIcon))),
    h('div', { className: 'bt-ml-fold-body' }, h('div', null,
      h('div', { key: 'table', className: 'bt-ml-tr bt-ml-th', 'aria-hidden': true },
        h('span', null), h('span', null, t('Frozen in the prompt')), h('span', null, t('Last recall')), h('span', null, t('Space'))),
      h('div', { key: 'rows' }, checkRows(library, selected, roster, onSelect))))
  )
}

function ownerRow(owner, library, query, selected, roster, onSelect) {
  const searching = String(query ?? '').trim() !== ''
  const found = searching ? matching(owner.entries ?? [], query).length : (owner.entries ?? []).length
  return h('button', {
    key: owner.id, type: 'button', className: 'bt-ml-owner', 'data-owner': owner.id,
    'aria-pressed': owner.id === selected ? 'true' : 'false', title: owner.name,
    'data-dim': searching && found === 0 ? '' : undefined, onClick: () => onSelect(owner.id),
  }, avatarFor(owner, roster, 24), h('span', { className: 'bt-ml-owner-name' }, h('b', null, owner.name), bar(owner.size, owner.limit)),
    h('span', { className: 'bt-ml-owner-count' }, String(found)))
}

function entryFlag(entry, part, owner, library) {
  if (owner.kind === 'team') {
    const reach = reachOf(library, entry.id)
    if (reach.total === 0 || reach.in === reach.total) return null
    return h('span', { className: 'bt-ml-flag' }, reach.in === 0 ? t('In no prompt yet') : t('In {n} of {m} prompts', { n: reach.in, m: reach.total }))
  }
  if (!part || part.shown.includes(entry.id)) return null
  const left = part.left > 0
  return h('span', { className: 'bt-ml-flag', 'data-warn': left ? '' : undefined }, left ? t('Left out by the window cap') : t('Saved after the freeze'))
}

function entryMeta(entry) {
  return [
    entry.added,
    entry.by === 'user' ? t('by you') : entry.by ? t('by {name}', { name: entry.by }) : null,
    entry.until ? t(entry.expired ? 'ended {day}' : 'until {day}', { day: entry.until }) : null,
  ].filter(Boolean).join(' · ')
}

function entryRow(entry, part, owner, library, confirm, busy, onPin, onForget) {
  const key = entryKey(entry)
  const confirming = confirm.has(key)
  const busyHere = busy.has(key)
  const removeLabel = confirming ? t('Click again to remove') : t('Remove from memory')
  const meta = entryMeta(entry)
  const flag = entryFlag(entry, part, owner, library)
  return h('li', { key, className: 'bt-mem-entry', 'data-busy': busyHere ? '' : undefined },
    h('div', { className: 'bt-mem-entry-copy' },
      h('span', { className: 'bt-mem-entry-text' }, entry.text),
      meta || flag ? h('span', { key: 'meta', className: 'bt-mem-entry-meta' },
        meta ? h('span', { key: 'text' }, meta) : null,
        meta && flag ? h('span', { key: 'sep' }, ' · ') : null,
        flag) : null),
    h('button', {
      type: 'button', className: 'bt-mem-remove bt-mem-pin', 'data-key': key, 'data-on': entry.pinned ? '' : undefined,
      'aria-pressed': entry.pinned ? 'true' : 'false', 'aria-label': entry.pinned ? t('Unpin') : t('Pin'),
      title: entry.pinned ? t('Unpin') : t('Pin'), disabled: busyHere, onClick: () => onPin(entry),
    }, h(PinIcon)),
    h('button', {
      type: 'button', className: 'bt-mem-remove', 'data-key': key, 'data-confirm': confirming ? '' : undefined,
      'aria-label': removeLabel, title: removeLabel, disabled: busyHere, onClick: () => onForget(entry),
    }, confirming ? t('Remove') : h(TrashIcon)))
}

function partHead(title, meta) {
  return h('div', { className: 'bt-ml-part-head' }, h('h4', null, title), meta ? h('span', null, meta) : null)
}

function noteLine(items) {
  const nodes = []
  for (const [index, item] of items.filter(Boolean).entries()) {
    if (index > 0) nodes.push(h('span', { key: `sep${index}` }, ' · '))
    if (typeof item === 'string') nodes.push(h('span', { key: `item${index}` }, item))
    else if (item.warn) nodes.push(h('span', { key: `item${index}`, className: 'bt-ml-flag', 'data-warn': '' }, item.text))
    else nodes.push(h('span', { key: `item${index}` }, item.text))
  }
  return h('p', { className: 'bt-ml-note' }, nodes)
}

function residentPart(layer, entries, part, owner, library, query, confirm, busy, onPin, onForget) {
  const searching = String(query ?? '').trim() !== ''
  const shown = entries.filter(entry => entry.topic === null)
  if (searching && shown.length === 0) return null
  const facts = []
  if (!searching) {
    if (owner.kind === 'team') {
      const reach = reachOf(library)
      const all = shown.length > 0 && shown.every(entry => reachOf(library, entry.id).in === reach.total)
      if (reach.total === 0) facts.push({ text: t('No Bot has frozen a prompt yet') })
      else if (all) facts.push({ text: t('In the prompt of all {n} Bots', { n: reach.total }) })
    } else if (!part) {
      facts.push({ text: t('Freezes when its next conversation starts') })
    } else if (part.left > 0) {
      facts.push({ text: t('{shown} of {total} are in the prompt', { shown: part.shown.length, total: part.shown.length + part.left }) })
      facts.push({ text: t('{n} left out by the window cap', { n: part.left }), warn: true })
    } else {
      facts.push({ text: t('All {n} are in the prompt', { n: part.shown.length }) })
    }
    if (part && owner.cap !== null && owner.cap !== undefined) facts.push({ text: t('About {used} of {cap} tokens, the 2% of the window a layer may take', { used: number(part.tokens), cap: number(owner.cap) }) })
  }
  const list = shown.length > 0
    ? h('ul', { className: 'bt-mem-list' }, shown.map(entry => entryRow(entry, searching ? null : part, owner, library, confirm, busy, onPin, onForget)))
    : h('div', { className: 'bt-mem-none' }, t('Nothing saved yet'))
  return h('section', { key: 'resident', className: 'bt-ml-part' },
    partHead(t('In every conversation'), `${entriesWord(shown.length)} · ${charsText(shown)}`),
    facts.length > 0 ? noteLine(facts) : null,
    list)
}

function topicsPart(layer, entries, owner, library, query, open, confirm, busy, onPin, onForget, onToggleTopic) {
  const topics = topicsOf(entries)
  const searching = String(query ?? '').trim() !== ''
  if (searching && topics.length === 0) return null
  const inner = entries.filter(entry => entry.topic !== null)
  const meta = topics.length === 0 ? t('No topics') : `${countWord(topics.length, '1 topic', '{n} topics')} · ${charsText(inner)}`
  const rows = topics.map(({ topic, entries: inside }) => {
    const id = `${layer.scope}:${topic}`
    const opened = searching || open.includes(id)
    return h('div', { key: id, className: 'bt-ml-topic', 'data-open': opened ? '' : undefined },
      h('button', {
        type: 'button', className: 'bt-ml-topic-head', 'aria-expanded': opened ? 'true' : 'false',
        onClick: () => onToggleTopic(id),
      }, h(ChevronRightIcon), h('b', null, topic), h('span', null, `${entriesWord(inside.length)} · ${charsText(inside)}`)),
      h('div', { className: 'bt-ml-topic-body' }, h('div', null,
        opened ? h('ul', { className: 'bt-mem-list bt-ml-topic-entries' }, inside.map(entry => entryRow(entry, null, owner, library, confirm, busy, onPin, onForget))) : null)))
  })
  return h('section', { key: 'topics', className: 'bt-ml-part' },
    partHead(t('Only when needed'), meta),
    topics.length === 0 || searching ? null : noteLine([{ text: t('Found by a recall, or when a Bot looks with bot_recall') }]),
    rows)
}

function layerBlock(layer, owner, library, query, open, confirm, busy, onPin, onForget, onToggleTopic) {
  const searching = String(query ?? '').trim() !== ''
  const entries = matching(layer.entries ?? [], query)
  if (searching && entries.length === 0) return null
  const part = owner.frozen?.layers?.[layer.scope] ?? null
  const size = t('{used} of {limit} characters', { used: number(layer.size), limit: number(layer.limit) })
  const inside = (layer.entries ?? []).length === 0
    ? h('div', { className: 'bt-ml-part' }, h('div', { className: 'bt-mem-none' }, t('Nothing saved yet')))
    : [residentPart(layer, entries, part, owner, library, query, confirm, busy, onPin, onForget), topicsPart(layer, entries, owner, library, query, open, confirm, busy, onPin, onForget, onToggleTopic)]
  return h('section', { key: layer.scope, className: 'bt-ml-layer' },
    h('div', { className: 'bt-ml-layer-head' },
      h('h3', null, layer.title),
      layer.hint ? h('span', null, layer.hint) : null,
      h('span', { className: 'bt-ml-size' }, size)),
    bar(layer.size, layer.limit),
    inside)
}

function recallPart(owner, library, query) {
  if (owner.kind === 'team' || String(query ?? '').trim() !== '') return null
  const wrap = (meta, body) => h('section', { key: 'recall', className: 'bt-ml-part bt-ml-sep' }, partHead(t('Last recall'), meta), body)
  if (!library.autoRecall) return wrap(null, noteLine([{ text: t('“Bring up related memory” is off in Settings.') }]))
  if (!owner.recall) return wrap(null, noteLine([{ text: t('No recall has run yet. One runs at the first step of each turn.') }]))
  const meta = [owner.recall.by ? library.owners.find(one => one.id === owner.recall.by)?.name ?? owner.recall.by : null, when(owner.recall.at)].filter(Boolean).join(' · ')
  const hits = owner.recall.hits ?? []
  if (hits.length === 0) return wrap(meta, noteLine([{ text: t('No match. Nothing saved was related to what was said.') }]))
  return wrap(meta, h('ul', { className: 'bt-mem-list' }, hits.map((hit, index) => h('li', { key: `${hit.id}:${index}`, className: 'bt-mem-entry' },
    h('div', { className: 'bt-mem-entry-copy' },
      h('span', { className: 'bt-mem-entry-text' }, hit.text),
      h('span', { className: 'bt-mem-entry-meta' }, [scopeWord(hit.scope), hit.topic].filter(Boolean).join(' · ')))))
  ))
}

function changeLine(row) {
  const text = String(row.text ?? '')
  const shortened = text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text
  if (row.op === 'remove') return row.scope === 'team' ? t('Removed from team memory: {text}', { text: shortened }) : t('Removed: {text}', { text: shortened })
  if (row.op === 'replace') return t('Updated: {text}', { text: shortened })
  return row.scope === 'team' ? t('Added to team memory: {text}', { text: shortened }) : t('Added: {text}', { text: shortened })
}

function changesPart(changes, changesFailed, query, all, confirm, onUndo, onAllChanges) {
  if (String(query ?? '').trim() !== '') return null
  const shown = all ? changes : changes.slice(0, 5)
  const body = changesFailed
    ? h('div', { className: 'bt-mem-none' }, t('Could not be read'))
    : changes.length === 0
      ? h('div', { className: 'bt-mem-none' }, t('No changes yet'))
      : [h('ul', { key: 'list', className: 'bt-mem-list' }, shown.map(row => {
          const confirming = confirm.has(row.id)
          const label = confirming ? t('Click again to undo') : t('Undo this change')
          const meta = [when(Date.parse(row.time)), row.by === 'user' ? t('by you') : row.by ? t('by {name}', { name: row.by }) : null].filter(Boolean).join(' · ')
          return h('li', { key: row.id, className: 'bt-mem-entry' },
            h('div', { className: 'bt-mem-entry-copy' },
              h('span', { className: 'bt-mem-entry-text' }, changeLine(row)),
              h('span', { className: 'bt-mem-entry-meta' }, meta)),
            row.restored
              ? h('span', { className: 'bt-mem-undone' }, t('Undone'))
              : h('button', {
                  type: 'button', className: 'bt-mem-remove', 'data-confirm': confirming ? '' : undefined,
                  'aria-label': label, title: label, onClick: () => onUndo(row),
                }, t('Undo')))
        })),
        all || changes.length === shown.length ? null : h('button', { key: 'more', type: 'button', className: 'bt-ml-more', onClick: onAllChanges }, t('Show all {n} changes', { n: changes.length }))]
  return h('section', { key: 'changes', className: 'bt-ml-part bt-ml-sep' }, partHead(t('Recent changes'), null), body)
}

function emptyBlock(title, text, action) {
  return h('div', { key: 'empty', className: 'bt-mem-empty' },
    h('span', { className: 'bt-mem-empty-mark' }, h(MemoryIcon)),
    h('p', { className: 'bt-mem-empty-title' }, title),
    text ? h('p', { className: 'bt-mem-empty-text' }, text) : null,
    action ?? null)
}

const ownerEmpty = owner => (owner.kind === 'room'
  ? [t('Nothing is saved for this group yet'), t('A group keeps the decisions, rules, and facts its work needs, for its members to read. Tell it in the group.')]
  : owner.kind === 'team'
    ? [t('Nothing is saved for the team yet'), t('The team memory holds what every Bot should know. Only you decide what goes in.')]
    : [t('{name} has not saved anything yet', { name: owner.name }), t('Bots keep lasting preferences, decisions, and what you ask them to remember. Tell {name} in its chat.', { name: owner.name })])

function ownerHead(owner, roster) {
  const who = ownerLine(owner, roster)
  const tags = owner.kind === 'bot' ? [owner.main ? t('Main Bot') : null, owner.private ? t('Private') : null].filter(Boolean) : []
  return h('header', { key: 'owner', className: 'bt-ml-owner-head' }, avatarFor(owner, roster, 40),
    h('div', { className: 'bt-ml-owner-title' },
      h('div', { className: 'bt-ml-owner-line' }, h('h2', null, owner.name), tags.map(tag => h('span', { key: tag }, chip(tag)))),
      who ? h('small', null, who) : null))
}

function detail(owner, library, changes, changesFailed, query, open, all, confirm, busy, roster, onPin, onForget, onUndo, onAllChanges, onToggleTopic, onClearSearch) {
  const searching = String(query ?? '').trim() !== ''
  const layers = layersOf(owner, library)
  if (searching && layers.every(layer => matching(layer.entries, query).length === 0)) {
    return [h('div', { key: 'empty', className: 'bt-mem-empty' },
      h('span', { className: 'bt-mem-empty-mark' }, h(MemoryIcon)),
      h('p', { className: 'bt-mem-empty-title' }, t('No matching entries')),
      h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: onClearSearch }, t('Clear search')))]
  }
  if (layers.every(layer => (layer.entries ?? []).length === 0)) return [ownerHead(owner, roster), emptyBlock(...ownerEmpty(owner))]
  return [
    ownerHead(owner, roster),
    ...layers.map(layer => layerBlock(layer, owner, library, query, open, confirm, busy, onPin, onForget, onToggleTopic)),
    recallPart(owner, library, query),
    changesPart(changes, changesFailed, query, all, confirm, onUndo, onAllChanges),
  ]
}

export function MemoryLibraryView({
  library, changes = [], changesFailed = false, selected = null, query = '', folded = false,
  open = [], all = false, confirm = new Set(), busy = new Set(), roster = null, onWidth,
  onBack, onSelect, onSearch, onFold, onToggleTopic, onAllChanges, onPin, onForget, onUndo, onClearSearch,
}) {
  const owner = selectedOwner(library, selected)
  const chosen = owner?.id ?? null
  const box = useRef(null)
  const measured = useRef(false)
  const glide = useGlide(chosen, { axis: 'y', selector: '.bt-ml-owner[aria-pressed=true]' })
  const searching = String(query ?? '').trim() !== ''
  useEffect(() => {
    if (measured.current) return
    const node = box.current
    if (!node) return
    measured.current = true
    onWidth?.(node.clientWidth)
  }, [library, onWidth])
  if (library === null) {
    return h('div', { className: 'bt-ml', ref: box },
      crumb(onBack),
      h('header', { className: 'bt-ml-head' }, h('h1', null, t('Memory library'))),
      h('div', { className: 'bt-mem-skel', 'aria-busy': 'true', 'aria-label': t('Loading…') },
        [0, 1].map(block => h('div', { key: block, className: 'bt-mem-skel-block' },
          h('span', { key: 'head', className: 'bt-mem-skel-head' }), h('span', { key: 'a' }), h('span', { key: 'b' })))))
  }
  const bots = library.owners.filter(one => one.kind === 'bot')
  const rooms = library.owners.filter(one => one.kind === 'room')
  return h('div', { className: 'bt-ml', ref: box },
    crumb(onBack),
    head(library),
    library.total === 0
      ? h('div', { className: 'bt-ml-center' }, emptyBlock(t('No memory yet'), t('Bots save lasting preferences, decisions, and what you ask them to remember as they work.')))
      : [checkShell(library, chosen, roster, folded, searching, onFold, onSelect),
          h('section', { key: 'browse', className: 'bt-ml-browse' },
            h('nav', { className: 'bt-ml-rail', 'aria-label': t('Memory library') },
              h('div', { className: 'bt-ml-search' }, h(SearchIcon), h('input', {
                type: 'search', value: query, placeholder: t('Search memory'), 'aria-label': t('Search memory'),
                autoComplete: 'off', onChange: event => onSearch(event.target.value),
              })),
              h('div', { className: 'bt-ml-owners', ref: glide.box },
                h('span', { className: 'bt-thumb', ref: glide.thumb, 'aria-hidden': true }),
                ownerRow(teamOwner(library), library, query, chosen, roster, onSelect),
                h('div', { key: 'bots-label', className: 'bt-ml-rail-label' }, t('Bots')),
                bots.map(one => ownerRow(one, library, query, chosen, roster, onSelect)),
                rooms.length === 0 ? null : h('div', { key: 'rooms-label', className: 'bt-ml-rail-label' }, t('Group chats')),
                rooms.map(one => ownerRow(one, library, query, chosen, roster, onSelect)))),
            h('div', { key: 'detail', className: 'bt-ml-detail' },
              detail(owner, library, changes, changesFailed, query, open, all, confirm, busy, roster, onPin, onForget, onUndo, onAllChanges, onToggleTopic, onClearSearch)))])
}

// The page as the workbench's `module:memory`: it reads the library once, keeps the
// page's own selection and search, and puts each action on the memory endpoints.
function MemoryLibraryPanelInner({ useRoster, actions, onBack }) {
  const readRoster = useRoster ?? (() => null)
  const roster = readRoster(value => value)
  const [library, setLibrary] = useState(null)
  const [failed, setFailed] = useState(false)
  const [loadKey, setLoadKey] = useState(0)
  const [selected, setSelected] = useState(null)
  const [query, setQuery] = useState('')
  const [folded, setFolded] = useState(false)
  const [open, setOpen] = useState([])
  const [all, setAll] = useState(false)
  const [confirm, setConfirm] = useState(new Set())
  const [busy, setBusy] = useState(new Set())
  const [history, setHistory] = useState(null)
  const [changesFailed, setChangesFailed] = useState(false)
  const [historyKey, setHistoryKey] = useState(0)
  const confirmTimer = useRef(0)
  const touchedFold = useRef(false)
  const measuredWidth = useRef(false)

  useEffect(() => {
    let live = true
    Promise.resolve(actions.memoryLibrary()).then(
      value => { if (live) { setLibrary(value); setFailed(false) } },
      () => { if (live) setFailed(true) },
    )
    return () => { live = false }
  }, [actions, loadKey])

  // The page reads its own width, not the window's: where its rows stack, the check
  // starts folded, as the prototype does.
  const firstWidth = (width) => {
    if (measuredWidth.current || touchedFold.current) return
    measuredWidth.current = true
    if (width - PAGE_PAD <= 860) setFolded(true)
  }

  const owner = library === null ? null : selectedOwner(library, selected)
  const historyOwner = owner === null ? null : owner.kind === 'team' ? library.team?.via : owner.id
  useEffect(() => {
    if (historyOwner === null || historyOwner === undefined || typeof actions.memoryHistory !== 'function') return
    let live = true
    Promise.resolve(actions.memoryHistory(historyOwner)).then(
      value => { if (live) { setHistory(value); setChangesFailed(false) } },
      () => { if (live) { setHistory(null); setChangesFailed(true) } },
    )
    return () => { live = false }
  }, [actions, historyOwner, historyKey])

  useEffect(() => () => { clearTimeout(confirmTimer.current) }, [])
  const rearm = () => {
    clearTimeout(confirmTimer.current)
    confirmTimer.current = setTimeout(() => { setConfirm(new Set()) }, CLOSE_AFTER_MS)
  }
  const refresh = async () => {
    const next = await actions.memoryLibrary()
    setLibrary(next)
    setHistoryKey(value => value + 1)
    return next
  }
  const resolve = entry => (entry.scope === 'team' ? library?.team?.via : owner?.id) ?? owner?.id
  const mark = (key, on) => setBusy((set) => {
    const next = new Set(set)
    if (on) next.add(key)
    else next.delete(key)
    return next
  })
  const perform = async (entry, run) => {
    const key = entryKey(entry)
    if (busy.has(key)) return
    mark(key, true)
    try {
      await run()
      await refresh()
    } catch (failure) {
      actions.reportError?.(failure)
    } finally {
      mark(key, false)
    }
  }
  const select = (id) => {
    if (id === (owner?.id ?? selected)) return
    setSelected(id)
    setQuery('')
    setOpen([])
    setAll(false)
    setConfirm(new Set())
  }
  const pin = entry => void perform(entry, () => actions.memoryPin(resolve(entry), entry, entry.pinned !== true))
  const forget = (entry) => {
    const key = entryKey(entry)
    if (!confirm.has(key)) {
      setConfirm((set) => new Set(set).add(key))
      rearm()
      return
    }
    setConfirm((set) => { const next = new Set(set); next.delete(key); return next })
    void perform(entry, () => actions.memoryForget(resolve(entry), entry))
  }
  const undo = (row) => {
    if (!confirm.has(row.id)) {
      setConfirm((set) => new Set(set).add(row.id))
      rearm()
      return
    }
    setConfirm((set) => { const next = new Set(set); next.delete(row.id); return next })
    const target = row.scope === 'team' ? library?.team?.via : owner?.id
    if (target === undefined) return
    mark(row.id, true)
    Promise.resolve(actions.memoryRestore(target, row.id))
      .then(() => refresh())
      .catch((failure) => actions.reportError?.(failure))
      .finally(() => mark(row.id, false))
  }
  const toggleTopic = (id) => {
    setOpen(set => (set.includes(id) ? set.filter(item => item !== id) : [...set, id]))
  }
  const fold = () => {
    touchedFold.current = true
    setFolded(value => !value)
  }
  const changes = history?.rows === undefined || owner === null
    ? []
    : owner.kind === 'team' ? history.rows.filter(row => row.scope === 'team') : history.rows
  const retry = () => {
    setFailed(false)
    setLibrary(null)
    setLoadKey(value => value + 1)
  }
  const back = onBack ?? (() => actions.selectPanel?.('workbench'))
  if (failed) {
    return h('div', { className: 'bt-ml' }, crumb(back),
      h('header', { className: 'bt-ml-head' }, h('h1', null, t('Memory library'))),
      h('div', { className: 'bt-ml-failed', role: 'alert' },
        h('span', null, t('The memory library could not be read')),
        h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: retry }, t('Try again'))))
  }
  return h(MemoryLibraryView, {
    library, changes, changesFailed, selected: owner?.id ?? selected, query, folded, open, all, confirm, busy, roster, onWidth: firstWidth,
    onBack: back, onSelect: select, onSearch: setQuery, onFold: fold, onToggleTopic: toggleTopic,
    onAllChanges: () => setAll(true), onPin: pin, onForget: forget, onUndo: undo, onClearSearch: () => setQuery(''),
  })
}

export const MEMORY_LIBRARY_CSS = `
.bt-ml{flex:1;min-height:0;overflow-y:auto;scrollbar-width:thin;padding:18px 46px 28px 26px;container-type:inline-size;container-name:bt-ml;color:var(--bt-ink)}
.bt-ml>*{animation:bt-mem-line .45s cubic-bezier(.16,1,.3,1) both}
.bt-ml>*:nth-child(3){animation-delay:.05s}
.bt-ml>*:nth-child(4){animation-delay:.1s}
.bt-ml-head{display:flex;align-items:baseline;gap:12px;flex-wrap:wrap;min-height:34px;margin-top:4px}
.bt-ml-head h1{margin:0;font-size:20px;line-height:26px;font-weight:600;letter-spacing:-.01em}
.bt-ml-what{margin:0;color:var(--bt-ink-2);font-size:12px;line-height:16px}
.bt-ml-sum{margin-left:auto;color:var(--bt-ink-3);font-size:12px;line-height:16px;font-variant-numeric:tabular-nums;white-space:nowrap}
.bt-ml-center{box-sizing:border-box;min-height:calc(100% - 78px);display:grid;place-items:center}
.bt-ml-failed{display:flex;align-items:center;gap:12px;margin-top:20px;padding:10px 12px;border-radius:12px;background:var(--bt-hover);color:var(--bt-ink-2);font-size:13px;line-height:18px}
.bt-ml-failed>span{flex:1;min-width:0;overflow-wrap:anywhere}
.bt-ml-sec{margin-top:20px}
.bt-ml-sec-head{display:flex;align-items:baseline;gap:10px;min-height:22px}
.bt-ml-sec-head h2{flex:none;margin:0;font-size:13px;line-height:18px;font-weight:600}
.bt-ml-sec-note{margin:0;min-width:0;color:var(--bt-ink-3);font-size:12px;line-height:16px}
.bt-ml-sec-head>*{transition:opacity .12s ease,visibility .12s ease}
.bt-ml-sec[data-away] .bt-ml-sec-head h2{opacity:.45}
.bt-ml-sec[data-away] :is(.bt-ml-sec-note,.bt-ml-fold){visibility:hidden}
.bt-ml-fold{display:inline-flex;align-items:center;gap:2px;flex:none;margin-left:auto;padding:4px 6px;border:0;border-radius:6px;background:transparent;color:var(--bt-ink-2);font:inherit;font-size:12px;line-height:16px;cursor:pointer}
.bt-ml-fold:hover{color:var(--bt-ink)}
.bt-ml-fold svg{transition:transform ${SPRING_SHAPE.duration}ms ${SPRING_SHAPE.easing};transform-origin:center}
.bt-ml-sec[data-folded] .bt-ml-fold svg{transform:rotate(-90deg)}
.bt-ml-fold-body{display:grid;grid-template-rows:1fr;margin-top:6px;transition:grid-template-rows ${SPRING_SHAPE.duration}ms ${SPRING_SHAPE.easing}}
.bt-ml-sec[data-folded]>.bt-ml-fold-body{grid-template-rows:0fr}
.bt-ml-fold-body>div{overflow:hidden;min-height:0}
.bt-ml-tr{display:grid;grid-template-columns:216px minmax(0,1.3fr) minmax(0,1fr) 232px;column-gap:16px;align-items:center;width:100%;text-align:left}
.bt-ml-th{min-height:28px;color:var(--bt-ink-3);font-size:12px;line-height:16px;font-weight:500}
.bt-ml-row{min-height:56px;margin-top:2px;padding:6px 10px 6px 4px;border:0;border-radius:10px;background:transparent;color:inherit;font:inherit;cursor:pointer;transition:background-color .12s ease}
.bt-ml-row:hover{background:var(--bt-hover)}
.bt-ml-row[aria-pressed=true]{background:var(--bt-active)}
.bt-ml-ava{flex:none;display:grid;place-items:center;border-radius:50%;corner-shape:round;background:var(--bt-hover);color:var(--bt-ink-2)}
.bt-ml-ava svg{width:15px;height:15px}
.bt-ml-c{min-width:0;display:flex;flex-direction:column;gap:2px}
.bt-ml-c>b{min-width:0;font-size:13px;line-height:18px;font-weight:400;color:var(--bt-ink);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bt-ml-c>small{min-width:0;font-size:12px;line-height:16px;color:var(--bt-ink-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bt-ml-c.bt-ml-quiet>b{color:var(--bt-ink-3)}
.bt-ml-c-label{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.bt-ml-c-owner{flex-direction:row;align-items:center;gap:10px}
.bt-ml-c-owner b{font-weight:500}
.bt-ml-c-space{gap:6px}
.bt-ml-bar{position:relative;display:block;height:4px;border-radius:999px;background:var(--bt-hover);overflow:hidden}
.bt-ml-bar>i{position:absolute;top:0;bottom:0;left:0;border-radius:999px;background:var(--bt-ink-3);transition:width ${SPRING_SHAPE.duration}ms ${SPRING_SHAPE.easing}}
.bt-ml-bar[data-warn]>i{background:var(--bt-warn)}
.bt-ml-browse{display:grid;grid-template-columns:216px minmax(0,1fr);gap:24px;margin-top:22px;align-items:start}
.bt-ml-rail{position:sticky;top:18px;min-width:0}
.bt-ml-search{display:flex;align-items:center;gap:8px;height:32px;padding:0 12px;margin-bottom:6px;border:1px solid var(--bt-line);border-radius:999px;background:var(--bt-card);color:var(--bt-ink-3);cursor:text}
.bt-ml-search:focus-within{border-color:var(--bt-line-2)}
.bt-ml-search svg{flex:none;width:15px;height:15px}
.bt-ml-search input{flex:1;min-width:0;border:0;outline:0;background:transparent;color:var(--bt-ink);font:inherit;font-size:13px;line-height:18px}
.bt-ml-search input::placeholder{color:var(--bt-ink-3)}
.bt-ml-owners{position:relative;display:flex;flex-direction:column;gap:2px}
.bt-ml-owners .bt-thumb{position:absolute;left:0;right:0;top:0;height:40px;border-radius:10px;background:var(--bt-active);pointer-events:none;z-index:0}
.bt-ml-owners[data-glide] .bt-ml-owner[aria-pressed=true]{background:transparent}
.bt-ml-owner{position:relative;z-index:1;display:grid;grid-template-columns:24px minmax(0,1fr) auto;align-items:center;column-gap:8px;height:40px;padding:4px 8px;border:0;border-radius:10px;background:transparent;color:var(--bt-ink);font:inherit;text-align:left;cursor:pointer}
.bt-ml-owner:hover{background:var(--bt-hover)}
.bt-ml-owner[aria-pressed=true]{background:var(--bt-active)}
.bt-ml-owner[aria-pressed=true] .bt-ml-owner-name>b{font-weight:500}
.bt-ml-owner[data-dim]{opacity:.45}
.bt-ml-owner-name{min-width:0;display:flex;flex-direction:column;gap:5px}
.bt-ml-owner-name>b{min-width:0;font-size:13px;line-height:16px;font-weight:400;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bt-ml-owner-name .bt-ml-bar{height:3px}
.bt-ml-owner-count{font-size:12px;line-height:16px;color:var(--bt-ink-3);font-variant-numeric:tabular-nums}
.bt-ml-rail-label{margin:12px 0 2px;padding-left:8px;color:var(--bt-ink-3);font-size:11px;line-height:16px;font-weight:500}
.bt-ml-detail{min-width:0;animation:bt-veil-in .22s ease-out}
.bt-ml-owner-head{display:flex;align-items:center;gap:12px;min-height:44px}
.bt-ml-owner-title{min-width:0;display:flex;flex-direction:column;gap:1px}
.bt-ml-owner-line{display:flex;align-items:center;gap:6px;min-width:0}
.bt-ml-owner-line h2{margin:0;font-size:17px;line-height:24px;font-weight:500}
.bt-ml-owner-title small{min-width:0;font-size:12px;line-height:16px;color:var(--bt-ink-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bt-ml-layer{padding-top:18px}
.bt-ml-layer+.bt-ml-layer{margin-top:18px;border-top:1px solid var(--bt-line)}
.bt-ml-layer-head{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}
.bt-ml-layer-head h3{margin:0;font-size:15px;line-height:22px;font-weight:600}
.bt-ml-layer-head span{font-size:12px;line-height:16px;color:var(--bt-ink-3)}
.bt-ml-layer-head .bt-ml-size{margin-left:auto;font-variant-numeric:tabular-nums;white-space:nowrap}
.bt-ml-layer-head+.bt-ml-bar{margin-top:6px}
.bt-ml-part{margin-top:16px}
.bt-ml-part-head{display:flex;align-items:baseline;gap:8px;min-height:16px}
.bt-ml-part-head h4{margin:0;color:var(--bt-ink-2);font-size:12px;line-height:16px;font-weight:500}
.bt-ml-part-head>span{margin-left:auto;color:var(--bt-ink-3);font-size:12px;line-height:16px;font-variant-numeric:tabular-nums;white-space:nowrap}
.bt-ml-note{margin:2px 0 0;color:var(--bt-ink-3);font-size:12px;line-height:16px}
.bt-ml-part .bt-mem-list{margin-top:4px}
.bt-ml-flag{color:var(--bt-ink-3)}
.bt-ml-flag[data-warn]{color:var(--bt-warn)}
.bt-ml-topic-head{display:grid;grid-template-columns:14px minmax(0,1fr) auto;align-items:center;column-gap:4px;width:100%;min-height:36px;margin-top:2px;padding:0 4px;border:0;border-radius:8px;background:transparent;color:var(--bt-ink);font:inherit;text-align:left;cursor:pointer}
.bt-ml-topic-head:hover{background:var(--bt-hover)}
.bt-ml-topic-head svg{width:12px;height:12px;color:var(--bt-ink-3);transition:transform ${SPRING_SHAPE.duration}ms ${SPRING_SHAPE.easing};transform-origin:center}
.bt-ml-topic-head[aria-expanded=true] svg{transform:rotate(90deg)}
.bt-ml-topic-head b{min-width:0;font-size:13px;line-height:18px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bt-ml-topic-head span{font-size:12px;line-height:16px;color:var(--bt-ink-3);font-variant-numeric:tabular-nums;white-space:nowrap}
.bt-ml-topic-body{display:grid;grid-template-rows:0fr;transition:grid-template-rows ${SPRING_SHAPE.duration}ms ${SPRING_SHAPE.easing}}
.bt-ml-topic[data-open]>.bt-ml-topic-body{grid-template-rows:1fr}
.bt-ml-topic-body>div{overflow:hidden;min-height:0}
.bt-ml-topic-entries{margin-left:12px;padding-left:12px;border-left:1px solid var(--bt-line)}
.bt-ml-sep{margin-top:18px;padding-top:16px;border-top:1px solid var(--bt-line)}
.bt-ml-more{margin-top:4px;padding:4px;border:0;border-radius:6px;background:transparent;color:var(--bt-ink-2);font:inherit;font-size:12px;line-height:16px;cursor:pointer}
.bt-ml-more:hover{color:var(--bt-ink)}
.bt-ml-crumb button.bt-soft{background:var(--bt-hover);padding:0 12px}
.bt-wb-mini-memory{display:flex;gap:8px}
.bt-wb-mini-memory .page{flex:7;min-width:0;display:flex;flex-direction:column;justify-content:center;gap:5px;padding:7px 9px;border-radius:6px;background:var(--bt-main);box-shadow:inset 0 0 0 .5px var(--bt-line-2)}
.bt-wb-mini-memory .line{display:flex;align-items:center;gap:5px}
.bt-wb-mini-memory .line i{flex:none;width:5px;height:5px;border-radius:50%;background:var(--bt-line-2)}
.bt-wb-mini-memory .line.pin i{background:var(--bt-accent)}
.bt-wb-mini-memory .line b{height:6px;border-radius:4px;background:var(--bt-active)}
.bt-wb-mini-memory .l1 b{width:78%}.bt-wb-mini-memory .l2 b{width:56%}.bt-wb-mini-memory .l3 b{width:88%}.bt-wb-mini-memory .l4 b{width:40%}
.bt-wb-mini-memory .topics{flex:3;min-width:0;display:flex;flex-direction:column;justify-content:center;gap:4px}
.bt-wb-mini-memory .topics i{height:11px;border-radius:4px;background:var(--bt-hover)}
.bt-wb-mini-memory .topics i:nth-child(1){width:100%}
.bt-wb-mini-memory .topics i:nth-child(2){width:76%}
.bt-wb-mini-memory .topics i:nth-child(3){width:88%}
@container bt-ml (max-width:860px){
  .bt-ml{padding:14px 24px 20px 20px}
  .bt-ml-tr{grid-template-columns:minmax(0,1fr) minmax(0,1fr);column-gap:16px;row-gap:8px}
  .bt-ml-th{display:none}
  .bt-ml-row{padding:8px 8px 8px 4px;margin-top:4px}
  .bt-ml-c-owner{grid-column:1;grid-row:1}
  .bt-ml-c-space{grid-column:2;grid-row:1;flex-direction:row;align-items:baseline;justify-content:flex-end;gap:8px}
  .bt-ml-c-space>b,.bt-ml-c-space>small{flex:none}
  .bt-ml-c-space .bt-ml-bar{display:none}
  .bt-ml-fact{display:grid;grid-template-columns:auto minmax(0,1fr);column-gap:6px;row-gap:2px;align-items:baseline}
  .bt-ml-fact>.bt-ml-c-label{position:static;width:auto;height:auto;overflow:visible;clip-path:none;grid-column:1;grid-row:1;font-size:12px;line-height:18px;color:var(--bt-ink-3);font-style:normal}
  .bt-ml-fact>b{grid-column:2;grid-row:1}
  .bt-ml-fact>small{grid-column:2;grid-row:2;white-space:normal}
  .bt-ml-browse{grid-template-columns:minmax(0,1fr);gap:14px}
  .bt-ml-rail{position:static}
  .bt-ml-search{max-width:360px}
  .bt-ml-owners{flex-direction:row;flex-wrap:wrap}
  .bt-ml-owners .bt-thumb{display:none}
  .bt-ml-owners[data-glide] .bt-ml-owner[aria-pressed=true]{background:var(--bt-active)}
  .bt-ml-owner{width:auto;grid-template-columns:24px auto auto}
  .bt-ml-owner .bt-ml-bar{display:none}
  .bt-ml-rail-label{display:none}
}
@container bt-ml (max-width:520px){
  .bt-ml{padding:14px 16px 20px}
  .bt-ml-tr{grid-template-columns:minmax(0,1fr);row-gap:6px}
  .bt-ml-c-space{grid-column:1;grid-row:auto;justify-content:flex-start;flex-wrap:wrap}
  .bt-ml-sum{margin-left:0;flex-basis:100%}
  .bt-ml-sec-head{flex-wrap:wrap}
  .bt-ml-sec-note{order:3;flex-basis:100%}
}
@media (prefers-reduced-motion:reduce){.bt-ml>*,.bt-ml-detail,.bt-mem-empty{animation:none}}
`

// Feature plugin anbot:memory (t232): switched off, it shows a short note instead.
export function MemoryLibraryPanel(props) {
  return useFeature('anbot:memory') ? h(MemoryLibraryPanelInner, props) : h(FeatureOff, { name: '记忆' })
}
