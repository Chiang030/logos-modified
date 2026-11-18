import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../../server/store.ts";
import { MemoryService, type MemoryContext } from "../../server/platform/memory.ts";

test("memory is project-scoped, evidence-backed, idempotent, and requires review", async () => {
  const root = await mkdtemp(join(tmpdir(), "logos-memory-"));
  const store = new Store(join(root, "db.sqlite"));
  try {
    const alice = store.user("alice", "Alice"), bob = store.user("bob", "Bob");
    const project = store.createProject(alice.id, "P", "p");
    const memory = new MemoryService(store);
    const aliceContext: MemoryContext = { owner: alice.id, project: project.id, role: "member", actor: alice.id };
    const reviewerContext: MemoryContext = { owner: alice.id, project: project.id, role: "reviewer", actor: bob.id };
    const input = { key: "mesh-limit", content: "Use 1 mm minimum", evidence: [{ kind: "run", ref: "run-1" }], requestId: "req-1" };
    assert.throws(() => memory.propose(aliceContext, { ...input, expectedVersion: 99 }), /version conflict/);
    const first = memory.propose(aliceContext, input);
    assert.equal(memory.propose(aliceContext, input).id, first.id);
    assert.throws(() => memory.propose(aliceContext, { ...input, expectedVersion: 999 }), /idempotency conflict/);
    assert.throws(() => memory.propose(aliceContext, { ...input, content: "different" }), /idempotency/);
    assert.equal(memory.search(aliceContext).length, 0);
    assert.equal(memory.search(aliceContext, { includeCandidates: true })[0].evidence[0].ref, "run-1");
    assert.throws(() => memory.approve({ ...aliceContext, role: "reviewer" }, first.id), /proposer/);
    const published = memory.approve(reviewerContext, first.id);
    assert.equal(published.status, "published");
    assert.equal(published.reviewer, bob.id);
    assert.equal(memory.search(aliceContext)[0].content, input.content);
    const second = memory.propose(aliceContext, { ...input, requestId: "req-2", content: "changed", expectedVersion: 1 });
    memory.approve(reviewerContext, second.id);
    assert.deepEqual(memory.search(aliceContext).map((item) => item.content), ["changed"]);
    assert.throws(() => memory.propose(aliceContext, { ...input, requestId: "req-3", content: "changed again", expectedVersion: 99 }), /conflict/);
    assert.throws(() => memory.search({ ...aliceContext, project: "not-owned" }), /项目不存在/);
    assert.throws(() => memory.search({ ...aliceContext, owner: bob.id }), /项目不存在/);
    assert.throws(() => memory.propose(aliceContext, { ...input, requestId: "req-3", evidence: [] }), /required/);
    memory.retract(reviewerContext, second.id);
    assert.deepEqual(memory.search(aliceContext), []); // Retraction must not resurrect superseded advice.
    assert.equal(memory.get(aliceContext, second.id).status, "retracted");
  } finally { store.close(); await rm(root, { recursive: true, force: true }); }
});
