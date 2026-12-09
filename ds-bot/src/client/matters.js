// The workbench's first screen (t195/t202/t203): 「我的事项」 in the Bunny 工作台 style.
// Cards are the team's hand-offs grouped by project, each one plain sentence saying what is
// done and who it waits on; a 资料 strip of file thumbnails; 已结束 folded; and Anbot's own
// problem list. Data comes from the host (matters-view.js); nothing here is made up.
import { createElement as h, useEffect, useState } from 'react'
import { t } from './i18n.js'
import { relativeShort } from './text.js'

function GroupHead({ label, count }) {
  return h('div', { className: 'bt-my-group-head' },
    h('h2', null, label),
    h('span', { className: 'bt-my-group-count' }, '· ' + count))
}

function Card({ title, sentence, at, done }) {
  return h('article', { className: 'bt-my-card', 'data-done': done ? 'true' : undefined },
    title ? h('div', { className: 'bt-my-card-title' },
      done ? h('span', { className: 'bt-my-check', 'aria-hidden': true }, '✓') : null,
      h('span', null, title)) : null,
    h('div', { className: 'bt-my-card-line' },
      h('p', { className: 'bt-my-card-say' }, sentence),
      at ? h('span', { className: 'bt-my-card-ago' }, relativeShort(at)) : null))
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

export function MattersView({ roster, actions, onModules, place = 'page' }) {
  const [data, setData] = useState(null)
  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [allFiles, setAllFiles] = useState(false)
  const [creating, setCreating] = useState(false)
  const [tick, setTick] = useState(0)
  const reload = () => setTick(value => value + 1)
  const revision = roster?.revision
  useEffect(() => {
    let stop = false
    const load = () => Promise.resolve(actions?.matters?.())
      .then(value => { if (!stop && value) setData(value) })
      .catch(() => { if (!stop) setData(value => value ?? { cards: [], files: [], problems: [] }) })
    load()
    // Some test harnesses run the client without timers; the view then loads once.
    const timer = typeof globalThis.setInterval === 'function' ? globalThis.setInterval(load, 5000) : null
    return () => { stop = true; if (timer !== null) globalThis.clearInterval(timer) }
  }, [revision, tick])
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
  const plus = right ? h('button', { type: 'button', className: 'bt-my-icon', 'aria-label': '新建事项', title: '新建事项', onClick: () => setCreating(true) },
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
  return h('div', { className: 'bt-matters bt-my' + (right ? ' bt-my-right' : ''), 'data-place': place },
    head,
    searching ? h('input', { className: 'bt-my-search', type: 'search', value: query, placeholder: '搜索事项、资料、问题', autoFocus: true, onChange: event => setQuery(event.target.value) }) : null,
    active.length === 0
      ? h('section', { className: 'bt-my-group' },
        h(GroupHead, { label: 'Anbot 项目', count: 0 }),
        h('p', { className: 'bt-my-quiet' }, '暂无动态'))
      : projectGroups(active).map(([project, list]) => h('section', { key: project, className: 'bt-my-group' },
        h(GroupHead, { label: project, count: list.length }),
        list.map(card => h(Card, { key: card.id, title: card.title, sentence: card.sentence, at: card.at })))),
    creating ? h(NewMatterForm, { actions, onClose: () => setCreating(false), onCreated: () => { setCreating(false); reload() } }) : null,
    files.length === 0 ? null : h('section', { className: 'bt-my-group' },
      h('div', { className: 'bt-my-group-row' },
        h(GroupHead, { label: '资料', count: files.length }),
        files.length > 3 ? h('button', { type: 'button', className: 'bt-my-all', onClick: () => setAllFiles(value => !value) }, allFiles ? '收起' : '全部') : null),
      h('div', { className: 'bt-my-thumbs' }, shownFiles.map(file => h(Thumb, { key: file.path, file })))),
    ended.length === 0 ? null : h(Folded, { label: '已结束', count: ended.length },
      h('div', { className: 'bt-my-cards' }, ended.map(card => h(Card, { key: card.id, title: card.title, sentence: card.sentence, at: card.at, done: true })))),
    problems.length === 0 ? null : h('section', { className: 'bt-my-group' },
      h(GroupHead, { label: 'Anbot 问题清单', count: problemsOpen.length }),
      h('ul', { className: 'bt-my-problems' }, problemsOpen.map(item => h('li', { key: item.id, className: 'bt-my-problem' },
        h('span', { className: 'bt-my-problem-title' }, item.plain ?? item.title)))),
      problemsDone.length === 0 ? null : h(Folded, { label: '已解决', count: problemsDone.length },
        h('ul', { className: 'bt-my-problems' }, problemsDone.map(item => h('li', { key: item.id, className: 'bt-my-problem', 'data-done': 'true' },
          h('span', { className: 'bt-my-problem-title' }, item.plain ?? item.title)))))))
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

function readBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

// 新建事项 (t218), laid out like the reference: 名称 (required), 目标, 关联项目 (several
// folders), 参考资料 (dropped files, copied into the 事项's 参考资料 folder), 交给.
function NewMatterForm({ actions, onClose, onCreated }) {
  const [name, setName] = useState('')
  const [goal, setGoal] = useState('')
  const [projects, setProjects] = useState([])
  const [known, setKnown] = useState([])
  const [assignees, setAssignees] = useState([])
  const [to, setTo] = useState('')
  const [files, setFiles] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [over, setOver] = useState(false)
  useEffect(() => {
    let live = true
    Promise.resolve(actions?.matterOptions?.()).then(value => {
      if (!live || !value) return
      setKnown(value.projects ?? [])
      const list = [...(value.leads ?? [])]
      setAssignees(list)
      if (list[0]) setTo(list[0].id)
    }).catch(() => {})
    return () => { live = false }
  }, [])
  const addFiles = list => setFiles(current => [...current, ...[...list].filter(file => !current.some(item => item.name === file.name))])
  const addFolder = async () => {
    try {
      const picked = await actions?.folderPick?.()
      const path = typeof picked === 'string' ? picked : (picked?.path ?? '')
      const label = String(path).split('/').filter(Boolean).pop() ?? ''
      if (label !== '' && !projects.includes(label)) setProjects(value => [...value, label])
    } catch { /* cancelled */ }
  }
  const submit = async () => {
    if (name.trim() === '') { setError('请填写名称'); return }
    setBusy(true)
    try {
      const payload = { name: name.trim(), goal: goal.trim(), projects, to, files: [] }
      for (const file of files) payload.files.push({ name: file.name, base64: await readBase64(file) })
      const result = await actions?.matterCreate?.(payload)
      if (result && result.ok === false) { setError(result.error ?? '没有建成'); return }
      onCreated()
    } catch (err) {
      setError(String(err?.message ?? err))
    } finally {
      setBusy(false)
    }
  }
  return h('div', { className: 'bt-nm-overlay', onClick: event => { if (event.target === event.currentTarget) onClose() } },
    h('div', { className: 'bt-nm', role: 'dialog', 'aria-label': '新建事项' },
      h('header', { className: 'bt-nm-head' }, h('h2', null, '新建事项'),
        h('button', { type: 'button', className: 'bt-my-icon', 'aria-label': '关闭', onClick: onClose }, '✕')),
      h('label', { className: 'bt-nm-label' }, '名称', h('span', { className: 'bt-nm-req' }, '（必填）')),
      h('input', { className: 'bt-nm-input', value: name, placeholder: '给这件事起个简短的名字', onChange: e => setName(e.target.value) }),
      h('label', { className: 'bt-nm-label' }, '目标', h('span', { className: 'bt-nm-opt' }, '（选填）')),
      h('textarea', { className: 'bt-nm-input bt-nm-area', value: goal, maxLength: 8000, placeholder: '做完是什么样', onChange: e => setGoal(e.target.value) }),
      h('div', { className: 'bt-nm-count' }, goal.length + '/8000'),
      assignees.length > 0 ? h('label', { className: 'bt-nm-label' }, '交给') : null,
      assignees.length > 0 ? h('select', { className: 'bt-nm-input', value: to, onChange: e => setTo(e.target.value) },
        assignees.map(bot => h('option', { key: bot.id, value: bot.id }, bot.name))) : null,
      h('label', { className: 'bt-nm-label' }, '关联项目', h('span', { className: 'bt-nm-opt' }, '（选填，可多选）')),
      h('div', { className: 'bt-nm-chips' },
        [...new Set([...known, ...projects])].map(project => h('button', { key: project, type: 'button', className: 'bt-nm-chip', 'aria-pressed': projects.includes(project),
          onClick: () => setProjects(value => value.includes(project) ? value.filter(item => item !== project) : [...value, project]) }, project)),
        h('button', { type: 'button', className: 'bt-nm-chip bt-nm-add', onClick: addFolder }, '+ 添加文件夹')),
      h('label', { className: 'bt-nm-label' }, '参考资料', h('span', { className: 'bt-nm-opt' }, '（选填）')),
      h('label', { className: 'bt-nm-drop', 'data-over': over ? 'true' : undefined,
        onDragOver: e => { e.preventDefault(); setOver(true) }, onDragLeave: () => setOver(false),
        onDrop: e => { e.preventDefault(); setOver(false); addFiles(e.dataTransfer.files) } },
        h('input', { type: 'file', multiple: true, style: { display: 'none' }, onChange: e => addFiles(e.target.files) }),
        files.length === 0 ? '拖入文件，创建后复制到事项的参考资料文件夹' : files.map(file => file.name).join('、')),
      error ? h('p', { className: 'bt-nm-error', role: 'alert' }, error) : null,
      h('footer', { className: 'bt-nm-foot' },
        h('button', { type: 'button', className: 'bt-nm-cancel', onClick: onClose }, '取消'),
        h('button', { type: 'button', className: 'bt-nm-submit', disabled: busy, onClick: submit }, '新建事项'))))
}

export const MATTERS_CSS = `
.bt-my{display:flex;flex-direction:column;gap:6px}
.bt-my-group{margin-top:18px}
.bt-my-group-head{display:flex;align-items:baseline;gap:6px;margin:0 0 10px}
.bt-my-group-head h2{margin:0;font-size:14px;line-height:20px;font-weight:600;color:var(--bt-ink)}
.bt-my-group-count{color:var(--bt-ink-3);font-size:13px}
.bt-my-quiet{margin:0;padding:14px 16px;border-radius:12px;background:var(--bt-card);color:var(--bt-ink-3);font-size:13px}
.bt-my-card{display:flex;flex-direction:column;gap:4px;margin:0 0 8px;padding:12px 14px;border-radius:12px;background:var(--bt-card);box-shadow:inset 0 0 0 .5px var(--bt-line)}
.bt-my-card[data-done]{opacity:.72}
.bt-my-card-title{font-size:14px;line-height:20px;font-weight:600;color:var(--bt-ink)}
.bt-my-card-line{display:flex;align-items:baseline;gap:12px}
.bt-my-card-say{flex:1;min-width:0;margin:0;font-size:13px;line-height:19px;color:var(--bt-ink-2)}
.bt-my-card-ago{flex:none;color:var(--bt-ink-3);font-size:12px}
.bt-my-thumbs{display:flex;flex-wrap:wrap;gap:12px}
.bt-my-thumb{display:flex;flex-direction:column;gap:6px;width:112px}
.bt-my-thumb-page{display:flex;flex-direction:column;justify-content:flex-end;gap:2px;height:84px;padding:8px;border-radius:10px;background:var(--bt-card);box-shadow:inset 0 0 0 .5px var(--bt-line)}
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
.bt-my-thumb-preview{display:flex;flex-direction:column;gap:2px;overflow:hidden;flex:1;font-size:6px;line-height:8px;color:var(--bt-ink-2);word-break:break-all}
.bt-my-thumb-preview span:first-child{font-weight:600;color:var(--bt-ink)}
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
.bt-nm-drop{display:block;padding:22px 12px;border-radius:12px;border:1px dashed var(--bt-line);color:var(--bt-ink-3);font-size:12px;text-align:center;cursor:pointer}
.bt-nm-drop[data-over]{border-color:#4c8dff}
.bt-nm-error{color:#e5484d;font-size:12px}
.bt-nm-foot{display:flex;justify-content:flex-end;gap:8px;margin-top:16px}
.bt-nm-cancel,.bt-nm-submit{padding:7px 14px;border:0;border-radius:10px;font:inherit;font-size:13px;cursor:pointer}
.bt-nm-cancel{background:transparent;color:var(--bt-ink-2)}
.bt-nm-submit{background:#4c8dff;color:#fff}
`
