// Demo data in the shapes the real client reads (sources.js, sidebar.js, text.js, schedules.js,
// plugins-page.js, phone-page.js). Bots, sessions, tasks, plugins and modules are examples; the
// shapes are the real ones, so the real pages open on them unchanged.
const at = (day, hour = 9) => Date.parse(`2026-12-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:00:00+08:00`)

const bot = (id, name, role, shape, extra = {}) => ({
  id, name, role, avatar: { shape }, instructions: '', createdAt: at(20), createdBy: null, capabilities: [], packs: [], tasks: [], ...extra,
})

export const BOTS = [
  bot('bot-anbot', 'Anbot', '沟通', 'anbot', { grade: 'A', model: 'deepseek-v4', instructions: '跟人说话，整理团队，别替别人下结论。' }),
  bot('bot-chef', '厨师', '内容', 'chef', { createdBy: 'bot-anbot', grade: 'A', model: 'deepseek-v4', workDir: '~/Anbot/团队/内容', instructions: '定选题、写脚本，验每个人交上来的东西。' }),
  bot('bot-astro', '宇航员', '工程', 'astro', { createdBy: 'bot-anbot', grade: 'A', model: 'deepseek-v4', workDir: '~/Anbot/团队/工程', instructions: '管工程线：改窄屏、维护、进化。' }),
  bot('bot-detective', '侦探', '研究', 'detective', { createdBy: 'bot-anbot', grade: 'B', model: 'deepseek-v4', workDir: '~/Anbot/团队/研究', instructions: '看竞品、做对比，给出有出处的研究。' }),
  bot('bot-painter', '画师', '分镜', 'painter', { createdBy: 'bot-chef', managers: ['bot-chef', 'bot-astro'], grade: 'C', model: 'deepseek-v4-flash', skillShortlist: ['storyboard', 'imagegen'], instructions: '按脚本画分镜，标景别和时长。' }),
  bot('bot-editor', '编辑', '校对', 'scarf', { createdBy: 'bot-chef', managers: ['bot-chef'], grade: 'F', model: 'deepseek-v4-flash', skillShortlist: ['proofread'] }),
  bot('bot-barista', '咖啡师', '粗剪', 'barista', { createdBy: 'bot-chef', managers: ['bot-chef'], grade: 'F', model: 'deepseek-v4-flash' }),
  bot('bot-narrator', '旁白', '配音', 'headphone', { createdBy: 'bot-chef', managers: ['bot-chef'], grade: 'F', model: 'deepseek-v4-flash' }),
  bot('bot-engineer', '工程师', '开发', 'overalls', { createdBy: 'bot-astro', managers: ['bot-astro'], grade: 'B', model: 'deepseek-v4' }),
  bot('bot-dalaran', '达拉然工程师', '前端', 'wizard', { createdBy: 'bot-astro', managers: ['bot-astro'], grade: 'A', model: 'deepseek-v4' }),
  bot('bot-keeper', '守夜人', '维护', 'nightcap', { createdBy: 'bot-astro', managers: ['bot-astro'], grade: 'A', model: 'deepseek-v4-flash' }),
  bot('bot-gardener', '园丁', '记忆', 'gardener', { createdBy: 'bot-astro', managers: ['bot-astro'], grade: 'B', model: 'deepseek-v4-flash' }),
  bot('bot-scout', '侦察员', '调研', 'raincoat', { createdBy: 'bot-detective', managers: ['bot-detective', 'bot-anbot'], grade: 'E', model: 'deepseek-v4-flash' }),
  bot('bot-assessor', '测评员', '盲测', 'glasses', { createdBy: 'bot-anbot', managers: ['bot-anbot', 'bot-chef', 'bot-astro', 'bot-detective'], grade: 'A', model: 'deepseek-v4-flash' }),
  bot('bot-steno', '速记员', '记录', 'skater', { createdBy: 'bot-chef', managers: ['bot-chef'], grade: 'C', archived: true, model: 'deepseek-v4-flash' }),
]

export const ROOMS = [
  { id: 'room-release', name: '发布组', members: ['bot-chef', 'bot-painter', 'bot-editor'], admin: 'bot-chef', createdAt: at(22) },
]

// The catalog as the host serves it (src/host/models.js): a model's ref, the provider that
// serves it, and its name. `label` is the usage page's short form.
export const MODELS = [
  { ref: 'deepseek-v4', provider: 'deepseek', providerName: 'DeepSeek', id: 'deepseek-v4', name: 'DeepSeek V4', label: 'DeepSeek V4', needsKey: false },
  { ref: 'deepseek-v4-flash', provider: 'deepseek', providerName: 'DeepSeek', id: 'deepseek-v4-flash', name: 'DeepSeek V4 Flash', label: 'DeepSeek V4 Flash', needsKey: false },
]

export const PHONE = {
  server: '', on: true, status: 'online', error: null, pairing: null,
  phones: [{ id: 'phone-1', name: 'an 的手机', kind: 'app', connected: true, pairedAt: '2026-11-30T10:12:00+08:00' }],
}

export const ROSTER = {
  revision: 1,
  mainBotId: 'bot-anbot',
  mainBotIds: ['bot-anbot', 'bot-chef', 'bot-astro', 'bot-detective'],
  bots: BOTS,
  rooms: ROOMS,
  agents: [],
  sections: [],
  exchangeTurns: {},
  questions: {},
  views: {},
  btwCards: {},
  sideChats: {},
  learning: {},
  secrets: [],
  capabilities: [],
  capabilityStatuses: {},
  phone: PHONE,
  secretRequests: {},
  connectorRequests: {},
  mailRequests: {},
  models: MODELS,
  defaultModel: 'deepseek-v4',
  modelsKey: null,
  prefs: {},
  plugins: {},
  memory: true,
}

// What each Bot's chat shows as its last line, and the turns of the conversation the prototype opens.
export const CHATS = {
  'bot-anbot': [['bot', '侦探那边卡住：侦察员缺 3 家资料。你要我催一下，还是先放着？'], ['user', '先放着，等它自己找。'], ['bot', '好。厨师那边的分镜今天能出第 3 版。']],
  'bot-chef': [['bot', '分镜画师在画第 3 版。长文拆卡我验过了，编辑要返一次工。'], ['user', '旁白最近怎么样？'], ['bot', '还没有证据，我不替它说话。先给它派两单小的。']],
  'bot-astro': [['bot', '窄屏设置页改到一半，今晚能交。工程师的证据攒够了，等你选分支。']],
  'bot-detective': [['bot', '13 个产品的目录隔离对比出了初稿。侦察员卡在 3 家的资料上，我换个来源。']],
  'bot-painter': [['bot', '第 3 版分镜画到第 12 张，还差 4 张。']],
  'bot-editor': [['bot', '校对稿交上去了，等厨师过目。']],
  'bot-barista': [['bot', '刚到，还没接过活。先给我两单小的练手。']],
  'bot-narrator': [['bot', '手头空着，在听别人的样片找感觉。']],
  'bot-engineer': [['bot', '证据攒够了，在等选分支。']],
  'bot-dalaran': [['bot', '窄屏设置页改到一半，今晚能交。']],
  'bot-keeper': [['bot', '夜里巡一遍 worktree，白天睡。']],
  'bot-gardener': [['bot', '记忆合并完了，没有冲突。']],
  'bot-scout': [['bot', '卡在 3 家资料上：两家要登录，一家打不开。']],
  'bot-assessor': [['bot', '盲测跑到第 20 个用例，还剩 6 个。']],
  'room-release': [['bot', ' chef：今天抖音 09:00 那条已发，小红书那条等人过目。']],
}

const RUNNING = new Set(['bot-painter', 'bot-dalaran', 'bot-assessor'])

export function buildSessions() {
  const byId = {}
  for (const item of [...BOTS, ...ROOMS]) {
    const lines = CHATS[item.id] ?? [['bot', '还没有对话。']]
    byId[item.id] = {
      id: item.id,
      title: item.name,
      displayTitle: item.name,
      updatedAt: at(4, 10) - Object.keys(byId).length * 60000,
      blank: false,
      running: RUNNING.has(item.id),
      retainedBy: { mainView: item.id === 'bot-anbot' ? 1 : 0 },
      projectionValues: { turnOutline: lines.map(([who, text], index) => ({ turn: index + 1, prompt: who === 'user' ? text : '', response: who === 'bot' ? text : '' })) },
    }
  }
  return { ids: Object.keys(byId), byId }
}

export function buildStatus() {
  return [...BOTS, ...ROOMS].map(item => [item.id, { running: RUNNING.has(item.id), completionUnread: false, pendingInteraction: undefined }])
}

export const ACTIVITY = { 'bot-painter': 'working', 'bot-dalaran': 'working', 'bot-assessor': 'working', 'bot-scout': 'waiting' }
export const WORK = { approvals: [], rooms: {}, waiting: {} }

// Scheduled tasks, as the service lists them (src/host/schedules.js): DSH runs each one, and it
// sends its prompt to the Bot's chat when it is due. Who wrote each task is the prototype's own
// field, for the 自动化 page: a task is Anbot's or a lead's to keep, not the person's.
export const SCHEDULES = { available: true, canPause: true, tasks: [
  // Anbot keeps one for itself, so the page's single New task button (drawn in the first
  // owner's section head) sits over Anbot's group, at the top of the list.
  { id: 't-anbot', sessionId: 'bot-anbot', botId: 'bot-anbot', title: '早间简报', prompt: '把昨晚各 Bot 的进展和今天要你定的事，整理成一条告诉我。', kind: 'daily', status: 'active', time: '08:30', scheduledAt: '2026-12-05T08:30:00+08:00', by: 'bot-anbot', last: '2026-12-04T08:30:00+08:00', lastOk: true },
  { id: 't-keeper', sessionId: 'bot-keeper', botId: 'bot-keeper', title: '夜里巡一遍 worktree', prompt: '巡一遍所有 worktree：有没有没提交的、有没有挂着的进程，写进维护记录。', kind: 'daily', status: 'active', time: '02:00', scheduledAt: '2026-12-05T02:00:00+08:00', by: 'bot-astro', last: '2026-12-04T02:00:00+08:00', lastOk: true },
  { id: 't-gardener', sessionId: 'bot-gardener', botId: 'bot-gardener', title: '合并记忆', prompt: '把今天各 Bot 的记忆合并，冲突列给我。', kind: 'daily', status: 'active', time: '04:30', scheduledAt: '2026-12-05T04:30:00+08:00', by: 'bot-astro', last: '2026-12-04T04:30:00+08:00', lastOk: true },
  { id: 't-scout', sessionId: 'bot-scout', botId: 'bot-scout', title: '看竞品更新', prompt: '看 13 个竞品的更新，值得跟进的写进清单。', kind: 'every', everySeconds: 21600, status: 'active', scheduledAt: '2026-12-04T12:00:00+08:00', by: 'bot-detective', last: '2026-12-04T06:00:00+08:00', lastOk: false },
  { id: 't-chef', sessionId: 'bot-chef', botId: 'bot-chef', title: '开拍前对一遍分镜', prompt: '开拍前把 12 张分镜和脚本逐张对一遍。', kind: 'at', status: 'active', scheduledAt: '2026-12-05T10:00:00+08:00', by: 'bot-chef', last: null, lastOk: null },
  { id: 't-assessor', sessionId: 'bot-assessor', botId: 'bot-assessor', title: '盲测', prompt: '跑一遍盲测用例，结果写给四个负责人。', kind: 'weekly', weekdays: [1, 3, 5], time: '18:00', status: 'paused', scheduledAt: '2026-12-07T18:00:00+08:00', by: 'bot-anbot', last: '2026-12-02T18:00:00+08:00', lastOk: true },
] }

// Plugins, as the manager lists them (host/plugins.js): Anbot's own modules are built in, and what
// is not installed can be. Names are the prototype's own; none is a third-party product.
export const PLUGINS = { managerAvailable: true, officialRegistryUrl: '', sources: [], slots: {}, catalog: { offline: true, errors: [], plugins: [] }, plugins: [
  { id: 'builtin:desk', name: '发布台', description: '多平台排期、账号和数据。', kind: 'builtin', builtin: true, installed: true, enabled: true, category: 'productivity', tags: ['模块'] },
  { id: 'builtin:files', name: '文件', description: '每个文件一个固定位置。', kind: 'builtin', builtin: true, installed: true, enabled: true, category: 'tools', tags: ['模块'] },
  { id: 'builtin:notes', name: '知识库', description: '资料、经验和你的规矩。', kind: 'builtin', builtin: true, installed: true, enabled: true, category: 'productivity', tags: ['模块'] },
  { id: 'builtin:automation', name: '自动化任务', description: '让 Bot 按点干活。', kind: 'builtin', builtin: true, installed: true, enabled: true, category: 'productivity', tags: ['任务'] },
  { id: 'builtin:memory', name: '记忆', description: '每个 Bot 记住自己的事。', kind: 'builtin', builtin: true, installed: true, enabled: true, category: 'productivity', tags: ['记忆'] },
  { id: 'dsh:video-desk', name: '视频台', description: '时间线、粗剪和配音。', kind: 'dsh', installed: false, enabled: false, category: 'tools', tags: ['模块', '视频'], installSpec: 'anbot-video-desk' },
  { id: 'dsh:board', name: '画板', description: '分镜和草图。', kind: 'dsh', installed: false, enabled: false, category: 'tools', tags: ['模块', '画板'], installSpec: 'anbot-board' },
  { id: 'dsh:circle', name: '朋友圈', description: 'Bot 发的内容和各自的生活。', kind: 'dsh', installed: false, enabled: false, category: 'other', tags: ['模块', '生活'], installSpec: 'anbot-circle' },
  { id: 'mcp:web-reader', name: '网页读取', description: '把一个网页读成正文。', kind: 'mcp', installed: true, enabled: true, desired: true, category: 'data', tags: ['读取'] },
] }

// The modules of 工作台. A module is a whole visual tool a person acts in while the Bots work on
// it; the column never grows with them. `page` is what its card opens; `line` is what it says now.
export const MODULES = [
  { id: 'desk', name: '发布台', what: '多平台排期、账号和数据', by: ['bot-chef', 'bot-painter', 'bot-editor'], on: true, line: '今天发 1 条 · 2 条等你过目' },
  { id: 'files', name: '文件', what: '每个文件一个固定位置', by: ['bot-keeper'], on: true, line: '3 个文件不在位' },
  { id: 'notes', name: '知识库', what: '资料、经验和你的规矩', by: ['bot-gardener'], on: true, line: '本周新增 12 条' },
  { id: 'sites', name: '网站', what: '你发布的站，谁在看', by: ['bot-dalaran'], on: true, line: '2 个站在线' },
  { id: 'video', name: '视频台', what: '时间线、粗剪和配音', by: ['bot-barista', 'bot-narrator'], on: false, plugin: 'dsh:video-desk' },
  { id: 'board', name: '画板', what: '分镜和草图', by: ['bot-painter'], on: false, plugin: 'dsh:board' },
  { id: 'circle', name: '朋友圈', what: 'Bot 发的内容和各自的生活', by: ['bot-chef'], on: false, plugin: 'dsh:circle' },
  { id: 'home', name: '家里', what: '空调、灯、扫地机', by: [], on: false, plugin: null },
]
