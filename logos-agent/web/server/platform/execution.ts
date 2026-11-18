import { createHash } from "node:crypto";
import type { Store, User } from "../store.ts";
import { HttpError } from "../errors.ts";
import { Cases, type StudyRecord } from "./cases.ts";
import type { PreparedCase } from "./preparation.ts";

export interface ExecutionBudget { timeoutMs: number; maxOutputBytes: number; }
export interface ExecutionRequest { requestId: string; preparationRequestId: string; budget: ExecutionBudget; }
export type ExecutionStatus = "completed" | "failed" | "cancelled" | "interrupted";
export interface ExecutorResult { status: ExecutionStatus; stdout: string; stderr: string; }
export interface TrustedExecutor {
  readonly id: string;
  execute(input: Readonly<{ prepared: PreparedCase; budget: ExecutionBudget; signal: AbortSignal }>): Promise<ExecutorResult>;
}
export interface ExecutionRecord {
  requestId: string; studyRunId: string; executorId: string; status: ExecutionStatus;
  stdout: string; stderr: string; note: string; logsSha256: string; outputTruncated: boolean;
  study: StudyRecord;
}
type Row = { fingerprint: string; state: string; payload: string | null };
const hash = (value: string): string => createHash("sha256").update(value).digest("hex");
const clip = (value: string, bytes: number): string => new TextDecoder().decode(Buffer.from(value).subarray(0, bytes), { stream: true });
function validate(request: ExecutionRequest): void {
  if (!request || !/^[a-zA-Z0-9_-]{1,100}$/.test(request.requestId) || !/^[a-zA-Z0-9_-]{1,100}$/.test(request.preparationRequestId)) throw new HttpError(400, "Invalid execution request");
  const budget = request.budget;
  if (!budget || !Number.isInteger(budget.timeoutMs) || budget.timeoutMs < 1 || budget.timeoutMs > 3_600_000 || !Number.isInteger(budget.maxOutputBytes) || budget.maxOutputBytes < 1 || budget.maxOutputBytes > 1_048_576) throw new HttpError(400, "Invalid execution budget");
}
/** Injected trusted executor only; never constructs commands or launches processes. */
export class ExecutionGateway {
  private store: Store;
  private executor: TrustedExecutor;
  constructor(store: Store, executor: TrustedExecutor) {
    if (!executor.id || executor.id.length > 100) throw new Error("Trusted executor ID required");
    this.store = store; this.executor = executor;
    store.db.exec(`CREATE TABLE IF NOT EXISTS platform_executions(
      owner TEXT NOT NULL, project TEXT NOT NULL, request_id TEXT NOT NULL,
      study_run_id TEXT NOT NULL UNIQUE, fingerprint TEXT NOT NULL, state TEXT NOT NULL, payload TEXT,
      PRIMARY KEY(owner,project,request_id))`);
  }
  async execute(user: User, project: string, request: ExecutionRequest, signal?: AbortSignal): Promise<ExecutionRecord> {
    this.store.project(user.id, project); validate(request);
    const prepared = this.prepared(user, project, request.preparationRequestId);
    const fingerprint = JSON.stringify({ preparationRequestId: request.preparationRequestId, executorId: this.executor.id, timeoutMs: request.budget.timeoutMs, maxOutputBytes: request.budget.maxOutputBytes });
    const old = this.row(user, project, request.requestId);
    if (old) return this.replay(old, fingerprint);
    const cases = new Cases(this.store), study = cases.run(user, project, prepared.record.study_run_id);
    if (study.execution !== "prepared" || study.input_sha256 !== prepared.record.input_sha256) throw new HttpError(409, "Prepared study changed; inspect before execution");
    const acquired = this.store.db.prepare("INSERT OR IGNORE INTO platform_executions VALUES(?,?,?,?,?,'reserved',NULL)").run(user.id, project, request.requestId, study.study_run_id, fingerprint).changes;
    if (!acquired) {
      const duplicate = this.row(user, project, request.requestId);
      if (duplicate) return this.replay(duplicate, fingerprint);
      throw new HttpError(409, "Snapshot already reserved for execution; no automatic retry");
    }
    return this.perform(user, project, request, prepared, cases, signal);
  }
  private prepared(user: User, project: string, id: string): PreparedCase {
    const row = this.store.db.prepare("SELECT status,payload FROM platform_preparations WHERE owner=? AND project=? AND request_id=?").get(user.id, project, id);
    if (!row || row.status !== "prepared" || !row.payload) throw new HttpError(409, "Completed snapshot preparation required");
    const value = JSON.parse(String(row.payload)) as PreparedCase;
    if (!value.snapshot?.id || !value.snapshot.inputs?.length || value.record?.project !== project) throw new HttpError(409, "Invalid retained preparation");
    return value;
  }
  private row(user: User, project: string, id: string): Row | undefined {
    return this.store.db.prepare("SELECT fingerprint,state,payload FROM platform_executions WHERE owner=? AND project=? AND request_id=?").get(user.id, project, id) as Row | undefined;
  }
  private replay(row: Row, fingerprint: string): ExecutionRecord {
    if (row.fingerprint !== fingerprint) throw new HttpError(409, "Execution request reused with different parameters");
    if (row.state !== "finished" || !row.payload) throw new HttpError(409, "Execution reserved or interrupted; inspect retained state, never replay blindly");
    return JSON.parse(row.payload) as ExecutionRecord;
  }
  private async perform(user: User, project: string, request: ExecutionRequest, prepared: PreparedCase, cases: Cases, signal?: AbortSignal): Promise<ExecutionRecord> {
    const controller = new AbortController();
    let timedOut = false;
    const abort = (): void => controller.abort(signal?.reason);
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
    const timer = setTimeout(() => { timedOut = true; controller.abort(new Error("Execution deadline")); }, request.budget.timeoutMs);
    let result: ExecutorResult = { status: "cancelled", stdout: "", stderr: "" }, note = "";
    try {
      if (!controller.signal.aborted) result = await this.executor.execute({ prepared: structuredClone(prepared), budget: { ...request.budget }, signal: controller.signal });
      if (!["completed", "failed", "cancelled", "interrupted"].includes(result.status) || typeof result.stdout !== "string" || typeof result.stderr !== "string") throw new Error("Invalid executor result");
      if (controller.signal.aborted) result = { ...result, status: timedOut ? "interrupted" : "cancelled" };
    } catch (error) {
      result = { status: controller.signal.aborted ? (timedOut ? "interrupted" : "cancelled") : "interrupted", stdout: "", stderr: "" };
      note = error instanceof Error ? error.message.slice(0, 2000) : "Executor threw; external state unknown";
    } finally { clearTimeout(timer); signal?.removeEventListener("abort", abort); }
    return this.commit(user, project, request, prepared, cases, result, note);
  }
  private commit(user: User, project: string, request: ExecutionRequest, prepared: PreparedCase, cases: Cases, result: ExecutorResult, note: string): ExecutionRecord {
    const maximum = request.budget.maxOutputBytes;
    const outputTruncated = Buffer.byteLength(result.stdout) + Buffer.byteLength(result.stderr) > maximum;
    const stdout = clip(result.stdout, maximum);
    const stderr = clip(result.stderr, Math.max(0, maximum - Buffer.byteLength(stdout)));
    const logs = JSON.stringify({ stdout, stderr, note, outputTruncated });
    const logsSha256 = hash(logs), status = outputTruncated && result.status === "completed" ? "failed" : result.status;
    this.store.db.exec("BEGIN IMMEDIATE");
    try {
      const study = cases.finish(user, project, prepared.record.study_run_id, status, [{ source: "execution:" + request.requestId + "/logs.json", sha256: logsSha256 }]);
      const value: ExecutionRecord = { requestId: request.requestId, studyRunId: study.study_run_id, executorId: this.executor.id, status, stdout, stderr, note, logsSha256, outputTruncated, study };
      const changed = this.store.db.prepare("UPDATE platform_executions SET state='finished',payload=? WHERE owner=? AND project=? AND request_id=? AND state='reserved'").run(JSON.stringify(value), user.id, project, request.requestId).changes;
      if (!changed) throw new HttpError(409, "Execution reservation changed; inspect output");
      this.store.db.exec("COMMIT"); return value;
    } catch (error) { this.store.db.exec("ROLLBACK"); throw error; }
  }
}
