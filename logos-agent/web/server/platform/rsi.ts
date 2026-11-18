import { PlatformTools, type PlatformContext } from "./tools.ts";
import { checkBeam } from "./cases.ts";
import type { MemoryRecord } from "./memory.ts";

export interface DistillationCandidate {
  key: string; content: string; requestId: string; expectedVersion?: number;
  evidence: { kind: string; ref: string; hash?: string }[];
}
/** Safe RSI semantic adapter; not a port of upstream DSH code or a signer of model verdicts. */
export class RsiAdapter {
  private readonly tools: PlatformTools;
  constructor(tools: PlatformTools) { this.tools = tools; }
  query(context: PlatformContext, query: string): MemoryRecord[] {
    return this.tools.invoke(context, { operation: "memory.query", arguments: { query } }) as MemoryRecord[];
  }
  /** Model-generated distillation remains a candidate even if it claims PASS in its text. */
  distill(context: PlatformContext, candidate: DistillationCandidate): MemoryRecord {
    return this.tools.invoke(context, { operation: "memory.propose", arguments: { key: candidate.key, content: candidate.content, requestId: candidate.requestId, expectedVersion: candidate.expectedVersion, evidence: candidate.evidence } }) as MemoryRecord;
  }
  /** Read-only suggestions: textual differences are not authoritative engineering conflicts. */
  reconcile(context: PlatformContext, key: string, proposedContent: string): { id: string; version: number; relation: "identical" | "review_required" }[] {
    if (!key.trim() || key.length > 200 || !proposedContent.trim() || proposedContent.length > 100_000) throw new Error("Bounded key/content required");
    const item = this.tools.invoke(context, { operation: "memory.current", arguments: { key } }) as MemoryRecord | null;
    return item ? [{ id: item.id, version: item.version, relation: item.content === proposedContent ? "identical" : "review_required" }] : [];
  }
  /** Fixed offline check only. No receipt, trust promotion or generic model PASS acceptance. */
  verifyHistoricalBeam(bytes: string): { checker: string; passed: boolean; scope: string } {
    return { checker: "beam-equilibrium-v1", passed: checkBeam(bytes), scope: "historical measurement replay; solver provenance and physical validation not established" };
  }
}
