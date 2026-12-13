// The Xiao An panel: one card per piece of work, opened onto its context.md; the goal is
// editable and the brief can be rewritten. A write carries the revision it was read at, so
// someone else's later write comes back as a conflict with the current text to reload from.
import { createElement as h, useEffect, useState } from 'react'
import { useFeature, FeatureOff } from '../../../client/features.js'
import { t } from '../../../client/i18n.js'
import { useLanguage } from '../../../client/use-language.js'

const HEADING = /^(#{1,6})\s+(.+)$/

// The brief is read as sections by heading; without headings the whole text is one section.
export function sectionsOf(summary) {
  const sections = []
  let current = null
  for (const line of String(summary ?? '').split('\n')) {
    const match = HEADING.exec(line.trim())
    if (match) {
      current = { heading: match[2].trim(), body: [] }
      sections.push(current)
      continue
    }
    if (current) current.body.push(line)
  }
  if (sections.length === 0) {
    const text = String(summary ?? '').trim()
    return text === '' ? [] : [{ heading: '', body: text }]
  }
  return sections.map(section => ({ heading: section.heading, body: section.body.join('\n').trim() }))
}

function Stamp({ revision }) {
  if (!revision) return null
  return h('span', { className: 'bt-xx-rev', title: t('Revision of the brief') }, revision)
}

export function TaskSpaceList({ data, onOpen, onNew, loading }) {
  const spaces = data?.spaces ?? []
  return h('div', { className: 'bt-xx' },
    h('div', { className: 'bt-xx-head' },
      h('span', { className: 'bt-xx-title' }, t('Xiao An')),
      h('button', { type: 'button', className: 'bt-xx-action', onClick: onNew }, t('New task space'))),
    spaces.length === 0
      ? h('p', { className: 'bt-xx-empty' }, loading ? t('Loading…') : t('No task spaces yet. Open one for the work in hand.'))
      : h('div', { className: 'bt-xx-list' }, spaces.map(space => h('button', {
        key: space.id,
        type: 'button',
        className: 'bt-xx-card',
        onClick: () => onOpen(space.id),
      },
      h('span', { className: 'bt-xx-card-top' },
        h('span', { className: 'bt-xx-name' }, space.name),
        h(Stamp, { revision: space.revision })),
      h('span', { className: 'bt-xx-goal' }, space.goal || t('No goal yet')),
      space.preview ? h('span', { className: 'bt-xx-preview' }, space.preview) : null))))
}

function DetailView({ detail, onBack, onGoal, onWrite }) {
  const sections = sectionsOf(detail.summary)
  return h('div', { className: 'bt-xx' },
    h('div', { className: 'bt-xx-head' },
      h('button', { type: 'button', className: 'bt-xx-action', onClick: onBack }, t('Back')),
      h('span', { className: 'bt-xx-title' }, detail.name),
      h(Stamp, { revision: detail.revision })),
    h('div', { className: 'bt-xx-goal-row' },
      h('span', { className: 'bt-xx-label' }, t('Goal')),
      h('span', { className: 'bt-xx-goal-text' }, detail.goal || t('No goal yet')),
      h('button', { type: 'button', className: 'bt-xx-link', onClick: onGoal }, t('Change'))),
    h('div', { className: 'bt-xx-sections' }, sections.length === 0
      ? h('p', { className: 'bt-xx-empty' }, t('The brief is empty.'))
      : sections.map((section, index) => h('section', { key: `${section.heading}-${index}`, className: 'bt-xx-section' },
        section.heading === '' ? null : h('h4', { className: 'bt-xx-heading' }, section.heading),
        h('p', { className: 'bt-xx-body' }, section.body)))),
    h('button', { type: 'button', className: 'bt-xx-primary', onClick: onWrite }, t('Write the brief')),
  )
}

function EditorView({ title, hint, value, onChange, onSave, onCancel, saving, conflict, onReload, tall }) {
  return h('div', { className: 'bt-xx' },
    h('div', { className: 'bt-xx-head' },
      h('button', { type: 'button', className: 'bt-xx-action', onClick: onCancel }, t('Cancel')),
      h('span', { className: 'bt-xx-title' }, title),
      h('button', { type: 'button', className: 'bt-xx-action bt-xx-save', onClick: onSave, disabled: saving }, saving ? t('Saving…') : t('Save'))),
    hint ? h('p', { className: 'bt-xx-hint' }, hint) : null,
    conflict ? h('div', { className: 'bt-xx-conflict' },
      h('p', {}, t('Someone else wrote the brief after you read it. Reload to see the current one, then write again.')),
      h('button', { type: 'button', className: 'bt-xx-action', onClick: onReload }, t('Reload'))) : null,
    h('textarea', {
      className: tall ? 'bt-xx-text bt-xx-tall' : 'bt-xx-text',
      value,
      onChange: event => onChange(event.target.value),
      spellCheck: false,
    }),
  )
}

function NewView({ onCreate, onCancel, saving }) {
  const [name, setName] = useState('')
  const [goal, setGoal] = useState('')
  return h('div', { className: 'bt-xx' },
    h('div', { className: 'bt-xx-head' },
      h('button', { type: 'button', className: 'bt-xx-action', onClick: onCancel }, t('Cancel')),
      h('span', { className: 'bt-xx-title' }, t('New task space'))),
    h('input', { className: 'bt-xx-input', placeholder: t('Name'), value: name, onChange: event => setName(event.target.value) }),
    h('input', { className: 'bt-xx-input', placeholder: t('Goal, one line'), value: goal, onChange: event => setGoal(event.target.value) }),
    h('button', { type: 'button', className: 'bt-xx-primary', disabled: saving || name.trim() === '', onClick: () => onCreate({ name: name.trim(), goal: goal.trim() }) },
      saving ? t('Creating…') : t('Create')),
  )
}

function XiaoxianPanelInner({ actions }) {
  useLanguage()
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [view, setView] = useState({ kind: 'list' })
  const [saving, setSaving] = useState(false)

  const reload = async (id) => {
    setLoading(true)
    try {
      const next = await actions?.xiaoxian?.(id)
      if (next) {
        setData(next)
        setError('')
      }
    } catch (problem) {
      setError(problem?.message ?? String(problem))
    }
    setLoading(false)
  }

  useEffect(() => { reload() }, [])

  const open = async (id) => {
    await reload(id)
    setView({ kind: 'detail', id })
  }
  const detail = data?.detail
  const active = view.kind === 'detail' ? detail : null

  const create = async (payload) => {
    setSaving(true)
    try {
      const space = await actions?.xiaoxianCreate?.(payload)
      await reload(space?.id)
      setView({ kind: 'detail', id: space?.id })
    } catch (problem) {
      setError(problem?.message ?? String(problem))
    }
    setSaving(false)
  }

  const saveGoal = async (goal) => {
    setSaving(true)
    try {
      await actions?.xiaoxianUpdate?.({ id: active.id, goal })
      await reload(active.id)
      setView({ kind: 'detail' })
    } catch (problem) {
      setError(problem?.message ?? String(problem))
    }
    setSaving(false)
  }

  const saveSummary = async (summary) => {
    setSaving(true)
    try {
      const written = await actions?.xiaoxianWriteContext?.({ id: active.id, revision: active.revision, summary })
      if (written?.ok === false) {
        setView({ kind: 'write', id: active.id, value: summary, conflict: written })
      } else {
        await reload(active.id)
        setView({ kind: 'detail' })
      }
    } catch (problem) {
      setError(problem?.message ?? String(problem))
    }
    setSaving(false)
  }

  const banner = error === '' ? null : h('p', { className: 'bt-xx-error', role: 'alert' }, error)

  if (view.kind === 'new') return h('div', {}, banner, h(NewView, { onCreate: create, onCancel: () => setView({ kind: 'list' }), saving }))

  if (view.kind === 'goal') {
    return h('div', {}, banner, h(EditorView, {
      title: t('Goal'),
      hint: t('The goal is synced into context.md.'),
      value: view.value,
      onChange: value => setView(current => ({ ...current, value })),
      onSave: () => saveGoal(view.value.trim()),
      onCancel: () => setView({ kind: 'detail' }),
      saving,
    }))
  }

  if (view.kind === 'write') {
    return h('div', {}, banner, h(EditorView, {
      title: t('Write the brief'),
      hint: t('The current state of this task space. The revision guards against overwriting someone else.'),
      value: view.value,
      onChange: value => setView(current => ({ ...current, value })),
      onSave: () => saveSummary(view.value),
      onCancel: () => setView({ kind: 'detail' }),
      saving,
      tall: true,
      conflict: view.conflict,
      onReload: async () => {
        const next = view.conflict?.current_summary
        await reload(active?.id)
        setView(current => ({ ...current, value: next ?? current.value, conflict: null }))
      },
    }))
  }

  if (active) {
    return h('div', {}, banner, h(DetailView, {
      detail: active,
      onBack: () => setView({ kind: 'list' }),
      onGoal: () => setView({ kind: 'goal', value: active.goal }),
      onWrite: () => setView({ kind: 'write', value: active.summary, conflict: null }),
    }))
  }

  return h('div', {}, banner, h(TaskSpaceList, { data, loading, onOpen: open, onNew: () => setView({ kind: 'new' }) }))
}

export function XiaoxianPanel(props) {
  const on = useFeature('anbot:xiaoxian')
  if (!on) return h(FeatureOff, { name: t('Xiao An') })
  return h(XiaoxianPanelInner, props)
}

export function XiaoxianTitle() {
  useLanguage()
  return h('span', { className: 'bt-right-title' }, t('Xiao An'))
}

export const XIAOXIAN_TAB_ID = 'anbot/xiaoxian'
export const XIAOXIAN_TAB_KIND = 'anbot-xiaoxian'

export function xiaoxianTabDefinition() {
  return {
    id: XIAOXIAN_TAB_ID,
    kind: XIAOXIAN_TAB_KIND,
    title: () => t('Xiao An'),
    guide: [{
      id: 'xiaoxian',
      order: 45,
      title: () => t('Xiao An'),
      description: () => t('One card per piece of work, with its brief'),
    }],
  }
}

// Registered as one of the right column's tabs, the way 我的事项 is, under a key of its own.
export function installXiaoxianTab(ctx, { face }) {
  const tabs = ctx.get?.('sidebarRightTabs')
  if (!tabs || typeof tabs.register !== 'function') return () => {}
  const offs = [tabs.register(xiaoxianTabDefinition())]
  offs.push(ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab', key: XIAOXIAN_TAB_ID, inject: face,
  }, XiaoxianPanel)))
  offs.push(ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab.title', key: XIAOXIAN_TAB_ID,
  }, XiaoxianTitle)))
  return () => { for (const off of offs.reverse()) off?.() }
}

export const XIAOXIAN_CSS = `
.bt-xx{display:flex;flex-direction:column;gap:10px;padding:14px;color:var(--bt-ink);font-size:13px;line-height:19px}
.bt-xx-head{display:flex;align-items:center;gap:8px}
.bt-xx-title{font-weight:600;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bt-xx-action{border:0;border-radius:8px;padding:5px 10px;background:var(--bt-card);color:var(--bt-ink);box-shadow:inset 0 0 0 .5px var(--bt-line);font:inherit;font-size:12px;cursor:pointer}
.bt-xx-save{background:var(--bt-accent);color:var(--bt-accent-ink);box-shadow:none}
.bt-xx-primary{border:0;border-radius:10px;padding:10px 12px;background:var(--bt-card);box-shadow:inset 0 0 0 .5px var(--bt-line);color:var(--bt-ink);font:inherit;cursor:pointer}
.bt-xx-list{display:flex;flex-direction:column;gap:8px}
.bt-xx-card{display:flex;flex-direction:column;gap:4px;text-align:left;border:0;border-radius:12px;padding:11px 12px;background:var(--bt-card);box-shadow:inset 0 0 0 .5px var(--bt-line);color:var(--bt-ink);font:inherit;cursor:pointer}
.bt-xx-card-top{display:flex;align-items:center;gap:8px}
.bt-xx-name{font-weight:600;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bt-xx-goal{opacity:.8}
.bt-xx-preview{opacity:.55;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bt-xx-rev{font-family:ui-monospace,monospace;font-size:11px;opacity:.6;padding:1px 6px;border-radius:999px;box-shadow:inset 0 0 0 .5px var(--bt-line)}
.bt-xx-goal-row{display:flex;flex-direction:column;gap:3px;padding:10px 12px;border-radius:12px;background:var(--bt-card);box-shadow:inset 0 0 0 .5px var(--bt-line)}
.bt-xx-label{font-size:11px;opacity:.6;text-transform:uppercase;letter-spacing:.04em}
.bt-xx-goal-text{white-space:pre-wrap}
.bt-xx-link{align-self:flex-start;border:0;background:none;color:var(--bt-ink);opacity:.7;font:inherit;font-size:12px;padding:0;cursor:pointer;text-decoration:underline}
.bt-xx-sections{display:flex;flex-direction:column;gap:8px}
.bt-xx-section{padding:10px 12px;border-radius:12px;background:var(--bt-card);box-shadow:inset 0 0 0 .5px var(--bt-line)}
.bt-xx-heading{margin:0 0 4px;font-size:12px;font-weight:600;opacity:.75}
.bt-xx-body{margin:0;white-space:pre-wrap;word-break:break-word}
.bt-xx-empty{opacity:.6}
.bt-xx-hint{opacity:.65;margin:0}
.bt-xx-input,.bt-xx-text{width:100%;box-sizing:border-box;border:0;border-radius:10px;padding:9px 10px;background:var(--bt-card);color:var(--bt-ink);box-shadow:inset 0 0 0 .5px var(--bt-line);font:inherit;resize:vertical}
.bt-xx-tall{min-height:280px;font-family:ui-monospace,monospace;font-size:12px;line-height:18px}
.bt-xx-conflict{padding:10px 12px;border-radius:10px;box-shadow:inset 0 0 0 1px var(--bt-warn);display:flex;flex-direction:column;gap:8px}
.bt-xx-conflict p{margin:0}
.bt-xx-error{margin:0;padding:8px 10px;border-radius:8px;box-shadow:inset 0 0 0 1px var(--bt-k-red);white-space:pre-wrap}
`
