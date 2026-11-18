import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "../../server/store.ts";
import { Documents, DOCUMENT_LIMITS, type DocumentInput } from "../../server/platform/documents.ts";

const digest = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");
const fixture: DocumentInput = { document_id: "synthetic-note", version: "v1", title: "Synthetic rotor note",
  text: "  合成测试：旋翼气动\nLiteral %_ and ' quotes; not a real conversation.\n",
  sources: [{ source: "fixture://synthetic-original.txt", sha256: digest("synthetic original bytes") }] };
function setup(t: { after: (fn: () => void) => void }) {
  const directory = mkdtempSync(join(tmpdir(), "logos-documents-"));
  const store = new Store(join(directory, "test.sqlite"));
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  const user = store.user("fixture", "Fixture"), other = store.user("other", "Other", true);
  const project = store.createProject(user.id, "fixture", "fixture");
  const second = store.createProject(user.id, "second", "second");
  return { store, user, other, project, second, documents: new Documents(store) };
}

test("text and source hashes survive immutable version retries and service reconstruction", t => {
  const { store, user, project, documents } = setup(t);
  const first = documents.put(user, project.id, fixture);
  assert.equal(first.text, fixture.text);
  assert.equal(first.text_sha256, digest(fixture.text));
  assert.deepEqual(first.sources, fixture.sources);
  assert.deepEqual(documents.put(user, project.id, fixture), first);
  assert.throws(() => documents.put(user, project.id, { ...fixture, text: "changed" }), /immutable/);
  assert.throws(() => documents.put(user, project.id, { ...fixture, sources: [{ source: "changed", sha256: fixture.sources[0].sha256 }] }), /immutable/);
  const next = documents.put(user, project.id, { ...fixture, version: "v2", text: "New version 旋翼" });
  assert.equal(next.version, "v2");
  assert.deepEqual(new Documents(store).get(user, project.id, fixture.document_id, "v1"), first);
  assert.equal(documents.search(user, project.id, "旋翼").length, 2);
});

test("SQL-scoped literal search supports Chinese, title and ASCII case without wildcard/injection semantics", t => {
  const { user, project, second, documents } = setup(t);
  documents.put(user, project.id, fixture);
  documents.put(user, second.id, { ...fixture, text: "second project secret" });
  assert.equal(documents.search(user, project.id, "旋翼气动").length, 1);
  assert.equal(documents.search(user, project.id, "ROTOR").length, 1);
  assert.equal(documents.search(user, project.id, "%_").length, 1);
  assert.equal(documents.search(user, project.id, "' OR 1=1 --").length, 0);
  assert.equal(documents.search(user, project.id, "fixture://").length, 0);
  assert.equal(documents.search(user, project.id, "second project secret").length, 0);
  for (let n = 0; n < 3; n++) documents.put(user, project.id, { ...fixture, document_id: `note-${n}` });
  assert.equal(documents.search(user, project.id, "旋翼", 2).length, 2);
});

test("each public operation denies cross-owner access, even admin, before validating input", t => {
  const { user, other, project, documents } = setup(t);
  documents.put(user, project.id, fixture);
  for (const action of [
    () => documents.put(other, project.id, null as unknown as DocumentInput),
    () => documents.search(other, project.id, "", -1),
    () => documents.get(other, project.id, "!", "!"),
    () => documents.retract(other, project.id, "!", "!"),
  ]) assert.throws(action, /项目不存在/);
});

test("withdrawal excludes search, preserves audit content and is idempotent without resurrection", t => {
  const { user, project, documents } = setup(t);
  const first = documents.put(user, project.id, fixture);
  const withdrawn = documents.retract(user, project.id, fixture.document_id, fixture.version);
  assert.equal(typeof withdrawn.retracted, "number");
  assert.equal(withdrawn.text, first.text);
  assert.equal(withdrawn.text_sha256, first.text_sha256);
  assert.equal(documents.search(user, project.id, "旋翼").length, 0);
  assert.deepEqual(documents.retract(user, project.id, fixture.document_id, fixture.version), withdrawn);
  assert.deepEqual(documents.put(user, project.id, fixture), withdrawn);
  assert.deepEqual(documents.get(user, project.id, fixture.document_id, fixture.version), withdrawn);
  assert.throws(() => documents.get(user, project.id, "missing", "v1"), /not found/);
  assert.throws(() => documents.retract(user, project.id, "missing", "v1"), /not found/);
});

test("input size, source count/hash, query and result limits reject invalid values", t => {
  const { user, project, documents } = setup(t);
  const invalid: DocumentInput[] = [
    { ...fixture, text: " " }, { ...fixture, text: "a".repeat(DOCUMENT_LIMITS.text + 1) },
    { ...fixture, text: "null\0byte" }, { ...fixture, title: "a".repeat(DOCUMENT_LIMITS.title + 1) },
    { ...fixture, document_id: "../bad" }, { ...fixture, version: "" },
    { ...fixture, sources: [] }, { ...fixture, sources: Array(DOCUMENT_LIMITS.sources + 1).fill(fixture.sources[0]) },
    { ...fixture, sources: [{ source: "ref", sha256: "not-sha256" }] },
    { ...fixture, sources: [{ source: "r".repeat(DOCUMENT_LIMITS.source + 1), sha256: fixture.sources[0].sha256 }] },
  ];
  for (const value of invalid) assert.throws(() => documents.put(user, project.id, value));
  for (const query of ["", " ", "q".repeat(DOCUMENT_LIMITS.query + 1), "a\0b"]) assert.throws(() => documents.search(user, project.id, query));
  for (const limit of [0, -1, 1.5, NaN, Infinity, DOCUMENT_LIMITS.results + 1]) assert.throws(() => documents.search(user, project.id, "x", limit));
  documents.put(user, project.id, { ...fixture, text: "a".repeat(DOCUMENT_LIMITS.text) });
  assert.equal(documents.search(user, project.id, "a", DOCUMENT_LIMITS.results).length, 1);
});

test("project version cap counts withdrawn/history rows but still allows exact retries", t => {
  const { user, project, documents } = setup(t);
  const original = documents.put(user, project.id, fixture);
  for (let i = 1; i < DOCUMENT_LIMITS.records; i++) documents.put(user, project.id, { ...fixture, version: `v${i + 1}` });
  documents.retract(user, project.id, fixture.document_id, fixture.version);
  assert.throws(() => documents.put(user, project.id, { ...fixture, version: "overflow" }), /limit reached/);
  assert.equal(documents.put(user, project.id, fixture).created, original.created);
  assert.equal(documents.search(user, project.id, "旋翼", 100).length, 100);
});
