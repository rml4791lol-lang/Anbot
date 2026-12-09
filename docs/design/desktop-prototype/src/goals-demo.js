// Demo Goals in the real Goal shape (ds-bot/src/features/goals/host/goals.js): a Goal is a line on a lead's
// star map, a stage is a star, a task names the Bot that carries it, and evidence records
// have the fields task-evidence.js writes. Everything here is an example until a lead's own
// Goals exist; the view reads the shape, not this file.
// at(4, 11, 20) is 12-04 11:20; at(11, 28, 16, 45) is 11-28 16:45 (month, day, hour, minute).
const at = (...parts) => {
  const [a, b, c = 9, d = 0] = parts
  const [month, day, hour, minute] = parts.length === 4 ? [a, b, c, d] : [12, a, b, c]
  return Date.parse(`2026-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00+08:00`)
}
const clock = ms => { const d = new Date(ms); return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` }

// The newest records are written out; the rest are the task's routine checks, one a day back from `from`.
const records = (actor, from, count, recent, older) => {
  const rows = recent.map(([when, summary, state = 'executed']) => ({ id: `ev:${actor}:${when.join('-')}`, state, trust: state, kind: state, source: state === 'executed' ? 'tool-result' : 'assistant', at: at(...when), actor, summary }))
  const base = Date.parse(`${from}T09:00:00+08:00`)
  for (let k = count - recent.length; k >= 1; k--) {
    const when = base - (count - recent.length - k) * 86400000
    rows.push({ id: `ev:${actor}:${when}:${k}`, state: 'executed', trust: 'executed', kind: 'executed', source: 'tool-result', at: when, actor, summary: older(k) })
  }
  return rows
}
const task = (botId, title, status, evidence) => ({ botId, task: title, status, ...(evidence === undefined ? {} : { evidence }) })
const stage = (title, acceptance, status, tasks, extra = {}) => ({ title, acceptance, status, tasks, ...extra })

export const GOALS = [
  {
    id: 'goal-book-1', leadId: 'bot-chef', title: '书单视频', objective: '把 3 本书拍成 2 分钟的短视频。', acceptance: '三个平台都发出去了，都过审。', status: 'active', current: 2,
    stages: [
      stage('选题', '从 30 本书里选出 3 本能拍成 2 分钟视频的，每本写一句卖点。', 'passed', [task('bot-chef', '选 3 本书并写卖点', 'reported', records('bot-chef', '2026-11-25', 9, [[[11, 27, 10, 20], '3 本定了：讲方法的那本放第一'], [[11, 26, 17, 5], '第 2 轮筛掉 9 本，理由都记了'], [[11, 26, 15, 40], '初筛 30 本，标出 12 本候选']], k => `第 ${k} 批书翻完`))], { evidence: '3 本定了：讲方法的那本放第一。' }),
      stage('脚本', '每本 600 字讲稿，开头 3 秒给出结论，结尾留一个动作。', 'passed', [task('bot-chef', '写三篇讲稿', 'reported', records('bot-chef', '2026-11-29', 5, [[[12, 1, 14, 10], '三篇都定稿，厨师通读过'], [[12, 1, 10, 30], '第 2 篇开头重写：先给结论'], [[11, 30, 16, 45], '第 1 篇写完，厨师说结尾太空']], k => `第 ${k} 次改稿`))], { evidence: '三篇都定稿，厨师通读过。' }),
      stage('分镜', '每本书 4 张分镜，标明景别和时长；厨师按脚本逐张对。', 'active', [task('bot-painter', '画 12 张分镜', 'working', records('bot-painter', '2026-12-03', 5, [[[4, 11, 20], '第 3 版画到第 12 张，还差 4 张'], [[3, 16, 40], '第 2 版退回：景别太单一，全是近景', 'reported'], [[2, 9, 15], '第 1 版 12 张交上来，厨师逐张批注']], k => `第 ${k} 张分镜画完`))], { reworks: 1 }),
      stage('粗剪', '按分镜拼出 2 分 40 秒的粗剪，节奏跟着讲稿走。', 'pending', [task('bot-barista', '按分镜拼粗剪', 'pending')]),
      stage('字幕 · 配乐', '字幕逐句对齐人声；配乐压在人声下面 12 分贝。', 'pending', [task('bot-narrator', '字幕和配乐', 'pending')]),
      stage('盲测', '不告诉测评员书名和结论，看它能不能复述出重点。', 'pending', [task('bot-assessor', '盲测', 'pending')]),
      stage('发布', '抖音、小红书、视频号都发出去了，都过审。', 'pending', [task('bot-chef', '发布到三个平台', 'pending')]),
    ],
  },
  {
    id: 'goal-cards-1', leadId: 'bot-chef', title: '长文拆卡', objective: '把一篇长文拆成 9 张卡片发出去。', acceptance: '小红书和抖音都发了，都过审。', status: 'active', current: 1,
    stages: [
      stage('拆 9 张卡', '拆成 9 张卡，每张一个论点；论点能在原文里找到出处。', 'passed', [task('bot-chef', '拆 9 张卡', 'reported', records('bot-chef', '2026-11-30', 9, [[[1, 16, 20], '9 张卡都拆完了，厨师自己验过'], [[1, 15, 2], '第 7、8 张重写：论点像摘要，不像观点'], [[1, 11, 40], '前 3 张拆出来，厨师看过方向']], k => `第 ${k} 张卡拆完`))], { evidence: '9 张卡都拆完了，厨师自己验过。' }),
      stage('校对', '错别字、出处、字数逐张查；每张卡不超过 60 字。', 'active', [task('bot-editor', '逐张校对', 'reported', [
        { id: 'ev:bot-editor:1', state: 'executed', trust: 'executed', kind: 'executed', source: 'tool-result', at: at(4, 9, 50), actor: 'bot-editor', summary: '编辑交上校对稿，等厨师过目' },
        { id: 'ev:bot-editor:2', state: 'executed', trust: 'executed', kind: 'executed', source: 'tool-result', at: at(3, 17, 30), actor: 'bot-editor', summary: '第 4 张的出处核过，原文在第 3 节' },
        { id: 'ev:bot-editor:3', state: 'executed', trust: 'executed', kind: 'executed', source: 'tool-result', at: at(3, 15, 10), actor: 'bot-editor', summary: '查出错别字 6 处，已改' },
      ])]),
      stage('出图', '每张卡配一张图，风格和书单视频一致。', 'pending', [task('bot-painter', '给 9 张卡配图', 'pending')]),
      stage('发布', '小红书和抖音都发了，都过审。', 'pending', [task('bot-chef', '发布', 'pending')]),
    ],
  },
  {
    id: 'goal-voice-1', leadId: 'bot-chef', title: '旁白培养', objective: '让旁白从零攒到能评品级。', acceptance: '按证据评出品级，写进图鉴。', status: 'active', current: 0,
    stages: [
      stage('试音两单', '先录两段 30 秒的样音，厨师听过才算起步。', 'active', [task('bot-narrator', '录两段样音', 'pending')]),
      stage('攒首批证据', '两单都一次过，才够证据评品级。', 'pending', [task('bot-narrator', '接两单小的', 'pending')]),
      stage('定品级', '按证据评出品级，写进图鉴。', 'pending', [task('bot-chef', '评品级', 'pending')]),
    ],
  },
  {
    id: 'goal-narrow-1', leadId: 'bot-astro', title: '窄屏设置页', objective: '设置页在窄屏下不再挤。', acceptance: '随下一次版本更新发出去。', status: 'active', current: 1,
    stages: [
      stage('复现', '在 390 宽的窗口里把问题重现一遍，截图留底。', 'passed', [task('bot-astro', '复现并截图', 'reported', records('bot-astro', '2026-11-27', 4, [[[11, 30, 11, 0], '问题重现了：底栏三个按钮挤成一行'], [[11, 30, 10, 20], '试了三种窗口宽度，只有窄屏会坏'], [[11, 29, 19, 5], '读完设置页的布局代码']], k => `第 ${k} 次复现记录`))], { evidence: '问题重现了：底栏三个按钮挤成一行。' }),
      stage('改布局', '底栏在窄屏下改成竖排，按钮不小于 32。', 'active', [task('bot-dalaran', '改底栏布局', 'working', records('bot-dalaran', '2026-12-04', 5, [[[4, 10, 40], '改到一半：底栏已经竖排，按钮还差 2px'], [[3, 21, 15], '第一版改完，自测发现齿轮被挤出窗口', 'reported'], [[2, 18, 30], '定了方案：底栏竖排，账号只留头像']], k => `第 ${k} 次自测`))]),
      stage('自测', '390、768、1440 三个宽度各走一遍主要路径。', 'pending', [task('bot-engineer', '三个宽度自测', 'pending')]),
      stage('合并', '评审通过、测试全绿，才合进主干。', 'pending', [task('bot-astro', '合并', 'pending')]),
      stage('发布', '随下一次版本更新发出去。', 'pending', [task('bot-astro', '发布', 'pending')]),
    ],
  },
  {
    id: 'goal-evolve-1', leadId: 'bot-astro', title: '工程师进化', objective: '工程师攒够证据后选一个进化分支。', acceptance: '分支选定后，名字、形象和能力包一起换。', status: 'active', current: 1,
    stages: [
      stage('攒证据', '每个任务都要有验收记录；连续 30 次不出错才够 B。', 'passed', [task('bot-engineer', '按验收记录做事', 'reported', records('bot-engineer', '2026-10-12', 47, [[[3, 16, 0], '证据攒够了：47 条，最近 30 条全过'], [[1, 14, 20], '第 39 条返工一次：测试写错，不是代码问题'], [[11, 28, 11, 10], '品级从 C 升到 B']], k => `第 ${k} 条证据入账`))], { evidence: '证据攒够了：47 条，最近 30 条全过。' }),
      stage('选分支', '由你选一个分支，或者不进化。选了不能回头。', 'active', [task('bot-engineer', '等你选分支', 'reported')]),
      stage('新形态', '分支选定后，名字、形象和能力包一起换。', 'pending', [task('bot-astro', '换形态', 'pending')]),
    ],
  },
  {
    id: 'goal-night-1', leadId: 'bot-astro', title: '夜间维护', objective: '夜里把仓库和记忆收拾干净。', acceptance: '没有冲突，没有遗留分支。', status: 'active', current: 0,
    stages: [
      stage('清理 worktree', '夜里巡一遍 worktree，没用的分支删掉。', 'pending', [task('bot-keeper', '巡 worktree', 'pending')]),
      stage('合并记忆', '把各处的记忆合并，冲突的留给人看。', 'pending', [task('bot-gardener', '合并记忆', 'pending')]),
    ],
  },
  {
    id: 'goal-iso-1', leadId: 'bot-detective', title: '目录隔离对比', objective: '13 家产品的目录隔离做法各写一页。', acceptance: '一页结论，附 13 家的对照表。', status: 'active', current: 1,
    stages: [
      stage('13 家初稿', '13 家产品的目录隔离做法各写一页，标出出处。', 'passed', [task('bot-detective', '写 13 家初稿', 'reported', records('bot-detective', '2026-11-25', 11, [[[1, 20, 10], '13 家初稿都写完了，每页都有出处'], [[11, 30, 16, 45], '第 9 家的出处是二手文章，标了「待核」'], [[11, 29, 14, 0], '列好 13 家的清单和要查的问题']], k => `第 ${k} 家初稿写完`))], { evidence: '13 家初稿都写完了，每页都有出处。' }),
      stage('补 3 家资料', '每家都要有官方文档或实测截图，二手文章不算。', 'active', [task('bot-scout', '补 3 家资料', 'needs-review')], { note: '两家要登录才能看，一家打不开。' }),
      stage('结论', '13 家里有几家的隔离做对了，差别在哪。', 'pending', [task('bot-detective', '写结论', 'pending')]),
      stage('报告', '一页结论，附 13 家的对照表。', 'pending', [task('bot-detective', '出报告', 'pending')]),
    ],
  },
  {
    id: 'goal-trigger-1', leadId: 'bot-detective', title: '漏触发回放', objective: '找出本该触发技能却没触发的任务。', acceptance: '列出最常见的 3 个原因和改法。', status: 'active', current: 0,
    stages: [
      stage('取样本', '取 20 个本该触发技能却没触发的任务。', 'pending', [task('bot-scout', '取 20 个样本', 'pending')]),
      stage('回放', '逐个回放，看是描述没写清还是没被读到。', 'pending', [task('bot-detective', '回放', 'pending')]),
      stage('报告', '列出最常见的 3 个原因和改法。', 'pending', [task('bot-detective', '出报告', 'pending')]),
    ],
  },
]

// The Bots the dex currently offers a branch to (demo: the growth read model is not there yet).
export const DEMO_OFFERS = new Set(['bot-engineer'])

export { clock }
