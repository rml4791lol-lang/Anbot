# 踩过的坑

都是 2026-11-30 到 12-02 在这个仓库里实测到的。

## CI

- **`gh pr checks --required` 在汇总检查出现前就是空的。** 必需检查是 `Test result`，快跑完才有。在那之前它打印 `no required checks reported`，退出码却是 1；按失败处理就会在 CI 还健康时放弃（PR #61 被这样晾过）。轮询 `gh pr view --json statusCheckRollup`，读 `Test result`。
- **任务可能 0 步就 CANCELLED，有两种原因。** 一是 macOS、iOS 的 runner 没排上，不是代码问题。二是新 push 取消了旧的 run：`test.yml` 和 `setup.yml` 对 PR 都是 `cancel-in-progress`。先确认这个 run 对应当前 head 的最新提交。旧 run 不要重跑；当前 run 的等整轮跑完再 `gh run rerun <id> --failed`。
- **别对还绿着的运行点「重跑失败任务」。** PR #61 上一次重试把在跑的 macOS 任务取消了，读成了失败。先等，`Test result` 真的红了再整轮重跑。

## 合并

- **`--match-head-commit` 不收短 sha。** 传短 sha 时 GraphQL 报 `Could not coerce value ... to GitObjectID`。用 `headRefOid` 的完整值。

## 门禁

- **门禁的锁是整个仓库一把。** 同一仓库（含所有 worktree）同时只能跑一个门禁，第二个报 `another gate is running in this repository` 退出 1。装了 hooks 时推送也会触发门禁（`scripts/install-hooks.sh`），所以推送可能因为这个失败。等 2–5 分钟重推，不要让实现者去改代码。
- **harness 版本要对上。** `DSH_HARNESS` 指向另一个 DSH 版本的安装（比如一个旧版本的源码 checkout）时，`draft-keep.test.js` 和 `test-files-layout.test.js` 会因为包布局不同而失败；去「修」这两个测试就改坏了无关的东西。用本 worktree 里 `npm run harness` 装的那份。

## 子代理（主代理驱动时）

- 子代理一启动就失败（比如报模型配置缺字段）：查它的代理定义。多数工具在会话启动时加载代理定义，改完要新开会话才生效。
- 评审者卡在等授权：给它的工作只留工作区内的只读操作，评论和标签由主代理代发，别让它去要 `gh`、`curl` 或联网抓取的权限。
- 供应商长时间没有一个完成的请求：是卡住，不是失败；报告并等。
