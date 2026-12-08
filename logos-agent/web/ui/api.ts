export interface User { id: string; name: string; admin: boolean; }
export interface Project { id: string; name: string; directory: string; absolutePath?: string; }
export interface Conversation { id: string; title: string; project: string; }
export interface Entry { name: string; directory: boolean; size: number; modified: number; }
export interface Bootstrap { user: User | null; csrf?: string; feishuReady: boolean; identityLabel?: string; previewEnabled: boolean; version: string; executionReady: boolean; executionReason: string; }
let csrf = "";
export function setCsrf(value: string): void { csrf = value; }
export async function api<T>(path: string, value?: unknown, method = value === undefined ? "GET" : "POST"): Promise<T> {
  const response = await fetch(path, { method, credentials: "same-origin", headers: { ...(value === undefined ? {} : { "Content-Type": "application/json" }), "X-CSRF-Token": csrf }, body: value === undefined ? undefined : JSON.stringify(value) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? "请求失败");
  return result as T;
}
export async function upload(path: string, file: File): Promise<void> {
  const response = await fetch("/api/upload?path=" + encodeURIComponent(path), { method: "PUT", credentials: "same-origin", headers: { "X-CSRF-Token": csrf }, body: file });
  if (!response.ok) throw new Error((await response.json()).error ?? "上传失败");
}
export async function uploadAttachment(project: string, path: string, file: File, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  const response = await fetch("/api/upload?" + query(path, project), { method: "PUT", credentials: "same-origin", headers: { "X-CSRF-Token": csrf }, body: file, signal });
  if (!response.ok) {
    const result: unknown = await response.json().catch(() => undefined);
    const reason = result && typeof result === "object" && "error" in result ? result.error : undefined;
    throw new Error(typeof reason === "string" && reason ? reason : "附件上传失败（HTTP " + response.status + "），请重试");
  }
}
export async function binary(path: string, value: unknown, signal?: AbortSignal): Promise<ArrayBuffer> {
  const response = await fetch(path, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf }, body: JSON.stringify(value), signal });
  if (!response.ok) { const result = await response.json(); throw new Error(result.error ?? "请求失败"); }
  return response.arrayBuffer();
}
export function query(path: string, project?: string): string { return new URLSearchParams({ path, ...(project ? { project } : {}) }).toString(); }
