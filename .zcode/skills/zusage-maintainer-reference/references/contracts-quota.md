<!-- 生成文件：由 scripts/agents_reference_sync.py 从上游 AGENTS.md「### 套餐额度」逐字镜像，基点见 ../BASE；不要手改 -->

### 套餐额度

- 额度是**账号级套餐池/账户余额**口径，不是单模型独享；chip/tooltip 不得出现"模型独享额度"语义，无例外。OpenCode Go 的各模型「月度额度」（opencode.ai/go "allowances vary by model"）只是整月单用该模型时的标价用量覆盖，官方明示所有付费模型共用一个额度池、请求按模型折算计入，`meters` 即该池本身（额度口径金额）——渲染端原样展示、不按当前模型换算或重算 percent（v385 的按模型换算已随 v447 撤回，issue #453），详见 [specs/opencode-model-allowance.md](specs/opencode-model-allowance.md)。内置套餐（BigModel/Z.ai 个人档）数据来自解密宿主 OAuth 凭据直查 `bigmodel.cn|api.z.ai /api/monitor/usage/quota/limit`，BigModel 并行拉 `/api/biz/subscription/list` 取订阅元数据（白名单字段，歧义置 null）。有效期语义与宿主 pickCurrentSubscriptionExpireTime 同源且更严：非自动续费 nextRenewTime=当前权益结束日；自动续费=下次扣费日（renewAt，不声称最终到期）；绝不按 billingCycle 手工减年。与本地 token 统计是两条链，互不推导。
- **多源调度器**：适配器注册表以 `src/quota/`（及拼接产物 `quota-client.cjs`）源码为准，不在文档维护厂商清单；每源独立 TTL/epoch/退避/凭据指纹；enabled 源全量低频刷新（供 tooltip 分家列全），chip 主显跟随本 pane 会话模型归属（primary 源）；协议 `{active, byProvider, sources}`，本版对 active 源字段做顶层镜像兼容（下版移除）。新协议只加适配器，不做用户自定义解析模板/JS 解析器。
- **凭据契约**：发现优先级 env → `quota-secrets.json`（运行目录 0600，⚙ 面板 write-only 写入）→ 自动发现（宿主 provider_config.json；Anthropic 另读 `~/.claude/.credentials.json`，披露已单独列明）。发 key 域白名单=各适配器官方域 + 用户自定义中转的本域，绝不发第三方；凭据只在内存，绝不进 config.json/日志/诊断/diag。宿主登录凭据的解密统一走 quota-client 的 `decryptValue` 分发器（v2 信封路由到模块级 defaultDec，见 `.zcode/rules/quota.md` §4）：`enc:v2`（宿主 3.18.0 起）的密钥经宿主自带 keyring 在进程内读取或取宿主 managed secret，解不开（含未知 `enc:*` 代际）按未配置降级、绝不把密文当 token 外发；规格见 [specs/host-credential-generations.md](specs/host-credential-generations.md)。
- 401/403 与无套餐冻结到凭据指纹变化（fs.watch credentials.json + quota-secrets/provider_config mtime 失效即解冻）；JWT exp 临期不发请求；失败保留最近成功值并标 stale；解密失败/no_plan/parse_error 一律 fail-closed，绝不显示 0%。
- 显示门控：会话首个完成的 `main_turn`（快照 `last.provider_id`，已滤辅助请求污染）出现前，chip 跟随快照顶层 `provider_fallback`（全局最近 account:* 请求）；会话最新请求是自定义 provider 时显示对应自定义源（官方域直连/中转探测）。团队套餐显示"暂不支持"。SSH 远端分栏直接显示本地额度（宿主 provisioning 同账号事实）。chip 挂原生上下文按钮左侧，同款双 reapply/还原契约；⚙ 面板每源独立开关/凭据/立即刷新，状态中性提示（无凭据/无订阅不报红）。
- SCNet 无凭据账本估算走外部快照 + 抵扣表（`SCNET_CREDIT_RATES`）× modelPatterns 在 zusage 侧聚合，随快照顶层 `scnet_estimate` 注入。
- 额度只进桌面快照链；MCP、CLI、`/usage` stdout 契约不加字段。
- 窗口分类、有效期解析细则、各家适配器陷阱、自定义中转、apiKey 模式、退避阶梯、路径契约（issue #56）等见 上游副本 `.zcode/rules/quota.md`——改 `src/quota/`（`quota-client.cjs`）或额度 UI 前必读。
