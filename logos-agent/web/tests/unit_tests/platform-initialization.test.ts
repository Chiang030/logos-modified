import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Store } from "../../server/store.ts";
import { Preparation } from "../../server/platform/preparation.ts";

test("preparation on a clean Store rejects missing case without relying on service construction order", async t => {
  const root = await mkdtemp(join(tmpdir(), "logos-platform-init-")), store = new Store(join(root, "db.sqlite"));
  t.after(async () => { store.close(); await rm(root, { recursive: true, force: true }); });
  const user = store.user("fixture", "Fixture"), project = store.createProject(user.id, "Fixture", "fixture");
  const service = new Preparation(store);
  await assert.rejects(service.prepare(user, project.id, "unused-root", "baseline", { schema_version: 1, request_id: "missing-case", trace_id: "trace", task_id: null, case_id: "missing", revision: "v1" }), /Case not found/);
  assert.equal(store.db.prepare("SELECT count(*) n FROM platform_preparations").get()?.n, 0);
});
