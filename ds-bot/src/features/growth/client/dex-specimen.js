// The dex's detail column: one Bot as a whole record, read top to bottom in the order of
// the confirmed prototype (图鉴-原型.html). Who it is and where it came from, its grade and
// what the grade rests on, then its tags, loadout, form, family, quotes and the evolution
// offers. Every block reads the dex contract; where the host has no source yet, the block
// says so and draws nothing made up.
import { createElement as h, useEffect, useState } from 'react'
import { ChevronRightIcon, PencilIcon } from '../../../client/icons.js'
import { t } from '../../../client/i18n.js'
import { DIM, KIND, ORIGIN, TIER, EvidenceList, Face, GradeMark, Tag, nextLine, statusWord, when, word } from './dex-parts.js'

const SECTION = { tags: () => t('Tags'), loadout: () => t('Loadout'), form: () => t('Form'), lineage: () => t('Lineage'), quotes: () => t('Quotes'), entry: () => t('Entry'), evolution: () => t('Evolution') }
// A quote's occasion, in the design's order (§5).
const EVENT = { greet: () => t('Greet'), complete: () => t('Complete'), fail: () => t('Fail'), evolve: () => t('Evolution'), grade: () => t('Grade change') }
const EVENTS = ['greet', 'complete', 'fail', 'evolve', 'grade']
const AUTHOR = { owner: () => t('Added by you'), library: () => t('Built-in library'), bot: () => t('Written by the Bot') }

const section = (name, ...body) => h('section', { className: 'bt-dex-sec', 'data-sec': name }, h('h4', null, SECTION[name]()), ...body)
const chips = (...items) => h('div', { className: 'bt-dex-tags' }, ...items)
const row = (label, body) => h('div', { className: 'bt-dex-kv' }, h('span', null, label), body)
const noneTag = () => h('span', { className: 'bt-dex-tag' }, t('None yet'))
const noneLine = text => h('p', { className: 'bt-dex-none' }, text)

const botOn = (roster, id) => roster?.byId?.[id] ?? roster?.bots?.find(bot => bot.id === id)

// Who built the Bot, from the roster's `createdBy` (written by create_bot and the external
// API): nothing means the user. The date is the Bot's creation time.
function Builder({ record, roster }) {
  const by = record.createdBy
  const line = by === undefined || by === null ? t('Built by you')
    : by === 'api:external' ? t('By the external API')
      : (name => (name === undefined ? t('Built by a Bot that is gone') : t('Built by {name}', { name })))(botOn(roster, by)?.name)
  return h('div', { className: 'bt-dex-note' },
    h('span', { className: 'bt-dex-builtby' }, line),
    Number.isFinite(record.createdAt) ? h('time', null, when(record.createdAt)) : null)
}

// The Bots this Bot built, oldest first.
const builtOf = (id, roster) => (roster?.bots ?? []).filter(bot => bot.createdBy === id).sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0))

function Tags({ entry, remark, editing, setEditing, onRemark }) {
  const fixed = entry.tags.filter(tag => tag.kind === 'fixed')
  const earned = entry.tags.filter(tag => tag.kind === 'earned')
  const shown = remark !== '' ? remark : t('Add a remark')
  return section('tags',
    row(t('Fixed'), fixed.length > 0 ? chips(...fixed.map((tag, index) => h(Tag, { key: `fixed-${String(index)}`, tag }))) : chips(noneTag())),
    row(t('Earned'), earned.length > 0 ? chips(...earned.map((tag, index) => h(Tag, { key: `earned-${String(index)}`, tag }))) : chips(noneTag())),
    row(t('Remark'),
      editing
        ? h('input', {
          className: 'bt-dex-input', defaultValue: remark, maxLength: 200, 'aria-label': t('Remark'), autoFocus: true,
          onKeyDown: (event) => {
            if (event.key === 'Enter') event.currentTarget.blur()
            if (event.key === 'Escape') { event.currentTarget.value = remark; event.currentTarget.blur() }
          },
          onBlur: (event) => { const next = event.currentTarget.value.trim(); setEditing(false); if (next !== remark) onRemark(next) },
        })
        : h('button', { type: 'button', className: 'bt-dex-tag remark as-button', onClick: () => setEditing(true) }, h(PencilIcon), shown)))
}

function Loadout({ entry }) {
  return section('loadout', entry.loadout.length > 0
    ? chips(...entry.loadout.map(item => h('span', { key: item, className: 'bt-dex-tag' }, item)))
    : chips(noneTag()))
}

function Form({ entry }) {
  if (entry.form === null) return section('form', noneLine(t('Not yet')))
  return section('form',
    h('div', { className: 'bt-dex-form' },
      h(Face, { entry, size: 28 }),
      h('div', { className: 'bt-dex-formid' }, h('b', { className: 'bt-dex-formname' }, entry.form.name), h('span', { className: 'bt-dex-formkind' }, word(KIND, entry.form.kind)))),
    // A layered figure needs an asset manifest the host does not wire yet (design §7).
    entry.figure === null ? row(t('Figure'), h('span', { className: 'bt-dex-none' }, t('Not yet'))) : null)
}

// The prototype's one line about a Bot's evolution line. A flagship, an industry lead and
// a native agent have none; a professional Bot that has not evolved is in its first form.
const familyLine = (entry) => {
  if (entry.tier === 'anbot') return t('The top of the family. It evolves from no one.')
  if (entry.tier === 'main') return t('An industry lead has no evolution line.')
  if (entry.origin === 'native') return t('A native agent has no evolution line.')
  return entry.lineage.length > 1 ? null : t('First form, not evolved yet')
}

function Lineage({ entry, roster }) {
  const record = botOn(roster, entry.id)
  const built = record === undefined ? [] : builtOf(entry.id, roster)
  const note = familyLine(entry)
  return section('lineage',
    record === undefined ? null : h(Builder, { record, roster }),
    entry.lineage.length > 1
      ? h('div', { className: 'bt-dex-steps' }, entry.lineage.map((form, index) => [
        index > 0 ? h('span', { key: `arrow-${form.id}`, className: 'bt-dex-steparrow' }, h(ChevronRightIcon)) : null,
        h('span', { key: form.id, className: 'bt-dex-step' }, h('b', null, form.name), h('span', null, word(KIND, form.kind))),
      ]))
      : noneLine(note),
    built.length > 0 ? h('p', { className: 'bt-dex-note bt-dex-built' }, t('Built {names}', { names: built.map(bot => bot.name).join(', ') })) : null)
}

function Quotes({ entry }) {
  if (entry.quotes.length === 0) return section('quotes', noneLine(t('No quotes yet')))
  return section('quotes', ...EVENTS.map(event => entry.quotes.filter(quote => quote.event === event))
    .filter(group => group.length > 0)
    .map(group => h('div', { key: group[0].event, className: 'bt-dex-quotegroup' },
      h('span', { className: 'bt-dex-quoteevent' }, word(EVENT, group[0].event)),
      group.map(quote => h('div', { key: quote.id, className: 'bt-dex-quote', 'data-pending': quote.state === 'pending' ? '' : undefined },
        h('p', null, quote.text),
        h('span', { className: 'bt-dex-quoteby' }, [word(AUTHOR, quote.by), quote.state === 'pending' ? t('Awaiting your approval') : ''].filter(Boolean).join(' · ')))))))
}

// The host's entry is an English source template filled from the record and translated
// here, like an earned tag; a host that writes a real entry passes through unchanged.
function Entry({ entry }) {
  if (entry.entry === '') return section('entry', noneLine(t('No entry yet')))
  return section('entry', h('p', { className: 'bt-dex-entry' }, t(entry.entry, {
    name: entry.name, role: entry.role, grade: entry.grade.letter, count: entry.evidence, days: entry.windowDays,
  })))
}

const gateLine = (gate) => {
  if (gate === undefined) return null
  return 'pack' in gate ? t('Needs the {pack} pack', { pack: gate.pack }) : t('Needs {dim} at {grade}', { dim: word(DIM, gate.dim), grade: gate.minGrade })
}

// An offer is listed, not acted on: accepting or declining one is not built yet.
function Evolution({ entry }) {
  if (entry.offers.length === 0) return section('evolution', noneLine(t('No evolution offer right now')))
  return section('evolution', ...entry.offers.map(offer => h('div', { key: offer.id, className: 'bt-dex-offer' },
    h('div', { className: 'bt-dex-offerhead' }, h('span', { className: 'bt-dex-tag earned bt-dex-offerkind' }, word(KIND, offer.kind)), h('time', null, when(offer.at))),
    offer.branches.map(branch => h('div', { key: branch.id, className: 'bt-dex-branch', 'data-gated': branch.gatedBy === undefined ? undefined : '' },
      h('b', null, branch.title),
      branch.changes.map((change, index) => h('span', { key: `${branch.id}-${String(index)}`, className: 'bt-dex-change' }, change)),
      gateLine(branch.gatedBy) === null ? null : h('span', { className: 'bt-dex-gate' }, gateLine(branch.gatedBy)))))))
}

// One Bot up close, read top-down as in the prototype: the character on its pedestal with
// its name and lines under it, then the grade and what it rests on, then the record.
export function Specimen({ entry, roster, evidence, openDim, onDim, expanded, onEvidenceToggle, onEvidenceMore, onEvidenceRetry, onRemark, remarkFailed }) {
  const [editing, setEditing] = useState(false)
  useEffect(() => { setEditing(false) }, [entry.id])
  const working = entry.status === 'working'
  const remark = entry.remark
  const count = entry.evidence === 0 ? t('No samples') : t('{count} evidence', { count: entry.evidence })
  const line = [entry.role, word(TIER, entry.tier)].filter(Boolean).join(' · ')
  const state = [word(ORIGIN, entry.origin), statusWord(working)].filter(Boolean).join(' · ')
  const number = entry.no > 0 ? `№${String(entry.no).padStart(3, '0')}` : ''
  return h('aside', { className: 'bt-dex-specimen', 'aria-label': t('Bot details') },
    h('div', { key: entry.id, className: 'bt-dex-sheet' },
      h('div', { className: 'bt-dex-hero' },
        h('div', { className: 'bt-dex-id' },
          h('div', { className: 'bt-dex-pedestal', 'data-g': entry.grade.letter },
            h(Face, { entry, size: 150, state: working ? 'working' : 'idle' }),
            working ? h('span', { className: 'bt-dex-live lg', 'data-state': 'working', title: statusWord(true) }) : null),
          h('h3', { tabIndex: -1 }, entry.name),
          entry.title === '' && number === '' ? null : h('p', { className: 'bt-dex-line' }, [entry.title, number].filter(Boolean).join(' · ')),
          line === '' ? null : h('p', { className: 'bt-dex-line' }, line),
          h('p', { className: 'bt-dex-line dim' }, state)),
        h('div', { className: 'bt-dex-gradeblock' }, h(GradeMark, { entry, large: true }),
          h('div', null,
            h('b', null, count),
            h('p', null, entry.evidence === 0 && entry.grade.letter === 'F' ? t('Zero samples is F. Three verified tasks take it to E.') : t('Last {days} days. Every number opens its evidence.', { days: entry.windowDays })),
            entry.grade.cappedBy === null ? null : h('p', { className: 'bt-dex-next bt-dex-cap' }, t('{dim} caps it at {grade}', { dim: word(DIM, entry.grade.cappedBy), grade: entry.grade.letter })),
            entry.next.need.length > 0 ? h('p', { className: 'bt-dex-next' }, nextLine(entry.next)) : null))),
      h('div', { className: 'bt-dex-dimlist' }, entry.dims.map(dim => h('div', { key: dim.key, className: 'bt-dex-dimrow' },
        h('button', {
          type: 'button', className: 'bt-dex-dimbutton', 'data-zero': dim.samples === 0 ? '' : undefined, 'aria-expanded': openDim === dim.key,
          onClick: () => onDim(dim.key),
        },
          h('span', null, DIM[dim.key]()),
          h('span', { className: 'bt-dex-bar', 'aria-hidden': true }, h('i', { style: { '--v': `${dim.lower * 100}%` } })),
          h('em', null, dim.samples === 0 ? '—' : String(Math.round(dim.lower * 100)))),
        dim.samples === 0 ? noneLine(t('Nothing applied')) : null,
        openDim === dim.key ? h(EvidenceList, { state: evidence, expanded, onToggle: onEvidenceToggle, onMore: onEvidenceMore, onRetry: onEvidenceRetry }) : null))),
      h(Tags, { entry, remark, editing, setEditing, onRemark }),
      remarkFailed ? h('p', { className: 'bt-dex-err' }, t('Could not save the remark.')) : null,
      h(Loadout, { entry }),
      h(Form, { entry }),
      h(Lineage, { entry, roster }),
      h(Quotes, { entry }),
      h(Entry, { entry }),
      h(Evolution, { entry })))
}

export const SPECIMEN_CSS = `
.bt-dex-specimen{min-width:0;min-height:0;overflow:auto;scrollbar-width:thin;padding:6px 16px 24px}
.bt-dex-sheet{animation:bt-dex-in .18s cubic-bezier(.2,0,0,1)}
@keyframes bt-dex-in{from{opacity:0;transform:translateY(6px)}}
/* The identity reads top-down and centred, as in the prototype's 320px column. */
.bt-dex-hero{display:flex;flex-direction:column;align-items:center}
.bt-dex-pedestal{position:relative;display:grid;place-items:center;height:182px}
.bt-dex-pedestal::before{content:"";position:absolute;width:184px;height:184px;border-radius:50%;background:radial-gradient(closest-side,color-mix(in srgb,var(--bt-ink) 10%,transparent),transparent 74%)}
.bt-dex-pedestal::after{content:"";position:absolute;width:168px;height:168px;border-radius:50%;box-shadow:inset 0 0 0 1px var(--bt-line-2)}
.bt-dex-pedestal[data-g=A]::after{box-shadow:inset 0 0 0 1px var(--bt-ink),0 0 0 4px color-mix(in srgb,var(--bt-accent) 12%,transparent)}
.bt-dex-pedestal .bt-dex-face{position:relative;z-index:1}
.bt-dex-live.lg{left:auto;right:26px;bottom:22px;width:10px;height:10px;box-shadow:0 0 0 3px var(--bt-main)}
.bt-dex-id{min-width:0;width:100%;text-align:center}
.bt-dex-id h3{margin:0;font-size:17px;line-height:24px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bt-dex-line{margin:0;font-size:12px;line-height:16px;color:var(--bt-ink-2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bt-dex-line.dim{color:var(--bt-ink-3)}
.bt-dex-gradeblock{display:grid;grid-template-columns:52px minmax(0,1fr);gap:12px;align-items:center;width:100%;margin-top:16px}
.bt-dex-gradeblock b{display:block;font-size:13px;line-height:16px;font-weight:500}
.bt-dex-gradeblock p{margin:2px 0 0;color:var(--bt-ink-2);font-size:12px;line-height:16px}
.bt-dex-grade{position:relative;display:grid;place-items:center;width:34px;height:34px;flex:none}
.bt-dex-grade.lg{width:52px;height:52px}
.bt-dex-grade svg{position:absolute;inset:0;width:100%;height:100%;transform:rotate(-90deg)}
.bt-dex-grade circle{fill:none;stroke:var(--bt-line);stroke-width:2.2}
.bt-dex-grade circle.ring{stroke:var(--bt-ink-2);stroke-linecap:round;transition:stroke-dasharray .3s cubic-bezier(.2,0,0,1)}
.bt-dex-grade b{position:relative;font-size:13px;line-height:16px;font-weight:600;font-variant-numeric:tabular-nums}
.bt-dex-grade.lg b{font-size:22px;line-height:28px}
.bt-dex-grade[data-g=F] b{color:var(--bt-ink-3)}
.bt-dex-grade[data-g=A] circle.ring,.bt-dex-grade[data-g=A] b{color:var(--bt-ink);stroke:var(--bt-ink)}
.bt-dex-start{position:absolute;left:50%;bottom:-12px;transform:translateX(-50%);white-space:nowrap;color:var(--bt-ink-3);font-size:8px;line-height:10px;font-style:normal;letter-spacing:.02em}
.bt-dex-next{color:var(--bt-ink-2)!important}
/* The dimension rows stay inside the sheet: the specimen scrolls, so a row that bleeds past
   its edge is cut on the left and makes the column scroll on the right. */
.bt-dex-dimlist{display:flex;flex-direction:column;gap:2px;margin:14px 0 0}
.bt-dex-dimbutton{width:100%;display:grid;grid-template-columns:56px minmax(0,1fr) 24px;gap:8px;align-items:center;padding:6px 0;border:0;border-radius:8px;background:transparent;color:var(--bt-ink);font:inherit;text-align:left;cursor:pointer;transition:background-color .12s ease}
.bt-dex-dimbutton:hover{background:var(--bt-hover)}
.bt-dex-dimbutton span:first-child{font-size:12px;line-height:16px}
.bt-dex-dimbutton[data-zero] span:first-child,.bt-dex-dimbutton[data-zero] em{color:var(--bt-ink-3)}
.bt-dex-bar{position:relative;height:5px;border-radius:999px;background:var(--bt-line);overflow:hidden}
.bt-dex-bar i{position:absolute;inset:0 auto 0 0;width:var(--v);border-radius:inherit;background:var(--bt-ink);opacity:.82}
.bt-dex-dimbutton em{font-style:normal;font-size:12px;line-height:16px;text-align:right;font-variant-numeric:tabular-nums}
.bt-dex-evbox{margin:2px 0 6px}
.bt-dex-evidence{margin:0;padding:4px 6px 2px 14px;display:flex;flex-direction:column;gap:2px;animation:bt-dex-in .14s cubic-bezier(.2,0,0,1)}
.bt-dex-evidence li{min-width:0}
.bt-dex-evrow{display:grid;grid-template-columns:12px minmax(0,1fr) auto auto;gap:6px;align-items:center;width:100%;padding:3px 4px;border:0;border-radius:6px;background:transparent;color:var(--bt-ink-2);font:inherit;font-size:10px;line-height:14px;text-align:left;cursor:pointer}
.bt-dex-evrow:hover{background:var(--bt-hover)}
.bt-dex-evrow svg{width:11px;height:11px;color:var(--bt-green)}
.bt-dex-evidence li[data-bad] .bt-dex-evrow svg{color:var(--bt-danger)}
.bt-dex-evfit{color:var(--bt-ink-3);white-space:nowrap}
.bt-dex-evrow time{color:var(--bt-ink-3);font-variant-numeric:tabular-nums;white-space:nowrap}
.bt-dex-facts{display:flex;flex-wrap:wrap;gap:4px 12px;padding:4px 4px 8px 22px;color:var(--bt-ink-3);font-size:10px;line-height:14px}
.bt-dex-fact{display:inline-flex;gap:4px;white-space:nowrap}
.bt-dex-fact b{color:var(--bt-ink-2);font-weight:500}
.bt-dex-fits{display:inline-flex;flex-wrap:wrap;gap:4px;width:100%}
.bt-dex-fititem{display:inline-flex;align-items:center;gap:3px}
.bt-dex-fititem svg{width:10px;height:10px;color:var(--bt-green)}
.bt-dex-fititem[data-ok=no] svg{color:var(--bt-danger)}
.bt-dex-none{margin:0 0 6px 14px;color:var(--bt-ink-3);font-size:12px;line-height:16px}
.bt-dex-err{margin:2px 0 0;color:var(--bt-danger);font-size:10px;line-height:14px}
.bt-dex-sec{padding:12px 0;border-top:1px solid var(--bt-line)}
.bt-dex-sec:first-of-type{margin-top:14px}
.bt-dex-sec h4{margin:0 0 8px;color:var(--bt-ink);font-size:13px;line-height:20px;font-weight:600}
.bt-dex-kv{display:grid;grid-template-columns:48px minmax(0,1fr);gap:8px;align-items:start;margin-bottom:6px;min-width:0}
.bt-dex-kv:last-child{margin-bottom:0}
.bt-dex-kv>span{padding-top:2px;color:var(--bt-ink-3);font-size:12px;line-height:16px}
.bt-dex-kv .bt-dex-none{margin:0;padding-top:2px}
.bt-dex-kv .bt-dex-tag.as-button{height:22px;justify-self:start}
/* The column's rows read at the prototype's size; the list keeps the smaller chip. */
.bt-dex-specimen .bt-dex-tag{height:20px;font-size:12px;line-height:16px}
.bt-dex-kv .bt-dex-tag.as-button{height:22px}
.bt-dex-input{width:100%;height:22px;padding:0 8px;border:0;border-radius:6px;background:var(--bt-main);box-shadow:inset 0 0 0 .5px var(--bt-line-2);color:var(--bt-ink);font:inherit;font-size:10px;outline:none}
.bt-dex-form{display:flex;align-items:center;gap:8px;min-width:0;margin-bottom:6px}
.bt-dex-form .bt-dex-face{flex:none}
.bt-dex-formid{min-width:0}
.bt-dex-formname{display:block;font-size:12px;line-height:16px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bt-dex-formkind{display:block;color:var(--bt-ink-3);font-size:10px;line-height:14px}
.bt-dex-note{display:flex;align-items:baseline;gap:8px;min-width:0;margin:0 0 6px;font-size:12px;line-height:16px}
.bt-dex-note .bt-dex-builtby{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bt-dex-note time{flex:none;margin-left:auto;color:var(--bt-ink-3);font-size:10px;line-height:14px;font-variant-numeric:tabular-nums}
.bt-dex-steps{display:flex;flex-wrap:wrap;align-items:center;gap:4px 2px;margin-bottom:6px}
.bt-dex-step{display:inline-flex;align-items:center;gap:4px;min-width:0;max-width:100%;height:20px;padding:0 6px;border-radius:4px;background:var(--bt-tag-bg);color:var(--bt-tag-ink);font-size:10px;line-height:12px;white-space:nowrap}
.bt-dex-step b{min-width:0;font-weight:500;overflow:hidden;text-overflow:ellipsis}
.bt-dex-step span{color:var(--bt-ink-3)}
.bt-dex-steparrow{display:inline-flex;flex:none;color:var(--bt-ink-3)}
.bt-dex-steparrow svg{width:10px;height:10px}
.bt-dex-quotegroup{margin-bottom:6px}
.bt-dex-quoteevent{display:block;color:var(--bt-ink-3);font-size:10px;line-height:14px}
.bt-dex-quote{padding:2px 0 4px 10px;border-left:2px solid var(--bt-line)}
.bt-dex-quote p{margin:0;font-size:12px;line-height:16px;overflow-wrap:anywhere}
.bt-dex-quoteby{color:var(--bt-ink-3);font-size:10px;line-height:14px}
.bt-dex-entry{margin:0;color:var(--bt-ink-2);font-size:12px;line-height:18px;overflow-wrap:anywhere}
.bt-dex-offer{padding:2px 10px 4px;border-radius:8px;background:var(--bt-card);box-shadow:inset 0 0 0 .5px var(--bt-line-2)}
.bt-dex-offer+.bt-dex-offer{margin-top:6px}
.bt-dex-offerhead{display:flex;align-items:center;gap:6px;padding:6px 0}
.bt-dex-offerhead time{margin-left:auto;color:var(--bt-ink-3);font-size:10px;line-height:14px;font-variant-numeric:tabular-nums}
.bt-dex-branch{padding:6px 0;border-top:1px solid var(--bt-line)}
.bt-dex-branch:last-child{padding-bottom:2px}
.bt-dex-branch b{display:block;font-size:12px;line-height:16px;font-weight:500;overflow-wrap:anywhere}
.bt-dex-branch[data-gated] b{color:var(--bt-ink-2)}
.bt-dex-change{display:block;color:var(--bt-ink-2);font-size:10px;line-height:14px;overflow-wrap:anywhere}
.bt-dex-gate{display:block;color:var(--bt-ink-3);font-size:10px;line-height:14px}
`
