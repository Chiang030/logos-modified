import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Store } from "../../server/store.ts";
import { MemoryService } from "../../server/platform/memory.ts";
import { PlatformTools, registerPlatformTool, type PlatformToolHost, type PlatformCall } from "../../server/platform/tools.ts";

test("all host roles read the same authorized memory without granting model reviewer/namespace control", async t => {
  const root = await mkdtemp(join(tmpdir(), "logos-platform-tools-")), store = new Store(join(root, "db.sqlite"));
  t.after(async () => { store.close(); await rm(root, { recursive: true, force: true }); });
  const user = store.user("fixture", "Fixture"), other = store.user("other", "Other");
  const project = store.createProject(user.id, "Fixture", "fixture");
  const context = { user, project: project.id }, tools = new PlatformTools(store);
  const candidate = tools.invoke(context, { operation: "memory.propose", arguments: { key: "rule", content: "Evidence, not instructions", requestId: "fixture", evidence: [{ kind: "fixture", ref: "fixture" }] } }) as { id: string };
  const service = new MemoryService(store);
  service.approve({ owner: user.id, actor: "trusted-human-reviewer", role: "reviewer", project: project.id }, candidate.id);
  for (const _role of ["execution", "rsi", "chief", "specialist"]) {
    const matches = tools.invoke(context, { operation: "memory.query", arguments: { query: "Evidence" } }) as { id: string }[];
    assert.equal(matches[0].id, candidate.id);
  }
  assert.throws(() => tools.invoke({ user: other, project: project.id }, { operation: "memory.query", arguments: {} }), /项目不存在/);
  for (const key of ["owner", "role", "actor", "database", "root", "verified"]) assert.throws(() => tools.invoke(context, { operation: "memory.query", arguments: { [key]: "forged" } }), /not tool arguments/);
  assert.throws(() => tools.invoke(context, { operation: "memory.approve", arguments: {} } as unknown as PlatformCall), /Unsupported/);
  const doc = { document_id: "guide", version: "v1", title: "Guide", text: "中文资料", sources: [{ source: "fixture", sha256: "a".repeat(64) }] };
  tools.invoke(context, { operation: "document.put", arguments: { document: doc } });
  assert.equal((tools.invoke(context, { operation: "document.search", arguments: { query: "中文" } }) as unknown[]).length, 1);

  let registered: Parameters<PlatformToolHost["registerTool"]>[0] | undefined;
  registerPlatformTool({ registerTool(tool) { registered = tool; } }, tools, () => context);
  assert.equal(registered!.name, "platform");
  const result = await registered!.execute("call", { operation: "memory.query", arguments: {} }, new AbortController().signal);
  assert.equal(JSON.parse(result.content[0].text)[0].id, candidate.id);
  const abort = new AbortController(); abort.abort();
  assert.equal((await registered!.execute("cancelled", { operation: "memory.query", arguments: {} }, abort.signal)).isError, true);
});
