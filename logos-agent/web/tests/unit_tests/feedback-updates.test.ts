import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { FeedbackUpdates } from "../../server/feedback-updates.ts";

const entry = { id: "20261114-attachment", kind: "feature", title: "附件拖放", description: "已上线；测试通过。", reporters: ["测试甲"], status: "resolved", deployment: "deployed", occurred: Date.parse("2026-11-12T20:12:14+08:00") };
test("maintenance updates preserve multiple/unknown reporters and idempotent audit without user identities", t => {
  const db = new DatabaseSync(":memory:"); t.after(() => db.close()); const updates = new FeedbackUpdates(db);
  assert.deepEqual(updates.import([entry, { ...entry, id: "20261114-step", reporters: ["测试乙", "测试丙"], status: "partial" }, { ...entry, id: "20261114-unknown", reporters: [], deployment: "source_only", occurred: null }], "test maintenance"), { inserted: 3, updated: 0, unchanged: 0 });
  assert.equal(updates.list(new URLSearchParams()).items.length, 3);
  assert.deepEqual(updates.list(new URLSearchParams()).items.find(item => item.id.endsWith("unknown"))?.reporters, []);
  assert.deepEqual(updates.list(new URLSearchParams()).items.find(item => item.id.endsWith("step"))?.reporters, ["测试乙", "测试丙"]);
  assert.deepEqual(updates.import([entry], "test maintenance"), { inserted: 0, updated: 0, unchanged: 1 });
  assert.equal(db.prepare("SELECT COUNT(*) n FROM feedback_update_audit").get()?.n, 3);
  assert.deepEqual(updates.import([{ ...entry, description: "补充真实验证边界" }], "test correction"), { inserted: 0, updated: 1, unchanged: 0 });
  assert.equal(db.prepare("SELECT COUNT(*) n FROM feedback_update_audit").get()?.n, 4);
  assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name='users'").get(), undefined);
});
test("invalid maintenance batches do not partially write and listing is bounded", t => {
  const db = new DatabaseSync(":memory:"); t.after(() => db.close()); const updates = new FeedbackUpdates(db);
  for (const bad of [{...entry, reporters:"someone"},{...entry,status:"complete"},{...entry,reporters:[""]},{...entry,occurred:Date.now()+1e9},{...entry,id:"../escape"},{...entry,title:"a".repeat(121)}]) {
    assert.throws(() => updates.import([entry, {...bad,id:bad.id==="../escape"?bad.id:"invalid-second"}], "test"));
    assert.equal(updates.list(new URLSearchParams()).items.length, 0);
  }
  updates.import([entry,{...entry,id:"second",reporters:[]}], "test");
  const page = updates.list(new URLSearchParams("limit=1")); assert.equal(page.items.length,1);assert.equal(page.hasMore,true);
  assert.equal(updates.list(new URLSearchParams("limit=1&offset=1")).hasMore,false);
  for (const query of ["limit=0","limit=101","offset=-1","offset=100001"]) assert.throws(()=>updates.list(new URLSearchParams(query)));
});
