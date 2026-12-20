<!-- 生成文件：由 scripts/agents_reference_sync.py 从上游 AGENTS.md「### 命令、技能与元数据」逐字镜像，基点见 ../BASE；不要手改 -->

### 命令、技能与元数据

- 官方插件文档不等于引擎实现：frontmatter/manifest 新增字段前，先在目标客户端版本引擎源码核对所有暴露通道（桌面 `/` 补全、终端 CLI、非交互）的实际语义再入库。实证先例：`disable-noninteractive: true` 在 3.16.2 被解析为 `disableNonInteractive` 并从桌面协议补全整体排除，而文档只写「非交互禁用」，曾致 `/install-overlay`、`/uninstall-overlay` 桌面失联。
- 插件 `commands/*.md` 的 frontmatter 白名单仅 `description`、`argument-hint`，由 `test_command_frontmatter.py` 守护；`skills/*/SKILL.md`、`hooks/hooks.json`、`.mcp.json` 同样不加未验证字段。放宽白名单前须先补引擎语义证据并更新该测试。
- 手敲完整命令与桌面补全是两条通道：执行路径（parse/load/expand）无字段过滤，补全缺失先查引擎 `listProtocolSlashCommands` 的过滤条件，不要先怀疑安装或重装插件。
