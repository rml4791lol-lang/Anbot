// 事项是团队的东西，放在 Anbot 的 home 里，和记忆、头像并排；测试用
// ANBOT_XIAOXIAN_DIR 把它指到临时目录。
import { join } from 'node:path'

export function xiaoxianRoot(rt) {
  return process.env.ANBOT_XIAOXIAN_DIR || join(rt.home ?? process.cwd(), 'xiaoxian')
}
