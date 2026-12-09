/* anbot-workflow
{
  "name": "collect-merge-verify-sources",
  "description": "Collect notes from each source in parallel, merge them into one answer, then check each source against the draft.",
  "whenToUse": "The user asks for a sourced answer over several files, pages or references and wants every claim traceable to where it came from.",
  "params": {
    "question": {
      "type": "string",
      "required": true,
      "description": "The question the answer must settle."
    },
    "sources": {
      "type": "array",
      "required": true,
      "description": "Paths or URLs to collect from, one collector per source."
    }
  },
  "phases": [
    { "title": "Collect from each source" },
    { "title": "Merge the notes" },
    { "title": "Check each source" },
    { "title": "Report" }
  ]
}
*/
phase('Collect from each source')
const collected = await parallel(args.sources.map((source, index) => () => agent(
  `Read ${source} for this question: ${args.question}\n` +
  'Return the claims that answer it, each with the exact quote or location it came from, ' +
  'and say what the source does not cover.',
  { label: `read ${source}` },
)))

phase('Merge the notes')
const draft = await agent(
  `Answer this question in one short text: ${args.question}\n` +
  'Merge the notes below without adding facts they do not contain. ' +
  'Keep one citation per claim and mark any gap the notes leave.\n' +
  `Notes: ${JSON.stringify(collected)}`,
  { label: 'merge notes' },
)

phase('Check each source')
const checks = await parallel(args.sources.map((source, index) => () => agent(
  `Open ${source} and check the draft below against it. ` +
  'Answer with the claims the source supports, the claims it does not, and anything the draft got wrong. ' +
  'Judge from the source alone.\n' +
  `Draft: ${String(draft ?? '')}`,
  { label: `check ${source}` },
)))

phase('Report')
log(`collected ${collected.filter(Boolean).length} of ${args.sources.length} sources and rechecked each against the draft`)
return {
  conclusion: `Answered "${args.question}" from ${args.sources.length} sources, then checked the draft against each source.`,
  question: args.question,
  sources: args.sources,
  notes: collected,
  draft: String(draft ?? ''),
  checks,
  verified: ['each source was checked against the merged draft by a subagent that read it again'],
  notCovered: collected.filter(Boolean).length === args.sources.length ? [] : ['the sources whose collector failed'],
}
