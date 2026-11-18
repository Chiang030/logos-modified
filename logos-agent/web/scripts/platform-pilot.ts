import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { createHash } from "node:crypto";
import { Store } from "../server/store.ts";
import { Cases, type CaseRevision } from "../server/platform/cases.ts";

// Local fixture only: never connect to or initialize the production database.
const destination = process.argv[2];
if (!destination) throw new Error("Usage: node --experimental-strip-types scripts/platform-pilot.ts NEW_OUTPUT_DIRECTORY");
const root = resolve(destination);
await mkdir(root, { recursive: false, mode: 0o700 });
const sourceRoot = new URL("../../examples/validated-demos/structure/", import.meta.url);
const names = ["structure_demo.dat", "results/comparison.json", "results/results.csv"];
const sources = [];
for (const name of names) {
  const bytes = await readFile(new URL(name, sourceRoot));
  const target = join(root, "copy", name);
  await mkdir(resolve(target, ".."), { recursive: true, mode: 0o700 });
  await writeFile(target, bytes, { flag: "wx", mode: 0o600 });
  sources.push({ source: "copy/" + name, sha256: createHash("sha256").update(bytes).digest("hex") });
}
const store = new Store(join(root, "fixture.sqlite"));
try {
  const user = store.user("local-synthetic-platform-fixture", "Synthetic fixture");
  const project = store.createProject(user.id, "Offline beam replay", "copy");
  const cases = new Cases(store);
  const fixture: CaseRevision = { schema_version: 1, case_id: "beam-regression", revision: "historical-20261112", title: "Historical beam replay", domain: "structure", limits: "Offline replay of historical evidence, not a fresh solve; BEAM188 1D only", units: { displacement: "m", force: "N", moment: "N*m" }, sources };
  cases.propose(user, project.id, fixture);
  const prepared = cases.prepare(user, project.id, { schema_version: 1, request_id: "offline-replay", trace_id: "local-fixture", task_id: null, case_id: fixture.case_id, revision: fixture.revision }, sources);
  cases.finish(user, project.id, prepared.study_run_id, "completed", sources);
  const result = cases.validateBeam(user, project.id, prepared.study_run_id, await readFile(join(root, "copy/results/comparison.json"), "utf8"));
  await writeFile(join(root, "report.json"), JSON.stringify({ mode: "historical-evidence-replay", new_solver_execution: false, fixture, result }, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  console.log(JSON.stringify({ output: root, execution: result.execution, acceptance: result.acceptance, new_solver_execution: false }));
} finally { store.close(); }
