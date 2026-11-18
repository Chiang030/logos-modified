# 统一记忆适配器（MVP）

`web/server/platform/memory.ts` 是统一记忆工具的薄本地原型。它使用现有 `Store` 的 `DatabaseSync`，建立单一 `memory_records` 权威表；没有新增依赖或部署改动。统一试点路由 `/api/platform/memory`（默认关闭）只允许本人项目查询已发布经验和提交候选；不开放审核发布接口。

## 安全边界

每次调用都接收服务端构造的 `MemoryContext`：`owner`、`project`、`actor` 和 `role`。调用者必须先通过 `Store.project(owner, project)` 验证项目归属；模型 payload 不得构造或覆盖该上下文。默认检索只返回当前本人项目的已发布记录，`includeCandidates` 仅用于同一授权项目的候选查看。没有跨用户共享接口。

这是应用层项目隔离，不是共享 Linux 账号下的强 OS 隔离。需要强多租户安全时，仍须独立服务身份、凭据和文件/网络沙箱。

## 写入与审核

`propose` 要求非空证据引用，写入 `candidate`，以 `(owner, project, requestId)` 幂等；附属 `memory_request_versions` 表同事务保留原 expectedVersion，重试改变 CAS 前置条件也拒绝，不只比较正文。旧试点记录若缺请求条件记录，保守拒绝重用该 requestId，保留原内容供审计。记录具有不可变递增版本；`expectedVersion` 不匹配会拒绝，避免静默覆盖。`approve` 要求 reviewer 角色，且 `actor` 不得是 proposer；`retract` 同样要求 reviewer，并在状态已被并发修改时报告冲突。默认检索每个 key 只返回最新的已发布版本；旧版本仍保留供 `compare` 审计。撤回最新已发布版本后，该 key 不再默认检索命中，也不会自动恢复更旧的已发布经验；不会删除证据。`search` 在授权通过后才查询，避免先检索再遮挡。

记录保留 key、正文、来源类型/引用/hash（如提供）、提议者、审核者、状态、版本和请求 ID。撤回不会删除证据，已发布内容不再出现在默认检索中；`compare` 可读取项目内各版本。

## RSI 适配边界

本文件只定义兼容的候选、审核、撤回、检索和版本语义，**未复用或声称已迁移 dsh-rsi/RSI 上游实现**。未来适配器必须经同一服务入口，不能旁写第二个权威存储；Markdown、resql 或向量索引如加入，只能作为明确适配的原件/派生索引，并保留来源 ID。

## 当前限制

尚未接入 Agent 工具、审计事件、内容加密或强多租户隔离；HTTP 试点仅查询/候选。SQLite `BEGIN IMMEDIATE` 与唯一约束协调候选写入，不能替代跨服务审批与审计。`DatabaseSync` 直接传入时必须提供可信 `verifyProject` 回调；生产调用应优先传入 `Store`，由其 `project` 方法验证。当前检索为已授权范围内 SQLite 关键词查询（最多 100 条），不代表 BM25F 或向量检索已经实现。
