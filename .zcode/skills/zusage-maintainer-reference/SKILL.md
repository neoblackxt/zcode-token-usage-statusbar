---
name: zusage-maintainer-reference
description: "本仓库（zcode-token-usage-statusbar 的 clean 分叉）的维护参考资料，2026-12-02 从 AGENTS.md 拆出以免越过宿主 100KB 上限：代码地图与调用边界、必须保持的行为契约（统计与速率 / 套餐额度 / 窗口分栏与远端 / 移动端中继 / 安装数据保护与网络 / 命令技能元数据）、按改动范围选测试的对照表。内容是上游 AGENTS.md 对应章节的逐字镜像。改这些领域的代码、测试或文档，核对行为口径，找模块职责或该跑哪些测试文件时，先读对应的 references/ 文件。分叉的硬约束不在这里，在 AGENTS.md。"
---

# 维护参考资料（AGENTS.md 镜像）

宿主每会话自动加载 `AGENTS.md`（上限 100KB），所以它只留分叉的硬约束与本机工作纪律；上游 `AGENTS.md` 里的参考型章节搬到了这里的 `references/`。用到哪一格读哪一格，不必整包加载。

## 读哪一格

| 改动涉及 | `references/` 里的文件 |
|---|---|
| 找模块职责、分发清单（`sync_plugin.py` 的 `FILES`）、调用链 | `code-map.md` |
| 统计口径、速率、上下文占比、项目累计、展示层 | `contracts-stats-rate.md` |
| 套餐额度、凭据、多源调度 | `contracts-quota.md` |
| 窗口/分栏归属、渲染桥、远端路由 | `contracts-window-remote.md` |
| 账号管家（多账号快照、切换与重启、按账号查额度） | `contracts-account-hub.md` |
| 手机远控中继、归档补丁入口 | `contracts-mobile-relay.md` |
| 安装/卸载、Zero-Patch、数据保护与联网边界 | `contracts-install-network.md` |
| 命令、技能、hook 与 MCP 的 frontmatter/manifest 字段 | `commands-skills-metadata.md` |
| 选测试文件 | `test-selection.md`（测试命令与定责方法在 `AGENTS.md` §6） |

## 这些文件怎么来的

- 全部由 `scripts/agents_reference_sync.py` 从上游 `AGENTS.md` 逐字抽取：章节 = 从该标题到下一个同级或更高级标题之前的原文；唯一改写是把 `.zcode/rules/*.md` 的链接换成「上游副本 `.zcode/rules/<文件>.md`」字样——分叉已废弃该目录，要读就 `git show upstream/main:.zcode/rules/<文件>.md`。抽取基点记在本目录的 `BASE`。
- **不要手改 `references/`**。rebase 到新的上游 tag 之后跑 `python3 -B scripts/agents_reference_sync.py --source <新基点>`（上游改名或挪动章节时脚本会失败，先改它的 `SECTIONS` 映射再重跑），平时 `--check` 核对；`tests/test_agents_reference.py` 两个方向都守。
- 分叉自己的说明不写进镜像：硬约束在 `AGENTS.md`，读镜像时要知道的差异在下一节。

## 读镜像时要知道的分叉差异

镜像是上游口吻，下面这些在本仓不成立或不同，一律以 `AGENTS.md`（首节「分叉最高原则」、§4、§5）为准：

- **hooks**：`session-start.py` 只同步运行文件、按配置启动后台更新检查，不自动安装、不补桥、不补手机钩子；`prompt-submit.py` 不向模型上下文注入任何文字；`visible_context()` 恒返回空串。
- **安装链**：一切客户端写入只经 `/install-overlay`、`install.py` 或 ⚙ 显式动作；`/uninstall-overlay` 还原全部客户端修改（含引擎补丁）；Zero-Patch 纯原生模式不发运行模式说明、不让模型转述。
- **缺省关的八项**：`plugin_auto_update`、`auto_compact_patch`、`cdp_debug_port`、`mobile_relay.enabled`、`pricing.fetch`、资源与性能中心总开关 `sysmonCfg.enabled`，以及上游 v1.5.30 起缺省开的「建议下一条提示词」`suggest_enabled` 与状态轮播扩展词包远程下载（渲染端 rotator 配置 `extraFetch`）——镜像里写「默认开 / 始终开启」的，本仓都是显式开启才生效。
- **发版**：本仓不用 `release_tool.py publish`，不发 GitCode 镜像；推 tag 触发 CI（`.github/workflows/release.yml`），流程在 skill `zcode-github-release`，发布包另过 `scripts/release_fork_check.py`。
- **额度消耗明细**：打开弹框才向 BigModel / Z.ai 查询；每日 MCP 额度快照缺省关。
- **账号管家**：`account_hub_enabled` 缺省关（上游同）；开启后切换账号会 `app.quit()` 并重启，只在你两次确认之后发生。
- **`zusage.py`**：分叉有三处自有改动（见 `AGENTS.md` §6），其余与上游一致。
