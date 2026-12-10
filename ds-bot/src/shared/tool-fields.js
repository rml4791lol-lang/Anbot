// Tool schema fragments that more than one feature's tools share: the plain text result,
// and a group chat name that must be one of the groups the Bot knows.

export const output = { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: String(value) }] }

export const GROUP_REF = { type: 'string', required: true, description: 'Exact group chat name from list_bots' }
