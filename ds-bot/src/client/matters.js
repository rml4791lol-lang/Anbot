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
    title ? h('div', { className: 'bt-my-card-title' }, title) : null,
    h('div', { className: 'bt-my-card-line' },
      h('p', { className: 'bt-my-card-say' }, sentence),
      at ? h('span', { className: 'bt-my-card-ago' }, relativeShort(at)) : null))
}

function Thumb({ file }) {
  const ext = (file.name.split('.').pop() ?? '').toUpperCase()
  return h('div', { className: 'bt-my-thumb', title: file.path },
    h('div', { className: 'bt-my-thumb-page' },
      h('span', { className: 'bt-my-thumb-ext' }, ext),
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
  }, [revision])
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
  const head = right
    ? h('header', { className: 'bt-matters-head bt-my-right-head' },
      h('span', { className: 'bt-my-head-tools' }, search))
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
    h('section', { className: 'bt-my-group' },
      h(GroupHead, { label: 'Anbot 项目', count: active.length }),
      active.length === 0
        ? h('p', { className: 'bt-my-quiet' }, '暂无动态')
        : active.map(card => h(Card, { key: card.id, title: card.title, sentence: card.sentence, at: card.at }))),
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
`
