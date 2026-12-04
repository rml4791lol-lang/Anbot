# 文档地基（2026-12-05）

这一包只改文档：词表、桌面端数据契约、共用组件与变量、文档地图、做事规矩的两条、十条 ADR。没有改 `ds-bot/src`、`ds-bot/index.js`、`app/` 或生成文件。

## 怎么跑起来

```sh
sh scripts/setup.sh --plugin-only
```

## 怎么验

```sh
DSH_HARNESS="$PWD/ds-bot/dev/harness" sh scripts/gate.sh
```

门禁跑单元测试、生成文件一致性和 lint。文档改动不跑冒烟测试。

泄漏扫描看的是提交后的树，不是工作区；先用 `git archive` 展开，再把还没提交的新文档复制进去：

```sh
rm -rf /tmp/anbot-scan-tree && mkdir -p /tmp/anbot-scan-tree
git archive HEAD | tar -x -C /tmp/anbot-scan-tree
# 把这次新增或改过的文档复制进 /tmp/anbot-scan-tree 的同名位置
node scripts/scan.mjs /tmp/anbot-scan-tree
```

「must fix」必须为 0。

文档之间的相对链接不在门禁里；用一个 Node 脚本把每份文档里的方括号链接按文件所在目录解析一遍，确认目标存在。外链和纯锚点跳过。

## 踩过的坑

- `git archive HEAD` 只含已提交的内容。新文档还没提交时，直接扫工作区会把 `node_modules` 也扫进去；扫归档树再把新文件复制进去，才是 CI 看到的那棵树。
- 门禁的 build/lint 步骤会把日志和截图放在主检出下的输出目录，不是当前 worktree。那是生成物，不是源码改动；不要把它的路径写进仓库。
- 文档链接不会被 `npm test` 发现；改完 `docs/README.md` 或任何互链，单独跑一遍链接检查。
- `docs/agents/domain.md` 规定词表在仓库根目录的 `GLOSSARY.md`，没有单独的词表地图；新概念先写进这一份，再写代码。
- `docs/design/data-contract.md` 的状态只有「已有」「这次做」「还没接」。写「这次做」必须带 issue，写「已有」必须带 `main` 上的文件；两者都不成立时不要写成已实现。

## 没验证的

- 没有跑冒烟测试、浏览器测试和桌面端真机检查：这包没有改服务端或界面代码。
