// The search index of the library: a SQLite FTS5 table with the trigram tokenizer, as
// chat-index.js keeps for the chats. It is not the source of truth; the library's files
// are. Deleting `.index/` costs a rebuild from them, and where SQLite or FTS5 is not
// there the search reads every record instead.
//
// The table holds every text already lower-cased, as JavaScript lower-cases it, and the
// tokenizer folds nothing of its own: so a phrase is found exactly where the search's
// own test (`includes` on the lower-cased text) finds the word. Left to fold, SQLite
// and JavaScript disagree on some letters (İ, for one) and the index would miss records.
import { fold, indexedTerm } from './search.js'
import { mkdir, rm } from 'node:fs/promises'
import { dirname } from 'node:path'

const INDEX_VERSION = 1
const TOKENIZER = "trigram case_sensitive 1"
const damaged = error => /malformed|not a database|corrupt|SQLITE_CORRUPT|SQLITE_NOTADB/i.test(String(error?.message ?? error))

function createIndex(db) {
  try {
    db.exec('PRAGMA busy_timeout = 5000')
    db.exec('PRAGMA journal_mode = WAL')
    if (db.prepare('PRAGMA user_version').get().user_version !== INDEX_VERSION) {
      db.exec(`DROP TABLE IF EXISTS records; CREATE VIRTUAL TABLE records USING fts5(scope UNINDEXED, id UNINDEXED, hash UNINDEXED, title, summary, body, tokenize = '${TOKENIZER}');`)
      db.exec(`PRAGMA user_version = ${INDEX_VERSION}`)
    }
    const remove = db.prepare('DELETE FROM records WHERE scope = ? AND id = ?')
    // `row` is a library record: the text goes in lower-cased, as the index is read.
    const add = db.prepare('INSERT INTO records (scope, id, hash, title, summary, body) VALUES (?, ?, ?, ?, ?, ?)')
    const narrow = db.prepare('SELECT scope, id FROM records WHERE records MATCH ? AND scope IN (SELECT value FROM json_each(?)) AND id IN (SELECT value FROM json_each(?))')
    return {
      // What is indexed, by `scope\nid`, with the hash of what it holds.
      rows() {
        const rows = new Map()
        for (const row of db.prepare('SELECT scope, id, hash FROM records').all()) rows.set(`${row.scope}\n${row.id}`, row.hash)
        return rows
      },
      replace(removals, additions) {
        db.exec('BEGIN')
        try {
          for (const [scope, id] of removals) remove.run(scope, id)
          for (const row of additions) add.run(row.scope, row.id, row.hash, fold(row.title), fold(row.summary), fold(row.body))
          db.exec('COMMIT')
        } catch (error) {
          db.exec('ROLLBACK')
          throw error
        }
      },
      // The records that hold any word the trigram tokenizer can match. Every word of the
      // query must be matchable: one it cannot look up would drop its records from the
      // answer, so the caller then reads every record instead.
      candidates(scopes, ids, terms) {
        const words = terms.filter(indexedTerm)
        if (words.length === 0 || words.length !== terms.length) return null
        const match = words.map(term => `"${fold(term).replace(/"/g, '""')}"`).join(' OR ')
        const keys = new Set()
        for (const row of narrow.all(match, JSON.stringify(scopes), JSON.stringify(ids))) keys.add(`${row.scope}\n${row.id}`)
        return keys
      },
      close: () => db.close(),
    }
  } catch (error) {
    db.close()
    throw error
  }
}

// Opens the index at `file`, building it anew if it is not there. Null when SQLite is
// not available or the file cannot be used: the search then reads every record.
export async function openSearchIndex({ file, warn }) {
  let DatabaseSync
  try {
    ({ DatabaseSync } = await import('node:sqlite'))
  } catch (error) {
    warn('ds-bot: no library index, search reads every record: %s', error?.message ?? error)
    return null
  }
  for (const fresh of [false, true]) {
    let db
    try {
      // Only proven damage warrants a rebuild; a busy file is someone else's index.
      if (fresh) await rm(dirname(file), { recursive: true, force: true })
      await mkdir(dirname(file), { recursive: true })
      db = new DatabaseSync(file)
      return createIndex(db)
    } catch (error) {
      db?.close()
      if (fresh || !damaged(error)) {
        warn('ds-bot: no library index, search reads every record: %s', error?.message ?? error)
        return null
      }
    }
  }
  return null
}
