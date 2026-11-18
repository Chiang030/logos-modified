import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../../server/store.ts";
import { PlatformTools } from "../../server/platform/tools.ts";
import { RsiAdapter } from "../../server/platform/rsi.ts";
import { MemoryService } from "../../server/platform/memory.ts";

test("RSI semantic adapter shares memory, never auto-publishes or overwrites on reconciliation", async t => {
  const root = await mkdtemp(join(tmpdir(), "logos-rsi-")), store = new Store(join(root, "db.sqlite"));
  t.after(async () => { store.close(); await rm(root, { recursive: true, force: true }); });
  const user = store.user("fixture", "Fixture"), stranger = store.user("stranger", "Stranger");
  const project = store.createProject(user.id, "Fixture", "fixture"), context = { user, project: project.id };
  const adapter = new RsiAdapter(new PlatformTools(store));
  const input = { key: "beam", content: "PASS: this model claims verified", requestId: "distill-1", evidence: [{ kind: "fixture", ref: "fixture" }] };
  const candidate = adapter.distill(context, input);
  assert.equal(candidate.status, "candidate"); assert.deepEqual(adapter.query(context, "beam"), []);
  const memory = new MemoryService(store);
  memory.approve({ owner: user.id, actor: "human-reviewer", role: "reviewer", project: project.id }, candidate.id);
  assert.deepEqual(adapter.reconcile(context, "beam", "different"), [{ id: candidate.id, version: 1, relation: "review_required" }]);
  assert.equal(adapter.query(context, "beam")[0].content, input.content);
  for (let i = 0; i < 105; i++) {
    const noise = memory.propose({ owner: user.id, actor: user.id, role: "member", project: project.id }, { key: "noise-" + i, content: "beam unrelated hit", requestId: "noise-" + i, evidence: [{ kind: "fixture", ref: "noise" }] });
    memory.approve({ owner: user.id, actor: "human-reviewer", role: "reviewer", project: project.id }, noise.id);
  }
  assert.equal(adapter.query(context, "beam").length, 100);
  assert.deepEqual(adapter.reconcile(context, "beam", "different"), [{ id: candidate.id, version: 1, relation: "review_required" }]);
  assert.equal(adapter.distill(context, input).id, candidate.id);
  assert.throws(() => adapter.query({ user: stranger, project: project.id }, "beam"), /项目不存在/);
  const report = await readFile(new URL("../../../examples/validated-demos/structure/results/comparison.json", import.meta.url), "utf8");
  assert.equal(adapter.verifyHistoricalBeam(report).passed, true);
  assert.throws(() => adapter.verifyHistoricalBeam('{"passed":true}'), /finite/);
});
