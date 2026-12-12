// What a call on the team does, in words, from the tool's name and arguments: delegating,
// asking, the groups, memory and workflows. The words come back as the English source text
// with its parts, so a caller translates them (`t(key, params)`) or keeps them as data.
// `state` is the one the Bot's mark shows. `null` is a call that says nothing here because
// its card speaks for it; `undefined` is a tool this file does not name.
export function teamActivityOf(name, arg, findBot, self) {
  const target = field => findBot(arg(field))
  switch (name) {
    case 'ask_user': return null
    case 'request_secret': return null
    case 'list_secrets': return { key: 'Checking the keys', params: {}, state: 'searching' }
    case 'ask_user_question': return { key: 'Waiting for your answer', params: {}, state: 'alert' }
    case 'group_relay': return { relay: true, key: 'Passing the message along', params: {}, state: 'orbit' }
    case 'message_bot':
    case 'delegate_work': {
      const to = target('to')
      return to ? { key: 'Delegating to {name}', params: { name: to.name }, state: 'sending' }
        : { key: 'Delegating to another Bot', params: {}, state: 'sending' }
    }
    case 'ask_back': return { key: 'Asking a teammate', params: {}, state: 'sending' }
    case 'answer_work': return { key: 'Answering a teammate', params: {}, state: 'sending' }
    case 'cancel_work': {
      const who = target('target')
      return who ? { key: 'Cancelling work for {name}', params: { name: who.name }, state: 'sending' }
        : { key: 'Cancelling delegated work', params: {}, state: 'sending' }
    }
    case 'note_bot': {
      const to = target('to')
      return to ? { key: 'Leaving a note for {name}', params: { name: to.name }, state: 'sending' }
        : { key: 'Leaving a note', params: {}, state: 'sending' }
    }
    case 'stop_bot': {
      const who = target('bot')
      return who ? { key: 'Stopping {name}', params: { name: who.name }, state: 'sending' }
        : { key: 'Stopping another Bot', params: {}, state: 'sending' }
    }
    case 'delete_bot': return { key: 'Deleting a Bot', params: {}, state: 'sending' }
    case 'set_main_bot': return { key: 'Making a Bot the Main Bot', params: {}, state: 'sending' }
    case 'list_bot_models': return { key: 'Checking which models a Bot can use', params: {}, state: 'searching' }
    case 'list_professional_bots': return { key: 'Checking which professional Bots exist', params: {}, state: 'searching' }
    case 'create_bot': return arg('name')
      ? { key: 'Creating {name}', params: { name: arg('name') }, state: 'sending' }
      : { key: 'Creating a Bot', params: {}, state: 'sending' }
    case 'propose_bot': return { key: 'Drafting a new Bot', params: {}, state: 'working' }
    case 'revise_bot_proposal': return { key: 'Updating the draft', params: {}, state: 'working' }
    case 'update_bot': {
      const who = findBot(arg('name')) ?? findBot(arg('bot')) ?? (arg('bot') ? undefined : self)
      return who?.name ? { key: 'Updating {name}', params: { name: who.name }, state: 'sending' }
        : { key: 'Updating a Bot', params: {}, state: 'sending' }
    }
    case 'list_bots': return { key: 'Checking the team', params: {}, state: 'searching' }
    case 'read_group_chat': return arg('group')
      ? { key: 'Reading {name}', params: { name: arg('group') }, state: 'searching' }
      : { key: 'Reading a group chat', params: {}, state: 'searching' }
    case 'post_to_group': return { key: 'Posting in the group chat', params: {}, state: 'sending' }
    case 'task_list': return { key: 'Checking the background tasks', params: {}, state: 'searching' }
    case 'task_read': return { key: 'Reading a background task report', params: {}, state: 'searching' }
    case 'list_capabilities': return { key: 'Checking which capabilities exist', params: {}, state: 'searching' }
    case 'list_connectors': return { key: 'Checking which connectors exist', params: {}, state: 'searching' }
    case 'read_knowledge': return { key: 'Reading the knowledge base', params: {}, state: 'searching' }
    case 'advisor_adopt': return { key: 'Following the advisor notes and recording which were adopted', params: {}, state: 'working' }
    case 'read_own_chat':
    case 'read_star_map': return { key: 'Looking back through the chat', params: {}, state: 'searching' }
    case 'workflow':
    case 'workflow_run': return { key: 'Running a workflow', params: {}, state: 'working' }
    case 'workflow_resume': return { key: 'Resuming a workflow', params: {}, state: 'working' }
    case 'workflow_answer': return { key: 'Answering a workflow question', params: {}, state: 'sending' }
    case 'workflow_fill_hole': return { key: 'Filling a workflow hole', params: {}, state: 'working' }
    case 'bot_remember':
    case 'remember': return { key: 'Saving to memory', params: {}, state: 'working' }
    case 'bot_forget':
    case 'forget': return { key: 'Updating memory', params: {}, state: 'working' }
    case 'bot_recall':
    case 'recall': return { key: 'Checking memory', params: {}, state: 'searching' }
    default: return undefined
  }
}
