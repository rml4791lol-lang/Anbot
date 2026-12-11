// Public entry of the context-compaction module (host side). Other modules import from
// here, not from the files inside context-compaction/host/.
export { COMPACTION_FEATURE_ID, installCompaction } from './host/compaction.js'
