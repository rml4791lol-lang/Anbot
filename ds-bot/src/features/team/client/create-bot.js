import { createElement as h, useEffect, useRef, useState } from 'react'
import { BotMark } from '../../../client/mark.js'
import { CharacterGrid } from '../../bot-settings/client/bot-settings.js'
import { AvatarLibraryPanel, avatarImage } from '../../avatars/client/avatar-library.js'
import { DEFAULT_SHAPES, DEFAULT_COLORS } from '../../avatars/client/characters.js'
import { ChevronLeftIcon, CloseIcon } from '../../../client/icons.js'
import { useEscape } from '../../../client/overlay-hooks.js'
import { createPayload, freshBotName, recommendationSkillPlan, recommendationSkills, SKILL_SHORTLIST_MAX, skillPurpose, startModel } from '../../bot-spec/client/bot-draft.js'
import { ModelMenu, useAgentModels } from '../../models/client/model-menu.js'
import { CliList, ReadingModels, RunModeSwitch, useLocalAgents } from '../../local-agents/client/agent-cards.js'
import { FolderMenu } from '../../files/client/folder-menu.js'
import { agentAvatar, modelsFor, routeOf } from '../../local-agents/client/agent-routes.js'
import { hostText, t } from '../../../client/i18n.js'
import { skillDisplayName } from '../../skills/client/skill-display.js'
import { call } from '../../../client/api.js'
import { nameProblem } from '../../../shared/mentions.js'
import { botLibrary } from '../../../shared/bot-library.js'

const pick = list => list[Math.floor(Math.random() * list.length)]
const randomLook = (avoid = {}) => {
  const shapes = DEFAULT_SHAPES.filter(shape => shape !== avoid.shape)
  const colors = DEFAULT_COLORS.filter(color => color !== avoid.color)
  return { shape: pick(shapes), color: pick(colors) }
}

// The new-Bot form: what it runs on, then look, name and model. Nothing exists until Create.
// `inline` drops the pane's header for a form shown inside Settings.
export function CreateBot({ roster, actions, start, brief = '', onBack, canGoBack, onCreated, inline = false }) {
  const [look, setLook] = useState(() => randomLook())
  const [image, setImage] = useState(null)
  const [library, setLibrary] = useState(false)
  const [name, setName] = useState(start?.name ?? '')
  const [role, setRole] = useState('')
  const [instructions, setInstructions] = useState('')
  const [acceptance, setAcceptance] = useState('')
  const [output, setOutput] = useState('')
  const [workDir, setWorkDir] = useState('')
  const [preset, setPreset] = useState('')
  const [presets, setPresets] = useState([])
  const [presetError, setPresetError] = useState('')
  const [yours, setYours] = useState([])
  const [skills, setSkills] = useState([])
  const [skillQuery, setSkillQuery] = useState('')
  const [mode, setMode] = useState('model')
  const [model, setModel] = useState(() => startModel(roster))
  const [agentModel, setAgentModel] = useState('')
  const [ownLook, setOwnLook] = useState(false)
  const [effort, setEffort] = useState(undefined)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [recommendationId, setRecommendationId] = useState('')
  const [crowdedOut, setCrowdedOut] = useState([])
  const fileRef = useRef(null)
  const frame = useRef(null)
  const localAgents = useLocalAgents(mode === 'local')
  const [reading, readModels] = useAgentModels(actions)
  const local = mode === 'local'
  const chosen = local ? agentModel : model
  useEscape(onBack)
  useEffect(() => {
    const controller = new AbortController()
    call('agent-presets', {}, controller.signal)
      .then(value => { if (!controller.signal.aborted) setPresets(value) })
      .catch(error => { if (!controller.signal.aborted) setPresetError(error.message) })
    // The user's own entries live on the host; the built-in ones ship with the plugin.
    call('bot-library', {}, controller.signal)
      .then(value => { if (!controller.signal.aborted) setYours(Array.isArray(value?.yours) ? value.yours : []) })
      .catch(() => {})
    return () => controller.abort()
  }, [])
  // Inside Settings the form opens below other sections, so it scrolls itself into view.
  useEffect(() => { if (inline) frame.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }) }, [])
  const fallbackName = freshBotName(roster, t('New Bot'))
  const finalName = name.trim() || fallbackName
  const clash = roster.bots.some(bot => bot.name.toLowerCase() === finalName.toLowerCase())
  const problem = nameProblem(finalName)
  const missingAgent = local && chosen !== '' && localAgents.known
    && !localAgents.agents.some(agent => agent.route === routeOf(chosen) && agent.installed !== false)
  const blocked = busy || clash || Boolean(problem) || missingAgent || (local && chosen === '')
  const create = async () => {
    if (blocked) return
    setError('')
    setBusy(true)
    try {
      const bot = await actions.createBot(createPayload({
        name: finalName, look, image, model: chosen, effort: local ? undefined : effort, brief,
        role, methods: instructions, acceptance, output, workDir,
        skills: local ? undefined : skills, agentPreset: preset, preset: recommendationId || undefined,
        ownLook, sectionId: start?.sectionId,
      }))
      onCreated(bot)
    } catch (failure) {
      setError(failure?.message ?? String(failure))
      setBusy(false)
    }
  }
  const upload = (file) => {
    if (!file) return
    setError('')
    avatarImage(file).then(setImage, failure => setError(failure?.message ?? String(failure)))
  }
  const pickAgent = (agent) => {
    setAgentModel(`${agent.route}/default`)
    readModels(agent.route)
  }
  const worn = local && chosen !== '' && !ownLook ? agentAvatar(routeOf(chosen))?.image : undefined
  const previewLook = image ? { ...look, image } : worn ? { ...look, image: worn } : look
  const catalog = (roster.newBotSkillCatalog ?? roster.skillCatalog ?? []).filter(skill => !Array.isArray(skill.bots))
  const visibleSkills = catalog.filter(skill => skill.name.toLowerCase().includes(skillQuery.trim().toLowerCase())
    || skills.some(item => item.name === skill.name))
  const recommendations = [...botLibrary.map(item => ({ ...item, builtin: true })), ...yours]
  const activeRecommendation = recommendations.find(item => item.id === recommendationId)
  const displayName = item => item.builtin ? t(item.name) : item.name
  const displayRole = item => item.builtin ? t(item.role) : (item.role ?? '')
  const appendText = (current, next) => current.trim() === '' ? next
    : current.includes(next) ? current : `${current.trimEnd()}\n\n${next}`
  const replaceUnchanged = (current, previous, next) => current.trim() === '' || current === previous ? next : current
  const applyRecommendation = (item) => {
    const previous = recommendations.find(candidate => candidate.id === recommendationId)
    const previousName = previous === undefined ? undefined : displayName(previous)
    const previousRole = previous === undefined ? undefined : displayRole(previous)
    setName(current => replaceUnchanged(current, previousName, displayName(item)))
    if (item.builtin) {
      setRole(current => replaceUnchanged(current, previousRole, displayRole(item)))
      setInstructions(current => appendText(current, item.methods))
      setAcceptance(current => replaceUnchanged(current, previous?.acceptance, item.acceptance))
      setOutput(current => replaceUnchanged(current, previous?.output, item.output))
    } else {
      setRole(current => replaceUnchanged(current, previousRole, displayRole(item)))
      setInstructions(current => replaceUnchanged(current, previous?.instructions, item.instructions ?? ''))
      setAcceptance(current => replaceUnchanged(current, previous?.acceptance, ''))
      setOutput(current => replaceUnchanged(current, previous?.output, ''))
    }
    // Worked out from the current list, not inside the updater: the note must name what
    // this click could not add, and an updater may run more than once. A user entry keeps
    // the Skills already picked too, like a built-in one, instead of clearing them.
    const { next, full } = recommendationSkillPlan(item, skills, catalog)
    setSkills(next)
    setCrowdedOut(full)
    if (item.avatar) {
      setImage(null)
      setOwnLook(true)
      setLook(current => ({ ...current, shape: item.avatar }))
    }
    setRecommendationId(item.id)
  }
  // Deleting one of the user's own entries keeps the built-in ones untouched.
  const removeEntry = async (entry) => {
    try {
      const value = await call('delete-bot-library', { id: entry.id })
      setYours(Array.isArray(value?.yours) ? value.yours : [])
      if (recommendationId === entry.id) setRecommendationId('')
    } catch (failure) {
      setError(failure?.message ?? String(failure))
    }
  }
  const run = value => Promise.resolve(value).catch(failure => {
    setError(failure?.message ?? String(failure))
    return false
  })
  const activeUnavailable = activeRecommendation === undefined ? [] : recommendationSkills(activeRecommendation, catalog).unavailable
  // Once the user makes room and adds one by hand, it is no longer left out.
  const stillOut = crowdedOut.filter(name => !skills.some(item => item.name === name))
  const recommendationStatus = activeRecommendation?.builtin !== true ? null : h('div', {
    className: 'bt-field', role: 'status', 'aria-label': t('Recommendation status'),
  },
  h('p', { className: 'bt-note' }, h('strong', null, t('Applied')), ' ', local
    ? t('Role, methods, acceptance and output are editable fields. Skills are not added to a local agent.')
    : t('Role, methods, available Skills, acceptance and output are editable fields. The working folder is applied when selected.')),
  h('details', { className: 'bt-note' }, h('summary', null, t('Advisory')),
    h('ul', null, [
      [t('Plugin'), activeRecommendation.plugin],
      [t('Local agent'), activeRecommendation.localAgent],
      [t('Model'), activeRecommendation.model],
      [t('Effort'), activeRecommendation.effort],
      [t('Workspace'), activeRecommendation.workspace],
      [t('Permission'), activeRecommendation.permission],
    ].map(([label, value]) => h('li', { key: label }, h('strong', null, label), ' · ', value)))),
  local || activeUnavailable.length === 0 ? null : h('p', { className: 'bt-note bt-danger' },
    h('strong', null, t('Unavailable')), ' · ', t('Recommended Skills that this profile does not serve: {skills}', {
      skills: activeUnavailable.map(skill => skill.name).join(', '),
    })),
  local || stillOut.length === 0 ? null : h('p', { className: 'bt-note bt-danger' },
    h('strong', null, t('Not added')), ' · ', t('The shortlist holds {max} Skills; remove one to add: {skills}', {
      max: SKILL_SHORTLIST_MAX, skills: stillOut.join(', '),
    })))
  const card = h('div', { className: 'bt-create-card' },
    h(RunModeSwitch, { mode, setMode }),
    h('div', { className: 'bt-create-preview' },
      // The key remounts the mark, so every new pick plays the pop.
      h('span', { key: `${look.shape}:${look.color}:${previewLook.image ? 'photo' : ''}`, className: 'bt-create-pop' },
        h(BotMark, { look: previewLook, bot: { id: 'new-bot' }, size: 88, live: true, gaze: true, pokeable: true })),
      h('span', { className: 'bt-create-name' }, finalName)),
    h('div', { className: 'bt-create-step' }, t('Look')),
    h('div', { className: 'bt-create-looks' },
      h(CharacterGrid, {
        look, hasPhoto: Boolean(image),
        onShape: (shape) => { setImage(null); setOwnLook(true); setLook(current => ({ ...current, shape })) },
      }),
      h('div', { className: 'bt-actions bt-create-lookbar' },
        h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: () => { setImage(null); setOwnLook(true); setLook(current => randomLook(current)) } }, t('Shuffle')),
        h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: () => fileRef.current?.click() }, image ? t('Replace photo') : t('Upload photo')),
        h('button', { type: 'button', className: 'bt-soft bt-soft-sm', 'aria-expanded': library, onClick: () => setLibrary(value => !value) }, t('Library')),
        image ? h('button', { type: 'button', className: 'bt-soft bt-soft-sm', onClick: () => setImage(null) }, t('Remove photo')) : null,
        h('input', { ref: fileRef, type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif', hidden: true, onChange: (event) => { const file = event.target.files?.[0]; event.target.value = ''; upload(file) } }))),
    // The library is a block of its own under the look, not a part of the button row.
    library ? h(AvatarLibraryPanel, { actions, onPick: entry => { setImage(entry.image); setLibrary(false) } }) : null,
    h('label', { className: 'bt-field' },
      h('span', { className: 'bt-field-label' }, t('Name')),
      h('input', {
        className: 'bt-input', autoFocus: !inline, value: name, placeholder: fallbackName, maxLength: 40, 'aria-label': t('Name'),
        onChange: event => setName(event.target.value),
        onKeyDown: (event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); void create() } },
      }),
      problem ? h('span', { className: 'bt-note bt-danger' }, hostText(problem))
        : clash ? h('span', { className: 'bt-note bt-danger' }, t('A Bot named {name} already exists', { name: finalName })) : null),
    local ? h('div', { className: 'bt-field' },
      h('span', { className: 'bt-field-label' }, t('Local agent')),
      h(CliList, { ...localAgents, selected: routeOf(chosen), onPick: pickAgent, actions })) : null,
    !local || chosen !== '' ? h('div', { className: 'bt-field' },
      h('span', { className: 'bt-field-label' }, t('Model'), local && reading ? h(ReadingModels) : null),
      h(ModelMenu, { bot: { id: 'new-bot', name: finalName, model: chosen || undefined, effort: local ? undefined : effort }, roster, actions, wide: true, onPick: (ref) => { if (local) { setAgentModel(ref); return } setModel(ref); setEffort(undefined) }, onPickEffort: picked => setEffort(picked ?? null) }),
      h('span', { className: 'bt-note' }, chosen
        ? t('The Bot runs on this model. You can change it later in its details.')
        : modelsFor(roster.models).length > 0
          ? t('Pick a model here, or the Bot asks for one in its chat.')
          : t('Add a provider and a model in DeepSeek Harness first, or pick one in the Bot\'s chat later.'))) : null,
    local ? null : h('div', { className: 'bt-field' },
      h('span', { className: 'bt-field-label' }, t('Working folder')),
      h(FolderMenu, { value: workDir || undefined, actions, run, wide: true, onPick: setWorkDir }),
      h('span', { className: 'bt-note' }, activeRecommendation?.workspace
        ?? t('The team workspace is used when no folder is chosen.'))),
    h('details', { className: 'bt-field' },
      h('summary', null, t('What this Bot does')),
      !local ? h('div', { className: 'bt-field' },
        h('span', { className: 'bt-field-label' }, t('Start with a preset')),
        h('div', null, recommendations.filter(item => item.builtin).map(item => {
          const applied = recommendationId === item.id
          const unavailable = recommendationSkills(item, catalog).unavailable
          return h('button', {
            key: item.id, type: 'button', className: 'bt-soft bt-soft-sm',
            'aria-label': t(item.label),
            'data-applied': applied || undefined,
            onClick: () => applyRecommendation(item),
          },
          t(item.name), ' · ', t(item.role),
          applied ? ` · ${t('Applied')}` : null,
          unavailable.length > 0 ? ` · ${t('Unavailable')} ${unavailable.map(skill => skill.name).join(', ')}` : null)
        })),
        recommendationStatus) : null,
      !local && recommendations.some(item => !item.builtin) ? h('div', { className: 'bt-field' },
        h('span', { className: 'bt-field-label' }, t('Your entries')),
        h('div', null, recommendations.filter(item => !item.builtin).map(item => {
          const applied = recommendationId === item.id
          return h('div', { key: item.id },
            h('button', {
              type: 'button', className: 'bt-soft bt-soft-sm',
              'aria-label': item.name,
              'data-applied': applied || undefined,
              onClick: () => applyRecommendation(item),
            }, item.name, item.role ? ` · ${item.role}` : null, applied ? ` · ${t('Applied')}` : null),
            h('button', {
              type: 'button', className: 'bt-soft bt-soft-sm',
              'aria-label': `${t('Delete')} ${item.name}`,
              onClick: () => void removeEntry(item),
            }, t('Delete')))
        })),
        // A user entry names its own Skills; one this profile does not serve is called out
        // instead of disappearing when the entry is applied.
        activeRecommendation?.builtin !== true && activeUnavailable.length > 0 ? h('p', { className: 'bt-note bt-danger', role: 'status' },
          h('strong', null, t('Unavailable')), ' · ', t('Recommended Skills that this profile does not serve: {skills}', {
            skills: activeUnavailable.map(skill => skill.name).join(', '),
          })) : null) : null,
      presets.length > 0 ? h('label', { className: 'bt-field' },
        h('span', { className: 'bt-field-label' }, t('Agent preset')),
        h('select', {
          className: 'bt-input', value: preset, onChange: event => setPreset(event.target.value),
        }, h('option', { value: '' }, t('Default')), presets.map(choice => h('option', { key: choice.id, value: choice.id }, choice.name)))) : null,
      presetError ? h('p', { className: 'bt-note bt-danger', role: 'status' }, presetError) : null,
      h('label', { className: 'bt-field' },
        h('span', { className: 'bt-field-label' }, t('Role')),
        h('input', {
          className: 'bt-input', maxLength: 24, 'aria-label': t('Role'), value: role,
          placeholder: t('For example, Software developer'),
          onChange: event => setRole(event.target.value),
        })),
      h('label', { className: 'bt-field' },
        h('span', { className: 'bt-field-label' }, t('Methods')),
        h('textarea', {
          className: 'bt-input bt-input-area',
          'aria-label': t('Methods'),
          placeholder: t('How this Bot should investigate, decide and work…'),
          value: instructions,
          onChange: event => setInstructions(event.target.value),
        })),
      h('label', { className: 'bt-field' },
        h('span', { className: 'bt-field-label' }, t('Acceptance')),
        h('textarea', {
          className: 'bt-input bt-input-area', 'aria-label': t('Acceptance'), value: acceptance,
          placeholder: t('What must be true before the work is complete…'),
          onChange: event => setAcceptance(event.target.value),
        })),
      h('label', { className: 'bt-field' },
        h('span', { className: 'bt-field-label' }, t('Output')),
        h('textarea', {
          className: 'bt-input bt-input-area', 'aria-label': t('Output'), value: output,
          placeholder: t('What the Bot should deliver and report…'),
          onChange: event => setOutput(event.target.value),
        })),
      local || catalog.length === 0 ? null : h('details', { className: 'bt-field' },
        h('summary', null, t('Skills')),
        h('p', { className: 'bt-note' }, t('Up to 5 skills. The prompt lists each name with one line saying when to use it.')),
        catalog.length > 8 ? h('input', {
          type: 'search', className: 'bt-input', placeholder: t('Search skills'), 'aria-label': t('Search skills'),
          value: skillQuery, onChange: event => setSkillQuery(event.target.value),
        }) : null,
        h('div', { className: 'bt-create-skill-list' }, visibleSkills.map(skill => {
          const checked = skills.some(item => item.name === skill.name)
          return h('label', { key: skill.name, className: 'bt-create-skill' },
            h('input', {
              type: 'checkbox', value: skill.name, checked, disabled: !checked && skills.length >= SKILL_SHORTLIST_MAX,
              onChange: event => {
                const enabled = event.target.checked
                setSkills(current => enabled
                  ? current.length >= SKILL_SHORTLIST_MAX || current.some(item => item.name === skill.name)
                    ? current
                    : [...current, { name: skill.name, purpose: skillPurpose(skill) }]
                  : current.filter(item => item.name !== skill.name))
              },
            }),
            skillDisplayName(skill.name))
        })))),
    error ? h('div', { className: 'bt-error', role: 'alert', style: { padding: 0 } }, error) : null,
    h('div', { className: 'bt-create-foot' },
      h('button', { type: 'button', className: 'bt-soft', onClick: onBack }, canGoBack ? t('Back') : t('Cancel')),
      h('button', { type: 'button', className: 'bt-send bt-create-go', disabled: blocked, onClick: () => void create() }, busy ? t('Creating…') : t('Create'))))
  if (inline) return h('div', { ref: frame, className: 'bt-create-inline', role: 'group', 'aria-label': t('Create Bot') }, card)
  return h('div', { className: 'bt-create', role: 'dialog', 'aria-label': t('Create Bot') },
    h('div', { className: 'bt-create-head' },
      canGoBack ? h('button', { type: 'button', className: 'bt-icon-btn', 'aria-label': t('Back to new chat'), onClick: onBack }, h(ChevronLeftIcon)) : h('span', { className: 'bt-create-gap' }),
      h('span', { className: 'bt-create-title' }, t('Create Bot')),
      h('button', { type: 'button', className: 'bt-icon-btn', 'aria-label': t('Close'), onClick: () => actions.closeOverlay() }, h(CloseIcon))),
    h('div', { className: 'bt-create-body' }, card))
}
