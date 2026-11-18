# 总师与样本契约（独立原型）

状态：2026-11-17，本地纯 TypeScript 契约与合成 fixture 单元测试。**未接入运行时、队列、执行网关、数据库或共用记忆；未部署、导出真实会话、训练，也没有证明优于单 Agent。**

## 总师 reducer

实现：[chief.ts](<../web/server/platform/chief.ts>)；测试：[platform-chief.test.ts](<../web/tests/unit_tests/platform-chief.test.ts>)。

- `createChief(plan, nowMs)` 注册有序阶段、执行者、明确单位和数值上下限、总资源预算与 deadline；复制输入，避免调用者后来改变原计划而篡改验收阈值。`taskId` 是 Web 父任务，`studyRunId` 是可选工程运行标识，两者不混用。
- `advanceChief(state, event, nowMs)` 返回新状态，不修改旧状态、调用工具或启动子任务。状态依次为 clarification → planned → executing → verification → approval；每个阶段审批后才进入下一阶段，最后 accepted。回复结束本身不是事件，也不是验收。
- 必须清空澄清项才可计划；只能推进当前阶段。每阶段至少一个冻结数值验收项，执行需要证据引用，确定性报告逐项校验完整性、唯一性、单位、有限数值和范围；执行者不能同时作为独立验证者。未解决项阻止审批。人工批准标识需区别于执行者与验证者，且必须有批准证据引用。每阶段执行证据、报告和批准记录保存在 `approvals` 中。
- 预算包含模型 token、求解调用、许可占用毫秒与总尝试次数，全部为非负安全整数。start 自动累计一次尝试；consume 累计实际用量（其 attempts 必须为 0）。恰好达到资源上限允许，超过进入 budget_exceeded，实际超出用量仍保留；时钟单调，达到 deadline 即终止。tick 可显式检查超时，不建立定时器。cancel 可在达到 deadline 时优先保留取消意图。失败、取消、预算终止及验收均不可再推进，不自动重试副作用。
- **限制**：这是已类型化输入的 reducer，不是 JSON schema/不可信请求解析器；readonly 不是运行时防篡改边界。调用方须保护状态、持久化事件与失败审计，验证真实身份/角色/人工批准、证据访问权与 hash、检查器可信度和单位语义。字符串不同不能证明独立角色或人工身份；证据引用也不能证明资料存在或工程正确。
- 预算是记账与后续状态门控，不是资源预留/OS 限额。它不阻止一次外部调用已经超额；接入时须在执行前保守预留、外部强制超时/限制、幂等记账，并将取消传播到既有 worker/求解进程。本实现不会停止外部进程，也不提供中断后恢复。消费事件不是幂等接口，重复事件会重复计费；可信适配器需去重。禁止直接把模型提供的角色 ID 作为可信批准。
- 数值检验不等于全部工程验收；材料、边界、模型适用性、实测参考和责任人审核仍需外部实现。没有通用任务图引擎，没有新队列，也没有同项目父子任务互等问题的运行时解决证明。

## 样本与用途审核

`SampleContract` 保留 owner/project/session/task、可选 study run、源引用、案例族/相关会话组、时间、需求/上下文/澄清/计划、可见工具调用与结果、产物 hash、可审查决策摘要、失败修复、分离的执行/工程/用户确认标签、未知项、处理版本、脱敏/保密审核、明确用途授权、撤回标识和 split。不要保存或推断隐藏推理。

`reviewSample(sample, purpose)` 是元数据门控：审核通过、脱敏与保密检查齐备、该用途有明确授权且未撤回才允许；evaluation 不自动授权 retrieval/training/public。失败和未知样本可通过元数据审核，不强迫把它们标为成功；已知工具结果需有结果引用，工程 passed 不能仅凭助手自述，且至少要求执行成功、无未解决项和产物记录。

`auditSampleDataset(samples, purpose, cutoffMs)` 进一步拒绝重复 sample ID、截断之后的记录，以及同 owner/project、案例族、相关会话组或同 owner/session 跨 train/development/test。任一维度相交都拒绝，避免同源重跑/改写跨集合。案例族和相关会话组 ID 必须由受控清单统一分配，不能由模型为绕过检查自由更名。

**限制**：不读取 transcript，不抽取、不导出、不自动脱敏，不检测实际秘密/版权/个人信息，不查询实时授权或来源删除记录。通过检查不代表原始资料已合法授权或内容真实；工程标签缺少独立报告真实性验证，不能当工程认证器。调用者需核验全部来源及审核，执行撤回与派生数据同步，并对共享记忆/案例摘要也使用相同时间截断和隐藏答案隔离；本文件只检查样本元数据，不保证全系统无泄漏。

## 验证

在 web 包目录运行：

```sh
node --experimental-strip-types --test tests/unit_tests/platform-chief.test.ts
npm run typecheck
```

Windows DSH 沙箱若默认测试隔离触发 spawn EPERM，可用同一指定文件加 `--test-isolation=none`，不绕过文件权限。测试仅使用合成标识和 fixture 引用，不连接生产、模型或求解器。总师/单 Agent 同预算对照、真实独立工程检查、经授权真实样本约十个抽查和实际安全评测仍待后续工作，不能凭这些单元测试声称 M3 已验收。
