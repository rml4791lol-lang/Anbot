// The reply suggestions under the composer: a few lines the user might send next,
// asked of the host once per turn. A chip fills the composer and submits it, so the
// line goes through the shell's ordinary send path and nothing is special-cased.
import { createElement as h, useEffect, useRef, useState } from 'react'
import { call } from './api.js'
import { t } from './i18n.js'
import { useTurnFacts } from './btw.js'

export function SuggestionDock({ sessionId, actions }) {
  const [lines, setLines] = useState([])
  const [asking, setAsking] = useState(false)
  // Which open turn the shown lines belong to. A change means the user moved on.
  const owner = useRef(undefined)
  const facts = useTurnFacts(sessionId, actions, true)
  // A turn that just closed is the one to suggest for. `turns` is the timeline's
  // list, so its length stands in for a number this can compare and send.
  const closed = facts.openTurn === undefined && Array.isArray(facts.turns) ? facts.turns.length : undefined

  useEffect(() => {
    if (sessionId === undefined || closed === undefined) return undefined
    if (owner.current === closed) return undefined
    owner.current = closed
    setLines([])
    setAsking(true)
    let live = true
    void Promise.resolve(call('suggestions', { sessionId, turn: closed }))
      .then((result) => { if (live && owner.current === closed) setLines(Array.isArray(result?.lines) ? result.lines : []) })
      .catch(() => {})
      .finally(() => { if (live) setAsking(false) })
    return () => { live = false }
  }, [sessionId, closed])

  if (sessionId === undefined || lines.length === 0) return null
  const send = (line) => { actions.send(sessionId, line) }
  return h('div', { className: 'bt-suggest', role: 'group', 'aria-label': t('Suggested replies'), 'aria-busy': asking || undefined },
    lines.map(line => h('button', {
      key: line, type: 'button', className: 'bt-suggest-chip', title: line,
      onClick: () => send(line),
    }, line)))
}

export const SUGGEST_CSS = `
.bt-suggest{display:flex;flex-wrap:wrap;gap:6px;padding:2px 2px 6px}
.bt-suggest-chip{max-width:100%;padding:5px 10px;border:1px solid var(--bt-line);border-radius:999px;background:var(--bt-card);color:var(--bt-ink-2);font:inherit;font-size:12px;line-height:16px;text-align:left;cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;transition:background-color .12s ease,color .12s ease}
.bt-suggest-chip:hover{background:var(--bt-hover);color:var(--bt-ink)}
.bt-suggest-chip:focus-visible{outline:2px solid var(--bt-accent);outline-offset:1px}
`
