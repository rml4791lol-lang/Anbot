// Feature module new-matter (t235): the 新建事项 form, moved out of matters.js. Switch: anbot:new-matter.
import { createElement as h, useEffect, useState } from 'react'
import { useFeature } from '../../../client/features.js'
import { BotAvatar } from '../../../client/mark.js'
import { t } from '../../../client/i18n.js'
import { relativeShort } from '../../../client/text.js'

// 新建事项 (t218), laid out like the reference: 名称 (required), 目标, 关联项目 (several
// folders), 参考资料 (dropped files, copied into the 事项's 参考资料 folder), 交给.
export function NewMatterForm({ actions, onClose, onCreated, ownerId = '', chief = true }) {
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
      const pros = (value.pros ?? []).filter(bot => chief || (bot.managers ?? []).includes(ownerId))
      const list = chief ? [...(value.leads ?? [])] : pros
      setAssignees(list)
      if (list[0]) setTo(list[0].id)
    }).catch(() => {})
    return () => { live = false }
  }, [ownerId, chief])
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
      const payload = { name: name.trim(), goal: goal.trim(), projects, to, from: ownerId, files: [] }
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
      h('div', { className: 'bt-nm-row' },
        h('label', { className: 'bt-nm-label' }, '关联项目', h('span', { className: 'bt-nm-opt' }, '（选填）')),
        h('button', { type: 'button', className: 'bt-nm-link', onClick: addFolder }, '添加文件夹')),
      h('details', { className: 'bt-nm-picker' },
        h('summary', { className: 'bt-nm-input bt-nm-pick', 'data-empty': projects.length === 0 ? 'true' : undefined },
          h('span', null, projects.length === 0 ? '选择项目，可多选' : projects.join('、')),
          h('span', { className: 'bt-nm-chev', 'aria-hidden': true }, '⌄')),
        h('div', { className: 'bt-nm-options' },
          [...new Set([...known, ...projects])].length === 0 ? h('span', { className: 'bt-nm-none' }, '还没有项目，点「添加文件夹」选一个') : null,
          [...new Set([...known, ...projects])].map(project => h('label', { key: project, className: 'bt-nm-option' },
            h('input', { type: 'checkbox', checked: projects.includes(project),
              onChange: () => setProjects(value => value.includes(project) ? value.filter(item => item !== project) : [...value, project]) }),
            h('span', null, project))))),
      h('label', { className: 'bt-nm-label' }, '参考资料', h('span', { className: 'bt-nm-opt' }, '（选填）')),
      h('div', { className: 'bt-nm-drop', 'data-over': over ? 'true' : undefined,
        onDragOver: e => { e.preventDefault(); setOver(true) }, onDragLeave: () => setOver(false),
        onDrop: e => { e.preventDefault(); setOver(false); addFiles(e.dataTransfer.files) } },
        h('span', { className: 'bt-nm-drop-text' }, files.length === 0 ? '拖入文件，创建后复制到事项的参考资料文件夹' : files.map(file => file.name).join('、')),
        h('label', { className: 'bt-nm-choose' },
          h('input', { type: 'file', multiple: true, style: { display: 'none' }, onChange: e => addFiles(e.target.files) }),
          '选择文件')),
      error ? h('p', { className: 'bt-nm-error', role: 'alert' }, error) : null,
      h('footer', { className: 'bt-nm-foot' },
        h('button', { type: 'button', className: 'bt-nm-submit', disabled: busy, onClick: submit }, '新建事项'))))
}

function readBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}
