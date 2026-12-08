import { DatabaseSync } from "node:sqlite";
import { access, readFile } from "node:fs/promises";
import { FeedbackUpdates, validateFeedbackUpdates } from "../server/feedback-updates.ts";

// Local maintenance CLI only. No HTTP write route, account impersonation or built-in names.
const [database, input, actor] = process.argv.slice(2);
if (!database || !input || !actor) throw new Error("Usage: node --experimental-strip-types scripts/import-feedback-updates.ts DATABASE JSON_FILE AUDIT_SOURCE");
const value: unknown = JSON.parse(await readFile(input, "utf8"));
validateFeedbackUpdates(value);
await access(database);
const db = new DatabaseSync(database);
try {
  db.exec("PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;");
  if (!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='feedback'").get()) throw new Error("Expected an initialized LOGOS feedback database; import cancelled");
  const result = new FeedbackUpdates(db).import(value, actor);
  console.log(JSON.stringify(result));
} finally { db.close(); }
