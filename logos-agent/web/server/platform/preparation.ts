import type { FileHandle } from "node:fs/promises";
import { projectWorkspace } from "../../../pi-domain/src/workspace.mjs";
import type { Store, User } from "../store.ts";
import { HttpError } from "../errors.ts";
import { Cases, type CallEnvelope, type StudyRecord } from "./cases.ts";

type Call = Omit<CallEnvelope, "study_run_id">;
export interface Snapshot {
  id: string; study: string; path: string; studyRevision: string;
  inputs: { source: string; snapshot: string; sha256: string }[];
}
export interface PreparedCase { snapshot: Snapshot; record: StudyRecord; }
/** Reservation precedes filesystem effects: interrupted preparation is inspected, never auto-replayed. */
export class Preparation {
  private store: Store;
  constructor(store: Store) {
    this.store = store;
    store.db.exec(`CREATE TABLE IF NOT EXISTS platform_preparations(
      owner TEXT NOT NULL, project TEXT NOT NULL, request_id TEXT NOT NULL,
      fingerprint TEXT NOT NULL, status TEXT NOT NULL, payload TEXT,
      PRIMARY KEY(owner,project,request_id)
    )`);
  }
  /** root is a trusted pinned project handle in web; only local adapters may supply paths. */
  async prepare(user: User, project: string, root: string | FileHandle, study: string, call: Call): Promise<PreparedCase> {
    this.store.project(user.id, project);
    if (!call || typeof call !== "object" || call.schema_version !== 1 || typeof call.trace_id !== "string" || !call.trace_id.length || call.trace_id.length > 100 || !(call.task_id === null || typeof call.task_id === "string" && call.task_id.length > 0 && call.task_id.length <= 100)) throw new HttpError(400, "Invalid call envelope");
    if (typeof study !== "string" || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(study) || typeof call.request_id !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(call.request_id)) throw new HttpError(400, "Invalid study/request identifier");
    const cases = new Cases(this.store);
    const existing = this.store.db.prepare("SELECT id FROM platform_studies WHERE owner=? AND project=? AND request_id=?").get(user.id, project, call.request_id);
    const reservation = this.store.db.prepare("SELECT status FROM platform_preparations WHERE owner=? AND project=? AND request_id=?").get(user.id, project, call.request_id);
    if (existing && !reservation) throw new HttpError(409, "Request already belongs to a declared-input preparation");
    cases.get(user, project, call.case_id, call.revision);
    cases.claimRequest(user, project, call.request_id, "snapshot");
    const fingerprint = JSON.stringify({ study, schema_version: call.schema_version, request_id: call.request_id, trace_id: call.trace_id, task_id: call.task_id, case_id: call.case_id, revision: call.revision });
    const acquired = this.store.db.prepare("INSERT OR IGNORE INTO platform_preparations VALUES(?,?,?,?,'preparing',NULL)").run(user.id, project, call.request_id, fingerprint).changes;
    const row = this.store.db.prepare("SELECT fingerprint,status,payload FROM platform_preparations WHERE owner=? AND project=? AND request_id=?").get(user.id, project, call.request_id)!;
    if (row.fingerprint !== fingerprint) throw new HttpError(409, "Preparation request reused with different parameters");
    if (row.status === "prepared") return JSON.parse(String(row.payload)) as PreparedCase;
    if (!acquired) throw new HttpError(409, "Preparation already reserved; inspect before retrying");
    if (row.status !== "preparing") throw new HttpError(409, "Preparation failed or interrupted; inspect retained evidence before a new request");
    return this.perform(user, project, root, study, call, cases);
  }
  private async perform(user: User, project: string, root: string | FileHandle, study: string, call: Call, cases: Cases): Promise<PreparedCase> {
    let snapshot: Snapshot | undefined;
    try {
      snapshot = await projectWorkspace(root, { action: "prepare_run", study }) as Snapshot;
      if (!snapshot.id || !Array.isArray(snapshot.inputs) || snapshot.inputs.length > 100) throw new Error("Snapshot cannot be represented by the case input contract");
      const record = cases.prepareSnapshot(user, project, call, snapshot.inputs.map(input => ({ source: input.snapshot, sha256: input.sha256 })));
      const result = { snapshot, record };
      this.store.db.prepare("UPDATE platform_preparations SET status='prepared',payload=? WHERE owner=? AND project=? AND request_id=?").run(JSON.stringify(result), user.id, project, call.request_id);
      return result;
    } catch (error) {
      this.store.db.prepare("UPDATE platform_preparations SET status='failed',payload=? WHERE owner=? AND project=? AND request_id=?").run(JSON.stringify({ snapshot, error: error instanceof Error ? error.message : "Preparation failed" }), user.id, project, call.request_id);
      throw error;
    }
  }
}
