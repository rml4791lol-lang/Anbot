// The workbench's first screen (t195/t202/t203): 「我的事项」 in the Bunny 工作台 style.
// Cards are the team's hand-offs grouped by project, each one plain sentence saying what is
// done and who it waits on; a 资料 strip of file thumbnails; 已结束 folded; and Anbot's own
// problem list. Data comes from the host (matters-view.js); nothing here is made up.
import { createElement as h, useEffect, useState } from 'react'
import { useFeature } from '../../../client/features.js'
import { BotAvatar } from '../../../client/mark.js'
import { t } from '../../../client/i18n.js'
import { useLanguage } from '../../../client/use-language.js'
import { relativeShort } from '../../../client/text.js'
import { NewMatterForm } from '../../new-matter/client.new-matter-form.js'
import { WorkOrderDetail } from '../../../client/work-orders.js'

function GroupHead({ label, count }) {
  return h('div', { className: 'bt-my-group-head' },
    h('h2', null, label),
    h('span', { className: 'bt-my-group-count' }, '· ' + count))
}

function Card({ title, sentence, at, done, sessions = [], running = 0, roster, actions, onReload, onOpen }) {
  // A card that opens something is a button; one that only lists its sessions is not.
  const press = onOpen === undefined ? {} : {
    role: 'button', tabIndex: 0, 'data-open': '',
    onClick: () => onOpen(),
    onKeyDown: event => { if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); onOpen() } },
  }
  return h('article', { className: 'bt-my-card', 'data-done': done ? 'true' : undefined, ...press },
    title ? h('div', { className: 'bt-my-card-head' },
      h('div', { className: 'bt-my-card-title' },
        done ? h('span', { className: 'bt-my-check', 'aria-hidden': true }, '✓') : null,
        h('span', null, title)),
      h('div', { className: 'bt-my-card-meta' },
        !done && running > 0 ? h('span', { className: 'bt-my-run' }, h('span', { className: 'bt-my-spin', 'aria-hidden': true }), running + ' 运行中') : null,
        at ? h('span', { className: 'bt-my-card-ago' }, relativeShort(at)) : null)) : null,
    sentence ? h('p', { className: 'bt-my-card-say' }, sentence) : null,
    !done && sessions.length > 0 ? h('div', { className: 'bt-my-sessions' },
      sessions.map(session => h(SessionRow, { key: session.id, session, roster, actions, onReload }))) : null)
}

function SessionRow({ session, roster, actions, onReload }) {
  const [menu, setMenu] = useState(false)
  const bot = roster?.byId?.[session.botId]
  const open = () => {
    if (session.botId) actions?.openSession?.(session.botId)
    else if (session.id) actions?.openExchange?.(session.botId, session.botId)
  }
  const locate = event => {
    event.stopPropagation()
    open()
  }
  const markDone = async event => {
    event.stopPropagation()
    setMenu(false)
    await actions?.matterComplete?.(session.id)
    onReload?.()
  }
  const cancel = async event => {
    event.stopPropagation()
    setMenu(false)
    await actions?.cancelWork?.(session.id, '在「我的事项」里取消')
    onReload?.()
  }
  const addToComposer = event => {
    event.stopPropagation()
    setMenu(false)
    const target = session.botId || roster?.mainBotId
    if (target) {
      actions?.openSession?.(target)
      actions?.quote?.(target, '事项会话「' + session.name + '」')
    }
  }
  const copyId = async event => {
    event.stopPropagation()
    setMenu(false)
    try { await navigator.clipboard.writeText(session.id) } catch { /* no clipboard */ }
  }
  return h('div', { className: 'bt-my-session', role: 'button', tabIndex: 0,
    onClick: open, onKeyDown: event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open() } } },
    bot ? h(BotAvatar, { bot, size: 28, badge: false }) : h('span', { className: 'bt-my-session-mark', 'aria-hidden': true }, '↩'),
    h('span', { className: 'bt-my-session-body' },
      h('span', { className: 'bt-my-session-name' }, session.name),
      h('span', { className: 'bt-my-session-state' }, session.state)),
    h('button', { type: 'button', className: 'bt-my-session-act', title: '在对话中定位', 'aria-label': '在对话中定位', onClick: locate },
      h('svg', { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
        h('circle', { cx: 8, cy: 8, r: 3.2, stroke: 'currentColor', strokeWidth: 1.4 }),
        h('path', { d: 'M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' }))),
    h('div', { className: 'bt-my-session-more' },
      h('button', { type: 'button', className: 'bt-my-session-act', title: '任务操作', 'aria-label': '任务操作', 'aria-expanded': menu,
        onClick: event => { event.stopPropagation(); setMenu(value => !value) } }, '…'),
      menu ? h('div', { className: 'bt-my-session-menu', role: 'menu', onClick: event => event.stopPropagation() },
        h('button', { type: 'button', role: 'menuitem', onClick: markDone }, '标记完成'),
        h('button', { type: 'button', role: 'menuitem', onClick: cancel }, '取消任务'),
        h('button', { type: 'button', role: 'menuitem', onClick: addToComposer }, '添加到对话框'),
        h('button', { type: 'button', role: 'menuitem', onClick: copyId }, '复制会话 ID')) : null))
}

function Thumb({ file }) {
  const ext = (file.name.split('.').pop() ?? '').toUpperCase()
  const preview = Array.isArray(file.preview) ? file.preview : []
  return h('div', { className: 'bt-my-thumb', title: file.path },
    h('div', { className: 'bt-my-thumb-page' },
      preview.length > 0
        ? h('div', { className: 'bt-my-thumb-preview', 'aria-hidden': true }, preview.map((line, index) => h('span', { key: index }, line)))
        : h('span', { className: 'bt-my-thumb-ext' }, ext),
      h('span', { className: 'bt-my-thumb-lines' }, file.lines ? file.lines + ' 行' : '')),
    h('span', { className: 'bt-my-thumb-name' }, file.name))
}

function Folded({ label, count, children }) {
  const [open, setOpen] = useState(false)
  return h('section', { className: 'bt-my-folded' },
    h('button', { type: 'button', className: 'bt-my-fold', 'aria-expanded': open, onClick: () => setOpen(value => !value) },
      h('span', null, label + ' · ' + count),
      h('span', { className: 'bt-my-fold-chev', 'aria-hidden': true }, open ? '▾' : '▸')),
    open ? children : null)
}

export function MattersView({ roster, actions, onModules, place = 'page', ownerId = '', chief = true }) {
  // The right column keeps this view mounted across an interface-language switch,
  // so it follows the language itself instead of waiting for a reload.
  useLanguage()
  const [data, setData] = useState(null)
  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [allFiles, setAllFiles] = useState(false)
  const [creating, setCreating] = useState(false)
  const [tick, setTick] = useState(0)
  const [detail, setDetail] = useState(null)
  const reload = () => setTick(value => value + 1)
  const revision = roster?.revision
  useEffect(() => {
    let stop = false
    const load = () => Promise.resolve(actions?.matters?.(ownerId))
      .then(value => { if (!stop && value) setData(value) })
      .catch(() => { if (!stop) setData(value => value ?? { cards: [], files: [], problems: [] }) })
    load()
    // Some test harnesses run the client without timers; the view then loads once.
    const timer = typeof globalThis.setInterval === 'function' ? globalThis.setInterval(load, 5000) : null
    return () => { stop = true; if (timer !== null) globalThis.clearInterval(timer) }
  }, [revision, tick, ownerId])
  // An ended matter opens the work order the host kept for it: what was asked, what came
  // back and how it ended, the same detail a Bot's drawer shows. The matter is the viewer's
  // own hand-off, so its work order is asked of the Bot that gave it, and reads "Given to".
  const openEnded = async (card) => {
    const botId = card.fromId || card.toId
    const kept = { id: card.id, title: card.title, at: card.at ?? undefined, role: 'given', from: { name: card.from }, to: { name: card.to } }
    setDetail({ ...kept, loading: true })
    let order
    try {
      order = typeof actions?.workOrder === 'function' && botId !== '' ? await actions.workOrder(botId, card.id) : undefined
    } catch { order = undefined }
    setDetail(current => (current?.id === card.id ? (order ?? kept) : current))
  }
  const q = query.trim().toLowerCase()
  const hit = (...parts) => q === '' || parts.some(part => String(part ?? '').toLowerCase().includes(q))
  const cards = (data?.cards ?? []).filter(card => hit(card.title, card.sentence))
  const active = cards.filter(card => !card.ended)
  const ended = cards.filter(card => card.ended)
  const files = (data?.files ?? []).filter(file => hit(file.name))
  const problems = (data?.problems ?? []).filter(item => hit(item.plain ?? item.title))
  const problemsOpen = problems.filter(item => !item.done)
  const problemsDone = problems.filter(item => item.done)
  const shownFiles = allFiles ? files : files.slice(0, 3)
  const right = place === 'right'
  const search = h('button', { type: 'button', className: 'bt-my-icon', 'aria-label': '搜索', 'aria-pressed': searching, onClick: () => { setSearching(value => !value); if (searching) setQuery('') } },
    h('svg', { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
      h('circle', { cx: 7, cy: 7, r: 4.5, stroke: 'currentColor', strokeWidth: 1.4 }),
      h('path', { d: 'M10.5 10.5L14 14', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' })))
  const newMatterOn = useFeature('anbot:new-matter')
  const plus = right && newMatterOn ? h('button', { type: 'button', className: 'bt-my-icon', 'aria-label': '新建事项', title: '新建事项', onClick: () => setCreating(true) },
    h('svg', { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
      h('path', { d: 'M8 3v10M3 8h10', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }))) : null
  const head = right
    ? h('header', { className: 'bt-matters-head bt-my-right-head' },
      h('span', { className: 'bt-my-head-tools' }, search, plus))
    : h('header', { className: 'bt-matters-head' },
      h('h1', null, t('My matters')),
      search,
      onModules ? h('button', { type: 'button', className: 'bt-matters-modules', onClick: onModules }, t('Modules')) : null,
      typeof actions?.openPlugins === 'function'
        ? h('button', { type: 'button', className: 'bt-matters-modules', onClick: () => actions.openPlugins() }, t('Plugins'))
        : null)
  // An ended matter's detail takes the lists' place, as it does in a Bot's drawer. The
  // lists stay mounted and hidden, so an unfolded section is still unfolded on the way back.
  const lists = h('div', { className: 'bt-my-lists', hidden: detail !== null },
    active.length === 0
      ? h('section', { className: 'bt-my-group' },
        h('div', { className: 'bt-my-section' }, '进行中'),
        h(GroupHead, { label: 'Anbot 项目', count: 0 }),
        h('p', { className: 'bt-my-quiet' }, '暂无动态'))
      : h('section', { className: 'bt-my-group' },
        h('div', { className: 'bt-my-section' }, '进行中'),
        projectGroups(active).map(([project, list]) => h('div', { key: project, className: 'bt-my-project' },
          h(GroupHead, { label: project, count: list.length }),
          list.map(card => h(Card, { key: card.id, title: card.title, sentence: card.sentence, at: card.at,
            sessions: card.sessions, running: card.running, roster, actions, onReload: reload }))))),
    creating ? h(NewMatterForm, { actions, ownerId, chief, onClose: () => setCreating(false), onCreated: () => { setCreating(false); reload() } }) : null,
    files.length === 0 ? null : h('section', { className: 'bt-my-group' },
      h('div', { className: 'bt-my-group-row' },
        h(GroupHead, { label: '资料', count: files.length }),
        files.length > 3 ? h('button', { type: 'button', className: 'bt-my-all', onClick: () => setAllFiles(value => !value) }, allFiles ? '收起' : '全部') : null),
      h('div', { className: 'bt-my-thumbs' }, shownFiles.map(file => h(Thumb, { key: file.path, file })))),
    ended.length === 0 ? null : h(Folded, { label: '已结束', count: ended.length },
      h('div', { className: 'bt-my-cards' }, ended.map(card => h(Card, { key: card.id, title: card.title, sentence: card.sentence, at: card.at, done: true, roster, actions, onOpen: () => { void openEnded(card) } })))),
    problems.length === 0 ? null : h('section', { className: 'bt-my-group' },
      h(GroupHead, { label: 'Anbot 问题清单', count: problemsOpen.length }),
      h('ul', { className: 'bt-my-problems' }, problemsOpen.map(item => h('li', { key: item.id, className: 'bt-my-problem' },
        h('span', { className: 'bt-my-problem-title' }, item.plain ?? item.title)))),
      problemsDone.length === 0 ? null : h(Folded, { label: '已解决', count: problemsDone.length },
        h('ul', { className: 'bt-my-problems' }, problemsDone.map(item => h('li', { key: item.id, className: 'bt-my-problem', 'data-done': 'true' },
          h('span', { className: 'bt-my-problem-title' }, item.plain ?? item.title)))))))
  return h('div', { className: 'bt-matters bt-my' + (right ? ' bt-my-right' : ''), 'data-place': place },
    head,
    searching && detail === null ? h('input', { className: 'bt-my-search', type: 'search', value: query, placeholder: '搜索事项、资料、问题', autoFocus: true, onChange: event => setQuery(event.target.value) }) : null,
    detail === null ? null : h(WorkOrderDetail, {
      order: detail,
      backLabel: t('Back to my matters'),
      onBack: () => setDetail(null),
      onOpenTask: order => actions?.openTask?.(roster?.byId?.[ownerId]?.sessionId ?? ownerId, order.to?.id, order.taskId),
    }),
    lists)
}


function projectGroups(cards) {
  const groups = new Map()
  for (const card of cards) {
    const key = card.project || 'Anbot 项目'
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(card)
  }
  return [...groups.entries()]
}



export const MATTERS_CSS = `
.bt-my{display:flex;flex-direction:column;gap:6px}
.bt-my-lists{display:contents}
.bt-my-lists[hidden]{display:none}
.bt-my-group{margin-top:10px}
.bt-my-group-head{display:flex;align-items:baseline;gap:6px;margin:0 0 10px}
.bt-my-group-head h2{margin:0;font-size:14px;line-height:20px;font-weight:600;color:var(--bt-ink)}
.bt-my-group-count{color:var(--bt-ink-3);font-size:13px}
.bt-my-quiet{margin:0;padding:14px 16px;border-radius:12px;background:var(--bt-card);color:var(--bt-ink-3);font-size:13px}
.bt-my-card{display:flex;flex-direction:column;gap:3px;margin:0 0 6px;padding:8px 10px;border-radius:10px;background:var(--bt-card);box-shadow:inset 0 0 0 .5px var(--bt-line)}
.bt-my-card[data-done]{opacity:.72}
.bt-my-card[data-open]{cursor:pointer}
.bt-my-card[data-open]:hover{box-shadow:inset 0 0 0 .5px var(--bt-line-2)}
.bt-my-card[data-open]:focus-visible{outline:2px solid var(--bt-accent);outline-offset:-2px}
.bt-my-card-title{font-size:13px;line-height:18px;font-weight:600;color:var(--bt-ink)}
.bt-my-card-line{display:flex;align-items:baseline;gap:12px}
.bt-my-card-say{flex:1;min-width:0;margin:0;font-size:13px;line-height:19px;color:var(--bt-ink-2)}
.bt-my-card-ago{flex:none;color:var(--bt-ink-3);font-size:12px}
.bt-my-thumbs{display:flex;flex-wrap:nowrap;gap:8px;overflow-x:auto;padding-bottom:2px}
.bt-my-thumb{display:flex;flex-direction:column;gap:4px;width:92px;flex:none}
.bt-my-thumb-page{display:flex;flex-direction:column;gap:3px;height:78px;padding:6px 7px;border-radius:8px;background:var(--bt-card);box-shadow:inset 0 0 0 .5px var(--bt-line);overflow:hidden}
.bt-my-thumb-ext{font-size:11px;font-weight:600;color:var(--bt-ink-3)}
.bt-my-thumb-lines{font-size:11px;color:var(--bt-ink-3)}
.bt-my-thumb-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;color:var(--bt-ink-2)}
.bt-my-folded{margin-top:16px}
.bt-my-fold{display:flex;align-items:center;gap:6px;padding:4px 0;border:0;background:transparent;color:var(--bt-ink-2);font:inherit;font-size:13px;cursor:pointer}
.bt-my-problems{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:6px}
.bt-my-problem{display:block;padding:10px 12px;border-radius:12px;background:var(--bt-card);box-shadow:inset 0 0 0 .5px var(--bt-line)}
.bt-my-problem-no{grid-row:span 2;color:var(--bt-ink-3);font-size:12px;line-height:20px}
.bt-my-problem-title{font-size:13px;line-height:20px;color:var(--bt-ink)}
.bt-my-problem-status{grid-column:2;font-size:12px;line-height:17px;color:var(--bt-ink-3);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.bt-my-problem[data-done] .bt-my-problem-title{color:var(--bt-ink-2)}
.bt-my-head-tools{margin-left:auto;display:flex;gap:4px}
.bt-my-right-head{min-height:0;justify-content:flex-end}
.bt-my-icon{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;border:0;border-radius:8px;background:transparent;color:var(--bt-ink-2);cursor:pointer}
.bt-my-icon:hover,.bt-my-icon[aria-pressed=true]{background:var(--bt-card)}
.bt-my-search{width:100%;box-sizing:border-box;margin:6px 0 0;padding:6px 10px;border-radius:8px;border:0;box-shadow:inset 0 0 0 .5px var(--bt-line);background:var(--bt-card);color:var(--bt-ink);font:inherit;font-size:13px}
.bt-my-group-row{display:flex;align-items:baseline;justify-content:space-between}
.bt-my-all{border:0;background:transparent;color:var(--bt-ink-3);font:inherit;font-size:12px;cursor:pointer}
.bt-my-right{padding:4px 12px 16px;overflow:auto;height:100%;box-sizing:border-box}
.bt-my-right .bt-matters-head h1{font-size:15px}

.bt-my-check{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;margin-right:6px;border-radius:50%;background:#2fa36b;color:#fff;font-size:11px;vertical-align:1px}
.bt-my-thumb-preview{display:flex;flex-direction:column;gap:2px;overflow:hidden;flex:1;font-size:9px;line-height:12px;color:var(--bt-ink-2);word-break:break-all}
.bt-my-thumb-preview span:first-child{font-weight:600;font-size:10px;line-height:13px;color:var(--bt-ink)}
.bt-my-thumb-preview span:nth-child(n+4){display:none}
.bt-nm-overlay{position:fixed;inset:0;z-index:60;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.45)}
.bt-nm{width:min(520px,92vw);max-height:88vh;overflow:auto;padding:18px 20px;border-radius:16px;background:var(--bt-panel,#1d1d1f);color:var(--bt-ink);box-shadow:0 20px 60px rgba(0,0,0,.5)}
.bt-nm-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:8px}
.bt-nm-head h2{margin:0;font-size:17px}
.bt-nm-label{display:block;margin:14px 0 6px;font-size:13px;font-weight:600}
.bt-nm-req{color:#e5484d;font-weight:400}
.bt-nm-opt{color:var(--bt-ink-3);font-weight:400}
.bt-nm-input{width:100%;box-sizing:border-box;padding:8px 10px;border:0;border-radius:10px;background:var(--bt-card);box-shadow:inset 0 0 0 .5px var(--bt-line);color:var(--bt-ink);font:inherit;font-size:13px}
.bt-nm-area{min-height:96px;resize:vertical}
.bt-nm-count{text-align:right;color:var(--bt-ink-3);font-size:11px}
.bt-nm-chips{display:flex;flex-wrap:wrap;gap:6px}
.bt-nm-chip{padding:5px 10px;border:0;border-radius:999px;background:var(--bt-card);box-shadow:inset 0 0 0 .5px var(--bt-line);color:var(--bt-ink-2);font:inherit;font-size:12px;cursor:pointer}
.bt-nm-chip[aria-pressed=true]{color:var(--bt-ink);box-shadow:inset 0 0 0 1px #4c8dff}
.bt-nm-drop{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 12px;border-radius:12px;border:1px dashed var(--bt-line);color:var(--bt-ink-3);font-size:12px}
.bt-nm-drop[data-over]{border-color:#4c8dff}
.bt-nm-error{color:#e5484d;font-size:12px}
.bt-nm-foot{display:flex;justify-content:flex-end;gap:8px;margin-top:16px}
.bt-nm-cancel,.bt-nm-submit{padding:7px 14px;border:0;border-radius:10px;font:inherit;font-size:13px;cursor:pointer}
.bt-nm-cancel{background:transparent;color:var(--bt-ink-2)}
.bt-nm-submit{background:#f2f2f2;color:#111}
.bt-nm-row{display:flex;align-items:baseline;justify-content:space-between}
.bt-nm-link{border:0;background:transparent;color:var(--bt-ink-2);font:inherit;font-size:12px;cursor:pointer}
.bt-nm-picker{margin:0}
.bt-nm-pick{display:flex;align-items:center;justify-content:space-between;cursor:pointer;list-style:none}
.bt-nm-pick::-webkit-details-marker{display:none}
.bt-nm-pick[data-empty]{color:var(--bt-ink-3)}
.bt-nm-options{display:flex;flex-direction:column;gap:4px;margin-top:6px;padding:6px;border-radius:10px;background:var(--bt-card)}
.bt-nm-option{display:flex;align-items:center;gap:8px;padding:4px 6px;font-size:13px}
.bt-nm-none{color:var(--bt-ink-3);font-size:12px;padding:4px 6px}
.bt-nm-choose{flex:none;color:var(--bt-ink);font-size:12px;cursor:pointer}
.bt-my-section{margin:4px 0 8px;color:var(--bt-ink-3);font-size:12px}
.bt-my-project+.bt-my-project{margin-top:14px}
.bt-my-card-head{display:flex;align-items:baseline;justify-content:space-between;gap:8px}
.bt-my-card-meta{display:flex;align-items:center;gap:8px;flex:none;color:var(--bt-ink-3);font-size:12px}
.bt-my-run{display:inline-flex;align-items:center;gap:4px}
.bt-my-spin{width:10px;height:10px;border-radius:50%;border:1.5px solid var(--bt-ink-3);border-top-color:transparent;animation:bt-my-spin 1s linear infinite}
@keyframes bt-my-spin{to{transform:rotate(360deg)}}
.bt-my-sessions{display:flex;flex-direction:column;gap:6px;margin-top:8px}
.bt-my-session{position:relative;display:flex;align-items:center;gap:10px;padding:8px 10px;border-radius:10px;background:rgba(0,0,0,.18);box-shadow:inset 0 0 0 .5px var(--bt-line);cursor:pointer}
.bt-my-session-mark{flex:none;width:28px;text-align:center;color:var(--bt-ink-3)}
.bt-my-session-body{flex:1;min-width:0;display:flex;flex-direction:column}
.bt-my-session-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;color:var(--bt-ink)}
.bt-my-session-state{font-size:12px;color:var(--bt-ink-3)}
.bt-my-session-act{flex:none;width:24px;height:24px;border:0;border-radius:6px;background:transparent;color:var(--bt-ink-3);cursor:pointer;font-size:16px;line-height:1}
.bt-my-session-act:hover{background:var(--bt-hover,rgba(255,255,255,.06));color:var(--bt-ink)}
.bt-my-session-more{position:relative;flex:none}
.bt-my-session-menu{position:absolute;right:0;top:28px;z-index:20;min-width:140px;padding:4px;border-radius:10px;background:var(--bt-panel,#222);box-shadow:0 8px 24px rgba(0,0,0,.4),inset 0 0 0 .5px var(--bt-line)}
.bt-my-session-menu button{display:block;width:100%;padding:7px 10px;border:0;border-radius:6px;background:transparent;color:var(--bt-ink);font:inherit;font-size:13px;text-align:left;cursor:pointer}
.bt-my-session-menu button:hover{background:var(--bt-hover,rgba(255,255,255,.06))}
`
