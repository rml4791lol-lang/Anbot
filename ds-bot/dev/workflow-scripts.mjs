// The workflows the mock model starts and the smoke test and the screenshot storyboard
// check (workflow-runs.js), kept in one place so the script the Bot sends is the script the
// test expects back. SURVEY fans two readers out and settles in about a second; LONG takes
// its steps one after the other, long enough to be stopped from the interface; REVIEW runs
// five phases for about nine seconds, so a run is still going while its surfaces are looked at.
export const SURVEY = {
  script: "phase('Read')\nconst notes = await parallel(args.topics.map(topic => () => agent(`Read the notes of ${topic}`, { label: topic })))\nphase('Write')\nlog(`read ${notes.length} notes`)\nreturn { topics: args.topics, notes }",
  meta: { name: 'smoke-survey', description: 'Read two notes and combine them', phases: [{ title: 'Read', detail: 'the notes' }, { title: 'Write' }] },
  args: { topics: ['alpha', 'beta'] },
  run_in_background: true,
}

export const LONG = {
  script: "phase('Steps')\nconst done = []\nfor (let i = 1; i <= 30; i++) done.push(await agent(`Step ${i}: look around and report`, { label: `step-${i}` }))\nreturn { done: done.length }",
  meta: { name: 'smoke-long', description: 'Thirty steps, one after the other', phases: [{ title: 'Steps' }] },
  run_in_background: true,
}

export const REVIEW = {
  script: [
    "phase('Collect')",
    "const files = await parallel(['notes/a.md', 'notes/b.md', 'notes/c.md'].map(name => () => agent(`Collect the open questions in ${name}`, { label: name })))",
    "phase('Review')",
    'const issues = await parallel(files.map((notes, index) => () => agent(`Review notes ${index + 1} for gaps`, { label: `review ${index + 1}` })))',
    "phase('Fix')",
    'const fixed = []',
    'for (let i = 1; i <= 14; i++) fixed.push(await agent(`Fix gap ${i} and say what changed`, { label: `fix ${i}` }))',
    "phase('Verify')",
    'for (let i = 1; i <= 6; i++) await agent(`Verify fix ${i}`, { label: `verify ${i}` })',
    "phase('Report')",
    'log(`fixed ${fixed.length} gaps`)',
    'return { files: files.length, issues: issues.length, fixed: fixed.length }',
  ].join('\n'),
  meta: { name: 'notes-review', description: 'Collect the open questions, review them, fix each gap and verify the fixes', phases: [{ title: 'Collect', detail: 'the open questions' }, { title: 'Review' }, { title: 'Fix' }, { title: 'Verify' }, { title: 'Report' }] },
  run_in_background: true,
}
