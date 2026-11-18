import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { simulationExecutor, loadSimulationRunner, type SimulationOutcome } from "../../server/platform/simulation-executor.ts";
import type { PreparedCase } from "../../server/platform/preparation.ts";

const bytes = Buffer.from("snapshot");
const prepared = { snapshot: { id: "workspace-run", study: "baseline", path: "studies/baseline/runs/workspace-run", studyRevision: "revision", inputs: [{ source: "models/input", snapshot: "studies/baseline/runs/workspace-run/inputs/models/input", sha256: createHash("sha256").update(bytes).digest("hex") }] } } as PreparedCase;
const outcome: SimulationOutcome = { transport_ok: true, script_ok: true, exit_code: 0, error: null, output_truncated: false, stdout: "actual runner output", stderr: "" };

test("managed simulation binds immutable operator plan and prepared run, checks bytes before runner", async () => {
  let calls = 0;
  const plan = { executorId: "trusted-sim", args: ["--solver", "fixture"] };
  const executor = simulationExecutor(plan, { async root() { return "trusted-root"; }, async read() { return bytes; } }, async (params, options) => {
    calls++; assert.deepEqual(params, { action: "run", study: "baseline", run_id: "workspace-run", args: ["--solver", "fixture"], timeout_ms: 1000 });
    assert.equal(options.cwd, "trusted-root"); return outcome;
  });
  plan.args.push("later-mutation");
  assert.equal((await executor.execute({ prepared, budget: { timeoutMs: 1000, maxOutputBytes: 100 }, signal: new AbortController().signal })).status, "completed");
  assert.equal(calls, 1);
  const tampered = simulationExecutor({ executorId: "tampered", args: [] }, { async root() { return "root"; }, async read() { return Buffer.from("changed"); } }, async () => { calls++; return outcome; });
  await assert.rejects(tampered.execute({ prepared, budget: { timeoutMs: 1000, maxOutputBytes: 100 }, signal: new AbortController().signal }), /hash mismatch/);
  assert.equal(calls, 1);
  assert.equal(typeof await loadSimulationRunner(), "function"); // Import only; no solver launch.
});

test("managed runner statuses retain failure, truncation, cancel and unknown remote timeout", async () => {
  for (const [result, status] of [[{ ...outcome, script_ok: false }, "failed"], [{ ...outcome, output_truncated: true }, "failed"], [{ ...outcome, error: { type: "Cancelled" } }, "cancelled"], [{ ...outcome, error: { type: "Timeout" } }, "interrupted"]] as const) {
    const executor = simulationExecutor({ executorId: "fixture", args: [] }, { async root() { return "root"; }, async read() { return bytes; } }, async () => result);
    assert.equal((await executor.execute({ prepared, budget: { timeoutMs: 1000, maxOutputBytes: 100 }, signal: new AbortController().signal })).status, status);
  }
  const abort = new AbortController(); abort.abort();
  const executor = simulationExecutor({ executorId: "fixture", args: [] }, { async root() { throw new Error("not reached"); }, async read() { throw new Error("not reached"); } }, async () => { throw new Error("not reached"); });
  await assert.rejects(executor.execute({ prepared, budget: { timeoutMs: 1000, maxOutputBytes: 100 }, signal: abort.signal }), /abort/i);
});
