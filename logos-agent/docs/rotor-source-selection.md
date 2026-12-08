# LOGOS 旋翼 CFD 原型来源筛选（只读研究）

日期：2026-11-20。目标：替换空气管流为真正旋转叶片案例，形成低成本、可重跑、带推力/扭矩/收敛检查的 Web 演示。本文仅核对公开页面/文本；未安装依赖、启动 solver、下载并验证二进制网格、部署或修改旧案例入口。

最低要求沿用[基线计划](<simulation-baseline-roadmap.md#L84-L107>)：几何/单位/旋向/工况明确，输出 T、Q、P=QΩ、质量守恒与收敛，区分数值回归和实验验证；MRF 单工况不是完整非定常旋翼验证。

## 结论

**若必须是无人机/直升机意义的开放旋翼：首选 NASA Caradonna–Tung 低速悬停原型继续准备，暂不承诺一键可运行。** 它几何简单、权威参考和公共使用说明明确，优于拿空气管或风扇冒充旋翼；但需从原报告复核图示尺寸/截断/桨距约定，编写参数化实体/网格，且不能把只有压力/推力参考说成扭矩已实验验证。

**若首要目标是最快跑通 Fluent 自动化：ANSYS 官方轴流风扇 MRF 是最完整的技术样板，但必须标成“短风道轴流风扇”，不能擅自替代用户要求的开放旋翼。** 可以复用其流程设计，不原样运行八核五工况作为低成本演示。

**APC 10×4.7 Slow Flyer + UIUC 数据作为小型无人机桨候选**：参考 T/P 资料最好取得，但本次只证实了近似弦长/扭角，不足以构造可信 CFD 实体。没有完整截面/厚度就不补造翼型后称原型重现。

## 候选 1：NASA Caradonna–Tung 悬停模型旋翼（推荐研究对象）

### 已核实来源与内容

- [NASA NTRS 原始报告条目，NASA-TM-81232 / 19820004169](https://ntrs.nasa.gov/citations/19820004169)：HTTP 200；题名 *Experimental and analytical studies of a model helicopter rotor in hover*，Caradonna/Tung，1981。页面明确 Distribution=Public、Copyright=Work of the US Gov. Public Use Permitted。
- [NASA 官方全文 OCR](https://ntrs.nasa.gov/api/citations/19820004169/downloads/19820004169.txt)：HTTP 200，实际阅读实验章节和图题/附录片段。
- [NASA 官方 PDF 链接](https://ntrs.nasa.gov/api/citations/19820004169/downloads/19820004169.pdf)：NTRS 明确列出可下载；本轮未取得/视觉核验 PDF，也未宣称已下载 CAD。
- [NTRS 查询元数据](https://ntrs.nasa.gov/api/citations/search?q=Caradonna%20Tung&page.size=3)：确认 downloadsAvailable=true、公共分发/政府作品许可元数据。该许可适用于本报告，不能自动覆盖任意第三方 CAD/网格或标识。

几何：两片可手动调桨距的叶片，NACA 0012，无扭转、无锥度，展弦比 6，0.5°预锥；实验具有专门排气布置以减少室内回流。图 1 OCR 出现 7.5 ft、6 in 尺寸，但图文布局/OCR有误差，本轮**不据此冻结半径、根部截断或几何尺寸**，需人工视觉复核原图和定义再写清单。

参考工况：图 4 OCR 可识别 collective=8°、1250 rpm、tip Mach≈0.439、CT≈0.00459；另有1750/2250/2500 rpm。Figure 6另一组图题CT≈0.00460，不能混合图号当同一个精确基准。低速1250 rpm、8°可作初选，正式实施需逐图核对密度/温度、Ω和CT定义。

参考：弦向 Cp、径向载荷、叶尖涡轨迹与强度，附录有压力数据。报告的“计算误差小于5%”是原作者特定理论/实测比较，不是 LOGOS 验收阈值。未证实本报告提供独立扭矩 Q 实验表；Q 和 P 可输出并做数值检查，不能标为已通过扭矩实验验证。

### 可重跑实现与障碍

1. 先人工核对 PDF 图1与选定工况，生成带来源的参数表，固定桨距/轴向/旋向与单位。
2. 参数化 NACA0012 实体，建开放远场和旋转域；先小网格稳态 MRF、单一低速工况，预算建议1–4核（建议而非已证实许可/耗时）。完整两叶或周期扇区需按几何/边界一致性决定，不能未经评估省略桨毂和根部再称原始试验精确重现。
3. 记录可压缩/粘性/湍流选择与Re/Mach依据；CT、Cp与参考逐项匹配；做至少两级网格与外边界敏感性。
4. 尚缺：验证过的实体/网格、完整参数核对、可信Q参考、Fluent26.1 API适配与实际耗时。**不是现成一键下载工程。**

## 候选 2：ANSYS 官方 Axial Fan Performance Curve Workflow（自动化模板，不等同开放旋翼）

- [官方教程](https://fluent.docs.pyansys.com/version/stable/examples/00-fluent/axial_fan_performance_curve_workflow.html)：HTTP200，短风道轴流风扇；完整代码包含网格导入/check、MRF、SST k-omega、报告/参数化、CSV和性能曲线。
- [官方源码](https://raw.githubusercontent.com/ansys/pyfluent/main/examples/00-fluent/axial_fan_performance_curve_workflow.py)：HTTP200，SPDX MIT；main会变化，正式采用需固定提交与hash。源码与stable网页CSV导出路径已有细节差异，不要混用。
- [PyFluent MIT License](https://raw.githubusercontent.com/ansys/pyfluent/main/LICENSE)；[example-data MIT License](https://raw.githubusercontent.com/ansys/example-data/master/LICENSE)：实际读取。复制/分发保留版权和许可；Fluent solver商业许可另行验证。
- [官方数据目录 API](https://api.github.com/repos/ansys/example-data/contents/pyfluent/axial_fan_performance_curve)：确有mesh/case/data，**API显示133字节是LFS指针，不是完整网格**。
- [mesh raw链接](https://raw.githubusercontent.com/ansys/example-data/main/pyfluent/axial_fan_performance_curve/axial_fan.msh.h5)：本轮HTTP200实际仅返回LFS指针，声明真正文件size=13,121,108字节、SHA256=`24d61debdd8501daf7546f7680e5bf95f2f1b1c18f01b1445df5b1ee56ff71d1`。本轮未验证LFS内容端点可用，不能将指针保存后当作成功下载网格。

已核实设置：steady pressure-based；MRF zone `rotating-fan`，Y轴，155.534 rad/s（约1485.25 rpm）；SST+curvature correction/Kato-Launder；入口total gauge0Pa，出口设计点25/50/125/150/200Pa。示例默认GUI、8核、每点2500迭代、5设计点，**并非低成本默认配置**。

输出：体积流量、总压到静压差和 `fan-walls` torque，性能曲线。没有叶片CAD/完整建模步骤，现成mesh路线不能宣称从几何重新网格已完成。也没有本轮取得的独立实验推力/扭矩参考数值。需增轴向叶片受力T与P=QΩ，**不要把风道质量流量或压升直接称开放旋翼推力**。教程中扭矩报告未显式固定旋转轴/中心，应实施时与Y轴MRF一致核实，不能默认正确。

实施建议：先验证LFS真实网格和版本，单工况headless/reduced-core预算实测；若改二阶离散、核数或边界，作为有记录的改编，不宣称逐项复刻官方结果。可作工程工具链模板或明确标注风扇备选，需要用户接受对象差异。

## 候选 3：UIUC APC 10×4.7 Slow Flyer（小型无人机桨，完整几何仍待补）

- [UIUC 总数据库](https://m-selig.ae.illinois.edu/props/propDB.html)、[Volume1说明与索引](https://m-selig.ae.illinois.edu/props/volume-1/propDB-volume-1.html)：HTTP200。小UAV现货桨推力/扭矩测量，部分几何为近似数字化。页面要求使用更新后的在线修正数据，不用旧论文表代替。官网给推荐引用。
- [10×4.7几何文本](https://m-selig.ae.illinois.edu/props/volume-1/data/apcsf_10x4.7_geom.txt)：HTTP200，18站r/R、c/R、beta；例如0.75站c/R=0.197、beta=10.27°。**没有翼型坐标、厚度、桨毂和完整CAD**。
- [静态数据](https://m-selig.ae.illinois.edu/props/volume-1/data/apcsf_10x4.7_static_kt0835.txt)：HTTP200，2377–6528rpm的CT/CP；4029rpm给CT=0.1158、CP=0.0466，可选作无需插值的初始低速点。D=10in=0.254m，正式建模还需确认叶片/旋向和完整截面。
- [APC Geometry Data](https://www.apcprop.com/propeller-technical-data/)、[APC Downloads](https://www.apcprop.com/technical-information/file-downloads/)：页面HTTP200，但本轮提取正文被导航截断；未核实对应型号PEO或CAD下载内容。UIUC总页指向APC的PE0/PEO文件，但**不能因此声称已取得完整三维几何**。

系数约定应固定：n=RPM/60，T=CT ρ n² D⁴，P=CP ρ n³ D⁵，Q=P/(2πn)，CQ=CP/(2π)。这是由参考系数推导Q，不是独立于功率数据的第二份实验验证。物性与测试条件从论文核实后再算N/Nm/W。

许可：UIUC页面有版权声明和推荐引用，未见明确CC/MIT式资料再分发授权；APC数据许可尚未核实。可以引用来源并研究，但公共GitHub打包几何/表格/视频前应核对或征得许可；“公开可下载”不等于允许任意再分发。

## 所有候选的验收与交付门槛

- 首次只做一个低成本工况，记录许可、软件版本/核数、网格单元数、内存/耗时。未实测前不承诺分钟级或一键成功。
- 固定输入和来源hash；输出本次几何/网格、设置、T/Q/P及系数定义、残差与T/Q历史、质量净流量、图表、检查JSON及日志。
- 收敛规则在正式比较前登记：残差、质量守恒、最后窗口T/Q漂移及网格敏感性；不要把2500迭代数当收敛，也不要看完结果后改阈值。
- 外部参考缺项标unknown；没有Q实验就不宣称Q实验通过；MRF不展示为已验证瞬态涡结构或完整旋翼气动。
- Web“建议演示指令”只有在资产真实取得、脚本固定并实际重跑通过后才可写成具体一键入口；找不到文件/下载失败明确阻断，不回退到空气管或捏造几何。

## 本次真实获取障碍

1. 曾探测的Ansys Help rotating页面及旧NASA rotorcraft/ROBIN路径返回404，不作为下载依据。
2. 一个PyFluent旧mixing_elbow页返回503；官方examples索引与axial-fan页随后HTTP200，报告以成功页面为准。
3. NASA全文OCR错误多（NACA被识为NXCA，图表数值亦有误）；必须视觉核对PDF，不能从OCR冻结工程阈值。
4. ANSYS网格只确认LFS指针，未下载二进制；APC页面未得到完整资源链接；UIUC几何仅弦长/扭角。三个候选当前均未成为LOGOS已跑通旋翼CFD案例。
