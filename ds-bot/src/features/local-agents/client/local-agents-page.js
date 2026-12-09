// The Local agents page: the agent CLIs found on this machine and the custom
// ACP agents the user added. A Bot runs on one of these when the user chooses it:
// on the Create Bot form, or later under Runs on in the Bot's settings.
import { createElement as h, useEffect, useState } from 'react'
import { AgentLogo, shortVersion } from './agent-cards.js'
import { PlusIcon, TrashIcon } from '../../../client/icons.js'
import { call } from '../../../client/api.js'
import { formatModelLine } from '../../../shared/model-lines.js'
import { t } from '../../../client/i18n.js'


function AgentForm({ initial, submit, close }) {
  const [name, setName] = useState(initial?.name ?? '')
  const [command, setCommand] = useState(initial?.command ?? '')
  const [args, setArgs] = useState((initial?.args ?? []).join(' '))
  const [error, setError] = useState('')
  const save = () => {
    const payload = { name, command, args: args.split(/\s+/).filter(Boolean) }
    submit(payload).then(() => close()).catch(failure => setError(failure?.message ?? String(failure)))
  }
  return h('div', { className: 'bt-set-form' },
    h('label', { className: 'bt-set-field' }, h('span', null, t('Name')), h('input', { className: 'bt-input', value: name, autoFocus: true, onChange: event => setName(event.target.value) })),
    h('div', { className: 'bt-set-form-row' },
      h('label', { className: 'bt-set-field' }, h('span', null, t('Command')), h('input', { className: 'bt-input bt-la-code-input', value: command, placeholder: 'my-agent', spellCheck: false, onChange: event => setCommand(event.target.value) })),
      h('label', { className: 'bt-set-field' }, h('span', null, t('Arguments')), h('input', { className: 'bt-input bt-la-code-input', value: args, placeholder: 'acp', spellCheck: false, onChange: event => setArgs(event.target.value) }))),
    error ? h('div', { className: 'bt-error', role: 'alert' }, error) : null,
    h('div', { className: 'bt-set-actions bt-set-form-foot' },
      h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: close }, t('Cancel')),
      h('button', { type: 'button', className: 'bt-send bt-soft-sm', onClick: save }, t('Save'))))
}

// What the user changed about one agent, built in or added. A blank field keeps
// what the agent has by default, so the form opens on the values in effect and
// sends only the fields the user actually typed into.
function SettingsForm({ agent, submit, close }) {
  const override = agent.override ?? {}
  const [command, setCommand] = useState(override.command ?? '')
  const [args, setArgs] = useState((override.args ?? []).join(' '))
  const [env, setEnv] = useState(Object.entries(override.env ?? {}).map(([key, value]) => `${key}=${value}`).join('\n'))
  const [models, setModels] = useState((override.models ?? []).map(model => formatModelLine(model)).join('\n'))
  const [isolateMcp, setIsolateMcp] = useState(override.isolateMcp === true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const placeholder = (value, fallback) => (value === undefined || value === '' || (Array.isArray(value) && value.length === 0) ? fallback : value)
  const save = () => {
    setBusy(true)
    setError('')
    const pairs = {}
    for (const line of env.split('\n').map(text => text.trim()).filter(Boolean)) {
      const at = line.indexOf('=')
      if (at <= 0) { setBusy(false); setError(t('Each environment line is NAME=value')); return }
      pairs[line.slice(0, at).trim()] = line.slice(at + 1).trim()
    }
    submit({
      command: command.trim(),
      args: args.split(/\s+/).filter(Boolean),
      env: pairs,
      models: models.split('\n').map(text => text.trim()).filter(Boolean),
      isolateMcp,
    }).then(() => close()).catch(failure => setError(failure?.message ?? String(failure))).finally(() => setBusy(false))
  }
  return h('div', { className: 'bt-set-form bt-la-form' },
    h('label', { className: 'bt-set-field' },
      h('span', null, t('Command')),
      h('input', { className: 'bt-input bt-la-code-input', value: command, spellCheck: false, placeholder: placeholder(override.command, agent.defaults?.command ?? agent.command ?? ''), onChange: event => setCommand(event.target.value) })),
    h('label', { className: 'bt-set-field' },
      h('span', null, t('Arguments')),
      h('input', { className: 'bt-input bt-la-code-input', value: args, spellCheck: false, placeholder: (override.args ?? agent.defaults?.args ?? agent.args ?? []).join(' ') || '(none)', onChange: event => setArgs(event.target.value) })),
    h('label', { className: 'bt-set-field' },
      h('span', null, t('Environment')),
      h('textarea', { className: 'bt-input bt-la-code-input bt-la-multiline', value: env, rows: 3, spellCheck: false, placeholder: 'OPENAI_BASE_URL=https://…\nSOME_TOKEN=$DSH_SECRET_MY_TOKEN', onChange: event => setEnv(event.target.value) }),
      h('span', { className: 'bt-set-hint' }, t('One NAME=value per line. A value of $DSH_SECRET_NAME reads a secret you already stored.'))),
    h('label', { className: 'bt-set-field' },
      h('span', null, t('Models')),
      h('textarea', { className: 'bt-input bt-la-code-input bt-la-multiline', value: models, rows: 4, spellCheck: false, placeholder: 'claude-opus-5-5 | Opus 5.5 | 400k | text,image | low,high,max', onChange: event => setModels(event.target.value) }),
      h('span', { className: 'bt-set-hint' }, t('One model per line: id, then optional display name, context window, input kinds and thinking levels, each after a |. The CLI cannot report these itself.'))),
    h('label', { className: 'bt-set-field bt-la-check' },
      h('input', { type: 'checkbox', checked: isolateMcp, onChange: event => setIsolateMcp(event.target.checked) }),
      h('span', null, t("Keep this machine's own MCP servers and skills out of this agent")),
      h('span', { className: 'bt-set-hint' }, t("On, the CLI sees only Anbot's team tools. Off, whatever the CLI loads for its owner comes along."))),
    error ? h('div', { className: 'bt-error', role: 'alert' }, error) : null,
    h('div', { className: 'bt-set-actions bt-set-form-foot' },
      h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: close }, t('Cancel')),
      h('button', { type: 'button', className: 'bt-send bt-soft-sm', disabled: busy, onClick: save }, busy ? t('Saving…') : t('Save'))))
}

// A detected agent's row: logo, name + version, path, and sign-in state. An agent
// that is already signed in or has no sign-in command of its own shows no Sign in
// button; when clicked, the copy result is always visible (#1083).
export function AgentSignInRow({ agent, onConfigure }) {
  const [note, setNote] = useState(null)
  const copy = () => {
    const done = copied => setNote({ copied, command: agent.signIn })
    try {
      const writing = navigator.clipboard?.writeText(agent.signIn)
      if (writing === undefined) { done(false); return }
      void Promise.resolve(writing).then(() => done(true), () => done(false))
    } catch {
      done(false)
    }
  }
  const version = shortVersion(agent.version)
  const canSignIn = Boolean(agent.signIn) && agent.signedIn !== true
  const status = agent.signedIn === true ? t('Signed in') : agent.signedIn === false ? t('Not signed in') : null
  const message = note === null ? null : h('span', {
    className: note.copied ? 'bt-note bt-la-note' : 'bt-note bt-la-note bt-danger',
    role: note.copied ? 'status' : 'alert',
  }, note.copied
    ? t('Sign-in command copied. Run it in a terminal: {command}', { command: note.command })
    : t('Could not copy the sign-in command. Run this in a terminal: {command}', { command: note.command }))
  return h('div', { className: 'bt-set-row bt-la-row' },
    h(AgentLogo, { route: agent.route, name: agent.name, size: 32, className: 'bt-cli-logo bt-la-logo' }),
    h('div', { className: 'bt-set-copy bt-la-copy' },
      h('span', { className: 'bt-la-head' },
        h('span', { className: 'bt-la-name' }, agent.name),
        version ? h('span', { className: 'bt-la-ver' }, version) : null),
      agent.path ? h('span', { className: 'bt-la-path' }, agent.path) : null,
      message),
    status !== null || canSignIn || onConfigure ? h('div', { className: 'bt-set-control bt-la-actions' },
      status !== null ? h('span', { className: 'bt-la-state', 'data-state': String(agent.signedIn) },
        h('i', { className: 'bt-cli-dot', 'aria-hidden': true }), status) : null,
      canSignIn ? h('button', { type: 'button', className: 'bt-soft bt-soft-sm', title: t('Copies the sign-in command'), onClick: copy }, t('Sign in')) : null,
      onConfigure ? h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: onConfigure }, t('Configure')) : null) : null)
}

export function LocalAgentsPage({ run }) {
  const [view, setView] = useState(null)
  const [editing, setEditing] = useState(null) // 'new' | agent.id
  const [configuring, setConfiguring] = useState(null) // the route whose settings are open
  const [armedRemove, setArmedRemove] = useState(null)
  // run() reports a failure and resolves to whether it worked, so the page's
  // data is taken from the call itself.
  const load = endpoint => run(call(endpoint).then(setView))
  const refresh = () => load('local-agent-refresh')
  useEffect(() => { void load('local-agents') }, [])
  if (view === null) return null
  if (view.available === false) return h('p', { className: 'bt-set-hint' }, t('This DSH cannot register local agent routes.'))
  const configure = route => (configuring === route ? null : setConfiguring(route))
  return [
    h('section', { key: 'found', className: 'bt-set-section', 'data-tour': 'la-detected' },
      h('div', { className: 'bt-la-sec-head' },
        h('h3', null, t('Detected agents')),
        h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: refresh }, t('Refresh'))),
      h('div', { className: 'bt-set-card' },
        view.detected.length === 0 ? h('div', { className: 'bt-set-row' }, h('span', { className: 'bt-set-hint' }, t('No agent CLIs found'))) : null,
        view.detected.map(agent => (configuring === agent.route
          ? h(SettingsForm, {
              key: agent.route,
              agent,
              close: () => setConfiguring(null),
              submit: payload => call('local-agent-configure', { route: agent.route, ...payload }).then(() => load('local-agents')),
            })
          : h(AgentSignInRow, {
              key: agent.route,
              agent,
              onConfigure: () => configure(agent.route),
            })))),
    h('section', { key: 'custom', className: 'bt-set-section' },
      h('div', { className: 'bt-la-sec-head' },
        h('h3', null, t('Custom agents')),
        editing === 'new' ? null : h('button', { type: 'button', className: 'bt-soft bt-soft-sm bt-with-icon', 'aria-label': t('Add agent'), 'data-tour': 'la-add', onClick: () => { setArmedRemove(null); setEditing('new') } }, h(PlusIcon), t('Add agent'))),
      h('div', { className: 'bt-set-card' },
        view.custom.length === 0 && editing !== 'new'
          ? h('div', { className: 'bt-set-row' }, h('span', { className: 'bt-set-hint' }, t('ACP-compatible agents, added by command.')))
          : null,
        view.custom.map(agent => (editing === agent.id
          ? h(AgentForm, { key: agent.id, initial: agent, close: () => setEditing(null), submit: payload => call('local-agent-update', { id: agent.id, ...payload }).then(() => load('local-agents')) })
          : configuring === agent.route
            ? h(SettingsForm, {
                key: agent.route,
                agent,
                close: () => setConfiguring(null),
                submit: payload => call('local-agent-configure', { route: agent.route, ...payload }).then(() => load('local-agents')),
              })
            : h('div', { key: agent.id, className: 'bt-set-row bt-la-row' },
              h(AgentLogo, { route: agent.route, name: agent.name, size: 32, className: 'bt-cli-logo bt-la-logo' }),
              h('div', { className: 'bt-set-copy bt-la-copy' },
                h('span', { className: 'bt-la-head' },
                  h('span', { className: 'bt-la-name' }, agent.name),
                  agent.override ? h('span', { className: 'bt-la-ver bt-la-edited' }, t('Edited')) : null),
                h('span', { className: 'bt-la-path' }, [agent.command, ...(agent.args ?? [])].join(' ')),
                agent.installed === false ? h('span', { className: 'bt-note bt-danger' }, t('Command not found')) : null),
              h('div', { className: 'bt-set-control bt-la-actions' },
                h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: () => { setArmedRemove(null); setConfiguring(agent.route) } }, t('Configure')),
                h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: () => { setArmedRemove(null); setEditing(agent.id) } }, t('Edit')),
                h('button', {
                  type: 'button',
                  className: armedRemove === agent.id ? 'bt-soft bt-soft-sm bt-danger bt-la-armed' : 'bt-soft bt-soft-sm bt-danger',
                  'aria-label': armedRemove === agent.id ? t('Click again to remove') : t('Remove'),
                  onClick: () => {
                    if (armedRemove !== agent.id) { setArmedRemove(agent.id); return }
                    setArmedRemove(null)
                    void run(call('local-agent-remove', { id: agent.id })).then(() => load('local-agents'))
                  },
                  onBlur: () => { if (armedRemove === agent.id) setArmedRemove(null) },
                }, armedRemove === agent.id ? t('Remove?') : h(TrashIcon))))))),
        editing === 'new'
          ? h(AgentForm, { key: 'new', close: () => setEditing(null), submit: payload => call('local-agent-add', payload).then(() => load('local-agents')) })
          : null)),
  ]
}
