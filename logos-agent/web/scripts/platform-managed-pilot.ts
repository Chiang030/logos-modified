import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { createHash } from "node:crypto";
import { Store } from "../server/store.ts";
import { Cases } from "../server/platform/cases.ts";
import { Preparation } from "../server/platform/preparation.ts";
import { ExecutionGateway } from "../server/platform/execution.ts";
import { projectWorkspace } from "../../pi-domain/src/workspace.mjs";

const destination = process.argv[2];
if (!destination) throw new Error("Usage: platform-managed-pilot.ts NEW_OUTPUT_DIRECTORY");
const root = resolve(destination); await mkdir(root, { recursive: false, mode: 0o700 });
const workspace = join(root, "workspace"); await mkdir(workspace);
await projectWorkspace(workspace, { action: "initialize", name: "Managed historical replay" });
await mkdir(join(workspace, "models"));
const report = await readFile(new URL("../../examples/validated-demos/structure/results/comparison.json", import.meta.url), "utf8");
await writeFile(join(workspace, "models/comparison.json"), report, { flag: "wx" });
const overview = await projectWorkspace(workspace, { action: "list" }) as { studies: { revision: string; config: Record<string, unknown> }[] };
const config = { ...overview.studies[0].config, physics: { type: "structure", units: "SI" }, solver: { name: "historical-replay-not-a-solver" }, inputs: ["models/comparison.json"] };
await projectWorkspace(workspace, { action: "save_study", study: "baseline", revision: overview.studies[0].revision, config });
const store = new Store(join(root, "fixture.sqlite"));
try {
  const user = store.user("synthetic-managed-fixture", "Synthetic fixture"), project = store.createProject(user.id, "Managed replay", "workspace");
  const cases = new Cases(store);
  cases.propose(user, project.id, { schema_version: 1, case_id: "beam-regression", revision: "historical-20261112", title: "Historical managed replay", domain: "structure", limits: "Historical bytes only; no solver execution", units: { displacement: "m", force: "N", moment: "N*m" }, sources: [{ source: "models/comparison.json", sha256: createHash("sha256").update(report).digest("hex") }] });
  const preparation = await new Preparation(store).prepare(user, project.id, workspace, "baseline", { schema_version: 1, request_id: "snapshot", trace_id: "managed-replay", task_id: null, case_id: "beam-regression", revision: "historical-20261112" });
  const gateway = new ExecutionGateway(store, { id: "offline-historical-replay-v1", async execute({ prepared, signal }) {
    signal.throwIfAborted();
    const input = prepared.snapshot.inputs.find(item => item.source === "models/comparison.json")!;
    const bytes = await readFile(join(workspace, input.snapshot), "utf8");
    if (createHash("sha256").update(bytes).digest("hex") !== input.sha256) throw new Error("Snapshot hash mismatch");
    return { status: "completed", stdout: "Historical snapshot bytes checked; no solver launched", stderr: "" };
  } });
  const execution = await gateway.execute(user, project.id, { requestId: "replay", preparationRequestId: "snapshot", budget: { timeoutMs: 1000, maxOutputBytes: 4096 } });
  const validation = cases.validateBeam(user, project.id, preparation.record.study_run_id, report);
  await writeFile(join(root, "report.json"), JSON.stringify({ mode: "managed-historical-evidence-replay", new_solver_execution: false, preparation, execution, validation }, null, 2) + "\n", { flag: "wx" });
  console.log(JSON.stringify({ output: root, snapshot: preparation.snapshot.id, execution: execution.status, acceptance: validation.acceptance, new_solver_execution: false }));
} finally { store.close(); }
