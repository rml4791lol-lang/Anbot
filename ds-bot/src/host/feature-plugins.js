// Anbot's own features as plugins in the one Bot plugin runtime (t232).
// Each feature is a native plugin with an id, a Chinese name and a one-line description. It shows
// on the 插件 page as its own entry and can be switched off there; code that belongs to the
// feature asks `rt.featureEnabled(id)` (host) or `roster.plugins.features[id]` (client).
// Features that own tools list them in `toolPrefixes`, so the runtime's per-Bot off switch hides them.
export const FEATURES = [
  { id: 'anbot:native-sidebar', name: 'Native sidebar', zh: '原生侧栏', description: 'Puts the Bot team in the sidebar DSH already draws: one row per Bot, each Bot\'s own page, and an identity chip in the chat header. Off: Anbot\'s own left column comes back.', zhDescription: '把 Bot 团队放进 DSH 自己的侧栏：每个 Bot 一个入口、各自的页面，聊天标题栏里有身份标记。关闭：Anbot 自己的左栏回来。', category: 'productivity' },
  { id: 'anbot:notify', name: 'Notifications', zh: '通知', description: 'Tells you when a Bot replied or is waiting on you while the window is not in front.', zhDescription: '窗口不在前面时，有 Bot 回复或在等你，就提醒你。', category: 'productivity' },
  { id: 'anbot:details', name: 'Details panel', zh: '详情面板', description: 'The details, X-Ray and browser panel of a Bot.', zhDescription: '一个 Bot 的详情、X-Ray 和浏览器面板。', category: 'productivity' },
  { id: 'anbot:reply-view', name: 'Reply view', zh: '回复展示/思考栏', description: 'The one-line thinking bar under a reply.', zhDescription: '回复下面那条一行的思考/过程栏。', category: 'productivity' },
  { id: 'anbot:star-map', name: 'Star map', zh: '星图', description: 'The star map of a conversation.', zhDescription: '对话的星图。', category: 'productivity', toolPrefixes: ['read_star_map'] },
  { id: 'anbot:usage', name: 'Usage', zh: '用量/额度', description: 'The usage page.', zhDescription: '用量页面。', category: 'productivity' },
  { id: 'anbot:insights', name: 'Runtime insights', zh: '运行自省', description: 'Anbot keeps a line per turn and a digest per day: failures, stuck turns, the slowest turn, the fullest context. Switched off, the page and the Bot-side reads go away; the record keeps being written, because it is the record of what went wrong.', zhDescription: 'Anbot 每回合记一行、每天记一份摘要：失败、卡住、最慢的一回合、占用最高的上下文。关掉后页面与 Bot 侧的读取消失，记录照写——它记的是出过什么问题。', category: 'productivity', perBot: true },
  { id: 'anbot:schedules', name: 'Scheduled tasks', zh: '定时任务', description: 'Bots can create and edit scheduled tasks.', zhDescription: 'Bot 可以建和改定时任务。', category: 'productivity', toolPrefixes: ['schedule_'], perBot: true },
  { id: 'anbot:workbench', name: 'Workbench', zh: '工作台模块', description: 'The workbench and its modules.', zhDescription: '工作台和里面的模块。', category: 'productivity' },
  { id: 'anbot:memory', name: 'Memory', zh: '记忆', description: 'Bots remember, recall and forget; the memory library.', zhDescription: 'Bot 记住、想起、忘掉；记忆库页面。', category: 'productivity', toolPrefixes: ['bot_remember', 'bot_recall', 'bot_forget'], perBot: true },
  { id: 'anbot:memory-auto', name: 'Session memory', zh: '会话记忆', description: 'On: what a Bot learns about the work in one folder is kept by dsh-auto-memory, and who you are and what the team agreed stay in the Bot memory. Off: every memory entry goes to the Bot memory, as before, and the provider stays invisible.', zhDescription: '开启：Bot 在一个工作目录里学到的活相关事实由 dsh-auto-memory 保存，你是谁、团队约定了什么仍然留在 Bot 记忆里。关闭：所有记忆仍旧写进 Bot 记忆，与今天一致，provider 不露面。', category: 'productivity', defaultEnabled: false },
  { id: 'anbot:memory-tidy', name: 'Memory tidy', zh: '记忆整理', description: 'Tidies memory in the background.', zhDescription: '后台整理记忆。', category: 'productivity' },
  { id: 'anbot:context-compaction', name: 'Context compaction', zh: '上下文压缩', description: 'Condenses a long conversation in place and keeps the user\'s own messages word for word. Switched off, a long conversation moves on to a fresh part instead, and the handoff still carries those messages word for word; pruning oversized tool results, which asks no model, goes on either way.', zhDescription: '长对话就地压缩，你说过的话逐字保留。关掉后不再就地压缩：长对话改为换到新的一段，你的原话仍然逐字带过去。裁剪过大的工具输出不用模型、不会丢东西，开关两态都照常。', category: 'productivity' },
  { id: 'anbot:skills', name: 'Skills', zh: '技能', description: 'The skills card in Bot settings.', zhDescription: 'Bot 设置里的技能卡。', category: 'productivity' },
  { id: 'anbot:skill-setup', name: 'Skill setup between Bots', zh: '技能按需配置', description: 'A Main Bot or manager sets the skills of another Bot.', zhDescription: 'Chief 或负责人给别的 Bot 配技能。', category: 'productivity' },
  { id: 'anbot:self-repair', name: 'Self repair', zh: '自我修复', description: 'Finds stuck or failing work and repairs it.', zhDescription: '发现卡住或失败的活，自己检查并修好。', category: 'productivity' },
  { id: 'anbot:files', name: 'Files', zh: '文件与工作区', description: 'The files page of the workspace.', zhDescription: '工作区的文件页面。', category: 'productivity' },
  { id: 'anbot:connectors', name: 'Connectors', zh: '连接器', description: 'The connectors page.', zhDescription: '连接器页面。', category: 'productivity' },
  { id: 'anbot:team', name: 'Team setup', zh: '团队与负责人', description: 'Bots create, remove and group Bots.', zhDescription: 'Bot 建、删、分组 Bot（列出和修改 Bot 不受影响）。', category: 'productivity', toolPrefixes: ['create_bot', 'delete_bot', 'set_main_bot', 'create_group', 'update_group', 'delete_group', 'group_todo', 'post_to_group'], perBot: true },
  { id: 'anbot:dispatch', name: 'Hand-offs', zh: '派活', description: 'Bots hand work to each other and answer it.', zhDescription: 'Bot 之间派活、回问、交回、取消。', category: 'productivity', toolPrefixes: ['delegate_work', 'ask_back', 'answer_work', 'cancel_work', 'note_bot', 'stop_bot'], perBot: true },
  { id: 'anbot:matters', name: 'Matters', zh: '事项', description: 'Lists hand-offs as matters with their state.', zhDescription: '把派出的活整理成事项和进度。', category: 'productivity' },
  { id: 'anbot:my-matters', name: 'My matters panel', zh: '我的事项面板', description: 'The 我的事项 panel in the right sidebar.', zhDescription: '右边栏的「我的事项」面板。', category: 'productivity' },
  { id: 'anbot:new-matter', name: 'New matter form', zh: '新建事项表单', description: 'The + button and form for a new matter.', zhDescription: '「+」按钮和新建事项表单。', category: 'productivity' },
  { id: 'anbot:subagents', name: 'Subagents and Agent Teams', zh: '子智能体与团队协作', description: 'Bots may start their own DSH subagents and Agent Teams teammates. A subagent ends with the conversation part that started it and cannot be watched or stopped from the sidebar; for long work use a workflow or hand it to another Bot. Takes effect for new conversations. Off by default.', zhDescription: 'Bot 可以自己开 DSH 子智能体和团队协作的同伴。子智能体会随发起它的那一段对话结束，侧栏看不到也停不了；长时间的活请用工作流，或派给别的 Bot。对新开的对话生效。默认关。', category: 'productivity', perBot: true, defaultEnabled: false },
  { id: 'anbot:lead-executes', name: 'Main Bot works directly', zh: '主 Bot 直接动手', description: 'The Main Bot may read and write files and run commands itself instead of only handing the work to professional Bots. Specialist work still goes to the Bot for that domain. Off by default.', zhDescription: '主 Bot 可以自己读写文件、跑命令，不再只把活派给专业 Bot；专家域的工作仍然交给对应的 Bot。默认关。', category: 'productivity', perBot: true, defaultEnabled: false },
]

export function install(rt) {
  for (const feature of FEATURES) {
    rt.plugins?.registerNative?.({
      id: feature.id,
      name: feature.name,
      description: feature.description,
      category: feature.category,
      author: 'Anbot',
      supportsPerBot: feature.perBot === true,
      defaultEnabled: feature.defaultEnabled !== false,
      toolPrefixes: feature.toolPrefixes ?? [],
      locales: { zh: { name: feature.zh, description: feature.zhDescription } },
      mount: () => ({ dispose: () => {} }),
    })
  }
  rt.featureEnabled = id => rt.plugins?.featureEnabled?.(id) !== false
  rt.featureEnabledFor = (botId, id) => rt.plugins?.featureEnabledFor?.(botId, id) === true
}
