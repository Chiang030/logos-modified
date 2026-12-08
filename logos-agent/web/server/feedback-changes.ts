import type { DatabaseSync } from "node:sqlite";
import type { User } from "./store.ts";
import { HttpError } from "./errors.ts";

/** The release decision is distinct from feedback moderation and its leaderboard. */
export class FeedbackChanges {
  constructor(privateDatabase: DatabaseSync) {
    this.db = privateDatabase;
    this.db.exec(`CREATE TABLE IF NOT EXISTS feedback_changes(
      feedback TEXT PRIMARY KEY REFERENCES feedback(id), state TEXT NOT NULL DEFAULT 'queued',
      snapshot TEXT NOT NULL DEFAULT '', digest TEXT NOT NULL DEFAULT '', summary TEXT NOT NULL DEFAULT '',
      patch TEXT NOT NULL DEFAULT '', checks TEXT NOT NULL DEFAULT '', reviewer TEXT, decided INTEGER,
      updated INTEGER NOT NULL)`);
  }
  private readonly db: DatabaseSync;
  queue(id: string, now: number): void {
    this.db.prepare("INSERT INTO feedback_changes(feedback,updated) VALUES(?,?)").run(id, now);
  }
  get(user: User, id: string) {
    const row = this.db.prepare(`SELECT f.owner,c.state,c.snapshot,c.digest,c.summary,c.patch,c.checks,c.decided,c.updated
      FROM feedback_changes c JOIN feedback f ON f.id=c.feedback WHERE c.feedback=?`).get(id);
    if (!row || (!user.admin && row.owner !== user.id)) throw new HttpError(404, "没有自动修改任务");
    const canDecide = user.admin && user.id === process.env.LOGOS_FEEDBACK_RELEASE_OWNER;
    return {state:row.state, updated:row.updated, canDecide, ...(canDecide ? {
      snapshot:row.snapshot, digest:row.digest, summary:row.summary, patch:row.patch, checks:row.checks, decided:row.decided
    } : {})};
  }
  decide(user: User, id: string, input: Record<string,unknown>): void {
    if (!user.admin || user.id !== process.env.LOGOS_FEEDBACK_RELEASE_OWNER) throw new HttpError(403, "仅发布负责人可审批");
    if (input.action === "retry") {
      const retried=this.db.prepare("UPDATE feedback_changes SET state='queued',snapshot='',digest='',summary='',patch='',checks='',reviewer=NULL,decided=NULL,updated=? WHERE feedback=? AND state='blocked'")
        .run(Date.now(),id);
      if (!retried.changes) throw new HttpError(409,"任务状态已变化，请刷新");
      return;
    }
    if (!["approve","reject"].includes(String(input.action)) || typeof input.digest !== "string" || !/^[a-f0-9]{64}$/.test(input.digest))
      throw new HttpError(400, "无效的候选版本或决定");
    const now = Date.now();
    const result = this.db.prepare(`UPDATE feedback_changes SET state=?,reviewer=?,decided=?,updated=?
      WHERE feedback=? AND state='review' AND digest=?`).run(input.action === "approve" ? "approved" : "rejected",user.id,now,now,id,input.digest);
    if (!result.changes) throw new HttpError(409, "版本或审批状态已变化，请刷新");
  }
}
