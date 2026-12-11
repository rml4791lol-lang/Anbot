// The knowledge base page: Anbot's own manuals and technical notes, read-only, from the
// anbot scope of the unified data source. The page follows the prototype's NotesTool
// (removed from the repository on 2026-12-10): a rail of kinds on the left, the search
// field and the notes on the right, and a note's text under its row while it is open.
import { createElement as h, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { MarkdownText } from '../../../client/dsh-primitives.js'
import { dateLocale, mdLabels, t } from '../../../client/i18n.js'

// What the host calls a kind (src/features/workbench/host/knowledge.js) and what the page calls it.
export const KIND_TEXT = { manual: 'Bot manuals', 'tech-doc': 'Technical docs' }
// The dots take the prototype rail's colours in turn, in the order of the kinds; a kind
// past them keeps the quiet dot.
const INKS = ['--bt-accent', '--bt-green', '--bt-warn']
// A search waits this long for the person to finish a word.
export const SEARCH_DELAY = 120

export const kindOf = note => note?.sources?.[0]?.kind ?? 'note'
const inkOf = (kind, kinds) => {
  const at = kinds.findIndex(item => item.kind === kind) + 1
  return at > 0 && at <= INKS.length ? `var(${INKS[at - 1]})` : undefined
}

// The day a note changed, as the prototype's rows write it: the month and the day, with
// the year when it is not this one.
export function dayOf(time) {
  const date = new Date(time)
  if (Number.isNaN(date.getTime())) return ''
  const sameYear = date.getFullYear() === new Date().getFullYear()
  return date.toLocaleDateString(dateLocale(), { ...(sameYear ? {} : { year: 'numeric' }), month: '2-digit', day: '2-digit' })
}

// What the page measures of itself, for a check against the prototype: where each of its
// parts is and how big, in CSS pixels of the window, and how many rows it shows.
export function layoutOf(root) {
  if (root === null || root === undefined) return null
  const box = (node) => {
    if (node === null || node === undefined) return undefined
    const rect = node.getBoundingClientRect()
    return [rect.x, rect.y, rect.width, rect.height].map(Math.round)
  }
  const first = selector => box(root.querySelector(selector))
  return {
    rail: first('.bt-notes-kinds'),
    list: first('.bt-notes-list'),
    search: first('.bt-notes-search'),
    firstRow: first('.bt-notes-row'),
    text: first('.bt-notes-text'),
    rows: root.querySelectorAll('.bt-notes-row').length,
  }
}

// Most notes begin with their own heading, which the row above them already shows.
// Drop that heading when it opens the text and names the same title; any other heading
// stays as Markdown.
export function bodyWithoutTitle(title, body) {
  if (typeof body !== 'string') return body
  const end = body.indexOf('\n')
  const first = (end === -1 ? body : body.slice(0, end)).trim()
  const heading = /^#{1,6}\s+(.*?)(?:\s+#+)?$/.exec(first)
  if (heading === null || typeof title !== 'string' || heading[1].trim() !== title.trim()) return body
  return end === -1 ? '' : body.slice(end + 1).replace(/^\n/, '')
}

// `notes` are the rows to show and `total` how many the knowledge base holds. `bodyOf`
// gives the text of an open note: undefined while it is being read, null when it could
// not be.
export function NotesView({ notes, kinds = [], total = notes.length, loaded = false, failed = false, kind, onKind, query, onQuery, open, onOpen, bodyOf, rootRef, rowsRef }) {
  const dot = (name, ink) => h('i', { className: 'bt-notes-dot', 'data-kind': name, 'aria-hidden': true, ...(ink === undefined ? {} : { style: { background: ink } }) })
  const rail = [{ kind: 'all', label: t('All'), count: total }, ...kinds.map(item => ({ kind: item.kind, label: t(KIND_TEXT[item.kind] ?? item.kind), count: item.count }))]
  const empty = failed ? t('The knowledge base could not be read.')
    : loaded && notes.length === 0 ? (total === 0 ? t('No notes yet.') : t('No note matches.')) : null
  return h('div', { className: 'bt-notes', ref: rootRef },
    h('nav', { className: 'bt-notes-kinds', 'aria-label': t('Kinds of notes') },
      rail.map(item => h('button', { key: item.kind, type: 'button', 'aria-pressed': kind === item.kind, onClick: () => onKind(item.kind) },
        h('span', { className: 'bt-notes-kind' }, dot(item.kind, item.kind === 'all' ? undefined : inkOf(item.kind, kinds)), item.label),
        h('span', { className: 'bt-notes-n' }, item.count)))),
    h('div', { className: 'bt-notes-list' },
      h('input', { type: 'search', className: 'bt-input bt-notes-search', value: query, placeholder: t('Search the notes'), 'aria-label': t('Search the notes'), onChange: event => onQuery(event.target.value) }),
      h('div', { className: 'bt-notes-scroll' },
        empty === null ? null : h('p', { className: 'bt-mod-note' }, empty),
        h('ul', null, notes.map((note) => {
          const isOpen = open === note.id
          const body = isOpen ? bodyOf(note.id) : undefined
          return h('li', { key: note.id, ref: node => { if (node) rowsRef.current.set(note.id, node) } },
            h('button', { type: 'button', className: 'bt-notes-row', 'aria-expanded': isOpen, onClick: () => onOpen(note.id) },
              dot(kindOf(note), inkOf(kindOf(note), kinds)),
              h('b', null, note.title),
              h('span', { className: 'bt-notes-meta' }, t('Anbot'), ' · ', dayOf(note.updatedAt))),
            isOpen && body !== undefined
              ? h('div', { className: 'bt-notes-text' }, body === null ? t('This note could not be read.') : h(MarkdownText, { text: bodyWithoutTitle(note.title, body), labels: mdLabels(), variant: 'compact' }))
              : null)
        })))))
}

const EMPTY = { notes: [], kinds: [], total: 0, loaded: false, failed: false }
const ofKind = (notes, kind) => (kind === 'all' ? notes : notes.filter(note => kindOf(note) === kind))

// The page as the module's tool: it reads the knowledge base when it opens, asks the host
// for a search, and for the text of a note the first time it is opened.
export function KnowledgeView({ actions }) {
  const [list, setList] = useState(EMPTY)
  const [kind, setKind] = useState('all')
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState(null)
  const [open, setOpen] = useState(null)
  const [bodies, setBodies] = useState({})
  const root = useRef(null)
  const rows = useRef(new Map())

  useEffect(() => {
    let live = true
    Promise.resolve().then(() => actions.knowledgeList()).then(
      (value) => {
        if (!live) return
        const notes = Array.isArray(value?.notes) ? value.notes : []
        setList({ notes, kinds: Array.isArray(value?.kinds) ? value.kinds : [], total: notes.length, loaded: true, failed: false })
      },
      () => { if (live) setList(current => ({ ...current, failed: true })) },
    )
    return () => { live = false }
  }, [actions])

  const words = query.trim()
  // A kind the knowledge base no longer has reads as every note.
  const chosen = kind === 'all' || list.kinds.some(item => item.kind === kind) ? kind : 'all'
  useEffect(() => {
    if (words === '') return undefined
    let live = true
    const timer = setTimeout(() => {
      Promise.resolve().then(() => actions.knowledgeSearch({ query: words, ...(chosen === 'all' ? {} : { kind: chosen }) })).then(
        value => { if (live) setHits(Array.isArray(value?.notes) ? value.notes : []) },
        (error) => { if (live) actions.reportError?.(error) },
      )
    }, SEARCH_DELAY)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [words, chosen, actions])

  // A row opens in place; its text is read the first time, and again after it failed.
  const toggle = (id) => {
    const next = open === id ? null : id
    setOpen(next)
    if (next === null || bodies[next] !== null) return
    setBodies(current => ({ ...current, [next]: undefined }))
  }
  useEffect(() => {
    if (open === null || bodies[open] !== undefined) return undefined
    let live = true
    Promise.resolve().then(() => actions.knowledgeRead(open)).then(
      value => { if (live) setBodies(current => ({ ...current, [open]: typeof value?.note?.body === 'string' ? value.note.body : null })) },
      () => { if (live) setBodies(current => ({ ...current, [open]: null })) },
    )
    return () => { live = false }
  }, [open, bodies, actions])

  // As in the prototype, the open note scrolls into view once its text is there.
  useEffect(() => {
    if (open === null || bodies[open] === undefined) return
    rows.current.get(open)?.scrollIntoView?.({ block: 'nearest' })
  }, [open, bodies])

  // The page reports where its parts are after every change (layoutOf).
  useLayoutEffect(() => {
    if (root.current !== null) root.current.dataset.layout = JSON.stringify(layoutOf(root.current))
  })

  // Until a search answers, the list stays as it was: a kind's notes, or the last answer.
  const kindNotes = ofKind(list.notes, chosen)
  const shown = words === '' || hits === null ? kindNotes : hits
  return h(NotesView, {
    notes: shown,
    kinds: list.kinds,
    total: list.total,
    loaded: list.loaded && (words === '' || hits !== null),
    failed: list.failed,
    kind: chosen,
    onKind: setKind,
    query,
    onQuery: (value) => {
      setQuery(value)
      if (value.trim() === '') setHits(null)
    },
    open,
    onOpen: toggle,
    bodyOf: id => bodies[id],
    rootRef: root,
    rowsRef: rows,
  })
}

export const KNOWLEDGE_CSS = `
.bt-notes{display:grid;grid-template-columns:172px minmax(0,1fr);gap:18px;height:100%;min-height:0;box-sizing:border-box;padding-bottom:16px;min-width:0}
.bt-notes-kinds{display:flex;flex-direction:column;gap:2px;min-height:0;padding:8px;border-radius:12px;background:var(--bt-card);box-shadow:inset 0 0 0 .5px var(--bt-line-2);overflow-y:auto;scrollbar-width:thin}
.bt-notes-kinds button{display:flex;align-items:center;justify-content:space-between;gap:8px;flex:none;height:32px;padding:0 10px;border:0;border-radius:8px;background:transparent;color:var(--bt-ink-2);font:inherit;font-size:13px;cursor:pointer}
.bt-notes-kinds button:hover{background:var(--bt-hover);color:var(--bt-ink)}
.bt-notes-kinds button[aria-pressed=true]{background:var(--bt-active);color:var(--bt-ink);font-weight:500}
.bt-notes-kind{display:flex;align-items:center;gap:8px;min-width:0;overflow:hidden;white-space:nowrap}
.bt-notes-n{flex:none;color:var(--bt-ink-3);font-size:12px;font-variant-numeric:tabular-nums}
.bt-notes-dot{flex:none;width:6px;height:6px;border-radius:50%;background:var(--bt-ink-3)}
.bt-notes-dot[data-kind=all]{visibility:hidden}
.bt-notes-list{display:flex;flex-direction:column;min-width:0;min-height:0;padding:14px 16px 8px;border-radius:12px;background:var(--bt-card);box-shadow:inset 0 0 0 .5px var(--bt-line-2)}
.bt-notes-search{flex:none;width:100%;margin:0 0 8px}
.bt-notes-scroll{flex:1;min-height:0;overflow-y:auto;scrollbar-width:thin;padding-bottom:8px}
.bt-notes-list ul{margin:0;padding:0;list-style:none}
.bt-notes-list li{border-top:1px solid var(--bt-line)}
.bt-notes-list li:first-child{border-top:0}
.bt-notes-row{display:flex;align-items:center;gap:8px;width:100%;min-height:40px;padding:8px;border:0;border-radius:8px;background:transparent;color:var(--bt-ink);font:inherit;text-align:left;cursor:pointer}
.bt-notes-row:hover{background:var(--bt-hover)}
.bt-notes-row b{min-width:0;flex:1;font-size:13px;line-height:18px;font-weight:400;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bt-notes-row[aria-expanded=true] b{font-weight:500}
.bt-notes-meta{flex:none;color:var(--bt-ink-3);font-size:12px;line-height:16px;white-space:nowrap}
.bt-notes-text{margin:0;padding:0 8px 10px 22px;color:var(--bt-ink-2);font-size:13px;line-height:20px;--dsw-alias-markdown-code-block:var(--bt-hover);--dsw-alias-markdown-code-block-banner:var(--bt-active);--dsw-alias-markdown-inline-code:var(--bt-hover);--dsw-alias-border-l1:var(--bt-line)}
.bt-notes-text [data-markdown-variant]{color:var(--bt-ink-2)}
@media (max-width:1023px){.bt-notes{grid-template-columns:minmax(0,1fr);grid-template-rows:auto minmax(0,1fr);gap:10px}.bt-notes-kinds{flex-direction:row;overflow-x:auto;overflow-y:hidden}.bt-notes-kinds button{flex:1 0 auto}}
`
