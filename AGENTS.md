# 项目维护指南

面向在本仓库修改代码的 AI 助手。全文以**当前检出源码及测试**为依据，不把本地源码、其它工作树、插件缓存或正式 Release 当成同一版本。

**上游工作纪律（v1.5.36 根指令，分叉沿用）**：改完跑 `python3 -B scripts/check_all.py --dev`（收口 `--gate`、发版 `--full --fresh`、红灯 `--rerun-failed`），红灯先修根因再宣布完成；改了运行链代码时同一轮内部署并验证热重载（细则见 §3），主进程业务改动写进 `domain-<组>.cjs`、`python3 -B scripts/deploy_hot.py --reason <原因>` 整组部署取同 PID 证据，只有 `inject-main.cjs`、`main-supervisor.cjs` 这类冷文件才报「待完全重启」；不提交、不推送、不重启宿主，除非用户明确要求（本仓推送另有逐次授权纪律，见 §8）。

## 分叉最高原则：上下文零入侵（不可协商）

本仓库是上游 ByteRax/zcode-token-usage-statusbar 的 **clean 分叉**（见 [CLEAN_FORK.md](CLEAN_FORK.md)）。分叉存在的唯一理由如下述原则；它优先于本文件其余一切章节、上游的任何实现与惯例。**与上游合并冲突时按本原则裁剪，而不是按上游。**

**对话上下文是用户的工作产物，不是插件的输出通道。** 任何改动不得向模型上下文注入文字——没有"善意"例外，没有"重要提醒"例外，没有"默认关闭所以无害"例外。

具体条款（全部是硬约束，违反任何一条即为回归，必须直接驳回或改掉）：

1. **hook 协议输出**：`SessionStart` / `UserPromptSubmit` 两个 hook 的 stdout 只允许协议 JSON，其中 `additionalContext` 恒为空串；用户可见信息最多走 `systemMessage`（仅 UI 展示，不入对话持久化）与 stderr 日志。
2. **禁止"模型转述"指令**：不得出现任何指示模型"在回复正文第一行/引用块/加粗转述某信息"的指令（上游 `visible_context()` 形态）。"确保用户看见"不是注入的理由——可见性问题用 UI 解决（⚙ 齿轮红点、设置面板、状态条）。
3. **模型不是渲染器**：需要出现在消息流里的内容（如回答末尾统计行）只能由前端确定性渲染；`answer_rate_line` 等配置键只控制纯 UI 行为，永不控制、永不恢复任何注入（上游曾把 UI 开关与注入共用一键，这是已被移除的陷阱，不得回归）。
4. **hook 永不修改客户端文件**：一切 `app.asar` 注入行 / 渲染桥 / 引擎补丁的写入仅经显式命令（`/install-overlay`、CLI）或 ⚙ 面板显式动作；`run_hook()` 路径永不触碰。自动安装/自动修复/自动补桥一律禁止。
5. **自动联网缺省关**：后台更新检查与下载安装、引擎补丁等主动网络/修改行为，缺省一律关闭，须 config 显式 `true` 才发生；配置缺失、损坏视为关闭。
6. **卸载即还原**：卸载链必须还原对客户端的一切修改（含引擎补丁与备份清理），不得残留。
7. **测试守护**：`tests/` 中零注入与显式触发的断言（`test_plugin_contract`、`test_token_rate`、`test_plugin_runtime` 等）是本原则的可执行形态；任何让这些断言变红的改动都是回归，不允许以"调整测试"为名放宽为允许注入。发版前另由 `scripts/release_fork_check.py` 对要发出去的 ZIP 实物再核一遍（源码对、包不对也要拦）。

维护者备忘：上游把模型回复当作"必定被看见的公告通道"（历史成因见 CLEAN_FORK.md 第三节），其新版本可能继续引入新的注入形态。评审上游 changelog 与合并补丁时，第一件事是 grep `additionalContext`、`hookSpecificOutput`、`systemMessage` 与 hook stdout 的变化。

## 0. 唯一事实来源（本文件）

宿主引擎每会话只自动加载本文件（用户级 `~/.zcode/AGENTS.md` + 从工作目录向上找到的第一个 `AGENTS.md`，各限 100KB）：**不要在子目录新建 AGENTS.md**——工作目录落在子目录的会话会只加载它而遮蔽本文件。

**本文件是分叉全部硬约束的唯一事实来源**：上游的 `.zcode/rules/` 目录已废弃（255KB 随行副本与本文件双源漂移，且宿主不自动加载它、可靠性依赖纪律链）。2026-12-02 起本文件只留硬约束与本机工作纪律——上游 AGENTS.md 里的参考型章节（代码地图、必须保持的行为契约、按改动范围选测试的对照表）逐字镜像在 skill `zusage-maintainer-reference`，入口见 §2。维护纪律：

- rebase 遇上游修改 `.zcode/rules/` 的提交一律按删除态解决（`fork_rebase.py` 自动做；手工处理时 `git rm -q .zcode/rules/`），不恢复该目录；上游 v1.5.32 起规则层已迁 `docs/rules/`、根 `AGENTS.md` 砍成存根（abd17bd3）——分叉随上游带走 `docs/rules/`，上游新规则按需 `git show <上游tag>:docs/rules/<领域>.md` 阅读；
- **rebase 后核对参考资料镜像**：`python3 -B scripts/agents_reference_sync.py --source <新基点>`——上游 v1.5.32 起章节来源消失（根指令最小化），脚本识别存根后**冻结不重写**并以 exit 0 提示（BASE 记冻结点 fd9e90e8），镜像仍是 v1.5.31 时点的逐字镜像、行为契约大体仍准，上游重写过的领域以 `docs/rules/` 为准；存根化之前的上游若改名或挪动章节，脚本仍会失败，先改它的 `SECTIONS` 映射再重跑；AGENTS.md 在重放时的冲突由 `fork_rebase.py` 按二级章节三方合并，镜像走的章节不回到本文件；平时用 `--check` 核对，`tests/test_agents_reference.py` 也跑；
- **体积预算**：宿主上限 100KB，本文件到 95KB 测试就红；只写硬约束、陷阱与入口，参考细节进 skill 或 specs。上游 rules 里有长期价值的沉淀（同病同修的陷阱、可复用的定责/验证方法）在跟进提交时**摘译**成一行进对应章节，不整篇搬运；
- 需要上游某子系统的深层说明时按需读上游副本，不恢复目录（维护者 2026-11-30 裁定）：`git show <上游tag>:docs/rules/<文件>.md`（v1.5.32 前的基点在 `.zcode/rules/`）。额度、浮层、桥等分叉原样继承，上游说明对继承代码仍然准；
- 本文件只写长期约束与陷阱；PR 号、提交哈希、发版状态、用例数等易变事实不写入。与源码/测试冲突时以源码与测试为准，并同步修本文件。

**rebase 纪律**（用驱动脚本，不手工 `git rebase`；每条人工核对项都是一次静默丢内容的教训）：

跟进上游一律走 `scripts/fork_rebase.py`（契约 `tests/test_fork_rebase.py`，在合成仓库上跑完整流程）：

```bash
python -B scripts/fork_rebase.py --start <上游 tag>     # 记下 rebase 前状态（备份引用 refs/fork-rebase/pre-*）并开始重放
python -B scripts/fork_rebase.py                        # 能自动解决的直接过；停下列出没见过的冲突
#   人工只解决停点里的块（工作区文件是 ours / base / theirs 三段标记），然后：
python -B scripts/fork_rebase.py --continue             # 推断解法记进缓存、继续，直到结束
python -B scripts/fork_rebase.py --check                # 体检：新提交无标记 / 意图比对 / 缺省关守卫 / 生成物与副本一致
python -B scripts/agents_reference_sync.py --source <上游 tag>   # 镜像重同步，与缓存更新一起随跟进提交入库
```

脚本自动做的：`.zcode/rules/` 删除态；`overlay_install.py` 的冲突全落在 `run_hook()` 内时整个函数取分叉提交的版本，并用 ast 核对它引用的名字在上游新基点里都还在、且不含分叉禁止的调用（安装/补桥/自愈）；AGENTS.md 按二级章节三方合并（旧上游取镜像 `BASE` 指向的提交，上游新增章节只提示不并入）；其余冲突先查缓存 `scripts/fork_rebase_resolutions.json`——**键只认分叉侧**（theirs 行 + 同内容块的出现序号；分叉删行时用 base 行），上游怎么改都命中——再试字符级三方（上游重写长行、分叉在同一行改几个字 → 自动合成）；改到共享源文件就重跑 `sync_plugin.py` / `sync_workbuddy_plugin.py`，改到浮层就重新生成 `docs/ui/ui-lab.html`；已暂存文件里出现冲突标记就拒绝 continue。缓存解法：theirs / ours / ours_redirect / both / both_reverse / version_ours / delete / fine / literal。两份插件清单另有不进缓存的自动规则：只剩 version 行的冲突块取**分叉**版本号（版本号是分叉自己的差异，已发布过的号不复用；取两边都没用过的下一个号，在跟进提交里改），packageLayout 条目块以新基点为准。会冻结上游内容的解法（theirs / both_reverse / delete / literal）命中时若上游侧与记录时不同：文档类条目放行并在报告里提示复核，代码类条目停下（确认无误后把该条目的 `trust_upstream_change` 改成 true）。人工解决的结果由 `--continue` 对着停点快照推断成解法（上下文被改得对不上就不记录），rebase 期间落 `.git/fork_rebase/pending.json`，结束时并回仓库里的缓存文件且不自动提交——**缓存 diff 要看过再随跟进提交入库**。缓存文件要晚于分叉提交才出现在工作区，所以重放途中脚本读的是 rebase 前分叉终点里的那份。想在上游发版前校验缓存，`--rehearse --onto <更旧的上游提交>` 在临时克隆里把分叉提交重放到旧基点上，不动当前检出（演练目录在系统临时目录下，用完手动删）。

工具替不了、仍要人做的：
- **冲突块逐侧取舍，禁止整文件取 fork 终态**：循环里对冲突文件 `git checkout <backup> -- <file>` 会把上游对同一文件的改动整体退回（先例：06 分片丢 38 代台账、59 个文件退回旧版）。先看冲突块——块内无 fork 语义（VERSION 台账、CSS、上游新增测试行）一律取上游；fork 语义在块外会自动合并。
- **基点用上游 tag，不用会被重打的本地同名 tag 做参照**：本仓发版会把 `vX.Y.Z` 重打到 fork 提交，之后 `git diff vX.Y.Z fork` 比的是 fork 自己。算「fork 有意差异集」要以**真上游提交**（`upstream/main` 历史里 `release: vX.Y.Z` 那个，或 `git merge-base`）为参照。
- **rebase 前先算有意差异集与真冲突面**：`git diff --name-only <真上游基点> <fork>` 得有意差异集，与 `<上游上一版>..<新基点>` 的改动取交集即真冲突面；循环解冲突时命中真冲突面必须停下人工看块。
- **重放后体检**：`git diff --name-status <新基点> HEAD` 的结果应恰为有意差异集（D 只有 rules 目录，A 只有 fork 独有文件）；逐项核对分叉核心符号在位（`emit("")`、`visible_context` 恒空、`run_hook` 体内零安装调用、§4「自动行为缺省关」九项守卫、主题信任根指向本仓）。
- **上游重构掉 fork 所守的行为面时，旧分叉用例随上游删**（先例：手机补丁并入 loader 事务后，针对旧独立补丁链的 hook 反转用例整体让位给上游新版测试），再在上游新测试上按分叉契约逐条反转（断言 `assert_not_called` / 归档字节不变），范式见 `tests/test_session_start_channels.py` 的「clean 分叉反转」用例。
- **manifest 的 `packageLayout.files` 以新基点为准**：冲突时取 fork 侧会把上游已删文件的条目带回（幽灵条目使发布包文件集校验失败），重放后用 `sync_plugin.py --verify-manifests` 核对。
- **重放后必须跑全量测试再信「rebase 完成」**：git 自动合并只保证文本接得上，不保证接口对得上。先例（v1.5.27）：`_sub_item` 取了上游版（期望 `sub_timing[5]` 是轮集合）而它的数据提供方是 fork 版（int 计数），14 个用例 `int has no len`；`_proj_untouched` 按 3 元组缓存键写、上游 v502 改成了 2 元组，探测静默短路——两处 git 都报「自动合并成功」。同一函数族（生产者/消费者、缓存键的写方/读方）只取一侧时，逐个核对接形状。
- **重放途中驱动脚本会暂时消失**：`scripts/fork_rebase.py` 由分叉提交引入，重放到该提交之前时工作区里没有它——继续时从主检出运行并显式指定工作树：`python -B <主检出>/scripts/fork_rebase.py --repo <工作树> --continue`。`overlay.js`、`docs/ui/ui-lab.html` 之外的生成物（`pet-library.cjs` 及其插件副本）起冲突时从合并好的源码重建（`python -B scripts/build_pet.py`，再 `python -B sync_plugin.py`）后 `git add`，并把它们从 `.git/fork_rebase/stop.json` 的快照里摘掉，免得被当成人工解法记进缓存。
- **提交历史有变（重做、压缩整理）之后重做缓存，顺序固定为先历史、后缓存**：缓存键按冲突块里分叉侧的原文计算，提交边界一变原文跟着变，旧条目大面积失配（一次重做之后重放，旧条目一条都没命中）；历史重做完之前顺手记下的条目不单独入库。做法：①历史重做完，`python -B scripts/fork_rebase.py --repo <含新历史的检出> --rehearse --onto <上一个上游基点> --from <当前上游基点> --dir <临时目录>`——驱动在临时克隆里把新历史的分叉提交对着旧基点重放，没见过的冲突会停下，解决后用 `--repo <临时目录> --continue` 逐个记录；旧基点还没有的那一段内容（整块 ours 为空）只能整块取分叉侧走完，这类演练专属的条目要把 `trust_upstream_change` 设成 false——真重放时上游侧不是空的就停下待人工，否则会悄悄用分叉的旧块盖掉上游的新内容；②结束时解法已并进临时克隆里的 `scripts/fork_rebase_resolutions.json`，拷回仓库；③缓存文件属于「工具与门禁」那个提交，入库后再重做一轮历史（重做是确定性的，终态只多缓存文件的变化）。

## 1. 项目定位与环境

- 为 ZCode 显示模型速度、token 用量、上下文占比（承载于原生上下文按钮增强，状态条无此格）、套餐额度/账户余额 chip 与 Git 状态 chip。用量统计来自本地 SQLite；套餐额度另走解密凭据直查供应商接口（见 §5），两条链互不推导。
- 数据源按**宿主（host）**分层：`zcode`（默认，逐请求 `model_usage`）与 `workbuddy`（`session_usage` 上下文/credit + 会话正文逐请求用量，解析在 `wb_usage.py`）。宿主适配实现在 `zusage.py` 内（`HOST_CAPS` + `wb_*` 段 + `connect`/`resolve_host`），不改 `sync_plugin.py` 的 ZCode 分发清单；WorkBuddy 插件副本走 `scripts/sync_workbuddy_plugin.py` 独立链，不进发布包。差异与验证方式见 [docs/hosts.md](docs/hosts.md)。
- 技术栈是 Python 标准库、原生 JavaScript、Electron 主进程 CommonJS；不是 npm 前端工程。
- 桌面插件是**安装与查询渠道**，不是原生状态栏扩展：最终仍向客户端 `app.asar` 注入稳定运行目录的加载器。
- 独立安装器和插件共享注入/运行链；CLI、`/usage`、stdio MCP 可独立查询，纯 CLI 没有状态条 UI。
- 用户运行要求：Python **3.8+**，包含标准库 `sqlite3`，无额外 Python 包；桌面主要支持 Windows/macOS，Linux 有路径与权限适配，但不等于所有发行版已实机验收。
- 桌面 `.cjs` 由客户端 Electron 的 Node 环境运行，不要求用户另装 npm 依赖；从 Git 克隆源码才需要 Git。
- 开发测试需要可运行 `node:test`、`node --check` 的 Node，以及 Python；根目录没有 `package.json`、`engines` 或统一 Node 最低版本声明，不虚构 build/lint/format 命令。
- Python 3.8 是兼容目标，不代表全仓已在 3.8 运行验证；新增语法/标准库 API 要检查最低版本，不能仅凭开发机较新解释器通过就宣布兼容。

## 2. 代码地图与参考资料入口

代码地图（模块职责表、分发清单、关键调用链的上游原文）、行为契约细则、按改动范围选测试的对照表都在 skill `zusage-maintainer-reference` 的 `references/`——上游 AGENTS.md 对应章节的逐字镜像，基点记在该目录的 `BASE`。**动对应领域的代码、测试或文档之前先读那一格**；镜像里出现的自动安装、hook 注入、缺省开的自动行为，以本文件首节与 §4 的分叉约束为准。

| 改动涉及 | 先读（`.zcode/skills/zusage-maintainer-reference/references/`） |
|---|---|
| 找模块职责、分发清单（`sync_plugin.py` 的 `FILES`）、调用链 | `code-map.md` |
| 统计口径、速率、上下文占比、项目累计、展示层 | `contracts-stats-rate.md` |
| 套餐额度、凭据、多源调度 | `contracts-quota.md` |
| 窗口/分栏归属、渲染桥、远端路由 | `contracts-window-remote.md` |
| 账号管家（多账号快照、切换与重启、按账号查额度） | `contracts-account-hub.md` |
| 手机远控中继、归档补丁入口 | `contracts-mobile-relay.md` |
| 安装/卸载、Zero-Patch、数据保护与联网边界 | `contracts-install-network.md` |
| 命令、技能、hook 与 MCP 的 frontmatter/manifest 字段 | `commands-skills-metadata.md` |
| 选测试文件 | `test-selection.md`（测试命令与定责方法仍在 §6） |

分叉独有、镜像里没有的文件：`CLEAN_FORK.md`（改造清单与安全审计）、`scripts/release_fork_check.py`（发布包分叉原则核对，CI 在 `verify` 后跑）、`scripts/release_manifest_update.py`（渠道清单推进与回填）、`scripts/release_theme_assets.py`（主题资产发布：本地演练、只读核对、上传与回读）、`.github/workflows/release.yml`（推 tag 发版）、`scripts/agents_reference_sync.py`（本镜像的重同步）、`scripts/fork_rebase.py` 与 `scripts/fork_rebase_resolutions.json`（rebase 驱动与冲突解决方案缓存）、`.zcode/skills/zcode-github-release/`（发版流程）。

关键调用链在分叉里的形态（上游原文见 `code-map.md`，差别都在 hooks 与安装链）：

- 桌面入口、查询泵、快照推送与渲染端身份上报同上游；MCP 与 CLI 使用查询库，插件 `.mcp.json` 经宿主预置 `zcode-python` 直接拉起包内 `usage_mcp.py`，不是统一 `run.py` 入口。
- `hooks/session-start.py` 只做运行文件同步、按配置启动后台更新检查与故障提示——**不自动安装、不补桥、不写任何客户端文件**（原则 4：这些只经 `/install-overlay` 显式链；上游的稳态只读归档缓存快路径——`_read_asar_cache` 命中即跳过自检并 `_revive_orphan_pending`——不接线：它附带孤儿待收尾包自愈，且缓存只在 hook 补桥成功时写入，分叉 hook 不补桥，接了也永不命中）；`hooks/prompt-submit.py` 只记录本会话提问时间，**不向模型上下文注入任何文字**（上游的「上一条回复」背景行注入与统计指令均已彻底移除，原则 1–3）——逐问统计行由前端确定性渲染（依赖 renderer 桥），会话末尾经主桥 `turn-text` 通道调用包内 `token_rate.py --turn --current` 回推富文本；子代理窗格（`sess_subagent_*` 只读分栏，v458）由 03 分片的伪 owner 观察器认领，请求带页面轮号走 `--turn-ref`（specs/subagent-turn-stats-line.md）。
- 安装、补桥、手机钩子、引擎补丁的写入只经 `/install-overlay`、`install.py` 或 ⚙ 显式动作；`overlay_install.py doctor` 是只读体检（`/zusage-doctor` 背后就是它，specs/zusage-doctor.md）：只读取各模块的既有判定并给出修法，安装已排定时不再建议重跑安装。改变 hook 返回值应检查宿主 CLI 契约，不以手工执行代替自然事件验收。

## 3. 源文件、副本与正在运行的文件

- `sync_plugin.py` 的 `FILES` 是共享分发清单（根目录是源，以脚本内定义为准）：
  `usage_mcp.py`、`zusage.py`、`patch_install.py`、`install_monitor.py`、`inject-main.cjs`、`account-core.cjs`、`account-quota.cjs`、`account-remote.cjs`、`python-runtime.cjs`、`plugin-updater.cjs`、`plugin-release.cjs`、`plugin-storage.cjs`、`quota-client.cjs`、`model-puller.cjs`、`engine-patch.cjs`、`mobile-relay.cjs`、`sysmon-client.cjs`、`pet-library.cjs`、`release_unpack.py`、`runtime_lock.py`、`usage_stats.py`、`turn-stats.js`、`overlay.js`、`token_rate.py`、`renderer_bridge.py`、`token_pricing.py`、`pending_zip_patch.py`、`resmon_tool.py`。
- **桌面 `overlay.js`、`quota-client.cjs`、`model-puller.cjs`、`sysmon-client.cjs` 与 `pet-library.cjs` 模块化源码约定**：`src/overlay/00-*.js`..`12-*.js`（104 个模块，含上游 v1.5.35 起的九个 `05-theme-*` 主题常驻分片（specs/theme-on-demand.md）；v509 起 `00-ui-a-tokens-and-icons.js` 设计 Token / 图标 / 层级注册表与 v513 起 `00-ui-b-primitives.js` 浮层公共原语、`00-ui-c-formatters.js` 格式化纯函数层按字典序紧随 `00-boot-state-i18n.js` 加载、顶层零副作用，规格 specs/ui-design-system.md；v510 起 `05-project-icons-glyph.js`/`05-project-icons-registry.js`/`05-project-icons-store.js`/`05-project-icons-ui.js` 本地项目自定义图标，specs/project-custom-icons.md；`05-quota-detail-core.js` 纯逻辑与 `05-quota-detail-dialog.js` 弹框（套餐额度消耗明细，specs/quota-usage-details.md，v514）；`04-` 前缀七文件——词包纯数据、速度 V3 五分片（`04-speed-v3-{charts,core,heat,view,wire}.js`，v384 生成速度 Tooltip V3，规格 specs/speed-tooltip-v3.md）按字典序插在词包与 `04-status-rotator-data.js` 之间加载；`05-project-open-folder.js`（v486 项目菜单「在 Finder 中打开」）、`05-project-icons-{glyph,registry,store,ui}.js`（v510 本地项目自定义图标，specs/project-custom-icons.md）、`05-enhance-context-core.js` 与 `05-enhance-context-collect.js`（v521 提示词增强会话上下文的纯逻辑与采集，specs/prompt-enhance.md）与资源中心的 10 个进程级分片（`05-perf-*` 三片 + `05-resmon-*` 七片，specs/resource-performance-center.md）按字典序排在 `05-status-rotator-runtime.js` 之前、`06-instance-*` 之后不落——它们都在 `06-instance-dom-and-styles.js` 开启实例闭包之前；`05-task-background-running.js`（v512 任务侧栏「后台运行中」动态标识，specs/task-background-running-badge.md）排在 `05-status-rotator-runtime.js` 之后，同样落在实例闭包之前，顶层零副作用、由 12 分片 `spawnInstance` 末尾幂等启动；`05-account-hub-capsule.js`（v536 账号管家顶栏胶囊与轻面板，外层单例：首个启用帧才建 DOM、对账拍走 `createVisibleInterval`、全部文案经 `L()`，specs/account-hub.md）与 `09-account-hub-settings.js`（⚙ 账号管家分区，实例级）同样零副作用启动；`VERSION` 与多行代际台账位于 `src/overlay/06-instance-dom-and-styles.js`）、`src/quota/00-*.cjs`..`05-*.cjs`（9 个模块，含 `05-quota-detail.cjs` 套餐额度消耗明细数据面）、`src/puller/00-*.cjs`..`03-*.cjs`（4 个模块）、`src/sysmon/00-*.cjs`..`05-*.cjs`（6 个模块）与 `src/pet/00-*.cjs`..`16-*.cjs`（17 个模块）分别是 `overlay.js`、`quota-client.cjs`、`model-puller.cjs`、`sysmon-client.cjs` 和 `pet-library.cjs` 的模块化分片源，由零依赖脚本 `scripts/build_overlay.py`、`scripts/build_quota.py`、`scripts/build_puller.py`、`scripts/build_sysmon.py` 与 `scripts/build_pet.py` 拼接生成根产物（`build_overlay.py` 同时校验 `_CLOSURE_ANCHORS` 跨分片闭包符号表）；仓库内仍同时提交拼接后的完整单文件产物及其 `plugins/zcode-token-usage-statusbar/` 副本，保证用户直接从 GitHub 市场安装、Release 包安装或 `git clone` 独立安装时**无需执行任何构建步骤**。修改桌面浮层、额度客户端、模型拉取或资源采样代码时，必须优先修改 `src/overlay/`、`src/quota/`、`src/puller/` 或 `src/sysmon/` 下的对应分片，再运行 `python3 sync_plugin.py`（会先构建桌面、额度、模型拉取与采样器产物，再同步既有插件副本；直接改生成文件会被对应分片覆盖）。
- **油猴脚本产物不入库**：两份 `.user.js` 在 `.gitignore`，任何提交都不含它们，普通功能提交（包括修改桌面 overlay）不构建、不升 `@version`。`sync_plugin.py` 与其 `--check` 不处理油猴脚本。构建器默认输出到 `dist/`（`--out-dir` 可改），`--check [--out-dir]` 只读核对指定目录的产物。正式发版时递增 `src/mobile/00-meta.js` 的 `@version` 并随 `release: vX.Y.Z` 提交，产物由 CI `release.yml`（上游：`release_tool.py publish`）自动构建并随插件 ZIP、`release-manifest.json` 一起上传为 Release 资产（用户经 `releases/latest/download/` 安装与更新）。油猴脚本不进插件分发清单（原 specs/mobile-userscript-build.md 已随上游 v1.5.32 文档重构删除，构建细节在 `scripts/build_mobile_userscript.py` 头注释与 docs/rules/docs.md）。
- **6 处分发清单统一校验**：`sync_plugin.py` 维护 `FILES`、`PLUGIN_ONLY_FILES`、`STANDALONE_RUNTIME_FILES`、`PLUGIN_RUNTIME_FILES`、`COLD_FILES`、`RESTART_HASH_FILES`、`RELEASE_PLUGIN_FILES`、`RELEASE_ZIP_FILES` 派生集合，并在 `sync_plugin.py`、`--check`、`--verify-manifests`（以及 `test_plugin_package.py`）中通过 `check_manifests()` 自动核对 `release_tool.py`、`release_unpack.py`、`install.py`、`overlay_install.py`、`restart_notice.py` 与两份 `plugin.json` 的 `packageLayout.files`。共享文件先改根源码，再同步插件副本；清单外的插件入口、hooks、命令、技能和 manifest **不是生成文件**，应直接维护。新增分发文件须同步 `check_manifests()` 覆盖的全部登记处（上条所列脚本与清单），漏一处即 `--verify-manifests` 红。
- 共享文件（或 `src/overlay/*.js`、`src/quota/*.cjs`、`src/puller/*.cjs`）修改后在仓库根运行：

```bash
python3 sync_plugin.py
python3 sync_plugin.py --check
```

- 上述命令只同步**仓库插件副本**，不更新宿主安装缓存或稳定运行目录。
- **分叉的 `overlay.js` 与上游不同**（指纹内嵌在 `docs/ui/ui-lab.html`）：改过 `src/overlay/*` 并同步后，再跑 `python3 -B scripts/ui_lab_build.py` 重新生成该页，否则 `check_all.py` 的 `ui_lab_build.py --check` 与 `tests/test_ui_lab_build.py` 会红；该脚本帧 worker 的 Windows 环境（`USERPROFILE`/`SystemRoot`/`TEMP`）上游 v1.5.30 起已自带，分叉的同一补丁已让位。上游 v1.5.35 起构建产物在构建期去掉注释（`scripts/js_strip_comments.py`）：`overlay.js`、`pet-library.cjs` 等产物里不再有注释——测试与核对脚本不要在生成物里找注释文字（认代码，或读 `src/` 分片源码）；代际台账只看 `src/overlay/06-*.js` 的 `VERSION` 行。
- 标准运行目录是 `~/.zcode/zcode-token-usage-statusbar/`；插件缓存由宿主管理且可能自定义。`--dev` 可让独立安装直接引用仓库，不能移动该仓库。
- 本地市场仍依赖登记的来源目录，不自动 `git pull`；不要一概建议安装后删除 clone。
- **插件到稳定运行目录的同步**有 hash 基线/mtime 热修保护；根 `install.py` 的运行文件复制是直接覆盖，不能承诺同等保护。首次注入、路径变化或 `inject-main.cjs`、`account-core.cjs`、`account-quota.cjs`、`account-remote.cjs`（冷文件）变更需完全退出并重启；十个主进程子模块（quota/updater/release/storage/model-puller/engine-patch/sysmon/mobile-relay/python-runtime/pet-library/python-runtime/fastfetch-manager）自热换循环合入起随 mtime 轮询零重启生效（旧版 loader 上仍需重启）；可热更新文件也须确认实际加载路径。

### 每次改码后的自动热重载（必做）

每轮代码修改完成后，助手必须在**同一轮任务内主动执行适用的同步、部署与热重载验收**，不等用户再次要求；不是每保存一次文件就部署。仅修改文档（含本文件）、测试或宣传素材时不部署，远端与 MCP 也不能套用桌面热重载流程。

- **不要把“尚未确认加载路径”直接当作交付终点**：应继续检查 asar 注入入口、客户端进程及运行目录来源基线，能安全核实时就在同一轮部署；只有证据确实不足、存在受保护差异或权限限制等无法自行解决的阻碍时，才停止并明确列出阻碍和未部署文件。仓库测试通过或插件副本同步不等于已部署；仅重启客户端也不能让尚未部署的源码生效。要求用户完全重启之前，必须先确认对应冷文件已安全部署到实际加载目录；否则明确说明尚未部署及阻碍，不把重启当作部署替代。交付时逐文件区分「仓库／插件副本已同步」「运行目录已部署」「热重载已验证」和「冷文件待重启」，不把任何一种状态冒充另一种。

1. **先检查，再同步仓库副本。** 按改动范围执行语法检查与相关回归，未通过不部署。共享文件执行本节的 `python3 sync_plugin.py` 与 `python3 sync_plugin.py --check`；同步会扫描整个共享清单，须先核对既有差异，不能把并行会话未完成、未验证的改动一并部署。
2. **核实当前加载位置。** 以目标客户端实际加载的 `inject-main.cjs` 路径为准，结合 asar 入口引用与当前进程启动信息核实，不默认仓库、插件缓存和稳定运行目录是同一份。`--dev` 已直接加载本次修改的源码目录时无需重复复制。尊重显式 `hot_reload:false`，不为触发热更擅自改配置。
3. **安全部署本次改动。** 写入前比较运行文件、来源基与本次修改，保留运行目录热修和其它会话改动，禁止整目录覆盖或借重装绕过保护。`overlay_install.py sync` 是全名单可信同步、没有单文件参数，仅在来源身份匹配且所有待同步差异均属本次已验证范围时使用。需要选择性开发部署时，先备份为 `.pre-<原因>-<时间戳>`，只将已确认可安全更新的文件经同目录临时文件、语法检查后原子替换；内容变化须确保 mtime 也变化。出现 `preserved`、来源身份不符、运行目录领先或并行写入冲突时，停止相关文件部署并说明，不强制覆盖。
4. **按生效类型触发。**
   - `overlay.js`、`turn-stats.js`：部署到实际加载目录后，由主桥按 mtime 轮询检查（`hot_reload` 显式 `true` 时 2 秒、缺省 5 秒、显式 `false` 关闭），任一变化即整体重注入，不刷新页面或重启客户端冒充热重载。
   - `zusage.py`：同一轮询发现变化后自动重启已有常驻 Python（若单独修改被导入的 `usage_stats.py` 或 `token_pricing.py`，因主桥仅监听 `zusage.py` mtime，须连带更新运行目录 `zusage.py` mtime 或确认常驻进程已重启）；未启动常驻进程时，下一次启动读取新代码。
   - 十个 .cjs 子模块 `quota-client.cjs`、`model-puller.cjs`、`plugin-updater.cjs`、`plugin-release.cjs`、`plugin-storage.cjs`、`engine-patch.cjs`、`sysmon-client.cjs`、`mobile-relay.cjs`、`python-runtime.cjs`、`pet-library.cjs`、`python-runtime.cjs`、`fastfetch-manager.cjs`：部署后由 loader `hotReloadMainModules` 在同一 mtime 轮询内热换（语法预检→dispose→清 require.cache→按依赖方向重建→`_hotLoadedAt`→ack 自动销账 marker），零重启生效；旧版 loader（未含热换循环）上仍需完全重启。`inject-main.cjs` 自身与首次注入、加载路径、asar 桥补丁变化：不能热重载，只记录并报告待完全重启，不自行退出或重启 ZCode。关闭热重载（`hot_reload:false`）时上述文件一律回退为重启生效。
   - 其它 Python 工具按下一次相关调用／新进程生效；MCP 已导入的模块需重启对应 MCP 进程，不能把文件同步或下一次工具调用当作重新载入。
5. **验证确实生效。** 部署热文件前记录基线，部署后至少留出一个轮询周期，再检查运行证据：同一 renderer 未导航、未刷新时 `window.__zusageGen` 递增；Python 则核对常驻子进程更替及启动日志；主进程子模块热换的证据是 sync 链写入的 `.plugin-restart-required` 在一个热 tick 内被 `_hotLoadedAt` 路径自动销账（或该模块行为恢复），`__zusageGen` 只证明渲染端。**轮询本身可能被宿主窗口后台节流无限期延迟**（客户端被遮挡时部署可数十分钟不重注入，2026-11-07 实证）：部署后可 `touch` 运行目录热文件强制重触发，并以 `diag-0.json` 的 `FATAL.*` 计数字段归零/消失作为重注入证据；未拿到归零证据前交付措辞保持「已部署、待重注入验证」。随后验证本次目标行为，UI 按根约束使用内置浏览器优先验收，并检查新增错误。文件 hash 一致、单条触发日志或可能滞后的 `diag-*.json` 均不能单独证明成功；客户端未运行、通道不可用或受保护而未部署时，如实标记「未触发／未验证」，不得声称热更完成。

## 4. 开发与兼容性约定

- 保持修改聚焦，沿用现有原生代码与注释密度；不为统一风格引入框架、依赖或大规模重构。
- 新增/调整宿主时：能力差异写进 `HOST_CAPS`（快照随 `caps` 下发），取不到的指标按「不可用」降级而不返回 0 假值；宿主判定为显式参数/env/config 优先，无显式配置时按 agent 跟随（ZCode 构建恒 zcode，WorkBuddy 构建读 workbuddy），「按库存在性」的机器探测只能经 `"host": "auto"` 显式开启——装了其它宿主不能改变 ZCode 用户已有的输出。「在哪个客户端跑」（agent）与「读哪个库」（host）是两件事，asar 自愈等安装链守卫一律判 agent、不判 host。
- Python 聚合缓存（`_cached_agg` / `_cached_project` / `_speed_history_cached` / `_cached_session`）在 `_AGG_TTL_MS` 之外按 `model_usage` 水位 `(库身份, max(rowid))` 延长（水位未变且未超 `_WM_MAX_AGE_MS` 复用，水位变即重算，计算前读取水位，内存库/无连接纯 TTL）：流式期间该表恒定，纯 TTL 会周期性整帧重算。`_cached_agg` 必须保持 `(key, fn)` 二参签名（既有测试以二参 lambda 替身），连接经 `_WmFn` 携带；新增的缓存键须带库身份（`_cached_session` 的 `(库身份, sid, kind)`、`provfbk` 即如此）；`_cached_agg` 的既有键（`scan` / `today*`）不带库身份，换库防线是水位里携带的 `dbkey`（见 `test_watermark_carries_database_identity`），勿当先例；改缓存语义同步 `tests/test_usage_watermark_cache.py`，规格见 [specs/perf-lag-reduction.md](specs/perf-lag-reduction.md)。水位是全库 `max(rowid)`，任何新请求完成都使全部缓存失效，所以这些缓存只改善命中帧、不降冷帧成本（冷帧随 `model_usage` 总行数线性增长）；泵侧另有慢帧冷却（`inject-main.cjs` 的 `lastDoneAt + lastQueryMs`，结算起算、占空比 ≤50%，`activity_min_ms` 只是下限），改泵间隔/超时须同步 `tests/inject-remote-recovery.test.cjs` 的 `drivePump` 占空比用例。
- `.js` 浮层是注入浏览器的脚本；`.cjs` 是 CommonJS。客户端入口可能是 ESM，注入行必须动态 `import`，不能直接 `require`。
- 桌面分片里的宿主颜色引用一律经语义 Token（v516 全量）：写 `var(--zu-ui-c-<T>,var(--color-<host>,原回退))`，不写裸 `var(--color-…)`、不裸读 Token；规则锁 `tests/overlay-ui-token-wraps.test.cjs`，按源码原文断言的既有测试先用 `tests/helpers/overlay-extract.cjs` 的 `unwrapTokens` 规范化再匹配。细则（含「颜色 Token 声明不带注册表回退」的原因）见 [docs/rules/overlay-ui.md](docs/rules/overlay-ui.md)，范围与债务见 [specs/ui-design-system.md](specs/ui-design-system.md) §9.1、§11.3。
- Python 路径使用 `Path`/已有定位逻辑；探测 `/Applications/ZCode.app` 等系统路径（如 `patch_install.py`、`renderer_bridge.py`）须捕获 `OSError`/`PermissionError`，防止在受限沙箱或 macOS TCC 拦截下抛未捕获异常。`python`、`python3`、`python_path` 与宿主实际可执行命令要区分，Windows 不保证有 `python3` 别名：插件 hooks.json 是 command+shell 回退链 `zcode-python → python3 → python → py -3`（首位是宿主自带的托管解释器，覆盖「机器没有独立安装 Python」的形态——Windows 上 `python3`/`python` 是退出码 9009、零输出的 Microsoft Store 存根、也没有 `py` 启动器，旧链三个候选全部失败；候选缺席按命令未找到让位。链只认退出码：两个 hook 脚本入口在读 stdin 前内联 3.8 版本门，低版本解释器以退出码 9 让位，`python_path` 不参与发现（原 specs/hook-interpreter-guard.md 已随上游 v1.5.32 文档重构删除，平台依据见 docs/rules/install-release.md））；`.mcp.json` 以 ZCode 3.19.0 起内置的 `zcode-python` 直接启动 `usage_mcp.py`（预装工具另行下载完成才可用；宿主把其 bin 放在 MCP 子进程 PATH 首位，入口是宿主自带的 Python、带 sqlite3；不再经 node 中转，Windows 每会话省约 120–150MB、macOS 约 25–35MB；ZCode 3.18.2 及以下或预装工具未就绪时 MCP 工具不可用，状态条、hooks 与 CLI 不受影响），不能改回裸 `python3`/`python` 单命令；主桥 `readCfg()` 把 `python_path` 缺省/空值归一为平台默认（win32=`python`，其它=`python3`），注入/安装时写回 `sys.executable` 并在每次 SessionStart 刷新。改这几处前先对当前客户端版本引擎核对 process/command 两种 hook 类型的 schema 与展开语义；回退链成立的平台依据见 [docs/rules/install-release.md](docs/rules/install-release.md)。
- 保留带空格路径、Unicode、引号与平台进程行为的测试。POSIX shell 用既有 `shlex` 引用；Windows PowerShell 的 UTF-16LE `EncodedCommand` 路径不能简化为裸引号。
- Windows 进程查询沿用 `subprocess` argv 与相应解码，不让 Git Bash 转换 `/FI` 等开关；asar 被占用的收尾必须由宿主以外的监控进程执行，不能依赖 ZCode 自己的定时任务。
- 配置只合并需要的键，不整体覆盖 `config.json`；保留未知键、用户显式关闭与个人路径。插件配置事务在锁内重读、合并，再同目录原子替换；损坏或非对象配置不能被默默重建。
- `config.example.json` 是模板，不可原样执行占位的 Python/SSH 路径。缺字段默认值、非布尔异常值与显式 `false` 不能混为一谈，各开关应读相应实现。
- **自动安装在 clean 分叉已禁用**（原则 4）：SessionStart 未注入时只打 stderr 日志，不自动装；安装只经 `/install-overlay`、`install.py` 或 ⚙ 显式动作。`.plugin-overlay-optout` 标记仍写入（卸载链保留），上游的 `plugin_auto_install_overlay`/`ZUSAGE_PLUGIN_AUTO_INSTALL` 遗留值只保留不消费。`plugin_auto_update` 是独立开关；损坏或非布尔更新配置不能启动自动更新。
- **自动行为缺省关（分叉守卫，九项）**：`plugin_auto_update`（后台更新检查与安装）、`auto_compact_patch`（引擎补丁，`=== true` 才打）、`cdp_debug_port`（调试口，`=== true` 才开）、`mobile_relay.enabled`（对象内显式 `true` + `strictOptIn`）、`pricing.fetch`（牌价/汇率联网同步，`is True` 才同步；上游缺省开）、资源与性能中心总开关 `sysmonCfg.enabled`（上游 2026-11-30 起缺省开，分叉维护者同日改关）、`suggest_enabled`（建议下一条提示词：每次回答完成且输入框为空时自动把最近几轮对话发给模型供应商，`=== true` 才启用；上游 v1.5.30 起缺省开，主进程 `suggestEnabled()`、渲染端 `state.suggestEnabled` 初值、⚙ 开关三处同口径）、状态轮播扩展词包远程下载（渲染端 `zuRotBootExtraPacks` 只在 rotator 配置 `extraFetch === true` 时联网；缺省值只在 `defaultRotatorConfig()` 一处，启动门直接读 LS；⚙「自动下载扩展词包」写这个键并立即取一次；上游 v524 起每次注入按 7 天 TTL 自动查新，不看轮播开关）、主题自动更新（渲染端 `zuThemeAutoUpdateEnabled` 只认显式 `"1"`：首拍同步与 6 小时前台周期复查、活动主题自动走更新全链全由它门控，上游 v889/v914 起缺省开，⚙ 主题页头「自动更新」开关显式开启才发生；上游同名的插件更新器开关不受此条管）。资源中心这项的缺省值只在 `zuRcDefaultCfg()` 一处，`zuRcRegNormalize` 的兜底读 `dflt.enabled`——只改默认配置函数不生效（先例：归一化里另写死了 `true`，默认配置改了、新用户归一化后仍被打开，靠契约断言抓出）；整源夹具要「中心开着」须显式给 `{ enabled: true }`。上游把某个默认值翻成开时，rebase 后逐项核对这八处，不以「上游默认开」覆盖分叉决定。
- **自动用卡的临期兜底分钟数是配置项**（`auto_reset_card.fallback_expire_min`，⚙「临期保底」，0~43200 分钟，缺省 30、0 = 关闭规则三；上游写死 30 分钟常量，且不受「卡到期少于」约束——填 1~29 分钟对它无效）：判定（`evaluateAutoReset`）、兜底前提频（`autoHighWaterPollMs`）、视图下发与损坏回显、主进程白名单与健康检查、设置面板的输入格 / 校验表 / 说明文案六处同源；范围与缺省值在引擎归一化、输入框 min、`ARC_RANGES`、`AUTO_RESET_CARD_KEYS` 四层同值（`tests/quota-auto-reset.test.cjs` 的同值锁、`tests/overlay-quota-auto-reset-settings.test.cjs` 的文案行为锁）。非法值按配置损坏暂停并原样回显，不静默退回 30（那会在用户想关掉这条规则时替用户烧卡）。上游改规则三的判定或文案时，rebase 按分叉语义适配——分钟数读配置，不退回常量。
- 会话内重启/安装提醒文字已取消（v172）：待重启由 ⚙ 齿轮红点承载（`plugin-updater.cjs` 推送 `restartRequired`/`markerAt` 代际，overlay 消费；v208 起红点仅待重启驱动——发现新版未安装、更新成功且已热重载均不亮，分量级已读比较保留以兼容旧 seen 串）；带待重启红点点 ⚙ 直接落「插件更新」分区（激活即 ack），设置页该分区有待重启提示条（标记带 version 即更新安装时为「已更新成功，点击重启 ZCode 即可生效」，无 version 键的标记（v360 起桥补装 pending 也写标记）为中性「有待生效的改动，点击重启 ZCode」；旧主进程降级回文字指引）；`restart_notice` 显式 `false` 关红点；`reminder()` 只服务 `/install-overlay` 命令行反馈与故障 `_nudge`。⚙ 更新页有「重启 ZCode」按钮（主进程 `relaunch` 白名单动作，浮层二次确认）。渠道落后察觉（issue #497，规格 specs/channel-lag-detection.md）：market 渠道与 GitCode Release 渠道结论为「已是最新」时交叉核对不依赖用户克隆的 Release 列表，清单落后于最新发布则写入 `lastError` 提示（只提示不换源；交叉核对失败静默；GitHub Release 渠道的清单兜底路径不核对）。新增任何「更新中不许做 X」的门必须同时看 `busy` 与 `installActive`（issue #548：`busy` 只是本更新器实例的在途标志，跨实例的安装进程存活信号是 `status()` 载荷里的 `installActive`，意图自安装尝试起满 15 分钟不再采信）；现有两处是浮层重启按钮与主进程 `relaunch` 分支。
- CLI 普通报表、JSON 快照、hook JSON、MCP stdio 各有输出契约：机器协议的 stdout 不夹日志、安装提示或调试文本；诊断走已有 stderr/诊断文件路径。
- 常驻查询是一请求一行 JSON 的协议；MCP 是 JSON-RPC，不可混用两者消息形状。增字段需兼容生产者、消费者与测试夹具。三条 stdio 链的入站帧都在脚本入口按 UTF-8 解码（`usage_mcp.py`、`zusage.py serve` 出入站一并 `reconfigure(encoding="utf-8")`；`runtime_lock.py` 命令行只钉入站且用严格解码——一次性 CLI 让畸形字节直接失败，输出按构造恒 ASCII）：宿主按 UTF-8 写帧，而宿主只给工具 shell 与 hooks 的执行环境注入 `PYTHONUTF8`，MCP 子进程与主桥、更新器拉起的 Python 都拿不到这层注入，中文 Windows 的管道默认按区域代码页解码——中文 `scope` 与含非 ASCII 的远端身份曾被读成乱码（真子进程用例见 `tests/test_usage_mcp_stdio.py`、`tests/test_serve_stdio.py`、`tests/test_runtime_lock_windows.py`）。
- 维护要求：新增定时器、文件/IPC/DOM 监听器、子进程要有明确归属，验证热更新、导航、窗口关闭后的停用，不能声称当前已有完整全局 dispose；超时兜底定时器（如 `Promise.race` 的 fallback `setTimeout`、`AbortController` 的 `kill` 定时器、宽限期定时器）必须在结算后通过 `.finally(() => { if (typeof clearTimeout === "function") clearTimeout(timer); })` 立即清理并调用 `timer.unref?.()`，防止挂起事件循环与测试进程。
- 提示词增强的会话上下文（v521，issue #553）是显式 opt-in 的历史外发链，规格 specs/prompt-enhance.md「会话上下文」条：渲染端只在点击时经 v3 渲染桥做一次有界读取（不订阅、不 acquire、不走无 scope 的首个命中），主进程只接受 `source:"chat"` 且无 `form` 的带 `context` 请求并先过载荷白名单，puller 在每条网络腿（含重试与 open.bigmodel.cn 降级腿）前过授权 guard，上下文请求的失败回执一律不带上游 `detail`；设置页测试恒仅草稿；桥零改动。改增强链任一环前先读该规格并同步 `tests/helpers/enhance-context-cases.json` 跨域夹具。
- 保留浮层代际守卫、幂等内容更新、tooltip 解绑/扫描清理；`rAF` 自调度必须异常后续帧，诊断对象原地更新，不替换闭包共享引用。
- 桌面默认样式优先挂输入卡工具行之后；缺工具行时，问询/权限确认面板卡（data-elicitation-dialog-card）挂面板内容列末行（footer 之后，无 footer 退化整卡末尾，v408），其余回退 body 级 fixed；药丸样式缺省并入宿主原生状态胶囊行（`composer-status-row`），可选挂在输入框下方居中，specs/pill-position.md：胶囊布局——多格胶囊、剪刀行分界、齿轮摆位，排序卡即统一布局编辑器；槽与胶囊壳不带 `data-status-capsule`、文档流内定位（内联 static 盖掉样式表的 fixed）；单胶囊形态下常规单行 → 紧凑单行 → 两行三级阶梯带回差，某个胶囊独占一行仍放不下才按优先级行级折叠；行缺失/被隐藏自动退下方，行被宿主重建时原地贴回并有 1.2s 宽限期，表面随输入卡主题和状态变化。挂入期间状态行外层容器带内联 `min-height`＝行的内容高度（v825）：宿主 4.2.3 起把这层写成定高（有原生胶囊 48px、没有 0px）并纵向裁剪，自己的胶囊放不下时只压缩标签、不再撑高它——两行态的第二行、没有原生胶囊时独占一行的药丸不撑高就被输入卡盖住；摘槽还原，两个真浏览器夹具的容器规则必须与宿主一致（夹具比宿主宽松就量不到）。样式挂在条内，几何避开输入框中心点命中检测，避免自遮挡闪烁；宽度和窄窗策略见 overlay-ui 规则。
- 配置/更新/安装锁跨 Python 与 Node；OS advisory 锁文件永久保留，不通过删锁文件解锁。更新租约/所有者与旧锁恢复是另一层协议，保留各自规则，不把冲突当成功，也不删运行目录绕过并发或热修保护。
- **增强宿主补丁单元（`enhance_patch_*` 配置键，`patch_units.py`）**：改 `glm/zcode.cjs`（`patch_units.py` `UNIT_REGISTRY`）与 `app.asar`（`patch_units_asar.py` `ASAR_UNIT_REGISTRY`）的单元都遵守原则 5 缺省关（`is True` / `=== true` 才启用，非布尔异常值视为关），开关读取三方（`UNIT_REGISTRY`＋`ASAR_UNIT_REGISTRY` 的 `config_key` / `domain-settings.cjs` `ENHANCE_PATCH_UNIT_KEYS` / `inject-main.cjs` `enhancePatchUnits` 与渲染端 `state.enhancePatchUnits`）同键同语义。界面归档单元经 `asar_units_plan` 并入 `install` / `supplement_patches` / `remove` 原子换包，拨动开关只经 `enhance-apply --only` 做预检或运行时半同步；`imm-guide` 一个键联动运行时半（`imm-guide-rt`）与界面半（`imm-guide-ui`），界面半锚点不可用则运行时不启用。归属隔离：`zcode.cjs` 的 imm-guide 插入段带 `IG_OWN_TAG` 归属注释，asar 段归属记于运行目录 `.zusage-asar-units-owned.json`；外部工具预先打好的同名裸标记一律保留，关闭开关与卸载均不代剥。回滚一律用单元自带负载的精确逆变换（从当前字节剥自身标记再按开关重建），**禁止整文件 `.zusage.bak` 备份回写**（会抹掉 `engine-patch.cjs` / 外部工具后打的补丁，或把官方升级后的 `zcode.cjs` 降级成旧字节）；外部工具打的同名标记归外部工具管。`patch_units.py` 与 `patch_install.py` 同在 `sync_plugin.py` `FILES` 及各运行清单（缺一个正式包就没有该模块）。安装/收尾的单元调度只在 `install()` 非收尾外层出口与 `finalize_tmp()` 成功换包出口两处执行（`_install` 内层 return 分支不散点插桩；收尾按包 operation 分别同步或全撤，不回调 `install()`/`remove()`）；`patch_units` 读取开关真值在单元 `file_lock` 临界区内进行。改 `domain-settings.cjs` 顶层绑定名时同步 `MAIN_DOMAINS` 该组的 `services`（监督核白名单外解构直接装配失败，整个 settings 域停摆）。
- `.gitattributes` 固定 LF。发现 CRLF 或未提交改动时先保留数据，用干净的独立工作树验证；禁止用强制 reset/clean/重新检出解决问题而丢失用户修改。
## 5. 必须保持的行为契约（分叉硬约束）

细则（口径推导、缓存键、各链协议）见 skill `zusage-maintainer-reference` 的 `contracts-*.md`；下面是不读镜像也不许破的底线，各有契约测试守着：

- **统计口径**：总 token = input + output（input 已含 cache_read，output 已含思考）；轮数用 distinct `turn_id`；上下文占比取最近完成请求，不是会话累计；`--current` 依赖本会话提问时间做严格时间过滤；`_project_usage()` 按 directory 经 `_norm_path_key` 等值过滤（issue #248），`_PROJ_CACHE` 键含目录。
- **额度**：账号级套餐池/账户余额口径，不是单模型独享；凭据只在内存，绝不进 config.json/日志/诊断/diag，只发各适配器官方域或用户自定义中转的本域；401/403、解密失败、no_plan、parse_error 一律 fail-closed，绝不显示 0%；额度只进桌面快照链，MCP、CLI、`/usage` stdout 契约不加字段。
- **窗口与远端**：状态条以本窗口/分栏 SID 为准，匹配不到的新会话显示零值，不借全局最近会话；归属未知或歧义时 fail-closed，不猜服务器；桌面请求 `scopes: []` 禁止旧单通道 fallback；远端失败不借本地/其它目标总量。
- **安装链**：一切客户端写入（注入行、渲染桥、引擎补丁、手机钩子）只经显式命令或 ⚙ 显式动作，`run_hook()` 与 SessionStart 永不触碰（原则 4）；显式链内既有 pending/sidecar 均让位，不改写待替换文件；卸载还原全部客户端修改（原则 6）。Zero-Patch 纯原生模式下运行模式只经 `/zusage-doctor` 的 `[INFO]` 行与 stderr 呈现，本仓不定义、不输出、不记账（原则 1、2）。
- **联网边界**：本地统计只读数据库，不上传用量；缺省不联网，会联网的只有：额度/重置卡查询（有凭据时；⚙ 可关）、打开额度消耗明细（向 BigModel / Z.ai 查询用量与当日 MCP 额度，用户触发；每日快照 `quota_detail_snapshot` 缺省关）、点「增强提示词」或「拉取模型 / 探测」、用户配置的 SSH/WSL 远端查询、账号管家（显式开启后按账号向 BigModel / Z.ai 查额度）、在 ⚙ 里安装 Fastfetch 传感器组件或第三方宠物素材（用户触发、需确认）、在 ⚙「主题」里应用 / 更新 / 检查更新主题（从主题信任根 `theme-trust.cjs` 所指的本仓 GitHub Release 下载主题引擎与主题包，用户触发；默认主题「原生外观」零网络；上游 v1.5.36 起只校验内容完整性、不验签），在 ⚙「社区讨论」里浏览 / 搜索 / 发帖（打开社区页即经 GitHub API 读公开讨论，本机 gh 已登录时读请求自动带 gh 令牌；页面可见期间每 30 秒增量同步，隐藏 / 关闭零定时器；写路径须显式确认），以及 §4 九项守卫显式开启后的行为。不能笼统宣称整个插件「不联网」。
- **命令与技能元数据**：frontmatter/manifest 新字段先在目标客户端版本引擎源码核对全部通道语义再入库；插件 `commands/*.md` 只允许 `description`、`argument-hint`，`skills/*/SKILL.md`、`hooks/hooks.json`、`.mcp.json` 不加未验证字段（`test_command_frontmatter.py`）。
- **展示层**：需要出现在消息流里的内容只能由前端确定性渲染（原则 3）；帧级新字段必须同时登记进 08 分片 `render` 的视图对象、07 `html` 的判空渲染、一个喂帧后断言条面的整源夹具用例——只改 `html` 去读新字段则条面永远读不到且不报错。
- **额度补推**：主进程四处额度补推入口一律经 `quotaPushBase()` 取基帧，没有成功快照时用空壳 `{recent:[], session:{}, last_turn:{}, today:{}}`，不得再写 `if (lastGoodPayload)` 门（否则统计链一帧未成功时额度到不了界面）；回归 `tests/inject-quota-without-stats.test.cjs`。

## 6. 测试与验证

**桌面视觉与交互验收（含 Goal 模式）优先使用真机 CDP。** 目标是 ZCode 桌面状态条、浮层或宿主集成时，先连接正在运行的 ZCode Electron 调试端口，确认是目标窗口，再实际操作、检查结果和新增错误，按需截图。目标不涉及桌面视觉或交互时，仍按改动范围选择测试。此条是桌面宿主验收对通用「内置浏览器优先」规则的例外：只有真机 CDP 不可用或无法覆盖该场景时，才用内置浏览器或 Electron 夹具补验，并报告原因和仍未验证的真机行为。独立网页仍优先使用内置浏览器。**本机拿真机 CDP 的办法**：正式包只在未打包时自动开 9229（宿主 `main/index.ts` 的 `!app.isPackaged`）。本机动态端口范围是 1024–15000，Hyper-V/WSL（winnat）的随机预留和出站连接的临时端口都会落到 9229 上（2026-11-30 实测：9229 落在 winnat 预留段 9198–9297 内，绑定报 `WinError 10013`）。2026-12-01 起本机已把 `9222–9300` 设为管理员保留（`netsh int ipv4 add excludedportrange protocol=tcp startport=9222 numberofports=79 store=persistent`；`netsh interface ipv4 show excludedportrange protocol=tcp` 里带 `*` 的行）：系统不再把它们分给动态预留和临时端口，程序仍可正常绑定。两条启动方式都可用：完全退出 ZCode 后 `"D:\Programs\ZCode\ZCode.exe" --remote-debugging-port=9229`，或运行目录 `config.json` 写 `"cdp_debug_port": true`（插件写死 9229）；`curl http://127.0.0.1:9229/json/version` 验证；页面目标是 `type=page` 的 `…/out/renderer/index.html`。加保留段若报「文件正被另一个进程使用」，是段内有连接正在用（含出站连接的临时端口），等它空出来再加，停 winnat 解决不了这一种。保留段不止这一处、且随重启变化（同一条命令里不带 `*` 的段是 Hyper-V / WSL 的动态预留，2026-12-20 实测 9475–9774 被占）：自己启动浏览器的脚本与用例一律用 `--remote-debugging-port=0` 再读 profile 里的 `DevToolsActivePort` 拿实际端口，不要按进程号在固定段里挑端口（真浏览器夹具、`scripts/ui_visual_accept.cjs`、`scripts/aqe_design_accept.cjs` 都是这个做法；按进程号挑端口时落进保留段的进程永远起不来，表现为时过时不过的「chrome devtools endpoint not reachable」）。

在仓库根运行；除 `scripts/build_overlay.py`、`scripts/build_quota.py`、`scripts/build_puller.py`、`scripts/build_sysmon.py`、`scripts/build_pet.py` 与 `scripts/build_mobile_userscript.py`（零依赖拼接 `src/overlay/*.js` → `overlay.js`、`src/quota/*.cjs` → `quota-client.cjs`、`src/puller/*.cjs` → `model-puller.cjs`、`src/sysmon/*.cjs` → `sysmon-client.cjs`、`src/pet/*.cjs` → `pet-library.cjs`、`src/mobile/*.js` + 完整桌面 overlay → `dist/` 下的 `zusage-mobile.user.js` 与 `zusage-mobile.debug.user.js`，产物不入库）外没有第三方构建、lint 或格式化脚本。基础命令：

```bash
node --test tests/*.test.cjs
python3 -B -m unittest discover -s tests -p 'test_*.py'
node --check overlay.js
node --check inject-main.cjs
node --check quota-client.cjs
node --check model-puller.cjs
node --check sysmon-client.cjs
python3 scripts/build_overlay.py --check
python3 scripts/build_quota.py --check
python3 scripts/build_puller.py --check
python3 scripts/build_sysmon.py --check
python3 scripts/build_pet.py --check
python3 sync_plugin.py --check
python3 -B scripts/check_ui_consistency.py --check   # UI 一致性静态棘轮（specs/ui-design-system.md §7），对照 scripts/ui_consistency_baseline.json
python3 -B scripts/ui_lab_build.py --check            # UI Lab 生成物同源校验（specs/ui-design-system.md §13）：改了被 Lab 加载的文件就先去掉 --check 重新生成
python3 -B scripts/check_all.py   # 上面全部的一键跑法：两套测试并行，汇总失败用例名，带进程树内存看门狗
```

- 油猴脚本产物不在仓库根：`scripts/check_all.py` 每次在临时目录按当前源码构建并做语法与 `--check` 校验；发版前或显式预览时用 `python3 scripts/build_mobile_userscript.py` 构建到 `dist/`，再加 `--check` 核对该目录产物与当前源码逐字节一致。
- `check_all.py` 一致性段另含三道核对：`scripts/check_ui_consistency.py --check`（浮层 UI 一致性静态棘轮，基线 `scripts/ui_consistency_baseline.json`，`tests/test_ui_consistency.py` 与 `tests/overlay-ui-token-wraps.test.cjs` 守规则，改基线或 checker 须独立复核）、`tests/test_fixture_portability.py`（`tests/*.test.cjs` 夹具的跨平台可移植性静态棘轮）、`scripts/ui_lab_build.py --check`（见 §3）。
- Node 回归以 VM/stub 为主（`overlay.js` 与 `inject-main.cjs` 源码切片优先复用 `tests/helpers/overlay-extract.cjs` 的 `getNamedSlice`/`sliceOverlay` 与 `getInjectSlice`/`sliceInject`）；Python 回归使用临时数据库、目录和公共夹具 `tests/helpers/py_test_support.py`（提供 `load_module`、`make_asar`、`cached_plugin_runtime_bytes`、`cached_head_bytes`；禁止在测试文件间写 `from test_xxx import ...` 裸同级导入，确保单文件 `python3 -B -m unittest tests/test_xxx.py` 可独立运行）。`-B` 避免主解释器写 bytecode，不保证子进程不写；需要时同时设 `PYTHONDONTWRITEBYTECODE=1`。
- `ZCODE_USAGE_DB` 只隔离插件逐问脚本，不能当根 `zusage.py` 的通用数据库隔离开关；新测试沿用夹具替换数据库入口，默认不执行真实查询。
- 首两条是自动化回归，`--check` 是语法/分片拼接一致性/副本同步与 6 处分发清单漂移检查，不等于行为验证；无需因仅修改文档而跑安装/发布。
- Node 测试通配符命令适用于会展开 glob 的 shell；Windows PowerShell 请显式列出匹配文件，不能假设 Unix shell 展开行为。部分进程/平台测试会按环境跳过，必须报告。
- 定向 Python 示例：`python3 -B -m unittest discover -s tests -p 'test_token_rate.py'`；Node 示例：`node --test tests/overlay-rate.test.cjs`。迭代期间只跑受影响的文件，提交或收口前再跑一遍全套。`python3 -B scripts/check_all.py` 是全套的一键跑法：自己展开通配（Windows PowerShell 也可用），先语法与一致性、再并行跑两套测试，汇总失败用例名；`--quick` 只跑前两段，`--list` 只列命令。两套测试带进程树内存看门狗：任一进程常驻内存超过 2048 MB 即整树 SIGKILL 并记失败（`--mem-mb` 调整，只在 macOS / Linux 生效）。排查疑似挂死或失控的单个测试文件用 `python3 -B scripts/check_all.py --guard -- node --test tests/x.test.cjs`（`--timeout` 可选）：`node --test` 运行器被单独杀掉时，它为各测试文件起的子进程会被过继给 launchd 继续跑，不要用 `spawnSync` 超时、`spawn().kill()` 或 `timeout` 命令只包运行器（先例与失败断言的差分炸弹见本文件 §6 的测试纪律）。
- **VM 切片 ctx 的同名桩会掩盖真实页面错误**（上游 v417 沉淀，本分叉同病同修）：给 ctx 注入与源码同名变量（如 `panel`/`gear`）后用例断言的是桩调用，而真实页面里该名字越出作用域只抛 `ReferenceError` 且被事件分发吞掉——测试全绿但功能静默失效（先例：增强历史「设置」按钮 v350 起失效，上游 v417 `__zuOpenEnhSettings` 钩子与分叉同轮修复互相收编）。harness 只注入真实作用域存在的名字；排查「点击没反应」先从 harness 删桩。配套分片作用域契约：`01-*` 等文档级壳层只有 IIFE 级名字，`panel`/`gear`/`activateSettingsSec` 等是 `spawnInstance` 闭包私有；壳层要回调实例功能走入口 DOM 钩子模式（实例侧把闭包函数挂到入口元素、壳层沿入口元素分发，先例 `chip.__zuOpenSub`/`b.__zuOpenEnhSettings`；复用旧节点每拍刷新钩子、函数体内 inactive 自卫），并对该路径加源码级断言锁防复发。v513 起被 `00-ui-*` 分片 wrapper 化的函数，其所在分片被测试整段切片求值时夹具须先 `readOverlayPart` 预拼对应 `00-ui-*` 分片。
- **失败断言的差分炸弹**：`assert.equal`/`assert.deepStrictEqual` 失败时 Node 对两侧做全深度 `util.inspect` 再跑差分，两侧是带 `parent`/`children` 回链的 DOM 桩时输出指数膨胀（实测一条失败 120 万行、1 秒 15GB，`check_all.py` 的看门狗兜底）。DOM 桩的回链字段定义成不可枚举；节点身份断言用 `assert.ok(a === b, msg)`；存在性断言一律 `assert.ok(!el)` 或比 `querySelectorAll(...).length`，不把 Element 当 assert 实际值——桩只挂在 actual 一侧同样引爆。
- **环境性既有失败与回归定责**：本机有一批与改动无关的既有失败（真实 Chrome 无头夹具族、gitTick/git watcher 族、POSIX 专属断言等；名单随版本演进，持久基线在 `.git/node_fork_final.txt`）。定责用**双树对照**：`git worktree add --detach` 检出改动前基线，两侧失败名单（normalize：剥时长尾巴与前缀、CRLF 归一、`sort -u`）逐一相同即非本次引入。上游新增测试落入本机既有环境红族（同文件同根因）按族归责；真实 CDP/实机前提的用例有抖动，复跑定责勿一次定红。
- **真浏览器夹具族用哪份浏览器、跑没跑**：七处启动浏览器的地方——`tests/helpers/pill-theme-fixture.cjs`（真浏览器夹具族）、`scripts/ui_visual_accept.cjs` 的 `defaultChrome`（`tests/aqe-design-accept.test.cjs` 的 VIS 真渲染用例与两份 AQE 验收脚本）、`scripts/fastfetch_fixture_shots.py`，以及四份 Playwright 脚本（`docs/promo/shoot.py`、`shoot_cover.py`、`shoot_features.py`、`docs/tour/shoot.py`）——都只认环境变量 `ZUSAGE_TEST_CHROME` 显式指定（视觉验收另认 `CHROME_PATH`，排在前面）；**Windows 上不在 CI 里时不自动使用安装路径上的 Chrome**：装在那里的是日常在用的正式版，自动化不得占用它（浏览器用途隔离的总则见用户级 AGENTS.md「浏览器用途隔离」）；Playwright 脚本在自带 Chromium 没装时同样不回落到正式版，直接报错并提示设变量。没设变量时相关用例跳过，跳过原因里写明要设的变量；macOS、Linux 与 CI 上按常见安装路径探测（macOS 应用包 → Linux 的 chromium / google-chrome → `%PROGRAMFILES%` 下的 Chrome）。挑选规则本身由 `tests/pill-fixture-browser-pick.test.cjs` 锁住。夹具连调试通道时，握手偶发在打开前就被浏览器拒掉（并行满载下约 200 次启动里 1 次：用例以 `cause: ErrorEvent` 失败、错误是一个不带文字的 `TypeError`，单独重跑恒过）——打开前失败且浏览器进程还在就重新取页面目标再连，最多 3 次，每次重连经 stderr 报一行 `[pill-theme-fixture] CDP connect retry n: …`（证据日志里数这一行就知道发生过几次），连续 3 次失败才让用例失败且说明带得出细节；重试规则由 `tests/pill-fixture-cdp-retry.test.cjs` 锁住。

  ```bash
  ZUSAGE_TEST_CHROME="C:/Program Files/Google/Chrome Dev/Application/chrome.exe" node --test tests/<文件>.test.cjs
  ZUSAGE_TEST_CHROME="C:/Program Files/Google/Chrome Dev/Application/chrome.exe" python -B scripts/check_all.py   # 子进程继承环境变量
  ```

  核实用的是哪份：夹具每次启动浏览器时报一行 `[pill-theme-fixture] browser: <路径>`（证据目录的 `node-test.log` 里可查）；也可以看进程的可执行路径，或页面 `navigator.userAgent` 里的 Chrome 主版本号（以两份 `chrome.exe` 所在目录下的版本号子目录为准）。核实跑没跑：证据目录 `node-test.log` 里 `Chromium/Chrome not available` 的计数应为 0（不为 0 时后面跟着的就是原因）。「门禁全绿」不证明这一层跑过。本机实测记录在主检出根目录的 `wikis/`（不入库的本地知识，一篇一个文件；各工作树里没有这一份），上下文压缩后先读它恢复结论。
- **VERSION 升代必红 3 例属维护锁**：`overlay-notes`/`overlay-substat`/`overlay-subagent-row` 三处以精确正则锁 `var VERSION = "vNNN";`，每升一代同步三处锁值。
- **Windows + Git Bash 工具链陷阱**（本机实测）：Python 把 `/tmp` 解析到 `<cwd 盘>:\tmp`（临时目录给 Windows 绝对路径）；MSYS 改写 `/` 开头参数与 `git <rev>:<path>`（加 `MSYS_NO_PATHCONV=1`）；大段 heredoc 可能截断/搅坏转义、中文经 stdin 管道按 ANSI 双重编码——脚本化改中文文件走「完整新块 + 锚点单段精确替换（断言命中 1 次）+ `write_bytes`」，不用 heredoc 内联中文；`sync_plugin.py` 偶发 `WinError 1224` 原样重试一次即过；Node 一律 `ELECTRON_RUN_AS_NODE=1 "<宿主 ZCode.exe>"`（`--run-as-node` 参数会启动完整客户端）。
- **探针必须用测试模块自己加载的那份 `zusage`**：`tests/test_incremental_perf.py` 等用 `spec_from_file_location("zusage_inc", …)` 另加载一份模块；探针脚本若自己也 `import zusage`，清缓存、数重建、看 `_INCR_STATES` 全落在另一份实例的全局状态上——「状态表是空的」「补丁没生效」都是假象。探针写 `import test_x as T; z = T.zusage`，并且时序要与被复现的用例逐步一致（漏掉一步中间刷新曾导致「上游没有缺口」的反向误判）。给补丁新写的等价性测试要尽早跑：先例是它抓出了补丁自身的漏检（建态到首次 sync 之间的翻转）。
- **fork 在 `zusage.py` 里只有一处自有改动**（其余与上游一致，rebase 时可直接取上游）：`_IncrState` 的翻转检测——上游 `sync()` 的失效清单不含 UPDATE，请求完成把 running 行改成 completed 时 rowid/count/锚点都不变，状态条在生成期间刷新过（实测请求 100% >1.5s）该轮要到 5 分钟重建周期才进各数据面；fork 在 `_flip_window` 划出的翻转窗口上并入第四个标量（窗口内已离开 running 的行数，与水位探针同一条语句取、不增加往返——上游有语句条数契约），`_flip_settle` 发现它相对基线变了就走既有重建路径；建态（`_incr_get`）与水位推进时各重定一次窗口与基线，建态到首次 sync 之间的翻转不得漏检。早先的项目级缓存探测（`_proj_untouched` / `_project_member_ids`）随上游的按项目修订号（`_project_rev_token`）让位，行为（他项目新行续用缓存、本项目新行重算、超龄必须重算）由 `tests/test_incremental_perf.py` 的`ProjectScopeInvalidationTests` 守护，翻转检测的契约在同一文件的 `UpstreamIncrementalFlipTests`；触发面「目录锚点过滤后成员集为空（worktree 里的子智能体会话）」由 `tests/test_project_usage.py` 的 `ProjectUsageEmptyMemberSetTests` 继续守护。fork 早先的 v305 增量状态机与 `_turn_rate_sql` SQL 下推已随上游 `_IncrState` 退役。
- **快照抛异常的代价**：泵收到 `payload.error` 就把本帧涉及的会话全标成待恢复，按 `remotePollMs()`（默认 3 秒）不停重试，不受 `activity_min_ms` 约束、不管库有没有变——持续性错误会让常驻进程空闲时也占约 1/4 核（2026-11-30 实测）。v508 起状态条显示「用量查询失败」徽标（悬停看原因）；排查入口：`python zusage.py json`（不带参数取最近活跃会话）是否 traceback，再对最近若干会话逐个跑 `zusage.snapshot`（只读探针，真实库上每个约 1 秒）找出坏行——会话池里一个坏行就够让所有会话的快照失败。

按改动范围选测试文件：读 skill `zusage-maintainer-reference/references/test-selection.md`（上游对照表的逐字镜像）。

宿主真实 CLI 沙箱测试和交互演示见 [测试说明](tests/README.md)。它们使用真实 ZCode、认证和模型，可能联网/消耗 token，不属于默认纯隔离测试；测试对象必须指向自有临时 HOME、插件库存与夹具。
真实桌面安装会改客户端文件；默认回归不得接触个人数据库、配置、真实插件库存或客户端。语法通过、手工 hook 成功、Windows 收尾夹具通过均不能替代自然 SessionStart/重启/多窗口/远端实机证据。

宿主行为排查与客户端升级体检：

- 查宿主行为以引擎主文件（macOS 桌面为 `/Applications/ZCode.app/Contents/Resources/glm/zcode.cjs`）为最高证据，先 grep 数据的生产函数再追消费链；grep bundle 必须 `LC_ALL=C grep -a`（NUL 被当 binary 会静默丢结果）；kebab-case 字段要同时搜 camelCase（如 `disable-noninteractive`→`disableNonInteractive`）。bundle 混淆符号随版本轮换，`plugin-commands-cli-smoke.py` 探测配方失配时修配方，不得退回模拟 catalog。
- 客户端升级后按六项体检：状态条可见（桥指纹登记）、`python3 -B tests/plugin-commands-cli-smoke.py` 通过命令 catalog 断言、技能列表含 `zcode-token-usage`、MCP `token_usage` 可调、SessionStart 同步与逐问速率行出现、tooltip/设置面板正常。
- 回归断言按域拆分、分开报错：真实行为回归（catalog、协议、打包文件集）优先于文档断言；长期红的测试等于没有测试，不得让一个失配域掩盖另一域的新回归。

## 7. 文档、本地化与已知差异

- `README.md` 与 `README.zh-CN.md` 保持一致；`README.en.md` 在功能、限制、安装、发布范围上对应，英文可链接中文详细文档，但要标明语言。
- 用户可见文案沿用现有字典/语言分支：桌面浮层独立保存 `zusage3.lang` 并跟随 `--font-mono`/`--ui-font-size`，CLI 使用配置 `lang`；不能假设共用开关。市场条目保留 `description_i18n`，不为改显示名擅改 slug、市场名、命令或配置键。
- 配置键、默认值、协议、兼容性变更时更新 `config.example.json`、相关 README、[用户指南](docs/user-guide.md)、插件 README/命令/hooks/技能；设计或发布链变化同时检查维护/设计文档。
- JSON 示例不得含注释，路径占位须说明替换；检查仓库相对链接、标题锚点及示例能否解析。
- 文档核对要点：命令命名与命名空间、设计笔记的速度两态/常驻进程/`current` 口径、分项联网边界。修改对应领域时结合源码/契约测试核对，不顺手改业务逻辑或宣称正式渠道已有 main 功能。

## 8. 发布与外部操作边界

先读[仓库发布技能](.zcode/skills/zcode-github-release/SKILL.md)及其引用文档（本仓流程），不复制旧操作而跳过校验。[开发与发布](docs/maintaining.md#发布插件)是上游维护者的发布流程（`fork` 远程、`publish`、GitCode 镜像），在本仓不适用，只作阅读上游资料时的参考。

- 本地同步 ≠ 打包 ≠ 校验 ≠ 发布预演 ≠ 提交/tag/Release/渠道推送；源码改版、正式渠道发布、用户安装副本升级是不同步骤。
- **`plugin-releases` 渠道分支是孤儿单文件分支**（2026-11-23 重构；维护者 2026-11-26、11-30 两次裁定保持）：只有根 `marketplace.json`，宿主登记 `{"source":"git","url":<本仓>,"ref":"plugin-releases"}` 并把远端 ref 的树物化到 `~/.zcode/cli/plugins/marketplaces/zusage-marketplace/`（不是 git 克隆）。**渠道分支只在宿主插件管理器登记或刷新市场时被读**；已安装用户的日常更新（⚙「检查更新」）走插件自带更新器——本仓清单是 `url`+`zip` 形态，判为 Release 渠道，按 GitHub Releases 接口查新与校验，不读渠道分支。本仓发版走 fork 的 CI（推 tag 触发 `release` workflow：`build`→`verify`→分叉原则核对→油猴脚本→`gh release create`→推进渠道清单→全新克隆验收→回填 sha256；创建 Release 之后各步幂等，推送一律普通快进）。人工只剩：`gh release edit` 详化正文与只读验收，流程细节见[发布技能](.zcode/skills/zcode-github-release/SKILL.md)。
  - **提交只在远端 tip 之上追加，用普通 `git push`**（快进；实测输出形如 `0cea1a2..bc59a7c`）。被拒即停下重读远端，不加 `-f`/`--force-with-lease`；**再次换根须用户针对该动作明确授权**。换根的后果：孤儿化前的全快照 tip 在现分支上不可达，按快进跟进的市场克隆跟不了（上游 #497 的证据）；换根后宿主管理器刷新市场能跟上（2026-11-30 实证：v1.5.27 的 Release 17:38 创建，维护者 17:46 刷新后 `known_marketplaces.json` 的 `lastUpdated` 更新为 09:46:10Z，物化清单变为 v1.5.27、sha256 与 Release ZIP 一致；同日早些时候核对时它还停在 11-21 / v1.5.22，11-26 的 v1.5.24 是更新器经 Release 装的——发布本身不会触发宿主刷新）。当时没有老用户，故无影响；事前没做这项取证是顺序错误。改「渠道怎么交付」先拿宿主消费机制的实证（`known_marketplaces.json`、`installed_plugins.json`、市场目录），不从「首次下载能过」推断「已有克隆能跟上」。推送后做消费者验收三项：远端 tip = 本次提交、其父 = 推送前的远端 tip、全新克隆的清单与本次 Release 三方一致；最后在桌面端点一次「检查更新」确认更新器能从 Release 装上新版（这条只验 Release 路径，验证不了就写「未验证」）。
  - 每次只改 `version`/`source.url`/`source.sha256` 三处，清单保持 i18n/icon 完整形态（`release_tool.py build` 生成的 `marketplace-release.json` 是精简形态，不拿它整份覆盖）。上游的 `release_tool.py channel-commit` / `reconcile` / GitCode 镜像代码随上游采纳但本仓不调用：它们假定渠道分支有可快进的历史，拒收孤儿提交属预期。上游发布技能同样按 fork 流程重写（无 `fork` remote、无 GitCode、无 `publish`、每个推送单独授权、不发后合并源码 PR），`tests/test_plugin_package.py` 锁定。
- **主题资产发布在本仓 Release 的两个滚动标签上**（`themes-objects` 放主题包对象、`themes-catalog` 放清单 `stable.json`；主包自上游 v1.5.35 起不带主题引擎与主题包）：用 `scripts/release_theme_assets.py`（`plan` 本地演练、`check` 只读核对、`publish --yes` 上传并回读），构建与校验全部调上游的 `scripts/theme_pkg.py`。三条规则：清单有效期 3650 天（本仓没有定时重发，过期只影响新装主题）；清单序号从 100000 起、且必须高于上游与本仓已发布的序号（客户端把两边的清单记在同一份状态里，低序号按重放拒绝）；两个 Release 一律不标为最新（油猴脚本的更新地址认「最新 Release」）。**先发主题资产、再推主插件的 tag**，发主插件前 `check` 须输出「一致」；上传是对外动作，逐次授权。细则见发布技能的[主题资产发布](.zcode/skills/zcode-github-release/references/theme-assets.md)。
- 两份 `.zcode-plugin/plugin.json`、`.claude-plugin/plugin.json` 与根 `marketplace.json` 的插件身份/版本须一致；正式渠道清单是生成的 `marketplace-release.json`，不要覆盖源码市场入口；发版前过渡态用目标版本资产 URL + 全零 sha256 占位（`catalog_source_error` 允许，发版后回填真值）。
- `release_tool.py build` 的输出目录须尚不存在，包只含枚举分发文件；`verify` 校验身份、文件集、SHA256 与安全解包，参数示例见维护文档。
- **本仓不用 `release_tool.py publish`**（Release 由 CI 建，见上条）。它的 `--dry-run` 也不是离线检查，上游文档里的下述语义只在读上游资料时参考：仍有 GitHub 只读 preflight，要求已提交源码、本地/远端 tag 与目标提交一致、Release 不存在及非空 UTF-8 更新说明；油猴脚本的构建输入（`scripts/build_mobile_userscript.py`、`scripts/build_overlay.py`、`src/mobile/`、`src/overlay/`）也须已提交。预演不授予正式发布权限。

- 更新渠道由 `readChannel` 按注册来源**和市场缓存清单**共同判定：清单为 zip 源的 GitHub/GitCode 来源是 Release 渠道（ZIP、manifest、版本一致，安装后由 `verifyCommittedRelease` 复核宿主安装记录）；清单为源码路径的仓库来源判为 `market` 渠道，与本地目录来源同链，由宿主插件管理器按清单直接更新。原「市场清单必须与 Release 一致」的安装前校验门（`validateCatalog`）已按维护者决定移除，不要重新加回。不静默切换用户市场来源，不启用被禁用插件。

- `--publish`/`--confirm` 是工具安全门，不是用户授权的替代。提交、推送、tag、创建 Release、渠道写入均按**当前明确授权**执行，本指南不授予持续发布权限。
- **分支合回**：用户级 AGENTS.md「分支合回纪律」的第一道门（评审清零）在本仓不设——分支变更不要求先经代码评审智能体评到清零；压缩整理与变基合回两步照旧，合回 `clean`（本仓的集成分支）同样以当次明确指令为准。

- 实际目标仓库先检查 `git remote -v`，不要混用 fork/上游；源码/渠道 branch、tag、Release 必须分别确认。
- 本仓 remote：`origin` = neoblackxt（读写，唯一推送目标）、`upstream` = ByteRax（只读，rebase 基点）；没有上游的 `fork` 双 push URL 与 `gitcode` remote，不做 GitCode 镜像（`plugin-releases-gitcode` 与 `--gitcode-repo` 是上游流程，本仓不调用）。更新器的 GitCode Release 渠道支持随上游保留（代码在、本仓不发）。
- 维护文档旧 CRLF 修复步骤含破坏性重新检出命令，**不要执行**；保存已有修改，用独立工作树/新检出验证字节。也不要把安装 `--dry-run` 概括为完全无本地副作用。

## 9. 完成标准

交付简要说明：
- 改了什么以及原因；有哪些行为/兼容范围保持不变。
- 实际执行的检查与结果；跳过/未执行的检查及原因，不隐去失败或平台跳过。
- 是否已同步插件副本；是否更新安装缓存/稳定运行文件；是否需要重开会话或完全重启客户端。
- 尚存限制与需要实机验证的部分。只有相应日志、测试、加载诊断或正式渠道证据齐全，才能宣称功能正常、安装成功、远端恢复或发布完成。

## 10. 并发与耗时纪律

依据是 2026-11-23~26 的会话耗时拆解：主会话的时间模型生成占 43%、限流重试 15%、等子代理 12%，近一半的轮次由后台通知或 goal 续跑触发。数据、根因与审查调度的完整规则原见 specs/review-agent-concurrency.md（已随上游 v1.5.32 文档重构删除，结论保留在本节与 specs/dev-loop-speed.md），三件配套工具的契约见 [specs/dev-loop-speed.md](specs/dev-loop-speed.md)。

- **子代理**：默认模型的 subagent 一次只跑一路，机械活（跑测试、批跑变异、清单比对）交 `review-runner`（固定 GLM-5.3-FlashX）；每路写死工具调用上限，报告只回结论；派发前跑 `python3 -B scripts/model_load.py`，把预计用时告诉用户。
- **合并工具调用**：互不依赖的读、查、跑放进同一步，多条命令并进一次 Bash。只调一个工具的步骤占那一周的 72%，每一步都固定多一次等首字和一次推理。
- **回归先定向**：迭代期间只跑 §6 对照表里受影响的测试文件，提交或收口前跑一遍全套（`python3 -B scripts/check_all.py`）。全套每遍约 3~5 分钟，同一个任务里不重复跑；基线对照只在排查既有红灯时做。
- **上下文**：一个任务一个会话。在已有会话里开新任务前查一次 `token_usage(scope="current")`，「上下文容量」达到 20 万 token 就提醒用户新开会话或 `/compact`（自动压缩要到约 56.5 万 token 才触发，超过 30 万后每步多花约 7 秒）。子代理的长输出落文件，主会话只读结论。
- **限流后续跑**：上一轮因 `rate_limited` 重试耗尽而失败时，先 `TaskStop` 在途的默认模型 subagent，再跑 `python3 -B scripts/model_load.py`；结论为「拥挤」就告诉用户并建议错峰，等用户决定。
- **后台通知**：subagent 完成通知触发的新一轮只做汇总、修复、收尾；没有待修项就汇报并结束，不自动再派一轮。
- **等外部结果**：知道要等很久的命令（机器人 review、远端回读、全套测试）一次给足 `timeout`（最长 600000 毫秒），让命令自己等到结束；不短轮询，不用 `sleep` 反复调用。
- **交互改动自测**：改了点击、悬停、焦点这类交互，交付前在真实页面走一遍完整点击路径（合成事件驱动不动 hover 卡），再请用户验收。
