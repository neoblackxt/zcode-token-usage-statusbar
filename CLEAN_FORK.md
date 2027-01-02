# clean 分叉：去入侵化改造说明

本分叉跟随上游 [ByteRax/zcode-token-usage-statusbar](https://github.com/ByteRax/zcode-token-usage-statusbar) 的正式 tag（当前基线 **v1.5.44**），分支 `clean`——升级方式为 **rebase**（分叉提交线性重放在上游 tag 之上，不产生 merge 提交）。版本号与上游同号（`release_tool` 强制**严格三段 SEMVER**——补丁位第四段如 `1.5.16.1` 会被拒；与上游同版本可原地替换、不触发插件管理器升级提示）。分叉先于上游发版时取下一个空号（v1.5.33、v1.5.34 是设置面板塌陷修复与胶囊布局，v1.5.35、v1.5.36 是 v1.5.34 跟进版与原生胶囊固定宽度版，v1.5.37、v1.5.38、v1.5.39 是 v1.5.36 跟进版及其后两版——v1.5.39 与上游同号（内容不同，上游其后发到 v1.5.44））；已发布过的号不复用，上游之后用掉的同号版本其内容并入分叉的下一个版本——跟进上游 v1.5.44 之后的分叉版本须高于 v1.5.44：v1.5.45、v1.5.46 是 ⚙ → ZCode 增强 的宿主补丁单元系列（把本地二进制补丁的能力收进插件，随插件安装/更新自动应用，官方更新后重装插件即恢复）。发版走本仓 CI：推 tag 后自动构建并创建 GitHub Release，用户在 ⚙ 面板「检查更新」升级（见 §六）；分叉身份由 `clean` 分支、README 横幅与本文件承载。

目标：**完整保留状态条/用量统计/额度显示等功能，消灭一切未经显式同意的"自动行为"**——
不向模型上下文注入任何文字、不自动修改客户端文件、不自动联网检查更新、不自动打引擎补丁、
不默认开启后台采集与观测。
功能本身都还在，只是全部改为**显式开启**。

本目标已固化为仓库最高规范：[AGENTS.md](AGENTS.md) 首节「分叉最高原则：上下文零入侵」——
对本仓库工作的任何人（含 AI 助手）具有约束力，与上游合并冲突时按该原则裁剪。

## 一、改造清单（相对上游同版本；基线 v1.5.44）

| # | 行为 | 上游 | clean 分叉 | 实现位置 |
|---|---|---|---|---|
| 1 | SessionStart 未注入时自动安装（改 app.asar，恒开无开关） | 无条件自动装 | **不装**，仅 stderr 日志提示 `/install-overlay` | `overlay_install.py` `run_hook()` |
| 2 | SessionStart 已注入时自动补渲染桥（改 asar 内 renderer 资产） | 每次会话自动补 | **不动**，补桥仅经显式安装命令 | 同上 |
| 3 | SessionStart 异常路径注入 `additionalContext` | 注入"自检失败"文案 | 仅 stderr + `systemMessage`（UI 展示，不入上下文） | `overlay_install.py`、`hooks/session-start.py` |
| 4 | 安装失败等故障路径注入"请在回复正文转述提醒"的行为指令 | 注入 | **全链移除**：`visible_context()` 恒返回空串，`_nudge` 对空串门控 | `restart_notice.py`、`overlay_install.py` |
| 5 | UserPromptSubmit 每轮注入速率背景行（`【内部背景·勿展示】…`） | 缺省开（与 UI 统计行共用 `answer_rate_line` 键） | **彻底移除注入**（无条件空上下文）；`answer_rate_line` 回归纯 UI 开关（只控制前端"回答末尾统计行"，默认开），在 ⚙ 开统计行也不会恢复注入；提问时刻仍记录（`--current` 守卫依赖） | `hooks/prompt-submit.py` |
| 6 | 后台自动更新（SessionStart 拉起分离进程 + 客户端 loader 每 60s 轮询，每小时限频，自动安装新 Release） | 缺省开（键缺省视为 true） | **缺省关**（Python 侧与 Node 侧两处默认值都翻转），config `plugin_auto_update: true` 显式开启 | `plugin_auto_update.py`、`plugin-updater.cjs` |
| 7 | 自动压缩阈值引擎补丁（改 `<resources>/glm/zcode.cjs`，v1.5.9 新增） | 缺省开（`auto_compact_patch !== false`） | **缺省关**（`=== true`），⚙ 面板或 config 显式开启才打；同时修正了上游注释与代码不一致（上游注释写"默认关"而代码默认开） | `inject-main.cjs` |
| 8 | 卸载还原 | 剥注入行+剥桥；**引擎补丁永久残留**（备份 `.pre-acthreshold-*` 同样残留） | 新增 `restore_engine_patch()`：当前引擎字节含本插件标记时用首打备份整体还原（防客户端已官方升级时写回旧字节），随后清理备份与哨兵 | `overlay_install.py` `remove` 链 |
| 9 | 费用预估联网同步（v1.5.10 新增：serve 常驻进程每 12h 拉 models.dev 价表 + USD→CNY 汇率，主源 `open.er-api.com`、兜底 `api.exchangerate.fun`） | 缺省开（`pricing.fetch` 键缺省视为 true） | **缺省关**（`is not False` → `is True`）：费用显示照常（离线用内置烘焙价表，无汇率显示 $ 原值），config `pricing.fetch: true` 才开启在线刷新；⚙ 文案同步改写 | `token_pricing.py` |
| 10 | macOS 待更新包预注入（v1.5.11 引入；**上游 v339（v1.5.17）已整体废除**：预注入改写 zip 会破坏 Squirrel 按官方 Content-Length 拉流导致更新静默失败，issue #298） | ~~缺省开~~ → v339 起机制不存在，改为**按账本清理自愈**（`undo_zip`：只删旧版本插件改写过的坏包让宿主重下官方字节，无记录 zip 绝不碰，恒开且 `pending_zip_patch:false` 不再跳过） | **采纳上游 v339 形态**：清理只触碰本插件自己旧版改写过的文件（账本 sha256 对账），属卸载还原同款纠错而非新注入面；分叉原「缺省关」门控随机制废除而消亡，config 键已从 example 移除 | `pending_zip_patch.py`、`inject-main.cjs` v339 段 |
| 11 | SessionStart 孤儿待收尾包自愈（v1.5.12 新增：合法 pending 且监控实例锁空闲时自动补拉静默收尾监控，issue #228） | 缺省开（`run_hook` st 分支无条件调用） | **不接线**：`_revive_orphan_pending` 函数保留（附分叉注释）但 `run_hook` 不调用——孤儿待收尾包的恢复路径是重跑 `/install-overlay`（显式链自带 pending 复用与监控拉起） | `overlay_install.py` |
| 12 | CDP 本机调试口（v1.5.13 新增：loader 顶层给宿主 appendSwitch `--remote-debugging-port=9229`，为实机调试/自动化 QA 用——插件运行时代码零消费方） | 缺省强开（仅 env `ZCODE_DISABLE_FIXED_REMOTE_DEBUGGING_PORT=1` 或用户显式端口可免） | **缺省关**（`cdp_debug_port === true` 才补开）：默认为本机全部进程打开可读控 ZCode 窗口的控制通道不可接受；env 逃生口与用户显式端口优先级保留 | `inject-main.cjs` |
| 13 | Zero-Patch 纯原生模式的运行说明（v1.5.27 新增：`app.asar` 不可写或已豁免、未注入时，hook 每插件版本一次向 `additionalContext` 注入运行模式说明，并指示模型「在下一条最终回复正文第一行用引用块原样告知用户」） | 注入 | **不定义、不输出、不记账**：运行模式只经 `/zusage-doctor` 的 `[INFO]` 行与 stderr 呈现；纯原生模式下扩展、`token_usage` MCP、`/usage`、`/context`、`/zusage-doctor` 照常可用 | `overlay_install.py`、`tests/test_zero_patch_mode.py` |
| 14 | 资源与性能中心总开关（v1.5.27；上游 2026-11-30 起默认开：启动即挂顶部组件、按 5 秒档采样系统资源、做只读 lagfix 扫描） | 缺省开（缺键按开） | **缺省关**：⚙「资源与性能中心 → 启用资源与性能中心」显式打开才运行，打开过的保留；关闭时不采样、不挂组件、不扫描。它不联网，改默认的理由是「默认就在跑的自动行为一律改显式」，同 `auto_compact_patch` / `cdp_debug_port` | `src/overlay/05-resmon-registry.js`（`zuRcDefaultCfg`，归一化兜底同源） |
| 15 | 建议下一条提示词（v1.5.30 新增，specs/prompt-suggester.md：AI 回复完成且输入框为空时，自动把本分栏最近几轮对话发给模型供应商生成一条建议，以幽灵文本显示在输入框里） | 缺省开（`suggest_enabled !== false`；主进程、渲染端初值、⚙ 开关三处同口径） | **缺省关**（`=== true`）：⚙「提示词增强」顶部的「建议下一条提示词」开关勾选才启用；开启后每次回答完成都会联网并消耗额度 | `inject-main.cjs` `suggestEnabled()`、`src/overlay/00-boot-state-i18n.js`、`09-instance-settings-and-notes.js`、`06` 分片文案 |
| 16 | 状态轮播扩展词包远程下载（v524，specs/rotator-extra-packs.md：每次注入时若缓存超过查新周期（2026-12-06 起为 1 天），渲染端匿名 GET 上游仓库归档 JSON——渲染端首条外链，不看轮播开关） | 缺省开（`zuRotBootExtraPacks()` 无条件调 `zuRotFetchExtraPacks()`） | **缺省关**：轮播配置 `extraFetch` 显式 `true` 才联网，⚙「状态轮播」新增「自动下载扩展词包（联网）」开关（勾选即取一次）；「导入词包 JSON」照常是不联网的装载路径；下载源只指向本分叉仓库 | `src/overlay/05-status-rotator-runtime.js`（`defaultRotatorConfig`、`zuRotBootExtraPacks`）、`04-status-rotator-data.js` |
| 17 | 像素伙伴新用户默认上场（上游 v538 起：从未存过偏好的用户被补种「GLM 小智」，输入卡顶缘出现像素宠物）与昼夜像素摆件默认显示 | 缺省开（`mascotRoster.g` 补种；摆件开关＝宠物配置 `environment.dayNight`，缺省 `true`） | **缺省关**：新用户默认「全员休息」；昼夜像素摆件默认关，开关就是宠物设置「环境」页签的「昼夜像素摆件」（写宠物配置 `environment.dayNight`），要在那里显式打开；已存过花名册偏好的用户照旧 | `src/overlay/00-boot-state-i18n.js`（`mascotEnabled: 0`、新用户不补种）、`05-pet-config-core.js` 与 `src/pet/08-companion-config.cjs`（`dayNight: false`，两处逐字镜像；上游 contracts/config.defaults.json 的冻结值是 true，分叉在这一项有意不同）；发布包核对与 rebase 守卫各两项 |
| 18 | ZCode 升级后系统级自动补回状态条（v1.5.32：安装链登记 Windows 计划任务 / macOS launchd / Linux systemd 监听，宿主升级后自动重装；配套「更新后自愈完成自动温和重启」macOS 默认关） | `/install-overlay`、`install.py` 与 SessionStart 自动安装链都登记监听（独立安装器缺省登记、帮助写「默认开启」） | **不登记**：事后自动改写 `app.asar` 属自动修复（原则 4），分叉也不留计划任务/登录项持久化（§三「无持久化」不变）；卸载链保留 `enabled=False` 清除调用，只清上游版登记过的残留。代价：ZCode 升级后状态条会掉，重新运行 `/install-overlay`（一键安装的用 `python install.py`）装回。独立安装器 `install.py` 只有显式写 `--watch` 才登记；`/zusage-doctor` 的「自愈监听」行按分叉事实陈述（未注册是常态，不是待补的缺口）；上游 v1.5.35 起的「注册失败留痕」（`asar-watcher-register.json`）在体检里照实转述原因，建议动作按分叉口径——不承诺会话启动自动重试、不劝人登记 | `plugins/zcode-token-usage-statusbar/overlay_install.py` install 命令（登记调用移除+分叉注释）、`_sync_launchd_watcher` 保留；根 `install.py` 的 `should_watch` 与帮助文案；`overlay_install.py doctor` 的「自愈监听」行；发布包核对两项守卫（安装链不登记、体检行按分叉陈述）+变异用例，rebase 守卫两项；`tests/test_install_watch_default.py` |
| 19 | 药丸并入原生状态胶囊行＋胶囊布局（**分叉新增功能**，specs/pill-position.md：药丸条挂进宿主原生状态胶囊行（`composer-status-row`），与「目标 / 待办 / 文件变更 / 活动历史」同行，消除两行被输入框隔开的割裂感；可拆成多个胶囊分列原生胶囊左右，⚙ 齿轮可独立摆放） | 无此功能（v1.5.33/34 上游另做了「输入框药丸布局」：每格一枚胶囊、✂ 细线分界、齿轮不可单独摆；分叉不采用，以自己的实现为底座；v1.5.35 起上游在宿主行缺席时自建同位行，分叉同样不采用——原生状态胶囊行缺失时仍退回输入框下方） | **缺省并入**：药丸样式下缺省就并入原生状态胶囊行，⚙「药丸位置」可选「输入框下方」，存浮层偏好 `zusage3.pillPos`，只有显式 `"below"` 才留在下方（旧版选「下方」存的是空串、与「从没设过」分不开，升级后会变成并入，需重选——有意的破坏性更新）。排序卡＝统一布局编辑器：项目、原生胶囊行、⚙ 齿轮行可拖可 ↑↓，拖入「胶囊分界」切开胶囊（`zusage3.pillSplit`，最多 8 段）；四类原生胶囊可按需隐藏（`zusage3.nativeHide`，缺省一个都不藏）。拆分态每个格子的宽度只增不减（v822：记见过的最宽自然宽，文字变窄时撑住，原生胶囊不随内容左右漂）。放不下的阶梯：单胶囊形态常规单行 → 紧凑单行 → 两行，拆分态胶囊壳按行换行，某个胶囊独占一行仍放不下才按优先级把格子折进「···」（回展带迟滞、折叠期间形态锁在两行态）。自愈：行被宿主重建时原地贴回，新行晚到有 1.2s 宽限期（条藏着等行，不翻到下方）；稳态帧核对壳 / 齿轮的实际内联值，对不上就补写；行缺失/被隐藏/宿主改版自动退回下方，恢复自动回挂（fail-safe：找不到行就恒下方，不猜挂点）；槽与壳不带 `data-status-capsule`（不进宿主测量与溢出折叠口径），条以文档流内定位挂入；仅药丸主题生效，切主题/dispose/热重载清理；像素伙伴舞台层级抬到 25，并入后的药丸行不被舞台盖住 | `src/overlay/05-pill-position.js`（新分片）、`00`（偏好与读取）、`06`/`09`（设置面与处理器）、`08`（原地同步管线适配）、`10`（裁剪护栏）、`12`（Tick 驱动、切主题与 dispose 清理）、`05-pixel-mascot.js`（舞台让位）、`tests/overlay-pill-position.test.cjs`、`tests/overlay-pill-split.test.cjs`、两个 `-browser` 夹具、`tests/speed-tooltip-host/host.html`（QA 复刻页补胶囊行） |
| 20 | 测试与 QA 启动浏览器（真浏览器夹具族、视觉验收工具、Fastfetch 夹具截图脚本、四份 Playwright 宣传图 / tour 脚本） | 环境变量没设时按安装路径自动找浏览器——Windows 上找到的就是 `%PROGRAMFILES%` 下的正式版 Chrome，照跑、全绿、不提示用的是哪份；Playwright 脚本在自带 Chromium 没装时回落到系统正式版 Chrome | **只认 `ZUSAGE_TEST_CHROME` 显式指定**（视觉验收另认 `CHROME_PATH`，排在前面）；**Windows 上不在 CI 里时不自动使用安装路径上的 Chrome**：装在那里的是日常在用的正式版，自动化不得占用它；没设变量就跳过、跳过原因里写明要设的变量，夹具启动浏览器时报一行用的是哪份；Playwright 脚本在自带 Chromium 没装时同样不回落，直接报错并提示设变量；CI 与 macOS / Linux 照旧按常见安装路径探测 | `tests/helpers/pill-theme-fixture.cjs`（`pickChrome`）、`scripts/ui_visual_accept.cjs`（`defaultChrome`）、`scripts/fastfetch_fixture_shots.py`（`find_chrome`）、`tests/pill-fixture-browser-pick.test.cjs`、`tests/ui-visual-diff.test.cjs`、`tests/aqe-design-accept.test.cjs`、`docs/promo/shoot.py`、`shoot_cover.py`、`shoot_features.py`、`docs/tour/shoot.py`；rebase 守卫两项 |
| 21 | 主题按需下载的下载源（v1.5.35：主插件包不带主题引擎与主题包，用户在 ⚙「主题」里应用 / 更新时从信任根 `theme-trust.cjs` 所指的 GitHub Release 下载清单与包） | 信任根指向上游仓库的滚动标签 `themes-catalog` / `themes-objects`（清单缺省 30 天有效期，靠频繁重发保鲜） | **指向本分叉仓库**：主题清单与主题包发在本仓的同样两个滚动标签上，先于主插件发布。清单有效期 3650 天（本仓没有定时重发；过期只影响新装主题，已装的照常用）；清单序号从 100000 起，且必须高于上游与本仓已发布的序号（客户端把两边的清单记在同一份状态里，低序号按重放拒绝）；两个 Release 一律不标为最新（油猴脚本的更新地址认「最新 Release」）。分叉原样继承上游主题源码时包与上游逐字节相同，从上游版换过来的用户不需要重下 | 两份 `theme-trust.cjs`（根正本与插件副本）、`scripts/release_theme_assets.py`（本地演练、只读核对、上传与回读；构建与校验全部调上游的 `scripts/theme_pkg.py`）、发布包核对守卫一项与变异用例两项、rebase 守卫两项、`tests/test_release_theme_assets.py`、发布技能的 `references/theme-assets.md` |
| 22 | 自动使用 5 小时重置卡的临期兜底（上游 `aad01a93` 起三条规则之三：最早到期的卡只剩不到 N 分钟且已用 ≥ 1% 就核销，不再等高水位） | **N 写死 30 分钟**（常量 `AUTO_DEADLINE_MS`），没有配置入口：`max_card_expire_min`（「卡到期少于」）只管规则一（且模式）与规则二的盯盘窗口，填 1~29 分钟对规则三无效——卡剩不到 30 分钟就在低用量时被用掉；「或」模式的说明只把 30 分钟列为第三条触发条件，不说它盖过了「卡到期少于」（「且」模式会说） | **分钟数改为设置项** `auto_reset_card.fallback_expire_min`（⚙「临期保底」，0~43200 分钟）：缺省 30，现有用户行为不变；**填 0 关闭规则三**（卡到期作废也不动）；填小于 30 的值即「留到更接近到期再用」。非法值按配置损坏暂停并原样回显，不静默退回 30。与「卡到期少于」互不干涉；兜底前的提频提前量跟着它走；说明文案里的兜底分钟数随它变，填 0 明说「临期保底已关闭」；兜底线大于「卡到期少于」时两种模式都明说卡等不到盯盘窗口就会被兜底用掉（上游只有「且」模式会说，「或」模式只把 30 分钟列为第三条触发条件）。旧主进程（白名单没有这个键）会丢弃它：面板在额度视图没有这个键时不提交留空的这一格，旧主进程的缺键回执不种视图 | `src/quota/05-auto-reset.cjs`（`AUTO_DEADLINE_DEFAULT_MIN`、`normalizeAutoResetCfg`、`autoFallbackMs`、`evaluateAutoReset`、`autoHighWaterPollMs`）、`05-scheduler-and-exports.cjs`（视图下发与损坏回显）、`domain-settings.cjs`（白名单与健康检查）、`src/overlay/06`（输入格）、`09`（校验表、说明文案、保存）、`config.example.json`、`docs/user-guide.md`；`tests/quota-auto-reset.test.cjs`、`tests/overlay-quota-auto-reset-settings.test.cjs`、`tests/inject-auto-reset-prefs.test.cjs` |
| 23 | 主题自动更新（上游 v889 加 ⚙ 主题页头「自动更新」开关，v914 起 6 小时前台周期复查；主题包自动同步链 v828 起：首拍同步＋活动主题自动走更新全链、非激活主题预取落锁） | **缺省开**（`zuThemeAutoUpdateEnabled` 非 "0" 即真，localStorage 异常也真）：用户只是打开过主题面板就会周期联网查新并自动更新主题 | **缺省关**（原则 5：自动联网缺省关）：`zuThemeAutoUpdateEnabled` 只认显式 `"1"`，首拍同步、周期复查与自动更新全链全由它门控；⚙ 主题页头「自动更新」显式开启后行为与上游一致，关闭时手动「检查更新」照常 | `src/overlay/05-theme-client.js`（`zuThemeAutoUpdateEnabled` 一处）；rebase 守卫一项、`tests/theme-pack-obsidian.test.cjs` 的开关门控用例按分叉缺省反转 |
| 23 | 重置卡徽标的呼吸闪烁（额度 chip 左侧「重置 · N」：按最早到期卡的剩余时间分三档色，>3 小时绿 / 30 分钟–3 小时黄 / <30 分钟红） | 红色档**全程呼吸闪烁**（不到 30 分钟就开始闪），悬停图例写「<30 分钟（呼吸闪烁）」 | **红色仍从不到 30 分钟起，闪烁只在最后 3 分钟**：最早到期的卡剩余不超过 3 分钟才加 `zu-rst-pulse` 类，图例写「<30 分钟（<3 分钟呼吸闪烁）」。阈值是浮层常量 `RST_PULSE_MS`（不是设置项），图例文字由它拼出，用例拿图例里的分钟数去量徽标的实际行为 | `src/overlay/01-git-and-doc-tooltips.js`（`RST_PULSE_MS`、图例）、`11-instance-toolbar-chips.js`（`resetBadgeView` / `syncResetBadge`）、`06-instance-dom-and-styles.js`（`.zu-rst-pulse` 样式）、`docs/user-guide.md`；`tests/overlay-ctxbtn.test.cjs` |

分叉里还有一个**随之而来的限制**（不是独立改造项）：上游 v1.5.26 的「请求抓包」（上下文浏览器的可选项，记录发给模型的系统提示词与工具定义）挂在引擎补丁的 prologue 上，而分叉的引擎补丁缺省关（#7）——要抓包须先显式开启「自动压缩上下文阈值注入」让引擎补丁装上，再在上下文浏览器里打开抓包（运行目录 `req-capture.json` 的 `enabled:true`）。两步都是显式动作。

未改动的已披露行为（有意保留，见第三节审计）：

- **额度查询缺省开**（`quota_enabled`/`reset_badge_enabled`）：解密宿主自身加密的 OAuth 凭据，
  只发往各厂商自己的官方域名（逐适配器核对，发前有域名白名单校验）。这是状态条的显示功能本体，
  不属于上下文注入/客户端修改/自动更新，故保留缺省开；不想要可在 ⚙ 面板关闭对应开关。未做实机验证的额度源
  上游自 v1.5.27 起改为默认关闭（带「实验性」徽标），分叉随上游。
- **运行时目录热同步**（SessionStart 把插件运行时文件同步到 `~/.zcode/zcode-token-usage-statusbar/`）：
  只写插件自身目录，不碰客户端；这是已装状态条接收更新的通道，保留。
- **渲染层热更新**（overlay.js mtime 变化 5s 内重注入，`hot_reload:false` 可关）：本地资产，保留。
- **增强历史默认落盘**（上游 v363 起）：「在本机保存增强历史」缺省视为开启，只写运行目录的
  `enhance-history.json`，无外发；显式关闭后仅内存保留（分叉随上游，同 `answer_rate_line` 的处理）。
- **诊断日志默认关**（上游 v1.5.27 起）：`config.json` 显式 `"diag": true` 才写 `diag-N.json`。

## 二、配置速查（`~/.zcode/zcode-token-usage-statusbar/config.json`）

| 键 | 上游缺省 | clean 缺省 | 作用 |
|---|---|---|---|
| `answer_rate_line` | `true` | `true`（**已与上下文注入解耦**） | 只控制前端"回答末尾统计行"（纯 UI、确定性渲染）；上游此键同时控制 hook 注入速率背景行，clean 分叉的 hook 无条件零注入，本键怎么设都不影响上下文 |
| `plugin_auto_update` | `true` | **`false`** | 后台自动检查+安装新版本（本仓 GitHub Release，SHA256 校验；分叉不发 GitCode 镜像） |
| `auto_compact_patch` | `true` | **`false`** | 给客户端内置引擎打自动压缩阈值补丁（改 `glm/zcode.cjs`） |
| `enhance_patch_cron_title` | 分叉新增（无上游键） | **`false`** | 给客户端引擎补丁移除 CronCreate 标题改写（改 `glm/zcode.cjs`，显式 `true` 才打） |
| `hot_reload` | `true` | `true` | overlay.js 热更新（本地） |
| `quota_enabled` / `reset_badge_enabled` | `true` | `true` | 额度/重置卡查询（凭据只发各厂商官方域） |
| `pricing.fetch` | `true` | **`false`** | 费用预估在线同步（每 12h 拉 models.dev 价表与汇率；关闭时用内置价表离线计算，无汇率显示 $） |
| `cdp_debug_port` | `true` | **`false`** | CDP 本机调试口 `127.0.0.1:9229`（实机调试/QA 用；插件自身功能不需要它。开启后同机本地进程可读控 ZCode 窗口；env `ZCODE_DISABLE_FIXED_REMOTE_DEBUGGING_PORT=1` 仍优先关闭） |
| `enhance_context.enabled` | `false` | `false`（随上游，v1.5.29） | 提示词增强是否携带当前会话最近几轮已完成的正文；须显式开启并按目的地授权（`grants`）才发送，发送对象是实际增强供应商；默认只发草稿 |
| `quota_detail_snapshot` | `false` | `false`（随上游，v1.5.28） | 额度消耗明细的 MCP 每日额度快照（开启后随额度例行刷新顺带读取，写运行目录 `quota-mcp-snapshots.json`，不含凭据）；打开「MCP 明细」弹框本身会向 BigModel / Z.ai 查询当日 MCP 额度，属用户触发 |
| `insights_entry_enabled` | `true` | `true`（随上游，v1.5.28） | 侧栏「上下文洞察」入口的显隐；纯界面入口，不是自动行为 |
| `suggest_enabled` | `true` | **`false`**（v1.5.31） | 「建议下一条提示词」：开启后每次回答完成把最近几轮对话发给模型供应商（联网、消耗额度） |
| `account_hub_enabled` | `false` | `false`（随上游，v1.5.30） | 账号管家：多账号快照、确认后切换并重启、按账号查额度；上游与分叉都缺省关 |
| `auto_reset_card.fallback_expire_min` | 无此键（兜底写死 30 分钟） | `30`（分叉新增，改造表 #22） | 自动用卡规则三「临期兜底」的分钟数：最早到期的卡剩不到这么多分钟且已用 ≥ 1% 就核销；`0` 关闭这条规则。自动用卡开关本身（`auto_reset_card.enabled`）两边都缺省关 |
| 资源与性能中心总开关（⚙ 面板设置，存渲染端偏好 `zusage3.sysmonCfg`，不在 `config.json`） | 开 | **关** | 系统 / ZCode 应用 / 插件三范围资源采样、顶部组件与只读观测；⚙「资源与性能中心 → 启用资源与性能中心」显式打开（v1.5.27 起，改造表 #14） |
| 轮播扩展词包远程下载（⚙「状态轮播 → 自动下载扩展词包（联网）」，存渲染端轮播配置 `extraFetch`，不在 `config.json`） | 开 | **关**（v1.5.31） | 勾选才联网（只从本分叉仓库匿名 GET 词包归档 JSON，缓存按上游查新周期刷新——现为 1 天，开关提示里写着当前值；不上传任何数据）；「导入词包 JSON」离线可用 |
| 像素伙伴（⚙「像素伙伴」花名册与预设，存渲染端 `zusage3.mascot*`，不在 `config.json`） | 新用户默认开一只 | **全员休息**（2026-12-03） | 点花名册卡或预设才上场；已保存过的选择会保留 |
| 昼夜像素摆件（⚙「像素伙伴 → 环境 → 昼夜像素摆件」，存宠物配置 `environment.dayNight`，不在 `config.json`） | 开 | **关** | 打开才显示 11 款昼夜摆件；纯界面，不联网。旧的 localStorage 键 `zusage3.mascotHabitat` 已废弃、不再读取 |

安装/卸载状态条：`/install-overlay`、`/uninstall-overlay`（clean 分叉中前者是唯一安装入口，
后者会还原全部客户端修改包括引擎补丁）。旧键 `plugin_auto_install_overlay` 与环境变量
`ZUSAGE_PLUGIN_AUTO_INSTALL` 在上游 v1.5.7 起已失效，clean 分叉中无对应行为可开关。

## 三、安全审计结论（v1.5.9 全量 2026-11-01 + v1.5.10~v1.5.44 增量）

**v1.5.37~v1.5.44 增量（2027-01-01 随 rebase 复核，422 提交，浮层 v816→v914）**：①**注入面 grep**：`additionalContext` / `hookSpecificOutput` / `systemMessage` 在 hooks 两侧整个窗口的新增为 0——无新注入形态。②**新的自动 / 联网行为归类**：**主题自动更新**（上游 v889 / v914 缺省开——首拍同步、6 小时前台周期复查、活动主题自动走更新全链、非激活主题预取落锁）撞分叉原则 5，**改缺省关**（改造表 #23，九项守卫的第九项；⚙ 主题页头「自动更新」显式开启才发生）；**社区讨论 V2**（预览，入口默认隐藏）是新增的**用户触发**联网面——打开社区页才经 GitHub API 读公开讨论（本机 gh 已登录时读请求自动接入 gh 令牌；页面可见期间每 30 秒 ETag 条件增量同步，隐藏 / 关闭零定时器；写路径显式确认，OAuth 设备授权单独开启），已记入 README 联网清单与 AGENTS.md §5；Quota Monitor 多来源额度（issue #982）扩展既有额度链（有凭据才查、⚙ 可关），行情新增基金 / 板块 / 数据中心 / 日历 / 资讯 / 预警等数据源（随行情总开关缺省关），联系与支持三卡的二维码资产本地生成零网络，均随上游。③**上游有意删除的行为跟随删除**：浮层「减少动态偏好」适配（`prefers-reduced-motion` 的 @media 组）随上游 4d72af91（全局规则：所有动画忽略系统「减少动态效果」，雪景主题需要）删除——分叉改造表本无此分歧，跟随上游，不立条。④**Quota Monitor 渲染层随胶囊布局适配**：分叉排序卡（布局编辑器）不带上游编辑器的 cs 插入点，`quotaPinListHtml`（供应商多选列表）与「套餐额度行自带开关」段移植进分叉编辑器；上游 CS 一族（Composer 工具栏形态，此窗口长出折叠 / 聚焦 / 宽帽等 300 余行）继续整段不采用（#19）。⑤**上游「全面热更新 3.0」UI 状态迁移**（v881，设置面板开合 / 分区 / 滚动 / 焦点 / 草稿跨热更迁移）自包含于渲染端，随上游继承；合并文件里已有无守卫的 `deferUiImport` 调用方，api 面整体保留。⑥**代际号三度相撞**：分叉标签 v817–v825 与上游 v873→v914 区间相撞，一对一重编为 v915–v923，`VERSION` 升到 v923。⑦**版本号相撞**：分叉 v1.5.39 与上游 v1.5.39 同号内容不同，分叉跟进版取 v1.5.45。⑧**宿主适配**：ZCode 4.2.3（行外容器定高＋纵向裁剪、性能补丁登记表 4.2.3 行、压缩分隔线统计修复等）随上游；分叉 v825 的状态行外容器下限与上游 4.2.3 容器规则同屏并存（真浏览器夹具的容器规则已随分叉 v1.5.39 对齐宿主）。⑨**舞台抬升修复随共享文件自动并入**（v894 双层地面恢复与双重抬升修复都在分叉未改的 `05-pixel-mascot.js`）；被删的 `csMascotLift` 是上游 CS 族的第二条抬升路径，分叉从未有。结论：**无新注入形态；一项新的缺省开自动联网行为已改缺省关（#23）；社区页为新增的用户触发联网面（含 gh 令牌自动接入读链），已如实披露**。

**v1.5.35~v1.5.36 增量（2026-12-20 随 rebase 复核，204 提交，浮层 v794→v816）**：①**主题按需下载**（上游 v1.5.35 新增，v1.5.36 去掉签名层，specs/theme-on-demand.md）：主插件包不再携带主题引擎与雪景主题代码，改为在 ⚙「主题」里应用 / 更新 / 检查更新时，从信任根 `theme-trust.cjs` 所指的 GitHub Release（滚动标签 `themes-catalog` / `themes-objects`）下载清单与包，校验摘要链后落盘，在渲染端的隔离世界里执行（拿不到 Node、插件请求通道与宿主接口，与页面共享 DOM）；默认主题「原生外观」零网络，启动与打开主题面板都不发请求（主题列表只读盘）；下载只走 https、逐跳校验主机与端口、不转发凭据与 Cookie；v1.5.36 起不再验签，只校验内容完整性（摘要来自同一份清单，信任基础是发布方仓库的 GitHub 账号与 HTTPS）。主题资产由本仓自己托管：信任根指向**本分叉仓库**的两个滚动标签（改造表 #21）——运行时下载代码并在本机执行的面只指本仓，属用户触发而非自动行为；发布办法、清单有效期与序号规则见 §六与发布技能。②**自愈监听注册失败留痕**（上游 issue #955，改造表 #18）：三平台注册链没注册成时写 `asar-watcher-register.json`，体检读到留痕如实告警。分叉不登记监听，留痕只可能来自显式 `install.py --watch` 或上游版残留——体检照实转述失败原因，建议动作按分叉口径（不写「会话启动会自动重试」、不劝人登记），未注册时仍陈述分叉立场；安装链与 hook 里的登记调用照旧不接线。③**宿主行缺席时自建同位行**（上游 v805 / v809 / v815）：属于上游「输入框药丸布局」一族，分叉不采用——原生状态胶囊行缺失时仍退回输入框下方（改造表 #19 的 fail-safe 口径不变）。④**注入面 grep**：`additionalContext` / `hookSpecificOutput` / `systemMessage` 的新增为 0，无新注入形态。⑤**联网端点变化**：账号管家团队套餐（`bigmodel.cn` 控制台端点，凭据只发 BigModel 域，随上游）；行情新增基金、板块、数据中心、广度热点四类数据源，随行情总开关（分叉缺省关）；其余是既有用户触发面的常量挪位（`models.dev` 目录、宠物素材端点）。⑥**构建期去注释**（上游 #943）：`overlay.js`、`pet-library.cjs` 等产物不再带注释，分叉发布包核对里的「昼夜摆件默认关」一项原按带注释的片段找，改为只认代码。⑦**代际号再次相撞**：分叉标签 v795–v800 与上游 v1.5.35 / v1.5.36 用过的同号相撞，一对一重编为 v817–v822，`VERSION` 升到 v822。结论：**无新注入形态、无新缺省开联网面**；一项新的用户触发的代码下载面已如实披露，下载源改为本仓托管（#21）；一项上游新行为不采用。
**v1.5.33~v1.5.34 增量（2026-12-17 随 rebase 复核，467 提交，浮层 v697→v794）**：①**输入框药丸布局**（issue 903，上游 v779~v785）：纯渲染层（挂进原生状态胶囊行、CSS `order` 排布、原生胶囊显隐、行级折叠），无网络面、不修改客户端文件——与分叉的胶囊布局是同一问题的两种实现，分叉以自己的实现为底座、移植其五项通用加固（改造表 #19 重写），上游的七个 `cs*` 设置键与面板块不保留；②**自愈监听加码**（改造表 #18）：上游把登记点从一处扩到多处（hook 四处、安装命令一处、待收尾路径）并加了托盘通知、分档退避、自愈时顺带补渲染桥——分叉 hook 什么都不做、天然不存在，安装命令那处对着新结构再删一次；本轮补上两处漏网：根 `install.py` 改为只有显式 `--watch` 才登记，`/zusage-doctor` 的「自愈监听」行改述分叉事实；③**注入面 grep**：`additionalContext` / `hookSpecificOutput` / `systemMessage` 的新增只有 2 处、都在测试文件；分叉 `run_hook` 保持零注入形态，`_nudge` 仍走恒空 `visible_context`——无新注入形态；④**「事件归约器实时速度」**（`zusage3.evSpeed`，上游 v754 起缺省开）：纯本地渲染（把请求事件折成速度曲线），无联网；分叉从没改过这个开关，随上游缺省开——没碰过它的分叉用户升级后会从关变成开（上游把键的含义从「显式开」改成了「显式关」），不在「八项缺省关守卫」之列；⑤**建议下一条提示词引擎 2.0**（上游 v746/v748，事件驱动主动感知＋授权门）：分叉缺省关不变（#15），主进程 `suggestEnabled()`、渲染端初值、⚙ 开关三处仍同口径；⑥**增强上下文的授权模型**（上游 v744）：「携带近期会话上下文」从逐目的地授权（`grants`）改为开启即授权全部增强路由；分叉的 `enhance_context.enabled` 缺省关不变——开关是用户的显式动作，打开后才发送，随上游；⑦**市场行情中心 V4**（上游 #878 / #909）：原生金融工作区，新增同花顺（用户自己的凭据）与金十（自带 Token）两个数据源，行情 MCP 服务（`market_mcp.py`）退役；行情中心仍只在用户打开后才取数，随上游；⑧**条面原地同步**（v757 `zuDomMorph`）：纯渲染层改造，分叉的拆分态绕开它（整写后同拍重挂），见 specs/pill-position.md 缺陷㉗；⑨**昼夜像素摆件开关换位**（上游 v729）：开关从 localStorage 键改到宠物配置 `environment.dayNight`，分叉的旧键开关在重放后成了死键——按新结构重做（#17 重写）；⑩**扩展词包查新周期调短**（2026-12-06）：上游把 `ZU_ROTATOR_EXTRA_TTL_MS` 由 7 天改为 1 天，联网面不变；分叉只保留「显式勾选才联网」这道门，周期跟上游——分叉自己写的开关提示、用户指南与改造表里残留的「7 天」一并订正，提示里的天数改为从常量折算并加测试锁住。结论：**无新注入形态、无新缺省开联网面**；两项分叉立场的漏网已补（#18），一项因上游换结构而失效的改造已重做（#17），一处因上游改数值而过期的分叉说明已订正（#16）。

**v1.5.32 增量（2026-12-10 随 rebase 复核，636 提交，浮层 v562→v697）**：①**安装链系统级自愈监听**（改造表 #18）：`patch_install` 新增 `ensure_asar_watcher`（Windows 计划任务/launchd/systemd），上游在 `install` 命令与 `run_hook` 自动安装链登记；分叉移除安装链登记（原则 4 + 无持久化），卸载链清除调用保留，发布包核对加守卫与变异用例；②**注入面 grep**：`additionalContext` / `hookSpecificOutput` / `systemMessage` 的新增只落在既有 hook 区域与测试文件；分叉 `run_hook` 保持零注入形态（`ZERO_PATCH_CONTEXT` 与 `_native_ready` / `_zero_patch_hint_due` / `_injection_blocked` 继续不定义，稳态归档缓存快路径与孤儿自愈继续不接线），`_nudge` 仍走恒空 `visible_context`——无新注入形态；③**新的自动/联网行为逐项归类**：限额恢复自动续跑（v603）、聊天报错自动重试（v628）、会话结束后自动执行排队问题（v582 `zuQueueAutorunTick`，LS 显式 "1" 才开）、自动使用 5 小时重置卡（v613，⚙ 显式开启+主进程动作白名单）、会话资源中心（`session_assets_enabled === true`）、市场行情中心（`market_enabled && market_nav_enabled`，缺省关；开启后向新浪/腾讯/东方财富/金十取数）——全部上游缺省关，随上游（第 4 类）；鸣谢名单（点开弹窗才联网）、陪伴引擎 AI 聊天（手动发送+每日预算）、天气（Open-Meteo，手动指定城市）——用户触发（第 3 类，联网边界清单）；套餐与余额每 5 分钟自动刷新——已披露缺省开的额度查询链的节奏参数，非新面（第 4 类）；④**上游文档架构重构**（abd17bd3）：根 `AGENTS.md` 砍成存根、规则层迁 `docs/rules/`、大量 specs 并入或删除——参考资料镜像冻结于 fd9e90e8（`agents_reference_sync.py` 识别存根后不再重写，exit 0 提示），`docs/rules/` 随上游保留按需读；上游新增机械检查器的分叉处置：`check_conventions` CV-75 豁免冻结镜像目录（链接按 v1.5.31 时点才有意义），`check_agent_docs`（AGENTS.md≤12KB 预算+全文档去重棘轮+基线）显式跳过、其针对性测试让位——前提与分叉「唯一事实来源 71KB AGENTS.md + 冻结镜像」架构结构性冲突，属有意差异；分叉的文档纪律由 `test_agents_reference` 承担，影响规则族 fam_agent_docs 的测试映射改指它；`check_kernel_corpus` 语料清单重新派生（node 74 / python 33）；⑤**像素伙伴 4.0 Beta**：上游重做设置面板并删除 V1 摆件交互链（habWrap/11 件套自绘），昼夜由 env-fx `dayNight` 维度承接；上游代码 `mascotHabitat` 缺省 1（显式 0 才关，与 release notes「新安装默认关闭」表述不一致），分叉维持显式 1 才开的 opt-in 口径，「像素伙伴默认全员休息」不变（无补种）；新分片 `05-pet-*`（陪伴/聊天/天气/实验室）本地或用户触发，随上游；⑥**测试适配**：kernel-fixture 白名单补 https/net/tls 直通（分叉代理层顶层 require 的既有适配面在 v1.5.32 新内核夹具上重演）；lifecycle 计时链 6→9（上游 v563/v578/market-nav 三条进程级对账拍并入，仍无小智链）；mascot env-fx `dayNight` 断言按分叉缺省关反转为显式开启；`test_module_bounds` 豁免路径 stderr 允许分叉一行安装指引、zeroPatch 反转不记账；`pre-publish-checks.md` 非分叉改动面，随上游 v1.5.32 版；上游 `test_agent_docs` 随检查器摘除；⑦**清单过渡态**：`marketplace.json` 对齐 v1.5.32 资产 URL + 全零 sha256 占位（发版后 CI 回填真值）。结论：**一项新的自动修改客户端行为已裁掉（#18），无新注入形态、无新缺省开联网面**。

**v1.5.30~v1.5.31 增量（2026-12-03 随 rebase 复核，344 提交）**：①**建议下一条提示词**（v1.5.30，specs/prompt-suggester.md）——上游缺省开，每次回答完成自动把最近几轮对话发给模型供应商并消耗额度：分叉改缺省关（改造表 #15）；②**状态轮播扩展词包**（v524，specs/rotator-extra-packs.md）——上游缺省开，渲染端每次注入按 7 天 TTL（当时的周期；2026-12-06 起上游调短为 1 天，见 v1.5.33~v1.5.34 增量⑩）匿名 GET 上游仓库（GitCode raw API / jsDelivr / GitHub raw）的归档 JSON，是渲染端首条外链、不看轮播开关：分叉改缺省关，下载源只指向本分叉仓库（#16）；③**账号管家**（`account-core.cjs` / `account-quota.cjs` / `account-remote.cjs`，specs/account-hub.md）——`account_hub_enabled` 严格 `true` 才启用，缺省关时零文件读、零请求；切换账号两阶段确认后 `app.quit()` 并重启，只在用户确认后发生，外联只到 `bigmodel.cn` / `api.z.ai` / `zcode.z.ai`：随上游；④**宠物素材库**（`pet-library.cjs`，specs/pet-library.md）——只把用户粘贴的画廊安装命令/链接解析成计划（永不执行），下载走受限 https（自定义解析绑定防重绑定、逐跳重验）并做 SHA-256 / 尺寸 / 真实解码校验，素材只落 `~/.zcode/zusage-pets/`：用户触发，随上游；⑤**Fastfetch 硬件传感器**（`fastfetch-manager.cjs`）——安装/更新/卸载/授权外部版本都要主进程原生确认框，只从 `fastfetch-cli/fastfetch` 官方 Release 下载固定版本并逐字节校验 SHA256，不自动升级：确认后才联网，随上游；⑥**统计详情中心**（`05-usage-detail-*.js`、`zusage.py usage-detail`）——本地库聚合与 CSV/JSON 导出，不联网；⑦**托管 Python 运行时解析**（`python-runtime.cjs`、`runtime_lock.reconcile_python_path`）——只在本机探测解释器（不联网）；SessionStart 按 `python_path_source` 自愈 `python_path`（`auto` 来源才改写，显式 `custom` 永不覆盖），属运行目录配置维护、不碰客户端文件；⑧**hooks 启动性能**——`_is_zcode_agent()` 轻量宿主判定替代每次加载 `zusage`，hook 输出形态不变（分叉 hook 仍恒零注入）；上游 hook 的稳态只读归档缓存快路径（`_read_asar_cache` 命中即跳过自检并 `_revive_orphan_pending`）不接线（同 #11）；⑨**宿主兼容性预判 #592**——分叉 `run_hook` 的 `force` 参数跟随上游 `unsupported` 三态（只对显式开启自动更新者加速），nudge 路径仍不存在；⑩**用户级安装技能 `zcode-statusbar-install`**（`skill/`、`scripts/build_skill_asset.py`、docs/SKILL-INSTALL.md）——不随插件 ZIP 分发，`skill-bootstrap.py` 自身不联网、按 SHA-256 与文件白名单校验后落盘；但它装的是上游原版插件，本分叉不发布对应资产，README 与用户指南明示不要用于本分叉；⑪上游新增三份 CI 工作流（`ci.yml` / `fastfetch-native.yml` / `scorecard.yml`）随上游保留，但都不在本仓运行，原因各不相同：`scorecard.yml` 只在推 `main` 或提 PR 时触发，本仓的默认分支是 `clean`，触发不了；`ci.yml` 与 `fastfetch-native.yml` 另带每日定时触发，定时任务只认默认分支上的工作流文件、与推送无关，默认分支是 `clean` 时每天都会跑——`ci.yml` 已随上游禁用（没有定时触发、任务级 `if: false`），`fastfetch-native.yml` 在本仓的仓库设置里停用（工作流文件未改，不构成与上游的差异）。本仓没有在跑的测试工作流，跨平台测试证据以本机全量门禁为准（只覆盖 Windows）。增量 `git diff` 里 `additionalContext` / `hookSpecificOutput` / `systemMessage` 的新增只出现在测试文件（`test_hooks_startup_perf.py`）。结论：**两项新的缺省开联网行为已改缺省关（#15、#16）**，其余新面为用户触发、显式开启或纯本地。

**v1.5.28~v1.5.29 增量（2026-12-01 随 rebase 复核）**：①**套餐额度消耗明细**（v1.5.28，v514）——弹框打开时向 BigModel / Z.ai
查询用量与当日 MCP 额度（用户触发，沿用额度查询的凭据与域名边界）；「本机调用记录 / 会话分析」只读本地用量库 `tool_usage` 表；
MCP 额度每日快照 `quota_detail_snapshot` **缺省关**（开启后随额度例行刷新顺带读取，写运行目录 `quota-mcp-snapshots.json`，不含凭据）；
导出只含元数据；②**套餐额度浮窗与固定来源**（v1.5.28）——纯展示层，位置与样式存渲染端偏好；③**项目自定义图标**（v1.5.28）——
离线内置图标库、无网络请求，配置写运行目录 `project-icons.json`，⚙ → 通用可整体关闭；④**「显示上下文洞察入口」开关**
（`insights_entry_enabled`，v1.5.28）——只隐藏/显示侧栏入口，缺省开，是界面入口而非自动行为，分叉随上游；⑤**用量查询失败徽标与
额度隔离**（v1.5.28，v508）——统计链一帧失败不再让额度 chip 消失，状态条显示「用量查询失败」；**孤儿项目聚合修复**（上游 #556，
v1.5.28）：分叉 2026-11-30 先修的 `_project_usage` 出口（未随 Release 发出的一次性热修）让位给上游版——上游还把快照项目注入的
捕获面加宽为「单行失败只丢该行」；⑥**资源中心「均衡」预设按 ZCode 版本验收记录放开**（v1.5.28，v505）——用户点击才启用，
总开关在分叉仍缺省关（#14）；⑦**提示词增强携带会话上下文**（v1.5.29）——`enhance_context.enabled` **缺省关**，开启后还要按目的地
授权（`grants`）才会把最近几轮已完成的用户/助手正文发给实际增强供应商，不读工具日志 / 项目文件 / 记忆 / 附件；「缺省关 + 显式
授权」符合原则 5，分叉不裁；⑧**hooks 解释器链以宿主自带 `zcode-python` 打头**（v1.5.29）——本机可执行文件发现顺序变化，不联网；
⑨**ZCode 4.1.2 引擎指纹登记**（v1.5.29）——只影响缺省关的引擎补丁（#7）；⑩**UI 设计系统 / UI Lab / 视觉回归工具**（v1.5.28~29）——
本地开发工具；`scripts/ui_lab_build.py` 的帧 worker 在 Windows 上缺 `USERPROFILE` 起不来（分叉补了这一行），分叉 `overlay.js` 与上游
不同故 `docs/ui/ui-lab.html` 随分叉重新生成（与上游只有 overlay 指纹一处不同）；⑪**更新器 `installActive`**（v1.5.28，issue #548）——
「重启 ZCode」门同时看 `busy` 与跨实例安装进程存活，纯本地。本段未发现新的缺省开自动行为。

**v1.5.22~v1.5.27 增量（2026-11-21~30 随各版 rebase 复核）**：①**额度与增强链扩张**（千问 Token Plan 设备码登录、
Ollama Cloud、StepFun Step Plan、团队套餐下的提示词增强计费、峰谷倍率徽标）——查询只发各厂商官方域；设备码登录与
「增强提示词」都是显式动作；上游 v1.5.27 把未实测的额度源改为默认关闭，分叉随上游；②**ZCode 原生扩展**「上下文洞察」
「上下文组成」与 `/context` 命令（v1.5.26，界面移植自 dsh-context）——经插件清单由宿主作为扩展加载（不走 asar 注入），
数据来自本地用量库；③**请求抓包**（v1.5.26，可选）——挂在引擎补丁 prologue 上、`req-capture.json` 的 `enabled:true`
才记，只落系统提示词与工具定义（不落消息正文与凭据）；分叉里引擎补丁缺省关，所以要两步显式动作才生效（见第一节末）；
④**Zero-Patch 纯原生模式**（v1.5.27）——降级为不注入客户端的形态本身采纳，其 hook 注入与「转述」指令被裁掉
（改造表 #13）；⑤**资源与性能中心**（v1.5.27）——本地读（性能计数器 / WMI / `app.getAppMetrics`），无网络接口；
总开关缺省翻为关（改造表 #14）；⑥**手机远控脚本改随 Release 分发**、油猴脚本更新地址指向本仓 Release 资产
（原指向本仓 raw）；⑦Git 状态格按文件变动自动刷新（本地文件监听）、点击打开宿主 Git 面板、子代理窗格统计行、
轮播实时速度（轮播本身默认关）、统计增量汇总（上游 `_IncrState`，分叉采纳；分叉曾并入的翻转检测已退役——宿主引擎不产生该 UPDATE 形态）——全部本地读 / 渲染。
结论：**无新增默认开行为面**（上游 v1.5.27 新增的「资源中心默认开」已被分叉翻回关）、**无新外发端点**
（新增额度源均为各厂商官方域且多数默认关）。

四个独立审计覆盖全部运行时代码（更新/加载器链、凭据与数据流向、安装/补丁链、渲染层载荷
overlay.js），**均未发现恶意代码**；v1.5.10 增量（token_pricing 费用链、v208 更新红点、
客户端 3.17.2 双适配）与 v1.5.11/v1.5.12 增量（2026-11-05 复核：pending_zip_patch 预注入链、
WMI 脱离式监控拉起、quota 宿主路径解析、overlay 速度图/tooltip 批、安装器解释器与
提权指引修复；v1.5.12 的 SessionStart 孤儿自愈补拉、model-puller 全新环境自建规则、
Windows 探测 CREATE_NO_WINDOW、macOS Helper bundle 拉起 CLI、Busy journal 状态机）
与 v1.5.13 增量（2026-11-09 复核：overlay.js 模块化拆分 src/overlay 十四分片+零依赖
拼接门禁、usage_stats/token_rate 统计库同源提取、速度 Tooltip V2 与轮播、主进程子模块
热替换与渲染端运行时合成桥（v258 动态桥）、宿主启动 CDP 9229 强开、SessionStart
兼容性预判与 force 更新触发（issue #247）、model-puller models.dev api.json 档位目录
（约 6MB，后台下载、24h 缓存、只落轻量档位索引）、darwin LSUIElement Helper 后台拉起
（#238）、Ark Agent Plan 额度源认领（#261，只解析本地 provider 配置）、MCP CRLF 与
ESM 语法自检修复）与 v1.5.14 增量（2026-11-09 复核：tooltip  哨兵剥除 v306、
状态轮播主开关默认关（上游按 2026-11-09 用户规格自行翻转——与分叉方向一致，采纳；
显式开/关过的存量配置经 loadRotatorConfig 布尔覆盖原样保留）、速率 chip 右键直开设置；
无新配置键、无网络面、hook 零改动）；v1.5.15 增量（2026-11-11 复核：**WorkBuddy 宿主适配层**——zusage.py 的
host/hosts 配置与 agent 启动策略表（HOST_CAPS 取不到的指标降级为不可用、不返回 0 假值；
resolve_host 缺省跟随 agent，ZCode 构建恒 zcode，「按库存在性探测」仅显式 `"host":"auto"`
才启用；wb-overlay.cjs CDP 注入器只存在于独立的 WorkBuddy 插件目录，不进 zcode 发布包、
ZCode 构建里该文件即不存在，usage_mcp 的 start_agent_overlay 对 zcode 判 overlay=asar
即静默返回）；**hooks agent 分流**（prompt-submit/session-start 在非 ZCode agent 下静默
退出——与分叉「不改其它客户端文件」原则同向，采纳）；**更新器仓库改名迁移探针**（仅
「来源/仓库不一致」类校验失败才探测，api.github.com 单域白名单 + github.com HEAD 重定向
Location 双源，探测无果原样报错绝不静默换源；整体在 check() 内，而 check 受
plugin_auto_update 缺省关门控或用户显式触发——不构成新默认联网面）；**model-pull 确认前
检测**（v309 单模型探测 + v312 确认流：key 只发当前供应商配置本域、镜像宿主 URL 语义，
仅 ⚙「拉取模型」显式链内，检测可能消耗额度已在插件 README 披露）；**dbDir 镜像宿主解析**
（issue #279：env 双别名 → CLI config sessionDbPath → dataBaseDir 迁移目录，全本地读）；
**Python 聚合水位缓存**（流式卡顿治理，纯本地性能）；**Web 旁挂版整体移除**（web/ 目录、
测试、规则与全部文档引用）；bridge 补装权限误报分流（占用/杀毒拦截与受保护目录区分）；
词包弹框/速度卡排版/项目累计 tooltip（v329）/MCP host 显式报错等 UI 与容错批）与 v1.5.16 增量（2026-11-11 复核：**宿主凭据 enc:v2 双信封适配**（PR #289 四轮复审——宿主 3.18.0 起
登录凭据的加密密钥存 OS 凭据库，插件经**宿主自带** @napi-rs/keyring 模块在进程内只读（不调
外部命令、不写凭据库条目），或取宿主 managed secret（`ZCODE_CREDENTIAL_SECRET`/`_FILE`、
凭据同目录 `credential-secret`）；未知 `enc:*` 代际与任何密文形态一律拒绝、绝不把密文当
token 外发；失败冷却+失配限频+按目录负缓存防风暴——属已披露「解密宿主凭据查额度」缺省开
链条的代际适配，解密结果仍只发各厂商官方域）；**3.18.0 适配批**（engine-patch 登记表新条目
+旧条目锚点显式字面量化（防滚动 ANCHOR 时旧条目静默继承新锚点，测试锁表守护）、
renderer_bridge HOST_TARGETS 新条目（表外 fail-closed 不变）、overlay v330：loading 行
选择器双兼容（旧结构优先）+多 loading 行打字基准改挂行自身属性修互踩+label 未命中不再隐藏
宿主耗时格）；**Windows 可见监控存活**（PR #292：显式安装链内 breakaway 被拒改走 WMI
静默监控，既有 WMI 机制与 `ZUSAGE_MONITOR_NO_WMI` 逃生口不变）；**拉取模型套餐源 pending
重问**（v2 密钥异步未热时 400ms 重问一次、仍无则提示凭据暂不可用，绝不落「单供应商兜底」
误投别家；planTokenOf 补密文守卫）结论相同：
**无新增外发端点**（改名探测复用 api.github.com 与 github.com 更新域；model-pull 探测
发往用户自己配置的供应商域）、无新自动行为越过分叉红线（WorkBuddy 全链在 ZCode 构建里
惰性；「按库存在性探测」上游自己也做成显式 opt-in）。要点：

**v1.5.17~v1.5.18 增量（2026-11-12 复核，55 提交）**：①**macOS pending zip 预注入整体
废除**（v339，issue #298 定案：预注入改写 zip 改变文件大小，Squirrel 按官方 Content-Length
经 MacUpdater 代理拉流即截断 → 更新静默失败回旧版；反转为按账本清理自愈 `undo_zip`——
只删本插件旧版改写过的坏包、无记录 zip 绝不碰、恒开；分叉立场=采纳，理由见改造表 #10）；
②**团队套餐 quota 源**（GLM Coding Plan team，配方转写自 magpie MIT）：读本地
setting.json 供应商族选择 + enc:v2 业务 token 解密（复用既有密钥分发器，本地读），额度
查询发往 bigmodel.cn / api.z.ai——与既有 quota 查询同性质，用户显式配置 team 源才触发，
非默认开；③**宿主 3.18.1 适配**：渲染桥 HOST_TARGETS 与引擎补丁 ENGINE_TARGETS 各加
3.18.1 锚点条目（纯登记，分叉 `auto_compact_patch === true` 门控不变）；④**工作流支持**
（v332-343：sess_dwf 子代理归类、dwf_actor 显示名、run 卡 chip、后台智能体状态同步）与
**全部项目聚合**（v331 `_all_projects_usage`，挂 `_cached_project` 水位缓存）、#294 陈旧
dataBaseDir 两库仲裁、#307 store 缓存承诺、#309 心跳免深拷贝、#314 逐问速率 db_path 覆盖、
#321 诊断计数、#341 子代理回调修复——全部纯本地读/渲染修复。结论：
**无新增默认开行为面、无新外发端点**（团队套餐端点属用户显式配置的查询域），
改造表维持 12 项（第 10 项语义随上游 v339 重写）。

**v1.5.21 增量（2026-11-19 复核，74 提交，重点审计 b917e45 手机远控中继）**：①**手机远控
中继与统一桌面状态栏**（b917e45 + 后续 review 批）——上版预告的头号审计项，逐层复核结论
**设计合格**：(a) asar 主 bundle 指纹锚点双注入（mobile_relay_patch.py：stash 捕获宿主
`relayProtocol` 合法 send 入口 + `onRawTransportPayload` 包装分流 `zuUp` 帧）——机制镜像
renderer_bridge 既有机器（剥尾缀 SHA256 校验/表外严格推导/integrity 重算/原子替换），补丁
无人消费时零数据流；(b) 下行 `numericProjection` 纯数值投影，模型/工具名假名化
（Model N/Tool N）、sid→agent-N、speed_segs 截 20，不转发标题/路径/正文；(c) 上行仅
`zuCfg` 显示偏好（gen 单调幂等），**无命令执行面**；(d) 严格 opt-in：`mobile_relay.enabled`
仅对象内显式布尔 true，disable 边沿丢弃队列与代际；(e) 目标信任链：唯一活跃桥 +
trustedSender + 随机 binding 每次发送前复验（MOBILE_VERIFY_JS 再执行）；(f) 热修层
`acceptUplink` 包裹 acceptPayload 与 asar 层双保险，关闭期帧被消费但不应用不排队。
分叉处置：hook 路径不自动装 stash（ensure_mobile_relay_stash 只随 /install-overlay 显式链）；
卸载增移除 stash（remove_mobile_relay_stash + 引擎补丁还原并列）；油猴脚本 URL 重定向
本仓 `clean` 分支 raw（协议代际与分叉桌面端配套）。②**应用内重启交接**（issue #372：
pending asar 改 quit-only + install_monitor 按请求文件拉起）——提权监控**裸启动**推导 exe、
argv 全弃（注释明言防 --inspect-brk 提权链），任何校验不过删请求不拉起；③**#375 架构减负**
（model-puller/quota/overlay/mobile 分片化 + build_puller/build_quota 构建门禁 + db_path 三端
同源归一 + 防返工契约门禁）——纯重构，产物逐字节一致（model-puller/quota-client 与上游
diff 为空）；④R4 Coder 额度源 + 宿主 3.18+ 新式登录态键回退（enc:v2 解密链，凭据仅内存）；
⑤速度 Tooltip v384~v400 批（overlay 内部，无新权限面）；⑥ZCode 3.19.0 引擎指纹登记
（Hue/xZo，3.18.2 降级锚点显式保留）。结论：**除①新增的可选中继通道（缺省关、数值投影、
偏好上行）外，无新外发端点、无新注入/自动安装面**；改造表维持 12 项（mobile stash 归并
#「仅显式链修改客户端文件」语义，不另立行）。

**v1.5.20 增量（2026-11-16 复核，72 提交）**：①**sysmon 系统监控**（v356~369：主进程
采样器 sysmon-client.cjs + 状态条格 + Tooltip 图标化 + 设置页重构）——本地读（性能计数器/
WMI），按窗订阅采样（无订阅零开销），无外发；②**增强历史默认开启落盘**（v363：`saveHistory`
无键即落盘 `enhance-history.json`，仅显式 false 仅内存）——本机文件、无外发，功能默认值
跟随上游（同 answer_rate_line 先例）；③**v375/v376 模型明细「平均速度」列 + 统计行增强**——
`_turn_rate` 增 per_model、`_scope_models_cost` 挂列、todaydetail 合并 tps 单键（todayrate 键
退役）；④Windows mkstemp 受保护目录快错批 + install/upgrade review 修复批；⑤浮层长文本
布局防护、额度重置卡提速（v361）、排序卡复审等 UI 批。注意：**手机远控中继（b917e45）与
v375 速度列的 mobile 部分在 v1.5.20 tag 之后**（归下版）。结论：**无新外发端点、无新注入/
自动安装面**，改造表维持 12 项。v375 per_model 三层分解与 v305 SQL 架构融合（_turn_rate_sql
增 per_model 分组下推、sub 区追加 (sid,模型) 分组 SQL、_sub_costs_batch 挂列、today 行集
就地累加）。

**v1.5.19 增量（2026-11-13 复核，16 提交）**：①**GitHub→官方 GitCode 镜像自动回退**
（issue #310：github.com 不可达/限流时检查与下载回退 `tanranran/zcode-token-usage-statusbar`
官方镜像）——**上游自带 fork 保护门**：检查与下载两处都限定「注册仓库 ==
官方上游仓库（GITHUB_UPSTREAM_REPOSITORY）才镜像」，diff 注释明言「fork 渠道不静默换装
官方字节」；本机市场注册 neoblackxt 不匹配 → 不触发镜像、如实报错，红线安全，无需分叉化；
②**大库单核满载 P0 修复**（上游与分叉 v305 同题竞速）：泵慢帧冷却（inject-main 占空比
封顶 ~50%，对所有帧生效无门槛）+ 会话级聚合缓存 `_cached_session`（规则 13）+
`_sub_agent_tasks_hot` 3s 节流（规则 15）+ `_provider_fallback` 水位缓存——**与 v305 增量
基座正交叠加**（分叉融合：`avg_tps` 缓存内改走 `_turn_rate_sql` SQL 下推；hot 节流的缓存
结构下标适配 v305 六元组；冷却机制与 v305 帧成本下降互补）；③宿主 3.18.2 适配（引擎补丁
与渲染桥锚点登记，纯登记）；④overlay v342~v345（联系我二维码弹窗、增强提示词按钮 ✦、
统计行令牌宽限三连修 #327、turn-text 诊断 #321）纯 UI/渲染。结论：**无新默认开行为面**；
镜像回退端点仅官方渠道注册者可达（分叉渠道被上游门控显式排除）。

- **网络出口全量枚举，无陌生主机**：GitHub/GitCode（更新渠道，含资产 CDN：
  release-assets/objects.githubusercontent.com、file-cdn.gitcode.com、api.gitcode.com）+
  各模型厂商官方端点（bigmodel/z.ai/zcode.z.ai/minimax/moonshot-kimi/deepseek/
  siliconflow/openrouter/anthropic/cline/opencode/commandcode/小米 MiMo/火山方舟，
  及 www.minimaxi.com、www.minimax.io、open.volcengineapi.com、cloud.siliconflow.cn、
  models.dev）+ **v1.5.10 新增费用同步源**（`models.dev/api.json` 牌价、
  `open.er-api.com/v6/latest/USD` 汇率主源、`api.exchangerate.fun` 兜底；
  全部 GET 公共数据、不带任何凭据，且 clean 分叉缺省关）。无遥测/分析端点。
- **凭据只发各自厂商域名**：16+ 个额度适配器逐家核对，无一例外；bigmodel/z.ai 家族
  key 有官方域校验（绝不发第三方中转）；自定义 baseUrl 强制 https（例外仅 localhost）
  + 域名白名单；API Key 只落 `quota-secrets.json`（0600、原子写），不进日志/诊断/面板。
- **除额度查询外零外发**：无遥测、无崩溃上报；会话内容、提示词、文件路径从不进入任何请求。
- **更新包完整性**：SHA256+size 校验先于一切使用（下载时、解包时、安装后核对官方安装记录，
  三层）；下载的字节本身从不被执行；渠道身份钉死在宿主已注册市场（github.com|gitcode.com 域
  白名单+重定向逐跳复验），不可被远端切换。
- **客户端修改是外科手术式**：app.asar 内主进程入口文件尾部追加 1 行 dynamic import；
  v1.5.11 的 macOS pending zip 预注入同纪律（zip 内 asar 条目唯一匹配才动、原子替换、
  stat 锚点复核、update-info.json 绝不改动、失败保留原包），但 clean 分叉缺省关；
  WMI 拉起只用于本插件自己的收尾监控进程（父进程 WmiPrvSE、本地、`ZUSAGE_MONITOR_NO_WMI` 可禁），非逃逸手段；
  v1.5.12 的 model-puller 自建规则只写本地 provider 配置文件（⚙「拉取模型」显式动作、
  结构缺口 fail-closed），macOS Helper 只换本插件检查更新的 CLI 启动路径；
  渲染桥按客户端版本 SHA256 指纹表门控（表外 fail-closed 拒绝）；引擎补丁按引擎整文件
  SHA256 白名单+锚点唯一性校验（不匹配即拒绝写盘）；v1.5.13 的 CDP 9229 调试口属
  宿主运行时行为（仅回环监听、不改文件），但为同机进程可读控窗口的控制通道——
  clean 分叉缺省关（改造表 #12），显式开启者自担该调试面。
- **无持久化、无提权**：无计划任务/注册表/登录项/服务（旧 schtasks 方案已废弃删除；上游 v1.5.32 的系统级自愈监听在分叉不登记，独立安装器也只有显式 `--watch` 才登记，见改造表 #18）；
  从不自我提权，仅打印指引；收尾监控是普通进程（单实例锁、最长存活 1 天）。
- **无混淆、无后门**：`inject-main.cjs` 的 `new Function(src)` 仅对本地 overlay.js/
  turn-stats.js 做语法校验（只编译不执行）；渲染层→主进程动作全白名单；远程内容（更新日志
  正文、模型 id、额度货币串）进入 DOM 前全部转义，禁脚本禁远程图片。
- **需知情的边界行为**（非恶意，保留并披露）：
  - Anthropic 额度适配器可跨应用读 `~/.claude/.credentials.json`（默认关，⚙ 显式开启才读）；
  - `zusage.py` 远端用量功能经用户自己的 ssh/wsl/docker exec 通道在远端跑查询脚本；
  - 解密宿主 OAuth 凭据用宿主同款密钥派生（`ZCODE_CREDENTIAL_SECRET` 或机器指纹回退串），
    凭据仅驻内存；
  - 诊断文件 `diag-N.json` 含会话 id 摘要（本地，`diag:false` 可关），显式排除凭据类键。

## 四、测试状态（Windows 本机；各版数字按时间留档）

- **v1.5.39 发布前的全量（2027-01-01）**：`python -B scripts/check_all.py --full --fresh`（真浏览器夹具用 Chrome Dev）对着版本推进提交跑——语法 31 项、构建与副本一致性 9 项、油猴脚本构建 1 项全过；Python 4680 例 0 失败（133 项按环境跳过，10 分 17 秒）；Node 9707 例（4 分 51 秒）只红 1 条，是已记录的本机环境红（`extension-view-market-geometry` 的 `[V4-BR-PAGES]`），分叉引入的新红 0；证据日志里 `Chromium/Chrome not available` 计数 0、`[pill-theme-fixture] browser:` 24 行且全部指向 Chrome Dev；两个真机几何套件因本机调试口在听被摘掉。同一份代码在版本号落库之前另跑过两遍（当天凌晨，先对修复提交、再对随后的两条跨年用例修正）：第一遍红 3 条——除那条环境红外，`enhance-context-security` 的 C17 与 `overlay-quota-detail-dialog` 的「记录页时间格」各红 1 条，两条都是夹具日期写死 2026、被测代码按「现在」算 30 天保留窗口 / 省略年份，跨年才炸（基线导出树上同红），已改成不依赖日历；第二遍红 2 条——环境红加 `overlay-quota-model-usage-browser`「themes & dpr & narrow & en/long」一例超时 5 分钟，同一份代码第一遍通过、单独复跑 3 遍 12 / 12 全过，属并行负载下的偶发超时。本版只改热文件（`overlay.js`）：状态行外容器随行高撑起（v825，折到第二行的胶囊不再被输入卡盖住，没有原生胶囊时独占一行的药丸同理）；新增用例 6 条（位置 VM 契约 5、拆分真浏览器 1），两个真浏览器夹具的行外容器改成宿主 4.2.3 的规则（定高加纵向裁剪）并加容器覆盖断言，变异自检（撤掉同步）VM 5 条与真浏览器 9 处全部变红；真机（ZCode 4.2.3，把工作树构建注入页面内存）：容器 48 → 88、输入区 154 → 194、输入卡不动、第二行与齿轮的命中由输入卡变为自身。升级链 14 个（本仓 v1.5.21 起每个正式 Release）全过；发布包的分叉原则核对通过；主题资产核对一致（主题源码未变，没有重发）
- **v1.5.38 发布前的全量（2026-12-22）**：`python -B scripts/check_all.py --full --fresh`（真浏览器夹具用 Chrome Dev）对着版本推进提交跑过两遍——语法 31 项、构建与副本一致性 9 项、油猴脚本构建 1 项全过；Python 两遍都是 4680 例 0 失败（133 项按环境跳过）；Node 两遍都是 9701 例，第二遍（10 分 37 秒）只红 1 条，是已记录的本机环境红（`extension-view-market-geometry` 的 `[V4-BR-PAGES]`），第一遍（10 分 52 秒）另红 1 条——`extension-assets` 的「通知去抖：30ms 内的多次状态变化合并为一次 view.notify」，该用例、它的夹具与被测模块 `extension-assets.cjs` 本版逐字节未动；机制是撤销请求先起 30 毫秒的去抖定时器、重绑要等后台进程启动后才再通知，全量满载（8 路 Node 加 6 片 Python）下两步间隔一旦超过 30 毫秒就通知两次；单独复跑 11 遍、8 路并发加压 40 遍（每遍 59 例）全绿，第二遍全量里也通过，属并行负载下的时序偶发，分叉引入的新红 0；证据日志里 `Chromium/Chrome not available` 计数 0、`[pill-theme-fixture] browser:` 各 24 行且全部指向 Chrome Dev；两个真机几何套件因本机调试口在听被摘掉。本版新增自动用卡的「临期保底」设置项（引擎判定、兜底前提频、视图下发、主进程白名单与健康检查、设置面板、说明文案六处同源）与重置卡徽标的 3 分钟呼吸闪烁阈值：新增用例 11 条（引擎 5、设置面板 3、白名单 2、图例与徽标行为锁 1），变异自检 26 处全部变红；升级链 13 个（本仓 v1.5.21 起每个正式 Release）全过；发布包的分叉原则核对通过；主题资产核对一致（主题源码未变，没有重发）
- **v1.5.37 发布前的全量（2026-12-20）**：`python -B scripts/check_all.py --full --fresh`（真浏览器夹具用 Chrome Dev）对着主题下载源改指本仓、版本号 1.5.37 的提交跑——语法 31 项、构建与副本一致性 9 项、油猴脚本构建 1 项全过；Python 4677 例 0 失败（133 项按环境跳过）；Node 9690 例红 1 条，是已记录的本机环境红（`extension-view-market-geometry` 的 `[V4-BR-PAGES]`），分叉引入的新红 0；两个真机几何套件因本机调试口在听被摘掉。本轮新增 `tests/test_release_theme_assets.py` 26 例（变异自检 9 处全部变红）、发布包核对的变异用例两条、发布技能条文加锁一条；升级链 12 个（本仓 v1.5.21 起每个正式 Release）全过；发布包的分叉原则核对（含「主题下载源指向本分叉」）通过；用真实的上游清单（序号 501）做本地模拟，分叉清单（序号 100000）被接受。真正的主题资产上传属于对外动作、另行授权后执行，上传与回读这一段只在 gh 替身上验过。此后 rebase 驱动改了一处——两份插件清单里只剩 version 行的冲突块取分叉版本号（`tests/test_fork_rebase.py` 加两例，变异自检两处都变红）——冲突方案缓存按重做后的提交历史对着上一个上游基点重记（3 个人工停点、4 个新条目，125 → 129 条），对着当时的最终历史又跑了一遍全量：Python 4679 例 0 失败（多出的两例是上面那两条锁），Node 9690 例仍只红那一条环境红，10 分 53 秒；同一条演练命令再跑一遍验收，零人工停点。此后发布主题资产时发现 `check` 命令少了结论行（退出码是对的），补上并加一条用例（变异自检变红），这一处只补跑了定向测试
- **v1.5.36 跟进后的全量（2026-12-20）**：`python -B scripts/check_all.py --full --fresh`（真浏览器夹具用 Chrome Dev）对着跟进后的树跑过四遍——语法 31 项、构建与副本一致性 9 项、油猴脚本构建 1 项全过；Python 4650 项 0 失败（133 项按环境跳过）；Node 前三遍 9689 项、第四遍 9690 项（多的一条是第 ⑤ 条的加锁用例），除下一条那条环境红（`extension-view-market-geometry` 的 `[V4-BR-PAGES]`）外，红过的逐条定责见下；分叉引入的新红 0；证据日志里 `Chromium/Chrome not available` 计数 0、`[pill-theme-fixture] browser:` 24 行且全部指向 Chrome Dev；两个真机几何套件因本机调试口在听被摘掉。第四遍对着定稿前的树跑，之后只改了本条记录。过程中另有六类红灯的定责与处置：①上游 v1.5.35 起构建产物在构建期去注释，分叉发布包核对的「昼夜摆件默认关」一项按带注释的片段找而误报——改为只认代码；②上游新增的发布集成测试（真 git 仓库、真转换裁判）在 Windows 上有三处跑不起来——对抗测试夹具缺分叉的清单仓库段重写、清单被文本模式写成 CRLF、夹具清空环境变量时丢了 `SYSTEMROOT` 让 Node 启动即崩——三处都在夹具里修好，不改被测代码；③分叉自己的设置面板结构守卫把分区数写死成 15，上游新增「主题」分区后是 16；④代际标签与上游相撞，重编为 v817–v822；⑤真渲染用例时过时不过：两份视觉验收脚本（`scripts/ui_visual_accept.cjs`、`scripts/aqe_design_accept.cjs`）按进程号在 9400~9799 里挑调试口，而本机 9475~9774 被系统保留（Hyper-V / WSL 的动态预留，`netsh interface ipv4 show excludedportrange protocol=tcp` 可查），进程号落进去（约四分之三的概率）时 Chrome 开不了调试口——直接验证：端口 9500 / 9600 / 9700 / 9780 等 21 秒都连不上，9450 与交给系统分配的 0 都 0.3 秒连上。修法：两份脚本改为 `--remote-debugging-port=0` 再读 profile 里的 `DevToolsActivePort`（与真浏览器夹具同一做法），`tests/ui-visual-diff.test.cjs` 加锁；修后该文件连跑 5 遍全过。⑥`overlay-hud-browser` 的「汇总气泡」一例在第四遍里超时 240 秒（那一遍恰与真机试用同时进行）：前三遍都过，单独复跑该文件 21 / 21 通过，属并行负载下的偶发超时，卡在哪一步没有定位。真机试用（ZCode 窗口可见时把工作树构建注入页面内存，跑完还原偏好并重注入已安装的浮层）：13 项全过——拆分形态挂得上（3 个胶囊壳）、每个非速度格带宽度保持、改窄一格原生胶囊左缘位移 0（三格）、条上 click 监听器稳定为 2（齿轮委托与「···」子面板委托各登记一次）、⚙ 面板 16 个分区全在滚动区内且有「主题」分区、面板能用自己的按钮关闭、退到输入框下方时壳与宽度保持摘净、切回并入恢复拆分、偏好与备份逐项一致、控制台 0 条报错；「主题零网络」在真机上没验到（主题下载在主进程，注入只换了页面里的浮层），以读代码与上游用例为准
- **v1.5.36 发布前的全量（2026-12-17）**：`python -B scripts/check_all.py --full --fresh`（真浏览器夹具用 Chrome Dev）对着版本推进提交跑——语法 26 项、构建与副本一致性 7 项、油猴脚本构建 1 项全过；Python 4348 项 0 失败（128 项按环境跳过）；Node 8948 项 1 红，与下一条是同一条环境红（`extension-view-market-geometry` 的 `[V4-BR-PAGES]`），分叉引入的新红 0；证据日志里 `Chromium/Chrome not available` 计数 0、`[pill-theme-fixture] browser:` 24 行且全部指向 Chrome Dev；两个真机几何套件因本机调试口在听被摘掉，真机这一层由两轮对照覆盖（把一格文字改窄：未修复的构建原生胶囊左缘移 3.89px，本版 0px）。本版只改热文件（`overlay.js`）；升级链 11 个（v1.5.21 起本仓每个正式 Release）全部通过，发布包的分叉原则核对通过
- **v1.5.34 跟进后的全量（2026-12-17）**：`python -B scripts/check_all.py --full --fresh`（真浏览器夹具用 Chrome Dev）——语法 26 项、构建与副本一致性 7 项、油猴脚本构建 1 项全过；Python 4348 项 0 失败（128 项按环境跳过）；Node 8946 项 1 红，与纯净上游 v1.5.34 导出同红（`extension-view-market-geometry` 的 `[V4-BR-PAGES]`「量尺没抓到故意注入的缺陷 flatTools」：上游基点导出树上同一文件 2 过 1 红、同一断言，属本机字体与渲染环境差异），分叉引入的新红 0；两个真机几何套件因本机调试口在听被摘掉（未加 `--allow-live`），真机这一层改由两轮真机试用覆盖（缺省并入、拆分与排序卡摆位、齿轮摆位、窄窗折叠与放宽回展；两轮之后剩下的唯一失败项「单胶囊折叠后放宽不回展」已修并在真机复核）。证据日志里 `Chromium/Chrome not available` 计数 0、`[pill-theme-fixture] browser:` 24 行且全部指向 Chrome Dev。过程中另有三类红灯的定责与处置：①`overlay-bridge` ⑦b 是上游按「建议功能缺省开」写的用例撞上分叉缺省关（上游基点 82 例全过、分叉红、分叉从未改过该文件）——补一步显式开启并新增 ⑦c 钉分叉缺省；②真浏览器夹具族有 3 条红是夹具连浏览器调试通道时握手在打开前被拒（用例以 `cause: ErrorEvent` 失败、错误是不带文字的 `TypeError`，单独重跑恒过；五遍全量里 3 次，落在 3 个文件；加压复现 200 次启动里 1 次）——夹具改为重新取页面目标再连（最多 3 次，每次经 stderr 报一行）并给失败说明带上细节，`tests/pill-fixture-cdp-retry.test.cjs` 加锁；③夹具与视觉验收工具曾静默落到安装路径上的正式版 Chrome，此前几遍全量里 `aqe-design-accept` 的 VIS 真渲染用例因此跑在正式版上（改造表 #20）——七处启动浏览器的地方改为只认 `ZUSAGE_TEST_CHROME`，加锁见下，此后各遍证据日志里的浏览器路径行全部指向 Chrome Dev。本轮分叉适配：①上游「输入框药丸布局」连同其分片、审计文档与测试（`00-ui-d-composer-status.js`、`docs/issue-903-audit.md`、`overlay-composer-status.test.cjs`）整体不采用，分叉自己的胶囊布局契约（`overlay-pill-position`、`overlay-pill-split` 与两个浏览器夹具）按「缺省并入、行级折叠、原生胶囊显隐、自愈贴回」重写，回展判据的回归用例把分隔线外边距清零复刻真机处境；②`test_zusage_doctor` 自愈监听相关用例按分叉契约改写（体检行按分叉事实陈述，不承诺自动补注册）；③新增 `tests/test_install_watch_default.py` 5 例（独立安装器缺省不登记、显式 `--watch` 才登记、`--no-watch` 优先、隔离环境恒不登记、帮助两语写明）；④宠物相关测试随 #17 重做同步（不再断言旧的本地存储键）；⑤`overlay-bridge` ⑦b/⑦c（见上）；⑥`overlay-status-rotator` 新增一例，把分叉开关提示里的查新天数和上游常量锁在一起；⑦新增 `tests/pill-fixture-browser-pick.test.cjs` 3 例与 `tests/pill-fixture-cdp-retry.test.cjs` 7 例，`tests/ui-visual-diff.test.cjs` 的 `defaultChrome` 用例补两条；⑧`test_fork_rebase` 守卫扩到 15 项（安装器显式 `--watch`、体检自愈监听行、测试夹具与视觉验收只认显式指定的浏览器）并新增二进制文件的体检用例，发布包核对加两项守卫与变异用例。
- **v1.5.31 跟进后的全量（2026-12-03）**：`python -B scripts/check_all.py`——语法 9 项、构建与副本一致性 9 项、油猴脚本构建 1 项全过；Python 2200 项 0 失败（72 项按环境跳过）；Node 5225 项 3 红，全部与纯净上游 v1.5.31 导出同红（`fastfetch-e2e` A05 的 Windows 临时目录长度断言、`overlay-pill-theme` 真机 Chrome 宽度探针两例；另 `overlay-resmon-tooltip` 的「状态呈现」一例属抖动，红过一次、复跑绿），分叉引入的新红 0。本轮分叉适配：①上游 `AsarReadOnlyCacheTests` 7 例按分叉契约重写（hook 不写不清归档缓存、不补桥不接自愈、未注入不自动安装；缓存的键维度 / TTL / 篡改 / 重试原语 / CLI 清理改为手工落种后测机制）；②`test_hooks_startup_perf` 的真子进程用例把「注入速率背景行」反转为「`additionalContext` 恒空」；③`inject-fastfetch` 的整文件 vm 沙箱补 https/net/tls 直通（分叉更新器代理层，同既有先例）；④`overlay-status-rotator` 的扩展词包 boot gate 改为「未 opt-in 不发请求、`extraFetch:true` 才拉」并新增 opt-in 开关用例；⑤`overlay-prompt-suggester` 的缺省断言翻转；⑥`overlay-settings` 的宠物指南链接期望改分叉地址；⑦`overlay-resmon-fastfetch` 的焦点保持夹具显式 `{ enabled: true }`；⑧`overlay-bridge`「rAF 不可用时同步刷新」暴露上游一处潜在 bug（`dispose` 里的 `cancelAnimationFrame(frame)` 不设防，上游只是被资源中心缺省开时的 dispose 包装链吞掉），分叉在 12 分片加了同款守卫；⑨新增 `tests/test_fork_rebase.py` 23 例（rebase 驱动与冲突方案缓存的契约，含合成仓库端到端）。
- **v1.5.29 跟进后的全量（2026-12-01）**：`python -B scripts/check_all.py`——语法 7 项、构建与副本一致性 8 项（上游 v1.5.29 新增 `ui_lab_build.py --check`）、油猴脚本构建 1 项全过；Python 1866 项 0 失败（63 项按环境跳过）；Node 4335 项 13 红：既有环境红（真机 Chrome 宽度探针族）加上游 v1.5.29 新增的提示词增强上下文用例 10 红（`tests/enhance-context-security.test.cjs` 9 例 + `tests/inject-enhance-context.test.cjs` 1 例；pristine 上游 v1.5.29 导出同红，双侧一致，属上游测试在 Windows 的环境性失败；本机基线 `.git/node_fork_final.txt` 记 14 条），分叉引入的新红 0。本轮分叉适配：上游两个新夹具（insights-entry 动作的整文件 vm 沙箱、issue #548 的 installActive 用例）按既有先例补 https/net/tls 直通与显式 `plugin_auto_update: true`；UI Lab 帧 worker 在 Windows 上缺 `USERPROFILE` 起不来，分叉补一行并随分叉 overlay 指纹重新生成 `docs/ui/ui-lab.html`。
- **v1.5.27 跟进后的全量（2026-11-30）**：`python -B scripts/check_all.py` 一遍跑完——语法 7 项、构建与副本一致性 6 项、油猴脚本构建 1 项全过；Python 1781 项 0 失败（59 项按环境跳过）；Node 3800 项只剩 2 条既有环境红（真机 Chrome 无头夹具族的宽度探针两条，自 v1.5.24 基线起就红，与改动无关），新红 0。分叉本轮新增/改写的契约：资源中心默认关（注册表 + 整源启动链）、随包文档不得指向上游包或渠道、安装文案不得出现上游/GitCode 地址、`/zusage-doctor` 不承诺自动安装。顺带修掉一处分叉自己的测试缺口：上游 v1.5.22 新增的两个千问额度源沙箱没有给分叉 `inject-main.cjs` 顶层的 `https`/`net`/`tls` 依赖放行，从那时起一直红着、被当成环境红记在基线里。
- **v1.5.21 零回归证明**：Python 全量 fork 1283 项 2 失败 vs pristine v1.5.21 对照 1235 项
  10 失败——fork 失败集（memory_db、WMI spawn）为对照失败集的**真子集**，fork-only 空。
  Node 全量 fork 2344 项 97 失败 vs 对照 2342 项 97 失败，**失败清单名单级一致**
  （fork-only 唯一一项 `multiple real holder processes` 多进程文件锁竞态为双侧瞬态，
  双侧单文件重跑 19/19 绿）；全部为上游测试在 Windows 的既有环境性失败（git CLI/
  POSIX/WMI/路径分隔符等）。分叉**零回归**。
- **v1.5.21 新增分叉测试适配**（全部按改造表既有先例）：mobile_relay_install 4 用例
  （hook 不自动装 stash/不写重启标记/兼容说明不进上下文，显式链用例保留上游形态）、
  bridge_pending 4 用例（hook 不补桥——桥结果不进 hook 语义；真实 pending 链改由
  ensure_renderer_bridge 显式入口驱动、生命周期断言全保留）、restart_notice/mobile 标记
  1 用例（context 恒空串）、plugin_runtime 2 用例（notice_context 恒空 + vm 沙箱补
  https/net/tls require）、mobile_userscript_build 3 用例（URL 期望从构建常量推导）、
  mobile-userscript Node 2 用例 + overlay-settings ISSUES_URL（fork raw 地址）、
  inject-mobile-bridge/git-status/git-multi/remote-recovery/plugin-loader 共 8 处 vm
  harness 补 https/net/tls 直通与 process.env（fork 更新器代理层的测试适配面）。
  另补一处历史缺口：test_bridge_pending 曾在早期 rebase 整文件取侧丢掉上游 #360
  bounded_mkstemp 用例，本版恢复为上游 v1.5.21 原版（分叉 renderer_bridge 与上游零差异）。

- **Python 全量**：1071 项中 1 失败（v1.5.19 基线；上游 v1.5.19 新增 17 用例：hot 节流/会话缓存/镜像回退等）。上游 v1.5.17/18 新增 96 用例：全部项目聚合、workflow 会话、token_rate db 覆盖、两库仲裁等）。唯一失败 `test_memory_db_no_cache_file_db_cached_with_ttl` 为上游新测试自身的 Windows 缺陷（临时目录内连接未关致 cleanup WinError 32，pristine 上游对照同样失败，双侧对称非分叉回归）。上游新断言「背景行注入文案」的 2 用例（token_rate_db_override）按分叉契约翻转为「恒不注入」（改造表 #5 纪律）。历史：v1.5.10 时 714 → v1.5.11 752 → v1.5.12 776 → v1.5.13/14 839 → v1.5.15 953 → v1.5.16 958 → v1.5.18 1054 → v1.5.19 1071。v305 新增 `tests/test_incremental_perf.py` 17 项（v305 增量维护等价性：`_turn_rate_sql`≡`_turn_rate` 行形态全覆盖、速度轮表/今日行集/scan 增量若干轮（含运行中行翻转）后与全量重建一致、part 增量扫描含回执 UPDATE 与旧库无 time_updated 降级、项目范围探测放行/重算、代次账本只补差额/断代自愈/rowid 收缩自愈/内存库恒全量）。历史：v1.5.10 时 714 → v1.5.11 752 → v1.5.12 776 → v1.5.13/14 839 → v1.5.15 953 → v1.5.16 958。原版 v1.5.16 对照 935 中 9F（8 项既有 Windows 环境性 + 1 项双侧对称 WMI 负载竞态，单测重跑 3/3 绿，非分叉回归）。
- **Node 全量**：分叉 1810 项 101 失败 vs pristine 上游 v1.5.19 对照 1809 项 101 失败，**失败清单逐字一致**（fork-only = ctl-only = 空集；分叉多 1 项为契约用例且通过），全部为上游测试在 Windows 的既有环境性失败。分叉**零回归**。分叉新增契约测试全绿：CDP 守卫 6 用例（缺省关矩阵）、引擎补丁源码契约、通道 compat 预判 2 用例、upgrade compat 4 用例重写、背景行恒不注入 2 用例（v1.5.18 翻转）。
- **v305 实机等价验证**（6.7GB 活库）：`_turn_rate_sql` 与 Python 版在 4 个范围（昨日窗/主轮窗/全库 session_%/全库 sess_% 48,592 行）逐值相等；整帧对照做新旧双向（旧先跑/新先跑）：**结构性差异 0**，数值差异全部与「跑序之间落 1 行新请求」的漂移方向吻合（后跑侧恒大），合成冻结库由 `test_incremental_perf` 锁定字节级一致。
- **本机跑 updater 系测试的前置条件**：`python3` 必须是真实解释器。Windows 的 Microsoft Store `python3` 执行别名存根会导致跨进程锁永不就绪 → 批量失败与挂起（此前以在 miniforge env 目录复制 `python3.exe` 解决，删除该文件即回滚）。
- 分叉侧所有与"默认值/注入语义"相关的测试已翻转为新契约，auto 流程用例一律显式 `plugin_auto_update: true` / `pending_zip_patch: true` 前提（被测行为不变，只显式化原来隐式依赖的默认开）。教训沉淀：**文档类改动也要跑相关契约测试**——v1.5.10 的 f672dcc 改了 install-overlay.md 却未跑 `test_restart_notice`，漏掉一处 assertIn 横幅断言，v1.5.11 全量跑才暴露（本次已反转补齐）。

## 五、v305 大库 serve 增量维护（2026-11-12，版本号保持 1.5.16）——**已退役**

> **2026-11-30（v1.5.27 跟进）退役**：上游自带的增量引擎 `_IncrState`（v1.5.26 引入、v1.5.27 扩展）覆盖了同一问题，
> 分叉改为直接采纳上游实现，只保留一处补丁——上游 `sync()` 的失效清单不含 UPDATE，请求完成把 running 行改成
> completed 时 rowid / 行数 / 锚点都不变，生成期间刷新过的那一轮要等 5 分钟重建周期才进各数据面；分叉在其合并
> 探针里并入「翻转窗口内已终态行数」一个标量，变化即走既有重建路径。v305 的状态机与 `_turn_rate_sql` SQL 下推
> 一并删除；`zusage.py` 相对上游只剩一处自有改动（`_IncrState` 的翻转检测，见 AGENTS.md §6；项目级缓存探测随上游的按项目修订号让位）。本节以下内容保留作历史记录。（后续：翻转检测已退役——宿主引擎对 model_usage 只做完成时一次性写入、不产生 UPDATE 形态，`zusage.py` 相对上游归零，见 wikis/宿主model_usage写入行为与PR1131调查.md。）

**问题**：6.7GB 用量库（`part` 正文 4.9GB + `message` 0.77GB）上，`zusage.py serve` 常驻进程活跃期占 60~92% 单核致系统卡顿。归因：单帧快照 2.84s（492 次 SQL、74,832 行过 Python）> 泵最小间隔 1.5s → 连续饱和；上游 1.5.15→1.5.16 对查询链零改动，与版本无关（py-spy/cProfile 实测定位）。

**修复（全部纯本地读路径，stdout 契约字节不变）**：

- **增量基座**（`_mu_advance`/`_mu_take`）：按库身份维护 rowid 水位 + 运行中行监视表 + 代次账本 `[(gen, new, flip)]`。PK 范围扫 `rowid > wm` 只触新行；宿主「先插 running 行、完成时 UPDATE」的翻转经监视行按 rowid 回查当帧捕获；消费方按代次只补差额。兜底：首见/状态超 `_WM_MAX_AGE_MS`/`max(rowid)` 收缩（行删除）/账本断代/任何异常 → 整体重建自愈。陈旧上界与既有水位契约一致（≤20s，specs/perf-lag-reduction.md §8）。
- **四消费方增量化**：`_scan_session_ids`（session_id→max 合并）、今日行集 `_today_rows`（16 列今日元组/均速/模型费用三键共享，行不再整扫）、`_speed_history` 轮表（受影响轮全量重算、未受影响轮对象 ct 等值复用；维护键 `k` 只进保留结构不出帧）、`_sub_agent_tasks`（part 按 `time_updated >=` 水位增量解析，回执 UPDATE 天然覆盖；旧库列漂移退回 v217 全量两列扫描不缓存）。
- **项目范围探测**（`_proj_untouched`）：多项目帧里全局水位过度失效（一处活跃击穿全部项目键）；水位变了先按项目成员集做 `rowid >` 范围探测（毫秒级），无新行命中续用缓存。成员枚举与聚合同源（`_project_member_ids`）。
- **速度口径 SQL 下推**（`_turn_rate_sql`/`_rated_case_sql`）：`_row_gen_ms` 的窗口判定（推理前置/Claude/首块即落章 covers/200ms–1h 有效带）下推为 CASE 表达式库内求和，会话均值/项目分片不再整段捞行过 Python。口径锁定：NULL 首字行计入 unrated 的三值逻辑语义（`coalesce((rated)=1,0)=0`）、covers 参数按文本出现次数计数且先于 WHERE 参数绑定。
- **子代理费用批量化**（`_sub_costs_batch`）：sub.list 每项一条分组查询改一次 IN 分组按 sid 拆分计价；`sub_gen`/`sub_timing` 逐行循环改单条分组 SQL（NULL turn_id 以 max 标记补回 COUNT DISTINCT 语义）。

**实测**（同一 6.7GB 活库）：冷帧 2.8s→2.6s（冷路径含一次性全量构建），**暖帧 2.6s→0.46~0.83s**；等价性见 §四。配套运行侧缓解：用户配置 `activity_min_ms: 8000`（泵活跃期间隔 1.5s→8s，约 5 倍频次削减）。

**正确性边界**（有意为之）：翻转帧可见性以 `_WM_MAX_AGE_MS`（20s）为上界，与 v254 水位缓存的既有陈旧契约一致、不放宽；轮表保留 8000 轮 > 窗口 6000 防正常轮转误逐；账本 32 代，超落后消费方整体重建。

## 六、维护

### 上游更新通知与升级流程

- **通知渠道**：在 GitHub 上游仓库 [ByteRax/zcode-token-usage-statusbar](https://github.com/ByteRax/zcode-token-usage-statusbar) 页面点 **Watch → Releases only**，上游每发正式版会收到 GitHub 通知/邮件。本分叉的插件自身不后台检查更新（自动更新缺省关），也不会产生任何更新提示——这是有意设计；想知道有没有新版，在 ⚙ 面板点「检查更新」（这一下是显式联网，只访问本仓的 GitHub Releases）。
- **本分叉的更新来源只有本仓的 GitHub Release**：⚙「检查更新」经插件自带更新器查 `neoblackxt/zcode-token-usage-statusbar` 的 Releases，下载后做 SHA256 校验。宿主插件管理器读的是本仓的渠道分支 `plugin-releases`（见下）。两者都只会拿到分叉自己的包；分叉不发 GitCode 镜像，也不建议把任何上游官方包的安装口令贴给 ZCode——官方包自带自动安装、上下文注入等本分叉去掉的行为。
- **升级流程**（维护者视角；每个推送动作单独授权，细节与逐项验收见 [发布技能](.zcode/skills/zcode-github-release/SKILL.md)）：

  ```bash
  cd <本仓库检出目录>
  git fetch upstream --tags
  python -B scripts/fork_rebase.py --start <上游 tag vX.Y.Z>   # 自带备份引用 refs/fork-rebase/pre-*；停点按 AGENTS.md §0 处理后 --continue
  python -B scripts/fork_rebase.py --check                    # 新提交无标记 / 意图比对 / 缺省关守卫 / 生成物一致
  python -B scripts/agents_reference_sync.py --source <上游 tag vX.Y.Z>   # 重同步 AGENTS.md 的参考资料镜像（AGENTS.md §0）
  # 版本号是分叉自己的差异：重放时与上游的版本行冲突就取分叉侧，这里再改成两边都没用过的下一个号
  # （已发布过的号不复用）——两份 plugin.json、marketplace.json 的 version / URL、src/mobile/00-meta.js 的 @version，
  # sha256 先置全零；全量测试通过后，镜像、缓存与版本号合成跟进提交；
  # 主题资产先于主插件发布：python -B scripts/release_theme_assets.py check 须输出「一致」（发布技能），然后：
  git push --force-with-lease origin clean           # 单独授权
  git tag -a vX.Y.Z -m "vX.Y.Z：<一句话>" <本仓提交>  # 先删掉 fetch 带来的上游同名 tag，再核实指向
  git push origin vX.Y.Z                             # 单独授权；触发 release CI
  git pull --ff-only origin clean                    # 拿回 CI 追加的 sha256 回填提交
  # 用户侧：⚙ 面板「检查更新」→ 安装 → 按提示完全退出并重开 ZCode
  ```

  CI（`.github/workflows/release.yml`）依次：预检 → `build` → `verify` → 分叉原则核对（对解包后的 ZIP 实物：零注入、
  hook 不自动安装、缺省关守卫、随包文档不指向上游官方包）→ 构建油猴脚本 → `gh release create` →
  推进渠道清单 → 全新克隆验收 → 回填 sha256 到 `clean`。Release 创建之后每一步幂等，推送一律普通快进。

- **分叉提交按主题重组（2026-12-03，维护者要求：合并简化，便于下次冲突解决）**：原 51 个提交（逐版「跟进 + 版本对齐 + 清单 sha256 回填」）重组成 6 个——原则（hooks、守卫、⚙ 文案、契约测试）/ 主进程与更新器（代理链、ack 销账、日志回退门）/ 发版链（CI、分叉原则核对、渠道清单、发布技能）/ 查询库（`zusage.py` 三处自有改动）/ 工具（rebase 驱动与冲突方案缓存）/ 文档（AGENTS.md、参考资料镜像、本文件、README 与用户指南）。每个文件只属于一个提交，下次 rebase 最多在这 6 处停；版本对齐不再单列提交（清单版本行重放时自动跟上游），sha256 回填仍由 CI 追加。中间提交不保证单独全绿（测试引用后面提交才落地的文件），以终态全量为准。
- **分叉提交再次按主题重组（2026-12-20，跟进上游 v1.5.36 之后）**：35 个重放提交加跟进提交归成 8 个——原则（hooks、安装链、八项缺省关守卫、契约测试）/ 主进程与更新器 / 发版链（CI、分叉原则核对、渠道清单、发布技能、发布测试）/ 查询库 / 工具与门禁（rebase 驱动、冲突方案缓存、参考镜像同步、门禁适配、测试浏览器规则）/ 昼夜摆件与像素伙伴缺省 / 药丸位置与胶囊布局（含同片并入的缺省关改动与代际号）/ 文档（AGENTS.md、参考资料镜像、本文件、README 与用户指南、宣传图）。每个路径只属于一个提交，落在同一浮层分片里的不同主题改动随分片归入占大头的那个提交；在临时克隆里从终态树重建，树哈希与重做前相同，重做前的顶端留在备份引用`refs/fork-rebase/pre-redo-*`。版本推进与 sha256 回填不再单列提交（清单的版本行重放时自动跟上游，回填仍由 CI 追加）；已发布版本（v1.5.32~v1.5.36）的 tag 留在旧历史线上，不在新历史里。重组之后冲突方案缓存按新的提交结构重做了一遍（AGENTS.md §0）。中间提交同样不保证单独全绿，以终态全量为准。
- **rebase 驱动与冲突方案缓存（2026-12-03，维护者要求：同一冲突程序化复用，不再二次分析）**：`scripts/fork_rebase.py` + `scripts/fork_rebase_resolutions.json`，用法与取舍见 AGENTS.md §0「rebase 纪律」。缓存键只认分叉侧内容，上游怎么改都命中；会冻结上游内容的解法在上游侧变化时，文档类放行提示复核、代码类停下。想在上游发版前校验缓存，`--rehearse --onto <更旧的上游提交>` 在临时克隆里演练。
- **v1.5.35~v1.5.36 跟进里的分叉决定（2026-12-20）**：①上游「宿主行缺席时自建同位行」不采用，原生状态胶囊行缺失时仍退回输入框下方；②体检「自愈监听」行吸收上游的注册失败留痕——原因照实转述，建议动作按分叉口径；③主题按需下载随上游保留（用户触发、默认主题零网络），下载源改为本分叉仓库——主题资产由本仓的滚动标签托管，先于主插件发布，清单有效期与序号规则见改造表 #21 与发布技能；④构建产物去注释后，核对脚本与测试一律认代码不认注释；⑤代际标签 v795–v800 重编为 v817–v822；⑥已发布过的版本号不复用，下一个分叉版本须高于 v1.5.36；⑦两份视觉验收脚本的调试口改为系统分配（原先按进程号挑固定端口，落进系统保留段时用例必红）；⑧主题资产的两个滚动标签 Release 一律不标为最新（油猴脚本的更新地址认「最新 Release」）。
- **v1.5.33~v1.5.34 跟进里的分叉决定**：①药丸布局以分叉的胶囊布局为底座（多格胶囊、剪刀行、齿轮摆位、统一排序编辑器），不采用上游的「输入框药丸布局」，移植其五项通用加固（行级折叠、宠物舞台让位、自愈原地贴回与宽限期、稳态帧实际值对账、原生胶囊显隐），并把保活与重挂两个钩子改成夹住上游的原地同步；药丸位置改缺省并入（改造表 #19 重写，破坏性更新）；②昼夜像素摆件缺省关改挂在宠物配置 `environment.dayNight` 上，旧的 localStorage 开关废弃（#17 重写）；③独立安装器只有显式 `--watch` 才登记自愈监听、体检行改述分叉事实（#18 补漏）；④`zusage3.evSpeed` 随上游缺省开（纯本地渲染，无联网）；⑤项目级缓存探测（`_proj_untouched`）随上游的按项目修订号让位，`zusage.py` 只剩翻转检测一处自有改动；⑥像素伙伴舞台层级抬到 25（并入药丸行后的让位）；⑦测试与 QA 启动浏览器只认 `ZUSAGE_TEST_CHROME`，Windows 上不在 CI 里不自动用安装路径上的 Chrome（改造表 #20，真机试用期间发现夹具与视觉验收工具都会静默落到正式版）；⑧⚙「药丸位置」的并入选项改叫「并入原生状态胶囊行（默认）」，说明、用户指南、规格同步，存储值不变（仍是 `"above"` / `"below"`）；⑨行级折叠的回展判据在非拆分形态下改为量「试摊后整条的宽 + 迟滞带 ≤ 整行」——原先量的是「主区宽 − 内容宽」，两行态的条按内容收缩，这个差值只是分隔线外边距的零头，格子少的条折了就展不回（ZCode 真机试用发现）。
- **v1.5.31 跟进里的分叉决定（2026-12-03）**：①上游「建议下一条提示词」「状态轮播扩展词包远程下载」两项缺省开的联网行为改缺省关（改造表 #15、#16）；②上游 `ui_lab_build.py` 已自带 Windows `USERPROFILE` 修复（还补了 `SystemRoot`、`TEMP`），分叉的同一补丁让位；③上游 hook 的稳态只读归档缓存快路径不接线（同 #11）；④`/zusage-doctor` 的两条建议文案（重装入口、市场来源）原指上游 / GitCode 地址，改指本分叉；⑤宠物指南外链改指本分叉 README；⑥上游的用户级安装技能 `zcode-statusbar-install` 本分叉不发布资产（它装的是上游原版插件），README 与用户指南明示不要用于本分叉；⑦上游 #592 的 3 个 nudge 兼容说明用例随 nudge 路径不适用于分叉，分叉的 `test_unregistered_host_no_nudge_but_force_update_signal_kept` 守 force 信号；⑧发版后（维护者 2026-12-03 裁定）像素伙伴改为默认全员休息、昼夜摆件默认关（改造表 #17），随下一版发布；发布包核对与 rebase 守卫同步加了这两项。
- **旧解包器兼容性（2026-12-03 发 v1.5.31 前实测）**：在野 ≤v1.5.20 的更新器解包器对分叉 v1.5.21 之后的任何 Release 包都报 `marketplace plugin name/version/source disagrees`（拿 v1.5.29 的真实资产复测同样被拒）——根 `marketplace.json` 自 v1.5.21 渠道改造起是 Release 资产形态，旧解包器只认更早的来源形态。这类用户不会通过 ⚙「检查更新」自动升级，需要从市场渠道（`plugin-releases`）重装或手动安装；发版前的升级链验证因此覆盖 v1.5.21 及以后的历次 Release（全部通过），≤v1.5.20 的拒绝属已知既有限制、不作为发布阻塞。根清单改回相对来源、只让渠道分支用 Release 形态可以消掉这条限制，但会牵动 `release_tool` 校验、契约测试与 CI 的回填步骤，属于待维护者决定的设计改动。
- 上游 remote：`upstream`（ByteRax，只读）；分叉 remote：`origin`（neoblackxt，读写）。工作分支 `clean`，**升级一律 rebase 到上游 tag**（分叉提交线性重放，无 merge 提交；rebase 后历史改写，推分支必须 `--force-with-lease`）。
- **AGENTS.md 拆分（2026-12-02，维护者裁定）**：上游连发两版后 AGENTS.md 到 99.6KB（宿主每会话自动加载它，上限 100KB），把上游 AGENTS.md 的参考型章节——代码地图、必须保持的行为契约、按改动范围选测试的对照表——逐字镜像到 skill `zusage-maintainer-reference`（`scripts/agents_reference_sync.py` 按标题抽取，只把 `.zcode/rules/` 链接换成「上游副本」字样，基点记在该目录的 `BASE`），AGENTS.md 只留分叉硬约束与本机工作纪律（65KB）。**rebase 后必跑一次重同步**；镜像不手改，分叉自己的说明不写进去（硬约束在 AGENTS.md §5，读镜像要知道的差异在 SKILL.md）。`tests/test_agents_reference.py` 守四件事：体积（95KB 报警）、硬约束没被拆走、镜像与基点逐字一致、抽取器在上游改名/挪章节时失败而不是静默少文件。
- **渠道分支 `plugin-releases` 是孤儿单文件分支**（2026-11-23 重构，维护者两次裁定保持）：只有根目录的 `marketplace.json`，不含源码，与 `clean` 没有共同历史。宿主插件管理器登记 `{"source":"git","url":<本仓>,"ref":"plugin-releases"}`，在登记或刷新市场时读取它。发版后由 CI 在它的远端 tip 之上追加一个只改 `version` / `source.url` / `source.sha256` 的提交（普通快进）；**不要再像早期那样 `git push origin clean:plugin-releases`**——那会把源码快照推进渠道分支，等于换根。已安装用户的日常更新走 ⚙「检查更新」（插件更新器按 GitHub Releases 查新），不读渠道分支。本机宿主市场登记指向本仓（`~/.zcode/cli/plugins/known_marketplaces.json` 的 `zusage-marketplace`，原值备份在同目录 `known_marketplaces.json.bak-*`）。
- **上游引用处置记录**（2026-11-02 扫描全仓；2026-11-03 随 v1.5.10 rebase 复核；
  2026-11-09 随 v1.5.13 rebase 复核——上游重写的更新来源行/更新日志链接再次引入的
  `gitcode.com` 字串仍全部是「来源显示/URL 解析/跳转校验」，无一处安装引导口令，
  分叉用户的市场恒为 GitHub 渠道，GitCode 标签不会出现）：
  - 已转分叉：README×3 的安装口令/Releases 链接/Star History（并声明 clean 分叉无 GitCode 镜像）；`overlay.js` 反馈按钮 issues URL 与"清单回退失败"提示口令（原提示会引导安装上游 GitCode 官方包——已移除该向量）；`marketplace.json` icon CDN（@clean 分支，`tests/test_plugin_contract.py` 断言同步）；`tests/overlay-settings.test.cjs` 的 ISSUES_URL 断言。
  - **有意保留上游引用**：`plugin-release.cjs` 的 `NOTES_GITCODE_MIRROR`（仅更新日志正文的只读回退源，分叉 git 渠道不触发）；`.zcode/skills/`、`docs/`、AGENTS.md、本文件中的上游链接（审计溯源与上游维护流程文档）；`installed_plugins.json` 安装记录里的 `source.url`（历史溯源，非活动指针，宿主下次从分叉市场更新时会自然重写）；测试中的 `tanranran/...` 字符串（通用链接构造器的夹具数据）。
- 合并上游新版本时：`git fetch upstream` 后按上面的升级流程走 `scripts/fork_rebase.py`，冲突集中在上述改造点文件；
  rebase 后重跑 `node --check inject-main.cjs plugin-updater.cjs`、
  `python -m py_compile plugins/zcode-token-usage-statusbar/*.py plugins/zcode-token-usage-statusbar/hooks/*.py`、
  `python sync_plugin.py --check`、`node --test tests/*.test.cjs`、
  `python -B -m unittest discover -s tests -p 'test_*.py'`。
  v1.5.10 rebase 实录：冲突 5 处（两份 overlay.js 的 ⚙ 更新分区文案、两份 manifest、
  install-overlay.md），全部按"分叉语义 + 上游新事实"合成；另翻转 `pricing.fetch` 缺省（改造表 #9）、
  修正 ⚙ 自动压缩阈值行的"默认开启"陈旧文案（v1.5.9 起就该是"缺省关"）。
  v1.5.11 rebase 实录（2026-11-05）：冲突 5 处（两份 inject-main.cjs 的引擎补丁门控、
  两份 manifest、overlay_install.py 的 run_hook 自动安装链、test_session_start_channels、
  config.example.json），全部按分叉语义解决；上游对被删自动安装链的改进（关窗≠退出文案、
  PYEXE 真实解释器）中，PYEXE 因在保留代码内自动并入，文案知识由 install-overlay.md 承载；
  另翻转 `pending_zip_patch` 缺省（改造表 #10，仅 macOS 生效但原则不豁免）。
  v1.5.12 rebase 实录（2026-11-05）：四个分叉提交撞冲突——a976d97（两 manifest+
  overlay_install run_hook）、redirect（两份 overlay.js 的 GitCode 渠道引导行：分叉改写
  +上游 v244 relaunchSent 新行合成）、v1.5.10 跟进（两份 overlay.js 的 ⚙ cost 行：分叉
  文案+上游 zu-tip-click 新行合成）、v1.5.11 跟进（两 manifest 的 version 单行）；
  其余提交零冲突。v1.5.12 新面处置：`_revive_orphan_pending` 保留不接线（改造表 #11，
  上游 6 个自愈断言测试反转为分叉契约）；CREATE_NO_WINDOW/Helper bundle/Busy 状态机/
  model-puller 自建规则全部采纳。
  v1.5.13 rebase 实录（2026-11-09）：仅初始 clean 提交撞冲突 10 文件（AGENTS.md 核心节、
  两份 inject-main.cjs 引擎补丁段、两 manifest、overlay_install.py 的 `_nudge`/run_hook/
  plugin_auto_update、test_bridge_pending、test_project_usage），全部按"分叉语义 + 上游
  新事实"合成：`_nudge` 并入上游 label/detail 参数、run_hook 收编上游兼容性预判
  （`unregistered`→`start_auto_update(force=…)`，force 只对显式开启者加速，不旁路缺省关）、
  `_notify_compat_once` 保留不接线（走 `_nudge` 注入，分叉红线）、`_revive_orphan_pending`
  保留上游委托形态但不接线、test_project_usage 双向合并（上游 issue #248 缓存键含目录 +
  碰撞测试类保留，分叉 Windows sqlite 显式关闭修法套用到上游新用例）。**overlay.js
  模块化后分叉 overlay 改动的落点改变**：⚙ 文案/渠道引导/issuesUrl 三类编辑必须改
  `src/overlay/06|09` 分片再 `python3 scripts/build_overlay.py && python3 sync_plugin.py`
  重建产物（`--check` 逐字节门禁），rebase 中三个历史提交的分片镜像已分别 amend 回
  原提交。另翻转 CDP 9229 缺省（改造表 #12，上游 `tests/inject-cdp-guard.test.cjs`
  六分支重写为分叉契约）并补回 rebase 挤掉的 `tests/inject-autocompact.test.cjs`
  `source` 定义。
  v1.5.14 rebase 实录（2026-11-09）：11 个分叉提交重放，仅初始 clean 提交撞两份
  manifest 冲突（分叉侧），其余零冲突；上游 v306 台账升号/轮播主开关默认关/chip
  右键开设置全部自动并入（分片 06 的分叉文案编辑区与上游改动区不相邻，门禁
  `--check` 与 `node --check` 双绿确认）。**教训（老坑复发，正式入册）：rebase 基线
  一律用上游 commit 号（如 371091a），不用本地 tag**——发布时 `git tag -fa vX.Y.Z`
  会把本地 tag 重指到分叉提交，之后 `git rebase --onto 新tag 旧tag clean` 的范围
  就是空集，clean 会被**静默**置成纯上游（本轮 `v1.5.13..clean` 为空即此坑，
  靠 `git log` 检出发现，从 clean-pre-v1514 备份恢复后用 371091a 重做）。
  v1.5.15 rebase 实录（2026-11-11）：12 个分叉提交重放（基线 4a8b4e1 → d24ca3a），
  冲突仅初始 clean 提交与 redirect 提交两处——README×3/manifests×2/install-overlay/
  prompt-submit；README 与命令文档取分叉侧，prompt-submit 分叉主体 + 合入上游新增的
  agent 分流（非 ZCode 静默跳过），其余 8 个提交零冲突自动并入。分片 06/09 的分叉编辑区
  与上游 v315~v329 改动区自动合并成功，`build_overlay --check`/`sync_plugin --check`/
  `node --check` 三绿。**教训（本次新踩）：rebase 冲突取侧方向**——rebase 中
  `--ours`=新基线（上游）侧、`--theirs`=正在重放的分叉提交侧；分叉整体改写的文档
  （README×3、manifests、命令文档）必须取 `--theirs`，误用 `--ours` 会把分叉改写
  静默换成上游正文（本轮首跑即误用，靠后续冲突里 HEAD 侧出现上游横幅文案检出，
  `git rebase --abort` 后重来）。版本对齐提交顺带清掉上游 v1.5.15 已删除的 Web 旁挂版
  全部文档引用（README×3 各 3 处）并把插件 README 新增 ByteRax 文档链接重定向到分叉。
  v1.5.22~v1.5.27 rebase 实录（2026-11-21~30）：每版以**上游 tag** 为基点重放分叉提交，版本号对齐与分叉跟进各为一个
  提交。纪律本身收在 AGENTS.md §0「rebase 纪律」，这里只记结论：①冲突块逐侧取舍，不整文件取 fork 终态——
  v1.5.22 首轮循环对 59 个文件整体回退了 fork 终态，把上游对同一文件的改动一并退回；v1.5.23 的 06 分片因此
  丢过 38 代台账；v1.5.24 两次尝试因同一错误回滚重做；②重放后 `git diff --name-status <上游基点> HEAD` 应恰为
  有意差异集，再跑全量测试——git 自动合并只保证文本接得上，不保证接口对得上（v1.5.27：`_sub_item` 取了上游版
  而它的数据方是 fork 版，14 例 `int has no len`；`_proj_untouched` 按 3 元组缓存键写、上游 v502 改成 2 元组，
  探测静默短路）；③manifest 的 `packageLayout.files` 以新基点为准（v1.5.27 曾带回上游已删文件的幽灵条目）；
  ④上游重构掉 fork 所守的行为面时，旧分叉用例随上游删、再在上游新测试上按分叉契约逐条反转（v1.5.27：v305
  状态机让位给上游 `_IncrState`，见 §五）。v1.5.27 跟进里的分叉决定：Zero-Patch 提示裁剪（#13）、资源中心
  默认关（#14）、`.zcode/rules/` 废弃（AGENTS.md 为唯一事实来源）、发版改为 CI 全链（§六）。
  v1.5.21 rebase 实录（2026-11-19）：29 个分叉提交一次重放（基线 aba185d → d827ec0，
  上游 74 提交 +36k/-5k 行，含头号预告项 b917e45 手机远控中继与 #375 架构减负分片化）。
  stop 分布：a50a624 基础提交 7 文件（README/manifests/config --theirs 链内自愈；
  overlay_install 两 hunk 按意图——run_hook 取分叉零动作形态 + 卸载段双侧并取
  remove_mobile_relay_stash；test_bridge_pending 取上游整文件（恢复 #360 历史缺口）；
  test_plugin_runtime hunk 级融合）；redirect 提交 README.en/zh 直接落 clean-pre-v1521
  终态；overlay 分片 06 每站「checkout v1.5.21 + 回放 4 行分叉门控文案」。
  **教训（本次新踩，两起同根）**：①脚本化剥冲突标记时 marker 尾换行处理不当产生
  「粘行」——shard 06 的分叉注释 `*/` 与上游 v189 日志行粘成一行，提前闭合 changelog
  块注释致 overlay.js 语法坏，而 build_overlay 只拼接不解析、--check 双绿**静默带病**
  （靠 python 三方逐行比对上游形态才检出，产物重建 2183540→2181780 字节）；②对比
  脚本一侧名单未剥 `(0.4786ms)` 计时后缀，comm 全然失真（fork-only 虚高 118 项）。
  防复发：shard 终态一律「上游整文件 + 整行替换回放」不再剥标记；名单比对先统一
  `sed "s/ ([0-9.]*ms)$//"` 归一。
  v1.5.20 rebase 实录（2026-11-16）：22 个分叉提交（19 + 启动 ack 修复 + notes 镜像门 +
  渠道改造）一次重放（基线 fce5e2d → aba185d），stop 同前例（README/manifests --theirs；
  overlay 三件 --theirs 后按先例取 aba185d 形态重放三段门控文案重建——本次拦下 -4314 行
  抹除；zusage 9 块手动融合：v375 per_model 三层分解 × v305 SQL 架构——_turn_rate_sql 加
  per_model 分组下推、sess_avg 缓存值随上游改 {tps, per_model}、sub 区追加 (sid,模型) 分组
  速度 SQL 喂三字典、_sub_costs_batch 挂 avg_tps、today 行集就地累加 per_model 且
  todaydetail 合并 tps（todayrate 键随上游退役）；manifest --theirs 抹掉上游新增
  packageLayout（38→37）已从 aba185d 恢复）。
  v1.5.19 rebase 实录（2026-11-13）：17 个分叉提交一次重放（基线 2219bad → fce5e2d），
  5 个 stop：clean 分叉（README/config.example/两 manifest，--theirs）、redirect（双语
  README，--theirs）、v1.5.10 跟进（overlay 三件，--theirs 后按 §五先例取 fce5e2d 形态
  重放三段门控文案重建——本次又拦下同一 -518 行抹除事故）、v305（zusage 三块手动融合：
  `_cached_session`×`_proj_untouched` 同位双保留；`avg_tps` 缓存内改走 `_turn_rate_sql`；
  `_sub_agent_tasks_hot` 下标适配 v305 六元组 hit[2]）、其余自动并入（泵冷却/`_TASK_AT`
  维护/`_provider_fallback` 拆分/session_usage 缓存等与 v305 无碰撞）。
  v1.5.17~v1.5.18 rebase 实录（2026-11-12）：14 个分叉提交（13 + v305）一次重放
  （基线 1648b15 → 2219bad），4 个 stop：①clean 分叉 stop（config.example + 两 manifest，
  --theirs）；②v1.5.10 跟进 stop（overlay 三件，--theirs——**事后核查发现该整文件取侧抹掉
  了上游 v1.5.17/18 的 overlay 改动（-790 行），已按 §五先例修复**：shard 取 v1.5.18 形态
  重放分叉三段门控文案（zu-cost-enable/zu-ac-enable/zu-auto-update），build_overlay 重建后
  overlay.js 与上游仅差这三段）；③v1.5.11 跟进 stop（pending-zip 三件，**--ours**——上游
  v339 已废除整个机制，分叉门控依附代码不复存在，该 stop 在 inject-main 侧实质丢弃，
  版本对齐部分自动并入）；④v305 stop（zusage ×3 手动合并：`_sub_agent_tasks` 头部
  astamp（dwf_actor 失效维度）× v305 legacy/dbkey 保护两者全保留；sub_gen SQL 版与
  `_scope_models_cost` 吸收上游 `query_source in ('subagent','workflow_child')`；
  `_proj_untouched` 加单元素键豁免——v331 `_ALLPROJ_CACHE_KEY` 非三元组，按项目探测放行
  会错误续用全局聚合）。上游 workflow_child/tps_out/tps_gen/_all_projects_usage/dwf_actor
  全部并入 v305 增量架构。
  v1.5.16 rebase 实录（2026-11-11）：13 个分叉提交重放（基线 d24ca3a → 1648b15），
  冲突仅初始 clean 提交（README.md + 两 manifest）与 redirect 提交（README.en/zh-CN）
  两处——分叉改写文件一律取 `--theirs`（§五教训执行），其余 11 个提交零冲突自动并入；
  分片 06/09 的分叉编辑区与上游 v330 改动区自动合并成功，`build_overlay --check`/
  `sync_plugin --check`/`node --check` 三绿。上游 v1.5.16 对 README×3 新增的凭据钥匙串
  披露段在冲突取侧时随上游侧丢失，版本对齐提交按分叉措辞补回（README.en 用上游英文
  原文）。本轮无新改造表条目（上游新行为面全部为惰性/显式链/本地读，见 §三 v1.5.16
  增量）；workbuddy 同步面零改动（`sync_workbuddy_plugin --check` 直接过）。
- 测试套件中与"缺省开"相关的断言已随本分叉翻转为"缺省关"（见提交 diff 中 tests/ 部分）。
- 教训（v1.5.13 rebase 沉淀）：`scripts/build_overlay.py --check` 只校验产物与分片
  **逐字节一致**，不做 JS 语法检查——分片被改出语法错误时门禁照样绿。改分片后必须
  `node --check overlay.js`（本轮曾因字符串里真实换行吃进 279 个级联测试失败，教训
  是：改动 overlay 相关面后先跑 node --check 再跑套件）。
