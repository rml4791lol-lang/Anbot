// What the advisor writes into a session and what reads it back. The host writes these; the
// star-map trace (read by the client's star-map page and by the advisor in the host) folds
// them, so the names live where both can import them.
// Both records are `plugin:` records: DSH marks them ignorable, so a start still reads the chat.
export const ADVISOR_OPINION_RECORD = 'plugin:anbot/advisor-opinion'
export const ADVISOR_ADOPTED_RECORD = 'plugin:anbot/advisor-adopted'
// The source kind of a note an advisor hands the model inside a running turn (`send`).
export const ADVISOR_SOURCE_KIND = 'anbot-advisor'
