---
name: zcode-github-release
description: "仅为当前 zcode-token-usage-statusbar 分叉（neoblackxt，clean 分支）发版：检查、打包、校验，推 tag 触发本仓 CI 构建 GitHub 正式 Release，验收资产与正文，更新孤儿渠道分支 plugin-releases 的清单，回填 sha256；发布主题资产（主题清单与主题包，发在本仓的两个滚动标签上，先于主插件）；或补充/修订已发布 Release 的更新说明。用户说「发版」「发布新版本」「发 Release」「发布主题资产」「更新渠道清单」「改 Release 说明」时使用。默认只做只读检查与本地打包；提交、推送、tag、主题资产上传、渠道清单推送均须用户针对该动作明确授权（用户级指令的 git-merge-push-guard 逐次拦截，本技能不构成任何推送授权）。"
---

# 本分叉的 GitHub 正式 Release

## 本仓与上游发版流程的差异（先读）

本技能所在仓库是 ByteRax/zcode-token-usage-statusbar 的 clean 分叉。上游同名技能描述的是**上游自己的**流程，下面这些在本仓都不成立，不要照搬：

| 上游做法 | 本仓实际 |
|---|---|
| 调用技能即授权「默认全链」，不再逐项询问 | **每个受保护动作单独授权**：推分支、推 tag、推渠道清单各问一次。用户级指令的 git-merge-push-guard 会拦截未授权的 push（授权 60 秒内有效，过期重问） |
| 远程名 `fork`（双 push URL：GitHub + GitCode 镜像）、`origin`（xhwxt 上游，只读） | 只有 `origin`（`neoblackxt/zcode-token-usage-statusbar`，读写）与 `upstream`（`ByteRax/…`，只读，仅用于 fetch/rebase） |
| `release_tool.py publish --dry-run / --publish`（建 draft、上传、核验、转正） | **不用 `publish`**。推 tag 触发 `.github/workflows/release.yml`：`build` → `verify` → 分叉原则核对（ZIP 实物）→ 构建油猴脚本 → `gh release create`（直接正式发布，无 draft）→ 推进渠道清单 → 渠道消费者验收 → 回填 sha256 |
| GitCode Release 镜像、`plugin-releases-gitcode` 渠道 | 不维护。没有 `gitcode` 远程，不设 `GITCODE_TOKEN`，不传 `--gitcode-repo` |
| 渠道分支是全快照树，`channel-commit` 生成提交，旧克隆 `pull --ff-only` 验收 | 渠道分支 `plugin-releases` 是**孤儿单文件分支**，清单提交由 CI 在 Release 创建后自动完成（只改三字段）。见下节 |
| 发版后创建并合并源码 PR 到默认分支 | 不做。源码就在 `clean` 分支上，tag 直接打在跟进提交上 |

`references/` 里与流程无关的部分照常适用：[更新说明规范](references/release-notes.md)、[发布前检查](references/pre-publish-checks.md)（VERSION 代际、升级链、重启要求）、[发布包合同](references/release-contract.md)、[主题资产发布](references/theme-assets.md)（主题清单与主题包发在本仓的两个滚动标签上，先于主插件）。

## 确认项目、仓库与授权

- 以本技能目录向上三级得到项目根，验证与 `git rev-parse --show-toplevel` 一致，且有 `marketplace.json`、`sync_plugin.py`、`release_tool.py`、`release_unpack.py`、`plugins/zcode-token-usage-statusbar/`。不在其它项目或已安装插件缓存里发版。
- 阅读 `AGENTS.md` §8 与本文[渠道分支不变量](#渠道分支不变量硬约束)。检查 `git status`、当前分支（应为 `clean`）、`git remote -v`。
- 发布目标固定是 `neoblackxt/zcode-token-usage-statusbar`：`gh repo view neoblackxt/zcode-token-usage-statusbar --json viewerPermission,defaultBranchRef` 核验写权限；只读则报告阻塞。
- 版本号：本仓的 `vX.Y.Z` 是上游某个 `vX.Y.Z` 的内容加本分叉的裁剪，取**两边都还没用过的下一个号**。已发布过的号不复用：跟进上游发版通常与上游同号；分叉在上游两个版本之间自己发版时先占了号（v1.5.33、v1.5.34 是设置面板塌陷修复与胶囊布局，v1.5.35、v1.5.36 是 v1.5.34 跟进版与原生胶囊固定宽度版），上游之后把同号用掉时，它的内容并入分叉的下一个版本。不发四段版本号（`release_tool.py` 只接受严格三段 SEMVER）。取号时本仓与上游的 tag、Release 都要查（`git tag --list 'v*'`、`gh release list` 两边各看一次），拟定的号写进授权问题。
- 授权梯度：

| 阶段 | 动作 | 授权 |
|---|---|---|
| A | 只读检查、本地 build/verify/升级链验证、起草更新说明 | 默认可做 |
| B | 提交版本改动；`git push` 分支（rebase 后需 `--force-with-lease`） | 每条 push 单独授权 |
| B | 主题资产上传（`python -B scripts/release_theme_assets.py publish --sequence N --yes`）：在本仓创建或更新滚动标签 `themes-objects`、`themes-catalog` 的 Release | **单独授权**（对外动作、不可撤回）；必须在推 tag 之前完成并通过 `check` |
| B | `git tag -a` + `git push origin vX.Y.Z` | 打 tag 本地可做；**推 tag 单独授权**（不可撤回） |
| — | CI：创建 Release → 推进渠道清单 → 渠道消费者验收 → 回填 sha256 到 `clean` | 全部由推 tag 触发。**推 tag 的授权问题里必须写全**：公开发布并不可撤回、CI 会向渠道分支 `plugin-releases` 追加一个提交、会向 `clean` 追加一个回填提交 |
| E | 人工只做只读验收（回读 Release、渠道分支、`clean`） | 默认可做；CI 的渠道或回填步骤失败需要人工补推时，那次推送单独授权 |

## 渠道分支不变量（硬约束）

渠道分支是全体市场渠道用户拿到新版本的唯一入口。维护者本机可以不经渠道，所以渠道坏了维护者自己看不到。上游 issue #247、#308、#497 三次都是「已发版，但用户拿不到」。下面的约束对任何会话、任何流程都成立；本技能其它段落与 `references/` 跟它们冲突时，以本节为准。

**本仓的分支形态与上游不同**（维护者裁定，2026-11-26 与 2026-11-30 两次确认）：渠道分支 `plugin-releases` 是**孤儿单文件分支**——只有根目录的 `marketplace.json`，没有源码快照，与源码分支和旧的全快照 tip 都没有共同历史。上游的「只进不退、禁止换根、授权也不能豁免」是为它的全快照分支 + 两台主机的分支保护写的，对本仓不直接适用；但它的**事故教训适用**。

1. **提交只在当前远端 tip 之上追加**：渠道清单的每次更新都是以远端 tip 为父的普通提交，用普通 `git push` 推送（快进，实测输出形如 `0cea1a2..bc59a7c`）。正常情况下由 CI 在 Release 创建后立即完成（`scripts/release_manifest_update.py channel`，幂等）；人工只在 CI 那一步失败后补推。不回退、不改写已有提交、不再次换根——换根会让停在上一个 tip 上的市场克隆跟不过来（实测：孤儿化前的旧全快照 tip 在现分支上不可达）。推送被拒（非快进）就停下重读远端，不加 `-f` 也不加 `--force-with-lease`——被拒说明远端 tip 不是自己以为的那个，先弄清原因。任何**再次换根**都必须由用户针对该动作明确授权。
2. **验收从用户的位置做**：渠道推送之后必须做「消费者验收」，清单内容一致不算数：① `git ls-remote origin refs/heads/plugin-releases` 的 SHA 等于本次推送的提交；② `git fetch origin plugin-releases` 后 `git rev-parse origin/plugin-releases^` 是推送前记下的远端 tip（没有第二次换根）；③ **全新克隆**该分支能拿到清单、版本等于目标版本、ZIP URL 与 sha256 与本次 Release 三方一致（命令见[发布后收尾](references/post-release.md#消费者验收渠道分支)）。三项有一项没做或不过，不得写「渠道可更新」「用户会自动看到」。
3. **改「渠道怎么交付」先取证**：凡改动渠道分支的树形态、提交工具、分支布局，或在规格、规则、本技能里写下「宿主如何消费渠道」的说法，动手前必须拿到宿主消费机制的实证（宿主源码，或真实市场克隆的目录、`known_marketplaces.json`、`installed_plugins.json`），并先在线上之外验证再推送。从「首次下载能过」推断「已有克隆能跟上」不成立（#497 就是这样发生的；本仓 2026-11-23 的孤儿化事前也没做这项取证，事后补做才确认新消费者可用、旧的快进克隆不可达——当时没有老用户所以没有造成影响，但顺序是错的）；没有实证的机制描述不得写进任何文档。
4. **本仓不使用 `release_tool.py channel-commit`**：它缺省拒绝孤儿提交（`--orphan` 仅限首次创建），其校验与补推/对账能力都建立在渠道分支有可快进的历史之上。代码随上游采纳以减少差异，本仓发版不调用；它拒收本仓的渠道提交属预期行为。`reconcile`、GitCode 镜像（`gitcode_mirror`）同理不用。

## 隔离：在干净的 worktree 里做本地验证

`release_tool.py build` 要求输出目录尚不存在；发布相关文件应无未提交改动。本地验证（阶段 A）在 detached worktree 里做，不在开发工作区里留产物：

```bash
git fetch origin
git worktree add --detach .worktrees/verify-vX.Y.Z <目标提交>
```

目标提交是 `clean` 上含正确版本号的那个跟进提交。验证完 `git worktree remove`；有未跟踪文件（`__pycache__` 等）会拒绝，先看是什么再删，不直接 `--force`。回到项目根操作，相对路径 `.worktrees/…` 在 worktree 内会嵌套。

## 检查与打包（阶段 A）

在验证 worktree 根目录执行：

```bash
python sync_plugin.py --check                 # 副本一致
python sync_plugin.py --verify-manifests      # 分发清单一致
python scripts/build_overlay.py --check
node --check overlay.js && node --check inject-main.cjs
python -B -m unittest discover -s tests -p 'test_*.py'
node --test tests/*.test.cjs
```

- 测试基线：本机有一批与改动无关的环境性失败（名单与定责方法见 `AGENTS.md` §6）。有新红先定责，不带着未定责的新红发版。
- 本地 build + verify（与 CI 同款参数，`--repo` 必须是本仓）：

```bash
python release_tool.py build --repo neoblackxt/zcode-token-usage-statusbar --out <临时目录>/dist --version X.Y.Z
python release_tool.py verify --repo neoblackxt/zcode-token-usage-statusbar \
  --zip <临时目录>/dist/zcode-token-usage-statusbar-vX.Y.Z.zip \
  --manifest <临时目录>/dist/release-manifest.json
```

- Windows 上临时目录给绝对路径（`C:/Users/…/AppData/Local/Temp/…`）；Python 把 `/tmp` 解析到 `<当前盘>:\tmp`，`build` 会报 `[WinError 5] Access is denied: '\\tmp'`。
- 按 [发布前检查](references/pre-publish-checks.md) 做 VERSION 代际检查、油猴脚本 `@version` 递增检查、升级链验证（历史 tag 的解包器逐个校验新包）、重启要求判定。升级链的 tag 列表取**本仓历次 Release**（`gh release list`）里 v1.5.21 及以后的：≤v1.5.20 的在野解包器不认 v1.5.21 起的 Release 资产形态清单，对本仓之后的任何包都报 `marketplace plugin name/version/source disagrees`（v1.5.29、v1.5.31 两次实测），属已知既有限制（CLEAN_FORK.md §六），不算新红；v1.5.21 及以后有任何一版拒绝或取不到才不得发布。
- **打包前核对分叉最高原则**（本仓特有，上游没有）：解包后的 ZIP 实物里 `hooks/prompt-submit.py` 只有 `emit("")`、`hooks/session-start.py` 不写 `additionalContext`、`overlay_install.py` 的 `run_hook` 体内没有安装/补桥/提示调用、自动行为缺省关守卫在位（八项：`plugin_auto_update`、`auto_compact_patch`、`cdp_debug_port`、`mobile_relay.enabled`、`pricing.fetch`、资源与性能中心总开关 `sysmonCfg.enabled`、`suggest_enabled`（建议下一条提示词）、轮播扩展词包远程下载（`extraFetch`）——后两项上游 v1.5.30 起缺省开；另核对两项界面缺省：像素伙伴默认全员休息、昼夜摆件默认关（2026-12-03 裁定）；资源中心那项在 `overlay.js` 里：`zuRcDefaultCfg` 返回 `enabled: false`，`zuRcRegNormalize` 的兜底是 `dflt.enabled` 而不是写死的 `true`）、随包文档不指向官方上游包。做法：`python scripts/release_fork_check.py --zip <包>`（零依赖，退出码 0/1；CI 在 `verify` 之后自动跑同一检查，`tests/test_release_fork_check.py` 用注入回归形态的变异包确认每项都拦得住）。上游新版本可能引入新的注入形态，rebase 时已按原则裁剪，发版前再核一遍实物；检查本身与 `tests/` 冲突时以 `tests/` 为准并修脚本，不放宽测试。
- **主题资产先于主插件**（主包不带主题引擎与主题包，用户应用主题时从信任根 `theme-trust.cjs` 所指的本仓 Release 下载；细则见[主题资产发布](references/theme-assets.md)）：

  ```bash
  python -B scripts/release_theme_assets.py plan     # 本地构建、清单、演练，核对序号规则
  python -B scripts/release_theme_assets.py check    # 只读：线上清单与对象同这份源码一致、未过期
  ```

  `check` 输出「一致」才能发主插件。不是「一致」（本仓还没发布、主题源码变了、线上清单过期）就先发布主题资产：`publish --sequence <序号> --yes` 是对外动作，单独授权；发布后重跑 `check`。顺序反了，装了新插件的用户点「应用主题」会装到旧包或 404。

## 更新说明

规范见[更新说明规范](references/release-notes.md)，要点：

- 核实范围：上界是目标提交，下界是**本仓上一个正式 tag**（`git tag --list 'v*' --sort=-v:refname`）。本仓 tag 是重打过的（指向本分叉提交，不是上游提交），所以 `PREV..TARGET` 就是本仓两版之间的真实改动。
- 内容以**用户视角**写本版变化，主要来自上游同版本的改动加本分叉的调整（比如裁掉了什么、v305 退役这类影响行为的决定）。上游 Release 正文可作素材，但要对照本仓实际：上游写了而本仓裁掉的（注入类提示、自动安装）不写；本仓有的调整补上。
- 正文**只保留「新功能」「修复与改进」两个章节，直接从 `###` 标题开始**，不加 `# vX.Y.Z` 标题、不加导语——⚙ 面板的更新日志卡片按这个结构渲染。条目单条 12～32 字、句末不加句号、不堆内部名与版本号。
- 必须重启时在相关条目末尾补「更新后请完全退出 ZCode 再打开」（按 `pre-publish-checks.md` 的 diff 命令判定，不凭印象）。
- 用 Write 保存为 UTF-8 的 `release-notes.md`，放临时目录。**标签注记里只写一句**（CI 把注解当草稿正文，见下节），详细正文在 Release 创建后用 `gh release edit --notes-file` 补。

## 提交与 tag（阶段 B）

**版本推进提交改的不止三处**：两份 `plugin.json` 的 `version`、根 `marketplace.json` 条目的 `version`／`source.url`／`source.sha256`（64 个 `0` 占位），再加 `src/mobile/00-meta.js` 头部的 `@version`（递增到下一个空号）。油猴脚本的两个 `.user.js` 资产由 CI 按发布源码现建、内嵌完整的桌面 overlay，内容每版都在变；版本号只认这个文件，没有测试守它（`plugin.json` 与 `marketplace.json` 的版本一致有契约测试守）。漏递增时油猴扩展不会提示更新，发布后验收的「`@version` 高于上一个 Release」也过不了，而那时资产已公开、不能覆盖。

1. **确认前置**：`git status` 干净；两份 `.zcode-plugin/plugin.json` 与根 `marketplace.json` 的 `version` 都是 `X.Y.Z`；`marketplace.json` 的 `source.url` 指向 `vX.Y.Z` 资产、`sha256` 是 64 个 `0`（过渡态占位，`catalog_source_error` 允许）；`src/mobile/00-meta.js` 的 `@version` 高于上一个正式 tag 里的值（按 [发布前检查](references/pre-publish-checks.md)「油猴脚本 @version 递增检查」跑一遍）；`tests/test_plugin_contract` 等契约测试绿；`python -B scripts/release_theme_assets.py check` 输出「一致」。
2. **推分支**（单独授权）：rebase 之后本地与远端分叉，需要 `git push --force-with-lease origin clean`。授权问题里写明这是强推、覆盖远程 `clean`、本地领先多少个提交。
3. **打 tag**（本地，不需授权）：`git tag -d vX.Y.Z`（若本地有 fetch 带来的上游同名 tag——它指向上游提交，直接推会发布错的东西）→ `git tag -a vX.Y.Z -m "vX.Y.Z：<一句话>" <本仓提交>` → **`git rev-parse 'vX.Y.Z^{commit}'` 核实指向本仓提交**。上两次都在这一步出过问题：第一次 hook 拦了整条命令导致删/打 tag 没执行、只推了上游 tag；所以删、打、核实三步一条命令内完成，核实通过后再单独推。
4. **推 tag**（单独授权；问题里写全「会触发 CI 公开发布并向渠道分支 `plugin-releases` 与 `clean` 各追加一个提交，发布不可撤回」）：`git push origin vX.Y.Z`，然后 `git ls-remote --tags origin 'refs/tags/vX.Y.Z^{}'` 回读，确认远端 tag 指向本仓提交。

## CI 构建与验收

推 tag 后 `gh run list --repo neoblackxt/zcode-token-usage-statusbar --limit 3 --json status,conclusion,headSha,workflowName` 看 `release` workflow，`headSha` 必须是发布提交。CI 依次做：

1. `sync_plugin.py --check` + 版本对齐 + 语法。
2. `build`（`--repo ${{ github.repository }}`）→ `verify`，随后 `scripts/release_fork_check.py` 对解包后的 ZIP 实物核对分叉原则（零注入、hook 不自动安装、缺省关守卫、随包文档不指上游、主题下载源指向本仓）。
3. `build_userscripts`，并校验脚本头指向本仓 Release。
4. `gh release create`，资产四个：插件 ZIP、`release-manifest.json`、`zusage-mobile.user.js`、`zusage-mobile.debug.user.js`。
5. 推进渠道清单：取 `plugin-releases` 远端 tip，`scripts/release_manifest_update.py channel` 只改 `version`/`source.url`/`source.sha256` 三处，普通快进推送。
6. 渠道消费者验收：全新克隆渠道分支，清单的版本 / URL / sha256 与本次 Release 一致。
7. 回填 sha256：在 `clean` 远端 tip 上把根 `marketplace.json` 的占位哈希换成真实值，普通快进推送。

第 4 步之后每一步都幂等：重跑时 Release 已存在就跳过创建，清单已是目标状态就不提交。所以第 5–7 步失败（渠道推送被拒、回填被拒）可以直接 `gh run rerun <id>`，不会产生第二个 Release 或重复提交。**推 tag 之前**先 `git fetch origin` 确认 `clean` 与 `plugin-releases` 的远端 tip 都是自以为的那个——CI 的两次推送都是普通快进，远端被别处推进过就会在那一步失败。

CI 成功后本地要做的只有一件：`git pull --ff-only origin clean` 拿回 CI 的回填提交（此后本地 `clean` 落后远端一个提交，不拉回下次推分支会被拒）。渠道分支不需要本地分支。

验收（CI 成功后逐项做，缺一项不算发布完成）：

- `gh release view vX.Y.Z --repo neoblackxt/zcode-token-usage-statusbar --json isDraft,tagName,assets`：`isDraft=false`，四个资产齐全且 `state=uploaded`。
- **内容对账**：在验证 worktree 里按同款参数本地 build，把 Release 的 ZIP 下载到临时目录，然后逐成员比对内容：
  `import release_tool; release_tool.zip_members(本地包) == release_tool.zip_members(线上包)`（`zip_members` 返回 `[(成员名, 解压后的字节)]`）。上游 v1.5.24 起 ZIP 成员一律 DEFLATE-9，**压缩字节随打包机的 zlib 实现变化**（本机 Windows 与 CI 的 ubuntu 不保证相同），所以不能要求 sha256 相等——字节恰好相同更好（此时 sha256 必然一致），不同则以成员内容为准。成员内容不等说明 CI 构建的提交与本地不是同一份内容，停下查清。
- **sha256 以线上为准**：`release-manifest.json` 资产里的 `asset.sha256` 就是实际托管那份 ZIP 的哈希，CI 写进渠道清单与 `clean` 的都是它；核对它等于 `gh release view --json assets` 里 ZIP 的 `digest`。
- **正文**：CI 把标签注解当正文（`git tag -l --format='%(contents)'`），所以此时只有一句话。用 `gh release edit vX.Y.Z --repo neoblackxt/zcode-token-usage-statusbar --notes-file <release-notes.md>` 换成完整正文，然后回读 `--json body` 比对（只允许 CRLF 与末尾空白差异）。这是发版里唯一还需要人工写的对外内容。
- **油猴脚本资产**：两个 `.user.js` 的头部 `@downloadURL`/`@updateURL` 是 `https://github.com/neoblackxt/zcode-token-usage-statusbar/releases/latest/download/…`，`@version` 高于上一个 Release 里的版本。下载资产核对：头部字段名后是两个空格，脚本比对用 `\s+` 匹配；`@version` 的值应等于发布提交里 `src/mobile/00-meta.js` 的值，二者不等或没递增都说明发布前检查没做。
- **渠道与回填**：按下面两节回读。
- 冷文件有变更时 `plugin-updater.cjs` 会给用户点亮待重启红点；这是预期行为，不需要处理。

CI 失败：`gh run view <id> --log-failed`。分两种情况：

- 第 1–4 步失败（Release 还没创建）：没有产生任何对外的东西。修好后在**新提交**上打**新 tag**，或由用户决定移动 tag（见[发布失败与回退](references/publish-failures.md)）。
- 第 5–7 步失败（Release 已公开，渠道或回填没做完）：**不重跑发布**。渠道推送被拒多半是远端 `plugin-releases` 被别处推进过，先 `git fetch` 读清远端 tip 再决定；需要人工补推时按[发布后收尾·补推](references/post-release.md#补推ci-的渠道或回填步骤失败)做，那次推送单独授权。收尾报告第一行写明哪一步没完成。

## 渠道清单与消费者验收（CI 自动推进，人工只读验收）

渠道分支 `plugin-releases` 是宿主市场登记读取的入口，告诉第一次安装的用户「最新版是哪个 ZIP」。已安装用户的日常更新走插件自带的更新器（按 GitHub Releases 查新），不读它。CI 在 Release 创建后自动推进，人工这一段只做回读：

1. `git fetch origin plugin-releases`，读 `git show origin/plugin-releases:marketplace.json`：`plugins[0].version` 是 `X.Y.Z`，`source.url` 以 `/releases/download/vX.Y.Z/zcode-token-usage-statusbar-vX.Y.Z.zip` 结尾（地址带版本目录），`source.sha256` 等于 Release 的 ZIP 哈希，`description_i18n` 与 `icon` 还在。
2. `git rev-parse "origin/plugin-releases^"` 是推 tag 之前记下的远端 tip（CI 没有换根）。
3. 按[发布后收尾](references/post-release.md#消费者验收渠道分支)的命令块跑一遍全新克隆验收（三项都打印）。

CI 的渠道步骤失败、需要人工补推时，用同一个脚本，不要手工改 JSON：

```bash
git fetch origin plugin-releases
git worktree add -B release-channel-vX.Y.Z .worktrees/channel-vX.Y.Z origin/plugin-releases
ART="$(mktemp -d)" && ART="$(cd "$ART" && pwd -W 2>/dev/null || pwd)"
gh release download vX.Y.Z --repo neoblackxt/zcode-token-usage-statusbar -p release-manifest.json -D "$ART"
python scripts/release_manifest_update.py channel .worktrees/channel-vX.Y.Z/marketplace.json "$ART/release-manifest.json"
git -C .worktrees/channel-vX.Y.Z diff --stat     # 1 file changed, 3 insertions(+), 3 deletions(-)
git -C .worktrees/channel-vX.Y.Z commit -am "渠道清单 vX.Y.Z：指向正式 Release 资产（sha256 <前 12 位>…，孤儿单文件分支三字段更新）"
git push origin release-channel-vX.Y.Z:plugin-releases   # 单独授权；普通快进，被拒就停下重读远端
git worktree remove .worktrees/channel-vX.Y.Z && git branch -D release-channel-vX.Y.Z && rm -rf "$ART"
```

脚本退出码 3 表示「不适用」（清单已是更新的版本），此时不要推送。推送后重做上面三项回读。

## 回填 sha256

CI 自动：在 `clean` 远端 tip 上把根 `marketplace.json` 的 64 个 `0` 换成 Release 的真实 sha256 并推送。人工只核对 `git show origin/clean:marketplace.json` 里的 `source.sha256` 等于 Release 的值，然后 `git pull --ff-only origin clean`。CI 的回填步骤失败需要人工补时：拉回 `clean` 后跑 `python scripts/release_manifest_update.py backfill marketplace.json <下载的 release-manifest.json>`，`python -B -m unittest tests.test_plugin_contract` 确认绿，提交「vX.Y.Z 清单 sha256 回填（<前 12 位>…，与 release 资产/manifest 三方一致）」，推送（单独授权）。

## 收尾报告

逐项报告，未执行的写「未执行」：

- 本地验证：测试结果（含环境性失败的定责）、build/verify、升级链、分叉原则核对、主题资产核对（`release_theme_assets.py check` 的结果）。
- 分支与 tag：推送的目标提交、远端 tag 回读结果。
- CI：七个步骤的结果；重跑过要说明原因。
- Release：URL、四个资产、本地/CI 包的成员内容对账结果（字节是否恰好相同另报）、正文是否已替换为完整版。
- 渠道：`OLD → 新 tip`、回读三项、全新克隆验收结果。
- 回填：`clean` 上的回填提交、本地是否已拉回。
- **三方一致**：Release ZIP sha256 = 渠道清单 sha256 = `clean` 远端 marketplace sha256；三处版本号一致。

只有日志、测试、Release 与渠道回读证据齐全，才能说「发布完成」。
