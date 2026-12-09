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

// A short, clear 事项 name (t217/t219): the name the person or Bot gave it, else a short
// name drawn from the hand-off text (the request in the pair ledger, the intent, the goal).
const CJK = /[\u4e00-\u9fff]/
const verbBefore = (s, i) => /(调研|介绍|说明)\s*$/.test(s.slice(0, i).replace(/^(?:主题|问题)\s*[：:]\s*/, ''))
function nameFromText(raw) {
  const body = String(raw ?? '').split(/\n\s*\[Acceptance\]/)[0]
  // 「自修复工单（…）。\n\n问题（重复出现）：<what broke>」: name it by what broke.
  const repair = /^自修复(?:工单|任务)[^\n]*\n+\s*问题[^：:\n]*[：:]\s*([^。\n]{2,30})/.exec(body)
  if (repair) return '自修复：' + repair[1].trim()
  let s = body.split('\n').find(l => l.trim() !== '') ?? ''
  // A generic opener ("极小只读核对，本轮现跑，只做这一件事：") says nothing: use the lines under it.
  if (/[：:]\s*$/.test(s) && /只读|核对|只做这一件事/.test(s)) {
    const lines = body.split('\n')
    const rest = lines.slice(lines.indexOf(s) + 1).map(l => l.replace(/^\s*(?:\d+[)）.、]|[-*])\s*/, '').trim()).filter(Boolean)
    const report = rest.find(l => /^回报/.test(l))
    s = report ?? rest.join(' ')
  }
  s = s.replace(/^回报(?:一句话|一个数)?[：:]?\s*/, '')
  s = s.replace(/\x60([^\x60]*)\x60/g, (m, inner) => inner.split(/\s+/).filter(t => t.includes('/')).map(t => t.replace(/\/$/, '')).join(' '))
  s = s.replace(/\/(?:private\/)?tmp\/\S*?\/bot\/workspace\//g, '')
  s = s.replace(/[（(][^（）()]*[)）]/g, '')
  const plain = s.replace(/[「」《》"“”]/g, '').trim()
  if ([...plain].length <= 20 && CJK.test(plain) && !/[：:，,。]/.test(plain)) return plain
  for (const m of s.matchAll(/《([^》]{2,24})》|「([^」]{2,24})」/g)) {
    const q = m[1] || m[2]
    if (CJK.test(q) || verbBefore(s, m.index)) {
      const before = s.slice(0, m.index).replace(/^(?:主题|问题)\s*[：:]\s*/, '')
      const verb = /(调研|介绍|说明)\s*$/.exec(before)?.[1] ?? ''
      return (verb + ' ' + q).trim()
    }
  }
  s = plain
  const label = /^([^：:]{1,16})[：:]\s*(.+)$/.exec(s)
  if (label && !/^(?:自修复工单|自修复任务)$/.test(label[1])) s = label[2]
  s = s.replace(/^这是\s*#W\d+\s*的重派\s*[。：:]?/, '')
  let prev
  do {
    prev = s
    s = s.replace(/^(?:用户(?:想|要)|要|一份|一个|关于|第二份|中文|新开一单|派一单(?:正式工单|小事)?(?:给负责人)?|正式工单|极小事实核对|只做这一件事|小活|不要改文件|请|立刻|现跑一次|让|由|负责人安排|调研员)[，,：:]?\s*/, '')
  } while (s !== prev)
  s = s.split(/[。！？!?]/)[0]
  const parts = s.split(/[，,；;]/).map(p => p.trim()).filter(Boolean)
  let c = parts[0] ?? s
  if ([...c].length < 6 && parts[1]) c = c + '，' + parts[1]
  c = c.replace(/\s+/g, ' ').replace(/^(用|把)\s*/, '').trim()
  if ([...c].length > 30) {
    const cut = [...c].slice(0, 30).join('')
    const sp = cut.lastIndexOf(' ')
    c = sp > 8 ? cut.slice(0, sp) : cut
  }
  return c
}
const GENERIC_NAME = /^(?:只读|极小|小活|只做|本轮|事实核对|原始输出|文件不存在)/
const goodName = name => name !== '' && !GENERIC_NAME.test(name) && !/exit/i.test(name) && [...name].length >= 3 && (CJK.test(name) || /reports/.test(name))

function shortName(work, byId, requestOf = () => '') {
  const given = text(work.matterName)
  if (given !== '') return given
  const parent = work.parent ? byId.get(work.parent) : null
  const own = nameFromText(requestOf(work.id))
  if (goodName(own)) return own
  const intent = work.intent ?? parent?.intent ?? null
  const object = text(intent?.object)
  if (object !== '' && object !== 'not stated' && !/^(the |a )/i.test(object)) return clean(object).slice(0, 30)
  const fromParent = parent ? nameFromText(requestOf(parent.id)) : ''
  if (goodName(fromParent)) return fromParent
  const goal = nameFromText(text(work.goal) || text(intent?.wants))
  if (goodName(goal)) return goal
  return ''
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
  // The hand-off text a 事项 was opened with, from the pair ledger (no second store).
  const requestOf = id => {
    try {
      const record = rt.exchangeById?.(id)
      return typeof record?.text === 'string' ? record.text : ''
    } catch { return '' }
  }
  const sessionState = work => {
    const status = work.status ?? work.state
    if (status === 'cancelled') return '已取消'
    if (!work.open) return '已完成'
    if (status === 'paused') return '暂停中'
    if (status === 'needs-review' || status === 'need_input') return '等核对'
    return '运行中'
  }
  async function mattersView(body = {}) {
    if (rt.featureEnabled?.('anbot:matters') === false) return { cards: [], files: [], problems: [] }
    const viewer = typeof body?.viewer === 'string' ? body.viewer : ''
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
    // Each Bot's 我的事项 is independent (t221): Chief lists only what Chief assigned;
    // a 负责人 lists only what that 负责人 assigned to its professional Bots.
    // A matter handed *to* the viewer from the tier above belongs on the assigner's list.
    const mains = Array.isArray(state.mainBotIds) && state.mainBotIds.length > 0 ? state.mainBotIds : (state.mainBotId ? [state.mainBotId] : [])
    const chief = mains[0]
    const sessionOf = (work, fallbackName) => {
      let name = shortName(work, byId, requestOf)
      if (!goodName(name)) name = fallbackName
      return {
        id: work.id,
        botId: work.to ?? '',
        botName: names.get(work.to) ?? '',
        name: name || '交给' + (names.get(work.to) ?? 'Bot') + '的会话',
        state: sessionState(work),
        open: work.open,
        at: Number.isFinite(work.at) ? work.at : null,
      }
    }
    const cards = all.filter(work => {
      if (viewer === '') return false
      if (viewer === chief) return !work.parent && work.from === chief
      // 负责人: every hand-off this 负责人 made, including ones nested under a Chief 事项.
      return work.from === viewer
    }).map(work => {
      const children = childrenOf(work.id)
      const title = shortName(work, byId, requestOf) || ((names.get(work.to) ?? '') !== '' ? '交给' + names.get(work.to) + '的事项' : '未命名事项')
      // The sessions doing this 事项: each hand-off one tier down, else the hand-off itself.
      const sessions = children.length > 0 ? children.map(child => sessionOf(child, title)) : [sessionOf(work, title)]
      return {
        id: work.id,
        title,
        sessions,
        running: sessions.filter(item => item.state === '运行中').length,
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
    // Anbot's own problem list belongs to Chief's 我的事项 only (t221: each Bot's 事项 is its own).
    if (viewer !== chief) problems = []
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
    const viewer = typeof body?.from === 'string' ? body.from : ''
    const known = [options.chief, ...options.leads.map(bot => bot.id)]
    const from = known.includes(viewer) ? viewer : options.chief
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
  // 「标记完成」 in a session row's 任务操作 menu (t220): closes that hand-off the way it
  // closes when its result comes back, so it moves to 已结束.
  async function completeMatterSession(body) {
    const id = typeof body?.id === 'string' ? body.id : ''
    const work = id !== '' ? state.works?.[id] : undefined
    if (work === undefined || typeof rt.closeWork !== 'function') return { ok: false, error: '这个会话已经结束了' }
    rt.closeWork(id, work.name ?? 'matter', '由用户在「我的事项」里标记完成。', { by: 'user' })
    await rt.save?.()
    return { ok: true }
  }
  Object.assign(rt, { matterOptions, createMatter, completeMatterSession })
}
