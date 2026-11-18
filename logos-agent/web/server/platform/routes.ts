import type { IncomingMessage, ServerResponse } from "node:http";
import type { Store, User } from "../store.ts";
import { body, json } from "../http.ts";
import { text, HttpError } from "../errors.ts";
import { Cases, type CaseRevision, type CallEnvelope, type Evidence } from "./cases.ts";
import { MemoryService, type MemoryInput } from "./memory.ts";
import { Documents, type DocumentInput } from "./documents.ts";
import { Preparation } from "./preparation.ts";
import type { WorkspaceFiles } from "../files.ts";
import { PlatformTools, type PlatformCall } from "./tools.ts";

/** Authenticated handler only. The outer application must enforce login and CSRF. */
export async function platformRoute(store: Store, user: User, url: URL, req: IncomingMessage, res: ServerResponse, files?: WorkspaceFiles): Promise<boolean> {
  if (url.pathname === "/api/platform/tool") {
    if (process.env.LOGOS_PLATFORM_PILOT !== "1") throw new HttpError(404, "Platform pilot is disabled");
    if (req.method !== "POST") throw new HttpError(405, "Method not allowed");
    const input = await body(req);
    const project = text(input.project, "项目");
    json(res, { result: new PlatformTools(store).invoke({ user, project }, input.call as PlatformCall) });
    return true;
  }
  if (url.pathname === "/api/platform/documents") return documentRoute(store, user, url, req, res);
  if (url.pathname === "/api/platform/memory") return memoryRoute(store, user, url, req, res);
  if (url.pathname !== "/api/platform/cases") return false;
  // No schema changes or new endpoints unless an operator explicitly enables the pilot.
  if (process.env.LOGOS_PLATFORM_PILOT !== "1") throw new HttpError(404, "Platform pilot is disabled");
  const cases = new Cases(store);
  if (req.method === "GET") {
    const project = text(url.searchParams.get("project"), "项目");
    const id = url.searchParams.get("case_id");
    json(res, id ? { case: cases.get(user, project, id, text(url.searchParams.get("revision"), "修订")) } : { cases: cases.search(user, project, url.searchParams.get("q") ?? "") });
    return true;
  }
  if (req.method === "POST") {
    const input = await body(req), project = text(input.project, "项目");
    if (input.action === "propose") {
      if (!input.case || typeof input.case !== "object") throw new HttpError(400, "Case required");
      json(res, { case: cases.propose(user, project, input.case as CaseRevision) }, 201); return true;
    }
    if (input.action === "prepare_snapshot") {
      if (!files || !input.call || typeof input.call !== "object") throw new HttpError(400, "Workspace/call required");
      const owned = store.project(user.id, project), handle = await files.directory(user.id, owned.directory);
      try { json(res, { preparation: await new Preparation(store).prepare(user, project, handle, text(input.study, "工况"), input.call as Omit<CallEnvelope, "study_run_id">) }, 201); }
      finally { await handle.close(); }
      return true;
    }
    if (input.action === "prepare") {
      if (!input.call || typeof input.call !== "object" || !Array.isArray(input.inputs)) throw new HttpError(400, "Call and input references required");
      json(res, { study: cases.prepare(user, project, input.call as Omit<CallEnvelope, "study_run_id">, input.inputs as Evidence[]) }, 201); return true;
    }
    throw new HttpError(400, "Unsupported platform operation");
  }
  throw new HttpError(405, "Method not allowed");
}

async function documentRoute(store: Store, user: User, url: URL, req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  if (process.env.LOGOS_PLATFORM_PILOT !== "1") throw new HttpError(404, "Platform pilot is disabled");
  if (req.method !== "GET" && req.method !== "POST") throw new HttpError(405, "Method not allowed");
  const input = req.method === "POST" ? await body(req) : {};
  const project = text(req.method === "GET" ? url.searchParams.get("project") : input.project, "项目");
  store.project(user.id, project);
  const documents = new Documents(store);
  if (req.method === "GET") {
    const id = url.searchParams.get("document_id");
    json(res, id ? { document: documents.get(user, project, id, text(url.searchParams.get("version"), "版本")) } : { documents: documents.search(user, project, url.searchParams.get("q") ?? "", Number(url.searchParams.get("limit") ?? 20)) });
    return true;
  }
  if (input.action === "put") { json(res, { document: documents.put(user, project, input.document as DocumentInput) }, 201); return true; }
  if (input.action === "retract") { json(res, { document: documents.retract(user, project, text(input.document_id, "文档"), text(input.version, "版本")) }); return true; }
  throw new HttpError(400, "Unsupported document operation");
}

async function memoryRoute(store: Store, user: User, url: URL, req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  if (process.env.LOGOS_PLATFORM_PILOT !== "1") throw new HttpError(404, "Platform pilot is disabled");
  if (req.method !== "GET" && req.method !== "POST") throw new HttpError(405, "Method not allowed");
  const input = req.method === "POST" ? await body(req) : {};
  const project = text(req.method === "GET" ? url.searchParams.get("project") : input.project, "项目");
  store.project(user.id, project);
  const memory = new MemoryService(store);
  // Actor, owner and role are never taken from model/browser JSON. No reviewer endpoint.
  const context = { owner: user.id, actor: user.id, project, role: "member" as const };
  if (req.method === "GET") {
    const query = url.searchParams.get("q") ?? "";
    if (query.length > 200) throw new HttpError(400, "Query too long");
    json(res, { memories: memory.search(context, { query }) }); return true;
  }
  if (input.action !== "propose") throw new HttpError(400, "Only candidate proposals are enabled");
  const value: MemoryInput = { key: text(input.key, "key", 200), content: text(input.content, "content", 100_000), requestId: text(input.requestId, "requestId", 200), evidence: input.evidence as MemoryInput["evidence"], expectedVersion: input.expectedVersion as number | undefined };
  if (!Array.isArray(value.evidence) || value.evidence.length === 0 || value.evidence.length > 100 || value.evidence.some(item => !item || typeof item.kind !== "string" || typeof item.ref !== "string" || (item.hash !== undefined && typeof item.hash !== "string"))) throw new HttpError(400, "Invalid memory evidence");
  try { json(res, { memory: memory.propose(context, value) }, 201); }
  catch (error) {
    if (error instanceof Error && /conflict/.test(error.message)) throw new HttpError(409, error.message);
    if (error instanceof Error && /required|invalid/.test(error.message)) throw new HttpError(400, error.message);
    throw error;
  }
  return true;
}
