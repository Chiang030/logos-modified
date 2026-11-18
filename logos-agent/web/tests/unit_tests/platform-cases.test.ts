import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../../server/store.ts";
import { Cases, checkBeam, type CaseRevision } from "../../server/platform/cases.ts";

const bytes = readFileSync(new URL("../../../examples/validated-demos/structure/results/comparison.json", import.meta.url), "utf8");
const digest = (text: string): string => createHash("sha256").update(text).digest("hex");
const source = { source: "structure/results/comparison.json", sha256: digest(bytes) };
const fixture: CaseRevision = { schema_version: 1, case_id: "beam-regression", revision: "historical-20261112", title: "Historical beam evidence replay", domain: "structure", limits: "Offline replay only; not a fresh solve or 3D validation", sources: [source], units: { displacement: "m", force: "N", moment: "N*m" } };

test("historical fixture indexes immutably and terminal execution remains unverified until deterministic checks", t => {
  const directory = mkdtempSync(join(tmpdir(), "logos-cases-"));
  const store = new Store(join(directory, "test.sqlite"));
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  const user = store.user("fixture", "Fixture"), stranger = store.user("stranger", "Stranger");
  const project = store.createProject(user.id, "fixture", "fixture"), cases = new Cases(store);
  cases.propose(user, project.id, fixture);
  assert.deepEqual(cases.propose(user, project.id, fixture), fixture);
  assert.throws(() => cases.propose(user, project.id, { ...fixture, limits: "changed" }), /immutable/);
  assert.equal(cases.search(user, project.id, "beam").length, 1);
  assert.throws(() => cases.search(stranger, project.id), /项目不存在/);
  const call = { schema_version: 1 as const, request_id: "fixture-replay", trace_id: "trace-fixture", task_id: null, case_id: fixture.case_id, revision: fixture.revision };
  const prepared = cases.prepare(user, project.id, call, [source]);
  assert.equal(cases.prepare(user, project.id, call, [source]).study_run_id, prepared.study_run_id);
  assert.throws(() => cases.prepare(user, project.id, { ...call, trace_id: "different" }, [source]), /different input/);
  assert.throws(() => cases.validateBeam(user, project.id, prepared.study_run_id, bytes), /awaiting/);
  const done = cases.finish(user, project.id, prepared.study_run_id, "completed", [source]);
  assert.equal(done.acceptance, "unverified");
  assert.throws(() => cases.finish(user, project.id, prepared.study_run_id, "completed", [source]), /already recorded/);
  assert.throws(() => cases.validateBeam(user, project.id, prepared.study_run_id, bytes + " "), /do not match/);
  assert.equal(cases.validateBeam(user, project.id, prepared.study_run_id, bytes).acceptance, "passed");
  assert.throws(() => cases.run(stranger, project.id, prepared.study_run_id), /项目不存在/);
  assert.throws(() => cases.validateBeam(user, project.id, prepared.study_run_id, bytes), /awaiting/);
});

test("checker recomputes equilibrium and displacement, ignoring claimed PASS", () => {
  assert.equal(checkBeam(bytes), true);
  const report = JSON.parse(bytes) as Record<string, unknown>;
  assert.equal(checkBeam(JSON.stringify({ ...report, root_fz_N: 0, passed: true })), false);
  assert.equal(checkBeam(JSON.stringify({ ...report, tip_uz_m: 1, relative_EB_error: 0 })), false);
  assert.throws(() => checkBeam(JSON.stringify({ passed: true })), /finite/);
  assert.throws(() => checkBeam("[]"), /Invalid/);
});
