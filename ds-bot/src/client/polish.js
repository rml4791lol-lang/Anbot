// The composer's polish button: rewrite the draft into a clearer prompt before
// sending. It asks the host for the rewrite and puts it back in the composer, so
// the user still reads, edits and sends it themselves.
//
// `setDraft` drops inline reference chips (@bot, @file) and their text with them,
// so a draft that holds one is left alone: a polished message that silently loses
// the Bot it was addressed to is worse than the draft as written.
import { createElement as h, useState } from 'react'
import { call } from './api.js'
import { SparkleIcon } from './icons.js'
import { t } from './i18n.js'
import { keepComposerFocus } from './composer.js'

const hostTextOf = (failure) => {
  const raw = failure?.message ?? String(failure)
  try { return JSON.parse(raw)?.error?.message ?? raw } catch { return raw }
}

export function ComposerPolish({ sessionId, inputActions, useInput }) {
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState(null)
  // Only re-render for the two facts this button reads: whether there is a draft,
  // and whether it carries a reference the rewrite would destroy.
  const draft = useInput?.(state => ({ text: state.draft, references: state.occurrences?.length ?? 0 }))
  if (sessionId === undefined || useInput === undefined) return null
  const text = draft?.text ?? ''
  const blocked = (draft?.references ?? 0) > 0
  const ready = !busy && text.trim() !== '' && !blocked
  const polish = () => {
    if (!ready || !inputActions) return
    setBusy(true)
    setNote(null)
    void Promise.resolve(call('polish', { sessionId, text }))
      .then((result) => {
        const next = String(result?.text ?? '').trim()
        if (next === '') { setNote(t('Nothing came back to use.')); return }
        inputActions.setDraft(next)
        inputActions.focus?.()
      }, (failure) => { setNote(hostTextOf(failure)) })
      .finally(() => setBusy(false))
  }
  const label = blocked
    ? t('Polish leaves the @ references in this draft alone; remove them first')
    : t('Polish this message')
  return h('span', { className: 'bt-polish' },
    h('button', {
      type: 'button', className: 'bt-mic', 'aria-label': label, title: label,
      disabled: !ready, 'aria-busy': busy || undefined,
      onMouseDown: keepComposerFocus, onClick: polish,
    }, h(SparkleIcon)),
    note === null ? null : h('span', { className: 'bt-polish-note', role: 'status' }, note))
}

export const POLISH_CSS = `
.bt-polish{display:inline-flex;align-items:center;gap:6px;min-width:0}
.bt-polish .bt-mic:disabled{opacity:.4;cursor:default}
.bt-polish-note{font-size:11px;line-height:14px;color:var(--bt-ink-3);max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
`
