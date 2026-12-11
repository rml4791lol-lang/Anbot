// A card in the user's chat is a look they still have to act on. Notes that
// already reached the Bot (`delivered`) are the Bot's. An older look with no
// flag, on a Bot whose advisor hands notes straight across (`send`), is the
// same pile: it was written before the flag existed. A hand-off that failed
// (`delivered: false`) stays, so the user can adopt the notes. `show` and
// `block` stay too: nothing was handed to the model for the user.
export function opinionInChat(opinion, bot) {
  if (opinion === null || typeof opinion !== 'object') return false
  if (opinion.delivered === true) return false
  if (opinion.delivered === false) return true
  const delivery = typeof opinion.delivery === 'string' ? opinion.delivery : bot?.advisor?.delivery
  return delivery !== 'send'
}
