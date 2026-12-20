# 发布后收尾：渠道清单、消费者验收、回填、更新端验证

渠道清单的推进与 sha256 的回填由 CI（`.github/workflows/release.yml`）在 Release 创建后自动完成；本页的人工部分只有**只读回读**，以及 CI 那两步失败后的**补推**。下面的命令在**项目根目录**执行（相对路径 `.worktrees/…` 在别的 worktree 里会嵌套建在它里面）。

本页只适用于本分叉（`neoblackxt/zcode-token-usage-statusbar`）。上游同名文档里的 GitCode 渠道、`plugin-releases-gitcode`、`release_tool.py channel-commit` / `reconcile`、`fork` 双 push URL 在本仓都不使用，原因见 [SKILL.md](../SKILL.md#本仓与上游发版流程的差异先读)；受 [SKILL.md 渠道分支不变量](../SKILL.md#渠道分支不变量硬约束)约束。

## 渠道清单（plugin-releases）

渠道分支 `plugin-releases` 是**孤儿单文件分支**：只有根目录的 `marketplace.json`。宿主登记的市场来源是 `{"source": "git", "url": "https://github.com/neoblackxt/zcode-token-usage-statusbar.git", "ref": "plugin-releases"}`（实证：本机 `~/.zcode/cli/plugins/known_marketplaces.json` 的 `zusage-marketplace` 条目）。

**什么时候被读**：只在宿主插件管理器登记或刷新市场时。已安装用户的日常更新（⚙ 的「检查更新 / 立即更新」）走插件自带的更新器：本仓清单是 `url` + `zip` 形态，更新器判为 Release 渠道，按 GitHub Releases 接口查新、下载、校验，**不读渠道分支**。所以渠道分支只影响第一次注册安装和宿主管理器发起的刷新。

**CI 做了什么**：Release 创建后，取渠道分支远端 tip，`scripts/release_manifest_update.py channel` 只改 `plugins[0]` 的 `version`、`source.url`、`source.sha256` 三处（资产地址带版本目录，脚本两处一起换；有单测 `tests/test_release_manifest_update.py`），普通快进推送；随后全新克隆一次核对。其余字段（`name`、`description`、`description_i18n`、`icon`、`owner`、`source.path`、`source.stripRoot`）原样保留——`release_tool.py build` 顺带生成的 `marketplace-release.json` 是精简形态（丢了 `description_i18n` 与 `icon`），任何情况下都不要拿它整份覆盖渠道清单。

**人工回读**（CI 成功后）：

```bash
git fetch -q origin plugin-releases
git show origin/plugin-releases:marketplace.json     # version / source.url / source.sha256 三项，i18n 与 icon 还在
git log --oneline -2 origin/plugin-releases          # 最上面一条是本次 CI 的提交，它下面一条是推 tag 之前的远端 tip
```

sha256 与版本以线上发布清单为准（`gh release download vX.Y.Z --repo neoblackxt/zcode-token-usage-statusbar -p release-manifest.json -O -`）。

### 消费者验收（渠道分支）

CI 在推送后自动做一次全新克隆核对；人工在回读之后再跑一遍这一组（[渠道分支不变量](../SKILL.md#渠道分支不变量硬约束)第 2 条）。清单内容一致只说明文件对，不说明用户拿得到：

```bash
REPO=https://github.com/neoblackxt/zcode-token-usage-statusbar.git
VER=X.Y.Z
SHA=<与 release-manifest.json 的 asset.sha256 相同>
OLD=<推 tag 之前记下的渠道远端 tip>
git fetch -q origin plugin-releases
NEW=$(git rev-parse origin/plugin-releases)
[ "$(git ls-remote origin refs/heads/plugin-releases | cut -f1)" = "$(git rev-parse "$NEW^{commit}")" ] && echo "① 远端 tip = 本次推送的提交"
[ "$(git rev-parse "$NEW^")" = "$(git rev-parse "$OLD^{commit}")" ] && echo "② 父提交 = 推送前的远端 tip（没有换根）"
S=$(mktemp -d) && S="$(cd "$S" && pwd -W 2>/dev/null || pwd)" && git clone -q --branch plugin-releases --single-branch "$REPO" "$S/c" \
  && [ "$(ls -A "$S/c" | grep -v '^\.git/\?$')" = "marketplace.json" ] \
  && git -C "$S/c" show HEAD:marketplace.json | VER="$VER" SHA="$SHA" python -c '
import json, os, sys
entry = json.load(sys.stdin)["plugins"][0]
assert entry["version"] == os.environ["VER"], entry["version"]
assert entry["source"]["sha256"] == os.environ["SHA"], entry["source"]["sha256"]
assert entry["source"]["url"].endswith("/releases/download/v%s/zcode-token-usage-statusbar-v%s.zip" % (os.environ["VER"], os.environ["VER"])), entry["source"]["url"]
print("③ 全新克隆：清单版本 / URL / sha256 与本次 Release 一致")'
[ -n "$S" ] && rm -rf "$S"
```

- 哪一行没打印出预期结果，就是哪一项没过；三行都打印才算渠道可更新。
- `OLD` 在推 tag **之前**记（`git rev-parse origin/plugin-releases`，短哈希也可以）。
- 反向对照（确认这套检查真能拦住问题，首次使用本页时做一次）：把 `OLD` 换成一个别的提交，② 必须不打印；把 `VER` 改成上一版，③ 必须抛 `AssertionError`。
- Windows Git Bash 下 `"$NEW^"` 的脱字符必须留在引号里；`mktemp -d` 给的 `/tmp/…` 要转成 Windows 路径再交给 `git clone`（原生程序把它解析成 `C:\tmp\…`）。
- 发版之外的任何会话、任何理由动了渠道分支，推送之后同样做这一组检查。

**本仓不验「旧克隆 `pull --ff-only`」**：孤儿分支与 2026-11-23 之前的全快照 tip 没有共同历史，按快进跟进的旧克隆永远快进不了——维护者知情后接受（当时没有老用户）。第 ② 项验的是同一件事在现分支上的形态：自孤儿化以来没有再换过根。

**宿主管理器读取渠道分支（已实证）**：换根之后宿主管理器刷新市场能读到孤儿分支的新清单。本机 2026-11-30：v1.5.27 的 Release 17:38 创建，维护者 17:46 刷新后 `known_marketplaces.json` 的 `lastUpdated` 更新为 `2026-11-30T09:46:10Z`，宿主物化的市场目录（`~/.zcode/cli/plugins/marketplaces/zusage-marketplace/`，是树快照、不是 git 克隆）里的 `marketplace.json` 变为 v1.5.27、sha256 与 Release ZIP 一致。同日早些时候核对时它还停在 2026-11-21 / v1.5.22，11-26 的 v1.5.24 是更新器经 Release 完成的——发布本身不会触发宿主刷新，渠道清单要等下一次刷新才被读到；已安装用户的日常更新不依赖它。

## 回填 sha256

CI 自动：打 tag 时 `clean` 分支根目录的 `marketplace.json` 里 `source.sha256` 是 64 个 `0`（过渡态占位，`catalog_source_error` 允许），Release 创建后 CI 在 `clean` 远端 tip 上用 `scripts/release_manifest_update.py backfill` 换成真实值并推送。人工只核对并拉回本地：

```bash
git fetch -q origin clean
git show origin/clean:marketplace.json | grep sha256   # 不应是 64 个 0，应与渠道清单、Release 的值相同
git pull --ff-only origin clean                         # 拿回 CI 的回填提交
```

## 主题资产与「最新 Release」位

主题清单与主题包发在本仓的两个滚动标签上，先于主插件发布（[主题资产发布](theme-assets.md)）。发布后只读回读两项：

```bash
python -B scripts/release_theme_assets.py check        # 应输出「主题资产核对：一致」
gh api repos/neoblackxt/zcode-token-usage-statusbar/releases/latest --jq .tag_name   # 应是本次的 vX.Y.Z
```

第二项防的是滚动标签的 Release 抢走「最新」位：油猴脚本的更新地址认 `releases/latest/download/…`，最新位一旦是 `themes-catalog` 或 `themes-objects`，已安装的脚本检查更新就 404。主题资产发布脚本给两个滚动标签一律加 `--latest=false`，CI 创建版本 Release 时带 `--latest`。回读不是 `vX.Y.Z` 就停下报告，由用户决定怎么纠正——改线上 Release 状态的动作须单独授权。

## 更新端验证

这一步验的是 **Release 路径**（更新器按 GitHub Releases 接口查新），不验渠道。在已安装本插件的桌面上：

1. ⚙ → 插件更新 → 「检查更新」：已装更低版本时应提示可更新到 vX.Y.Z；已装本版时显示已是最新。
2. 「立即更新」走完：`installed_plugins.json` 里该插件的 `version`、`source.url`、`source.sha256` 与渠道清单一致。
3. 冷文件有变更时齿轮出现待重启红点；完全退出重开后红点消失、状态条正常。

验证不了（宿主未运行、通道不可用）就如实写「未验证」，不以清单回读一致冒充。

## 补推（CI 的渠道或回填步骤失败）

症状：Release 存在且资产齐全，CI 的第 5–7 步里有一步失败（`gh run view <id> --log-failed`）。收尾报告第一行写明哪一步没完成。不重跑发布，用同一个脚本补；补推的 `git push` 须用户针对该动作单独授权。

渠道清单（先读清远端 tip——被拒最常见的原因是它不是自己以为的那个）：

```bash
git fetch origin plugin-releases
git log --oneline -3 origin/plugin-releases             # 最上面是不是上一版的提交？不是就先弄清谁推的
git worktree add -B release-channel-vX.Y.Z .worktrees/channel-vX.Y.Z origin/plugin-releases
ART="$(mktemp -d)" && ART="$(cd "$ART" && pwd -W 2>/dev/null || pwd)"
gh release download vX.Y.Z --repo neoblackxt/zcode-token-usage-statusbar -p release-manifest.json -D "$ART"
python scripts/release_manifest_update.py channel .worktrees/channel-vX.Y.Z/marketplace.json "$ART/release-manifest.json"
git -C .worktrees/channel-vX.Y.Z diff --stat           # 1 file changed, 3 insertions(+), 3 deletions(-)
git -C .worktrees/channel-vX.Y.Z commit -am "渠道清单 vX.Y.Z：指向正式 Release 资产（sha256 <前 12 位>…，孤儿单文件分支三字段更新）"
git push origin release-channel-vX.Y.Z:plugin-releases   # 单独授权；普通快进，被拒就停下，不加任何 force
```

脚本退出码 3 表示「清单已是更新的版本」，这时不要推送。推送后做上面的[消费者验收](#消费者验收渠道分支)。

回填：

```bash
git pull --ff-only origin clean
ART="$(mktemp -d)" && ART="$(cd "$ART" && pwd -W 2>/dev/null || pwd)"
gh release download vX.Y.Z --repo neoblackxt/zcode-token-usage-statusbar -p release-manifest.json -D "$ART"
python scripts/release_manifest_update.py backfill marketplace.json "$ART/release-manifest.json"
python -B -m unittest tests.test_plugin_contract
git commit -am "vX.Y.Z 清单 sha256 回填（<前 12 位>…，与 release 资产/manifest 三方一致）"
git push origin clean                                    # 单独授权；普通快进
```

`release_tool.py reconcile` 与 `channel-commit` 在本仓不用。

## 清理

```bash
git worktree remove .worktrees/channel-vX.Y.Z      # 有未跟踪文件会拒绝：先看是什么，不直接 --force
git branch -D release-channel-vX.Y.Z
rm -rf "$ART"
```
