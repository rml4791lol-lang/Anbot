// Fixed values shared by the host modules: colors, OCR settings, the client route, and
// the limits on messages, group chats, and chat reads.
import { isSilentTurnText } from '../shared/silent-text.js'

// Classic avatar inks, offered as Bot colors.
export const COLORS = ['deepseek', 'blue', 'violet', 'orange', 'green', 'magenta', 'cyan', 'red', 'yellow', 'brown', 'gray', 'black', 'aurora']
// Deeper inks, also offered as accent swatches; each is a valid Bot color too.
export const EXTRA_COLORS = ['charcoal', 'graphite', 'rose', 'sky', 'tangerine', 'cobalt']
// Renamed color ids, so a Bot saved with an old one keeps its color (LEGACY: old id → new id).
export const LEGACY_COLORS = { kimi: 'charcoal', zai: 'graphite', minimax: 'rose', stepfun: 'sky', mimo: 'tangerine', qwen: 'cobalt' }
// Renamed theme ids, so a saved choice keeps its look (LEGACY: old id → new id).
export const LEGACY_THEMES = { grok: 'mono' }

export const OCR_PROMPT = [
  'Transcribe all text in this image exactly, in its original language, keeping line breaks and reading order; use Markdown tables for tables.',
  'Then add a line starting with "Image:" that describes in one to three sentences what is not text (photo, chart, diagram, screen layout).',
  'Reply with only that. If there is no text, reply with only the "Image:" line.',
].join(' ')
export const OCR_TIMEOUT_MS = 120_000
export const OCR_RETRY_MS = 120_000
export const OCR_CACHE_MAX = 500
export const MAX_AVATAR_IMAGE = 160_000
export const ROUTE = '/api/bot'
export const MAX_EXCHANGES = 600
// state.json is written whole on every save, so a long message between Bots or a long
// group line keeps only its start there. The rest stays where it already is (a message
// in the Session it was delivered to) or in a file of its own (a group line).
export const TEXT_KEPT = 2000
// Of one group line, a member reads this much: in its prompt, and with read_group_chat.
export const GROUP_LINE_READ = 20_000
// The most instructions a user library entry keeps. A Bot's create paths have no limit
// of their own, so the library applies this one when it records the entry, and load
// truncates a longer saved entry instead of dropping it.
export const LIBRARY_INSTRUCTIONS_MAX = 20_000
// The Bot exchange dialog shows at most this much of one message.
export const TEXT_SHOW_MAX = 200_000
// A message a Bot sends past this goes as a DSH file, which the recipient reads with its
// file tools; the message keeps its first LONG_HEAD characters.
export const MESSAGE_INLINE_MAX = GROUP_LINE_READ
export const LONG_HEAD = 1000
// DSH's read tool shows this much of one line (dsh-tool-fs `readMaxLineLength`, default).
export const READ_LINE_MAX = 2000
export const ROOM_REPLY_TIMEOUT_MS = 240_000
// Lines a member writes less than this apart while it works reach its group together.
export const ROOM_STEP_GAP_MS = 30_000
export const SOURCE_KIND = 'bot'
// The fixed reply that opens a fresh conversation part; it is never shown or sent on.
export const HANDOFF_ACK = 'Noted. I have my handoff note and carry on from here.'
// A result that arrives after the user gave up waiting for it: it settled once
// already, so it closes nothing and opens nothing, and its text says why it is late.
export const LATE_ANSWER = '[Late answer: the user had already given up waiting for this work; its result was settled then.]\n\n'
// An answer from a question card, in the shape DSH's own late question replies use.
export const REPLY_KIND = 'user-question-reply'
// DSH's snapshot of a referenced conversation, logged right after the user's message
// that cites it.
export const REFERENCE_KIND = 'session-reference'
// `everyone`: every member answers a plain message in turn, admin first. `admin`: a
// plain message goes to the admin, who calls others with @mentions. New groups start
// in `admin` mode, because every extra speaker re-reads its whole context; a group
// without an admin still answers as `everyone`.
export const ROOM_MODES = ['everyone', 'admin']
export const ROOM_NAME_MAX = 60
export const ROOM_NOTICE_MAX = 2000
export const ROOM_MAX_MEMBERS = 12
// The shared to-do list of a group: one line per item, and a cap on the whole list so
// a group cannot grow it without bound.
export const ROOM_TODO_TEXT_MAX = 200
export const ROOM_TODO_MAX = 100
export const SECTION_NAME_MAX = 32
export const SECTION_COLORS = ['blue', 'orange', 'green', 'violet', 'rose']

// A team's one DSH Agent: a plain dsh entry in the sidebar, not a Bot. Its Sessions
// are ordinary root Sessions, so the team tools must not be offered to them.
export const AGENT_NAME = 'DSH Agent'
export const AGENT_SESSION_TITLE_MAX = 80
// The team tools that exist only while their Workflow engine capability is on: the module
// behind each adds it to the team's tools when the engine says it has that capability, and
// removes it when it does not (as `read_document` follows DeepSeek OCR).
export const ENGINE_TOOLS = ['workflow_resume', 'workflow_answer', 'workflow_fill_hole']
// Every tool this plugin defines for Bot Sessions; tools.js registers them in
// each Bot session's own scope. `read_browser` only exists in the Desktop
// profile, `read_document` only while DeepSeek OCR is on, and ENGINE_TOOLS only
// while their engine capability is on, so the list served to one session can be shorter.
export const TEAM_TOOLS = [
  'list_bots', 'delegate_work', 'ask_back', 'answer_work', 'cancel_work', 'note_bot', 'stop_bot', 'create_bot', 'propose_bot', 'revise_bot_proposal', 'update_bot', 'delete_bot', 'set_main_bot', 'list_bot_models', 'list_professional_bots',
  'create_group', 'update_group', 'delete_group', 'group_todo', 'post_to_group', 'ask_user', 'show_view', 'prepare_anbot_issue',
  'request_secret', 'list_secrets', 'group_relay', 'read_own_chat',
  'read_group_chat', 'read_inbox', 'read_star_map', 'update_team_board', 'bot_remember', 'bot_forget', 'bot_recall', 'record_project_change', 'read_browser', 'read_document',
  'read_knowledge',
  'xiaoxian_method', 'xiaoxian_space_create', 'xiaoxian_space_list', 'xiaoxian_space_get', 'xiaoxian_space_update',
  'xiaoxian_space_context_read', 'xiaoxian_space_context_write', 'xiaoxian_space_model_list', 'xiaoxian_space_model_set',
  'list_capabilities', 'save_capability', 'delete_capability',
  'attach_capability', 'detach_capability', 'use_pack', 'drop_pack', 'group_goal', 'group_task', 'lead_goal', 'list_connectors', 'request_connector',
  'task_start', 'task_send', 'task_stop', 'task_list', 'task_read', 'workflow_run', 'workflow_list', 'advisor_adopt', ...ENGINE_TOOLS,
]
// Team-meta, memory, bookkeeping and status-inspection tools do not count as external
// work progress when checking Bot-to-Bot or group ping-pong loops.
export const NON_WORK_TOOLS = new Set([
  'delegate_work', 'ask_back', 'answer_work', 'cancel_work', 'note_bot', 'message_bot', 'stop_bot',
  'delete_bot', 'set_main_bot',
  'list_bots', 'list_bot_models', 'list_professional_bots', 'post_to_group', 'group_relay',
  'bot_remember', 'bot_forget', 'bot_recall', 'remember', 'forget', 'recall',
  'read_own_chat', 'read_group_chat', 'read_star_map', 'task_list', 'task_read',
  'list_secrets', 'list_capabilities', 'list_connectors', 'read_knowledge', 'advisor_adopt',
])
export const isWorkTool = name => typeof name === 'string' && name !== '' && !NON_WORK_TOOLS.has(name)

// Team-meta mutations that count as substantive work (clearing idle streaks and
// waking batch callers) but finish instantaneously so they skip the 15s grace timer.
// Slow team work tools such as read_browser, read_document, and task_start stay out
// of this set so they still yield to the 15s grace timer like any other work tool.
export const INSTANT_WORK_TOOLS = new Set([
  'create_bot', 'propose_bot', 'revise_bot_proposal', 'update_bot', 'set_main_bot', 'create_group', 'update_group', 'delete_group',
  'group_todo', 'group_goal', 'group_task', 'ask_user', 'show_view',
  'prepare_anbot_issue', 'request_secret', 'request_connector',
  'save_capability', 'delete_capability', 'attach_capability', 'detach_capability',
  'use_pack', 'drop_pack', 'task_send', 'task_stop',
])

// Pure silent/pass/stage-direction text: the rule is in src/shared/silent-text.js, so the
// host and the client judge a silent marker the same way. Re-exported here for the
// host modules that already read it from this file.
export { isSilentTurnText }

// Tools that render visible user-facing UI cards, interactive views, handoffs, or files.
// A turn that invokes any of these must never be auto-hidden as a silent turn.
export const USER_UI_TOOLS = new Set([
  'show_view', 'ask_user', 'request_secret', 'request_connector',
  'mail_send', 'browser_handoff', 'computer_handoff', 'present_file', 'propose_bot',
])

// Short wrap-up / acknowledgement / standby texts used to detect ACK-of-ACK ping-pong
// immediately (on bounce #1) while allowing substantive multi-step pure-LLM work.
// Uses two flat, non-nested O(n) scans to guarantee zero catastrophic backtracking.
const ACK_CORE_TOKEN = /(?:收到|好的|好|明白|明白了|了解|了解了|知道了|没问题|谢谢|多谢|感谢|辛苦了|辛苦|收工|待命|完毕了|完毕|完|静默|无待办|没有待办|不用再回|不用回|无需回复|已知悉|\b(?:okay|ok|got\s+it|roger|acknowledged|ack|noted|thank\s+you|thanks|done|all\s+set|standing\s+by|standby|no\s+action|no\s+reply|wrapped\s+up|good\s+to\s+go)\b)/gi
const ACK_FILLER_TOKEN = /(?:我也|我已|我|这边|这里|一切|全部|继续|没有|不用|无需|待办|嗯|行|已|先|就|都|[，,。.!！、；;：:~～\s]+)/gi
export const isAckLikeText = text => {
  const trimmed = String(text ?? '').trim()
  if (trimmed === '' || trimmed.length > 140) return false
  if (isSilentTurnText(trimmed)) return true
  ACK_CORE_TOKEN.lastIndex = 0
  if (!ACK_CORE_TOKEN.test(trimmed)) return false
  ACK_CORE_TOKEN.lastIndex = 0
  const stripped = trimmed.replace(ACK_CORE_TOKEN, ' ').replace(ACK_FILLER_TOKEN, '')
  return stripped === ''
}

// Max ask_back clarification rounds on one delegated work before pausing for the user.
export const WORK_ASK_BACK_LIMIT = 2
// Consecutive delegations between the same pair of Bots since the user last wrote before
// pausing at a checkpoint so the user can continue or stop.
export const WORK_REWORK_CHECKPOINT = 4
// Idle/rework pair loop entries expire after this much inactivity between two Bots.
export const PAIR_LOOP_TTL_MS = 10 * 60_000
// Consecutive automatic admin wakes with no goal progress before the goal waits
// for the user instead of waking the admin again.
export const GOAL_IDLE_NUDGES = 2
// How long a Bot's own chat waits for a shell call before it goes on as a background
// job and the step moves on (settings can change it; 0 hands every call over).
export const BACKGROUND_WAIT_MS = 5_000
export const BACKGROUND_AFTER_MAX_SEC = 600
// Above this many parent-session events, task_start skips DSH session fork (which
// copies the whole event log) and opens a fresh lightweight Session seeded with a
// structured context summary and read_own_chat access to the parent part.
export const TASK_FORK_MAX_EVENTS = 600
// How many background tasks one Bot may run at once. Extra calls wait in an
// in-memory FIFO queue and start as running slots free; the queue does not
// survive a restart.
export const TASK_MAX_CONCURRENT = 2
// Hard ceiling on one background task's lifetime. On expiry the task is stopped,
// its slot released, and the failure reported back instead of lingering as a zombie.
export const TASK_TIMEOUT_MS = 30 * 60 * 1000

// Tools that only operate on group chats: hidden from non-Main Bots in zero groups,
// and from Main Bots when the team has no groups yet (create_group stays available).
export const GROUP_ONLY_TOOLS = [
  'read_group_chat', 'post_to_group', 'group_todo', 'group_goal', 'group_task', 'update_group',
]

// Catalog feature-pack tools: hidden when a Bot has no catalog packs attached and no
// packs currently loaded in the session.
export const CATALOG_PACK_TOOLS = ['use_pack', 'drop_pack']

// Team tools unconditionally refused inside background task sessions.
export const TASK_HIDDEN_TEAM_TOOLS = [
  'browser_handoff', 'delete_bot',
  'task_start', 'task_send', 'task_stop', 'task_list', 'task_read',
  'ask_user', 'show_view', 'request_secret', 'prepare_anbot_issue',
]
// A member still at work this long after its first tool call lets the round go on; it
// posts its reply when the work is done.
export const ROOM_WORK_GRACE_MS = 15_000
// Consecutive Bot-to-Bot relays with no work tool and only repetitive or ack text
// before the round parks the remaining calls and asks the user before continuing.
export const ROOM_IDLE_RELAY_LIMIT = 2
// Consecutive Bot-to-Bot relays with no work tool at all before pausing even when
// each turn rephrases its chatter.
export const ROOM_ZERO_WORK_RELAY_LIMIT = 4

export const OWN_CHAT_LINE_MAX = 400
// The message an anchor points at is shown whole (up to this), so a long draft takes
// one read instead of many searches for its pieces.
export const ANCHOR_LINE_MAX = 8000
export const OWN_CHAT_BRIEF = 10
export const OWN_CHAT_READ = 12
export const OWN_CHAT_SEARCH = 20
export const HISTORY_PAGE = 200
export const HISTORY_PAGES_MAX = 50
export const HISTORY_TIMEOUT_MS = 20_000
// How far back a read of the history goes when nothing else stops it, in pages of
// HISTORY_PAGE. Skipped messages cost no token budget, so a long Session that is mostly
// Bot messages reads to the start; a full read decompresses tens of megabytes of log,
// and a few Bots reading at once exhaust the host's heap.
export const HISTORY_SCAN_PAGES = 10
// Shown when an aside stops at the route's own output limit. The partial answer stays.
export const ASIDE_LIMIT = 'Answer cut off at the output limit.'

export const STEER_CUT = 'ds-bot/steer'

// The intent reader's lines in a chat. DSH reads a log back only with the event types it
// knows, or with a record whose type starts with `plugin:` and that it marked ignorable as
// it was written; a bare type of ours was taken as it was written and made the whole chat
// unreadable at the next start (#152).
export const INTENT_RECORD = 'plugin:anbot/intent'
export const INTENT_CORRECTION_RECORD = 'plugin:anbot/intent-correction'
