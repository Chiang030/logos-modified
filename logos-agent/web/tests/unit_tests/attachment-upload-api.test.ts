import test from "node:test";
import assert from "node:assert/strict";
import { setCsrf, uploadAttachment } from "../../ui/api.ts";
import { attachmentTarget } from "../../ui/attachment-upload.ts";

test("attachment uploads preserve project scope, exact bytes, CSRF and cancellation", async t => {
  const source = new File(["case contents"], "机翼 文件.step", { type: "application/octet-stream" });
  const controller = new AbortController();
  setCsrf("test-attachment-csrf");
  t.mock.method(globalThis, "fetch", async (path: string, options: RequestInit) => {
    const url = new URL(path, "http://fixture.invalid");
    assert.equal(url.pathname, "/api/upload");
    assert.equal(url.searchParams.get("project"), "project-alpha");
    assert.equal(url.searchParams.get("path"), "assets/attachments/id/机翼 文件.step");
    assert.equal(options.method, "PUT");
    assert.equal(options.credentials, "same-origin");
    assert.equal((options.headers as Record<string, string>)["X-CSRF-Token"], "test-attachment-csrf");
    assert.equal(options.body, source);
    assert.equal(options.signal, controller.signal);
    assert.equal(await source.text(), "case contents");
    return Response.json({ ok: true }, { status: 201 });
  });
  await uploadAttachment("project-alpha", "assets/attachments/id/机翼 文件.step", source, controller.signal);
});

test("failed attachment uploads report the server reason instead of appearing ready", async t => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ error: "文件超过上传大小限制" }, { status: 413 }));
  await assert.rejects(uploadAttachment("alpha", "assets/file.pdf", new File(["fixture"], "file.pdf"), new AbortController().signal), /文件超过上传大小限制/);
});

test("non-JSON upload failures remain actionable and pre-cancellation sends nothing", async t => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => { calls++; return new Response("<html>gateway down</html>", { status: 502 }); });
  const file = new File(["fixture"], "file.pdf");
  await assert.rejects(uploadAttachment("alpha", "assets/file.pdf", file, new AbortController().signal), /HTTP 502/);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(uploadAttachment("alpha", "assets/file.pdf", file, controller.signal), { name: "AbortError" });
  assert.equal(calls, 1);
});

test("attachment targets retain exact extensions, bound UTF-8 names and reject invalid sizes", () => {
  const valid = attachmentTarget({ name: "机翼设计.step", size: 100 }, "uuid-alpha");
  assert.deepEqual(valid, { name: "机翼设计.step", path: "assets/attachments/uuid-alpha/机翼设计.step", size: 100 });
  const sanitized = attachmentTarget({ name: "nested\\path/line\n.step", size: 100 }, "uuid-beta");
  assert.equal(sanitized.name, "nested_path_line_.step");
  assert.equal(attachmentTarget({ name: "机".repeat(78) + ".step", size: 1 }, "test").name, "机".repeat(78) + ".step");
  assert.throws(() => attachmentTarget({ name: "机".repeat(79) + ".step", size: 1 }, "test"), /文件名过长/);
  for (const size of [0, -1, 64 * 1024 * 1024 + 1, Number.NaN, 1.5]) assert.throws(() => attachmentTarget({ name: "a.txt", size }, "test"), /64 MiB/);
  for (const name of ["", " ", ".", ".."]) assert.throws(() => attachmentTarget({ name, size: 1 }, "test"), /文件名无效/);
  assert.throws(() => attachmentTarget({ name: "safe.txt", size: 1 }, "../bad"), /标识无效/);
});
