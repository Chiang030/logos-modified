# Text-to-CAD 建模能力分析与 LOGOS Skill 接入计划

- 状态：**分析与实施计划，未安装、未接入、未运行上游模型**。
- 分析日期：2026-11-14。
- 对象：[earthtojake/text-to-cad](https://github.com/earthtojake/text-to-cad)。
- 固定分析基线：[commit 337ac4e3c820d37b14eff30f337f82fbf75343c6](https://github.com/earthtojake/text-to-cad/commit/337ac4e3c820d37b14eff30f337f82fbf75343c6)，仓库版本 **0.11.10**。实施时应重新检查安全修复、制品及依赖可用性，而不是永久冻结旧版。
- 方法：读取上游 README、CAD Skill、Python 包元数据、CLI/MCP/遥测/更新/状态目录源码及安全说明；核对 LOGOS 当前加载与运行代码。上游自述与源码说明不等于在 LOGOS 上实测成功。

## 1. 结论

推荐将它接成 **`text-to-cad` Skill + 固定版本的独立 Python 运行环境 + 项目级执行适配层**。首期只接参数化建模、修改、检查与导出，复用 LOGOS 已有的 STEP/GLB 文件预览；不整套导入对方的安装器、网页或全部制造/仿真技能。

这不是一个独立训练好的文本生成 CAD 神经网络。已读实现的主要链路是：**宿主智能体理解需求并生成 Python → build123d 操作 CAD 内核 → cad-server 构建并保留文档 → 检查、导出和显示**。接入无需先训练模型或下载专用神经网络权重，但需要能可靠生成代码的 LOGOS 模型及实际 CAD 运行依赖。

仅复制 `SKILL.md` 不足以获得建模能力；仅安装 Python 包也不足以形成可靠的工程闭环。

## 2. 能力由什么组成

| 层 | 上游实际组成 | 职责 | LOGOS 接入方式 |
|---|---|---|---|
| 语言与规划 | 使用宿主 agent，并非单独的文本生成模型服务 | 理解需求、澄清尺寸、写/改代码、调用工具 | 沿用 LOGOS 当前模型配置和计量，不另设一套模型密钥 |
| 技能与参考 | `skills/cad` 及建模、装配、导出、校核等 references | 告诉 agent 如何生成可执行且可验证的模型 | 选择性改编为 LOGOS 的 `text-to-cad` Skill，保留来源/许可 |
| 参数化表示 | Python helper、`@model`、build123d shape/Compound | 参数、草图/特征、布尔、装配、关节与配置 | 保存可编辑 `.py` 和参数来源；不要仅交付 STL |
| 几何内核 | build123d、OCP/OpenCascade | 精确 B-rep、实体、曲面及几何运算 | 独立环境，不能混入现有 FreeCAD/ANSYS Python |
| `cad` 库 | 文档模型、构建协议、XCAF/XBF、导出与检查 | 模型文档、身份、元数据、几何操作 | 与 `cad-server` 同版本；源代码仍是可重建的事实源 |
| `cad-server` | `cad` CLI、常驻 daemon、warm workers、缓存 | 构建、增量重建、导出、inspect/snapshot、查看器 HTTP 服务 | 由 LOGOS 控制状态目录、生命周期和资源，不允许全用户共用裸默认状态 |
| `cad-mcp` | stdio 到 CAD server 的薄桥接 | 向支持的 agent UI 显示/读取视图 | 可选，首期不依赖 MCP Apps 卡片 |
| 查看器 | 上游 Web/MCP UI | 实时模型、选择、标注、Quick Edit | 首期导出 STEP/GLB/PNG 给现有 LOGOS 文件面板 |
| 下游扩展 | DFM、工程图、FEA、PCB、渲染、机器人 | 制造规则、PDF/DXF、CalculiX、KiCad、Blender、MuJoCo 等 | 分期选配，避免覆盖 LOGOS 现有 ANSYS/KiCad/Blender 能力 |

来源：[上游总览](https://github.com/earthtojake/text-to-cad/blob/337ac4e3c820d37b14eff30f337f82fbf75343c6/README.md)、[CAD Skill](https://github.com/earthtojake/text-to-cad/blob/337ac4e3c820d37b14eff30f337f82fbf75343c6/skills/cad/SKILL.md)、[cad-server 结构](https://github.com/earthtojake/text-to-cad/blob/337ac4e3c820d37b14eff30f337f82fbf75343c6/packages/cad-server/README.md)。

### 2.1 建模能力的边界

适合优先验证：尺寸驱动的机械零件、孔/槽/壳/圆角/阵列、简单装配和重复改型。上游还提供关节、运动配置、干涉检查和制造约束，但不应在最小接入阶段一并承诺全部稳定。

必须区分：

- 可编辑 Python 参数模型，不等于 SolidWorks/Mechanical 原生 GUI 特征树。
- STEP 保存交换几何，不保证保留原建模代码和全部设计意图。
- XBF 保存 XCAF 文档，不是恢复所有源码的替代品；源码与输入必须单独保存。
- STL/GLB 主要用于网格/显示，不能冒充精确 B-rep 或制造验收。
- 无尺度图片不能决定准确尺寸；复杂自由曲面、整机、多零件大装配不属于首期保证范围。
- DFM 的一般规则、FEA 的假设结果，都不是实际工厂认可或产品安全认证。

### 2.2 当前命令与 MCP 的职责

在分析基线中，主要工作使用：

```text
cad doctor --check
cad run <model.py>
cad model inspect <document-id> --json
cad model export <document-id> <output.step> <output.glb>
cad model snapshot <document-id> <output.png>
cad model interference <document-id> --json
```

以上是要适配和验证的上游接口，不是本轮已执行的命令。`cad run` 不等于自动生成 STEP；默认文档需要显式 export 才能成为 LOGOS 可下载文件。带 `--tolerance` 的 STL/GLB/3MF 导出应与 STEP/XBF/DXF 分开，否则当前版本可能拒绝整个混合导出。

**0.11.10 已移除 `cad_export`、`cad_inspect`、`cad_snapshot` MCP 工具**；相关操作改走 CLI。MCP 中的 `cad_show`/`cad_open`/`cad_view`/`cad_screenshot`主要围绕宿主查看器，并非一个通用“prompt→CAD”的建模 RPC。不同宿主协商出的工具列表可能不同。

来源：[本次发布差异](https://github.com/earthtojake/text-to-cad/commit/337ac4e3c820d37b14eff30f337f82fbf75343c6)、[MCP server 源码](https://github.com/earthtojake/text-to-cad/blob/337ac4e3c820d37b14eff30f337f82fbf75343c6/packages/cad-server/src/cad_server/mcp/server.py)。

## 3. 依赖与安装策略

### 3.1 首期需要的依赖

| 项目 | 已核实的版本/要求 | 接入判断 |
|---|---|---|
| Python | `cad`、`cad-server`、`cad-mcp` 均要求 ≥3.13 | 新建独立环境；优先验证3.13，不能重用旧仿真环境作假设 |
| 核心版本 | `cad==0.11.10`、`cad-server==0.11.10` | 同版本固定；optional MCP 同样固定 |
| 建模扩展 | `cad[build123d]` | 首期必需；不能只安装无内核的 server |
| build123d | ≥0.13.0、<0.14 | 上游触及内部接口，升级必须回归 |
| OCP | `cadquery-ocp-novtk>=8.0,<8.1` | 上游直接调用 OCCT API；与现有工具环境隔离 |
| NumPy | ≥2、<3 | 明确依赖，不可沿用“去掉NumPy即可”的旧场景结论 |
| 其他 | bd_materials、threejs-materials、matplotlib、shapely、ezdxf、Pillow、SciPy | 由核心扩展带入，锁定解析结果并记录维护成本 |
| uv | server 依赖 ≥0.7 | 上游用于准备模型执行环境；预热后限制运行期意外联网 |

上游 MCP 示例选用 Python3.14，不表示只能3.14；是否在服务器上可用须实测。基础建模是 CPU CAD 运算，不是必须使用大模型 GPU 推理；快照/可视化仍需测试无显示器环境下的 OpenGL/Xvfb 等依赖，不能把“无窗口”理解为完全没有图形运行库。

上游安装文档估计 CAD 内核约240MB下载、620MB落盘，仅是其当时的基线，不包括所有extras、多个环境和持续文档缓存。LOGOS服务器最近记录的磁盘压力较高，**实施前必须重新测量**，不能直接按历史剩余空间安装。

来源：[cad依赖](https://github.com/earthtojake/text-to-cad/blob/337ac4e3c820d37b14eff30f337f82fbf75343c6/packages/cad/pyproject.toml)、[server依赖](https://github.com/earthtojake/text-to-cad/blob/337ac4e3c820d37b14eff30f337f82fbf75343c6/packages/cad-server/pyproject.toml)、[安装过程](https://github.com/earthtojake/text-to-cad/blob/337ac4e3c820d37b14eff30f337f82fbf75343c6/docs/install.md)。

### 3.2 不采用全局一键安装

不直接执行上游 `curl | sh` / PowerShell `iex`。其安装器会查找和更新多个 agent 客户端、写入启动器、设置插件及切换CAD服务，并不只安装一个 LOGOS Skill。

实施方案：下载固定版本制品→核对来源与hash→在LOGOS专用环境安装必要包→只为LOGOS生成启动包装→完成预热及禁联网复测。是否增装extras逐项审批；不默认安装Blender、MuJoCo、CalculiX或nightly KiCad副本。

MIT允许改编并保留版权与许可；各依赖须分别检查。特别是CalculiX/Blender等可选项的许可和分发条件不能被“上游MIT”一笔带过。首期不把大依赖直接塞入每个平台VSIX。

来源：[MIT许可](https://github.com/earthtojake/text-to-cad/blob/337ac4e3c820d37b14eff30f337f82fbf75343c6/LICENSE)、[安全与安装说明](https://github.com/earthtojake/text-to-cad/blob/337ac4e3c820d37b14eff30f337f82fbf75343c6/SECURITY.md)。

## 4. 与 LOGOS 现有能力的衔接

### 4.1 路由：保留 SolidCraft 默认，新增明确选择

当前 [SolidCraft Skill](../pi-domain/skills/solidcraft/SKILL.md)与[追加提示词](../pi-domain/prompts/append.md)明确要求CAD建模走SolidCraft。单独新增一个触发范围同样宽泛的`cad` Skill，会让两条规则打架。

建议：

- 新Skill命名 **`text-to-cad`**，触发词明确包含“Text-to-CAD”“build123d”“用Python参数化建模”；不抢所有CAD请求。
- 修改全局规则，增加“用户明确选择Text-to-CAD时，使用其Python源码为可编辑源、STEP为交换格式”的显式例外。
- 继续用SolidCraft处理其已有原生项目和默认构型工作流；禁止自动将 `.solidcraft` 强制迁移为Python模型。
- 现有Python/build123d项目继续用对应后端，不因重开会话变更源文件类型。
- 以后若要让它成为默认建模器，必须经过同一组算例的成功率、修改稳定性、耗时及交付质量对比，而不是靠提示词替换。

### 4.2 验证：复用 FreeCAD，但正确描述独立性

现有 [FreeCAD Skill](../pi-domain/skills/freecad/SKILL.md)可复核导出的STEP：实体数、有效性、包围盒、体积、特征尺寸和几何差异。它是独立进程/工具链检查，但FreeCAD与build123d可能都使用OpenCascade，**不能把它称为完全不同算法内核的证明**。

重要尺寸还应与解析公式、约束清单和设计意图对照；不能只看截图，不能用“体积大于零”作为全部验收。

### 4.3 展示：复用现有网页，暂不嵌入上游 Viewer

首期写出项目内STEP、GLB和必要PNG，沿用LOGOS鉴权文件下载与右侧预览。无需新增公共CAD端口。

上游默认给出的`http://127.0.0.1:<port>/...?token=...`指服务器本机，远端用户浏览器的localhost不是它；携带token的链接也不应进入聊天记录或公共日志。其Viewer凭据有广泛的本地文件访问能力，不能简单绑定0.0.0.0或把共享token转给所有网页用户。

后续若需要面/边拾取、精确测量、标注到代码、Quick Edit，再单独设计LOGOS鉴权代理与项目访问约束，不把iframe嵌入当完成整合。

## 5. 建议的 Skill 与适配器结构

以下是**计划新增**的目录，不是已安装文件：

```text
logos-agent/
├── pi-domain/skills/text-to-cad/
│   ├── SKILL.md
│   ├── references/
│   │   ├── modeling.md
│   │   ├── assemblies.md
│   │   ├── validation.md
│   │   ├── exports.md
│   │   └── troubleshooting.md
│   ├── templates/
│   │   ├── part.py
│   │   ├── assembly.py
│   │   └── checks.py
│   ├── UPSTREAM.md
│   └── LICENSE
├── integrations/text-to-cad/
│   ├── runner.py
│   ├── environment.lock
│   ├── doctor.py
│   └── tests/
└── docs/text-to-cad-integration-plan.md
```

### Skill的固定执行纪律

1. 需求澄清：单位、坐标、关键尺寸、制造方式、材料、禁改项；缺失的关键参数询问，不臆造。
2. 查环境：明确cad版本/解释器/内核可加载/导出可用，不自动运行有修复副作用的doctor或setup。
3. 建模规划：参数表、特征顺序、预期实体数/包围盒/关键尺寸、检查点。
4. 生成源码：Python为事实源；参数集中且可追溯，模型与验证分开。
5. 受控执行：通过薄适配层调用固定环境，记录输入、版本、退出码和产物。
6. 校核：读取真实几何测量；失败缩小到具体特征修复，不偷偷删圆角、放大孔或改变单位。
7. 交付：显式导出，重开STEP检查；给项目内链接，列出通过/失败/未测项目。

### 适配层的边界

适配层只负责环境、项目目录、可观测状态和生命周期，不重新实现CAD算法，也不再包一层LLM。

- 拟定接口：`doctor`、`build`、`inspect`、`export`、`snapshot`；可选`interference`。
- 入参只接受受控项目路径、模型ID及允许选项；不将用户文字拼接shell。
- 返回结构化结果：`status`、`stage`、`exit_code`、`model_id`、`artifacts`、`measurements`、`checks`、`errors`、`duration`及版本。
- 区分`build_succeeded`、`validation_passed`、`export_succeeded`；`not_checked`必须保留，不能当成功。
- `cad run`默认可根据import/脚本metadata安装依赖，运行包装应使用已预热/锁定依赖与明确offline策略；额外依赖不能由提示词悄悄安装。

### 项目产物布局

遵守现有[项目布局Skill](../pi-domain/skills/logos-project-layout/SKILL.md)，不另建一套不可追踪的输出系统：

```text
models/<case>/
  model.py             # 可编辑源
  design-spec.json     # 单位、参数来源、约束和禁改项（拟新增约定）
  checks.py            # 几何验收
  exports/model.step
  exports/model.glb
reports/<case>/
  validation.json
  preview.png
```

后端runtime/state/cache放在服务器专用状态目录，不混入公开模型交付。涉及后续仿真时衔接现有study/run快照，生成几何不等于完成仿真。

## 6. 安全、状态与服务生命周期

| 风险 | 需要落地的措施 |
|---|---|
| 上游默认开启遥测 | 子进程环境设置`CAD_TELEMETRY=0`、`DO_NOT_TRACK=1`；启动前验证daemon也继承，不能仅关闭CLI |
| 上游默认自动更新 | `CAD_UPDATE_CHECK=0`及受控状态中的automatic=false；锁定版本，更新前回归。当前patch还移除了MCP工具，更不能依赖版本号保证兼容 |
| 一台机器/账号共享状态 | 使用`CAD_STATE_DIR`、`CAD_CACHE_DIR`、`CAD_ENGINE_DIR`和独立端口；按项目/会话策略隔离文档ID和缓存；仍不等于OS安全隔离 |
| 生成代码具有账号权限 | 首期只面向受信团队，受限执行环境/资源、依赖白名单、无生产凭据；AST扫描不是沙箱 |
| 后台build在CLI超时后继续 | 明确拥有者和取消协议，超时先查询状态，不能直接重复执行；不得全局cad stop影响别的项目 |
| 与LOGOS后代进程清理冲突 | 验证正常结束/取消/worker重启路径；项目CAD daemon由受控manager启动，不靠工具shell随意daemonize |
| 默认缓存不自动淘汰全部文档 | 设置配额/并发/保留策略与监测；清理前确认文件属衍生缓存，不删用户源模型 |
| Viewer token越权 | 首期不暴露原生viewer；仅发布LOGOS鉴权项目内导出，不回传token链接 |
| 快照无头环境失败 | 检查图形库/Xvfb；快照失败与几何构建失败分别报告，不以空PNG判通过 |

源码依据：[遥测开关](https://github.com/earthtojake/text-to-cad/blob/337ac4e3c820d37b14eff30f337f82fbf75343c6/packages/cad-server/src/cad_server/cli/telemetry.py)、[自动更新](https://github.com/earthtojake/text-to-cad/blob/337ac4e3c820d37b14eff30f337f82fbf75343c6/packages/cad-server/src/cad_server/auto_updates.py)、[状态目录实现](https://github.com/earthtojake/text-to-cad/blob/337ac4e3c820d37b14eff30f337f82fbf75343c6/packages/cad/src/cad/engine/places.py)、[安全模型](https://github.com/earthtojake/text-to-cad/blob/337ac4e3c820d37b14eff30f337f82fbf75343c6/SECURITY.md)。

LOGOS现有[任务执行器](../web/worker/runner.ts)在任务结束时清理后代进程，不能未经测试就声称上游warm服务可长期复用。建议MVP先使用由适配器管理的项目专用服务，每次任务完成/取消明确释放；跨轮热缓存作为第二阶段优化。

## 7. 分阶段执行计划与出口条件

| 阶段 | 工作 | 交付/出口条件 |
|---|---|---|
| P0 版本与范围冻结 | 确认0.11.10或实施时选定修正版；必要依赖/许可证/网络/磁盘预检；CAD路由与安全策略确认 | 版本manifest、依赖锁定方案、可回滚安装方案；不改变现有CAD默认后端 |
| P1 最小运行环境 | 在隔离环境安装cad/server+build123d，预热核心；禁遥测/更新；验证doctor --check、简单构建、STEP导出、stop | 一个尺寸已知的实体能生成、导出、重开；不修改其他客户端配置 |
| P2 Skill与适配器 | 改编cad核心指导、模板、错误表；实现薄runner、状态路径和结构化结果；增加SolidCraft显式例外 | LOGOS能选中text-to-cad并调用真实工具；缺环境时报明确不可用，不自动降级 |
| P3 几何与改型验收 | 单零件、参数修改、装配、负例；FreeCAD独立复核；记录代码和产物hash | 所有硬尺寸/实体/导出检查通过，负例确实失败；不是仅截图好看 |
| P4 LOGOS网页闭环 | 从真实会话提出需求→生成→修改→检查→STEP/GLB显示与下载；两项目并发/取消/重启检查 | 不串模型、不泄露token、不残留失控进程；原SolidCraft工作流无回归 |
| P5 灰度发布 | 先只对明确点名场景启用；打包Skill资源、文档、诊断；备份与回滚 | 真实用户完成至少一轮建模+改型，验收记录完整，再扩大默认触发范围 |
| 后续可选 | DFM、工程图、关节/运动、MCP Apps精确交互、其他extras | 分别单独验收，不用CAD成功替代FEA/制造通过 |

先做P0–P3，再决定上线。此处不给未测环境承诺小时数；安装可用性、原生wheel/图形环境和会话隔离会影响实际工期。

### 第一批验收算例

1. **带中心孔板**：60×40×10 mm、通孔半径8 mm；检查单实体、包围盒、孔径/孔贯通，以及解析体积`24000−640π ≈ 21989.3807 mm³`。
2. **参数改型**：孔半径改为9 mm，外形尺寸保持；体积变化`170π ≈ 534.0708 mm³`；重开导出并测实际孔径，不仅检查脚本常量。
3. **小型支架**：明确壁厚、孔距、圆角和方向；验证孔位置与最小壁厚，不以COM或截图替代特征测量。
4. **简单装配/故意干涉**：正确版本检查净空；故意将两个零件穿插，确认干涉检查失败；配合接触与意图性重叠单独记录。
5. **错误与生命周期**：无效参数、布尔/圆角失败、导出失败、缺依赖、超时取消、两个项目同名脚本、服务重启、断网重跑已锁环境。

建议的几何数值阈值先作为项目配置，例如直接尺寸误差≤0.01mm、体积相对误差≤0.1%；具体容差应与设计尺度、内核精度及工艺要求一起确认。性能记录冷启动/热改型耗时、峰值内存、导出体积，不在实测前编造速度提升。

## 8. LOGOS具体接入位置

- [CLI启动器](../bin/logos.mjs)已经通过`--skill`加载整个技能目录，新增目录可进入现有发现机制，需验证新会话实际可见。
- [Web runtime](../web/worker/runtime.ts)也显式加载同一skills目录；服务/会话何时重载要实测，不必为纯Skill文档宣称一定重启整个网站。
- [插件打包](../vscode-extension/scripts/prepare-runtime.mjs)复制pi-domain目录，可带入Skill与参考；专用CAD Python环境不在此复制范围，不能称“安装VSIX即自带CAD内核”。
- [内置技能说明](builtin-skills.md)应增加入口和依赖边界。
- [SolidCraft技能](../pi-domain/skills/solidcraft/SKILL.md)、[追加提示词](../pi-domain/prompts/append.md)、[项目布局规则](../pi-domain/skills/logos-project-layout/SKILL.md)必须协调默认与显式选择。
- 如启用可选MCP，只合并text-to-cad条目，不覆盖现有MCP配置；[Web运行时](../web/worker/runtime.ts)会复制宿主MCP配置到会话，必须核验解析和环境继承。

## 9. 本轮结论与下一步

本轮只做了固定源码分析与计划，未证明这套工具在LOGOS服务器已安装、可用或比SolidCraft效果更好。推荐批准后从 **P0–P1的隔离验证**开始，再实现Skill和参数改型验收；不从全局安装器或整套Viewer迁移开始。
