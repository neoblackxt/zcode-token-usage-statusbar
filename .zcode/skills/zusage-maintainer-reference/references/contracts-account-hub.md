<!-- 生成文件：由 scripts/agents_reference_sync.py 从上游 AGENTS.md「### 账号管家」逐字镜像，基点见 ../BASE；不要手改 -->

### 账号管家

完整契约见 [specs/account-hub.md](specs/account-hub.md)。要点：

- 默认关闭（`account_hub_enabled` 严格 `true` 才启用）：零 DOM、零定时器、零监听、零 IPC 请求、零文件读取——`account-core.cjs` / `account-quota.cjs` 加载期不读任何文件，宿主凭据路径在本进程首次使用时才解析；顶栏胶囊的首帧由主进程在浮层注入后推送，胶囊不发启动请求。
- 切换是两阶段确认：行内确认 → 读目标快照入内存并回执 → `app.quit()` → 只有最终 `quit` 事件才写盘并安排重启；退出被取消（同步或异步确认框选取消、窗口 close 被阻止）不写盘。写盘顺序为待决记录 → 备份 → 凭据 → 套餐家族 → 终态记录，写前读回比对，失败逆序恢复；写盘中途断电由下次启用的 `reconcileLastSwitch` 补齐套餐家族。
- 只改账号数据目录 `~/.zcode/zusage-accounts/`（Windows 只在目录根设一次可继承 ACL）与宿主凭据文件的登录字段；不改宿主文件的 ACL，保留远端工作区凭据与全局供应商配置。
- 解密统一走 quota-client 的宿主解密器（未知 `enc:*` 代际按未配置降级）；外联只到 `bigmodel.cn`、`api.z.ai`、`zcode.z.ai`，JWT 临期（60 秒内）或已过期不外发；短时令牌与退避按账号 + 支付主体隔离，退避随凭据指纹解冻。
- 额度归一化与 quota-client 同口径：订阅只认唯一的 `VALID && inCurrentPeriod`、绝不按 `billingCycle` 回退；Start Plan 按 `server_time` 且只聚合 `model_usage` 桶；刷新失败保留同一来源上次成功值并标 `stale`。
- 账号管家的主进程回执文案暂为中文；渲染端文案全部经 `L()`，上游字段一律转义。
