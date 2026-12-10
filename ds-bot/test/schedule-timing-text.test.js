import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'

// The schedules page imports the browser's React; bundle it with a minimal stand-in, as the
// sidebar tests do. timingText is a plain function of a task, so nothing is rendered.
const PLUGIN = dirname(dirname(fileURLToPath(import.meta.url)))
const { outputFiles } = await build({
  stdin: { contents: "export { timingText, nextText, isOverdue, firstRunAt, SOON_MS } from './src/features/schedules/client/schedules.js'", resolveDir: PLUGIN },
  bundle: true, format: 'cjs', platform: 'browser', write: false, logLevel: 'silent',
  external: ['react', 'react-dom', '@deepseek-ai/dsh-client-ui-primitives'],
})
const react = {
  createElement: (type, props, ...children) => ({ type, props: { ...props, children } }), Fragment: Symbol('Fragment'),
  useEffect() {}, useLayoutEffect() {}, useState: initial => [initial, () => {}], useMemo: make => make(), useRef: current => ({ current }), useId: () => 'id',
  createContext: value => ({ Provider: 'Provider', value }), useContext: context => context.value,
}
const module = { exports: {} }
runInNewContext(outputFiles[0].text, {
  module, exports: module.exports,
  require: name => (name === 'react' ? react : {}),
  window: { innerWidth: 1280, addEventListener() {}, removeEventListener() {} },
  document: { addEventListener() {}, removeEventListener() {}, querySelector: () => null, documentElement: { setAttribute() {}, removeAttribute() {} } },
  setTimeout: () => 0, clearTimeout() {},
})
const { timingText, nextText, isOverdue, firstRunAt, SOON_MS } = module.exports

// #1221: the time input can report seconds, the service keeps and lists HH:mm:ss.SSS (a daily
// task made at 07:05:30 comes back as "07:05:30.000"), and the row must say when the task
// fires: the seconds were cut off, so 07:05:30 read as 07:05.
test('a daily task shows its seconds when they are not zero, and hides ":00"', () => {
  const daily = time => timingText({ kind: 'daily', time })
  // The shape the schedule service lists.
  assert.equal(daily('07:05:30.000'), 'Every day at 07:05:30')
  assert.equal(daily('18:25:00.000'), 'Every day at 18:25')
  assert.equal(daily('00:00:01.000'), 'Every day at 00:00:01')
  assert.equal(daily('09:30:59.000'), 'Every day at 09:30:59')
  // Without the milliseconds.
  assert.equal(daily('07:05:30'), 'Every day at 07:05:30')
  assert.equal(daily('18:25:00'), 'Every day at 18:25')
  // The zone suffix is unchanged by the seconds.
  assert.match(timingText({ kind: 'daily', time: '07:05:30.000', timeZone: 'Pacific/Kiritimati' }), /^Every day at 07:05:30 \(Pacific\/Kiritimati\)$/)
})

test('a weekly task shows its seconds in every way the row words its days', () => {
  const at = (weekdays, time) => timingText({ kind: 'weekly', time, weekdays })
  assert.equal(at([1, 2, 3, 4, 5], '08:00:15.000'), 'Every weekday at 08:00:15')
  assert.equal(at([1, 2, 3, 4, 5], '08:00:00.000'), 'Every weekday at 08:00')
  assert.equal(at([6, 7], '10:20:30.000'), 'Every weekend at 10:20:30')
  assert.equal(at([6, 7], '10:20:00.000'), 'Every weekend at 10:20')
  assert.equal(at([1, 2, 3, 4, 5, 6, 7], '18:25:45.000'), 'Every day at 18:25:45')
  assert.equal(at([1, 2, 3, 4, 5, 6, 7], '18:25:00.000'), 'Every day at 18:25')
  assert.match(at([1, 3], '18:25:30.000'), /^Every Mon, Wed at 18:25:30$/)
  assert.match(at([1, 3], '18:25:00.000'), /^Every Mon, Wed at 18:25$/)
  assert.equal(at([1, 2, 3, 4, 5], '08:00:15'), 'Every weekday at 08:00:15')
})

test('a time kept without seconds, or missing, still reads as before', () => {
  assert.equal(timingText({ kind: 'daily', time: '07:05' }), 'Every day at 07:05')
  assert.equal(timingText({ kind: 'daily', time: undefined }), 'Every day at ')
})

// A task whose state the service left out but whose time has passed reads "Overdue" and must
// also carry the overdue colour: the row's copy and its data-state both come from isOverdue.
test('an overdue row takes its copy and its colour from one predicate', () => {
  const past = new Date(Date.now() - 60_000).toISOString()
  const future = new Date(Date.now() + 60_000).toISOString()
  const derived = { status: 'active', scheduledAt: past }
  assert.equal(isOverdue(derived), true)
  assert.match(nextText(derived), /^Overdue/)
  assert.equal(isOverdue({ state: 'overdue', status: 'active', scheduledAt: past }), true)
  assert.equal(isOverdue({ status: 'active', scheduledAt: future }), false)
  assert.equal(isOverdue({ status: 'paused', scheduledAt: past }), false)
  assert.equal(isOverdue({ status: 'finished', scheduledAt: past }), false)
})

// The first run of a task: the time the service will fire it at. The form shows it
// before the task is created, so a task that would start at once is not made by a
// single click.
test('the first run of a task is the time the service will fire it at', () => {
  const local = (year, month, day, hour, minute, second = 0) => new Date(year, month - 1, day, hour, minute, second).getTime()
  // A one-shot task runs at the time it names.
  assert.equal(firstRunAt({ kind: 'at', at: '2026-12-10T09:00' }, local(2026, 12, 10, 8, 0)), local(2026, 12, 10, 9, 0))
  // Every day at 09:00: today while it is still ahead, tomorrow once it has passed.
  assert.equal(firstRunAt({ kind: 'daily', time: '09:00' }, local(2026, 12, 10, 8, 0)), local(2026, 12, 10, 9, 0))
  assert.equal(firstRunAt({ kind: 'daily', time: '09:00' }, local(2026, 12, 10, 9, 30)), local(2026, 12, 11, 9, 0))
  assert.equal(firstRunAt({ kind: 'daily', time: '09:00' }, local(2026, 12, 10, 9, 0)), local(2026, 12, 11, 9, 0))
  // A time with seconds keeps them: the service fires the task on that second.
  assert.equal(firstRunAt({ kind: 'daily', time: '09:00:30' }, local(2026, 12, 10, 9, 0, 10)), local(2026, 12, 10, 9, 0, 30))
  assert.equal(firstRunAt({ kind: 'daily', time: '09:00:30' }, local(2026, 12, 10, 9, 0, 40)), local(2026, 12, 11, 9, 0, 30))
  // Every week on Monday and Wednesday at 09:00. December 10 2026 is a Thursday, so the
  // next of those days is the Monday on the 14th: the service looks from today on, not
  // from the day before.
  assert.equal(firstRunAt({ kind: 'weekly', time: '09:00', weekdays: [1, 3] }, local(2026, 12, 10, 8, 0)), local(2026, 12, 14, 9, 0))
  assert.equal(firstRunAt({ kind: 'weekly', time: '09:00', weekdays: [1, 3] }, local(2026, 12, 7, 8, 0)), local(2026, 12, 7, 9, 0))
  // Repeat every 30 minutes: one interval from now.
  assert.equal(firstRunAt({ kind: 'every', minutes: 30 }, local(2026, 12, 10, 8, 0)), local(2026, 12, 10, 8, 30))
  // A timing the form cannot use says nothing.
  assert.equal(firstRunAt({ kind: 'daily', time: '9am' }, local(2026, 12, 10, 8, 0)), null)
  assert.equal(firstRunAt({ kind: 'weekly', time: '09:00', weekdays: [] }, local(2026, 12, 10, 8, 0)), null)
  assert.equal(firstRunAt({ kind: 'every', minutes: 0 }, local(2026, 12, 10, 8, 0)), null)
  assert.equal(SOON_MS, 60 * 60_000)
})

test('a clock time the day skips is not a first run: the service skips that date', () => {
  const zone = process.env.TZ
  process.env.TZ = 'America/New_York'
  try {
    // On 8 March 2026 the clock jumps from 02:00 to 03:00, so 02:30 does not happen that day.
    const local = (year, month, day, hour, minute) => new Date(year, month - 1, day, hour, minute).getTime()
    assert.equal(firstRunAt({ kind: 'daily', time: '02:30' }, local(2026, 3, 8, 1, 30)), local(2026, 3, 9, 2, 30))
    // A time that does happen runs that day.
    assert.equal(firstRunAt({ kind: 'daily', time: '03:30' }, local(2026, 3, 8, 1, 30)), local(2026, 3, 8, 3, 30))
  } finally {
    if (zone === undefined) delete process.env.TZ
    else process.env.TZ = zone
  }
})
