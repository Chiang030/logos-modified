import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../../server/store.ts";
import { WorkspaceFiles } from "../../server/files.ts";
import { projectSnapshotAccess } from "../../server/platform/snapshot-access.ts";
import type { PreparedCase } from "../../server/platform/preparation.ts";

test("snapshot capability rejects wrong project, forged path and undeclared reads before file access", async t => {
  const root = await mkdtemp(join(tmpdir(), "logos-snapshot-access-")), store = new Store(join(root, "db.sqlite"));
  t.after(async () => { store.close(); await rm(root, { recursive: true, force: true }); });
  const user = store.user("fixture", "Fixture"), other = store.user("other", "Other"), project = store.createProject(user.id, "Fixture", "fixture");
  const files = new WorkspaceFiles(join(root, "users"));
  const prepared = { record: { project: project.id }, snapshot: { study: "baseline", id: "run-1", path: "studies/baseline/runs/run-1", inputs: [{ snapshot: "studies/baseline/runs/run-1/inputs/model" }] } } as PreparedCase;
  const access = projectSnapshotAccess(store, files, user, project.id);
  await assert.rejects(access.read(prepared, "../../secret"), /declared snapshot/);
  await assert.rejects(access.read({ ...prepared, record: { ...prepared.record, project: "other" } }, prepared.snapshot.inputs[0].snapshot), /scope mismatch/);
  await assert.rejects(access.root({ ...prepared, snapshot: { ...prepared.snapshot, path: "forged" } }), /path mismatch/);
  await assert.rejects(projectSnapshotAccess(store, files, other, project.id).root(prepared), /项目不存在/);
  if (process.platform !== "linux") await assert.rejects(access.root(prepared), /requires Linux/);
});
