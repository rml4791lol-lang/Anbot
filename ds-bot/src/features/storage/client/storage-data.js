// What the storage page asks the host. The page never touches a file: it reads the summary
// the registry built and hands the user's click back as an action the provider owns.
const ROUTE = 'api/bot/storage'

async function post(body, signal) {
  let response
  try {
    response = await fetch(ROUTE, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body ?? {}),
      signal,
    })
  } catch (error) {
    if (error?.name === 'AbortError') throw error
    throw Object.assign(new Error('Could not reach Anbot. Check that it is still running.'), { code: 'NETWORK' })
  }
  const answer = await response.json().catch(() => ({ ok: false, error: { code: 'HTTP_' + response.status, message: 'HTTP ' + response.status } }))
  if (!answer.ok) {
    const failure = answer.error ?? {}
    throw Object.assign(new Error(failure.message ?? 'The request failed.'), { code: failure.code ?? 'bot/error' })
  }
  return answer.value
}

/** The whole page in one answer: the total, the bar and every row. */
export const loadStorage = signal => post({ action: 'summary' }, signal)

/** Counts again instead of reusing the last walk. */
export const recountStorage = signal => post({ action: 'recount' }, signal)

/** Hands the clean-up of one provider to that provider; confirm is the user's answer. */
export const cleanStorage = (id, confirm, signal) => post({ action: 'clean', id, confirm }, signal)

/** Opens the folder the provider named. */
export const revealStorage = id => post({ action: 'reveal', id })

/** Saves the smart-clean switch. */
export const setSmartClean = on => post({ action: 'smart', on })
