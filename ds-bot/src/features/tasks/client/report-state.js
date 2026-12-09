// A work ticket's six-state report (ADR-018), as the task views show it. The host
// reads the state off the ticket's own facts; this module only names it and gives
// the dot class the existing views already use.
import { t } from '../../../client/i18n.js'

export function reportStateLabel(state) {
  switch (state) {
    case 'progress': return t('In progress')
    case 'waiting': return t('Waiting')
    case 'ready': return t('Ready')
    case 'blocked': return t('Blocked')
    case 'failed': return t('Failed')
    case 'dropped': return t('Dropped')
    default: return ''
  }
}

// The `bt-dot` classes of the lead page and the Bot card.
export const REPORT_DOT = {
  progress: 'now',
  waiting: 'wait',
  ready: 'done',
  blocked: 'bad',
  failed: 'bad',
  dropped: 'todo',
}
