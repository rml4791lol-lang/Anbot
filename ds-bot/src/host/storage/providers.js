// The providers the host itself owns: the parts of the data home that belong to Anbot's
// core and to the DSH layout it runs on. A module's own folders are described by that
// module, never here (see src/features/*/host/storage-provider.js).
import { readdir, stat, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { countEntries, emptyTree, formatBytes, measureTree } from './measure.js'

// A session folder is <sessions>/<project>/<session>; the second level is the conversations.
async function countSessions(sessions) {
  let projects = 0
  let conversations = 0
  let names
  try {
    names = await readdir(sessions, { withFileTypes: true })
  } catch {
    return { projects, conversations }
  }
  for (const entry of names) {
    if (!entry.isDirectory()) continue
    projects += 1
    conversations += await countEntries(join(sessions, entry.name))
  }
  return { projects, conversations }
}

/**
 * The core providers, built from the two places the host knows: DSH's data home and the
 * Bot home inside it.
 * @param {{ dshHome: string, home: string, now?: () => number }} where
 */
export function createCoreProviders({ dshHome, home, now = Date.now }) {
  const sessionsDir = join(dshHome, 'sessions')
  const attachmentsDir = join(dshHome, 'attachments')
  const cacheDir = join(dshHome, 'cache')
  const backupsDir = join(dshHome, 'backups')
  const logsDir = join(home, 'logs')

  return [
    {
      id: 'core:sessions',
      name: 'Conversations',
      category: 'conversations',
      what: 'Every conversation you have had, with its messages and its event log.',
      // Nothing on this row can be cleaned, and the row says why instead of going blank.
      unit: 'conversation',
      noCleanBecause: 'Deleting a conversation belongs to that conversation, where you can export it first. Nothing here deletes one for you.',
      action: 'none',
      async measure() {
        const tree = await measureTree(sessionsDir)
        const { projects, conversations } = await countSessions(sessionsDir)
        return {
          bytes: tree.bytes,
          items: conversations,
          detail: projects === 1 ? '1 project folder' : `${String(projects)} project folders`,
        }
      },
    },
    {
      id: 'core:attachments',
      name: 'Attachments',
      category: 'files',
      what: 'Pictures and files sent in conversations, kept so a message can show them again.',
      unit: 'file',
      loss: 'The images and files attached to older messages. Those messages keep their text but lose the picture or file.',
      cleanNeedsConfirm: true,
      action: 'reveal',
      revealPath: attachmentsDir,
      async measure() {
        const tree = await measureTree(attachmentsDir)
        return { bytes: tree.bytes, items: tree.files }
      },
      clean: () => emptyTree(attachmentsDir),
    },
    {
      id: 'core:cache',
      name: 'Downloads and prepared packages',
      category: 'cache',
      what: 'What Anbot downloaded or unpacked to run a tool or a model.',
      unit: 'folder',
      loss: 'Nothing permanent: the same content is fetched again the next time it is needed.',
      // Regenerated on demand, so this row cleans without a question.
      cleanNeedsConfirm: false,
      async measure() {
        const tree = await measureTree(cacheDir)
        return { bytes: tree.bytes, items: tree.folders }
      },
      clean: () => emptyTree(cacheDir),
    },
    {
      id: 'core:backups',
      name: 'Backups',
      category: 'cache',
      what: 'Copies of the data taken before an update or a move, so a bad change can be undone.',
      unit: 'backup',
      loss: 'The copies you would roll back to. The data in use now is not touched.',
      cleanNeedsConfirm: true,
      async measure() {
        const tree = await measureTree(backupsDir)
        return { bytes: tree.bytes, items: tree.folders, detail: tree.folders === 1 ? '1 backup' : `${String(tree.folders)} backups` }
      },
      clean: () => emptyTree(backupsDir),
    },
    {
      id: 'core:logs',
      name: 'Diagnostics logs',
      category: 'cache',
      what: 'What Anbot wrote while it ran, for finding why something failed.',
      unit: 'file',
      loss: 'Old diagnostics. Settings → Feedback keeps its own copy of anything you reported.',
      cleanNeedsConfirm: false,
      action: 'reveal',
      revealPath: logsDir,
      async measure() {
        const tree = await measureTree(logsDir)
        return { bytes: tree.bytes, items: tree.files }
      },
      clean: () => emptyTree(logsDir),
      // The one pass the smart-clean switch may run unattended: files this module wrote
      // itself, older than a week.
      async sweep() {
        const cutoff = now() - 7 * 24 * 60 * 60 * 1000
        let bytes = 0
        let files = 0
        let names
        try {
          names = await readdir(logsDir, { withFileTypes: true })
        } catch {
          return { bytes, files }
        }
        for (const entry of names) {
          if (!entry.isFile()) continue
          const path = join(logsDir, entry.name)
          try {
            const info = await stat(path)
            if (info.mtimeMs > cutoff) continue
            await unlink(path)
            bytes += info.size
            files += 1
          } catch {
            // A log being written is left for the next pass.
          }
        }
        return { bytes, files, message: files === 0 ? 'No log was older than a week' : `Removed ${formatBytes(bytes)}` }
      },
    },
  ]
}
