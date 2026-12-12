// Pure silent/pass/stage-direction text produced on a Bot-triggered own-chat turn when
// the Bot has nothing to tell the user (e.g. "[PASS]", "（静默。）", "（收工。）", "（完。）").
// The rule lives here so the host and the client judge a silent marker the same way:
// such a text is plumbing, not a reply, and it never reaches the reader.
const SILENT_TURN_TEXT = /^\s*(?:[[【(（]\s*(?:pass|silent|silence|no\s*reply|nothing\s+to\s+report|done|noop|静默|收工|完|完毕|无回复|无需回复|略|跳过|待命)\s*[.。!！]*\s*[\]】)）]|pass\s*[.。!！]?)\s*$/i

export const isSilentTurnText = text => {
  const trimmed = String(text ?? '').trim()
  return trimmed === '' || SILENT_TURN_TEXT.test(trimmed)
}
