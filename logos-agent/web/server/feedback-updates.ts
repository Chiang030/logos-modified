import type { DatabaseSync } from "node:sqlite";
import { HttpError } from "./errors.ts";

export interface FeedbackUpdate {
  id: string; kind: "bug" | "feature"; title: string; description: string;
  reporters: string[]; status: "resolved" | "partial" | "verification" | "planned";
  deployment: "deployed" | "source_only" | "not_applicable"; occurred: number | null;
  created: number; updated: number;
}
type UpdateInput = Omit<FeedbackUpdate, "created" | "updated">;
interface Row extends Omit<FeedbackUpdate, "reporters"> { reporters: string; }
function field(value: unknown, label: string, maximum: number): string {
  if (typeof value !== "string" || !value.trim() || value.length > maximum || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) throw new HttpError(400, label + "格式无效");
  return value.trim();
}
function validate(value: unknown): UpdateInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new HttpError(400, "更新记录格式无效");
  const input = value as Record<string, unknown>, id = field(input.id, "记录标识", 100);
  if (!/^[a-z0-9][a-z0-9-]+$/.test(id)) throw new HttpError(400, "记录标识只能包含小写字母、数字和连字符");
  if (input.kind !== "bug" && input.kind !== "feature") throw new HttpError(400, "记录类型无效");
  if (!["resolved", "partial", "verification", "planned"].includes(String(input.status))) throw new HttpError(400, "解决状态无效");
  if (!["deployed", "source_only", "not_applicable"].includes(String(input.deployment))) throw new HttpError(400, "上线状态无效");
  if (!Array.isArray(input.reporters) || input.reporters.length > 10) throw new HttpError(400, "提出者必须是姓名数组，未知时留空");
  const reporters = [...new Set(input.reporters.map(name => field(name, "提出者", 80)))];
  if (input.occurred !== null && (!Number.isSafeInteger(input.occurred) || Number(input.occurred) < 0 || Number(input.occurred) > Date.now())) throw new HttpError(400, "记录日期无效");
  return { id, kind: input.kind, title: field(input.title, "标题", 120), description: field(input.description, "解决说明", 6000), reporters,
    status: input.status as UpdateInput["status"], deployment: input.deployment as UpdateInput["deployment"], occurred: input.occurred as number | null };
}
export function validateFeedbackUpdates(value: unknown): UpdateInput[] {
  if (!Array.isArray(value) || !value.length || value.length > 100) throw new HttpError(400, "每批须有 1–100 条更新记录");
  const entries = value.map(validate);
  if (new Set(entries.map(item => item.id)).size !== entries.length) throw new HttpError(400, "批次内记录标识重复");
  return entries;
}

/** Maintenance history is separate from private feedback and never contributes to rankings. */
export class FeedbackUpdates {
  private readonly db: DatabaseSync;
  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec(`CREATE TABLE IF NOT EXISTS feedback_updates(
      id TEXT PRIMARY KEY,kind TEXT NOT NULL,title TEXT NOT NULL,description TEXT NOT NULL,
      reporters TEXT NOT NULL,status TEXT NOT NULL,deployment TEXT NOT NULL,occurred INTEGER,
      created INTEGER NOT NULL,updated INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS feedback_update_audit(
      id INTEGER PRIMARY KEY AUTOINCREMENT,update_id TEXT NOT NULL,actor TEXT NOT NULL,
      before_json TEXT,after_json TEXT NOT NULL,recorded INTEGER NOT NULL);`);
  }
  list(query: URLSearchParams): { items: FeedbackUpdate[]; limit: number; offset: number; hasMore: boolean } {
    const number = (key: string, fallback: number, min: number, max: number): number => {
      const value = query.get(key); if (value === null) return fallback;
      if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < min || Number(value) > max) throw new HttpError(400, "分页参数无效");
      return Number(value);
    };
    const limit = number("limit", 20, 1, 100), offset = number("offset", 0, 0, 100000);
    const rows = this.db.prepare("SELECT * FROM feedback_updates ORDER BY occurred DESC,created DESC,id LIMIT ? OFFSET ?").all(limit + 1, offset) as unknown as Row[];
    return { items: rows.slice(0, limit).map(row => ({ ...row, reporters: JSON.parse(row.reporters) })), limit, offset, hasMore: rows.length > limit };
  }
  import(value: unknown, actor: string): { inserted: number; updated: number; unchanged: number } {
    const entries = validateFeedbackUpdates(value), author = field(actor, "维护来源", 160), now = Date.now();
    const result = { inserted: 0, updated: 0, unchanged: 0 };
    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const entry of entries) {
        const prior = this.db.prepare("SELECT * FROM feedback_updates WHERE id=?").get(entry.id) as unknown as Row | undefined;
        const record = { ...entry, reporters: JSON.stringify(entry.reporters), created: prior?.created ?? now, updated: now };
        if (prior && Object.keys(entry).every(key => prior[key as keyof Row] === record[key as keyof typeof record])) { result.unchanged++; continue; }
        this.db.prepare(`INSERT INTO feedback_updates(id,kind,title,description,reporters,status,deployment,occurred,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?)
          ON CONFLICT(id) DO UPDATE SET kind=excluded.kind,title=excluded.title,description=excluded.description,reporters=excluded.reporters,
          status=excluded.status,deployment=excluded.deployment,occurred=excluded.occurred,updated=excluded.updated`)
          .run(record.id, record.kind, record.title, record.description, record.reporters, record.status, record.deployment, record.occurred, record.created, record.updated);
        this.db.prepare("INSERT INTO feedback_update_audit(update_id,actor,before_json,after_json,recorded) VALUES(?,?,?,?,?)")
          .run(entry.id, author, prior ? JSON.stringify(prior) : null, JSON.stringify(record), now);
        result[prior ? "updated" : "inserted"]++;
      }
      this.db.exec("COMMIT"); return result;
    } catch (error) { this.db.exec("ROLLBACK"); throw error; }
  }
}
