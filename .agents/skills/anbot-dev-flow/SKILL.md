---
name: anbot-dev-flow
description: 在 Anbot 仓库里把一个功能从 issue 做到合并：对账、开 worktree、装环境、拆活、门禁、PR、独立评审、等 CI、合并，以及什么时候停下来问维护者。给驱动子代理的主代理用，也给单独干活的代理用。触发词：做一个功能、开发流程、从 issue 到合并、开 PR、anbot-dev-flow。
---

# Anbot 开发流程

目标：**一个 issue → 一个 PR → 一次独立评审 → CI 绿 → 合并**，每一步的证据都留在 GitHub 上。

规则以 [AGENTS.md](../../../AGENTS.md) 和 [CONTRIBUTING.zh.md](../../../CONTRIBUTING.zh.md#协作方式) 为准，本文只写怎么做。动手前先读这两份。

## 边界

- **规格定了才开工。** 普通 bug 可以直接开 issue；安全问题不开公开 issue，走仓库 Security 页的 Report a vulnerability。功能的新想法先在 Discussions 里讨论，维护者认可后再开 `enhancement` issue，并在 issue 里写几句打算怎么做。开工前把 issue 指派给自己、写「我来做」。带 `maintainer` 的等维护者回复，别人认领的不碰。
- **停下来问维护者的只有下面这些**，其余的在 issue 定下后一路做到合并：
  - 产品方向；改已定的设计（`docs/plans/`、`ARCHITECTURE_DECISIONS.md`）；改协作规则（`AGENTS.md`、`CONTRIBUTING.md`、`CONTRIBUTING.zh.md`）；发版和架构。
  - 界面改动的确认（维护者 2026-12-06 改）：可点原型先一起给负责人看，实现不等确认、接着做；PR 里带截图，负责人事后看成品，被否的重做。验收有两种：负责人确认原型不再卡任何一步；合并仍要总指挥对着原型验收实现——实现符合原型，测试、客户端构建检查和 lint 通过，独立评审通过，没验收的不合。（两种验收是总指挥定，负责人可改）
  - 打 tag 和发 Release、对外发布内容、删文件、改仓库以外的东西、换自己用的模型或供应商、运行会启动或替换已安装应用的脚本（如 `app/scripts/check-packed.mjs`、`app/scripts/install-local.sh`）。
  - 装 hooks 时 `scripts/install-hooks.sh` 退出 1：别的工具已经设了 hooks 路径。停下，不用 `--force` 硬换。
- **不碰用户自己的数据**：不把测试或脚本指向 `~/.dsh`、`~/.anbot`、`~/.ds-bot` 或桌面应用的数据目录。测试用 mock 模型 `ds-bot/dev/mock-llm.mjs`，数据放 `.dsh-test-<name>/`。

## 0. 分工（主代理驱动子代理时）

- 主代理对账、拆活、看 diff、重跑关键测试、安排评审、代发评审结论、合并；子代理按 TDD 实现。
- 子代理交回的结果是自述，不是事实：主代理重跑关键命令再信。
- 可以几组同时推进，合并一个一个来；每支 PR 只基于 `main`，不叠 PR。
- 同一处测试或评审连着失败两轮就放下，记下原因，换下一个；评审用的模型不通就换一个能用的，不停等。

## 1. 对账

```sh
git fetch <远端>            # 本文写 anbot，名字以 git remote -v 为准
gh issue view <n> --repo rml4791lol-lang/Anbot --comments
```

以远端 `main` 为准，不以本地分支为准。读完 issue 的正文和评论再动手。

## 2. worktree 和环境

```sh
git worktree add -b feat/<issue>-<name> ../Anbot-wf-<name> anbot/main
cd ../Anbot-wf-<name>
sh scripts/setup.sh              # 不改 app/ 时加 --plugin-only
sh scripts/install-hooks.sh      # 让 pre-push 钩子生效；重复跑无害
node -p "require('./ds-bot/dev/harness/node_modules/@deepseek-ai/dsh/package.json').version"
```

最后一条打印的 DSH 版本要和 `ds-bot/dev/harness/package.json` 里钉的一致。分支名用 `fix/<issue>-<name>`、`feat/<issue>-<name>`、`docs/<name>` 或 `chore/<name>`。`install-hooks.sh` 发现 `core.hooksPath` 已经是别的路径时会退出 1，见上面的边界。

## 3. 实现

- 拆成小步，每步一个小提交。先写失败的测试，再写实现。
- 改了 `ds-bot/src/client/` 或 `link/src/`：在 `ds-bot/` 里 `npm run build`，把生成的 `client.js`、`link.js` 和源码一起提交。不手改生成文件。
- 插件里给用户看的文字是英文；改了 `README.md` 就同步 `README.zh.md`。

## 4. 门禁

在 worktree 根目录：

```sh
DSH_HARNESS="$PWD/ds-bot/dev/harness" sh scripts/gate.sh   # 单元测试、构建、lint
(cd app && npm test)                                       # 改了 app/ 才跑
```

- `DSH_HARNESS` 必须指向**本 worktree** 的 harness。不设的话门禁会借主 checkout 的，那边可能是另一个 DSH 版本，过了也不算数。
- 改了 `ds-bot/index.js` 或 `ds-bot/src/host/`：再跑冒烟测试。命令在 `AGENTS.md` 的 Commands 一节，在 `ds-bot/` 里跑，端口用空闲的，跑完 stop。
- 改了 `ds-bot/src/features/browser/host/browser/`：再在 `ds-bot/` 里跑 `npm run test:browser`，第一次先 `npx playwright-core install --only-shell chromium`。
- 门禁报 `another gate is running in this repository`：别的门禁在跑，等 2–5 分钟重跑，不是代码问题。
- 你起的 bench 和进程都要停掉。

## 5. PR

按 `.github/pull_request_template.md` 填全：

- `Fixes #<n>`；Changelog 一句用户看得到的变化；验证勾选如实勾。
- `## Agent` 段写 `Agent: <Agent> (<Model>)`，加对应的 `agent/*` 标签。定过目标版本才加 Milestone。
- 不改 `CHANGELOG.md`。提交作者是人，不加 `Co-authored-by`。
- 负责人在这件事里定了一件事（issue 评论、PR 讨论里的原话）：当天写进 [`docs/agents/decisions.md`](../../../docs/agents/decisions.md)，并进这个 PR 或单独开一个 `docs/` PR 都行。不要只记在自己私有的笔记里。

推送前确认 hooks 装过（第 2 节的 `scripts/install-hooks.sh`）：没装的话 pre-push 钩子不会跑。钩子跑构建和 lint，lint 要用 harness，所以先导出 `DSH_HARNESS`：

```sh
export DSH_HARNESS="$PWD/ds-bot/dev/harness"
git push -u anbot <branch>
```

## 6. 独立评审

派一个没写过这份代码的评审者只读看 diff（只给它工作区内的读操作），按严重度列问题。主代理把结论代发成 PR 评论：

```
Review: approved | changes-requested | needs-decision
Reviewer: <评审的 Agent> (<Model>) @ <短 sha>
```

紧接着打标签：`review/<同上>`，再加 `reviewed-by/<名字>`，名字用 `AGENTS.md` 列的固定几个。评审后又有新提交，标签转 `review/re-review`、去掉旧的 `reviewed-by/*`，重新评审。没有 `review/approved` 不合并。

## 7. 等 CI

```sh
gh pr view <n> --repo rml4791lol-lang/Anbot --json statusCheckRollup
```

只认 `Test result`。别的坑见 [references/failure-modes.md](references/failure-modes.md)。

## 8. 合并

```sh
gh pr view <n> --repo rml4791lol-lang/Anbot --json headRefOid --jq .headRefOid
gh pr merge <n> --repo rml4791lol-lang/Anbot --merge --match-head-commit <完整 sha>
```

不 force-push，不 rebase 已推送的分支。tag 和 Release 先问维护者。

## 9. 收尾

- 合并之后，在同一步删掉这条分支的工作树：自己建的，或者自己派的子代理建的（`git worktree remove <路径>`）。别人的工作树只有 `node scripts/worktrees.mjs` 报 `reapable` 时才删。不跑 `git worktree prune`：它清掉的是目录暂时不在的登记，比如别人的移动盘没挂上的时候。
- 没做完的、没验证的、新发现的问题，写回 issue 或开新 issue。
- 汇报四项：做了什么 / 验证了什么（命令和结果）/ 没验证什么 / 等人决定什么。
