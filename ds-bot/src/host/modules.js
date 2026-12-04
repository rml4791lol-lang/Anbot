// The workbench's modules: what each one declares, and the one record the team keeps for
// it (on, bots). A module is a whole visual tool a person acts in while Bots work on it
// (docs/plans/2026-12-03-evolution-and-grades.md §11); it never adds a row to the column.
// The declarations and their names are the prototype's (docs/design/desktop-prototype/src/data.js).
import { own } from './store.js'

// `plugin` names what provides the module's tool, or null while nothing does. Only the
// plugin's own sites view is real today; the other tools are not built.
export const MODULES = [
  { id: 'desk', name: '发布台', what: '多平台排期、账号和数据', plugin: null },
  { id: 'files', name: '文件', what: '每个文件一个固定位置', plugin: null },
  { id: 'notes', name: '知识库', what: '资料、经验和你的规矩', plugin: null },
  { id: 'sites', name: '网站', what: '你发布的站，谁在看', plugin: 'builtin:sites' },
  { id: 'video', name: '视频台', what: '时间线、粗剪和配音', plugin: null },
  { id: 'board', name: '画板', what: '分镜和草图', plugin: null },
  { id: 'circle', name: '朋友圈', what: 'Bot 发的内容和各自的生活', plugin: null },
  { id: 'home', name: '家里', what: '空调、灯、扫地机', plugin: null },
]

const invalid = message => Object.assign(new Error(message), { code: 'bot/invalid' })

// A saved record; absent or corrupt reads as off with no Bots.
const readRecord = (state, id) => {
  const value = own(state.modules, id)
  return {
    on: value?.on === true,
    bots: Array.isArray(value?.bots) ? [...new Set(value.bots.filter(botId => typeof botId === 'string' && botId !== ''))] : [],
  }
}

// A module's line is what its card says about now. A provider computes it from data the
// host already has, with no network request; nothing to say is null.
const LINES = {
  'builtin:sites': async (rt) => {
    const directory = await rt.siteDirectoryView?.()
    const counts = directory?.counts ?? {}
    if ((counts.total ?? 0) === 0) return null
    return `${counts.online ?? 0} 个站在线`
  },
}

const crewOf = (rt, bots) => bots
  .map(id => rt.botOf(id))
  .filter(bot => bot !== undefined && bot.id !== undefined)
  .map(bot => ({ id: bot.id, name: bot.name, ...(bot.avatar === undefined ? {} : { avatar: bot.avatar }), ...(bot.color === undefined ? {} : { color: bot.color }) }))

export async function modulesView(rt) {
  const { state } = rt
  return Promise.all(MODULES.map(async module => {
    const record = readRecord(state, module.id)
    const line = module.plugin === null ? null : await LINES[module.plugin]?.(rt) ?? null
    return {
      ...module,
      // A module without a tool cannot be on, even if an older record says so.
      on: record.on === true && module.plugin !== null,
      bots: crewOf(rt, record.bots),
      line,
    }
  }))
}

export async function setModule(rt, body = {}) {
  const { state } = rt
  const id = body.id
  const declaration = MODULES.find(module => module.id === id)
  if (typeof id !== 'string' || declaration === undefined) throw invalid('No such module')
  if (body.on !== undefined) {
    if (typeof body.on !== 'boolean') throw invalid('A module is on or off')
    if (body.on === true && declaration.plugin === null) throw invalid('This module has no tool yet')
  }
  let bots
  if (body.bots !== undefined) {
    if (!Array.isArray(body.bots)) throw invalid('The Bots of a module are a list')
    bots = []
    for (const botId of body.bots) {
      if (typeof botId !== 'string' || rt.botOf(botId) === undefined) throw invalid('No such Bot')
      if (!bots.includes(botId)) bots.push(botId)
    }
  }
  const current = readRecord(state, id)
  if (state.modules === null || typeof state.modules !== 'object' || Array.isArray(state.modules)) state.modules = {}
  state.modules[id] = { on: body.on ?? current.on, bots: bots ?? current.bots }
  await rt.save()
  return modulesView(rt)
}

export function install(rt) {
  Object.assign(rt, {
    modulesEndpoint: (endpoint, body) => endpoint === 'module-set' ? setModule(rt, body ?? {}) : modulesView(rt),
  })
}
