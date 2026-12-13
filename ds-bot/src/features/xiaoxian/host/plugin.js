// 小安插件的工具：工作方法、事项的增删查、context.md 的读写（带 revision）。
// 事项存在工作目录的 .anbot/xiaoxian 下，和这件事的文件放在一起。
import { join } from 'node:path'

import { defineTool } from '@deepseek-ai/dsh-tools'

import { output } from '../../../shared/tool-fields.js'
import { XIAOXIAN_METHOD } from './method.js'
import { createSpaceStore } from './store.js'

export const XIAOXIAN_DIR = 'xiaoxian'

function storeOf(rt) {
  // Matters belong to the team, not to one Bot's folder: keep them beside the team's
  // memory and avatars in Anbot's home.
  const root = process.env.ANBOT_XIAOXIAN_DIR || join(rt.home ?? process.cwd(), 'xiaoxian')
  return createSpaceStore(root)
}

const SPACE_ID = { type: 'string', required: true, description: 'Task space id, from xiaoxian_space_list' }

export function install(rt) {
  rt.teamTools.push(
    defineTool({
      name: 'xiaoxian_method',
      description:
        "Read 小安's working method: how the steward takes a request apart, hands each matter to the right Bot, follows it to the end, keeps one context.md per matter, and only comes back when a decision is needed.",
      parameters: {},
      output,
      async execute() {
        return XIAOXIAN_METHOD
      },
    }),
  )

  rt.teamTools.push(
    defineTool({
      name: 'xiaoxian_space_create',
      description: 'Open a new task space (事项) for one piece of work, with its name and one-line goal.',
      parameters: {
        name: { type: 'string', required: true, description: 'Short name the owner understands' },
        goal: { type: 'string', description: 'What done looks like, one line' },
      },
      output,
      async execute(args) {
        const space = storeOf(rt).create({ name: args?.name, goal: args?.goal })
        return `事项 ${space.id} 建好了，revision ${space.revision}。\n目标：${space.goal || '(还没写)'}`
      },
    }),
  )

  rt.teamTools.push(
    defineTool({
      name: 'xiaoxian_space_list',
      description: 'List the task spaces (事项) of this workspace with their goal and last change.',
      parameters: {},
      output,
      async execute() {
        const spaces = storeOf(rt).list()
        if (spaces.length === 0) return '还没有事项。'
        return spaces.map(space => `${space.id}  ${space.name}  ${space.goal}  (${space.updated_at})`).join('\n')
      },
    }),
  )

  rt.teamTools.push(
    defineTool({
      name: 'xiaoxian_space_get',
      description: 'Read one task space: its name, goal, id and revision.',
      parameters: { space_id: SPACE_ID },
      output,
      async execute(args) {
        const space = storeOf(rt).get(String(args?.space_id ?? ''))
        return `id: ${space.id}\nname: ${space.name}\ngoal: ${space.goal}\nrevision: ${space.revision}`
      },
    }),
  )

  rt.teamTools.push(
    defineTool({
      name: 'xiaoxian_space_update',
      description: 'Rename a task space or change its goal. The goal is synced into context.md.',
      parameters: {
        space_id: SPACE_ID,
        name: { type: 'string', description: 'New name' },
        goal: { type: 'string', description: 'New goal, one line' },
      },
      output,
      async execute(args) {
        const space = storeOf(rt).update(String(args?.space_id ?? ''), { name: args?.name, goal: args?.goal })
        return `事项 ${space.id} 已更新。\n目标：${space.goal || '(还没写)'}`
      },
    }),
  )

  rt.teamTools.push(
    defineTool({
      name: 'xiaoxian_space_context_read',
      description: 'Read the context.md of one task space: its revision, its goal and its current state.',
      parameters: { space_id: SPACE_ID },
      output,
      async execute(args) {
        const space = storeOf(rt).readContext(String(args?.space_id ?? ''))
        return `revision: ${space.revision}\ngoal: ${space.goal}\n\n${space.summary}`
      },
    }),
  )

  rt.teamTools.push(
    defineTool({
      name: 'xiaoxian_space_context_write',
      description:
        'Write the context.md of one task space. Send the revision you read; a stale one is refused and the current state comes back. Send either summary (the whole state) or sections (headings to merge), not both.',
      parameters: {
        space_id: SPACE_ID,
        revision: { type: 'string', required: true, description: 'The revision xiaoxian_space_context_read returned' },
        summary: { type: 'string', description: 'The whole state, replacing what is there' },
        sections: {
          type: 'array',
          description: 'Sections to merge by heading: [{ heading, content }]',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              heading: { type: 'string', description: 'A heading, for example 最新进展' },
              content: { type: 'string', description: 'The body under that heading' },
            },
          },
        },
      },
      output,
      async execute(args) {
        const result = storeOf(rt).writeContext(String(args?.space_id ?? ''), args ?? {})
        if (result.ok === false) {
          return [
            'SPACE_CONTEXT_CONFLICT',
            `current_revision: ${result.current_revision}`,
            '这份 context.md 在你读完之后被改过。先读一遍再写。',
            '',
            result.current_summary,
          ].join('\n')
        }
        return `written revision: ${result.revision}`
      },
    }),
  )

  rt.teamTools.push(
    defineTool({
      name: 'xiaoxian_space_model_list',
      description: 'List the models that can run a task space. In Anbot the model is chosen per Bot, not per task space.',
      parameters: {},
      output,
      async execute() {
        return 'Anbot 里模型按 Bot 配：这件事派给哪个 Bot，就用那个 Bot 的模型。要换模型，去改那个 Bot 的设置。'
      },
    }),
  )

  rt.teamTools.push(
    defineTool({
      name: 'xiaoxian_space_model_set',
      description: 'Set the model of a task space. In Anbot the model is chosen per Bot, not per task space.',
      parameters: {
        space_id: SPACE_ID,
        model: { type: 'string', required: true, description: 'Model id' },
      },
      output,
      async execute() {
        return 'Anbot 里模型按 Bot 配，事项不分模型。要换模型，去改那个 Bot 的设置。'
      },
    }),
  )
}
