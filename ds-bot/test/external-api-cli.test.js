import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createRuntime } from '../index.js'
import { fakeContext } from './fake-ctx.js'
import { discoverEndpoint } from '../bin/ds-bot-cli.mjs'

test('endpoint discovery refuses non-loopback URLs before credentials are sent', t => {
  const home = mkdtempSync(join(tmpdir(), 'dsb-discovery-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  for (const baseUrl of ['http://127.attacker.example', 'http://127.0.0.1.evil.com', 'http://localhost.evil', 'https://localhost', 'http://127.1', 'http://user@localhost', 'invalid']) {
    writeFileSync(join(home, 'api-endpoint.json'), JSON.stringify({ baseUrl }))
    assert.throws(() => discoverEndpoint({ home }), /endpoint/i)
    assert.throws(() => discoverEndpoint({ endpoint: baseUrl }), /endpoint/i)
  }
  for (const baseUrl of ['http://127.0.0.1:17830', 'http://localhost:17830', 'http://[::1]:17830']) {
    writeFileSync(join(home, 'api-endpoint.json'), JSON.stringify({ baseUrl }))
    assert.equal(discoverEndpoint({ home }).baseUrl, baseUrl)
  }
  writeFileSync(join(home, 'api-endpoint.json'), JSON.stringify({ baseUrl: 'http://localhost', mcpUrl: 'http://evil.example/mcp' }))
  assert.throws(() => discoverEndpoint({ home }), /endpoint/i)
})

const CLI_PATH = fileURLToPath(new URL('../bin/ds-bot-cli.mjs', import.meta.url))

function cli(env, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI_PATH, ...args], { env })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', chunk => { stdout += chunk })
    child.stderr.on('data', chunk => { stderr += chunk })
    child.on('error', reject)
    child.on('close', code => resolve({ code, stdout, stderr }))
  })
}

// A runtime whose Bot b1 answers like a model would: text 'fail' fails the turn,
// text 'question' opens an ask_user card, anything else echoes the message.
function startApiServer() {
  const home = mkdtempSync(join(tmpdir(), 'dsb-apicli-'))
  writeFileSync(join(home, 'state.json'), JSON.stringify({
    version: 1,
    mainBotIds: ['b1'],
    bots: { b1: { id: 'b1', name: 'Chief', role: 'Chief of Staff', createdAt: 1 } },
    rooms: {},
    exchanges: [],
    exchangeTurns: {},
    revision: 1,
  }))
  const ctx = fakeContext()
  ctx.workspaceRegistry = { get: () => undefined, list: () => [] }
  ctx.sessions = { flush: async () => {}, rename: async () => {} }
  let seq = 1
  const eventsBySession = new Map()
  const push = (sessionId, event) => {
    const events = eventsBySession.get(sessionId) ?? []
    events.push(event)
    eventsBySession.set(sessionId, events)
    for (const listener of ctx.listeners.get('session/event') ?? []) listener({ id: sessionId }, event)
  }
  let rt
  const agentOf = sessionId => ({
    id: sessionId,
    session: { id: sessionId, header: { cwd: home }, snapshotEvents: () => [...(eventsBySession.get(sessionId) ?? [])] },
    // Answering a card starts one more turn, which settles the waiting Run.
    followup(message) {
      const text = (message?.content ?? []).filter(b => b.type === 'text').map(b => b.text).join('\n')
      push(sessionId, { type: 'user/message', seq: ++seq, time: Date.now(), data: { content: message.content, source: message.source } })
      setTimeout(() => {
        push(sessionId, { type: 'turn/start', seq: ++seq, time: Date.now(), data: { turn: 2 } })
        push(sessionId, { type: 'assistant/message', seq: ++seq, time: Date.now(), data: { message: { content: [{ type: 'text', text: `Answered: ${text}` }] } } })
        push(sessionId, { type: 'turn/end', seq: ++seq, time: Date.now(), data: { turn: 2, reason: { kind: 'completed' } } })
      }, 5)
    },
    cancel() {},
  })
  ctx.sessionController = {
    resolveAgent: async sid => ({ agent: agentOf(sid) }),
    page: async ({ address }) => ({ records: (eventsBySession.get(address.sessionId) ?? []).map(event => ({ event })), hasMore: false }),
    prompt: async ({ requestId, sessionId, content }) => {
      const text = (content ?? []).filter(b => b.type === 'text').map(b => b.text).join('\n')
      push(sessionId, { type: 'user/message', seq: ++seq, time: Date.now(), data: { content, source: { kind: 'user', rpcId: requestId } } })
      setTimeout(() => {
        push(sessionId, { type: 'turn/start', seq: ++seq, time: Date.now(), data: { turn: 1 } })
        if (text === 'fail') {
          push(sessionId, { type: 'assistant/message', seq: ++seq, time: Date.now(), data: { message: { content: [{ type: 'text', text: 'Partial answer' }] } } })
          push(sessionId, { type: 'turn/end', seq: ++seq, time: Date.now(), data: { turn: 1, reason: { kind: 'error', error: { code: 'MOCK', message: 'mock failure' } } } })
          return
        }
        if (text === 'question') {
          rt.state.questions[sessionId] = { id: 'q_1', question: 'Proceed?', options: [{ label: 'Yes' }, { label: 'No' }] }
          push(sessionId, { type: 'turn/end', seq: ++seq, time: Date.now(), data: { turn: 1, reason: { kind: 'completed' } } })
          return
        }
        push(sessionId, { type: 'assistant/message', seq: ++seq, time: Date.now(), data: { message: { content: [{ type: 'text', text: `CLI Reply: ${text}` }] } } })
        push(sessionId, { type: 'turn/end', seq: ++seq, time: Date.now(), data: { turn: 1, reason: { kind: 'completed' } } })
      }, 10)
    },
  }
  rt = createRuntime(ctx, { home })
  return {
    home,
    ctx,
    rt,
    stop: async () => {
      await ctx.dispose()
      rmSync(home, { recursive: true, force: true, maxRetries: 5 })
    },
  }
}

async function startCliServer(t) {
  const h = startApiServer()
  t.after(h.stop)
  await h.rt.load()
  const view = await h.rt.apiEndpoint('api-set', { enabled: true, port: 0 })
  const { token } = await h.rt.apiEndpoint('api-token-create', {
    name: 'CLI User',
    scopes: ['read', 'message', 'event:ingest'],
    targetScope: 'all_public',
  })
  h.view = view
  h.token = token
  h.env = { ...process.env, DS_BOT_HOME: h.home, DS_BOT_API_TOKEN: token }
  h.cli = args => cli(h.env, args)
  return h
}

test('ds-bot CLI subcommands (health, bots, send, event, mcp stdio bridge) work end to end', async (t) => {
  const h = await startCliServer(t)

  // 1. health
  const health = await h.cli(['health', '--json'])
  assert.equal(health.code, 0, health.stderr)
  assert.equal(JSON.parse(health.stdout).ok, true)

  // 2. bots
  const bots = await h.cli(['bots', '--json'])
  assert.equal(bots.code, 0, bots.stderr)
  assert.equal(JSON.parse(bots.stdout).bots[0].name, 'Chief')

  // 3. send --wait
  const sent = await h.cli(['send', '--bot', 'Chief', '--text', 'ping cli', '--wait', '5', '--json'])
  assert.equal(sent.code, 0, sent.stderr)
  const run = JSON.parse(sent.stdout)
  assert.equal(run.status, 'completed')
  assert.equal(run.output.text, 'CLI Reply: ping cli')

  // 4. event
  const ev = await h.cli(['event', '--source', 'ci', '--type', 'deploy', '--summary', 'v1 deployed', '--dry-run', '--json'])
  assert.equal(ev.code, 0, ev.stderr)
  assert.equal(JSON.parse(ev.stdout).status, 'dry_run')

  // 5. ds-bot mcp stdio bridge: real JSON-RPC handshake + tools/list + tools/call over stdin/stdout
  const mcpResponses = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI_PATH, 'mcp'], { env: h.env })
    let out = ''
    let err = ''
    child.stdout.on('data', chunk => { out += chunk })
    child.stderr.on('data', chunk => { err += chunk })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code !== 0) reject(new Error(`mcp exited ${code}: ${err}`))
      else resolve(out.trim().split('\n').filter(Boolean).map(line => JSON.parse(line)))
    })
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', clientInfo: { name: 'stdio-test', version: '1.0' } } })}\n`)
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n`)
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'dsbot_list_bots', arguments: {} } })}\n`)
    child.stdin.end()
  })

  const byId = Object.fromEntries(mcpResponses.map(msg => [msg.id, msg]))
  assert.equal(byId[1].result.serverInfo.name, 'ds-bot')
  assert.ok(byId[2].result.tools.some(tool => tool.name === 'dsbot_send_to_bot'))
  assert.equal(byId[2].result.tools.some(tool => tool.name === 'dsbot_write_memory'), false, 'scope without memory:write hides dsbot_write_memory')
  assert.equal(byId[3].result.structuredContent.bots[0].name, 'Chief')

  // 6. ds-bot-mcp compatibility shim honors DSBOT_MCP_TOKEN and --url
  const mcpShimPath = fileURLToPath(new URL('../bin/ds-bot-mcp.mjs', import.meta.url))
  const shimResponses = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [mcpShimPath, '--url', h.view.mcpUrl], {
      env: { ...process.env, DSBOT_MCP_TOKEN: h.token },
    })
    let out = ''
    let err = ''
    child.stdout.on('data', chunk => { out += chunk })
    child.stderr.on('data', chunk => { err += chunk })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code !== 0) reject(new Error(`ds-bot-mcp exited ${code}: ${err}`))
      else resolve(out.trim().split('\n').filter(Boolean).map(line => JSON.parse(line)))
    })
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: 'dsbot_list_bots', arguments: {} } })}\n`)
    child.stdin.end()
  })
  assert.equal(shimResponses[0].result.structuredContent.bots[0].name, 'Chief')

  // 7. doctor subcommand delegation still works
  const doc = spawnSync(process.execPath, [CLI_PATH, 'doctor', '--home', h.home, '--dsh-version', '0.2.2-rc.1'], { encoding: 'utf8' })
  assert.equal(doc.status, 0, doc.stderr)
  assert.ok(doc.stdout.includes('ds-bot doctor:'))
})

test('CLI exit codes follow the Run status, and --json errors stay machine readable', async (t) => {
  const h = await startCliServer(t)

  // 0: completed
  const done = await h.cli(['send', '--bot', 'Chief', '--text', 'ping', '--wait', '5'])
  assert.equal(done.code, 0, done.stderr)
  assert.match(done.stdout, / · completed/)

  // 4: failed
  const failed = await h.cli(['send', '--bot', 'Chief', '--text', 'fail', '--wait', '5'])
  assert.equal(failed.code, 4, failed.stderr)
  assert.match(failed.stdout, / · failed/)
  assert.match(failed.stdout, /mock failure/)
  const failedRunId = failed.stdout.split(' · ')[0]
  assert.equal((await h.cli(['run', failedRunId])).code, 4)
  assert.equal((await h.cli(['run', failedRunId, '--watch', '--json'])).code, 4)

  // 3: waiting_human, with the action id and a copyable respond command
  const asked = await h.cli(['send', '--bot', 'Chief', '--text', 'question', '--wait', '5'])
  assert.equal(asked.code, 3, asked.stderr)
  assert.match(asked.stdout, /waiting_human \(question\)/)
  assert.match(asked.stdout, /actionId: q_1/)
  assert.match(asked.stdout, /canRespondViaApi: true/)
  assert.match(asked.stdout, /respond with: ds-bot respond run_[0-9a-f]+ --action-id q_1 --answer "<text>"/)
  assert.equal((await h.cli(['run', asked.stdout.split(' · ')[0]])).code, 3)

  // 2: usage error
  assert.equal((await h.cli(['respond', 'run_x'])).code, 2)
  assert.equal((await h.cli(['send', '--bot', 'Chief'])).code, 2)

  // 1: a Run that does not exist, as JSON on stdout with no stack
  const missing = await h.cli(['run', 'run_missing', '--json'])
  assert.equal(missing.code, 1)
  assert.equal(missing.stderr, '')
  assert.deepEqual(JSON.parse(missing.stdout).error, { code: 'run/not-found', message: 'Run not found' })

  // 5: a rejected token
  const denied = await cli({ ...h.env, DS_BOT_API_TOKEN: 'dsb_live_nope' }, ['health', '--json'])
  assert.equal(denied.code, 5)
  assert.equal(denied.stderr, '')
  assert.equal(JSON.parse(denied.stdout).error.code, 'api/unauthorized')
  assert.doesNotMatch(denied.stdout, /\n\s+at /u)

  // 1: an unusable endpoint is caught, not thrown as a stack
  const badEndpoint = await h.cli(['health', '--endpoint', 'http://evil.example', '--json'])
  assert.equal(badEndpoint.code, 1)
  assert.equal(badEndpoint.stderr, '')
  assert.equal(JSON.parse(badEndpoint.stdout).error.code, 'cli/invalid-endpoint')
})

test('CLI respond answers a waiting Run and refuses stale or malformed answers', async (t) => {
  const h = await startCliServer(t)

  // A question needs its action id; a plain label answer is accepted and the Run settles.
  const asked = await h.cli(['send', '--bot', 'Chief', '--text', 'question', '--wait', '5', '--json'])
  assert.equal(asked.code, 3, asked.stderr)
  const run = JSON.parse(asked.stdout)
  assert.equal(run.pendingAction.actionId, 'q_1')

  const answered = await h.cli(['respond', run.runId, '--action-id', 'q_1', '--answer', 'Yes'])
  assert.equal(answered.code, 0, answered.stderr)
  await new Promise(resolve => setTimeout(resolve, 80))
  const settled = await h.cli(['run', run.runId, '--json'])
  assert.equal(settled.code, 0)
  assert.equal(JSON.parse(settled.stdout).status, 'completed')
  assert.equal(JSON.parse(settled.stdout).output.text, 'Answered: {"kind":"answer_to_pending_question","tool":"ask_user","callId":"q_1","questions":[{"id":"q_1","question":"Proceed?","options":[{"label":"Yes"},{"label":"No"}],"multiSelect":false}],"answers":[{"id":"q_1","selected":["Yes"]}]}')

  // A stale action id is refused by the server, and --json reports it on stdout.
  const second = await h.cli(['send', '--bot', 'Chief', '--text', 'question', '--wait', '5', '--json'])
  const stale = JSON.parse(second.stdout)
  const refused = await h.cli(['respond', stale.runId, '--action-id', 'q_old', '--answer', 'Yes', '--json'])
  assert.equal(refused.code, 1)
  assert.equal(JSON.parse(refused.stdout).error.code, 'run/stale-action')

  // Flags the server would reject are caught before sending.
  assert.equal((await h.cli(['respond', stale.runId, '--action-id', 'q_1', '--choice', 'maybe'])).code, 2)
  assert.equal((await h.cli(['respond', stale.runId, '--action-id', 'q_1', '--action', 'lane'])).code, 2)
  assert.equal((await h.cli(['respond', stale.runId, '--action-id', 'q_1', '--action', 'lane', '--values', 'nope'])).code, 2)
})

test('CLI runs and history print what the API holds', async (t) => {
  const h = await startCliServer(t)

  await h.cli(['send', '--bot', 'Chief', '--text', 'first', '--wait', '5'])
  await h.cli(['send', '--bot', 'Chief', '--text', 'fail', '--wait', '5'])
  await h.cli(['send', '--bot', 'Chief', '--text', 'third', '--wait', '5'])

  // runs: one tab-separated line per Run, newest first
  const runs = await h.cli(['runs'])
  assert.equal(runs.code, 0, runs.stderr)
  const lines = runs.stdout.trim().split('\n')
  assert.equal(lines.length, 3)
  for (const line of lines) {
    const columns = line.split('\t')
    assert.match(columns[1], /^run_[0-9a-f]+$/u)
    assert.equal(columns[3], 'bot/Chief')
  }
  assert.equal(lines[0].split('\t')[2], 'completed')

  // --status and --limit go to the query the route reads (status, limit)
  const completed = await h.cli(['runs', '--status', 'completed', '--limit', '2'])
  assert.equal(completed.code, 0, completed.stderr)
  assert.equal(completed.stdout.trim().split('\n').length, 2)
  assert.ok(completed.stdout.trim().split('\n').every(line => line.split('\t')[2] === 'completed'))
  const failedOnly = await h.cli(['runs', '--status', 'failed', '--json'])
  assert.equal(JSON.parse(failedOnly.stdout).runs.length, 1)
  // --target is the route's targetId
  const targeted = await h.cli(['runs', '--target', 'b1', '--json'])
  assert.equal(JSON.parse(targeted.stdout).runs.length, 3)
  assert.equal(JSON.parse((await h.cli(['runs', '--target', 'b2', '--json'])).stdout).runs.length, 0)
  assert.equal((await h.cli(['runs', '--limit', '0'])).code, 2)

  // history: time, role, name, then up to 200 characters of text
  const history = await h.cli(['history', '--bot', 'Chief', '--limit', '20'])
  assert.equal(history.code, 0, history.stderr)
  const rows = history.stdout.trim().split('\n').map(line => line.split('\t'))
  assert.ok(rows.some(columns => columns[1] === 'user' && columns[3] === 'first'))
  assert.ok(rows.some(columns => columns[1] === 'bot' && columns[3] === 'CLI Reply: first'))
  assert.equal((await h.cli(['history', '--bot', 'Chief', '--json'])).code, 0)
  assert.equal((await h.cli(['history', '--group', 'no-such-group'])).code, 1)
  assert.equal((await h.cli(['history', '--bot', 'Chief', '--cursor', '{bad}'])).code, 2)
  assert.equal((await h.cli(['history', '--bot', 'Chief', '--group', 'g1'])).code, 2)
  assert.equal((await h.cli(['history'])).code, 2)
})

test('send --stream leaves at a human card unless --on-human keep follows it', async (t) => {
  const h = await startCliServer(t)

  // Default: stop at the card, exit 3, and name the action to answer.
  const stopped = await h.cli(['send', '--bot', 'Chief', '--text', 'question', '--stream'])
  assert.equal(stopped.code, 3, stopped.stderr)
  assert.match(stopped.stdout, /waiting_human \(question\): Proceed\?/)
  assert.match(stopped.stdout, /actionId: q_1/)
  assert.match(stopped.stdout, /respond with: ds-bot respond run_[0-9a-f]+ --action-id q_1/u)

  // keep: stay on the stream through the answer to the Run's end.
  const child = spawn(process.execPath, [CLI_PATH, 'send', '--bot', 'Chief', '--text', 'question', '--stream', '--on-human', 'keep', '--json'], { env: h.env })
  let out = ''
  let err = ''
  child.stdout.on('data', chunk => { out += chunk })
  child.stderr.on('data', chunk => { err += chunk })
  const exited = new Promise((resolve, reject) => {
    child.on('error', reject)
    child.on('close', code => resolve(code))
  })
  // Answer as soon as the CLI has printed the card.
  for (let i = 0; i < 100 && !out.includes('"event":"human.required"'); i += 1) await new Promise(resolve => setTimeout(resolve, 20))
  const card = out.trim().split('\n').map(line => JSON.parse(line)).find(event => event.event === 'human.required')
  assert.ok(card, `expected a human.required event, got: ${out}`)
  const answered = await fetch(`${h.view.baseUrl}/v1/runs/${card.runId}/respond`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${h.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ actionId: card.pendingAction.actionId, answer: 'Yes' }),
  })
  assert.equal(answered.status, 200)
  assert.equal(await exited, 0, err)
  assert.match(out, /"event":"run.completed"/u)

  assert.equal((await h.cli(['send', '--bot', 'Chief', '--text', 'hi', '--stream', '--on-human', 'nope'])).code, 2)
})

test('run --watch resumes the SSE stream from the last event id', async (t) => {
  const seen = []
  const server = createServer((req, res) => {
    seen.push({ url: req.url, lastEventId: req.headers['last-event-id'] })
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' })
    const write = (id, event, data) => res.write(`id: ${id}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
    if (req.url.includes('rfail')) {
      write('rf:1', 'run.started', { runId: 'rfail' })
      write('rf:2', 'run.failed', { runId: 'rfail', status: 'failed', error: { message: 'boom' } })
      res.end()
      return
    }
    if (seen.length === 1) {
      // A dropped connection after two events: the client must resume from r1:2.
      write('r1:1', 'run.started', { runId: 'r1' })
      write('r1:2', 'delta', { runId: 'r1', text: 'Hello ' })
      res.end()
      return
    }
    write('r1:3', 'delta', { runId: 'r1', text: 'world' })
    write('r1:4', 'run.completed', { runId: 'r1', status: 'completed', output: { text: 'Hello world' } })
    res.end()
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => server.close(resolve)))
  const endpoint = `http://127.0.0.1:${server.address().port}`
  const env = { ...process.env, DS_BOT_API_TOKEN: 'dsb_live_watch' }

  const watched = await cli(env, ['run', 'r1', '--watch', '--endpoint', endpoint])
  assert.equal(watched.code, 0, watched.stderr)
  assert.equal(watched.stdout, 'Hello world')
  assert.equal(seen.length, 2)
  assert.equal(seen[0].lastEventId, undefined)
  assert.equal(seen[1].lastEventId, 'r1:2')

  const failed = await cli(env, ['run', 'rfail', '--watch', '--endpoint', endpoint])
  assert.equal(failed.code, 4, failed.stderr)
})
