// A delayed JSON-RPC handshake shared by the ACP and Codex startup tests.
// Requests sent before initialize succeeds are refused, as an unready CLI does.
// --hang-initialize=once|always leaves initialize unanswered and appends one
// character per process to --hang-file=<file>, standing for a start the machine held
// up (antivirus scanning a large CLI on its first run, #39). The file is an argument
// of its own: a Windows drive letter carries a colon, which a "<mode>:<file>" pair
// would split inside the path.
import { appendFileSync, existsSync } from 'node:fs'
import { createInterface } from 'node:readline'

const hangArg = process.argv.find(arg => arg.startsWith('--hang-initialize='))
const hangMode = hangArg === undefined ? undefined : hangArg.slice('--hang-initialize='.length)
const fileArg = process.argv.find(arg => arg.startsWith('--hang-file='))
const hangFile = fileArg === undefined ? undefined : fileArg.slice('--hang-file='.length)
// The count is taken before this process records itself: the first run is attempt one.
const seenBefore = hangFile !== undefined && existsSync(hangFile)

let initialized = false
let nextId = 0
const reply = (id, result) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`)
const fail = (id, message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32603, message } })}\n`)
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method } = JSON.parse(line)
  if (method === 'initialize') {
    if (hangMode === 'always' || (hangMode === 'once' && !seenBefore)) {
      if (hangFile !== undefined) appendFileSync(hangFile, 'x')
      continue
    }
    setTimeout(() => {
      if (process.argv.includes('--reject-initialize')) { fail(id, 'initialization refused'); return }
      initialized = true
      reply(id, { agentCapabilities: { mcpCapabilities: { http: true } } })
    }, 50)
  } else if (id !== undefined) {
    if (!initialized) fail(id, 'not initialized')
    else reply(id, { sessionId: `session-${++nextId}`, thread: { id: `thread-${nextId}` } })
  }
}
