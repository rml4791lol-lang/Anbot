/* anbot-workflow
{
  "name": "review-changed-files",
  "description": "Review each listed file in its own subagent, then check every finding with a reviewer that did not find it.",
  "whenToUse": "The user asks for a review over a set of changed files or a base-to-candidate diff and wants findings checked before they are reported.",
  "params": {
    "files": {
      "type": "array",
      "required": true,
      "description": "Workspace-relative paths to review, one reviewer per file."
    },
    "base": {
      "type": "string",
      "description": "Git base revision or branch to compare against; omit to review the files as they are."
    }
  },
  "phases": [
    { "title": "Review and confirm each file" },
    { "title": "Report" }
  ]
}
*/
const parseFindings = (review, file) => String(review ?? '')
  .split('\n')
  .map(line => line.trim())
  .filter(line => line.startsWith('-'))
  .map((line, index) => ({ file, index: index + 1, claim: line.slice(1).trim() }))
  .filter(finding => finding.claim !== '')
const statusOf = (answer) => {
  const first = String(answer ?? '').trim().split('\n')[0].toUpperCase()
  return first.startsWith('VERIFIED') ? 'verified' : 'unconfirmed'
}

phase('Review and confirm each file')
const reviewed = await pipeline(
  args.files,
  (file) => agent(
    `Review ${file}${args.base === undefined ? '' : ` against ${args.base}`}. Read the file and the code it calls. ` +
    'Report only findings with a concrete trigger and a source location. Start each finding on its own line with "- ". ' +
    'If there is nothing to report, say so.',
    { label: `review ${file}` },
  ),
  async (review, file) => {
    const findings = parseFindings(review, file)
    if (findings.length === 0) return { file, review: String(review ?? ''), findings, confirmed: [] }
    const answers = await parallel(findings.map((finding, index) => () => agent(
      `You did not write this review. Check the finding below from its evidence alone: read the file ` +
      `${file} and any code it names, and run the focused check when one decides it. ` +
      `Answer VERIFIED or UNVERIFIED, the line or command that decided it, and one sentence why.\n` +
      `Finding: ${finding.claim}`,
      { label: `confirm ${file} ${index + 1}` },
    )))
    const checked = findings.map((finding, index) => ({
      ...finding,
      status: statusOf(answers[index]),
      evidence: String(answers[index] ?? ''),
    }))
    return { file, review: String(review ?? ''), findings: checked }
  },
)

phase('Report')
const files = reviewed.filter(Boolean)
const findings = files.flatMap(item => item.findings)
const confirmed = findings.filter(finding => finding.status === 'verified').length
log(`reviewed ${files.length} files and confirmed ${confirmed} of ${findings.length} findings`)
return {
  conclusion: files.length === args.files.length
    ? `Reviewed ${files.length} files: ${confirmed} of ${findings.length} findings were verified by a second reviewer; the rest stay unconfirmed.`
    : `Reviewed ${files.length} of ${args.files.length} files; a failed reviewer left its file with no result.`,
  files,
  findings,
  verified: ['each verified finding was checked by a reviewer that did not write it'],
  notCovered: [
    ...(files.length === args.files.length ? [] : ['the files whose reviewer failed']),
    ...(confirmed === findings.length ? [] : ['findings whose independent check did not confirm them']),
  ],
}
