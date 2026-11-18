import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { Store } from "../store.ts";

export type MemoryStatus = "candidate" | "published" | "retracted";
export type MemoryRole = "member" | "reviewer";
export interface MemoryContext { readonly owner: string; readonly project: string; readonly role: MemoryRole; readonly actor: string; }
export interface MemoryEvidence { readonly kind: string; readonly ref: string; readonly hash?: string; }
export interface MemoryInput { readonly key: string; readonly content: string; readonly evidence: readonly MemoryEvidence[]; readonly requestId: string; readonly expectedVersion?: number; }
export interface MemoryRecord { id: string; key: string; content: string; evidence: MemoryEvidence[]; owner: string; project: string; proposer: string; reviewer: string | null; version: number; status: MemoryStatus; requestId: string; created: number; }
export interface MemorySearch { readonly query?: string; readonly includeCandidates?: boolean; }

type Row = { id: string; owner: string; project: string; key: string; content: string; evidence: string; proposer: string; reviewer: string | null; version: number; status: MemoryStatus; request_id: string; created: number };

/** Project-scoped, single-authority memory adapter. It deliberately does not import dsh-rsi. */
export class MemoryService {
  readonly db: DatabaseSync;
  private readonly verifyProject: (owner: string, project: string) => void;
  constructor(source: Store | DatabaseSync, verifyProject?: (owner: string, project: string) => void) {
    this.db = source instanceof Store ? source.db : source;
    this.verifyProject = source instanceof Store ? (owner, project) => { source.project(owner, project); } : (verifyProject ?? (() => { throw new Error("raw DatabaseSync requires project verification"); }));
    this.db.exec(`CREATE TABLE IF NOT EXISTS memory_records(
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, project TEXT NOT NULL, key TEXT NOT NULL,
      content TEXT NOT NULL, evidence TEXT NOT NULL, proposer TEXT NOT NULL,
      reviewer TEXT, version INTEGER NOT NULL, status TEXT NOT NULL CHECK(status IN ('candidate','published','retracted')),
      request_id TEXT NOT NULL, created INTEGER NOT NULL,
      UNIQUE(owner, project, request_id), UNIQUE(owner, project, key, version)
    ); CREATE INDEX IF NOT EXISTS memory_scope ON memory_records(owner, project, status, key);
    CREATE TABLE IF NOT EXISTS memory_request_versions(record_id TEXT PRIMARY KEY, expected_version INTEGER);`);
  }
  propose(context: MemoryContext, input: MemoryInput): MemoryRecord {
    this.authorize(context, "member");
    this.validateInput(input);
    const evidence = JSON.stringify(input.evidence);
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const idem = this.db.prepare("SELECT * FROM memory_records WHERE owner=? AND project=? AND request_id=?").get(context.owner, context.project, input.requestId) as Row | undefined;
      if (idem) {
        const condition = this.db.prepare("SELECT expected_version FROM memory_request_versions WHERE record_id=?").get(idem.id);
        if (!condition || condition.expected_version !== (input.expectedVersion ?? null) || idem.key !== input.key || idem.content !== input.content || idem.evidence !== evidence) throw new Error("memory idempotency conflict");
        this.db.exec("COMMIT");
        return this.fromRow(idem);
      }
      const prior = this.latest(context, input.key);
      if (!prior && input.expectedVersion !== undefined && input.expectedVersion !== 0) throw new Error("memory version conflict: no prior version");
      if (prior && input.expectedVersion !== prior.version) throw new Error(`memory version conflict: expected ${input.expectedVersion ?? "none"}, current ${prior.version}`);
      const row: Row = { id: randomUUID(), owner: context.owner, project: context.project, key: input.key, content: input.content, evidence, proposer: context.actor, reviewer: null, version: (prior?.version ?? 0) + 1, status: "candidate", request_id: input.requestId, created: Date.now() };
      this.db.prepare("INSERT INTO memory_records VALUES(?,?,?,?,?,?,?,?,?,?,?,?)").run(row.id,row.owner,row.project,row.key,row.content,row.evidence,row.proposer,row.reviewer,row.version,row.status,row.request_id,row.created);
      this.db.prepare("INSERT INTO memory_request_versions VALUES(?,?)").run(row.id, input.expectedVersion ?? null);
      this.db.exec("COMMIT");
      return this.fromRow(row);
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
  search(context: MemoryContext, search: MemorySearch = {}): MemoryRecord[] {
    this.authorize(context, "member");
    if (search.query !== undefined && (typeof search.query !== "string" || search.query.length > 200)) throw new Error("invalid query");
    const statuses = search.includeCandidates ? ["published", "candidate"] : ["published"];
    const latestPublished = search.includeCandidates ? "" : " AND version=(SELECT MAX(newer.version) FROM memory_records newer WHERE newer.owner=memory_records.owner AND newer.project=memory_records.project AND newer.key=memory_records.key AND newer.status IN ('published','retracted'))";
    const rows = this.db.prepare(`SELECT * FROM memory_records WHERE owner=? AND project=? AND status IN (${statuses.map(() => "?").join(",")})${latestPublished} AND (instr(lower(key),lower(?))>0 OR instr(lower(content),lower(?))>0) ORDER BY created DESC LIMIT 100`).all(context.owner, context.project, ...statuses, search.query?.trim() ?? "", search.query?.trim() ?? "") as unknown as Row[];
    return rows.map((row) => this.fromRow(row));
  }
  current(context: MemoryContext, key: string): MemoryRecord | null {
    this.authorize(context, "member");
    if (typeof key !== "string" || !key.trim() || key.length > 200) throw new Error("invalid key");
    const row = this.db.prepare("SELECT * FROM memory_records WHERE owner=? AND project=? AND key=? AND status IN ('published','retracted') ORDER BY version DESC LIMIT 1").get(context.owner, context.project, key) as Row | undefined;
    return row?.status === "published" ? this.fromRow(row) : null;
  }
  get(context: MemoryContext, id: string): MemoryRecord {
    this.authorize(context, "member");
    const row = this.db.prepare("SELECT * FROM memory_records WHERE id=? AND owner=? AND project=?").get(id, context.owner, context.project) as Row | undefined;
    if (!row) throw new Error("memory not found");
    return this.fromRow(row);
  }
  approve(context: MemoryContext, id: string): MemoryRecord {
    this.authorize(context, "reviewer");
    const row = this.get(context, id);
    if (row.status !== "candidate") throw new Error("memory is not a candidate");
    if (row.proposer === context.actor) throw new Error("proposer cannot approve own memory");
    const result = this.db.prepare("UPDATE memory_records SET status='published', reviewer=? WHERE id=? AND status='candidate'").run(context.actor, id);
    if (!result.changes) throw new Error("memory approval conflict");
    return this.get(context, id);
  }
  retract(context: MemoryContext, id: string): MemoryRecord {
    this.authorize(context, "reviewer");
    this.get(context, id);
    const result = this.db.prepare("UPDATE memory_records SET status='retracted', reviewer=? WHERE id=? AND status='published'").run(context.actor, id);
    if (!result.changes) throw new Error("memory retraction conflict");
    return this.get(context, id);
  }
  compare(context: MemoryContext, key: string): MemoryRecord[] { this.authorize(context, "member"); return this.db.prepare("SELECT * FROM memory_records WHERE owner=? AND project=? AND key=? ORDER BY version").all(context.owner, context.project, key).map((r) => this.fromRow(r as Row)); }
  private latest(context: MemoryContext, key: string): MemoryRecord | undefined { const row = this.db.prepare("SELECT * FROM memory_records WHERE owner=? AND project=? AND key=? ORDER BY version DESC LIMIT 1").get(context.owner, context.project, key) as Row | undefined; return row && this.fromRow(row); }
  private authorize(context: MemoryContext, role: MemoryRole): void { if (!context.owner?.trim() || !context.project?.trim() || !context.actor?.trim()) throw new Error("trusted owner/project/actor required"); this.verifyProject(context.owner, context.project); if (role === "reviewer" && context.role !== "reviewer") throw new Error("reviewer role required"); }
  private validateInput(input: MemoryInput): void {
    if (input.expectedVersion !== undefined && (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 0)) throw new Error("invalid expectedVersion");
    if (!input.key?.trim() || !input.content?.trim() || !input.requestId?.trim() || !Array.isArray(input.evidence) || !input.evidence.length || input.evidence.length > 100 || input.key.length > 200 || input.content.length > 100_000 || input.requestId.length > 200) throw new Error("key, content, requestId and evidence are required and bounded");
    if (input.evidence.some((item) => !item?.kind?.trim() || !item?.ref?.trim() || item.kind.length > 100 || item.ref.length > 1000 || (item.hash !== undefined && item.hash.length > 200))) throw new Error("invalid evidence");
  }
  private fromRow(row: Row): MemoryRecord { return { id: row.id, owner: row.owner, project: row.project, key: row.key, content: row.content, evidence: JSON.parse(row.evidence) as MemoryEvidence[], proposer: row.proposer, reviewer: row.reviewer, version: row.version, status: row.status, requestId: row.request_id, created: row.created }; }
}
