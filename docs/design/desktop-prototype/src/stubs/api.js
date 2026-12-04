// The plugin's API client (ds-bot/src/client/api.js) as the prototype's stand-in. The real pages
// call the same endpoints through `call`; here each is answered from the demo data, and one that
// has no stand-in yet is named once in the console and answers with nothing, so no page waits on
// a network the prototype does not have.
const ANSWERS = {
  // The prototype runs no local agent CLI, so there is no route to register.
  'local-agents': { available: false },
}
const seen = new Set()

export const call = async endpoint => {
  if (!seen.has(endpoint)) { seen.add(endpoint); console.info('[prototype] api call:', endpoint) }
  return structuredClone(ANSWERS[endpoint])
}
