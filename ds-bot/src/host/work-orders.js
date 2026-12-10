// The finished work orders of one Bot: the tickets it was handed and the ones it
// handed on. A work order is a ticket one Bot gave another Bot; a group post, a
// background task and a subagent run are not one. Everything is read off what the
// host already keeps — the closed works, the pair ledger and the background tasks —
// and nothing is written for it.
import { headOf } from './text.js'

const TITLE_MAX = 80

const text = value => (typeof value === 'string' ? value.trim() : '')

export function install(rt) {
  const { state } = rt

  // The work orders of one Bot, newest first.
  function ordersOf(botId) {
    const out = []
    for (const [key, entry] of Object.entries(state.closedWorks ?? {})) {
      if (entry === null || typeof entry !== 'object') continue
      const from = entry.from
      const to = entry.to
      // A ticket between two Bots; a group post, a background task and a subagent
      // run have no Bot on the other side.
      if (rt.botOf(from) === undefined || rt.botOf(to) === undefined) continue
      if (from !== botId && to !== botId) continue
      out.push({ id: entry.id ?? key, entry, role: to === botId ? 'received' : 'given' })
    }
    return out.sort((a, b) => (b.entry.at ?? 0) - (a.entry.at ?? 0))
  }

  // The background task a work order ran in, while that task is still there: a
  // Bot-to-Bot hand-off that became a task binds by the exchange that opened its work.
  function taskOf(entry) {
    for (const task of rt.botOf(entry.to)?.tasks ?? []) {
      if (task?.workId === entry.id || task?.exchangeId === entry.id) return task
    }
    return undefined
  }

  // A message of the pair ledger, in the shape `exchangeText` reads: a record the
  // ledger keeps whole is marked, so the reader does not look for it in a Session.
  const ledgerRecord = record => {
    if (record === undefined) return undefined
    if (record.sessionId !== undefined || (record.length !== undefined && !(record.files?.length > 0))) return record
    return { ...record, ledger: true }
  }

  async function readText(record) {
    const marked = ledgerRecord(record)
    if (marked === undefined) return undefined
    try {
      const read = await rt.exchangeText?.(marked)
      if (read === undefined) return { text: marked.text ?? '', whole: true }
      return { text: read.text ?? '', whole: read.whole !== false }
    } catch {
      return { text: marked.text ?? '', whole: false }
    }
  }

  // What was asked, and what came back: the request of the pair ledger, and the
  // reply that closed the work. A team that kept its exchanges before the ledger
  // keeps them in the team file, and the general read finds them there.
  const askOf = order => readText(rt.exchangeOf?.(order.id, order.entry.from, order.entry.to) ?? rt.exchangeById?.(order.id))
  const resultOf = order => readText(rt.deliveredReplyOf?.(order.entry.to, order.entry.from, order.id))

  const titleOf = (ask, entry) => {
    const first = text(ask?.text).split('\n').map(line => line.trim()).find(line => line !== '')
    if (first !== undefined) return headOf(first, TITLE_MAX)
    const object = text(entry.intent?.object)
    if (object !== '') return headOf(object, TITLE_MAX)
    return entry.ref ? `#${entry.ref}` : ''
  }

  // One work order, as the drawer lists it.
  async function rowOf(order) {
    const { entry } = order
    const ask = await askOf(order)
    const task = taskOf(entry)
    return {
      id: order.id,
      ref: entry.ref ?? '',
      role: order.role,
      from: { id: entry.from, name: rt.botOf(entry.from)?.name ?? '' },
      to: { id: entry.to, name: rt.botOf(entry.to)?.name ?? '' },
      status: entry.status ?? 'closed',
      at: Number.isInteger(entry.at) ? entry.at : undefined,
      report: rt.workReportOf?.(order.id),
      title: titleOf(ask, entry),
      taskId: task?.id,
      taskTitle: task?.title,
      sessionId: task?.sessionId,
    }
  }

  // The finished work orders of one Bot, newest first.
  async function workOrdersOf(botId) {
    if (rt.botOf(botId) === undefined) return []
    const rows = []
    for (const order of ordersOf(botId)) rows.push(await rowOf(order))
    return rows
  }

  // One work order of that Bot, with the whole of its ask and its result.
  async function workOrderOf(botId, id) {
    const order = ordersOf(botId).find(item => item.id === id)
    if (order === undefined) return undefined
    const ask = await askOf(order)
    const result = await resultOf(order)
    return {
      ...(await rowOf(order)),
      ask: ask?.text ?? '',
      askWhole: ask?.whole !== false,
      result: result?.text ?? '',
      resultWhole: result?.whole !== false,
    }
  }

  Object.assign(rt, { workOrdersOf, workOrderOf })
}
