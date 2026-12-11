// What a lead has actually done, from the team's own records (#112): six facts a
// lead leaves while it takes a goal, splits it, assigns the tasks, watches the
// work, reviews with evidence and reports. There is no accepted flag of its own;
// `accepted` is true exactly when every fact is there, and each item names the
// record (or event) that carries it.
import { headOf } from '../../../host/text.js'

const ITEMS = ['takeGoal', 'split', 'assign', 'watch', 'review', 'report']
const EVENT_TEXT_MAX = 160

const text = value => (value === undefined || value === null ? '' : String(value))
const goalOf = value => (value !== null && typeof value === 'object' && !Array.isArray(value) ? value : undefined)

function facts(value) {
  return Array.isArray(value) ? value : []
}

export function install(rt) {
  const { state } = rt

  const professional = id => {
    const bot = rt.botOf(id)
    return bot !== undefined && !rt.isMain(id) ? bot : undefined
  }

  // Every Goal a lead has: its own (current and past) and the Goals of groups it
  // administers. Stopped current Goals are left out; an archived Goal still counts.
  function goalsOf(leadId) {
    const out = []
    const bot = rt.botOf(leadId)
    for (const goal of [...facts(bot?.pastGoals), goalOf(bot?.goal)]) {
      if (goal !== undefined && goal.status !== 'stopped') out.push({ goal, source: 'self', archived: goal !== bot.goal })
    }
    for (const room of Object.values(state.rooms ?? {})) {
      if (room?.admin !== leadId) continue
      for (const goal of [...facts(room.pastGoals), goalOf(room.goal)]) {
        if (goal === undefined || goal.status === 'stopped') continue
        out.push({ goal, source: 'group', roomId: room.id, archived: goal !== room.goal })
      }
    }
    return out
  }

  const goals = leadId => goalsOf(leadId)

  const workEntries = () => {
    const out = []
    for (const [id, work] of Object.entries(state.works ?? {})) out.push({ id, work, closed: false })
    for (const [id, entry] of Object.entries(state.closedWorks ?? {})) out.push({ id, entry, closed: true })
    return out
  }

  const workTime = record => Number.isFinite(record?.at) ? record.at : 0

  function takeGoal(leadId, list) {
    const evidence = []
    for (const { goal, source, roomId } of list) {
      const started = source === 'self' ? true : goal.status !== 'drafting' || Number.isFinite(goal.startedAt)
      if (!started) continue
      evidence.push({
        kind: 'goal', id: text(goal.id), source,
        ...(roomId === undefined ? {} : { roomId }),
        ...(Number.isFinite(goal.startedAt) ? { startedAt: goal.startedAt } : {}),
      })
    }
    return evidence
  }

  function split(list) {
    const evidence = []
    for (const { goal, source, roomId } of list) {
      const stages = facts(goal.stages)
      if (stages.length < 2) continue
      if (!stages.every(stage => facts(stage?.tasks).length > 0)) continue
      evidence.push({
        kind: 'goal', id: text(goal.id), source,
        ...(roomId === undefined ? {} : { roomId }),
        stages: stages.length,
        tasks: stages.reduce((count, stage) => count + facts(stage?.tasks).length, 0),
      })
    }
    return evidence
  }

  function assign(leadId) {
    const evidence = []
    for (const { goal, source, roomId } of goals(leadId)) {
      for (const stage of facts(goal.stages)) {
        for (const task of facts(stage?.tasks)) {
          if (task === undefined || professional(task.botId) === undefined) continue
          evidence.push({
            kind: 'task', id: `${text(goal.id)}:${text(stage.id)}:${text(task.id)}`,
            goalId: text(goal.id), stageId: text(stage.id), taskId: text(task.id), botId: task.botId,
            at: Number.isFinite(goal.startedAt) ? goal.startedAt : goal.createdAt ?? 0,
            source,
            ...(roomId === undefined ? {} : { roomId }),
          })
        }
      }
    }
    for (const { id, work, entry, closed } of workEntries()) {
      const record = closed ? entry : work
      if (record?.from !== leadId || professional(record?.to) === undefined) continue
      evidence.push({
        kind: 'work', id,
        ...(closed ? { closed: true } : {}),
        ...(record.ref === undefined ? {} : { ref: record.ref }),
        to: record.to,
        at: workTime(record),
      })
    }
    return evidence
  }

  function watch(leadId, assignFacts) {
    const times = assignFacts.map(item => item.at).filter(Number.isFinite)
    if (times.length === 0) return []
    const assignedAt = Math.min(...times)
    const evidence = []
    for (const { goal, source, roomId } of goals(leadId)) {
      for (const [index, event] of facts(goal.events).entries()) {
        if (event === undefined || !['watch', 'task', 'pass', 'rework'].includes(event.kind)) continue
        if (source === 'group' && event.kind === 'watch') continue
        const at = Number.isFinite(event.at) ? event.at : 0
        if (at < assignedAt) continue
        evidence.push({
          kind: 'watch', id: text(event.id) || `event:${text(goal.id)}:${index}`,
          goalId: text(goal.id), event: text(event.kind), at,
          source,
          ...(roomId === undefined ? {} : { roomId }),
        })
      }
    }
    return evidence
  }

  function review(leadId) {
    const evidence = []
    for (const { goal, source, roomId } of goals(leadId)) {
      for (const stage of facts(goal.stages)) {
        if (stage?.status !== 'passed') continue
        const note = text(stage.evidence).trim()
        if (note === '') continue
        evidence.push({
          kind: 'stage', id: `${text(goal.id)}:${text(stage.id)}`,
          goalId: text(goal.id), stageId: text(stage.id),
          passedAt: Number.isFinite(stage.passedAt) ? stage.passedAt : goal.updatedAt ?? 0,
          evidence: headOf(note, EVENT_TEXT_MAX),
          source,
          ...(roomId === undefined ? {} : { roomId }),
        })
      }
    }
    for (const { id, entry, closed } of workEntries()) {
      if (!closed || entry?.from !== leadId || entry?.verified !== true) continue
      if (professional(entry?.to) === undefined) continue
      evidence.push({ kind: 'work', id, ...(entry.ref === undefined ? {} : { ref: entry.ref }), to: entry.to, verified: true, at: workTime(entry) })
    }
    return evidence
  }

  function report(leadId, reviewFacts) {
    const times = reviewFacts.map(item => item.at ?? item.passedAt).filter(Number.isFinite)
    if (times.length === 0) return []
    const reviewedAt = Math.min(...times)
    const mainId = state.mainBotIds?.[0]
    if (mainId === undefined || rt.botOf(mainId) === undefined) return []
    const evidence = []
    for (const { id, work, entry, closed } of workEntries()) {
      const record = closed ? entry : work
      if (record?.from !== leadId || record?.to !== mainId) continue
      if (workTime(record) < reviewedAt) continue
      evidence.push({ kind: 'work', id, ...(closed ? { closed: true } : {}), ...(record.ref === undefined ? {} : { ref: record.ref }), to: mainId, at: workTime(record) })
    }
    return evidence
  }

  function leadAcceptanceOf(botId) {
    const id = text(botId)
    const list = rt.isLead(id) ? goals(id) : []
    const assignFacts = list.length === 0 ? [] : assign(id)
    const watchFacts = list.length === 0 ? [] : watch(id, assignFacts)
    const reviewFacts = list.length === 0 ? [] : review(id)
    const reportFacts = list.length === 0 ? [] : report(id, reviewFacts)
    const takeFacts = takeGoal(id, list)
    const splitFacts = split(list)
    const items = {
      takeGoal: { met: takeFacts.length > 0, evidence: takeFacts },
      split: { met: splitFacts.length > 0, evidence: splitFacts },
      assign: { met: assignFacts.length > 0, evidence: assignFacts },
      watch: { met: watchFacts.length > 0, evidence: watchFacts },
      review: { met: reviewFacts.length > 0, evidence: reviewFacts },
      report: { met: reportFacts.length > 0, evidence: reportFacts },
    }
    const missing = ITEMS.filter(name => items[name].met !== true)
    return { botId: id, lead: rt.isLead(id), accepted: missing.length === 0, missing, items }
  }

  Object.assign(rt, { leadAcceptanceOf })
}
