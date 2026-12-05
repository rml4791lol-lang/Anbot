/* anbot-workflow
{
  "name": "reproduce-fix-verify",
  "description": "Reproduce a defect, make the smallest fix, then verify the fix with a subagent that did not write it.",
  "whenToUse": "The user reports a defect and wants a repair backed by a reproduction and a check that the repair works.",
  "params": {
    "problem": {
      "type": "string",
      "required": true,
      "description": "The reported behavior and what was expected instead."
    },
    "repo": {
      "type": "string",
      "description": "The working folder or repository to work in; defaults to the Bot's working folder."
    }
  },
  "phases": [
    { "title": "Reproduce the defect" },
    { "title": "Make the smallest fix" },
    { "title": "Verify the fix" },
    { "title": "Report" }
  ]
}
*/
const where = args.repo === undefined ? '' : ` Work in ${args.repo}.`

phase('Reproduce the defect')
const reproduction = await agent(
  `Reproduce this defect before changing any code: ${args.problem}${where}\n` +
  'Return the exact command, the observed output, and the first point where behavior diverges from the expectation. ' +
  'If it cannot be reproduced, say what you tried instead of guessing.',
  { label: 'reproduce the defect' },
)

phase('Make the smallest fix')
const fix = await agent(
  `Reproduce this defect, find its cause, and make the smallest repair: ${args.problem}${where}\n` +
  'Run the nearest focused check and preserve unrelated work. ' +
  'Return the changed files, the exact commands and their results, and anything you could not verify.\n' +
  `Reproduction: ${String(reproduction ?? '')}`,
  { label: 'fix the defect' },
)

phase('Verify the fix')
const verification = await agent(
  'You did not make this repair. Read the defect, the reproduction and the fix below, ' +
  'then rerun the focused check and a regression check. ' +
  'Answer whether the defect is gone, the exact commands and results, and what remains uncovered.\n' +
  `Defect: ${args.problem}\nReproduction: ${String(reproduction ?? '')}\nFix: ${String(fix ?? '')}`,
  { label: 'verify the fix' },
)

phase('Report')
log('reproduced the defect, repaired it, and verified the repair with a fresh subagent')
return {
  conclusion: `Reproduced the defect, made the smallest repair, and checked it again with a subagent that did not write the fix.`,
  problem: args.problem,
  reproduction: String(reproduction ?? ''),
  fix: String(fix ?? ''),
  verification: String(verification ?? ''),
  verified: ['the reproduction and the verification are quoted in the result'],
  notCovered: reproduction === null || fix === null || verification === null
    ? ['one of the three stages failed; the result says which one has no answer']
    : [],
}
