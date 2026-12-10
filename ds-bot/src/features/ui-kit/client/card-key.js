// One key per request, so a settled request stays settled across renders. Its own file:
// importing it must not pull the view card (and with it deep-view) into a bundle.
export const heldCardKey = (kind, requestId) => JSON.stringify([kind, requestId])
