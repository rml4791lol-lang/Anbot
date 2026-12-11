// The three layered cards of the reply prototype (#162): a finished job, numbers and a
// decision. The mock model (mock-llm.mjs) answers "分层卡 活|数|定" with them, and the
// tests read the same specs back. A reply is one or two plain sentences, then the data as
// one dsh-ui fence: what meets the eye (stats, a chart, a table), then what opens on a
// click (a row's details, an accordion). The data is for demonstration only.
const week = values => ['周一', '周二', '周三', '周四', '周五', '周六', '周日'].map((label, index) => ({ label, value: values[index] }))

export const LAYERED_CARDS = {
  work: {
    say: '好了。是短名单的名字没走代理层解析，改了两处，测试后来都过了。**改动还没提交。**',
    spec: {
      gap: 12,
      items: [
        { type: 'grid', cols: 4, items: [
          { type: 'stat', label: '看了', value: '4 处' },
          { type: 'stat', label: '改了', value: '2 个文件' },
          { type: 'stat', label: '测试', value: '71 全过' },
          { type: 'stat', label: '用了', value: '17 秒' },
        ] },
        {
          type: 'table', columns: ['改了什么', '增', '删'], types: ['text', 'delta', 'delta'],
          rows: [['probe-shortlists.mjs', '+12', '-3'], ['probe-shortlists.test.js', '+4', '-9']],
          details: [
            [{ type: 'diff', diffs: [{ path: 'probe-shortlists.mjs', oldText: 'const hit = names.find((name) => name === want)', newText: 'const hit = resolveThroughAgent(names, want)' }] }],
            [{ type: 'diff', diffs: [{ path: 'probe-shortlists.test.js', oldText: null, newText: "test('plugin-scoped skill names resolve', () => { … })" }] }],
          ],
        },
        { type: 'accordion', items: [
          { title: '第一次为什么挂了', items: [{ type: 'text', size: 'body', content: '带作用域的名字（`plugin:skill`）按字面匹配不上；走代理层解析就对了。' }] },
          { title: '测试输出', items: [{ type: 'text', size: 'body', mono: true, content: '› node --test probe-shortlists.test.js\nℹ tests 71\nℹ pass 71\nℹ fail 0' }] },
        ] },
      ],
    },
  },
  numbers: {
    say: '负责人最忙，周四是峰值。**运营从周四起基本没动。**',
    spec: {
      gap: 12,
      items: [
        { type: 'chart', kind: 'line', series: [
          { label: '负责人', data: week([8, 12, 10, 19, 14, 6, 4]) },
          { label: '工程师', data: week([6, 9, 11, 15, 12, 5, 3]) },
          { label: '运营', data: week([5, 7, 6, 4, 2, 1, 1]) },
        ] },
        {
          type: 'table', columns: ['Bot', '完成轮数', '比上周'], types: ['text', 'num', 'delta'],
          rows: [['负责人', '74', '+6%'], ['工程师', '61', '+2%'], ['运营', '26', '-9%']],
          details: [
            [{ type: 'keyvalue', pairs: [{ key: '最多的一天', value: '周四 19 轮' }, { key: '主要在做', value: '评审合并、修测试' }] }],
            [{ type: 'keyvalue', pairs: [{ key: '最多的一天', value: '周四 15 轮' }, { key: '主要在做', value: '两个功能切片' }] }],
            [{ type: 'keyvalue', pairs: [{ key: '最多的一天', value: '周二 7 轮' }, { key: '主要在做', value: '素材整理，周四起停了' }] }],
          ],
        },
      ],
    },
  },
  decision: {
    say: '要你拍板一件事：技能怎么补。**我推荐 A。**点一个，我照着做。',
    spec: {
      gap: 12,
      items: [
        {
          type: 'choices', title: 'Bot 技能怎么补', prompt: '选一个，我照着做', mode: 'single', submit: '就这么定', action: 'decide',
          items: [
            { label: 'A 先补缺的 3 个', hint: '半天，今晚就能用上', recommended: true },
            { label: 'B 13 个都绑触发点', hint: '两天，更完整，但要重测一轮' },
            { label: 'C 先不补', hint: '缺技能的任务会继续失败' },
          ],
        },
        { type: 'accordion', items: [
          { title: '各自的代价', items: [{ type: 'list', items: [
            { title: 'A', desc: '只补发布、对账、排期三个，其余靠通用技能顶着。' },
            { title: 'B', desc: '每个技能都配触发条件，验收要重跑一遍。' },
          ] }] },
        ] },
      ],
    },
  },
}

/** The card as the Bot writes it in a reply: a ```dsh-ui fence around its JSON. */
export const dshUiFence = spec => `\`\`\`dsh-ui\n${JSON.stringify(spec, null, 2)}\n\`\`\``

/** A whole reply: the sentences, a blank line, then the card. */
export const layeredReply = ({ say, spec }) => `${say}\n\n${dshUiFence(spec)}`
