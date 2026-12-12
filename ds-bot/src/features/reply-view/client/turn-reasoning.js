import { visibleReplyTexts } from '../../../client/text.js'

// Which step opens the Turn's reply in the chat: the first one that says something
// the reader sees. A text that is nothing but a silent marker does not open it.
export function opensReply(steps, current) {
  const members = steps.length ? steps : [current]
  return members.find(step => visibleReplyTexts(step.blocks).length > 0)?.step === current.step
}

// A local agent's own tool calls ride its reasoning as lines that start with
// "▸ ". They show as activity rows of their step, not folded into the thought.
const ACTIVITY = '▸ '
const isActivity = line => line.startsWith(ACTIVITY)
const reasoningText = step => step.blocks.filter(block => block.kind === 'reasoning').map(block => visibleReasoning(block.text)).join('\n')
export const stepActivity = step => reasoningText(step).split('\n').filter(isActivity).map(line => line.slice(ACTIVITY.length).trim()).filter(Boolean)

// Reasoning can open with a `<signature>` block meant for the model, not for the
// reader; DSH's chat hides it since 0.2.1-rc.5 and the Bot chat strips it the
// same way, keeping the raw record in the session.
const visibleReasoning = text => {
  if (text[0] !== '<') return text
  if ('<signature>'.startsWith(text)) return ''
  if (!text.startsWith('<signature>')) return text
  const end = text.indexOf('</signature>')
  return end === -1 ? '' : text.slice(end + '</signature>'.length).replace(/^(\r?\n)+/, '')
}
