import { createHash, randomUUID } from "node:crypto";
import type { Store, User } from "../store.ts";
import { HttpError } from "../errors.ts";

export interface Evidence { source: string; sha256: string; }
export interface CaseRevision {
  schema_version: 1; case_id: string; revision: string; title: string;
  domain: "structure" | "fluid" | "circuit"; limits: string;
  sources: Evidence[]; units: Record<string, string>;
}
export interface CallEnvelope {
  schema_version: 1; request_id: string; trace_id: string; task_id: string | null;
  study_run_id: string; case_id: string; revision: string;
}
export interface StudyRecord extends CallEnvelope {
  project: string; execution: "prepared" | "completed" | "failed" | "cancelled" | "interrupted";
  acceptance: "unverified" | "passed" | "failed";
  input_sha256: string; evidence: Evidence[]; checker: string | null;
}
const hash = (value: string): string => createHash("sha256").update(value).digest("hex");
function requireValue(valid: boolean, message: string): asserts valid {
  if (!valid) throw new HttpError(400, message);
}
function evidence(values: Evidence[]): void {
  requireValue(Array.isArray(values) && values.length > 0 && values.length <= 100, "Evidence required (1–100)");
  for (const value of values) requireValue(value !== null && typeof value === "object" && typeof value.source === "string" && value.source.length > 0 && value.source.length <= 2048 && /^[a-f0-9]{64}$/.test(value.sha256), "Invalid evidence reference");
}
function revision(value: CaseRevision): void {
  requireValue(value !== null && typeof value === "object" && value.schema_version === 1 && typeof value.case_id === "string" && /^[a-z0-9_-]{1,64}$/.test(value.case_id) && typeof value.revision === "string" && /^[a-z0-9_.-]{1,64}$/.test(value.revision), "Invalid case version");
  requireValue(["structure", "fluid", "circuit"].includes(value.domain) && typeof value.title === "string" && value.title.length > 0 && value.title.length <= 120 && typeof value.limits === "string" && value.limits.length > 0 && value.limits.length <= 4000, "Case scope required");
  requireValue(value.units !== null && typeof value.units === "object" && !Array.isArray(value.units) && Object.keys(value.units).length <= 100 && Object.entries(value.units).every(([key, unit]) => key.length <= 100 && typeof unit === "string" && unit.length > 0 && unit.length <= 80), "Explicit units required");
  evidence(value.sources);
}

/** Project-private immutable index. References are not proof of retained file contents. */
export class Cases {
  private store: Store;
  constructor(store: Store) {
    this.store = store;
    store.db.exec(`
      CREATE TABLE IF NOT EXISTS platform_cases(owner TEXT NOT NULL, project TEXT NOT NULL, case_id TEXT NOT NULL, revision TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(owner,project,case_id,revision));
      CREATE TABLE IF NOT EXISTS platform_studies(id TEXT PRIMARY KEY, owner TEXT NOT NULL, project TEXT NOT NULL, request_id TEXT NOT NULL, request_hash TEXT NOT NULL, payload TEXT NOT NULL, UNIQUE(owner,project,request_id));
      CREATE TABLE IF NOT EXISTS platform_request_kinds(owner TEXT NOT NULL, project TEXT NOT NULL, request_id TEXT NOT NULL, kind TEXT NOT NULL, PRIMARY KEY(owner,project,request_id));
    `);
  }
  propose(user: User, project: string, value: CaseRevision): CaseRevision {
    this.store.project(user.id, project); revision(value);
    const payload = JSON.stringify({ schema_version: value.schema_version, case_id: value.case_id, revision: value.revision, title: value.title, domain: value.domain, limits: value.limits, sources: value.sources.map(item => ({ source: item.source, sha256: item.sha256 })), units: value.units });
    const old = this.store.db.prepare("SELECT payload FROM platform_cases WHERE owner=? AND project=? AND case_id=? AND revision=?").get(user.id, project, value.case_id, value.revision);
    if (old && old.payload !== payload) throw new HttpError(409, "Case revision is immutable");
    this.store.db.prepare("INSERT OR IGNORE INTO platform_cases VALUES(?,?,?,?,?)").run(user.id, project, value.case_id, value.revision, payload);
    const retained = this.get(user, project, value.case_id, value.revision);
    if (JSON.stringify(retained) !== payload) throw new HttpError(409, "Case revision changed concurrently");
    return retained;
  }
  search(user: User, project: string, query = ""): CaseRevision[] {
    this.store.project(user.id, project);
    requireValue(typeof query === "string" && query.length <= 200, "Invalid query");
    return this.store.db.prepare("SELECT payload FROM platform_cases WHERE owner=? AND project=? AND instr(lower(payload),lower(?))>0 ORDER BY case_id,revision LIMIT 100").all(user.id, project, query).map(row => JSON.parse(String(row.payload)) as CaseRevision);
  }
  get(user: User, project: string, id: string, version: string): CaseRevision {
    this.store.project(user.id, project);
    const row = this.store.db.prepare("SELECT payload FROM platform_cases WHERE owner=? AND project=? AND case_id=? AND revision=?").get(user.id, project, id, version);
    if (!row) throw new HttpError(404, "Case not found");
    return JSON.parse(String(row.payload)) as CaseRevision;
  }
  prepare(user: User, project: string, call: Omit<CallEnvelope, "study_run_id">, input: Evidence[]): StudyRecord {
    return this.prepareKind(user, project, call, input, "declared");
  }
  /** Trusted snapshot bridge only, never directly exposed to model payloads. */
  prepareSnapshot(user: User, project: string, call: Omit<CallEnvelope, "study_run_id">, input: Evidence[]): StudyRecord {
    return this.prepareKind(user, project, call, input, "snapshot");
  }
  private prepareKind(user: User, project: string, call: Omit<CallEnvelope, "study_run_id">, input: Evidence[], kind: "snapshot" | "declared"): StudyRecord {
    this.get(user, project, call.case_id, call.revision); evidence(input);
    requireValue(call.schema_version === 1 && typeof call.request_id === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(call.request_id) && typeof call.trace_id === "string" && call.trace_id.length > 0 && call.trace_id.length <= 100 && (call.task_id === null || typeof call.task_id === "string" && call.task_id.length > 0 && call.task_id.length <= 100), "Invalid call envelope");
    this.claimRequest(user, project, call.request_id, kind);
    const envelope = { schema_version: call.schema_version, request_id: call.request_id, trace_id: call.trace_id, task_id: call.task_id, case_id: call.case_id, revision: call.revision };
    const fingerprint = hash(JSON.stringify({ call: envelope, input }));
    const old = this.store.db.prepare("SELECT request_hash,payload FROM platform_studies WHERE owner=? AND project=? AND request_id=?").get(user.id, project, call.request_id);
    if (old) {
      if (old.request_hash !== fingerprint) throw new HttpError(409, "Request key reused with different input");
      return JSON.parse(String(old.payload)) as StudyRecord;
    }
    const result: StudyRecord = { ...envelope, study_run_id: randomUUID(), project, execution: "prepared", acceptance: "unverified", input_sha256: hash(JSON.stringify(input)), evidence: input, checker: null };
    this.store.db.prepare("INSERT OR IGNORE INTO platform_studies VALUES(?,?,?,?,?,?)").run(result.study_run_id, user.id, project, call.request_id, fingerprint, JSON.stringify(result));
    const retained = this.store.db.prepare("SELECT request_hash,payload FROM platform_studies WHERE owner=? AND project=? AND request_id=?").get(user.id, project, call.request_id)!;
    if (retained.request_hash !== fingerprint) throw new HttpError(409, "Request key reused concurrently with different input");
    return JSON.parse(String(retained.payload)) as StudyRecord;
  }
  claimRequest(user: User, project: string, request: string, kind: "snapshot" | "declared"): void {
    this.store.project(user.id, project);
    this.store.db.prepare("INSERT OR IGNORE INTO platform_request_kinds VALUES(?,?,?,?)").run(user.id, project, request, kind);
    const row = this.store.db.prepare("SELECT kind FROM platform_request_kinds WHERE owner=? AND project=? AND request_id=?").get(user.id, project, request)!;
    if (row.kind !== kind) throw new HttpError(409, "Request belongs to a different preparation kind");
  }
  run(user: User, project: string, id: string): StudyRecord {
    this.store.project(user.id, project);
    const row = this.store.db.prepare("SELECT payload FROM platform_studies WHERE id=? AND owner=? AND project=?").get(id, user.id, project);
    if (!row) throw new HttpError(404, "Study run not found");
    return JSON.parse(String(row.payload)) as StudyRecord;
  }
  /** Records terminal execution once. A completed process is never engineering acceptance. */
  finish(user: User, project: string, id: string, status: Exclude<StudyRecord["execution"], "prepared">, outputs: Evidence[]): StudyRecord {
    const value = this.run(user, project, id); evidence(outputs);
    requireValue(["completed", "failed", "cancelled", "interrupted"].includes(status), "Invalid terminal status");
    if (value.execution !== "prepared") throw new HttpError(409, "Execution already recorded; inspect instead of replaying");
    return this.save(user, { ...value, execution: status, evidence: [...value.evidence, ...outputs] }, value);
  }
  /** Only the fixed offline beam checker is supported; no model-supplied PASS or thresholds. */
  validateBeam(user: User, project: string, id: string, bytes: string): StudyRecord {
    const value = this.run(user, project, id);
    if (value.execution !== "completed" || value.acceptance !== "unverified") throw new HttpError(409, "Run is not awaiting validation");
    const item = this.get(user, project, value.case_id, value.revision);
    requireValue(item.case_id === "beam-regression" && item.domain === "structure" && item.units.displacement === "m" && item.units.force === "N" && item.units.moment === "N*m", "Checker requires the SI beam regression fixture");
    requireValue(value.evidence.some(ref => ref.sha256 === hash(bytes)), "Result bytes do not match recorded evidence");
    const passed = checkBeam(bytes);
    return this.save(user, { ...value, acceptance: passed ? "passed" : "failed", checker: "beam-equilibrium-v1" }, value);
  }
  private save(user: User, value: StudyRecord, expected: StudyRecord): StudyRecord {
    const result = this.store.db.prepare("UPDATE platform_studies SET payload=? WHERE id=? AND owner=? AND project=? AND payload=?").run(JSON.stringify(value), value.study_run_id, user.id, value.project, JSON.stringify(expected));
    if (!result.changes) throw new HttpError(409, "Study record changed concurrently");
    return value;
  }
}

/** Checks the fixed 1 m, 100 N, 210 GPa, 0.02 x 0.04 m beam; not a new solve. */
export function checkBeam(bytes: string): boolean {
  requireValue(bytes.length <= 65536, "Beam report too large");
  const value: unknown = JSON.parse(bytes);
  requireValue(value !== null && typeof value === "object" && !Array.isArray(value), "Invalid beam report");
  const row = value as Record<string, unknown>;
  const numbers = [row.tip_uz_m, row.root_fz_N, row.root_my_Nm];
  requireValue(numbers.every(number => typeof number === "number" && Number.isFinite(number)), "Missing finite beam measurements");
  const [tip, force, moment] = numbers as number[];
  const expected = 100 / (3 * 210e9 * (0.02 * 0.04 ** 3 / 12));
  return tip < 0 && Math.abs(Math.abs(tip) / expected - 1) <= 0.01 && Math.abs(force - 100) <= 0.1 && Math.abs(moment + 100) <= 0.1;
}
