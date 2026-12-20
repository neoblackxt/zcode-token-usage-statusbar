<!-- 生成文件：由 scripts/agents_reference_sync.py 从上游 AGENTS.md「### 窗口、分栏与远端」逐字镜像，基点见 ../BASE；不要手改 -->

### 窗口、分栏与远端

- 状态条以本窗口/分栏 SID 为准，匹配不到的新会话显示零值，不借全局最近会话。隔离键包括 `workspaceIdentity`，同 SID 不代表同服务器数据。
- 主标签页（`workspace-main`）及各分栏的归属只取本窗口实际 SessionPane 节点：`renderer_bridge.py` 按已登记版本、原始资产 SHA256 与唯一 JSX 锚点写入 React 管理的 `data-zusage-scope-*` 属性（与原 `data-session-id` 同节点同步更新）。登记版本以 `renderer_bridge.py` 的 `HOST_TARGETS` 为准（不在文档写版本清单）：表内资产哈希漂移仍拒绝，表外版本走 `derive_target` 严格推导，校验不过拒绝补丁并降级 DB 轮询。共享 last-session、pane-layout、workbench-groups 与 conversation registry 保活历史不构成当前归属证据。读取须校验协议、字段、SID、paneId 与节点存活；明确本地 identity 为空可查本地；无桥/读不到身份且本窗无任何远端证据（`remote_evidence === false`）时按本地记录显示；有远端证据或泵绑定为远端时 fail-closed，不借同 SID 本地快照或其它 pane 远端数据（issue #40）。身份不在本窗可信 workspace IPC 或与 tasks 矛盾时不放行远端；当前节点改变或撤销后迟到载荷丢弃。旧 conversation-only 补丁须升级安装并完全重启，不启用共享记录回退。桥登记/推导配方/replace-failed 转待替换链细则见 上游副本 `.zcode/rules/bridge-remote.md`。
- 远端 scope 必须有可靠当前身份。明确绑定身份的分栏与上述当前节点主绑定可路由；归属未知或歧义时 fail-closed，不猜服务器。
- 桌面 JSON 请求中的 `scopes: []` 禁止旧单通道 fallback。旧 CLI SID/逗号列表兼容行为不能扩大为桌面身份推断。
- `remote.auto` 与 `remote.enabled` 独立；彻底关闭需两者为 false。手动目标通过 `identity`/`identities` 绑定并覆盖同身份自动目标，标签不作身份。
- 各目标分别维护 today、错误、缓存与恢复；失败不借本地/其它目标总量，保留同身份最近成功快照并标记过期。null/error 不等于成功，也不应清空最近成功显示。
- 保留持续退避重试、超时/并发预算、配置与连接变化心跳；统计链恢复不等于插件替宿主重连 SSH。
- 远端只需手工部署匹配的 `zusage.py`、Python 和数据库读取权限，通道必须免交互。不能解密复用宿主密码/私钥口令，不自动部署或登录；递归防护不可去除。
- 远端支持限桌面 JSON 查询链；MCP、`/usage`、逐问速率不自动跨机。详情见 [远程会话](docs/user-guide.md#远程会话)。
