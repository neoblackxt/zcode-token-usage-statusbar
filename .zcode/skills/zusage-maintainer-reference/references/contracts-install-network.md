<!-- 生成文件：由 scripts/agents_reference_sync.py 从上游 AGENTS.md「### 安装、数据保护与网络」逐字镜像，基点见 ../BASE；不要手改 -->

### 安装、数据保护与网络

- 卸载只移除本项目注入，不用旧 asar 备份回滚客户端版本；未注入时移除可成功，但读不到目标不能假装已卸载。
- 插件卸载浮层保留 `.plugin-overlay-optout` 阻止自动重注入和安装提醒，但不关闭运行文件同步/插件更新；仅卸载宿主插件也不保证旧主进程引用/浮层消失。豁免（或 `app.asar` 所在目录不可写）且运行目录没有注入链文件时是 **Zero-Patch 纯原生模式**：上下文洞察扩展、`token_usage` MCP、`/usage`、`/context`、`/zusage-doctor` 独立可用，optout 下唯一的会话输出是每插件版本一次的中性说明（specs/zero-patch-mode.md）。
- 自动安装/修复可能受权限、事件触发、宿主结构影响；成功后仍需重启。不替用户自行重启，不用强制提权掩盖失败；sudo 提示必须保留目标用户 HOME/PATH 和用户产物归属。
- 配置、数据库、诊断、本地热修不是发布素材；可信同步保护用户改动，解包保留路径穿越、链接、重复项和文件集限制。
- 本地统计只读数据库，不上传用量；状态轮播扩展词包默认匿名下载仓库公开归档 JSON（GitCode 镜像 raw API 主源、jsDelivr 与 GitHub raw 兜底，7 天 TTL、失败静默、可手动导入，specs/rotator-extra-packs.md）；预估费用链每 12 小时匿名下载 models.dev 牌价与 er-api/exchangerate.fun 汇率（后者仅作默认源失败兜底，显式配置 `pricing.fx.url` 时不启用；`pricing.fetch: false` 可关，`pricing-cache.json` 落运行目录）；远端查询使用配置/宿主连接通道，插件更新另行联网下载代码，不能笼统宣称整个插件“不联网”。
