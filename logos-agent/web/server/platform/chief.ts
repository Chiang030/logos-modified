/** Standalone contracts only: no queue, solver, storage, identity or approval adapter. */
export type ChiefStatus = "clarification" | "planned" | "executing" | "verification" | "approval" | "accepted" | "failed" | "cancelled" | "budget_exceeded";
export type Resources = Readonly<{ modelTokens: number; solverCalls: number; licenseMs: number; attempts: number }>;
export type Criterion = Readonly<{ id: string; unit: string; minimum: number; maximum: number }>;
export type Stage = Readonly<{ id: string; executorId: string; criteria: readonly Criterion[] }>;
export type ChiefPlan = Readonly<{
  taskId: string;
  studyRunId?: string;
  stages: readonly Stage[];
  budget: Resources;
  deadlineMs: number;
}>;
export type Check = Readonly<{ criterionId: string; unit: string; value: number; evidenceRef: string }>;
export type Verification = Readonly<{
  verifierId: string;
  method: "deterministic";
  checks: readonly Check[];
  unresolved: readonly string[];
}>;
export type ChiefState = Readonly<{
  plan: ChiefPlan;
  status: ChiefStatus;
  stageIndex: number;
  lastTimeMs: number;
  usage: Resources;
  completed: readonly string[];
  approvals: readonly Readonly<{ stageId: string; reviewerId: string; decisionRef: string; executionEvidence: readonly string[]; verification: Verification }>[];
  executionEvidence: readonly string[];
  verification?: Verification;
  reason?: string;
}>;
export type ChiefEvent =
  | { type: "plan"; unresolved: readonly string[] }
  | { type: "start"; stageId: string }
  | { type: "consume"; usage: Resources }
  | { type: "executed"; stageId: string; evidenceRefs: readonly string[] }
  | { type: "verify"; stageId: string; report: Verification }
  | { type: "approve"; stageId: string; reviewerId: string; decisionRef: string }
  | { type: "cancel"; reason: string }
  | { type: "fail"; reason: string }
  | { type: "tick" };

const keys = ["modelTokens", "solverCalls", "licenseMs", "attempts"] as const;
const terminal = new Set<ChiefStatus>(["accepted", "failed", "cancelled", "budget_exceeded"]);
const nonempty = (value: string): boolean => typeof value === "string" && value.trim().length > 0;
function requireThat(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function resources(value: Resources): void {
  requireThat(keys.every(key => Number.isSafeInteger(value[key]) && value[key] >= 0), "Resources must be nonnegative safe integers");
}
function time(value: number): void {
  requireThat(Number.isSafeInteger(value) && value >= 0, "Time must be a nonnegative safe integer");
}
function validateStage(stage: Stage): void {
  requireThat(nonempty(stage.id) && nonempty(stage.executorId), "Stage and executor IDs required");
  requireThat(stage.criteria.length > 0, "Each stage needs frozen acceptance criteria");
  requireThat(new Set(stage.criteria.map(item => item.id)).size === stage.criteria.length, "Duplicate criterion ID");
  for (const item of stage.criteria) {
    requireThat(nonempty(item.id) && nonempty(item.unit) && Number.isFinite(item.minimum) && Number.isFinite(item.maximum) && item.minimum <= item.maximum, "Invalid acceptance criterion");
  }
}
/** Clone caller inputs so later plan edits cannot alter already registered thresholds. */
export function createChief(plan: ChiefPlan, nowMs: number): ChiefState {
  time(nowMs); time(plan.deadlineMs); resources(plan.budget);
  requireThat(nonempty(plan.taskId) && (plan.studyRunId === undefined || nonempty(plan.studyRunId)), "Task/study run IDs must be explicit");
  requireThat(plan.stages.length > 0 && new Set(plan.stages.map(stage => stage.id)).size === plan.stages.length, "Nonempty ordered stages with unique IDs required");
  plan.stages.forEach(validateStage);
  requireThat(plan.deadlineMs > nowMs, "Deadline must be in the future");
  return { plan: structuredClone(plan), status: "clarification", stageIndex: 0, lastTimeMs: nowMs,
    usage: { modelTokens: 0, solverCalls: 0, licenseMs: 0, attempts: 0 }, completed: [], approvals: [], executionEvidence: [] };
}
function sumUsage(left: Resources, right: Resources): Resources {
  resources(right);
  const result = { modelTokens: left.modelTokens + right.modelTokens, solverCalls: left.solverCalls + right.solverCalls,
    licenseMs: left.licenseMs + right.licenseMs, attempts: left.attempts + right.attempts };
  resources(result);
  return result;
}
function checkReport(stage: Stage, report: Verification): void {
  requireThat(report.method === "deterministic" && nonempty(report.verifierId) && report.verifierId !== stage.executorId, "Independent deterministic verification required");
  requireThat(report.unresolved.length === 0, "Unresolved verification items block approval");
  requireThat(report.checks.length === stage.criteria.length && new Set(report.checks.map(check => check.criterionId)).size === report.checks.length, "Exactly one check per criterion required");
  for (const criterion of stage.criteria) {
    const check = report.checks.find(item => item.criterionId === criterion.id);
    requireThat(!!check && check.unit === criterion.unit && nonempty(check.evidenceRef) && Number.isFinite(check.value) && check.value >= criterion.minimum && check.value <= criterion.maximum, `Criterion failed: ${criterion.id}`);
  }
}
/** Pure transition; time and trusted role attestations must come from a future adapter.
 * Consumption is cumulative actual usage, NOT a reservation or permission to launch work.
 */
export function advanceChief(state: ChiefState, event: ChiefEvent, nowMs: number): ChiefState {
  time(nowMs);
  requireThat(nowMs >= state.lastTimeMs, "Time cannot move backwards");
  requireThat(!terminal.has(state.status), "Terminal chief cannot advance");
  const next = structuredClone({ ...state, lastTimeMs: nowMs });
  if (event.type === "cancel") {
    requireThat(nonempty(event.reason), "Cancellation reason required");
    return { ...next, status: "cancelled", reason: event.reason };
  }
  if (nowMs >= state.plan.deadlineMs) return { ...next, status: "budget_exceeded", reason: "deadline" };
  const stage = next.plan.stages[next.stageIndex];
  if ("stageId" in event) requireThat(event.stageId === stage.id, "Only the current ordered stage may advance");
  switch (event.type) {
    case "plan":
      requireThat(state.status === "clarification" && event.unresolved.length === 0, "Clarifications must be resolved before planning");
      return { ...next, status: "planned" };
    case "start": {
      requireThat(state.status === "planned", "Stage must be planned before execution");
      const usage = sumUsage(next.usage, { modelTokens: 0, solverCalls: 0, licenseMs: 0, attempts: 1 });
      return keys.some(key => usage[key] > next.plan.budget[key])
        ? { ...next, status: "budget_exceeded", reason: "resources", usage }
        : { ...next, status: "executing", usage };
    }
    case "consume": {
      requireThat(state.status === "executing", "Usage can only be recorded during execution");
      requireThat(event.usage.attempts === 0, "Attempts are charged automatically on start");
      const usage = sumUsage(next.usage, event.usage);
      return keys.some(key => usage[key] > next.plan.budget[key])
        ? { ...next, status: "budget_exceeded", reason: "resources", usage } : { ...next, usage };
    }
    case "executed":
      requireThat(state.status === "executing" && event.evidenceRefs.length > 0 && event.evidenceRefs.every(nonempty), "Execution needs evidence; reply completion is insufficient");
      return { ...next, status: "verification", executionEvidence: [...event.evidenceRefs] };
    case "verify":
      requireThat(state.status === "verification", "Execution must finish before verification");
      checkReport(stage, event.report);
      return { ...next, status: "approval", verification: structuredClone(event.report) };
    case "approve": {
      requireThat(state.status === "approval" && !!state.verification, "Verification must pass before approval");
      requireThat(nonempty(event.reviewerId) && event.reviewerId !== stage.executorId && event.reviewerId !== state.verification.verifierId && nonempty(event.decisionRef), "Separate human approval attestation required");
      const completed = [...next.completed, stage.id], done = completed.length === next.plan.stages.length;
      return { ...next, completed, approvals: [...next.approvals, { stageId: stage.id, reviewerId: event.reviewerId, decisionRef: event.decisionRef, executionEvidence: next.executionEvidence, verification: structuredClone(state.verification) }], stageIndex: done ? next.stageIndex : next.stageIndex + 1,
        status: done ? "accepted" : "planned", executionEvidence: [], verification: undefined };
    }
    case "fail":
      requireThat(nonempty(event.reason), "Failure reason required");
      return { ...next, status: "failed", reason: event.reason };
    case "tick": return next;
  }
}

export type SamplePurpose = "evaluation" | "retrieval" | "training" | "public";
export type SampleSplit = "train" | "development" | "test";
export type SampleContract = Readonly<{
  schemaVersion: 1;
  sampleId: string;
  source: Readonly<{ ownerId: string; projectId: string; sessionId: string; taskId: string; studyRunId?: string; sourceRef: string }>;
  caseFamilyId: string;
  relatedSessionGroupId: string;
  sourceTimeMs: number;
  goal: string;
  context: readonly string[];
  clarifications: readonly string[];
  plan: readonly string[];
  actions: readonly Readonly<{ toolCallId: string; resultRef?: string; outcome: "success" | "failed" | "unknown" }>[];
  artifacts: readonly Readonly<{ ref: string; sha256: string }>[];
  decisions: readonly string[];
  failuresAndRepairs: readonly string[];
  execution: "success" | "failed" | "unknown";
  engineering: "passed" | "failed" | "unknown";
  userConfirmation: "confirmed" | "rejected" | "unknown";
  unresolved: readonly string[];
  versions: Readonly<{ extraction: string; redaction: string; annotation: string }>;
  review: Readonly<{ status: "pending" | "approved" | "withdrawn"; reviewerId: string; evidenceRef: string; redacted: boolean; confidentialityReviewed: boolean }>;
  authorization: Readonly<{ purposes: readonly SamplePurpose[]; evidenceRef: string; revoked: boolean }>;
  split: SampleSplit;
}>;
/** Metadata gate, not a secret scanner, identity check, consent registry or exporter. */
export function reviewSample(sample: SampleContract, purpose: SamplePurpose): readonly string[] {
  const issues: string[] = [];
  const s = sample.source;
  if (sample.schemaVersion !== 1 || ![sample.sampleId, s.ownerId, s.projectId, s.sessionId, s.taskId, s.sourceRef, sample.goal, sample.caseFamilyId, sample.relatedSessionGroupId].every(nonempty)) issues.push("missing provenance or version");
  if (!Number.isSafeInteger(sample.sourceTimeMs) || sample.sourceTimeMs < 0) issues.push("invalid source time");
  if (!Object.values(sample.versions).every(nonempty)) issues.push("missing processing versions");
  if (sample.review.status !== "approved" || !nonempty(sample.review.reviewerId) || !nonempty(sample.review.evidenceRef) || !sample.review.redacted || !sample.review.confidentialityReviewed) issues.push("review required");
  if (sample.authorization.revoked || !sample.authorization.purposes.includes(purpose) || !nonempty(sample.authorization.evidenceRef)) issues.push("purpose not authorized");
  if (new Set(sample.actions.map(action => action.toolCallId)).size !== sample.actions.length || sample.actions.some(action => !nonempty(action.toolCallId) || (action.outcome !== "unknown" && !nonempty(action.resultRef ?? "")))) issues.push("tool evidence missing or ambiguous");
  if (sample.artifacts.some(artifact => !nonempty(artifact.ref) || !/^[a-f0-9]{64}$/i.test(artifact.sha256))) issues.push("invalid artifact hash");
  if (sample.engineering === "passed" && (sample.execution !== "success" || sample.unresolved.length > 0 || sample.artifacts.length === 0)) issues.push("unsupported engineering acceptance");
  return issues;
}
/** Reject any shared project, case family or related-session group across splits.
 * Evaluation callers must also filter memory/case material at the same cutoff.
 */
export function auditSampleDataset(samples: readonly SampleContract[], purpose: SamplePurpose, cutoffMs: number): readonly string[] {
  time(cutoffMs);
  const issues: string[] = [], ids = new Set<string>(), groups = new Map<string, SampleSplit>();
  for (const sample of samples) {
    issues.push(...reviewSample(sample, purpose).map(issue => `${sample.sampleId}: ${issue}`));
    if (ids.has(sample.sampleId)) issues.push(`${sample.sampleId}: duplicate sample ID`);
    ids.add(sample.sampleId);
    if (sample.sourceTimeMs > cutoffMs) issues.push(`${sample.sampleId}: after cutoff`);
    const groupKeys = [JSON.stringify(["project", sample.source.ownerId, sample.source.projectId]), JSON.stringify(["family", sample.caseFamilyId]), JSON.stringify(["session", sample.relatedSessionGroupId]), JSON.stringify(["source-session", sample.source.ownerId, sample.source.sessionId])];
    for (const key of groupKeys) {
      if (groups.has(key) && groups.get(key) !== sample.split) issues.push(`${sample.sampleId}: cross-split leakage ${key}`);
      groups.set(key, sample.split);
    }
  }
  return issues;
}
