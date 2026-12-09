// 「我的事项」 for 工作台 (t195/t202/t203): the team's hand-offs (state.works and
// state.closedWorks) as plain cards, the files in the workspace's reports folder, and
// Anbot's own problem list (<home>/problem-list.md) so Anbot tracks its issues one by one.
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'

const text = value => (typeof value === 'string' ? value.trim() : '')

// A hand-off's title in the person's words: the intent's object or wish, else the first
// line of what was asked. Work numbers and bookkeeping are left out.
function titleOf(work, byId) {
  const intent = work.intent ?? (work.parent ? byId.get(work.parent)?.intent : null) ?? null
  // Newer hand-offs carry no intent, only the goal they were given; its first sentence is the title.
  const goal = text(work.goal).split(/(?<=[。！？!?])|\n/)[0]
  const candidates = [intent?.object, intent?.wants, goal]
  for (const candidate of candidates) {
    const value = text(candidate)
    if (value !== '' && value !== 'not stated') return clean(value)
  }
  return ''
}

// A short, clear 事项 name (t217): the name the person or Bot gave it, else the intent's
// object, else the first clause of the goal with the hand-off preamble removed.
function shortName(work, byId) {
  const given = text(work.matterName)
  if (given !== '') return given
  const intent = work.intent ?? (work.parent ? byId.get(work.parent)?.intent : null) ?? null
  const object = text(intent?.object)
  if (object !== '' && object !== 'not stated' && !/^(the |a )/i.test(object)) return clean(object).slice(0, 24)
  let source = text(work.goal) || text(intent?.wants) || object
  source = source.split(/(?<=[。！？!?])|\n/)[0]
  source = source
    .replace(/^(请|麻烦)?(派一单(正式工单|小事)?给负责人[，,]?)?/, '')
    .replace(/^(给负责人派一张正式工单[，,]?)?/, '')
    .replace(/^(让|由)?负责人(安排)?(调研员|调研)?/, '')
    .replace(/^(让|由)?(调研员|调研)/, '')
    .replace(/^(Create a (new )?formal work order for 负责人 to )/i, '')
  const clause = source.split(/[，,；;：:]/)[0].trim()
  const name = clean(clause || source).replace(/[。．.]$/, '')
  if (name === '' || /^[\x00-\x7f]+$/.test(name)) return ''
  return name.length > 24 ? name.slice(0, 24) : name
}

const clean = value => String(value)
  .replace(/[#＃]W\d+\b/g, '')
  .replace(/\/(?:private\/)?tmp\/(?:[^/\s]+\/){1,4}bot\/workspace\//g, '')
  .replace(/\s+/g, ' ')
  .trim()

function statusSentence(work, names, children) {
  const from = names.get(work.from) ?? ''
  const to = names.get(work.to) ?? ''
  const status = work.status ?? work.state
  const kids = children.filter(child => (child.status ?? child.state) !== 'cancelled')
  const kidNames = [...new Set(kids.map(child => names.get(child.to)).filter(Boolean))]
  if (status === 'cancelled') return '已取消' + (text(work.reason) !== '' ? '：' + clean(work.reason).slice(0, 60) : '')
  const done = status === 'closed' || status === 'verified'
  if (done) {
    const checked = work.verified === true ? '，已核对' : ''
    if (kidNames.length > 0) return kidNames.join('、') + '做完' + checked + '，' + (to !== '' ? to + '已交回' : '已交回') + (from !== '' ? ' ' + from : '')
    return (to !== '' ? to : '接手的 Bot') + '已完成' + checked + (from !== '' ? '，已交回 ' + from : '')
  }
  if (status === 'needs-review') return (to !== '' ? to : '接手的 Bot') + '交了结果，等' + (from !== '' ? ' ' + from : '') + '核对'
  if (status === 'paused') return '暂停中' + (to !== '' ? '，在' + to + '那里' : '')
  const doing = kidNames.length > 0 ? kidNames.join('、') : to
  return (doing !== '' ? doing + '在做' : '进行中') + (from !== '' ? '，做完交回 ' + from : '')
}

// One plain sentence a person reads for a problem-list row (t212): no checklist
// number, no t/D/#W ids, no commit ids, no screenshot names.
function plainProblem(title, status) {
  const strip = value => String(value ?? '')
    .replace(/[（(][^（）()]*(?:\b(?:t\d{2,4}|D-\d+)|#W\d+)\b[^（）()]*[)）]/g, '')
    .replace(/(?:\b(?:t\d{2,4}|D-\d+)|#W\d+)\b/g, '')
    .replace(/\b[0-9a-f]{9,40}\b/g, '')
    .replace(/[\w.*-]*\.png\b/g, '')
    .replace(/第\s*\d+\s*条/g, '')
    .replace(/#(\d+)\b/g, '第$1号')
    .replace(/[。；;]?\s*与\s*\d+\s*一起做/g, '')
    .replace(/[（(]\s*[)）]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s+([，。；：、）)])/g, '$1')
    .replace(/([（(])\s+/g, '$1')
    .trim()
  let name = strip(title).replace(/[。．.]$/, '')
  const st = strip(status)
  let state
  if (/要改回/.test(st)) state = '之前理解错了，要改回'
  else if (/未全部/.test(st)) state = '还没全部改完'
  else if (/未核对/.test(st)) state = /代码已改/.test(st) ? '代码改好了，还没在屏幕上核对' : '还没核对'
  else if (/已合/.test(st)) state = '已合进本地测试线'
  else if (/代码已改/.test(st) && /屏幕已核对|屏幕已看到|屏幕已/.test(st)) state = '已改好，屏幕上核对过'
  else if (/^代码已改/.test(st)) state = '代码改好了，还没在屏幕上核对'
  else if (/已修好|跑通|已核对|看到已|屏幕已核对/.test(st)) state = '已修好，屏幕上核对过'
  else if (/未开始/.test(st)) state = '还没开始'
  else if (/新加/.test(st)) state = '新加的，还没开始'
  else if (/只定了做法/.test(st)) state = '只定了做法，还没做'
  else if (/^未设/.test(st)) state = '还没设置'
  else if (/^未/.test(st)) state = '还没做'
  else if (/看过主要界面/.test(st)) state = '看过一遍，还有几处要改'
  else if (/已做，并入/.test(st)) state = '已做，放在右边栏'
  else state = st.split(/[。；;]/)[0]
  return state ? name + '：' + state : name
}

function parseProblemList(markdown) {
  const items = []
  let section = ''
  for (const line of String(markdown ?? '').split('\n')) {
    const heading = /^##\s+(.+)$/.exec(line)
    if (heading) { section = heading[1].trim(); continue }
    const row = /^\|\s*(\d+)\s*\|([^|]*)\|([^|]*)\|\s*$/.exec(line)
    if (!row) continue
    const title = row[2].trim()
    const status = row[3].trim()
    const done = /已修好|跑通|已核对|看到已|屏幕已核对/.test(status) && !/未核对|未全部|要改回/.test(status)
    items.push({ id: row[1], section, title, status: clean(status), done, plain: plainProblem(title, status) })
  }
  return items
}

export function installMatters(rt) {
  const { state } = rt
  async function mattersView() {
    const names = new Map()
    const bots = state.bots ?? {}
    for (const bot of Array.isArray(bots) ? bots : Object.values(bots)) if (bot?.id) names.set(bot.id, bot.name)
    // Open hand-offs are keyed by id and carry no id field; use the key so children find their parent.
    const withKey = store => Object.entries(store ?? {}).filter(([, work]) => work).map(([key, work]) => ({ ...work, id: work.id ?? key }))
    const open = withKey(state.works)
    const closed = withKey(state.closedWorks)
    const all = [...open.map(work => ({ ...work, open: true })), ...closed.map(work => ({ ...work, open: false }))]
    const byId = new Map(all.map(work => [work.id, work]))
    const childrenOf = id => all.filter(work => work.parent === id)
    const cards = all.filter(work => !work.parent).map(work => {
      const children = childrenOf(work.id)
      return {
        id: work.id,
        title: shortName(work, byId) || '一件事',
        project: text(work.project) || 'Anbot 项目',
        to: names.get(work.to) ?? '',
        from: names.get(work.from) ?? '',
        sentence: statusSentence(work, names, children),
        ended: !work.open,
        at: Number.isFinite(work.at) ? work.at : null,
        parts: children.length,
      }
    }).sort((a, b) => (b.at ?? 0) - (a.at ?? 0))
    let files = []
    try {
      const root = rt.teamFolder?.() ?? join(rt.home, 'workspace')
      const dir = join(root, 'reports')
      const entries = await readdir(dir, { withFileTypes: true })
      for (const entry of entries) {
        if (!entry.isFile() || entry.name.startsWith('.')) continue
        const info = await stat(join(dir, entry.name)).catch(() => null)
        let lines = null
        let preview = []
        if (/\.(md|txt)$/i.test(entry.name) && info && info.size < 2_000_000) {
          const body = await readFile(join(dir, entry.name), 'utf8')
          lines = body.split('\n').length
          preview = body.split('\n').map(line => line.replace(/^#+\s*/, '').replace(/[*`>|]/g, '').trim()).filter(Boolean).slice(0, 6)
        }
        files.push({ name: entry.name, path: 'reports/' + entry.name, size: info?.size ?? 0, mtime: info?.mtimeMs ?? null, lines, preview })
      }
      files.sort((a, b) => a.name.localeCompare(b.name))
    } catch { files = [] }
    let problems = []
    try {
      problems = parseProblemList(await readFile(join(rt.home, 'problem-list.md'), 'utf8'))
    } catch { problems = [] }
    return { cards, files, problems }
  }
  Object.assign(rt, { mattersView })
  installMatterCreate(rt)
}

// 新建事项 (t218): the person, or a Bot, opens a 事项 with a short name and a goal. It is
// an ordinary hand-off (state.works) from the Bot one tier up: Chief → 负责人, a 负责人 →
// its professional Bots. Reference files are copied into the 事项's own folder.
function installMatterCreate(rt) {
  const { state } = rt
  const botsOf = () => {
    const bots = state.bots ?? {}
    return (Array.isArray(bots) ? bots : Object.values(bots)).filter(bot => bot && typeof bot.id === 'string')
  }
  const mainIds = () => (Array.isArray(state.mainBotIds) && state.mainBotIds.length > 0 ? state.mainBotIds : (state.mainBotId ? [state.mainBotId] : []))
  const safeFolder = value => String(value ?? '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40) || '一件事'
  async function matterOptions() {
    const mains = mainIds()
    const chief = mains[0]
    const bots = botsOf()
    const leads = bots.filter(bot => mains.includes(bot.id) && bot.id !== chief).map(bot => ({ id: bot.id, name: bot.name }))
    const pros = bots.filter(bot => !mains.includes(bot.id)).map(bot => ({ id: bot.id, name: bot.name, managers: Array.isArray(bot.managers) ? bot.managers : [] }))
    const root = rt.teamFolder?.() ?? join(rt.home, 'workspace')
    let projects = []
    try {
      projects = (await readdir(root, { withFileTypes: true })).filter(entry => entry.isDirectory() && !entry.name.startsWith('.')).map(entry => entry.name)
    } catch { projects = [] }
    return { chief, leads, pros, projects }
  }
  async function createMatter(body) {
    const name = text(body?.name)
    if (name === '') return { ok: false, error: '请填写名称' }
    const goal = text(body?.goal)
    const options = await matterOptions()
    const to = typeof body?.to === 'string' && body.to !== '' ? body.to : (options.leads[0]?.id ?? options.pros[0]?.id)
    if (to === undefined) return { ok: false, error: '没有可以交给的 Bot' }
    const from = options.chief
    const projects = Array.isArray(body?.projects) ? body.projects.map(text).filter(Boolean) : []
    const id = randomUUID()
    const root = rt.teamFolder?.() ?? join(rt.home, 'workspace')
    const folder = join(root, '事项', safeFolder(name), '参考资料')
    const saved = []
    const files = Array.isArray(body?.files) ? body.files : []
    if (files.length > 0) {
      await mkdir(folder, { recursive: true })
      for (const file of files) {
        if (typeof file?.name !== 'string' || typeof file?.base64 !== 'string') continue
        const safe = file.name.replace(/[\\/]/g, '_').slice(0, 120)
        await writeFile(join(folder, safe), Buffer.from(file.base64, 'base64'))
        saved.push('事项/' + safeFolder(name) + '/参考资料/' + safe)
      }
    }
    const lines = [name]
    if (goal !== '') lines.push('目标：' + goal)
    if (projects.length > 0) lines.push('关联项目：' + projects.join('、'))
    if (saved.length > 0) lines.push('参考资料：' + saved.join('、'))
    const record = await rt.openWork(id, { from, to, goal: goal !== '' ? goal : name })
    if (record !== undefined) {
      record.matterName = name
      if (goal !== '') record.matterGoal = goal
      if (projects.length > 0) record.project = projects.join('、')
      if (saved.length > 0) record.references = saved
      await rt.save?.()
    }
    let delivered = false
    try {
      await rt.deliver({ fromId: from, toId: to, text: lines.join('\n'), role: 'request', exchangeId: id, ...(record?.ref ? { workRef: record.ref } : {}) })
      delivered = true
    } catch { delivered = false }
    return { ok: true, id, delivered }
  }
  Object.assign(rt, { matterOptions, createMatter })
}
