import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Store } from "../../server/store.ts";
import { Cases, type CaseRevision } from "../../server/platform/cases.ts";
import { MemoryService } from "../../server/platform/memory.ts";

test("case versions and memory request preconditions persist across actual database close/reopen", async () => {
  const root = await mkdtemp(join(tmpdir(), "logos-platform-restart-")), file = join(root, "db.sqlite");
  let store = new Store(file);
  try {
    const user = store.user("fixture", "Fixture"), project = store.createProject(user.id, "Fixture", "fixture");
    const revision: CaseRevision = { schema_version: 1, case_id: "restart", revision: "v1", title: "Restart fixture", domain: "structure", limits: "Synthetic metadata only", units: { length: "m" }, sources: [{ source: "fixture", sha256: "a".repeat(64) }] };
    new Cases(store).propose(user, project.id, revision);
    const context = { owner: user.id, actor: user.id, project: project.id, role: "member" as const };
    const input = { key: "fixture", content: "Durable candidate", requestId: "restart", expectedVersion: 0, evidence: [{ kind: "fixture", ref: "fixture" }] };
    const memory = new MemoryService(store), candidate = memory.propose(context, input);
    memory.approve({ ...context, actor: "trusted-reviewer", role: "reviewer" }, candidate.id);
    store.close(); store = new Store(file);
    assert.deepEqual(new Cases(store).get(user, project.id, "restart", "v1"), revision);
    const reopened = new MemoryService(store);
    assert.equal(reopened.current(context, "fixture")?.id, candidate.id);
    assert.equal(reopened.propose(context, input).id, candidate.id);
    assert.throws(() => reopened.propose(context, { ...input, expectedVersion: 1 }), /idempotency conflict/);
    assert.equal(reopened.compare(context, "fixture").length, 1);
    assert.throws(() => new Cases(store).propose(user, project.id, { ...revision, limits: "overwritten" }), /immutable/);
    assert.equal(store.db.prepare("PRAGMA quick_check").get()?.quick_check, "ok");
  } finally { store.close(); await rm(root, { recursive: true, force: true }); }
});
