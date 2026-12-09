// A professional Bot does the work and never talks with the user (ADR-018). The host
// holds that line, not a prompt: its Sessions are offered no tool that asks the user,
// no work is handed to it as a reply meant for the user, and the user's words never
// reach one of its Sessions. `tierOf` is the one place a Bot's layer is decided.
import { tierOf } from '../../../shared/left-column.js'

// What a professional Bot is told when it reaches for a tool that asks the user.
export const PROFESSIONAL_ASK_REFUSAL = 'A professional Bot does not ask the user. Ask the Bot that assigned this work, or put the question in your reply.'

// What it is told when it shows a card only the user could answer. Display views
// (a chart, a table, a number, a sandbox) are results and stay open to it.
export const PROFESSIONAL_VIEW_REFUSAL = 'A professional Bot shows results, not a card the user must answer. Put the question in your reply to the Bot that assigned this work.'

// What a Bot is told that tries to make a professional Bot answer the user directly.
export const deliverToUserRefusal = (target) => `Not sent: ${target.name} is a professional Bot and does not talk with the user. Delegate the work with deliver_to "me" and pass the result on yourself.`

export function install(rt) {
  const { state } = rt

  const isProfessionalBot = (botId) => tierOf(state, botId) === 'professional'

  // Who the user talks to instead: the professional Bot's lead, else Anbot.
  function leadOf(botId) {
    const managers = Array.isArray(rt.botOf(botId)?.managers) ? rt.botOf(botId).managers : []
    return managers.map(id => rt.botOf(id)).find(bot => bot !== undefined && rt.isMain(bot.id)) ?? rt.botOf(state.mainBotIds[0])
  }

  // The user channel's answer to a message meant for a professional Bot.
  function userChannelRefusal(botId) {
    const lead = leadOf(botId)
    const message = `This professional Bot does not talk with people. ${lead === undefined ? 'Tell the Bot that leads it instead.' : `Tell ${lead.name} instead.`}`
    return Object.assign(new Error(message), { code: 'bot/refused' })
  }

  Object.assign(rt, {
    isProfessionalBot,
    // The Main Bots among a group's members: the ones a user's message can call.
    mainBotsOnly: (bots) => bots.filter(bot => !isProfessionalBot(bot?.id)),
    userChannelRefusal,
  })
}
