# 踩过的坑

都是 2026-11-30 到 12-06 在这个仓库里实测到的。

## CI

- **`gh pr checks --required` 在汇总检查出现前就是空的。** 必需检查是 `Test result`，快跑完才有。在那之前它打印 `no required checks reported`，退出码却是 1；按失败处理就会在 CI 还健康时放弃（PR #61 被这样晾过）。轮询 `gh pr view --json statusCheckRollup`，读 `Test result`。
- **任务可能 0 步就 CANCELLED，有两种原因。** 一是 macOS、iOS 的 runner 没排上，不是代码问题。二是新 push 取消了旧的 run：`test.yml` 和 `setup.yml` 对 PR 都是 `cancel-in-progress`。先确认这个 run 对应当前 head 的最新提交。旧 run 不要重跑；当前 run 的等整轮跑完再 `gh run rerun <id> --failed`。
- **别对还绿着的运行点「重跑失败任务」。** PR #61 上一次重试把在跑的 macOS 任务取消了，读成了失败。先等，`Test result` 真的红了再整轮重跑。
- **当前 head 的 Windows 打包任务可能在「安装后检查」偶发失败。** 日志是 `Sidebar Session opening failed: Error: Session reference "<uuid>" is released` 和 `The installed app failed its check`，纯文档提交也会出现。用 `gh run view <run> --json jobs` 找失败步骤、`gh run view --job <job> --log` 看具体行；等整轮跑完，再 `gh run rerun <run> --failed`，重跑一次就过。
- **草稿 PR 跳过打包任务会让 `Test result` 变红；`ready_for_review` 也不在 `pull_request` 的默认事件里。** 2026-12-06 起草稿 PR（`github.event.pull_request.draft == true`）不跑四个打包任务（Windows、macOS arm64、macOS x64、Linux），单元测试、lint 和汇总照跑。原因：`changes` 仍按路径把 `app_package_full` 报成 `true`，汇总里的 `check` 于是等一个成功结果，被跳过的任务却是 `skipped`；同一次转正（draft 改 ready）如果没有显式监听 `ready_for_review`，GitHub 不会触发新一轮，打包任务一直不跑。防：打包任务的 `if` 带 `(github.event_name != 'pull_request' || github.event.pull_request.draft == false)`，汇总里这三个任务改用 `package_check`，草稿时把期望结果改成 `skipped`，并在 `on.pull_request.types` 里列上 `ready_for_review`。查：失败行是 `was required for these changes but ended with 'skipped'`；对照那次 run 的 `pull_request` 事件和任务列表，确认草稿时没有打包任务、转正后（或 push）有。
- **「PR Triage Labels」在 `pull_request_target` 事件上启动就失败（`startup_failure`）。** 原因是 GitHub 的默认策略：2026-12-02 起，公开仓库的 `pull_request_target` 默认被拦，要仓库的 Actions 策略显式放行才会跑。这个 workflow 现在改用 `pull_request`（2026-12-07），同仓库分支的 PR 有写权限的令牌，照常自动同步；来自 fork 的 PR 被跳过，只能靠评论或手工打标签。注解不在 REST API 的 check run 里，只能看那次运行的网页：`https://github.com/<owner>/<repo>/actions/runs/<id>`。

## 合并

- **`--match-head-commit` 不收短 sha。** 传短 sha 时 GraphQL 报 `Could not coerce value ... to GitObjectID`。用 `headRefOid` 的完整值。
- **`scripts/merge-main.sh` 合并的是 `origin/main`，开头还会 `git fetch origin dev`。** 远端的名字以 `git remote -v` 为准：先找到哪个远端的 URL 是 Anbot 仓库。`origin` 不是它时，这个脚本合进来的是别的仓库的 main，或者在 fetch `dev` 那一步就停（脚本开了 `set -e`）。做法：用 `git remote -v` 找到 Anbot 仓库的远端，文档分支直接 `git merge <那个远端>/main --no-edit`，代码分支合并后自己跑构建和门禁。2026-12-04 实测。

- **主线动过之后合进来，生成的包可能过期。** 一个改了 `ds-bot/src/client` 的 PR 跑绿以后，主线又合进了另一个改客户端的 PR；两个 PR 先后合并时 git 只是把 `ds-bot/client.js` 按文字合起来，结果不是任何一次构建的输出。2026-12-06 主线因此红了：三个平台的单元测试都只挂在「client.js is the build of src/client」，之后开的 PR 全部过不了必需检查（#126、#133、#140）。合并这类 PR 之前，先看它的分支里有没有主线当前的提交；没有就先合主线、重新 `npm run build`、让 CI 再跑一轮，绿了再合。

## 门禁

- **门禁的锁是整个仓库一把。** 同一仓库（含所有 worktree）同时只能跑一个门禁，第二个报 `another gate is running in this repository` 退出 1。装了 hooks 时推送也会触发门禁（`scripts/install-hooks.sh`），所以推送可能因为这个失败。等 2–5 分钟重推，不要让实现者去改代码。
- **harness 版本要对上。** `DSH_HARNESS` 指向另一个 DSH 版本的安装（比如一个旧版本的源码 checkout）时，`draft-keep.test.js` 和 `test-files-layout.test.js` 会因为包布局不同而失败；去「修」这两个测试就改坏了无关的东西。用本 worktree 里 `npm run harness` 装的那份。

## 扫描

- **文档里的保留目录名会绊倒 `not-public-path-in-docs`。** 在 `.md` 文件里，`spec`、`research`、`backup`、`shots`、`attachments`、`workspace` 这些名字如果出现在空白、反引号、引号、括号、行首或 `../` 之后，并且后面紧跟 `/`，就是 must-fix。`docs/research/...` 因为前面还有一层目录，反而不算；从设计说明链接研究笔记时写完整仓库路径，或把文件放到别处。
- **本地扫描要按 CI 的方式跑。** 用 `git archive HEAD` 导出干净的树到临时目录，再把改动按原路径覆盖进去，`node scripts/scan.mjs <目录> --all`；或者把改动文件带路径复制进一个空目录。只扫改动文件会报缺 `LICENSE`、根目录文件这类结构性 must-fix；扫整个工作区根目录会走进 `node_modules`，几分钟都跑不完。

## 测试

- **整轮 `npm test` 可能卡住而不是失败。** 一个测试文件的子进程跑完用例后仍挂在一个打开的监听上（2026-12-04 是 `test/connectors-slack-flow.test.js`），CPU 0.6 秒、等了 17 分钟，按用例的超时不会触发。认出来是 `node --test` 的进程树只剩一个子进程、0% CPU；单独跑那个文件确认（3/3，3.5 秒），停掉整棵卡住的进程树，重跑整轮。
- **单元测试的清理步骤在 Node 22 上报 `ENOTEMPTY`，重跑才过（#117，前后四个测试文件）。** 不是测试本身的问题：插件的 `dispose()` 不等宿主最后的写入（账本、团队文件、inflight、api runs 都在它之后还在写），而 Node 22 的 `rmSync` 遇到「目录非空」只重扫一次、之后只反复 `rmdir`，扫描之后才落盘的那个文件永远删不掉，重试多少次都只是白等（#121 的 20 次重试就是十秒）。Node 24 起会先把目录改名再删，所以只挂在 `ubuntu-latest · Node 22`。现在 `ds-bot/test/tmp-home.mjs` 在所有 Node 上都先改名再删，`ds-bot/test/tmp-home.test.js` 固定复现它（在 Node 22 上换回旧写法就红）。认出来：日志里 `failureType: 'hookFailed'`，错误是 `ENOTEMPTY … rmdir '/tmp/ds-bot-…'`；遇到就重跑失败的任务，并看是不是又多了别的临时目录没走 `removeHome`。

## 会话记录

- **插件自己写进会话的记录必须是 `plugin:` 记录（#152）。** DSH 读记录时只认自己的事件类型，外加带 `ignorable: true` 的 `plugin:` 记录。用 `session.append('<自己的类型>', …)` 写进去时它照收，下一次启动却整份拒读（`contains event type … unknown to this harness and not marked ignorable`），那个 Bot 的聊天就打不开。2026-12-06 解读功能（#134）这样写了 `intent`，主 Bot 聊过一句、重启一次就中招；单元测试用的是假会话，什么类型都收，冒烟每次先重置、只启动一遍，都没拦住。写：`dshSession.appendPluginRecord(session, 'plugin:anbot/…', data)`；查：测试里用真会话写入，再用 `@deepseek-ai/dsh-session-persistence` 的 `validateStoredEvents` 过一遍写出来的记录。

## 提交

- **有些开发机的全局 ignore 会静默丢掉整个目录。** 全局 ignore 可能忽略任意层级的 `parts/`、`lib/`、`build/`、`dist/`、`var/`、`logs/` 等目录名；`git add <父目录>` 会跳过它，`git status` 也不显示。2026-12-04 一个原型的 `parts/` 就这样没进第一次提交，干净检出构建不了，独立评审才发现。提交新目录前先 `git ls-files <目录>` 和磁盘对一遍，或 `git check-ignore -v <路径>`；被忽略的用 `git add -f`，再用 `git archive HEAD` 的干净导出验证。名字可以自由选时，换一个名字。

## 子代理（主代理驱动时）

- 子代理一启动就失败（比如报模型配置缺字段）：查它的代理定义。多数工具在会话启动时加载代理定义，改完要新开会话才生效。
- 评审者卡在等授权：给它的工作只留工作区内的只读操作，评论和标签由主代理代发，别让它去要 `gh`、`curl` 或联网抓取的权限。
- 供应商长时间没有一个完成的请求：是卡住，不是失败；报告并等。
