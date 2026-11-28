// The team as one declarative manifest: Settings → Configuration. The same JSON a
// script sends to /api/bot/v1/spec, so what the page shows and what an outside client
// applies are the same thing. A change is validated (diffed against the team) before it
// is applied, and the answer says which field of which Bot changed.
import { createElement as h, useEffect, useState } from 'react'
import { t } from './i18n.js'

const manifestOf = value => `${JSON.stringify(value, null, 2)}\n`

function ChangeRow({ entry }) {
  return h('div', { className: 'bt-spec-entry' },
    h('div', { className: 'bt-spec-head' },
      h('span', { className: 'bt-spec-name' }, entry.name ?? entry.id ?? ''),
      h('span', { className: 'bt-tag' }, entry.action === 'create' ? t('Created') : t('Updated'))),
    entry.changes.length === 0
      ? h('span', { className: 'bt-set-hint' }, t('No change'))
      : entry.changes.map(change => h('div', { key: change.field, className: 'bt-spec-change' },
        h('code', null, change.field),
        h('span', { className: 'bt-set-hint' }, `${change.from === null ? '—' : JSON.stringify(change.from)} → ${change.to === null ? '—' : JSON.stringify(change.to)}`))))
}

export function ConfigPage({ actions, run, Section, Row }) {
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [result, setResult] = useState(null)
  const [busy, setBusy] = useState(false)

  const refresh = () => {
    setBusy(true)
    return Promise.resolve(actions.botSpec())
      .then((value) => { setText(manifestOf(value)); setError('') }, failure => setError(failure?.message ?? String(failure)))
      .finally(() => setBusy(false))
  }
  useEffect(() => { void refresh() }, [])

  const read = () => {
    try {
      return JSON.parse(text)
    } catch {
      setError(t('This is not JSON. Fix the text, then validate again.'))
      return undefined
    }
  }
  const validate = () => {
    const spec = read()
    if (spec === undefined) return
    setBusy(true)
    setResult(null)
    return Promise.resolve(actions.botSpecValidate(spec))
      .then((value) => { setResult(value); setError('') }, failure => setError(failure?.message ?? String(failure)))
      .finally(() => setBusy(false))
  }
  const applySpec = () => {
    const spec = read()
    if (spec === undefined) return
    setBusy(true)
    return Promise.resolve(run(actions.botSpecApply(spec)))
      .then((value) => { if (value) { setResult(value); setError('') } })
      .finally(() => { setBusy(false); return refresh() })
  }
  const copy = () => {
    if (!globalThis.navigator?.clipboard) return
    void navigator.clipboard.writeText(text).catch(() => {})
  }
  const entries = result === null ? [] : [...result.bots, ...result.groups]
  const changed = entries.filter(entry => entry.action === 'create' || entry.changes.length > 0)

  return [
    h(Section, { key: 'spec', title: t('Manifest') },
      h(Row, { label: t('The team as JSON'), hint: t('The same manifest the API and a CLI use. Edit it, validate, then apply. A Bot with an id is changed; one with only a name is created.') },
        h('div', { className: 'bt-spec-buttons' },
          h('button', { type: 'button', className: 'bt-soft bt-soft-sm', disabled: busy, onClick: () => void refresh() }, t('Read the team')),
          h('button', { type: 'button', className: 'bt-soft bt-soft-sm', disabled: busy || text === '', onClick: copy }, t('Copy')),
          h('button', { type: 'button', className: 'bt-soft bt-soft-sm', disabled: busy || text === '', onClick: validate }, t('Validate')),
          h('button', { type: 'button', className: 'bt-soft bt-soft-sm', disabled: busy || text === '' || changed.length === 0, onClick: applySpec }, t('Apply')))),
      h('textarea', {
        className: 'bt-input bt-spec-text',
        'aria-label': t('The team as JSON'),
        spellCheck: false,
        value: text,
        rows: 18,
        onChange: (event) => { setText(event.target.value); setResult(null) },
      }),
      error === '' ? null : h('div', { className: 'bt-error', role: 'alert' }, error)),
    result === null ? null : h(Section, { key: 'plan', title: result.dryRun ? t('Would change') : t('Applied') },
      changed.length === 0
        ? h('div', { className: 'bt-set-row' }, h('span', { className: 'bt-set-hint' }, t('The team already matches this manifest.')))
        : changed.map(entry => h(ChangeRow, { key: `${entry.action}:${entry.id ?? entry.name}`, entry }))),
  ]
}
