// #69's initial values, written back to docs/plans/2026-12-02-workflow-plugins.md §4.
// A question a subagent asks its Bot waits this long; then the call is an ordinary result
// and the run goes on.
export const ANSWER_TIMEOUT_MS = 10 * 60 * 1000
// Each subagent task asks at most this many questions, and each run this many. A call past
// either is an ordinary result, like one that timed out.
export const QUESTIONS_PER_CHILD = 3
export const QUESTIONS_PER_RUN = 20

export const waitText = (ms) => `No answer arrived within ${ms % 60_000 === 0 ? `${ms / 60_000} minutes` : `${ms} milliseconds`}; go on with what you have.`
