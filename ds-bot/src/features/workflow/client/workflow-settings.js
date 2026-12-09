import { createElement as h, useEffect, useRef, useState } from 'react'
import { call } from '../../../client/api.js'
import { InfoIcon } from '../../../client/icons.js'
import { t } from '../../../client/i18n.js'
import { Segmented } from '../../../client/motion.js'
import { hashPrefix, readBudget, sourceLabel } from './workflow-run.js'

// The workflows one Bot mounts, in the Bot settings after the capabilities card. A mount
// binds one definition by name; its mode is always, catalog or not mounted. A project or
// global file that changed since the mount no longer matches, and the card says so.

const MODES = [['always', 'Always on'], ['catalog', 'In catalog'], ['off', 'Off']]
const keyOf = item => `${item.source}:${item.preset ?? ''}:${item.name}`
// A product recipe moves with the package: the card names the hash the package has now,
// and the changed flag says it moved since the mount.
const shownHash = item => (item.source === 'product' && item.currentHash !== undefined ? item.currentHash : item.hash)
const facts = item => h('span', { className: 'bt-set-hint bt-wf-facts' },
  h('span', null, sourceLabel(item.source)),
  ' · ',
  h('span', { className: 'bt-wf-hash', title: shownHash(item) ?? '' }, hashPrefix(shownHash(item))))

const INVALID = {
  changed: 'File changed',
  missing: 'Definition missing',
  'no preset': 'No professional preset recorded',
  preset: 'Another professional preset',
}

function InvalidLine({ reason }) {
  return h('span', { className: 'bt-set-hint bt-wf-facts' },
    h('span', { className: 'bt-wf-warn', 'aria-hidden': true }, h(InfoIcon)),
    h('span', null, t(INVALID[reason] ?? 'Definition missing')))
}

// The default ceiling of the workflows this Bot writes itself. It saves on blur or Enter,
// and Escape puts the saved value back; empty means no limit.
function BudgetRow({ bot, actions, run }) {
  const saved = typeof bot.workflowBudget === 'number' ? String(bot.workflowBudget) : ''
  const [draft, setDraft] = useState(null)
  const [bad, setBad] = useState(false)
  const reverting = useRef(false)
  const commit = async () => {
    if (reverting.current) {
      reverting.current = false
      setDraft(null)
      setBad(false)
      return
    }
    const next = draft?.trim()
    if (next === undefined) return
    if (next === saved) { setDraft(null); setBad(false); return }
    const value = readBudget(next)
    if (value === null) { setBad(true); return }
    const update = actions.updateBot?.(bot.id, { workflowBudget: value ?? null })
    if (update === undefined) return
    const ok = await Promise.resolve(run(update)).then(outcome => outcome !== false, () => false)
    if (!ok) return
    setDraft(null)
    setBad(false)
  }
  return h('div', { className: 'bt-set-row bt-bs-row' },
    h('span', { className: 'bt-set-copy' },
      h('span', { className: 'bt-bs-label' }, t('Default budget')),
      h('span', { className: bad ? 'bt-set-hint bt-wf-bad' : 'bt-set-hint' },
        bad ? t('A workflow budget is a whole number of tokens above zero') : t('Workflows this Bot writes itself run under this budget.'))),
    h('span', { className: 'bt-wf-unit-row' },
      h('input', {
        type: 'text', inputMode: 'numeric', className: 'bt-bs-input bt-wf-budget-input', value: draft ?? saved,
        'aria-label': t('Default budget'), 'aria-invalid': bad ? 'true' : undefined,
        onChange: (event) => { setDraft(event.target.value); setBad(false) },
        onBlur: () => void commit(),
        onKeyDown: (event) => {
          if (event.key === 'Escape' && !event.nativeEvent?.isComposing && event.keyCode !== 229) {
            event.preventDefault()
            event.stopPropagation?.()
            event.nativeEvent?.stopPropagation?.()
            reverting.current = true
            event.currentTarget.blur()
          }
          if (event.key === 'Enter' && !event.nativeEvent?.isComposing && event.keyCode !== 229) event.currentTarget.blur()
        },
      }),
      h('span', null, t('Token'))))
}

export function BotWorkflowsCard({ bot, run = value => value, actions = {}, Card }) {
  const [mounts, setMounts] = useState(null)
  const [definitions, setDefinitions] = useState(null)
  const [open, setOpen] = useState(false)
  const botId = bot.id
  const read = async () => {
    const [nextMounts, nextDefinitions] = await Promise.all([
      call('workflow-mounts', { botId }).catch(() => undefined),
      call('workflow-definitions', { botId }).catch(() => undefined),
    ])
    return { nextMounts, nextDefinitions }
  }
  useEffect(() => {
    let active = true
    void read().then(({ nextMounts, nextDefinitions }) => {
      if (!active) return
      if (Array.isArray(nextMounts)) setMounts(nextMounts)
      else if (nextMounts === undefined) setMounts([])
      if (Array.isArray(nextDefinitions)) setDefinitions(nextDefinitions)
      else if (nextDefinitions === undefined) setDefinitions([])
    })
    return () => { active = false }
  }, [botId])
  // `run` reports a refusal on the page; the card reads again only when the write went
  // through or when it cannot tell.
  const write = async (endpoint, payload) => {
    let outcome
    try { outcome = await Promise.resolve(run(call(endpoint, payload))) } catch { outcome = false }
    if (outcome !== false) {
      const { nextMounts, nextDefinitions } = await read()
      if (Array.isArray(nextMounts)) setMounts(nextMounts)
      if (Array.isArray(nextDefinitions)) setDefinitions(nextDefinitions)
    }
    return outcome
  }
  const mount = (item, mode = 'always') => write('workflow-mount', {
    botId, name: item.name, id: item.definitionId ?? item.id, source: item.source,
    ...(item.preset === undefined ? {} : { preset: item.preset }), mode,
  })
  const unmount = item => write('workflow-unmount', { botId, name: item.name })
  const chooseMode = (item, mode) => (mode === 'off' ? unmount(item) : mount(item, mode))
  const unmounted = (definitions ?? []).filter(def => !(mounts ?? []).some(mount => mount.name === def.name))
  const list = mounts ?? []
  return h(Card, { title: t('Workflows') },
    h(BudgetRow, { bot, actions, run }),
    h('div', { className: 'bt-set-row bt-bs-row' },
      h('span', { className: 'bt-set-copy' },
        h('span', { className: 'bt-set-hint' }, t('A Bot can only run workflows mounted here by name.'))),
      h('button', {
        type: 'button', className: 'bt-soft bt-soft-sm', 'aria-expanded': open,
        onClick: () => setOpen(value => !value),
      }, open ? t('Close') : t('Mount a workflow'))),
    mounts === null ? null : list.length === 0
      ? h('div', { className: 'bt-set-row' }, h('span', { className: 'bt-set-hint' }, t('No workflows are mounted on this Bot.')))
      : list.map((item) => {
        const valid = item.valid === true
        return h('div', { key: keyOf(item), className: 'bt-set-row bt-bs-row' },
          h('span', { className: 'bt-set-copy' },
            h('span', { className: 'bt-bs-label' }, item.name),
            valid && item.description ? h('span', { className: 'bt-set-hint' }, item.description) : null,
            facts(item),
            valid && item.changed === true
              ? h(InvalidLine, { reason: 'changed' })
              : valid ? null : h(InvalidLine, { reason: item.invalidReason })),
          h('span', { className: 'bt-wf-actions' },
            valid
              ? h(Segmented, { label: item.name, value: item.mode }, MODES.map(([value, label]) => h('button', {
                key: value, type: 'button', 'aria-pressed': item.mode === value,
                onClick: () => chooseMode(item, value),
              }, t(label))))
              : [item.invalidReason === 'changed'
                ? h('button', { key: 'again', type: 'button', className: 'bt-soft bt-soft-sm', onClick: () => mount(item, item.mode ?? 'always') }, t('Mount again'))
                : null,
                h('button', { key: 'off', type: 'button', className: 'bt-soft bt-soft-sm', onClick: () => unmount(item) }, t('Unmount'))])
        )
      }),
    open ? h('div', { className: 'bt-wf-list' },
      h('div', { className: 'bt-set-row' }, h('span', { className: 'bt-set-hint' }, t('Workflows not mounted on this Bot'))),
      unmounted.length === 0
        ? h('div', { className: 'bt-set-row' }, h('span', { className: 'bt-set-hint' }, t('No workflows to mount')))
        : unmounted.map(def => h('div', { key: keyOf(def), className: 'bt-set-row bt-bs-row' },
          h('span', { className: 'bt-set-copy' },
            h('span', { className: 'bt-bs-label' }, def.name),
            def.description ? h('span', { className: 'bt-set-hint' }, def.description) : null,
            facts(def)),
          h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: () => mount(def) }, t('Mount'))))) : null)
}

export const WORKFLOW_SETTINGS_CSS = `
.bt-wf-facts{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.bt-wf-hash{font-family:var(--bt-mono)}
.bt-wf-warn{display:inline-flex;flex:none;color:var(--bt-warn)}
.bt-wf-warn svg{width:13px;height:13px}
.bt-wf-actions{display:flex;align-items:center;gap:6px;flex:none}
.bt-wf-actions .bt-seg button{flex:none;padding:0 12px;white-space:nowrap}
.bt-wf-list{display:flex;flex-direction:column}
.bt-wf-unit-row{flex:none;display:inline-flex;align-items:center;gap:6px;color:var(--bt-ink-3);font-size:11px;line-height:16px}
.bt-wf-budget-input{flex:0 1 112px}
.bt-wf-bad{color:var(--bt-danger)}
`
