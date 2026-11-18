# 受信执行器网关（本地原型）

2026-11-17。实现位于 `web/server/platform/execution.ts`。已新增服务、合成测试及 `simulation-executor.ts` 的既有 `runSimulation` 薄适配接口；**没有激活真实 simulation、Pi runtime、shell、求解器或执行 HTTP 路由**，不会自行启动进程。

## 入口与信任

构造 `new ExecutionGateway(store, trustedExecutor)`，调用 `execute(authenticatedUser, project, request, signal?)`。执行器由可信服务代码注入，包含固定 `id` 与异步 `execute({prepared,budget,signal})`。身份、执行器、目录能力和权限不能由模型 payload 注入。每次 execute 先 `Store.project(user.id, project)`，再验证预算和读取已完成的、同 owner/project 的 `platform_preparations` 行；没有通过 Preparation 真实快照桥接的 metadata-only Cases.prepare 不能执行。

请求字段：`requestId`、`preparationRequestId`、`budget:{timeoutMs,maxOutputBytes}`。预算只允许整数：timeout 1..3,600,000 毫秒，日志最多 1..1,048,576 字节。执行器收到克隆的 prepared 和预算，不能通过修改传入对象覆盖已留存契约。快照工作区 ID 与 Cases study_run_id 分开保留。

网关校验当前 Cases 记录仍为 prepared 且 input_sha256 与 Preparation 匹配。这不是对文件系统快照字节的重新验签；真实适配器必须在可信 pinned 目录内重新检查输入字节/hash、绑定确定版本的执行器和求解参数，不能把应用约定不可变当成强制只读。

## 单次执行与恢复

`platform_executions` 单一 SQLite 表先原子插入 `reserved`，随后才调用执行器。`(owner,project,request_id)` 唯一，study_run_id 也唯一，因此相同快照不能换一个请求 ID 再执行。请求指纹包括 preparation ID、执行器 ID 和标准预算字段。同请求不同参数返回 409；成功或失败的已结束相同请求返回原保留结果，不重启执行器、不覆写原日志。

并发、进程重建或崩溃后发现 reserved 时返回 409，**永不推测“没运行”并盲重试**。这是 at-most-one dispatch，不是保证外部 exactly-once 或自动恢复。若进程恰在预留后、调用前崩溃，也会保守拒绝重放。运维需检查外部进程/产物，另行设计可信恢复流程；本模块不提供删除预留、强制重放或租约过期自动抢占。

执行器结果为 `completed|failed|cancelled|interrupted` 与实际 stdout/stderr 字符串。执行器应在失败、取消或超时时返回已收集的日志；如果抛异常，网关记录 interrupted（取消时为 cancelled，超时为 interrupted）及异常摘要，不能恢复执行器未返回的部分输出。异常文本可能含敏感信息；未来真实执行器必须在可信边界脱敏，本地原型不宣称 secret scanner。

## 取消、证据与验收

调用者 AbortSignal 转发到执行器内部 signal；预取消不调用执行器，但保留取消结果。截止计时触发内部 abort，等待执行器结束后才提交，避免提前释放后外部任务仍运行。**执行器若忽略 signal，网关不能强杀或保证墙钟上限**；真实适配器必须实现进程取消、超时与资源约束，预算目前是协议边界而非 OS 强制限制。

stdout/stderr 总计按 UTF-8 字节上限保留，不截成非法 UTF-8；超限显式 outputTruncated，completed 降为 failed。网关计算以下保留 JSON 的 SHA-256，而不是信任模型 PASS 或执行器自报 hash：

```ts
JSON.stringify({ stdout, stderr, note, outputTruncated })
```

证据引用为 `execution:<requestId>/logs.json`，是 `platform_executions.payload` 内日志的逻辑引用，**不是声称磁盘上已有该文件**。Cases.finish 和最终 execution payload 在同一 SQLite 事务提交；执行器输出留存在该 payload，不覆盖已有成功/失败结果。提交失败会留下 reserved，要求检查外部状态，不会重放。它没有同步改写工作区 manifest；真实工作区/执行适配仍待接线。

`completed` 只表示受信执行器返回完成，Cases.acceptance 始终 unverified；独立确定性工程检查和人工审批另行负责。任何 `passed`、模型声明或 solver exit code 都不会通过本网关升级为工程验收。

## 既有仿真 runner 适配（未激活）

`simulationExecutor(plan, snapshotAccess, runner)` 将可信操作员固定参数映射到既有 `runSimulation`：只允许 `action=run`，study/run_id 来自已准备的工作区记录，timeout 来自网关预算，不允许模型指定任意命令/宿主。适配器执行前逐项读取快照并核对 SHA-256，拒绝篡改和空快照，转发同一 AbortSignal。`loadSimulationRunner()` 仅加载现有模块，不执行命令；测试验证实际模块可加载，使用 fake runner 检查绑定与失败/截断/取消/超时映射。

可信 `SnapshotAccess` 必须由宿主实现：重新核实项目归属、固定目录、限制读取大小、拒绝路径逃逸/链接，并解决 hash 核对到执行间的 TOCTOU。已新增 `projectSnapshotAccess` 本地 capability adapter：每次访问验证可信用户项目、study/run/path一致性，只读已声明inputs，经现有WorkspaceFiles no-follow描述符读取，单文件32MiB并检查读取前后大小/mtime/ctime。root仅Linux可用，通过描述符realpath解析后关闭；因此根目录解析到runner按路径重开之间仍有TOCTOU窗口，这不是完整生产隔离。当前Windows只验证拒绝路径，Linux成功读取/链接/并发变更仍待验收，不得据此激活敏感生产执行。真正注入现有 runner 时，它会调用 `project_workspace.update_run/record_operation` 管理工作区终态；但这条真实进程路径本轮未运行，不能宣称 Linux 生命周期验收。远端 solver 超时仍须检查外部状态，runner 停止 CLI 不保证停止远程作业。fake/historical executor 不会改写工作区 manifest。

## 本地验证

从 `logos-agent/web`：

```sh
node --experimental-strip-types --test --test-isolation=none tests/unit_tests/platform-execution.test.ts
```

4 项通过，使用真实本地 Preparation 快照与 SQLite、确定性内存 fake 执行器，覆盖授权、日志 hash、单次派发/重建幂等、不同参数冲突、已保留未完成请求拒绝、AbortSignal 转发、失败/异常、预取消、预算边界和中文日志字节限制。没有调用模型、shell、网络或求解器。类型检查由集成者统一运行，本子任务未运行。
