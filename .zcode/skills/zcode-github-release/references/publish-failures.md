# 发布失败与回退

本页只适用于本分叉。上游同名文档围绕 `release_tool.py publish`（建 draft、上传、核验、转正）与 GitCode 镜像展开；本仓不用 `publish`，Release 由 `.github/workflows/release.yml` 在推 tag 后一步创建。处置由用户决定：agent 汇报事实并给出可行的做法，不替用户选择、不自行执行。下面这些动作各自需要用户针对**该具体动作**的明确授权：删除 Release、移动或删除已推送的 tag、重新发布、重推渠道清单。移动已推送的 tag（需要 force push）不在主动提出的做法之内，只有用户自己提出时才讨论。

## CI 失败

`gh run list --repo neoblackxt/zcode-token-usage-statusbar --limit 5 --json databaseId,status,conclusion,headSha,workflowName` 找到失败的那次，`gh run view <id> --repo neoblackxt/zcode-token-usage-statusbar --log-failed` 看日志。

- **看是哪一步失败**（workflow 依次：预检 → `build` → `verify` → 分叉原则核对 → 油猴脚本 → 创建 Release → 推进渠道清单 → 渠道消费者验收 → 回填 sha256）：
  - **创建 Release 之前**失败：没有产生任何对外的东西。先确认 `gh release view vX.Y.Z --repo neoblackxt/zcode-token-usage-statusbar --json isDraft` 报「release not found」；若存在且 `isDraft=true`（不该发生），停下报告，按下面的「draft 残留」处理。
  - **创建 Release 之后**失败（渠道推送被拒、消费者验收不过、回填被拒）：Release 已经公开，**不要重新打 tag 或重跑发布**。Release 创建之后的每一步都是幂等的，弄清原因后 `gh run rerun <id>` 即可接着做，不会产生第二个 Release 或重复提交。渠道推送被拒最常见的原因是远端 `plugin-releases` 被别处推进过（CI 只做普通快进）——`git fetch origin plugin-releases` 读清远端 tip 再决定； rerun 仍过不了就按 [post-release.md·补推](post-release.md#补推ci-的渠道或回填步骤失败) 人工补，那次推送单独授权。
- 常见原因与对应：
  - `sync_plugin.py --check` 红：副本与根文件不一致——本地漏跑 `python sync_plugin.py`。
  - **分叉原则核对红**（`scripts/release_fork_check.py`）：要发出去的 ZIP 实物里出现了上下文注入、hook 里的安装调用、缺省开的守卫、主题下载源指回了上游仓库，或随包文档指向官方上游包。这是分叉最高原则的回归，不是发布流程问题：按 AGENTS.md 首节裁剪源码、同步副本、让 `tests/test_release_fork_check.py` 与对应契约测试回绿，在**新提交**上重新打 tag；不要为了过发布去放宽脚本或测试。
  - `清单版本 X ≠ 发布版本 Y`：tag 与 `plugin.json` 版本不一致。
  - `build` / `verify` 报 `marketplace source url repository disagrees with --repo`：根 `marketplace.json` 的资产 URL 不是本仓。
  - 油猴脚本步骤报 `@downloadURL/@updateURL 未指向本仓库 Release`：`scripts/build_mobile_userscript.py` 的 `ASSET_BASE` 没指向本仓。
  - 回填步骤提示「根清单不是本次版本（clean 已前进到别的版本）」：这不是失败，是正常跳过——`clean` 在打 tag 之后已经有别的提交。
  - 确定性：同一次 tag 重跑 workflow 结果相同；修不了说明源码有问题，不是 CI 偶发。
- **创建 Release 之前**发现的问题，修好后在**新提交**上打**新 tag**（或同一个版本号、由用户决定移动 tag——见下节）。已推送的 tag 不移动是默认；若用户决定同版本号重来，移动 tag 需要用户明确授权 `git push --force origin vX.Y.Z`，并先确认没有 Release 已经基于旧 tag 创建。

## draft 残留

正常流程不产生 draft。只有在「`gh release create` 成功但后续被人工改成 draft」或用户手动建了 draft 的情况下出现：

1. 汇报现状：`gh release view vX.Y.Z --repo neoblackxt/zcode-token-usage-statusbar --json isDraft,body,assets,targetCommitish`。**`isDraft` 必须为 true 才继续本节；为 false 说明已经公开。**
2. 由用户决定：删除 draft 后重跑，还是手动转正。
3. 删除 draft 用 `gh release delete vX.Y.Z --repo neoblackxt/zcode-token-usage-statusbar --yes`。`--yes` 跳过确认，所以只在第 1 步确认了 `isDraft` 为 true 之后才执行。**不要加 `--cleanup-tag`**，它会连远端 tag 一起删。
4. 手动转正（用户决定转正时）：先逐项核对——恰好一个 draft、`prerelease` 为 false、四个资产（插件 ZIP、`release-manifest.json`、`zusage-mobile.user.js`、`zusage-mobile.debug.user.js`）`state` 都是 `uploaded`、远端 tag 仍指向发布提交、正文与说明一致、资产字节与本地构建一致——再 `gh release edit vX.Y.Z --repo neoblackxt/zcode-token-usage-statusbar --draft=false --verify-tag`。转正后重新读取确认。

## 已公开但核验不符

Release 已是公开状态，验收时发现正文或资产与预期不符：

- 不重跑 CI（tag 已推、Release 已存在），不删除重发。
- 汇报 `gh release view vX.Y.Z --repo neoblackxt/zcode-token-usage-statusbar --json url,body,isDraft,assets` 的实际内容。
- **正文不符**（CI 用标签注解当正文，只有一句话）：这是常态，按 [更新说明规范](release-notes.md#修订已发布说明) 用 `gh release edit --notes-file` 换成完整正文。
- **资产不符**（缺油猴脚本、ZIP 内容与本地构建的成员不一致）：停下，由用户决策。不要用 `gh release upload`/`delete-asset` 自行修补已公开 Release 的资产——渠道清单的 sha256 必须对应一份稳定托管的 ZIP。

## tag 或提交需要变更

推 tag 之前就应发现的问题（版本没对齐、文件没提交、副本漂移）在 CI 的预检步骤会失败，不产生 Release——这是本仓流程比上游多的一道保险。万一 tag 已推送且 Release 已创建后才发现要改提交：

- 停下来向用户说明，推荐升版本号，用新的提交与新 tag 重来。
- 移动该 tag 需要 force push：只有用户自己明确要求并授权时才讨论和执行，agent 不主动建议，更不要自行 `git tag -f` 后强推。
- 本地打 tag 时就核实指向：`git rev-parse 'vX.Y.Z^{commit}'` 必须是本仓的发布提交（不是 fetch 带来的上游同名 tag 指向的上游提交）。

## 要求替换已发布版本

替换意味着删除并重建 Release、移动 tag、重推渠道清单，每一步都需要用户逐步授权。先例：无。

1. 存快照：`gh release view vX.Y.Z --repo neoblackxt/zcode-token-usage-statusbar --json body,assets,tagName,targetCommitish,url > <临时目录>/release-vX.Y.Z-before.json`。
2. 说明对已下载旧资产的用户的影响（旧 ZIP 的 SHA256 与新渠道清单会不一致；已装旧包的用户下次检查更新会看到同版本号但 sha256 不同的包）。
3. 停止，等用户对每一步分别授权：删除 Release、移动 tag（用户已经提出替换，才把它列为待授权的一步）、重新触发 CI、重推渠道清单。
