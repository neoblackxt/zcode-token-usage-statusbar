# 主题资产发布（clean 分叉）

主插件包不带主题引擎与主题包（上游 v1.5.35 起，specs/theme-on-demand.md）。用户在 ⚙「主题」里应用 / 更新 / 检查更新主题时，插件从信任根 `theme-trust.cjs` 所指的 GitHub Release 下载清单与包，按客户端口径校验后落盘执行；默认主题「原生外观」不下载任何东西。本仓的信任根指向本仓，所以主题资产必须发在本仓的两个滚动标签上，并且**先于引用它们的主插件发布**：

| 滚动标签 | 资产 | 性质 |
|---|---|---|
| `themes-objects` | `<rawSha256>.<br>`，一包一个 | 内容寻址、不可变；重复上传无害 |
| `themes-catalog` | `stable.json`（清单原始字节） | 同名覆盖；列出各包的版本、摘要与依赖顺序 |

两个标签都不匹配插件更新器的 `vX.Y.Z` 模式，不会被当成插件版本。

## 与上游做法的差异

构建、清单生成、清单与对象的校验全部用上游工具 `scripts/theme_pkg.py`，分叉不改它。分叉自己的发布脚本 `scripts/release_theme_assets.py` 在它之上补四件事：

| 事项 | 上游 | 本仓 |
|---|---|---|
| 清单有效期 | 工具缺省 30 天，靠频繁重发保鲜 | 3650 天（脚本常量 `CATALOG_TTL_DAYS`）。本仓没有定时重发；过期只影响新装主题，已装的照常用；信任基础与插件包同源（同一仓库账号 + HTTPS），放长不降低安全性 |
| 清单序号 | 从 1 起递增 | 从 100000 起（`FIRST_SEQUENCE`），并且必须同时高于上游与本仓已发布的序号 |
| 「最新 Release」位 | — | 两个滚动标签的 Release 一律 `--latest=false` |
| 上传前的模拟 | dry-run 只核对本次清单与对象 | 另演一遍「此前接受过上游清单或本仓上一份清单」的客户端 |

**为什么序号要高于上游**：客户端把接受过的清单按序号记在宿主数据目录（`<userData>/raxbox-theme/assets/catalog/<序号>.json`），上游版与分叉版共用这一份记录。序号不高于已接受最高序号的清单按「重放」拒绝（`replayed_catalog`），新装主题失败。上游的序号在几百上下，分叉从十万个起，两边不会撞。

**为什么不标为最新**：油猴脚本的更新地址是 `releases/latest/download/zusage-mobile.user.js`。滚动标签的 Release 一旦占了「最新」位，这个地址就指到没有脚本的 Release 上，已安装的脚本检查更新会 404。

**换回上游版会怎样**：上游清单的序号低于客户端已接受的分叉序号，同样被判重放，新装主题失败（已装的照常用）。处理办法是删掉 `<userData>/raxbox-theme/assets/catalog/` 里序号高于上游现行序号的文件，或等上游序号涨上去。

## 什么时候要发布

- 本仓第一次发布（两个滚动标签还不存在）；
- 跟进上游后主题源码有变：`src/theme-engine/`、`src/theme-pack/`、`src/overlay/05-theme-external.js`、`src/overlay/05-theme-catalog.js`、`src/theme-contract.cjs`；
- 线上清单过期或临近过期（`check` 会报）。

包的字节由源码决定。分叉原样继承上游主题源码时，同一个 `id@version` 的包与上游逐字节相同，从上游版换过来的用户不需要重下。分叉自己改了主题源码时要给包升版本号：不得用同一个 `id@version` 发不同内容，客户端会判「同版本不同内容」（`version_conflict`）。

## 步骤

```bash
python -B scripts/release_theme_assets.py plan      # 本地构建、清单、演练；核对序号规则；打印将要执行的命令
python -B scripts/release_theme_assets.py check     # 只读：线上清单、对象与这份源码一致、未过期
```

1. `plan` 通过。`--sequence` 不给时取建议的下一个序号（不低于起点、高于本仓已发布的）。
2. 向用户说明并取得当次授权：要向 `neoblackxt/zcode-token-usage-statusbar` 创建或更新两个滚动标签 Release、上传哪些对象（名字与字节数）、清单序号与有效期；这是对外动作，不可撤回。
3. 授权后执行：

```bash
python -B scripts/release_theme_assets.py publish --sequence <序号> --yes
```

4. 发布成功后重跑 `check`，输出「一致」；然后才继续主插件的发版。

`publish` 的内部顺序，任一步不过就停，线上最多只动了对象：

1. 读两边的线上序号。读不到（网络或权限错误）直接拒绝——读不到不等于没有。
2. 序号规则核对；线上的清单与本次字节相同则是空操作。
3. 上传前在本地演一遍「此前接受过上游清单或本仓上一份清单」的客户端。
4. `themes-objects`：Release 不存在才建（`--latest=false`，标签落在 `--target` 指的分支或提交，缺省 `clean`）；上传全部对象；逐个回读名字、字节数、摘要，GitHub 没给 digest 的对象下载回来核对字节。不符则停，清单不动。
5. `themes-catalog`：同样不存在才建；上传 `stable.json`。
6. 线上回读：把清单与对象下载回来，按客户端口径（上游工具的 dry-run）再过一遍。

## 中途失败

| 停在哪 | 线上状态 | 怎么办 |
|---|---|---|
| 上传对象之前 | 没动 | 按提示处理后重跑 |
| 对象回读不符 | 对象可能传了一部分，清单仍是上一份 | 旧清单引用的对象都不可变，不受影响；重跑（重复上传无害） |
| 清单已上传，线上回读没过 | 清单已是新的 | 看回读输出：对象下载失败属网络问题，重跑（同序号同字节是空操作，回读会再做一次）；清单本身不合法时客户端会直接拒绝并继续用上一份，改好后用**更高的序号**重发——客户端只认更高的序号，发出去的清单收不回 |

## 守卫与测试

- `scripts/release_fork_check.py`：发布包里 `theme-trust.cjs` 的两个地址必须是本仓的滚动标签（CI 在 `verify` 之后跑同一检查）。
- `scripts/fork_rebase.py --check`：重放后信任根仍指向本仓。
- `tests/test_release_theme_assets.py`：清单来自上游工具、有效期与序号规则、发布顺序与回读、只读核对的每一种不一致。
- `tests/test_theme_pkg.py`（上游）：两份信任根一致、发布预检通过。
