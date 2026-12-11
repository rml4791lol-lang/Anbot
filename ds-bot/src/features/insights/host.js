// Public entry of the insights module (host side). Other modules import from here, not
// from the files inside insights/host/.
//
// It owns two things and nothing else: the turn ledger every Bot Session writes one line
// to, and the bounded reads a page or a Bot uses to see what those lines say.
export { INSIGHTS_FEATURE_ID, TURN_KEEP_DAYS, TURN_DAY_MAX_BYTES } from './host/recorder.js'
export { EXPAND_LEVELS, RAW_DAYS_MAX } from './host/read.js'

import { registerStorageProvider } from '../../host/storage/index.js'
import { installTurnRecorder } from './host/recorder.js'
import { installDigest } from './host/digest.js'
import { installInsightsRead } from './host/read.js'
import { insightsStorageProvider } from './host/storage-provider.js'

export function install(rt) {
  installTurnRecorder(rt)
  installDigest(rt)
  installInsightsRead(rt)
  // The ledger is written whether or not the switch is on, so its space is on the storage
  // page either way.
  registerStorageProvider(rt, insightsStorageProvider(rt))
}
