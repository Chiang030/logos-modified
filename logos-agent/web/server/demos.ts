import { randomUUID } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join, resolve } from "node:path";
import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Store, User } from "./store.ts";
import type { WorkspaceFiles } from "./files.ts";
import { body, json } from "./http.ts";
import { HttpError } from "./errors.ts";

const evidenceRoot = fileURLToPath(new URL("../../examples/validated-demos/", import.meta.url));
interface Demo { id: string; name: string; summary: string; limits: string; prompt: string; files: [string, string][]; root?: string; }
const publicDemos: Demo[] = [
  { id: "structure", name: "结构 · 钢悬臂梁", summary: "真实 MAPDL BEAM188 求解，位移误差 0.124%，支座力/力矩平衡通过。", limits: "一维梁单元，不是三维实体或 Workbench GUI 验收；未提取实体应力场。",
    prompt: "先阅读 DEMO.md 和 STRUCTURE_VALIDATION.md，检查原始结果与解析解。若要求重跑，先核实软件和许可，在新目录执行单核算例，不覆盖已有证据；将新的结果、日志和验收报告复制回本项目，再提供项目内下载链接。",
    files: [["structure_demo.dat", "structure_demo.dat"], ["structure_demo.sh", "structure_demo.sh"], ["structure_demo.py", "structure_demo.py"], ["STRUCTURE_VALIDATION.md", "STRUCTURE_VALIDATION.md"], ...["results.csv", "comparison.json", "cantilever.rst", "cantilever.db", "solve.log"].map(name => [`evidence-structure/final/${name}`, `results/${name}`] as [string,string])] },
  { id: "air-pipe", name: "气动 · 低速空气管流", summary: "真实 Fluent 双网格求解，细网格压降误差 0.043%，两网格差 0.130%。", limits: "二维轴对称低马赫内部层流，不是翼型升阻力算例，也不是三网格 GCI 认证。",
    prompt: "先阅读 DEMO.md 和 CFD_VALIDATION.md，核对 coarse/fine 报告和失败尝试说明。若要求重跑，先核实 Fluent/PyFluent 入口和许可，使用新目录、单核和记录中的稳定求解控制，不改几何与物性；完成后核对残差、质量守恒及解析压降，并将产物保存回本项目。",
    files: [["fluent_air_pipe.py", "fluent_air_pipe.py"], ["check_cfd_reports.py", "check_cfd_reports.py"], ["CFD_VALIDATION.md", "CFD_VALIDATION.md"], ...["strict", "fine-stable"].flatMap(grid => ["pipe.msh", "pipe.cas.h5", "pipe.dat.h5", "reports.json", "run.log"].map(name => [`evidence-cfd/${grid}/${name}`, `results/${grid}/${name}`] as [string,string]))] },
  { id: "kicad-led", name: "KiCad · 5V LED 小板", summary: "真实原理图 ERC、网表、PCB 一致性/DRC、Gerber、钻孔和 STEP 导出通过。", limits: "自定义演示封装，默认 DRC 未涵盖所有制造规则；STEP 为板体，不是元件装配。",
    prompt: "先阅读 DEMO.md 和 KICAD_FULL_VALIDATION.md，查看原理图、PCB、ERC/DRC 与网表，确认 LED 1=K、2=A。若要求重跑，在新目录复制演示板并执行 KiCad 检查及制造导出，保留完整报告；不把演示封装当量产设计，也不覆盖已有证据。",
    files: [["kicad_full.py", "kicad_full.py"], ["check_kicad_full.py", "check_kicad_full.py"], ["KICAD_FULL_VALIDATION.md", "KICAD_FULL_VALIDATION.md"], ...["led.kicad_sch", "led.kicad_pcb", "led.kicad_pro", "sym-lib-table", "expected-nets.json", "led.xml", "erc.json", "drc-parity.json", "led.step", "drill/led.drl", "gerbers/led-F_Cu.gtl", "gerbers/led-B_Cu.gbl", "gerbers/led-F_Mask.gts", "gerbers/led-B_Mask.gbs", "gerbers/led-F_Silkscreen.gto", "gerbers/led-Edge_Cuts.gm1"].map(name => [`evidence-kicad-full/full-v3/${name}`, name] as [string,string])] },
];
function loadDemos(): Demo[] {
  const manifest = process.env.LOGOS_PRIVATE_DEMOS_MANIFEST;
  if (!manifest) return publicDemos;
  const raw = JSON.parse(readFileSync(manifest, "utf8")) as { demos?: Demo[] };
  if (!Array.isArray(raw.demos)) throw new Error("Private demo manifest must contain demos");
  return raw.demos.map(demo => ({ ...demo, files: demo.files.map(([source, target]) => [source, target] as [string, string]) }));
}
const demos = loadDemos();

/** Curated examples only; imports never run solvers or copy private server configuration. */
export class Demos {
  private readonly importing = new Set<string>();
  private readonly lastImport = new Map<string, number>();
  catalog(): Omit<Demo, "files" | "root">[] { return demos.map(({files: _files, root: _root, ...demo}) => demo); }
  async create(id: unknown, user: User, store: Store, files: WorkspaceFiles): Promise<unknown> {
    const demo = demos.find(item => item.id === id);
    if (!demo) throw new HttpError(400, "未知的标准算例");
    if (this.importing.has(user.id) || Date.now() - (this.lastImport.get(user.id) ?? 0) < 30_000) throw new HttpError(429, "请等待当前算例导入完成，30 秒后再创建");
    this.importing.add(user.id);
    this.lastImport.set(user.id, Date.now());
    try {
      // Validate the whole curated bundle before creating a user-visible directory.
      const content: { path: string; bytes: Buffer }[] = []; let size = 0;
      const bundleLimit = demo.root ? 256 * 1024 * 1024 : 32 * 1024 * 1024;
      for (const [source, path] of demo.files) {
        const root = demo.root ? resolve(demo.root) : evidenceRoot;
        const target = resolve(root, source);
        if (!target.startsWith(root + "/") && target !== root) throw new HttpError(503, "标准算例资源路径无效");
        const info = await stat(target);
        if (!info.isFile() || size + info.size > bundleLimit) throw new HttpError(503, "标准算例包缺失或过大，请管理员检查部署");
        const bytes = await readFile(target); size += bytes.length;
        if (size > bundleLimit) throw new HttpError(503, "标准算例包超过限制，请管理员检查部署");
        content.push({ path, bytes });
      }
      const directory = "demos/" + demo.id + "-" + randomUUID();
      await files.folder(user.id, directory);
      const intro = `# ${demo.name}\n\n${demo.summary}\n\n## 验证边界\n${demo.limits}\n\n${demo.root ? "这是 LOGOS 私有案例包的演示副本；导入不会调用模型或启动求解器。请按本案例指令实际执行，并以本次运行日志为准。" : "这是公开历史证据副本，不是本次新运行。导入不会调用模型或启动求解器。机器相关的原生求解数据库不分发，请按说明重跑生成。"}\n\n## 对话演示指令\n${demo.prompt}\n\n只在新的输出目录运行；不要覆写参考结果。\n`;
      for (const item of [{path:"DEMO.md",bytes:Buffer.from(intro)}, ...content]) await files.upload(user.id, directory + "/" + item.path, (async function*(){yield item.bytes;})(), demo.root ? 256 * 1024 * 1024 : 32 * 1024 * 1024);
      this.lastImport.set(user.id, Date.now());
      return store.createProject(user.id, demo.name, directory);
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(503, "标准算例导入未完成，请管理员检查资源包与磁盘空间；本次未注册项目，可在文件夹中检查保留的部分副本");
    } finally { this.importing.delete(user.id); }
  }
}
export async function demoRoute(resource: Demos, store: Store, files: WorkspaceFiles, user: User, url: URL, req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  if (url.pathname !== "/api/demos") return false;
  if (req.method === "GET") { json(res, { demos: resource.catalog() }); return true; }
  if (req.method === "POST") { const input = await body(req); json(res, { project: await resource.create(input.id, user, store, files) }, 201); return true; }
  return false;
}
