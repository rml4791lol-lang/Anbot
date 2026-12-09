// The dex page: a DSH main panel that fills the main area while the left column stays
// where it is. Left: every Bot as a card or a roster row. Right: the chosen Bot's record
// (dex-specimen.js). The page reads the four dex endpoints only (dex-list, dex-detail,
// dex-evidence, dex-remark); it never computes a grade or writes evidence. The rules are in
// docs/plans/2026-12-03-evolution-and-grades.md §6.
import { createElement as h, useEffect, useMemo, useRef, useState } from 'react'
import { call } from '../../../client/api.js'
import { ChevronRightIcon, SearchIcon } from '../../../client/icons.js'
import { t } from '../../../client/i18n.js'
import { FALLBACK_SIDEBAR_WIDTH, frameLayout } from '../../../client/frame-layout.js'
import { DEX_GRADES, detailOf, entriesOf, evidenceRowsOf, filterRows, gradeCounts, sortRoster } from './dex-model.js'
import { Face, Tag, statusWord } from './dex-parts.js'
import { SPECIMEN_CSS, Specimen } from './dex-specimen.js'

// The wall: one card per Bot. Selection shows in the detail column only; hover lifts
// the card with its background and shadow, adding no ring or frame.
function Wall({ rows, selected, onOpen }) {
  return h('div', { className: 'bt-dex-grid' }, rows.map(entry => {
    const working = entry.status === 'working'
    return h('button', {
      key: entry.id, type: 'button', className: 'bt-dex-card', 'aria-pressed': selected === entry.id,
      'aria-label': `${entry.name}, ${t('Grade {grade}', { grade: entry.grade.letter })}`, onClick: () => onOpen(entry.id),
    },
      h('span', { className: 'bt-dex-fig' },
        h(Face, { entry, size: 96, state: working ? 'working' : 'idle' }),
        h('span', { className: 'bt-dex-stamp', 'data-g': entry.grade.letter, 'aria-hidden': true }, entry.grade.letter),
        h('span', { className: 'bt-dex-live', 'data-state': working ? 'working' : 'idle', title: statusWord(working) })),
      h('b', { className: 'bt-dex-name' }, entry.name))
  }))
}

// The dense layout: one row per Bot, sortable by grade and by evidence.
function Roster({ rows, selected, onOpen, sort, onSort }) {
  const sorted = sortRoster(rows, sort)
  const sortButton = (field, label) => h('button', {
    type: 'button', className: 'bt-dex-sort', 'aria-sort': sort[field] === 'desc' ? 'descending' : 'ascending', onClick: () => onSort(field),
  }, label, h(ChevronRightIcon))
  return h('table', { className: 'bt-dex-table' },
    h('thead', null, h('tr', null,
      h('th', null, t('No.')), h('th', null, t('Bot')), h('th', null, sortButton('grade', t('Grade'))),
      h('th', null, t('Tags')), h('th', null, t('Status')), h('th', { className: 'num' }, sortButton('evidence', t('Evidence'))))),
    h('tbody', null, sorted.map(entry => h('tr', {
      key: entry.id, tabIndex: 0, className: 'bt-dex-row', 'aria-current': selected === entry.id ? 'true' : undefined,
      onClick: () => onOpen(entry.id),
      onKeyDown: event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onOpen(entry.id) } },
    },
      h('td', null, h('span', { className: 'bt-dex-no' }, `№${String(entry.no).padStart(3, '0')}`)),
      h('td', null, h('span', { className: 'bt-dex-cellbot' }, h(Face, { entry, size: 30 }),
        h('span', { className: 'bt-dex-who' }, h('b', null, entry.name)))),
      h('td', null, h('span', { className: 'bt-dex-cellgrade' }, h('span', { className: 'bt-dex-letter', 'data-g': entry.grade.letter }, entry.grade.letter))),
      h('td', null, h('span', { className: 'bt-dex-tags' }, entry.tags.filter(tag => tag.kind !== 'remark').slice(0, 2).map((tag, index) => h(Tag, { key: `${tag.kind}-${String(index)}`, tag })))),
      h('td', null, h('span', { className: 'bt-dex-status', 'data-state': entry.status }, h('i', { 'aria-hidden': true }), statusWord(entry.status === 'working'))),
      h('td', { className: 'num' }, entry.evidence)))))
}

// The page is also mounted outside the plugin's slot in tests, where the hooks the host
// injects are absent; an absent hook is still a hook, so each one has a quiet stand-in.
const useDefaultPref = () => 'open'
const useDefaultFrame = () => ({ viewport: typeof window === 'undefined' ? 0 : window.innerWidth, sidebarWidth: FALLBACK_SIDEBAR_WIDTH })
const useDefaultDrawer = () => false
const useDefaultRoster = () => null

const EMPTY_FILTER = { grade: 'all', shiny: false, evolvable: false, q: '' }
// The host's default page; a shorter answer is the last page.
const EVIDENCE_PAGE_SIZE = 20
const isEverything = filter => filter.grade === 'all' && !filter.shiny && !filter.evolvable && filter.q.trim() === ''

export function DexView({ useSidebarPref = useDefaultPref, useFrame = useDefaultFrame, useUi = useDefaultDrawer, useRoster = useDefaultRoster, actions = {} }) {
  const pref = useSidebarPref(value => value)
  const frame = useFrame(value => value)
  const drawer = useUi(value => value.leftDrawer === true)
  // The roster is the dex's source for who built a Bot and what it built (`createdBy`);
  // the dex endpoints do not carry it.
  const roster = useRoster(value => value) ?? null
  const column = frameLayout({ viewport: frame.viewport, sidebarWidth: frame.sidebarWidth, pref, drawer, panel: null }).left
  const [filter, setFilter] = useState(EMPTY_FILTER)
  const [allRows, setAllRows] = useState([])
  const [rows, setRows] = useState([])
  const [listStatus, setListStatus] = useState('loading')
  const [listNonce, setListNonce] = useState(0)
  const [selected, setSelected] = useState(null)
  const [layout, setLayout] = useState('cards')
  const [sort, setSort] = useState({ grade: 'desc', evidence: 'desc' })
  const [detail, setDetail] = useState(null)
  const [detailStatus, setDetailStatus] = useState('idle')
  const [detailNonce, setDetailNonce] = useState(0)
  const [openDim, setOpenDim] = useState(null)
  const [expandedEvidence, setExpandedEvidence] = useState(null)
  const [evidence, setEvidence] = useState({ rows: [], page: 0, status: 'idle', done: false })
  const [remarkFailed, setRemarkFailed] = useState(false)
  const listSeq = useRef(0)
  const evidenceSeq = useRef(0)
  const detailCache = useRef(new Map())

  // dex-list takes the host's filter: grade, evolvable and the search text (names and
  // remarks). The page narrows grade, shiny and evolvable again locally, so a host that
  // ignores one of them still shows an honest list.
  useEffect(() => {
    const seq = ++listSeq.current
    setListStatus('loading')
    call('dex-list', {
      ...(filter.grade === 'all' ? {} : { grade: filter.grade }),
      evolvable: filter.evolvable,
      search: filter.q.trim(),
    })
      .then(value => {
        if (seq !== listSeq.current) return
        const entries = entriesOf(value)
        if (isEverything(filter)) setAllRows(entries)
        setRows(entries)
        setListStatus('ready')
      })
      .catch(error => {
        if (seq !== listSeq.current) return
        setListStatus('error')
        actions.reportError?.(error, 'dex-list')
      })
  }, [filter.grade, filter.shiny, filter.evolvable, filter.q, listNonce])

  const visible = useMemo(() => filterRows(rows, filter), [rows, filter.grade, filter.shiny, filter.evolvable])
  const counts = useMemo(() => gradeCounts(allRows), [allRows])
  // A filter that hides the chosen Bot shows the first one it leaves, without moving the choice.
  const currentId = visible.some(row => row.id === selected) ? selected : (visible[0]?.id ?? null)

  useEffect(() => {
    if (currentId === null) {
      setDetail(null)
      setDetailStatus('idle')
      return undefined
    }
    const cached = detailCache.current.get(currentId)
    setDetail(cached ?? null)
    setDetailStatus(cached === undefined ? 'loading' : 'ready')
    let live = true
    call('dex-detail', { id: currentId })
      .then(value => {
        if (!live) return
        const next = detailOf(value)
        detailCache.current.set(currentId, next)
        setDetail(current => (current?.id === next.id || current === null ? next : current))
        setDetailStatus('ready')
      })
      .catch(error => {
        if (!live) return
        setDetailStatus('error')
        actions.reportError?.(error, 'dex-detail')
      })
    return () => { live = false }
  }, [currentId, detailNonce])

  useEffect(() => {
    evidenceSeq.current += 1
    setOpenDim(null)
    setExpandedEvidence(null)
    setEvidence({ rows: [], page: 0, status: 'idle', done: false })
    setRemarkFailed(false)
  }, [currentId])

  const loadEvidence = async page => {
    if (currentId === null) return
    const seq = ++evidenceSeq.current
    const id = currentId
    setEvidence(state => ({ ...state, status: 'loading', page }))
    try {
      const value = await call('dex-evidence', { id, page, pageSize: EVIDENCE_PAGE_SIZE })
      if (seq !== evidenceSeq.current) return
      const next = evidenceRowsOf(value)
      setEvidence(state => ({
        rows: page === 0 ? next : [...state.rows, ...next],
        page, status: 'ready', done: next.length < EVIDENCE_PAGE_SIZE,
      }))
    } catch (error) {
      if (seq !== evidenceSeq.current) return
      setEvidence(state => ({ ...state, status: 'error' }))
      actions.reportError?.(error, 'dex-evidence')
    }
  }

  const toggleDim = key => {
    const opening = openDim !== key
    setOpenDim(opening ? key : null)
    if (opening && evidence.status === 'idle') loadEvidence(0)
  }

  const updateDetail = next => {
    detailCache.current.set(next.id, next)
    setDetail(current => (current?.id === next.id ? next : current))
  }

  const saveRemark = async text => {
    if (detail === null) return
    const before = detail.remark
    const id = detail.id
    setRemarkFailed(false)
    updateDetail({ ...detail, remark: text })
    try {
      await call('dex-remark', { id, text })
    } catch (error) {
      const cached = detailCache.current.get(id)
      if (cached !== undefined) updateDetail({ ...cached, remark: before })
      setRemarkFailed(true)
      actions.reportError?.(error, 'dex-remark')
    }
  }

  const clear = () => setFilter(EMPTY_FILTER)
  const toggleSort = field => setSort(state => ({ ...state, [field]: state[field] === 'desc' ? 'asc' : 'desc' }))
  return h('div', {
    className: 'bt-dex', role: 'region', 'aria-label': t('Dex'),
    'data-leading-clearance': column === 'open' ? undefined : '',
  },
    h('header', { className: 'bt-dex-head' },
      h('h2', null, t('Dex')), listStatus === 'ready' ? h('span', { className: 'bt-dex-count' }, t('{count} Bots', { count: allRows.length })) : null,
      h('label', { className: 'bt-dex-search' }, h(SearchIcon),
        h('input', { type: 'search', value: filter.q, placeholder: t('Find a name, title or tag'), 'aria-label': t('Find a name, title or tag'), onChange: event => setFilter(state => ({ ...state, q: event.target.value })) })),
      h('div', { className: 'bt-dex-layouts', role: 'group', 'aria-label': t('Layout') },
        h('button', { type: 'button', 'aria-pressed': layout === 'cards', onClick: () => setLayout('cards') }, t('Cards')),
        h('button', { type: 'button', 'aria-pressed': layout === 'roster', onClick: () => setLayout('roster') }, t('Roster')))),
    h('div', { className: 'bt-dex-chips', role: 'group', 'aria-label': t('Filters') },
      h('button', { type: 'button', className: 'bt-dex-chip', 'aria-pressed': filter.grade === 'all', onClick: () => setFilter(state => ({ ...state, grade: 'all' })) }, t('All grades')),
      DEX_GRADES.map((letter, index) => h('button', {
        key: letter, type: 'button', className: 'bt-dex-chip', 'aria-pressed': filter.grade === letter,
        onClick: () => setFilter(state => ({ ...state, grade: state.grade === letter ? 'all' : letter })),
        title: t('{count} Bots', { count: counts[index] }),
      }, letter)),
      h('span', { className: 'bt-dex-sep', 'aria-hidden': true }),
      h('button', { type: 'button', className: 'bt-dex-chip', 'aria-pressed': filter.shiny, onClick: () => setFilter(state => ({ ...state, shiny: !state.shiny })) }, t('Shiny only')),
      h('button', { type: 'button', className: 'bt-dex-chip', 'aria-pressed': filter.evolvable, onClick: () => setFilter(state => ({ ...state, evolvable: !state.evolvable })) }, t('Can evolve'))),
    h('div', { className: 'bt-dex-stage' },
      h('div', { className: 'bt-dex-list' }, listStatus === 'error'
        ? h('div', { className: 'bt-dex-emptybox' }, h('b', null, t('Could not load the dex.')),
          h('button', { type: 'button', className: 'bt-dex-btn soft', onClick: () => setListNonce(value => value + 1) }, t('Retry')))
        : listStatus === 'loading' && visible.length === 0
          ? h('div', { className: 'bt-dex-emptybox' }, h('p', null, t('Loading')))
          : visible.length === 0
            ? h('div', { className: 'bt-dex-emptybox' }, h(SearchIcon), h('b', null, t('No Bot matches')), h('p', null, t('Change a filter, or clear them all.')),
              h('button', { type: 'button', className: 'bt-dex-btn soft', onClick: clear }, t('Clear filters')))
            : layout === 'cards'
              ? h(Wall, { rows: visible, selected: currentId, onOpen: setSelected })
              : h(Roster, { rows: visible, selected: currentId, onOpen: setSelected, sort, onSort: toggleSort })),
      currentId === null ? null : detailStatus === 'error'
        ? h('aside', { className: 'bt-dex-specimen', 'aria-label': t('Bot details') },
          h('div', { className: 'bt-dex-emptybox' }, h('b', null, t('Could not load this Bot.')),
            h('button', { type: 'button', className: 'bt-dex-btn soft', onClick: () => setDetailNonce(value => value + 1) }, t('Retry'))))
        : detail === null
          ? h('aside', { className: 'bt-dex-specimen', 'aria-label': t('Bot details') },
            h('div', { className: 'bt-dex-emptybox' }, h('p', null, t('Loading'))))
          : h(Specimen, {
            entry: detail, roster, evidence, openDim, onDim: toggleDim, expanded: expandedEvidence,
            onEvidenceToggle: setExpandedEvidence, onEvidenceMore: () => loadEvidence(evidence.page + 1),
            onEvidenceRetry: () => loadEvidence(evidence.page),
            onRemark: saveRemark, remarkFailed,
          })))
}

// The page and list first, then the detail column (dex-specimen.js), then the rules that
// adapt both to the page's own width: they must come after what they override.
export const DEX_CSS = `
.bt-dex{display:flex;flex-direction:column;height:100%;min-height:0;min-width:0;container-type:inline-size;container-name:bt-dex;padding:calc(16px + var(--dsh-frame-top-clearance,0px)) 46px 0 22px;color:var(--bt-ink)}
/* The shell's leading seat only covers the page when our column is the rail or hidden. */
.bt-dex[data-leading-clearance]{padding-left:calc(22px + var(--dsh-frame-leading-clearance,0px))}
.bt-dex-head{flex:none;display:flex;align-items:center;gap:10px;min-height:34px}
.bt-dex-head h2{margin:0;font-size:20px;line-height:24px;font-weight:600;letter-spacing:-.01em}
.bt-dex-count{color:var(--bt-ink-3);font-size:12px;line-height:16px;font-variant-numeric:tabular-nums}
.bt-dex-search{margin-left:auto;flex:none;width:240px;height:30px;padding:0 10px;display:flex;align-items:center;gap:6px;border-radius:10px;background:var(--bt-card);box-shadow:inset 0 0 0 .5px var(--bt-line-2);color:var(--bt-ink-3)}
.bt-dex-search svg{flex:none;width:14px;height:14px}
.bt-dex-search input{flex:1;min-width:0;border:0;background:transparent;color:var(--bt-ink);font:inherit;font-size:12px;outline:none}
.bt-dex-search input::placeholder{color:var(--bt-ink-3)}
.bt-dex-search:focus-within,.bt-dex-layouts button:focus-visible,.bt-dex-btn:focus-visible,.bt-dex-card:focus-visible,.bt-dex-row:focus-visible,.bt-dex-dimbutton:focus-visible,.bt-dex-chip:focus-visible,.bt-dex-evrow:focus-visible{outline:2px solid var(--bt-accent);outline-offset:-2px}
.bt-dex-layouts{flex:none;display:flex;padding:2px;border-radius:10px;background:var(--bt-hover)}
.bt-dex-layouts button{height:26px;padding:0 10px;border:0;border-radius:8px;background:transparent;color:var(--bt-ink-3);font:inherit;font-size:12px;cursor:pointer;transition:background-color .12s ease,color .12s ease}
.bt-dex-layouts button:hover{color:var(--bt-ink)}
.bt-dex-layouts button[aria-pressed=true]{background:var(--bt-main);color:var(--bt-ink);box-shadow:inset 0 0 0 .5px var(--bt-line-2)}
.bt-dex-chips{flex:none;display:flex;align-items:center;gap:2px;flex-wrap:wrap;padding:10px 0 4px}
.bt-dex-chip{height:28px;padding:0 10px;border:0;border-radius:999px;background:transparent;color:var(--bt-ink-3);font:inherit;font-size:12px;cursor:pointer;transition:background-color .12s ease,color .12s ease}
.bt-dex-chip:hover{background:var(--bt-hover);color:var(--bt-ink)}
.bt-dex-chip[aria-pressed=true]{background:var(--bt-active);color:var(--bt-ink)}
.bt-dex-sep{width:1px;height:16px;margin:0 6px;background:var(--bt-line-2)}
.bt-dex-stage{flex:1;min-height:0;display:grid;grid-template-columns:minmax(0,1fr) 320px;gap:0 22px;padding-top:10px}
.bt-dex-list{min-width:0;min-height:0;overflow:auto;scrollbar-width:thin;padding:2px 4px 24px 2px}
.bt-dex-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(146px,1fr));gap:12px}
.bt-dex-card{position:relative;display:flex;flex-direction:column;align-items:center;gap:1px;min-width:0;padding:6px 10px 12px;border:0;border-radius:16px;background:var(--bt-card);color:var(--bt-ink);text-align:center;cursor:pointer;box-shadow:inset 0 0 0 .5px var(--bt-line);transition:box-shadow .14s ease,transform .2s cubic-bezier(.2,0,0,1),background-color .14s ease}
.bt-dex-card:hover{background:color-mix(in srgb,var(--bt-hover) 55%,var(--bt-card));box-shadow:inset 0 0 0 .5px var(--bt-line),0 12px 24px -18px rgba(0,0,0,.5);transform:translateY(-2px)}
.bt-dex-fig{position:relative;display:grid;place-items:center;width:100%;height:128px;margin-bottom:6px}
.bt-dex-fig::before{content:"";position:absolute;left:50%;bottom:14px;width:116px;height:96px;transform:translateX(-50%);border-radius:50%;background:radial-gradient(closest-side,color-mix(in srgb,var(--bt-ink) 9%,transparent),transparent);transition:opacity .2s ease}
.bt-dex-card:hover .bt-dex-fig::before{opacity:.55}
.bt-dex-fig .bt-dex-face{position:relative;z-index:1}
.bt-dex-face{position:relative;display:inline-block;flex:none;line-height:0;border-radius:50%}
.bt-dex-face>img{width:100%;height:100%;display:block;border-radius:50%;object-fit:contain}
.bt-dex-stamp{position:absolute;top:0;right:2px;z-index:2;display:grid;place-items:center;width:24px;height:24px;border-radius:50%;border:1.5px solid var(--bt-ink);background:var(--bt-card);color:var(--bt-ink);font-size:11px;line-height:1;font-weight:600;font-variant-numeric:tabular-nums}
.bt-dex-stamp[data-g=E],.bt-dex-stamp[data-g=D],.bt-dex-stamp[data-g=C]{border-color:var(--bt-ink-3);color:var(--bt-ink-2)}
.bt-dex-stamp[data-g=F]{border-style:dashed;border-color:var(--bt-line-2);color:var(--bt-ink-3)}
.bt-dex-stamp[data-g=A]{box-shadow:0 0 0 3px color-mix(in srgb,var(--bt-accent) 16%,transparent)}
.bt-dex-live{position:absolute;left:6px;bottom:14px;z-index:2;width:7px;height:7px;border-radius:50%;background:var(--bt-line-2)}
.bt-dex-live[data-state=working]{background:var(--bt-green);box-shadow:0 0 0 3px color-mix(in srgb,var(--bt-green) 22%,transparent)}
.bt-dex-name{max-width:100%;font-size:13px;line-height:18px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bt-dex-emptybox{display:flex;flex-direction:column;align-items:center;gap:6px;padding:64px 0;color:var(--bt-ink-3);text-align:center}
.bt-dex-emptybox svg{width:24px;height:24px}
.bt-dex-emptybox b{color:var(--bt-ink);font-size:13px}
.bt-dex-emptybox p{margin:0;font-size:11px}
.bt-dex-table{width:100%;border-collapse:collapse;font-size:12px}
.bt-dex-table th{padding:8px;text-align:left;color:var(--bt-ink-3);font-size:10px;font-weight:500;line-height:14px;white-space:nowrap;border-bottom:1px solid var(--bt-line)}
.bt-dex-table th.num,.bt-dex-table td.num{text-align:right;font-variant-numeric:tabular-nums}
.bt-dex-sort{display:inline-flex;align-items:center;gap:2px;border:0;background:transparent;color:inherit;font:inherit;cursor:pointer}
.bt-dex-sort svg{width:10px;height:10px;transform:rotate(90deg)}
.bt-dex-sort[aria-sort=descending] svg{transform:rotate(-90deg)}
.bt-dex-row{cursor:pointer;transition:background-color .12s ease}
.bt-dex-row:hover{background:var(--bt-hover)}
.bt-dex-row td{padding:8px;border-bottom:1px solid var(--bt-line);vertical-align:middle}
.bt-dex-no{color:var(--bt-ink-3);font-size:10px;font-variant-numeric:tabular-nums;letter-spacing:.04em}
.bt-dex-cellbot{display:inline-flex;align-items:center;gap:8px;min-width:0}
.bt-dex-who{display:flex;flex-direction:column;min-width:0}
.bt-dex-who b{font-weight:500;white-space:nowrap}
.bt-dex-letter{display:inline-grid;place-items:center;width:22px;height:22px;border-radius:50%;border:1.5px solid var(--bt-ink);font-size:11px;font-weight:600;font-variant-numeric:tabular-nums}
.bt-dex-letter[data-g=E],.bt-dex-letter[data-g=D],.bt-dex-letter[data-g=C]{border-color:var(--bt-ink-3);color:var(--bt-ink-2)}
.bt-dex-letter[data-g=F]{border-style:dashed;border-color:var(--bt-line-2);color:var(--bt-ink-3)}
.bt-dex-status{display:inline-flex;align-items:center;gap:5px;color:var(--bt-ink-3);font-size:11px;white-space:nowrap}
.bt-dex-status i{width:5px;height:5px;border-radius:50%;background:var(--bt-line-2)}
.bt-dex-status[data-state=working]{color:var(--bt-green)}
.bt-dex-status[data-state=working] i{background:var(--bt-green)}
.bt-dex-tags{display:flex;flex-wrap:wrap;gap:4px;min-width:0}
.bt-dex-tag{display:inline-flex;align-items:center;gap:3px;max-width:100%;height:18px;padding:0 6px;border-radius:6px;background:var(--bt-tag-bg);color:var(--bt-tag-ink);font-size:10px;line-height:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bt-dex-tag svg{flex:none;width:10px;height:10px}
.bt-dex-tag.earned{background:color-mix(in srgb,var(--bt-accent) 10%,transparent);color:var(--bt-accent)}
.bt-dex-tag.remark{color:var(--bt-ink-2);font-style:italic}
.bt-dex-tag.as-button{cursor:pointer}
.bt-dex-tag.as-button:hover{background:var(--bt-hover)}
.bt-dex-btn{height:28px;padding:0 12px;border:0;border-radius:999px;background:var(--bt-active);color:var(--bt-ink);font:inherit;font-size:11px;cursor:pointer;transition:background-color .12s ease}
.bt-dex-btn:hover{background:color-mix(in srgb,var(--bt-ink) 16%,transparent)}
.bt-dex-btn.soft{background:var(--bt-hover)}
${SPECIMEN_CSS}
/* The page's own width decides: it loses the width of the open left column. The detail
   column is one centred list, so it keeps its width until the two become two rows. */
@container bt-dex (max-width:740px){.bt-dex-stage{grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(220px,42%) minmax(0,1fr)}.bt-dex-specimen{border-top:1px solid var(--bt-line);padding-top:12px}.bt-dex-search{width:180px}}
/* At the desktop's minimum width the head's four items no longer fit one row; the
   title and count keep their width, and the search shares the second row with the
   layout switch instead of pushing it past the right edge. */
@container bt-dex (max-width:620px){.bt-dex-head{flex-wrap:wrap;row-gap:8px}.bt-dex-head h2{flex:none;white-space:nowrap}.bt-dex-count{flex:none}.bt-dex-search{order:5;flex:1 1 100%;width:auto;min-width:0;margin-left:0}.bt-dex-layouts{margin-left:auto}}
@media (prefers-reduced-motion:reduce){.bt-dex-card,.bt-dex-sheet,.bt-dex-evidence,.bt-dex-fig::before,.bt-dex-grade circle.ring{animation:none;transition:none}}
`
