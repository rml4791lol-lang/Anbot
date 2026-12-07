// Search over the records a scope can see: which words are looked for, and in what order
// the matches come back. A record matches a word when the word occurs in its title, its
// summary or its body; records with every word come first, and when none has every word,
// those with the most. Among them the order is BM25 with the constants memory-search.js
// uses (K1 = 1.2, B = 0.75), counted on occurrences, with a title hit worth four of the
// body. This ranks the same whether the SQLite index narrowed the records or every file
// was read, so deleting the index changes nothing in the answer.
const K1 = 1.2
const B = 0.75
const TITLE_WEIGHT = 4
const SUMMARY_WEIGHT = 2
export const TERMS_MAX = 8
export const SEARCH_DEFAULT = 20
export const SEARCH_MAX = 100

export const fold = text => String(text ?? '').toLowerCase()
export const termsOf = query => [...new Set(fold(query).split(/\s+/).map(term => term.trim()).filter(Boolean))].slice(0, TERMS_MAX)

// A word the trigram index can match: three or more characters. The words of a query
// have no space in them, and the tokenizer keeps every other character, so a phrase is
// found wherever the word occurs. Shorter words are matched by reading the records.
export const indexedTerm = term => [...term].length >= 3

const occurrences = (text, term) => {
  let at = 0
  let seen = 0
  while ((at = text.indexOf(term, at)) !== -1) {
    seen += 1
    at += term.length
  }
  return seen
}

// `docs` are `{ id, title, summary, body, updatedAt }`; `terms` the words of one query,
// already lower-cased. Returns the matching docs with a score, best first.
export function rankHits(docs, terms) {
  const scored = []
  for (const doc of docs) {
    const title = fold(doc.title)
    const summary = fold(doc.summary)
    const body = fold(doc.body)
    const counts = terms.map(term => occurrences(title, term) * TITLE_WEIGHT + occurrences(summary, term) * SUMMARY_WEIGHT + occurrences(body, term))
    const hits = counts.filter(count => count > 0).length
    if (hits > 0) scored.push({ doc, counts, hits, length: doc.title.length + doc.summary.length + doc.body.length })
  }
  if (scored.length === 0) return []
  // Every word when any record has them all; else the most words any record has.
  const most = scored.reduce((best, item) => Math.max(best, item.hits), 0)
  const matched = scored.filter(item => item.hits === most)
  const average = matched.reduce((sum, item) => sum + item.length, 0) / matched.length
  return matched
    .map(({ doc, counts, length }) => {
      let score = 0
      terms.forEach((_, at) => {
        const withWord = matched.filter(item => item.counts[at] > 0).length
        const idf = Math.log(1 + (matched.length - withWord + 0.5) / (withWord + 0.5))
        score += idf * counts[at] * (K1 + 1) / (K1 * (1 - B + B * length / Math.max(average, 1)))
      })
      return { doc, score }
    })
    .sort((a, b) => b.score - a.score || b.doc.updatedAt - a.doc.updatedAt || a.doc.id.localeCompare(b.doc.id))
}
