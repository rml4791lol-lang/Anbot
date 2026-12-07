// One session's star map: the map itself, the bar that says what the step under the playhead
// did, the list of every step, and the cards a star, a step or a turn opens. It opens on now and
// grows as the session's own events arrive; a replay can also walk it from the first turn.
// Mounted by itself it needs only its events (and a way to push more), a title and whether it is live.
import { createElement as h, useEffect, useMemo, useRef, useState } from 'react'
import { language, t } from './i18n.js'
import { ChevronDownIcon, ChevronRightIcon, CloseIcon, PauseIcon, ResumeIcon } from './icons.js'
import { KINDS, argsOf, clock, mapOf, ms, outcomeOf, outcomeOfStep, promptLabelOf, verbOf, whatOfStep, whyLabel, whyOf } from '../shared/star-model.js'
import { mergeEvents, traceOf } from '../shared/star-trace.js'
import { mountStarTree } from './star-view.js'

const HOW = [
  ['Left to right', 'is time. Read along the line in the middle: one dot is one step. The accent line is now, at the latest step; when the map is wider than the window it keeps now in sight and scrolls back.'],
  ['The request dot and its words', 'A request of yours, written above and under the trunk by turns. Click it for the turn card.'],
  ['Small bubble', 'Its own report at the end of a turn, written at that turn\'s end.'],
  ['Branches and stars', 'Where the step went. The colour is the kind: file, command, page, find. The name is what it did, such as Read text.js, Edit text.js, Run npm test. Stars that matter are brighter; hovering a star, or the step that went there, brightens its name too.'],
  ['Layers above and below', 'Above the trunk is what it looked up and arranged: Web, Find, Plan (a plan, a sub-agent, a question to you). Below is what it did: File, Command. The name at the left of each layer is its colour.'],
  ['Star shapes', 'Hollow: only read, not changed. Cross: failed. Red dot: some good, some bad. Accent ring: working.'],
  ['×2 and small dots beside a star', 'How many times it went; the dots are later returns.'],
  ['The line at the bottom', 'How much context each step carried, as a share of the window; the dashed line is the top of the scale.'],
  ['The bottom row', 'The step you are looking at, left to right: why, what, outcome. Hover any step to preview it here; click it for the step card; open Steps to walk them all.'],
]
const SPEEDS = [['slow', 'Slow'], ['normal', 'Normal'], ['fast', 'Fast']]
const STATE = { done: 'Done', working: 'Working', failed: 'Failed', mixed: 'Mixed', open: 'Working' }
const FLAG = { ok: 'Succeeded', bad: 'Failed', wait: 'Working', none: '' }
const MONO = new Set(['file', 'command', 'web'])
const hueVar = kind => `--bt-k-${kind === 'user' ? 'agent' : kind}`

const plural = (count, one, many) => t(count === 1 ? one : many, { count })
const head = (text, max) => { const value = String(text ?? '').trim(); return value.length > max ? `${value.slice(0, max - 1)}…` : value }
const fmtMs = value => (value === null ? '—' : value < 1000 ? t('{count} ms', { count: value }) : value < 60000 ? t('{count} s', { count: (value / 1000).toFixed(value < 10000 ? 1 : 0) }) : t('{minutes} min {seconds} s', { minutes: Math.floor(value / 60000), seconds: Math.round((value % 60000) / 1000) }))
const fmtTokens = count => Number(count ?? 0).toLocaleString()
function Chip({ star, onStar }) {
  return h('button', {
    type: 'button', className: 'bt-sm-chip', 'data-star': star.id, title: t('Open this place'),
    onClick: () => onStar(star.id),
  },
  h('i', { className: 'bt-sm-chip-dot', style: { '--hue': `var(${hueVar(star.kind)})` }, 'aria-hidden': true }),
  star.caption)
}

// The card a star opens: every visit, why it came, and the last result.
function StarCard({ star, onClose, onStep, onFrom }) {
  const first = star.visits[0].step
  const last = star.visits.at(-1).step
  const lastCall = star.visits.at(-1).call
  const tally = new Map()
  for (const visit of star.visits) tally.set(visit.did, (tally.get(visit.did) ?? 0) + 1)
  const mono = MONO.has(star.kind)
  const tallyText = [...tally].map(([did, count]) => t('{verb} {count} times', { verb: verbOf(did, t), count })).join(' · ')
  const carried = last.usage && last.contextWindow
  const visits = star.visits.map(visit => {
    const out = outcomeOf(visit.call, t)
    const why = whyOf(visit.step).text
    return h('li', { key: visit.step.gi },
      h('button', { type: 'button', className: 'bt-sm-visit', 'data-gi': visit.step.gi, title: t('Open this step'), onClick: () => onStep(visit.step.gi) },
        h('span', { className: 'bt-sm-visit-where' }, t('Turn {turn} · Step {step}', { turn: visit.step.turn.n, step: visit.step.n })),
        h('span', { className: 'bt-sm-visit-did' }, verbOf(visit.did, t)),
        h('span', { className: `bt-sm-visit-out ${out.tone}`, title: out.text }, out.text),
        h('span', { className: 'bt-sm-visit-ms' }, visit.call.done ? fmtMs(ms(visit.call.start, visit.call.end)) : t('Working')),
        h('i', { className: `bt-sm-flag ${out.tone}`, role: 'img', 'aria-label': t(FLAG[out.tone]) }),
        h('span', { className: why ? 'bt-sm-visit-why' : 'bt-sm-visit-why none', title: why || t('No reason given') }, why || t('No reason given'))))
  })
  const pages = star.pages.length > 1
    ? h('section', null,
      h('h4', null, t('Pages opened')),
      h('ul', { className: 'bt-sm-pages' }, star.pages.map(page => h('li', { key: page, className: 'bt-sm-mono' }, head(page, 96)))))
    : null
  return h('div', { className: 'bt-sm-side-in' },
    h('header', { className: 'bt-sm-side-head' },
      h('span', null, `${t(KINDS[star.kind].word)} · ${t(STATE[star.state] ?? 'Done')}`),
      h('button', { type: 'button', className: 'bt-sm-round', 'data-close': true, 'aria-label': t('Close'), title: t('Close'), onClick: onClose }, h(CloseIcon))),
    h('h2', { className: mono ? 'bt-sm-side-title bt-sm-mono' : 'bt-sm-side-title', title: star.title }, star.title),
    h('p', { className: 'bt-sm-side-meta' },
      star.dir ? h('span', { className: 'bt-sm-mono' }, star.dir, h('br')) : null,
      plural(star.visits.length, '{count} visit', '{count} visits'), ' · ', tallyText,
      h('br'),
      t('First {clock}', { clock: clock(first.start) }), ' · ', t('Latest {clock}', { clock: clock(last.start) }),
      carried ? h('span', null, h('br'), t('Latest visit carried about {tokens} tokens of context, {percent}% of the window', { tokens: fmtTokens(last.usage.input + last.usage.cacheRead), percent: Math.round((last.usage.input + last.usage.cacheRead) / last.contextWindow * 1000) / 10 })) : null),
    h('section', null,
      h('h4', null, t('Its visits and why')),
      h('ol', { className: 'bt-sm-visits' }, visits)),
    pages,
    h('section', null,
      h('h4', null, lastCall.isError ? t('Last result (failed)') : t('Last result')),
      h('pre', { className: `bt-sm-result${lastCall.isError ? ' bad' : ''}` }, head(lastCall.result || t('No text result'), 640))),
    h('div', { className: 'bt-sm-side-act' },
      h('button', { type: 'button', className: 'bt-sm-soft', 'data-from': last.gi, onClick: () => onFrom(last.gi) },
        h(ResumeIcon), h('span', null, t('From the latest visit'))))
  )
}

function StepCard({ step, last, onClose, onStar, onFrom, onNav }) {
  const why = whyOf(step).text
  const places = new Map()
  for (const call of step.calls) places.set(call.place.key, call.visit.star)
  const carried = step.usage ? step.usage.input + step.usage.cacheRead : null
  const mono = step.calls.length > 0 && step.calls.every(call => MONO.has(call.place.kind))
  const calls = step.calls.map(call => {
    const out = outcomeOf(call, t)
    return h('div', { className: 'bt-sm-call', key: call.callId },
      h('div', { className: 'bt-sm-call-head' },
        h('span', { className: 'bt-sm-mono' }, call.name),
        h('span', { className: `bt-sm-call-out ${out.tone}`, title: out.text }, out.text),
        h('span', { className: 'bt-sm-call-ms' }, `${call.done ? fmtMs(ms(call.start, call.end)) : t('Working')}${call.status ? ` · HTTP ${call.status}` : ''}`)),
      argsOf(call) ? h('pre', { className: 'bt-sm-args' }, argsOf(call)) : null,
      h('pre', { className: `bt-sm-result${call.isError ? ' bad' : ''}` }, head(call.result || t('No text result'), 900)))
  })
  const chips = [...places.values()].map(star => h(Chip, { key: star.id, star, onStar }))
  return h('div', { className: 'bt-sm-side-in' },
    h('header', { className: 'bt-sm-side-head' },
      h('span', null, t('Turn {turn} · Step {step} · {clock}', { turn: step.turn.n, step: step.n, clock: clock(step.start) })),
      h('button', { type: 'button', className: 'bt-sm-round', 'data-close': true, 'aria-label': t('Close'), title: t('Close'), onClick: onClose }, h(CloseIcon))),
    h('h2', { className: mono ? 'bt-sm-side-title bt-sm-mono' : 'bt-sm-side-title' }, whatOfStep(step, t)),
    h('p', { className: 'bt-sm-side-meta' },
      !step.done ? t('This step is still working') : t('This step took {duration}', { duration: fmtMs(ms(step.start, step.end)) }),
      carried ? ` · ${t('About {tokens} tokens of context', { tokens: fmtTokens(carried) })}` : ''),
    h('section', null,
      h('h4', null, t('Why it took this step')),
      why ? h('p', { className: 'bt-sm-think' }, head(why, 800)) : h('p', { className: 'bt-sm-none' }, !step.done ? t('It is still thinking, and has not written why.') : t('This step did not say why.'))),
    step.calls.length ? h('section', null, h('h4', null, t('What it did, what it got')), calls) : null,
    places.size ? h('section', null, h('h4', null, t('Places this step went')), h('div', { className: 'bt-sm-chips' }, chips)) : null,
    h('div', { className: 'bt-sm-side-act' },
      h('button', { type: 'button', className: 'bt-sm-soft', 'data-from': step.gi, onClick: () => onFrom(step.gi) }, h(ResumeIcon), h('span', null, t('From this step'))),
      h('button', { type: 'button', className: 'bt-sm-soft', 'data-nav': -1, disabled: step.gi === 0, onClick: () => onNav(-1) }, t('Previous')),
      h('button', { type: 'button', className: 'bt-sm-soft', 'data-nav': 1, disabled: last, onClick: () => onNav(1) }, t('Next')))
  )
}

function TurnCard({ turn, onClose, onStar, onFrom }) {
  const first = turn.steps[0]
  const places = new Map()
  for (const step of turn.steps) for (const call of step.calls) places.set(call.place.key, call.visit.star)
  const stars = [...places.values()]
  const written = stars.filter(star => star.kind === 'file' && star.written).length
  const failed = turn.steps.reduce((count, step) => count + step.calls.filter(call => call.isError).length, 0)
  const chips = stars.map(star => h(Chip, { key: star.id, star, onStar }))
  return h('div', { className: 'bt-sm-side-in' },
    h('header', { className: 'bt-sm-side-head' },
      h('span', null, t('Turn {n} · {clock}', { n: turn.n, clock: clock(turn.start) })),
      h('button', { type: 'button', className: 'bt-sm-round', 'data-close': true, 'aria-label': t('Close'), title: t('Close'), onClick: onClose }, h(CloseIcon))),
    h('h2', { className: 'bt-sm-side-title' }, promptLabelOf(turn, t)),
    h('p', { className: 'bt-sm-side-meta' },
      t('{steps} steps · {places} places', { steps: turn.steps.length, places: stars.length }),
      written ? ` · ${plural(written, '{count} file changed', '{count} files changed')}` : '',
      failed ? ` · ${plural(failed, '{count} failure', '{count} failures')}` : '',
      !turn.done ? ` · ${t('Still working')}` : ` · ${t('Took {duration}', { duration: fmtMs(ms(turn.start, turn.end)) })}`),
    h('section', null,
      h('h4', null, t('Its report')),
      turn.state === 'open' ? h('p', { className: 'bt-sm-none' }, t('Still working, no report yet')) : turn.report ? h('p', { className: 'bt-sm-think' }, head(turn.report, 800)) : h('p', { className: 'bt-sm-none' }, t('No report left'))),
    stars.length ? h('section', null, h('h4', null, t('Places this turn went')), h('div', { className: 'bt-sm-chips' }, chips)) : null,
    h('div', { className: 'bt-sm-side-act' },
      h('button', { type: 'button', className: 'bt-sm-soft', 'data-from': first.gi, onClick: () => onFrom(first.gi) }, h(ResumeIcon), h('span', null, t('From this turn'))))
  )
}

export function StarMap({ events = [], subscribe, title = '', live = false, onTrace, themeKey = '' }) {
  const [all, setAll] = useState(() => events)
  const [filter, setFilter] = useState('all')
  const [listOpen, setListOpen] = useState(false)
  const [howOpen, setHowOpen] = useState(false)
  const [speed, setSpeed] = useState('normal')
  const [selected, setSelected] = useState(null)
  const [preview, setPreview] = useState(null)
  const [headTurn, setHeadTurn] = useState(0)
  const [, bump] = useState(0)
  const mapRef = useRef(null)
  const listRef = useRef(null)
  const treeRef = useRef(null)
  const titleRef = useRef(title)
  titleRef.current = title
  const handlers = useRef({})

  useEffect(() => { setAll(previous => mergeEvents(previous, events)) }, [events])
  useEffect(() => {
    if (typeof subscribe !== 'function') return undefined
    const off = subscribe(push => {
      const batch = (Array.isArray(push) ? push : [push]).filter(event => event && event.type !== 'assistant/live-chunk')
      if (batch.length) setAll(previous => mergeEvents(previous, batch))
    })
    return typeof off === 'function' ? off : undefined
  }, [subscribe])

  const lang = language()
  const trace = useMemo(() => traceOf(all), [all])
  const model = useMemo(() => mapOf(trace, t), [trace, lang])
  useEffect(() => { onTrace?.(trace) }, [trace, onTrace])

  const steps = model.steps
  const latest = Math.max(0, steps.length - 1)
  const tree = treeRef.current
  const progress = tree ? tree.progress : steps.length
  const current = Math.min(latest, Math.max(0, Math.floor(progress)))
  const playing = tree ? tree.playing : false
  const shownStep = preview ?? (steps.length ? steps[current] : null)
  const open = model.trace.turns.at(-1)?.state === 'open'
  const visiblePlaces = filter === 'focus' ? model.stats.majors : model.stats.places

  handlers.current = {
    select: target => {
      if (!target) { setSelected(null); return }
      if (target.kind === 'star') setSelected({ kind: 'star', id: target.star.id })
      else if (target.kind === 'step') setSelected({ kind: 'step', id: target.step.gi })
      else setSelected({ kind: 'turn', id: target.turn.index })
    },
    hover: target => setPreview(target?.kind === 'step' ? target.step : null),
    step: () => bump(value => value + 1),
    seek: () => bump(value => value + 1),
    state: () => bump(value => value + 1),
  }

  useEffect(() => {
    if (!mapRef.current) return undefined
    const mounted = mountStarTree(mapRef.current, model, {
      t,
      title: () => titleRef.current,
      onSelect: target => handlers.current.select(target),
      onHover: target => handlers.current.hover(target),
      onStep: () => handlers.current.step(),
      onSeek: () => handlers.current.seek(),
      onState: () => handlers.current.state(),
    })
    treeRef.current = mounted
    return () => { mounted.destroy(); treeRef.current = null }
    // The map mounts once; later traces go through setModel below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => { treeRef.current?.setModel(model) }, [model])
  useEffect(() => {
    const mounted = treeRef.current
    if (!mounted) return
    mounted.setInset(listOpen ? () => (listRef.current?.offsetHeight ?? 0) + 8 : null)
  }, [listOpen, model])
  useEffect(() => { treeRef.current?.setFilter(filter) }, [filter])
  // The plugin repaints its theme by replacing the style sheet, which no attribute shows.
  useEffect(() => { treeRef.current?.refresh() }, [themeKey])
  useEffect(() => { treeRef.current?.setSpeed(speed) }, [speed])

  // The bar over the list names the turn whose steps are at the top of the scrolled list.
  const syncHead = () => {
    const box = listRef.current
    if (!box) return
    const top = box.querySelector('.bt-sm-groups')?.getBoundingClientRect().top ?? 0
    const groups = [...box.querySelectorAll('.bt-sm-group')]
    const found = groups.find(group => group.getBoundingClientRect().bottom > top + 1)
    setHeadTurn(found ? Number(found.dataset.turn ?? 0) : Math.max(0, model.trace.turns.length - 1))
  }
  const close = () => {
    const mounted = treeRef.current
    if (mounted) mounted.select(null)
    else setSelected(null)
  }
  const openStep = gi => {
    const mounted = treeRef.current
    // A step not reached by the playhead cannot be chosen; the map enforces it too.
    if (gi > Math.floor(mounted ? mounted.progress : steps.length)) return
    setSelected({ kind: 'step', id: gi })
    mounted?.select({ type: 'step', id: gi })
  }
  const openStar = id => {
    const mounted = treeRef.current
    if (filter === 'focus' && !model.stars.find(star => star.id === id)?.major) {
      mounted?.setFilter('all')
      setFilter('all')
    }
    if (mounted) mounted.select({ type: 'star', id })
    else setSelected({ kind: 'star', id })
  }
  const from = gi => { setSelected(null); treeRef.current?.select(null); treeRef.current?.seek(gi); treeRef.current?.play() }
  const nav = delta => { if (selected?.kind === 'step') openStep(Math.max(0, Math.min(latest, selected.id + delta))) }
  const starOf = id => model.stars.find(star => star.id === id)
  const stepOf = id => steps[id]
  const turnOf = id => model.trace.turns[id]
  const selectedCard = selected?.kind === 'star' ? starOf(selected.id) : selected?.kind === 'step' ? stepOf(selected.id) : selected?.kind === 'turn' ? turnOf(selected.id) : null
  const selectedTurn = selected?.kind === 'turn' ? turnOf(selected.id) : null

  // Space pauses or continues a replay, as it does in the prototype; Escape closes what is on top.
  useEffect(() => {
    const onKey = event => {
      if (event.key === 'Escape') {
        if (howOpen) { setHowOpen(false); return }
        if (selected) { setSelected(null); return }
        return
      }
      if (event.code === 'Space' && !event.target?.closest?.('button, a, input, textarea, [contenteditable]')) {
        event.preventDefault()
        const mounted = treeRef.current
        if (!mounted) return
        if (mounted.playing) mounted.pause()
        else mounted.play()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [howOpen, selected])

  useEffect(() => {
    if (!howOpen) return undefined
    const onDown = event => {
      if (!event.target?.closest?.('.bt-sm-how') && !event.target?.closest?.('.bt-sm-help')) setHowOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [howOpen])

  const seeks = p => { treeRef.current?.seek(p) ; bump(value => value + 1) }
  const togglePlay = () => {
    const mounted = treeRef.current
    if (!mounted) return
    if (mounted.playing) mounted.pause()
    else mounted.play()
    bump(value => value + 1)
  }

  useEffect(() => {
    if (!listOpen) return undefined
    const frame = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(syncHead) : setTimeout(syncHead, 0)
    return () => {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame)
      else clearTimeout(frame)
    }
  }, [listOpen, model])

  const summary = steps.length
    ? [
      plural(model.stats.turns, '{count} turn', '{count} turns'),
      plural(model.stats.steps, '{count} step', '{count} steps'),
      model.stats.places ? plural(model.stats.places, '{count} place', '{count} places') : '',
      model.stats.filesWritten ? plural(model.stats.filesWritten, '{count} file changed', '{count} files changed') : '',
      model.stats.failed ? plural(model.stats.failed, '{count} failure', '{count} failures') : '',
      open ? t('Still working') : '',
    ].filter(Boolean).join(' · ')
    : (live ? t('Waiting for this session to start') : t('This session left no steps'))
  const mode = live
    ? (open ? t('Live') : steps.length ? t('Live · ended') : t('Live · waiting'))
    : (playing || progress < steps.length ? t('Replay') : t('Now'))
  const where = shownStep ? t('Turn {turn} · Step {step} · {clock}', { turn: shownStep.turn.n, step: shownStep.n, clock: clock(shownStep.start) }) : ''
  const out = shownStep ? outcomeOfStep(shownStep, t) : null
  const playLabel = playing ? t('Pause') : progress < steps.length ? t('Continue') : t('Replay from the start')

  return h('div', { className: 'bt-sm', 'data-places': visiblePlaces },
    h('header', { className: 'bt-sm-head' },
      h('div', { className: 'bt-sm-head-text' },
        h('h1', { className: 'bt-sm-title' }, t('What it did')),
        h('p', { className: 'bt-sm-sum' }, summary)),
      h('div', { className: 'bt-sm-ctl' },
        h('button', { type: 'button', className: 'bt-sm-soft bt-sm-play', onClick: togglePlay },
          playing ? h(PauseIcon) : h(ResumeIcon), h('span', null, playLabel)),
        h('div', { className: 'bt-sm-seg', role: 'group', 'aria-label': t('Replay speed') },
          SPEEDS.map(([id, label]) => h('button', { key: id, type: 'button', 'data-speed': id, 'aria-pressed': String(speed === id), onClick: () => setSpeed(id) }, t(label)))),
        h('button', { type: 'button', className: 'bt-sm-soft', 'data-skip': true, onClick: () => seeks(steps.length) }, h(ChevronRightIcon), h('span', null, t('To now'))),
        h('div', { className: 'bt-sm-seg', role: 'group', 'aria-label': t('How many stars to draw') },
          h('button', { type: 'button', 'data-filter': 'all', 'aria-pressed': String(filter === 'all'), onClick: () => setFilter('all') }, t('All') ),
          h('button', { type: 'button', 'data-filter': 'focus', 'aria-pressed': String(filter === 'focus'), onClick: () => setFilter('focus') }, t('Key steps only'))),
        h('button', { type: 'button', className: 'bt-sm-round bt-sm-help', 'aria-label': t('How to read this map'), 'aria-expanded': String(howOpen), title: t('How to read this map'), onClick: () => setHowOpen(value => !value) }, h('svg', { width: 16, height: 16, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', 'aria-hidden': true }, h('circle', { cx: 10, cy: 10, r: 7.2 }), h('path', { d: 'M7.9 7.8a2.2 2.2 0 1 1 3.1 2c-.7.4-1 .8-1 1.6M10 14.2v.1' }))))
    ),
    h('main', { className: 'bt-sm-body', 'data-side': selected ? 'open' : 'closed' },
      h('div', { className: 'bt-sm-map', ref: mapRef, role: 'region', 'aria-label': t('Star map') }),
      !steps.length ? h('p', { className: 'bt-sm-empty' }, live ? t('Waiting for this session to start') : t('This session left no steps')) : null,
      h('section', { id: 'bt-sm-list', className: 'bt-sm-list', ref: listRef, hidden: !listOpen, 'aria-label': t('Steps: why, what, outcome') },
        h('div', { className: 'bt-sm-row-head' }, h('b', null, t('Turn {n}', { n: model.trace.turns[headTurn]?.n ?? 1 }), ' · '), h('span', null, head(model.trace.turns[headTurn] === undefined ? '' : promptLabelOf(model.trace.turns[headTurn], t), 70))),
        h('ol', { className: 'bt-sm-groups', onScroll: syncHead }, model.trace.turns.map(turn => h('li', { className: 'bt-sm-group', key: turn.index, 'data-turn': turn.index },
          h('div', { className: 'bt-sm-row-turn' }, h('b', null, t('Turn {n}', { n: turn.n })), h('span', null, head(promptLabelOf(turn, t), 70))),
          h('ol', { className: 'bt-sm-rows' }, turn.steps.map(step => {
            const rowOut = outcomeOfStep(step, t)
            const why = whyOf(step).text
            return h('li', { key: step.n },
              h('button', { type: 'button', className: current === step.gi ? 'bt-sm-row now' : 'bt-sm-row', 'data-gi': step.gi, title: t('Open this step'), onClick: () => openStep(step.gi) },
                h('span', { className: 'bt-sm-row-n' }, `${turn.n}.${step.n}`),
                h('span', { className: why ? 'bt-sm-row-why' : 'bt-sm-row-why none', title: why || whyLabel(step, t) }, whyLabel(step, t)),
                h('span', { className: 'bt-sm-row-what', title: whatOfStep(step, t) }, whatOfStep(step, t)),
                h('span', { className: `bt-sm-row-out ${rowOut.tone}`, title: rowOut.text }, rowOut.text),
                h('i', { className: `bt-sm-flag ${rowOut.tone}`, role: 'img', 'aria-label': t(FLAG[rowOut.tone]) })))
          })))),
        h('span', { className: 'bt-sm-sr', role: 'status' }, t('Changed the star map')))
      ),
      h('aside', { className: 'bt-sm-side', hidden: !selected, 'aria-label': t('Details') },
        selected?.kind === 'star' && selectedCard ? h(StarCard, { star: selectedCard, onClose: close, onStep: openStep, onFrom: from }) : null,
        selected?.kind === 'step' && selectedCard ? h(StepCard, { step: selectedCard, last: selectedCard.gi === latest, onClose: close, onStar: openStar, onFrom: from, onNav: nav }) : null,
        selected?.kind === 'turn' && selectedTurn ? h(TurnCard, { turn: selectedTurn, onClose: close, onStar: openStar, onFrom: from }) : null),
      h('section', { className: 'bt-sm-how', hidden: !howOpen, 'aria-label': t('How to read this map') },
        h('table', null, h('tbody', null, HOW.map(([term, meaning]) => h('tr', { key: term }, h('th', { scope: 'row' }, t(term)), h('td', null, t(meaning))))))
      )
    ),
    h('footer', { className: 'bt-sm-bar' },
      h('button', { type: 'button', className: 'bt-sm-bar-now', 'data-now': true, title: t('Open this step'), onClick: () => (shownStep ? openStep(shownStep.gi) : close()) },
        h('span', { className: 'bt-sm-where' },
          h('i', { className: 'bt-sm-live', 'aria-hidden': true, 'data-on': String(live && open) }),
          h('b', null, mode),
          h('span', null, where)),
        h('span', { className: 'bt-sm-cell' }, h('i', null, t('Why')), h('b', { className: shownStep && !whyOf(shownStep).text ? 'none' : '' }, shownStep ? whyLabel(shownStep, t) : '—')),
        h('span', { className: 'bt-sm-cell' }, h('i', null, t('What')), h('b', { className: shownStep ? '' : 'none' }, shownStep ? whatOfStep(shownStep, t) : '—')),
        h('span', { className: 'bt-sm-cell' }, h('i', null, t('Outcome')), h('b', { className: out?.tone === 'bad' ? 'bad' : out ? '' : 'none' }, out?.text ?? '—'))),
      h('button', { type: 'button', className: 'bt-sm-soft bt-sm-rows-toggle', 'aria-expanded': String(listOpen), 'aria-controls': 'bt-sm-list', onClick: () => setListOpen(value => !value) }, h(ChevronDownIcon), h('span', null, t('Steps · {count} steps', { count: model.stats.steps }))))
  )
}
