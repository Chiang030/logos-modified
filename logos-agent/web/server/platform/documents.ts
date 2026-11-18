import { createHash } from "node:crypto";
import type { Store, User } from "../store.ts";
import { HttpError } from "../errors.ts";

export const DOCUMENT_LIMITS = Object.freeze({ text: 100_000, title: 200, source: 2048, sources: 20, records: 1000, query: 200, results: 100 });
export interface DocumentSource { source: string; sha256: string; }
export interface DocumentInput {
  document_id: string;
  version: string;
  title: string;
  /** Caller-supplied extracted text, preserved without normalization. */
  text: string;
  sources: DocumentSource[];
}
export interface DocumentRecord extends DocumentInput {
  text_sha256: string;
  created: number;
  retracted: number | null;
}
type Row = { payload: string; created: number; retracted: number | null };
const hash = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");
function requireValue(valid: boolean, message: string): asserts valid {
  if (!valid) throw new HttpError(400, message);
}
function boundedText(value: unknown, maximum: number): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= maximum && !value.includes("\0");
}
function identity(id: string, version: string): void {
  requireValue(typeof id === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(id) && typeof version === "string" && /^[a-zA-Z0-9_.-]{1,64}$/.test(version), "Invalid document identity/version");
}
function validate(input: DocumentInput): void {
  requireValue(input !== null && typeof input === "object", "Document input required");
  identity(input.document_id, input.version);
  requireValue(boundedText(input.title, DOCUMENT_LIMITS.title) && boundedText(input.text, DOCUMENT_LIMITS.text), "Document title/text required and bounded");
  requireValue(Array.isArray(input.sources) && input.sources.length > 0 && input.sources.length <= DOCUMENT_LIMITS.sources, "Document sources required and bounded");
  for (const source of input.sources) {
    requireValue(source !== null && typeof source === "object" && boundedText(source.source, DOCUMENT_LIMITS.source) && typeof source.sha256 === "string" && /^[a-f0-9]{64}$/.test(source.sha256), "Invalid source reference/sha256");
  }
}
function record(row: Row): DocumentRecord {
  return { ...JSON.parse(row.payload) as DocumentInput & { text_sha256: string }, created: row.created, retracted: row.retracted };
}

/** Project-private extracted text storage. Source references are not fetched or executed. */
export class Documents {
  private readonly store: Store;
  constructor(store: Store) {
    this.store = store;
    store.db.exec(`CREATE TABLE IF NOT EXISTS platform_documents(
      owner TEXT NOT NULL, project TEXT NOT NULL, document_id TEXT NOT NULL, version TEXT NOT NULL,
      title TEXT NOT NULL, text TEXT NOT NULL, payload TEXT NOT NULL,
      created INTEGER NOT NULL, retracted INTEGER,
      PRIMARY KEY(owner,project,document_id,version)
    ); CREATE INDEX IF NOT EXISTS platform_documents_scope ON platform_documents(owner,project,retracted);`);
  }
  /** Identical version retries return the original record, including its withdrawal state. */
  put(user: User, project: string, input: DocumentInput): DocumentRecord {
    this.store.project(user.id, project);
    validate(input);
    const payload = JSON.stringify({ document_id: input.document_id, version: input.version, title: input.title, text: input.text,
      sources: input.sources.map(source => ({ source: source.source, sha256: source.sha256 })), text_sha256: hash(input.text) });
    this.store.db.exec("BEGIN IMMEDIATE");
    try {
      const old = this.find(user, project, input.document_id, input.version);
      if (old && old.payload !== payload) throw new HttpError(409, "Document version is immutable");
      if (old) { this.store.db.exec("COMMIT"); return record(old); }
      const count = this.store.db.prepare("SELECT count(*) AS total FROM platform_documents WHERE owner=? AND project=?").get(user.id, project)!;
      if (Number(count.total) >= DOCUMENT_LIMITS.records) throw new HttpError(409, "Project document version limit reached");
      const row: Row = { payload, created: Date.now(), retracted: null };
      this.store.db.prepare("INSERT INTO platform_documents VALUES(?,?,?,?,?,?,?,?,?)")
        .run(user.id, project, input.document_id, input.version, input.title, input.text, payload, row.created, null);
      this.store.db.exec("COMMIT");
      return record(row);
    } catch (error) {
      this.store.db.exec("ROLLBACK");
      throw error;
    }
  }
  /** Explicit historical lookup includes withdrawn versions for authorized audit. */
  get(user: User, project: string, id: string, version: string): DocumentRecord {
    this.store.project(user.id, project);
    identity(id, version);
    const row = this.find(user, project, id, version);
    if (!row) throw new HttpError(404, "Document version not found");
    return record(row);
  }
  /** Literal substring search over title/text, not JSON metadata; all active versions may match. */
  search(user: User, project: string, query: string, limit = 20): DocumentRecord[] {
    this.store.project(user.id, project);
    requireValue(boundedText(query, DOCUMENT_LIMITS.query), "Non-empty bounded query required");
    requireValue(Number.isInteger(limit) && limit >= 1 && limit <= DOCUMENT_LIMITS.results, "Invalid document query limit");
    return this.store.db.prepare(`SELECT payload,created,retracted FROM platform_documents
      WHERE owner=? AND project=? AND retracted IS NULL
        AND (instr(lower(title),lower(?))>0 OR instr(lower(text),lower(?))>0)
      ORDER BY created DESC,document_id,version LIMIT ?`).all(user.id, project, query, query, limit)
      .map(row => record(row as Row));
  }
  /** Withdrawal changes only lifecycle metadata and cannot be undone by a put retry. */
  retract(user: User, project: string, id: string, version: string): DocumentRecord {
    this.store.project(user.id, project);
    identity(id, version);
    if (!this.find(user, project, id, version)) throw new HttpError(404, "Document version not found");
    this.store.db.prepare(`UPDATE platform_documents SET retracted=?
      WHERE owner=? AND project=? AND document_id=? AND version=? AND retracted IS NULL`)
      .run(Date.now(), user.id, project, id, version);
    return record(this.find(user, project, id, version)!);
  }
  private find(user: User, project: string, id: string, version: string): Row | undefined {
    return this.store.db.prepare("SELECT payload,created,retracted FROM platform_documents WHERE owner=? AND project=? AND document_id=? AND version=?")
      .get(user.id, project, id, version) as Row | undefined;
  }
}
