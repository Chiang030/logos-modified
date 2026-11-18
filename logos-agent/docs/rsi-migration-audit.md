# dsh-rsi 固定提交迁移审计（只读）

日期：2026-11-17。固定提交：`1f556aa8b07f858f9176e81da658d78543d0392d`。

**本轮仅通过 HTTPS 阅读指定源码、包清单、许可证与目录树。未安装、执行、复制上游实现到运行时、跑上游测试、迁移记忆或修改 DSH 配置；本报告不是已完成移植或安全认证。**

## 1. 证据与可核实范围

- [固定目录树（GitHub API）](https://api.github.com/repos/wakeupnotfound/dsh-rsi/git/trees/1f556aa8b07f858f9176e81da658d78543d0392d?recursive=1)：返回完整树、`truncated:false`。
- [包清单](https://raw.githubusercontent.com/wakeupnotfound/dsh-rsi/1f556aa8b07f858f9176e81da658d78543d0392d/package.json)：0.3.0、ESM、Node >=20；未声明运行时 dependencies，开发依赖 esbuild ^0.28.2；导出 core、tools 和 memory/verifier/epistemic/explorer 组件。LOGOS 当前 Node 要求更高，不能据此推断接口相容。
- [LICENSE](https://raw.githubusercontent.com/wakeupnotfound/dsh-rsi/1f556aa8b07f858f9176e81da658d78543d0392d/LICENSE)：Apache-2.0，版权 2026 wakeupnotfound and dsh-rsi contributors。未来复制/分发须附许可、保留版权与归属、显著注明修改，并核对分发物 NOTICE（本次目录树未列出 NOTICE）；此处只做接口审计，未复制实现。
- 已完整阅读：[MemoryBank](https://raw.githubusercontent.com/wakeupnotfound/dsh-rsi/1f556aa8b07f858f9176e81da658d78543d0392d/lib/core/memory.js)、[BM25F](https://raw.githubusercontent.com/wakeupnotfound/dsh-rsi/1f556aa8b07f858f9176e81da658d78543d0392d/lib/core/bm25.js)、[提炼器](https://raw.githubusercontent.com/wakeupnotfound/dsh-rsi/1f556aa8b07f858f9176e81da658d78543d0392d/lib/core/distillation.js)、[协调器](https://raw.githubusercontent.com/wakeupnotfound/dsh-rsi/1f556aa8b07f858f9176e81da658d78543d0392d/lib/core/reconciliation.js)、[验证器](https://raw.githubusercontent.com/wakeupnotfound/dsh-rsi/1f556aa8b07f858f9176e81da658d78543d0392d/lib/core/verifier.js)、[探针策略](https://raw.githubusercontent.com/wakeupnotfound/dsh-rsi/1f556aa8b07f858f9176e81da658d78543d0392d/lib/core/probe-policy.js)、[签名/receipt](https://raw.githubusercontent.com/wakeupnotfound/dsh-rsi/1f556aa8b07f858f9176e81da658d78543d0392d/lib/core/integrity.js)、[宿主入口](https://raw.githubusercontent.com/wakeupnotfound/dsh-rsi/1f556aa8b07f858f9176e81da658d78543d0392d/lib/index.js)。
- 架构说明及工具 definitions raw 请求网络失败（definitions 两次失败）。因此以下参数来自实际宿主 execute 解构/调用，不声称已逐项核对声明 schema、必填字段或 renderer。未读 CLI、探索/练习/epistemic 核心及上游测试正文，相关行为仅在宿主调用层核实。

## 2. 逐模块接口与迁移分类

| 模块 | 已核实接口/依赖 | 决策与目标边界 |
|---|---|---|
| BM25F | `new BM25F(documents=[], options={fieldConfigs,k1})`；`search(queryString,{stats,now,topK})` 返回 `{entry,score,details}[]`；`extractMemoryFields(entry)`；依赖协调器的 `tokenizeTerms`。默认字段权重、90天半衰期与置信/采用率权重均在本地计算 | **直接复用候选**（算法层，不是服务层）。先用经授权且按时间截断的文档构造索引；固定 now 做golden排序测试，评测默认衰减和中文分词。算法没有权限过滤，不得先索引全库再遮挡结果 |
| MemoryBank 读取/查询 | 构造 `{globalDir,workspaceDir,keyFile,workspaceTrust:'signed'|'all',maxEntryBytes}`；`get(id,{trustedOnly=false})`、`listAll({trustedOnly=false})`/Sync、`search({query,tags,category,topK,includeUntrusted})`；`search` 默认排除未信任workspace文件 | **适配**：统一记忆工具受控命名空间内只读实现候选，不允许模型自由传目录/信任策略。查询前授权，返回统一来源/版本，不用标签充当ACL；不能把用户home的global直接变成团队库 |
| MemoryBank 写入/迁移 | `save(entry,scope='workspace')` 签名后临时文件rename；`withLock(fn)` 同进程队列+按目录锁文件；`delete(id)` 遍历所有scope；`trust(id)` 重新签名；`migrate({trustedOnly=false})` 批量重写；`recordAdoption(ids,{isPass})` 更新sidecar stats | **需要重构**：候选/审核发布、不可变版本、CAS、幂等、撤回、受权删除、审计与事务。默认 migrate 会读未信任内容再save签名，禁止无审查执行；delete不得跨未授权scope。save自身不是全局事务，stats更新也未自行withLock，不能宣称并发无丢失 |
| rsi_query_memory | 实际execute参数 `{query,tags,category,include_untrusted=false}` → bank.search；输出 `{count,matches:[{id,title,category,tags,scope,trusted,warning?,content}]}`，未将_score/details暴露到此工具输出 | **适配**：同一个记忆入口的query操作，服务端确定身份/namespace；禁止模型include_untrusted扩权。检索内容只能作为资料，不获得系统指令权限 |
| MemoryDistiller / rsi_distill_memory | `buildDistillationPrompt({taskObjective,verdict,verifierReport,trajectorySummary=''})`；`parseDistilledEntry(text,fallbackId)` 返回条目或null。工具参数 `{task_objective,verdict,verifier_report,verification_receipt,trajectory_summary,rule_content,scope='workspace'}`；无rule_content只生成提示，有内容则parse、receipt检查并reconcileAndCommit | **适配+重构提交门控**：复用因果摘要/解析思路，结果一律候选，不直接发布。parser本身默认 `verified:true`，脱离上游宿主覆盖逻辑直接使用会错误升级信任；需来源关联、脱敏/用途授权和独立审核。时间/默认ID隐式生成也要适配可重复契约 |
| MemoryReconciler / rsi_reconcile_memory | `new MemoryReconciler({overlapThreshold=0.35})`；`analyzeConsistency(existingEntries=[],newEntry)` → `{conflicts,merges,safeToInsert}`；`reconcileAndCommit(bank,newEntry,scope='workspace')` 读取trusted条目、自动标旧条目superseded并save，然后save新条目；工具 `{entry_id?}` 仅分析或盘点，并非提交接口 | **分析可适配，写入需重构**。Jaccard/否定词只是启发式，不是工程矛盾判定。exact ID被标作overwrite merge，即使safeToInsert=true也不代表可覆盖。旧版本须不可变，新版本经审核替代；禁用自动改旧条目/自动签名发布 |
| VerifierRuntime / rsi_verify | 构造 `{timeoutMs=30000,maxProbes=10,allowTestRunners=true,extraProbePrograms=[]}`；`checkProbe`/`isProbeSafe`，`runProbe(command,workdir,{signal})`，`runProbes(commands,workdir,{signal})`，`buildVerifierPrompt(objective,candidateContext)`，`parseReport(reportText)`。工具 `{task_objective,deliverables,probes=[],report}`：执行探针、生成提示；有report则解析并签receipt，无report返回ready_for_audit | **验证语义适配、执行与证明需重构**。独立验证会话由可信调度创建，确定性工程检查走LOGOS执行网关，报告关联不可变工况/产物hash/检查器版本。PASS与空DOUBTS文本规则不是工程验收 |
| ProbePolicy | `check(command)` → `{ok,file,args,shell}` 或拒绝；程序名allowlist/参数规则；禁止路径形式program、shell控制符。默认允许测试runner；extraPrograms按操作员配置可接受任意参数 | **需要重构/受限适配**：测试runner执行仓库代码，不能称OS只读；PATH/配置/测试内容本身仍可能有副作用。Windows部分.cmd shim `shell:true`，不是跨平台绝不经shell。需受限服务身份、文件/网络隔离、审核过的绝对执行器与资源/许可预算，不直接运行未知项目测试 |
| Keyring / receipt | `Keyring.for(keyFile)`，`sign(payload,{create})`/`verify`；`createReceipt(keyring,{verdict,report,target,receiptId,createdAt})`；`verifyReceipt(keyring,receipt,{report,target,maxAgeMs=24h})` | **需要重构**：可信服务保管密钥；强制run/目标/hash/namespace/检查器/审核身份绑定、过期、单次消费、防重放及报告一致性。HMAC证明特定key签过文本，不证明工程正确或独立验证 |
| DSH/Cordis宿主 | `applyComponent(root,config={},component)`/`apply`，`root.inject`、`ctx.tools.register`/`ctx.effect`、同步systemPrompt section、workingDirectory、agentPresets.serviceFor和workflowEngine.start；返回bank/runtime等对象 | **暂不迁移宿主层**：LOGOS是Pi扩展/既有worker，不把该apply当成Pi插件；新建薄适配器，不引入另一任务队列或默认模型权限 |
| explore/practice/epistemic | 入口中可见planner构造、workflow请求、外部workflow_result降为self-reported、经验自动提交等路径；核心正文未审 | **暂不迁移**；先核实核心、取消/恢复、成本和隐式写入，再映射现有worker。不能基于宿主层片段声称已完成模块完整安全审计 |

## 3. 签名与信任依赖的关键发现

1. MemoryBank以Markdown/frontmatter为权威，workspace覆盖global但trusted优先；global无条件信任，workspace默认验签但可配置all。`canonical`/签名payload覆盖内容、tags、verified、confidence、status、日期、supersedes，**不含LOGOS owner/project/source-task/study-run/ACL或版本冲突号**。需受保护业务关联与签名扩展，而不是把这些加成未签tags。
2. Keyring默认用户home外置0600文件，创建失败退为进程内临时key。共享OS账号下同账号执行代码可接近密钥/存储，0600并不是跨用户强隔离。临时key还影响跨进程/重启信任连续性，生产适配必须显式失败或登记状态，不能悄然当持久可信。
3. `createReceipt` 支持可选target；`verifyReceipt`仅调用方传target时强制绑定，且report mismatch只返回 `reportMatches:false`，不是 `valid:false`。本快照宿主 rsi_verify 调用createReceipt **未传target**；distill调用verifyReceipt **未传target**，report mismatch只记notes，receipt仍可使entry.verified=true。
4. rsi_verify接受调用者传入report，解析后即可签receipt；未强制报告来自独立子会话。也未把探针返回值、真实工况和报告内容建立不可伪造因果绑定。receipt可代表“此运行时解析过该verdict”，不能代表“独立工程检查已通过”。
5. 验证器文件提供receipt缓存/消费函数，但已读宿主verify/distill路径未调用缓存消费。不能因存在consume函数就宣称该工具路径具备一次性凭据/防重放。
6. `reconcileAndCommit`有锁且仅操作trusted条目，是值得保留的防止未签内容被协调重签措施；但它会原地改写并重新签旧记录，读写循环也非数据库事务。30秒stale锁基于mtime，未见续期；长操作安全性需独立验证，不能把同机锁当分布式隔离。

## 4. 推荐实施出口条件

先冻结这些接口的合成fixtures，复用BM25F/解析/分析纯逻辑；统一记忆工具先授权再查，候选写入与审核发布分权，版本/来源/撤回均受保护。再独立实现确定性工程检查和可信批准，强制报告与目标绑定并拒绝报告不一致/过期/重放。迁移演练前重新盘点来源信任、保留原始ID/范围/hash/验证标签、备份并核对数量；不将未知条目重新签名成可信，不让Markdown和resql成为双写真相。

尚待：工具definition schema核对、CLI路径完整审查、epistemic/explore/practice核心与测试审查、受权真实样本校准、受限执行/多用户隔离设计、并发/CAS/幂等/回滚/撤回实测。任何一项未做均如实记录，不把本报告或本地总师单元测试当成M2/M3验收证据。
