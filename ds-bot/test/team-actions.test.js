import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createSource } from '../src/features/reply-view/client/sources.js'
import { teamActions } from '../src/client/team-actions.js'

// The requests the actions send, and how many of them read the team again after.
function bench() {
  const sent = []
  let pulls = 0
  const call = async (name, body) => { sent.push([name, body]); return { ok: name } }
  const after = promise => promise.then((value) => { pulls++; return value })
  const ui = createSource({ settings: null, menu: 'open', palette: null, newChat: null })
  const actions = teamActions({ call, after, partFor: id => id, roster: createSource({}), ui })
  return { actions, sent, ui, pulls: () => pulls }
}

test('ChatGPT uses only account endpoints, never provider keys or relay credentials', async () => {
  const { actions, sent } = bench()
  await actions.chatgpt()
  await actions.chatgptSignIn({ consent: true })
  await actions.chatgptCancel()
  await actions.chatgptSignOut()
  await actions.chatgptModels()
  assert.deepEqual(sent, [
    ['chatgpt', undefined],
    ['chatgpt-sign-in', { consent: true }],
    ['chatgpt-cancel', undefined],
    ['chatgpt-sign-out', undefined],
    ['chatgpt-models', undefined],
  ])
})

test('every window reaches the host model providers, and key changes read the team again', async () => {
  const { actions, sent, pulls } = bench()
  await actions.providers()
  await actions.setProviderKey('deepseek-official', 'sk-test-ok')
  await actions.setProviderKey('deepseek-official', null)
  await actions.addProvider({ provider: 'router', key: 'k' })
  await actions.providerModels({ baseURL: 'https://gateway.example/v1', api: 'openai-completions', key: '' })
  await actions.removeProvider('router')
  assert.deepEqual(sent, [
    ['providers', undefined],
    ['provider-key', { provider: 'deepseek-official', value: 'sk-test-ok' }],
    ['provider-key', { provider: 'deepseek-official', value: null }],
    ['provider-add', { provider: 'router', key: 'k' }],
    ['provider-models', { baseURL: 'https://gateway.example/v1', api: 'openai-completions', key: '' }],
    ['provider-remove', { provider: 'router' }],
  ])
  // Reads (the list and a model discovery) leave the team as it is.
  assert.equal(pulls(), 4)
})

// #98: the draft card's Agree and Forget it send the draft's id alone, then read the team again.
test('Agree and Forget it on the draft card send its id and read the team again', async () => {
  const { actions, sent, pulls } = bench()
  await actions.proposalAgree('proposal-1')
  await actions.proposalDrop('proposal-2')
  assert.deepEqual(sent, [['proposal-agree', { id: 'proposal-1' }], ['proposal-drop', { id: 'proposal-2' }]])
  assert.equal(pulls(), 2)
})

test('capability choices send the channel mode and refresh the roster after saving', async () => {
  const { actions, sent, pulls } = bench()
  await actions.setBotCapability('chief', 'echo', true)
  await actions.setBotCapability('chief', 'echo', true, 'catalog')
  await actions.setBotCapability('chief', 'echo', false)
  assert.deepEqual(sent, [
    ['bot-capability', { botId: 'chief', name: 'echo', attached: true, mode: 'always' }],
    ['bot-capability', { botId: 'chief', name: 'echo', attached: true, mode: 'catalog' }],
    ['bot-capability', { botId: 'chief', name: 'echo', attached: false, mode: 'always' }],
  ])
  assert.equal(pulls(), 3)
})

test('Retry after a failed turn asks the host to resume the Bot, with nothing but its id', async () => {
  const { actions, sent, pulls } = bench()
  await actions.resume('chief')
  assert.deepEqual(sent, [['resume', { botId: 'chief' }]])
  assert.equal(pulls(), 1)
})

test('openModels opens Anbot settings on the Models page and closes the menus', () => {
  const { actions, ui } = bench()
  actions.openModels()
  assert.deepEqual(ui.getSnapshot().settings, { page: 'models', id: null })
  assert.equal(ui.getSnapshot().menu, null)
  actions.openSettings()
  assert.deepEqual(ui.getSnapshot().settings, { page: 'general', id: null })
})

test('the details status line asks the host for one Bot\'s current part', async () => {
  const { actions, sent, pulls } = bench()
  await actions.runStats('chief', 'part-2')
  assert.deepEqual(sent, [['run-stats', { botId: 'chief', sessionId: 'part-2' }]])
  // A read: it does not pull the whole team again.
  assert.equal(pulls(), 0)
})

test('team overview and the team board are mutually exclusive surfaces', () => {
  const { actions, ui } = bench()
  actions.openTeamOverview()
  assert.equal(ui.getSnapshot().teamOverview, true)
  actions.openTeamBoard()
  assert.equal(ui.getSnapshot().teamOverview, false)
  assert.equal(ui.getSnapshot().teamBoardOpen, true)
  actions.openTeamOverview()
  assert.equal(ui.getSnapshot().teamOverview, true)
  assert.equal(ui.getSnapshot().teamBoardOpen, false)
})

test('the team board takes the right side from details and dialogs', () => {
  const { actions, ui } = bench()
  actions.showDetails('chief')
  actions.openTeamBoard()
  assert.equal(ui.getSnapshot().teamBoardOpen, true)
  assert.equal(ui.getSnapshot().details, null)

  actions.showDetails('chief')
  assert.equal(ui.getSnapshot().teamBoardOpen, false)
  assert.equal(ui.getSnapshot().details, 'chief')

  actions.openTeamBoard()
  actions.openSettings()
  assert.equal(ui.getSnapshot().teamBoardOpen, false)
  assert.ok(ui.getSnapshot().settings)
})

test('computerAppAnswer refreshes team state and approval island stays mutually exclusive with goal panels (#1623)', async () => {
  const { actions, sent, ui, pulls } = bench()
  await actions.computerAppAnswer('ask-1', 'once')
  assert.deepEqual(sent, [['computer-app-answer', { id: 'ask-1', answer: 'once' }]])
  assert.equal(pulls(), 1)
  actions.composeGoal('r1')
  assert.equal(ui.getSnapshot().goalCompose, 'r1')
  assert.equal(ui.getSnapshot().approvalOpen, null)
  actions.toggleApproval('r1')
  assert.equal(ui.getSnapshot().approvalOpen, 'r1')
  assert.equal(ui.getSnapshot().goalOpen, null)
  assert.equal(ui.getSnapshot().goalCompose, null)
  actions.toggleGoal('r1')
  assert.equal(ui.getSnapshot().goalOpen, 'r1')
  assert.equal(ui.getSnapshot().approvalOpen, null)
})

// #314 (D-232): a conversation that is no Bot's and no group's has no details panel.
// `sessionBot` names the Bot a Session carries when the Session is not the Bot's own id.
function panelBench(sessionBot, ready = true, memberBotOf = {}) {
  const ui = createSource({ settings: null, menu: null, palette: null, newChat: null })
  const roster = createSource({ ready, byId: { anbot: { id: 'anbot', name: 'Anbot' } }, roomsById: { g: { id: 'g', name: 'Writers' } }, memberBotOf })
  const actions = teamActions({ call: async () => ({}), after: promise => promise, partFor: id => id, roster, ui, sessionBot })
  return { actions, ui, roster }
}

test('the details panel does not open for a conversation that is no Bot\'s and no group\'s', () => {
  const { actions, ui } = panelBench()
  actions.showDetails('plain')
  assert.equal(ui.getSnapshot().details, undefined)
  actions.toggleDetails('plain')
  assert.equal(ui.getSnapshot().details, undefined)
})

test('an open details panel closes when the main view moves onto such a conversation', () => {
  const { actions, ui } = panelBench()
  actions.toggleDetails('anbot')
  assert.equal(ui.getSnapshot().details, 'anbot')
  actions.followPanel('plain')
  assert.equal(ui.getSnapshot().details, null)
  assert.equal(ui.getSnapshot().view, 'details')
})

test('a Bot, a group and a Session that carries the Bot keep the panel', () => {
  const { actions, ui } = panelBench(id => (id === 'task-1' ? 'anbot' : undefined))
  actions.toggleDetails('anbot')
  // Moving from the Bot's chat onto its background task keeps the panel, as between parts.
  actions.followPanel('task-1')
  assert.equal(ui.getSnapshot().details, 'task-1')
  actions.followPanel('g')
  assert.equal(ui.getSnapshot().details, 'g')
  actions.showDetails('task-1', 'xray')
  assert.equal(ui.getSnapshot().details, 'task-1')
  assert.equal(ui.getSnapshot().tab, 'xray')
})

test('a Session that carries no Bot and is no Bot\'s own closes the panel', () => {
  const { actions, ui } = panelBench()
  actions.toggleDetails('anbot')
  actions.followPanel('task-1')
  assert.equal(ui.getSnapshot().details, null)
})

test('a group member\'s Session made before it carried the Bot is found from its room', () => {
  const { actions, ui } = panelBench(undefined, true, { 'member-1': 'anbot' })
  actions.toggleDetails('anbot')
  // The panel follows onto it, as onto a Session that carries the Bot.
  actions.followPanel('member-1')
  assert.equal(ui.getSnapshot().details, 'member-1')
  actions.followPanel('member-left')
  assert.equal(ui.getSnapshot().details, null, 'a member Session whose Bot left the team is no Bot\'s')
})

test('before the roster has arrived no conversation is held to be outside the team', () => {
  const { actions, ui, roster } = panelBench(undefined, false)
  actions.showDetails('plain')
  assert.equal(ui.getSnapshot().details, 'plain', 'the Bot\'s record may still be on its way')
  actions.followPanel('another')
  assert.equal(ui.getSnapshot().details, 'another')
  roster.set({ ready: true, byId: {}, roomsById: {} })
  actions.followPanel('third')
  assert.equal(ui.getSnapshot().details, null)
})
