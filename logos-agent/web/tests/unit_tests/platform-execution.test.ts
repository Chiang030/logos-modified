import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { projectWorkspace } from "../../../pi-domain/src/workspace.mjs";
import { Store } from "../../server/store.ts";
import { Cases } from "../../server/platform/cases.ts";
import { Preparation } from "../../server/platform/preparation.ts";
import { ExecutionGateway, type TrustedExecutor } from "../../server/platform/execution.ts";

async function fixture(t: { after(fn: () => Promise<void>): void }) {
  const root = await mkdtemp(join(tmpdir(), "logos-execution-")), workspace = join(root, "workspace");
  await mkdir(workspace); const store = new Store(join(root, "db.sqlite"));
  t.after(async () => { store.close(); await rm(root, { recursive: true, force: true }); });
  const user = store.user("alice", "Alice"), other = store.user("bob", "Bob"), project = store.createProject(user.id, "Fixture", "workspace");
  await projectWorkspace(workspace, { action: "initialize" });
  const listed = await projectWorkspace(workspace, { action: "list" }) as { studies: { revision: string; config: Record<string, unknown> }[] };
  await projectWorkspace(workspace, { action: "save_study", study: "baseline", revision: listed.studies[0].revision, config: { ...listed.studies[0].config, physics: { type: "fixture" }, solver: { name: "fake" } } });
  new Cases(store).propose(user, project.id, { schema_version: 1, case_id: "fixture", revision: "v1", title: "Fixture", domain: "structure", limits: "Synthetic", units: { length: "m" }, sources: [{ source: "synthetic", sha256: "a".repeat(64) }] });
  const preparation = new Preparation(store);
  const prepare = (id: string) => preparation.prepare(user, project.id, workspace, "baseline", { schema_version: 1, request_id: id, trace_id: "trace", task_id: null, case_id: "fixture", revision: "v1" });
  await prepare("prepared-1");
  const request = { requestId: "execute-1", preparationRequestId: "prepared-1", budget: { timeoutMs: 1000, maxOutputBytes: 1000 } };
  return { store, user, other, project: project.id, request, prepare };
}

test("authorized prepared snapshots execute once, hash actual retained logs, and never imply acceptance", async t => {
  const f = await fixture(t); let calls = 0;
  const executor: TrustedExecutor = { id: "fake-v1", async execute(input) { calls++; assert.equal(input.prepared.snapshot.study, "baseline"); assert.ok(input.signal instanceof AbortSignal); return { status: "completed", stdout: "measured output\n", stderr: "warning" }; } };
  const gateway = new ExecutionGateway(f.store, executor);
  await assert.rejects(gateway.execute(f.other, f.project, f.request), /项目不存在/); assert.equal(calls, 0);
  const output = await gateway.execute(f.user, f.project, f.request);
  assert.equal(output.status, "completed"); assert.equal(output.study.acceptance, "unverified");
  assert.equal(output.logsSha256, createHash("sha256").update(JSON.stringify({ stdout: output.stdout, stderr: output.stderr, note: output.note, outputTruncated: false })).digest("hex"));
  assert.deepEqual(await new ExecutionGateway(f.store, executor).execute(f.user, f.project, f.request), output); assert.equal(calls, 1);
  await assert.rejects(gateway.execute(f.user, f.project, { ...f.request, budget: { ...f.request.budget, timeoutMs: 20 } }), /different/);
  await assert.rejects(gateway.execute(f.user, f.project, { ...f.request, requestId: "execute-2" }), /changed|reserved/);
});

test("in-flight and persisted reservations prevent replay, including a new gateway instance", async t => {
  const f = await fixture(t); let finish!: (value: { status: "completed"; stdout: string; stderr: string }) => void;
  let calls = 0;
  const executor: TrustedExecutor = { id: "fake", execute() { calls++; return new Promise(resolve => { finish = resolve; }); } };
  const first = new ExecutionGateway(f.store, executor).execute(f.user, f.project, f.request);
  await assert.rejects(new ExecutionGateway(f.store, executor).execute(f.user, f.project, f.request), /reserved or interrupted/);
  finish({ status: "completed", stdout: "first", stderr: "" }); await first; assert.equal(calls, 1);
  await f.prepare("prepared-2");
  const study = f.store.db.prepare("SELECT payload FROM platform_preparations WHERE request_id='prepared-2'").get()!;
  const id = (JSON.parse(String(study.payload)) as { record: { study_run_id: string } }).record.study_run_id;
  f.store.db.prepare("INSERT INTO platform_executions VALUES(?,?,?,?,?,'reserved',NULL)").run(f.user.id, f.project, "crashed", id, JSON.stringify({ preparationRequestId: "prepared-2", executorId: "fake", timeoutMs: 1000, maxOutputBytes: 1000 }));
  await assert.rejects(new ExecutionGateway(f.store, executor).execute(f.user, f.project, { ...f.request, requestId: "crashed", preparationRequestId: "prepared-2" }), /reserved or interrupted/); assert.equal(calls, 1);
});

test("cancellation propagates, failures and exceptions retain terminal evidence without retry", async t => {
  const f = await fixture(t), controller = new AbortController(); let observed = false;
  const executor: TrustedExecutor = { id: "fake", execute({ signal }) { return new Promise(resolve => { signal.addEventListener("abort", () => { observed = true; resolve({ status: "cancelled", stdout: "partial", stderr: "cancelled" }); }, { once: true }); }); } };
  const promise = new ExecutionGateway(f.store, executor).execute(f.user, f.project, f.request, controller.signal); controller.abort();
  const cancelled = await promise; assert.equal(observed, true); assert.equal(cancelled.status, "cancelled"); assert.equal(cancelled.stdout, "partial");
  await f.prepare("prepared-2");
  const failed = await new ExecutionGateway(f.store, { id: "throws", async execute() { throw new Error("lost transport"); } }).execute(f.user, f.project, { ...f.request, requestId: "throw", preparationRequestId: "prepared-2" });
  assert.equal(failed.status, "interrupted"); assert.match(failed.note, /lost transport/); assert.equal(failed.study.acceptance, "unverified");
  await f.prepare("prepared-3");
  const failure = await new ExecutionGateway(f.store, { id: "fails", async execute() { return { status: "failed", stdout: "partial result", stderr: "solver failure" }; } }).execute(f.user, f.project, { ...f.request, requestId: "fail", preparationRequestId: "prepared-3" });
  assert.equal(failure.status, "failed"); assert.equal(failure.stderr, "solver failure");
  await f.prepare("prepared-timeout");
  const timeout = await new ExecutionGateway(f.store, { id: "timeout", execute({ signal }) { return new Promise(resolve => { signal.addEventListener("abort", () => resolve({ status: "cancelled", stdout: "deadline partial", stderr: "" }), { once: true }); }); } }).execute(f.user, f.project, { requestId: "timeout", preparationRequestId: "prepared-timeout", budget: { timeoutMs: 1, maxOutputBytes: 100 } });
  assert.equal(timeout.status, "interrupted"); assert.equal(timeout.stdout, "deadline partial");
});

test("budget bounds reject before launch; pre-cancel skips executor and Unicode output is byte bounded", async t => {
  const f = await fixture(t); let calls = 0;
  const gateway = new ExecutionGateway(f.store, { id: "fake", async execute() { calls++; return { status: "completed", stdout: "中文中文", stderr: "extra" }; } });
  for (const budget of [{ timeoutMs: 0, maxOutputBytes: 1 }, { timeoutMs: 1, maxOutputBytes: Infinity }, { timeoutMs: 3_600_001, maxOutputBytes: 1 }]) await assert.rejects(gateway.execute(f.user, f.project, { ...f.request, budget }), /budget/);
  const controller = new AbortController(); controller.abort();
  assert.equal((await gateway.execute(f.user, f.project, f.request, controller.signal)).status, "cancelled"); assert.equal(calls, 0);
  await f.prepare("prepared-2");
  const clipped = await gateway.execute(f.user, f.project, { requestId: "clipped", preparationRequestId: "prepared-2", budget: { timeoutMs: 1000, maxOutputBytes: 4 } });
  assert.equal(clipped.status, "failed"); assert.equal(clipped.outputTruncated, true); assert.ok(Buffer.byteLength(clipped.stdout) + Buffer.byteLength(clipped.stderr) <= 4);
});
