// The pieces the dex page and its detail column share: the words of the contract's
// enumerations, the face, the grade ring, a tag and the evidence drill-down. Nothing
// here computes a grade or a tag; the host answers and this only words it.
import { createElement as h } from 'react'
import { BotMark } from '../../../client/mark.js'
import { PERSONA_AVATARS } from '../../../client/persona-avatars.js'
import { CheckIcon, CloseIcon, PencilIcon } from '../../../client/icons.js'
import { dateLocale, t } from '../../../client/i18n.js'

export const word = (table, key) => (table[key] ? table[key]() : '')
export const TIER = { anbot: () => t('Flagship'), main: () => t('Industry lead'), pro: () => t('Pro Bot') }
export const ORIGIN = { builtin: () => t('Built in'), native: () => t('Native agent'), market: () => t('From the market'), custom: () => t('Custom') }
export const DIM = { completion: () => t('Completion'), fit: () => t('Fit') }
export const KIND = { base: () => t('Base'), enhanced: () => t('Reinforced'), variant: () => t('Variant'), shiny: () => t('Shiny') }
export const SOURCE = { handoff: () => t('Hand-off'), goal: () => t('Group goal'), run: () => t('Workflow run'), blind: () => t('Blind test'), eval: () => t('Evaluation') }
export const OUTCOME = { done: () => t('Done'), failed: () => t('Failed'), dropped: () => t('Dropped'), unjudged: () => t('Unjudged') }
export const ITEM = { firstPass: () => t('First pass'), noCorrection: () => t('No correction'), inScope: () => t('In scope'), inBudget: () => t('In budget') }
export const statusWord = working => (working ? t('Working') : t('Idle'))
export const yesNo = value => (value === true ? t('Yes') : t('No'))
export const when = (at) => {
  const time = new Date(at)
  return Number.isNaN(time.getTime()) ? at : time.toLocaleString(dateLocale(), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

// What is missing for the next grade; a closed grade says so and nothing else.
export const nextLine = next => (next.need.every(need => need.kind === 'closed') ? t('{grade} is not open yet', { grade: next.letter })
  : t('To {grade}: {need}', { grade: next.letter, need: next.need.map(need => (need.kind === 'samples'
    ? t('{dim}: {count} more samples', { dim: word(DIM, need.dim), count: need.left })
    : need.kind === 'days'
      ? t('{count} more days', { count: need.left })
      : t('{dim}: bound {lower} below {line}', { dim: word(DIM, need.dim), lower: need.lower.toFixed(2), line: need.line.toFixed(2) }))).join(', ') }))

// The face: an uploaded photo, else the persona a native engine declares, else the
// roster's mark. A chosen shape is a look of the Bot's own, so it stays over the persona.
export function Face({ entry, size, state = 'idle' }) {
  const avatar = Object.keys(entry.avatar ?? {}).length > 0 ? entry.avatar : undefined
  const persona = avatar?.image === undefined && avatar?.shape === undefined ? PERSONA_AVATARS[avatar?.persona] : undefined
  return h('span', { className: 'bt-dex-face', style: { width: size, height: size } },
    persona === undefined
      ? h(BotMark, { bot: { id: entry.id, avatar }, size, state, live: false })
      : h('img', { className: 'bt-dex-persona', src: persona, 'data-persona': avatar.persona, alt: '', draggable: false }))
}

// The grade letter in a ring. The ring is the weaker dimension's lower bound, so it shows
// how far the grade is from being proved; it never shows a made-up "experience" percentage.
export function GradeMark({ entry, large = false }) {
  const weakest = Math.min(...entry.dims.map(dim => dim.lower))
  const lap = 125.66
  const started = entry.grade.start !== 'F'
  return h('span', { className: large ? 'bt-dex-grade lg' : 'bt-dex-grade', 'data-g': entry.grade.letter, role: 'img',
    'aria-label': entry.evidence === 0 ? t('Grade {grade}, no samples yet', { grade: entry.grade.letter })
      : entry.grade.cappedBy === null ? t('Grade {grade}', { grade: entry.grade.letter })
      : t('Grade {grade}, capped by {dim}', { grade: entry.grade.letter, dim: word(DIM, entry.grade.cappedBy) }) },
    h('svg', { viewBox: '0 0 44 44', 'aria-hidden': true },
      h('circle', { cx: 22, cy: 22, r: 20 }),
      h('circle', { className: 'ring', cx: 22, cy: 22, r: 20, strokeDasharray: `${(weakest * lap).toFixed(2)} ${lap}` })),
    h('b', null, entry.grade.letter),
    started ? h('i', { className: 'bt-dex-start', title: t('Started at {grade}; it moves on evidence', { grade: entry.grade.start }) }, t('start {grade}', { grade: entry.grade.start })) : null)
}

// A fixed tag names the Bot's category (design §10.2); the word replaces the host's id.
// The keys carry "type" so they never share a word with a status line.
export const CATEGORY = { research: () => t('Research'), thinking: () => t('Thinking type'), industry: () => t('Industry type') }

// A tag's text is the host's; an earned tag's is an English template with its count.
const tagText = tag => (tag.kind === 'earned' ? t(tag.text, { count: tag.count }) : word(CATEGORY, tag.text) || tag.text)

export function Tag({ tag }) {
  const kind = tag.kind === 'earned' ? ' earned' : tag.kind === 'remark' ? ' remark' : ''
  return h('span', { className: `bt-dex-tag${kind}` }, tag.kind === 'remark' ? h(PencilIcon) : null, tagText(tag))
}

// What one evidence record says, shown when the row is opened.
export function EvidenceFacts({ row }) {
  const fact = (label, value, key) => h('span', { key, className: 'bt-dex-fact' }, h('span', null, label), h('b', null, value))
  const fit = row.fit
  return h('div', { className: 'bt-dex-facts' },
    row.source === null ? null : fact(t('Source'), word(SOURCE, row.source), 'source'),
    row.outcome === null ? null : fact(t('Outcome'), word(OUTCOME, row.outcome), 'outcome'),
    fact(t('Completion'), row.completion === null ? t('Not judged') : row.completion ? t('Passed') : t('Failed'), 'completion'),
    fact(t('Fit'), fit.ok === null ? t('Not judged') : fit.ok ? t('Fit clean') : t('Fit not clean'), 'fit'),
    h('span', { className: 'bt-dex-fits' }, row.fitItems.map(item => h('span', {
      key: item.key, className: 'bt-dex-fititem', 'data-ok': item.ok ? '' : 'no',
    }, item.ok ? h(CheckIcon) : h(CloseIcon), word(ITEM, item.key)))),
    fit.rework > 0 ? fact(t('Rework'), String(fit.rework), 'rework') : null,
    fit.corrections > 0 ? fact(t('Corrections'), String(fit.corrections), 'corrections') : null,
    fit.violations > 0 ? fact(t('Violations'), String(fit.violations), 'violations') : null,
    fit.overBudget === null ? null : fact(t('Over budget'), yesNo(fit.overBudget), 'over-budget'),
    fit.overTime === null ? null : fact(t('Over time'), yesNo(fit.overTime), 'over-time'),
    row.difficulty === null ? null : fact(t('Difficulty'), String(row.difficulty), 'difficulty'),
    row.blind ? fact(t('Blind'), t('Yes'), 'blind') : null,
    row.predict === undefined ? null : fact(t('Predicted'), t('{success}% success, {info}% known', { success: Math.round(row.predict.success * 100), info: Math.round(row.predict.info * 100) }), 'predict'),
    row.ref.type === '' && row.ref.id === '' ? null : fact(t('Reference'), `${row.ref.type} ${row.ref.id}`.trim(), 'ref'))
}

// The evidence behind a number: paged from dex-evidence, one record opens to its facts.
export function EvidenceList({ state, expanded, onToggle, onMore, onRetry }) {
  if (state.status === 'error') {
    return h('div', { className: 'bt-dex-evbox' },
      h('p', { className: 'bt-dex-none' }, t('Could not load the evidence.')),
      h('button', { type: 'button', className: 'bt-dex-btn soft', onClick: onRetry }, t('Retry')))
  }
  if (state.rows.length === 0) {
    return state.status === 'loading'
      ? h('p', { className: 'bt-dex-none' }, t('Loading'))
      : h('p', { className: 'bt-dex-none' }, t('No evidence in this dimension yet'))
  }
  return h('div', { className: 'bt-dex-evbox' },
    h('ul', { className: 'bt-dex-evidence' }, state.rows.map(row => h('li', { key: row.id, 'data-bad': row.completion === false ? '' : undefined },
      h('button', {
        type: 'button', className: 'bt-dex-evrow', 'aria-expanded': expanded === row.id,
        onClick: () => onToggle(expanded === row.id ? null : row.id),
      },
        h(CheckIcon),
        h('span', { className: 'bt-dex-evtext' }, row.source === null ? t('Evidence') : word(SOURCE, row.source)),
        h('span', { className: 'bt-dex-evfit' }, row.fit.ok === null ? '—' : row.fit.ok ? t('Fit clean') : t('Fit not clean')),
        h('time', null, when(row.at))),
      expanded === row.id ? h(EvidenceFacts, { row }) : null))),
    state.status === 'loading' ? h('p', { className: 'bt-dex-none' }, t('Loading')) : null,
    state.status === 'ready' && !state.done ? h('button', { type: 'button', className: 'bt-dex-btn soft', onClick: onMore }, t('Show more evidence')) : null)
}
