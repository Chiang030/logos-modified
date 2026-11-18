import test from "node:test";
import assert from "node:assert/strict";
import { createChief, advanceChief, reviewSample, auditSampleDataset } from "../../server/platform/chief.ts";
import type { ChiefPlan, ChiefState, Resources, Verification, SampleContract } from "../../server/platform/chief.ts";

const budget: Resources = { modelTokens: 100, solverCalls: 2, licenseMs: 1000, attempts: 2 };
function plan(): ChiefPlan {
  return { taskId: "web-task", studyRunId: "engineering-run", deadlineMs: 100,
    budget: { ...budget }, stages: ["geometry", "structure"].map(id => ({ id, executorId: "executor", criteria: [{ id: "error", unit: "%", minimum: 0, maximum: 1 }] })) };
}
function report(): Verification {
  return { verifierId: "independent-checker", method: "deterministic", checks: [{ criterionId: "error", unit: "%", value: 0.5, evidenceRef: "fixture:check" }], unresolved: [] };
}
function executing(): ChiefState {
  const planned = advanceChief(createChief(plan(), 0), { type: "plan", unresolved: [] }, 1);
  return advanceChief(planned, { type: "start", stageId: "geometry" }, 2);
}
function verifying(): ChiefState {
  return advanceChief(executing(), { type: "executed", stageId: "geometry", evidenceRefs: ["fixture:log"] }, 3);
}

test("ordered phases retain evidence and require independent checks plus human approval for every stage", () => {
  let state = createChief(plan(), 0);
  assert.equal(state.status, "clarification");
  assert.throws(() => advanceChief(state, { type: "plan", unresolved: ["missing units"] }, 1));
  state = advanceChief(state, { type: "plan", unresolved: [] }, 1);
  assert.throws(() => advanceChief(state, { type: "start", stageId: "structure" }, 2), /current ordered/);
  for (const stage of state.plan.stages) {
    state = advanceChief(state, { type: "start", stageId: stage.id }, 3);
    state = advanceChief(state, { type: "executed", stageId: stage.id, evidenceRefs: ["fixture:log"] }, 3);
    assert.equal(state.status, "verification");
    assert.throws(() => advanceChief(state, { type: "approve", stageId: stage.id, reviewerId: "human", decisionRef: "fixture:approval" }, 3));
    state = advanceChief(state, { type: "verify", stageId: stage.id, report: report() }, 3);
    assert.equal(state.status, "approval");
    state = advanceChief(state, { type: "approve", stageId: stage.id, reviewerId: "human", decisionRef: "fixture:approval" }, 3);
  }
  assert.equal(state.status, "accepted");
  assert.deepEqual(state.completed, ["geometry", "structure"]);
  assert.equal(state.approvals.length, 2);
  assert.equal(state.approvals[0].verification.checks[0].evidenceRef, "fixture:check");
  assert.equal(state.plan.taskId, "web-task");
  assert.equal(state.plan.studyRunId, "engineering-run");
  assert.throws(() => advanceChief(state, { type: "tick" }, 4), /Terminal/);
});

test("missing, duplicate, wrong-unit, nonfinite, out-of-range or model-only checks cannot pass", () => {
  const state = verifying();
  for (const bad of [
    { ...report(), verifierId: "executor" }, { ...report(), method: "model-vote" },
    { ...report(), unresolved: ["unknown load"] }, { ...report(), checks: [] },
    ...[{ value: NaN }, { value: 2 }, { unit: "mm" }, { evidenceRef: "" }, { criterionId: "other" }].map(change => ({ ...report(), checks: [{ ...report().checks[0], ...change }] })),
    { ...report(), checks: [report().checks[0], report().checks[0]] },
  ]) assert.throws(() => advanceChief(state, { type: "verify", stageId: "geometry", report: bad as Verification }, 4));
  const approval = advanceChief(state, { type: "verify", stageId: "geometry", report: report() }, 4);
  for (const reviewerId of ["executor", "independent-checker", ""]) assert.throws(() => advanceChief(approval, { type: "approve", stageId: "geometry", reviewerId, decisionRef: "fixture:decision" }, 5));
  assert.throws(() => advanceChief(executing(), { type: "executed", stageId: "geometry", evidenceRefs: [] }, 3));
});

test("budgets accumulate, exact resource limits allowed, deadline and cancellation terminate", () => {
  for (const key of ["modelTokens", "solverCalls", "licenseMs"] as const) {
    const usage = { modelTokens: 0, solverCalls: 0, licenseMs: 0, attempts: 0, [key]: budget[key] };
    const exact = advanceChief(executing(), { type: "consume", usage }, 3);
    assert.equal(exact.status, "executing");
    const exceeded = advanceChief(exact, { type: "consume", usage: { ...usage, [key]: 1 } }, 4);
    assert.equal(exceeded.status, "budget_exceeded");
    assert.equal(exceeded.usage[key], budget[key] + 1);
  }
  const noAttempts = { ...plan(), budget: { ...budget, attempts: 0 } };
  const planned = advanceChief(createChief(noAttempts, 0), { type: "plan", unresolved: [] }, 1);
  assert.equal(advanceChief(planned, { type: "start", stageId: "geometry" }, 2).status, "budget_exceeded");
  assert.equal(advanceChief(executing(), { type: "tick" }, 100).reason, "deadline");
  const cancelled = advanceChief(executing(), { type: "cancel", reason: "user requested stop" }, 100);
  assert.equal(cancelled.status, "cancelled");
  assert.throws(() => advanceChief(cancelled, { type: "tick" }, 101));
  assert.equal(advanceChief(executing(), { type: "fail", reason: "solver failed" }, 3).status, "failed");
  assert.throws(() => advanceChief(executing(), { type: "tick" }, 1), /backwards/);
  assert.throws(() => advanceChief(executing(), { type: "consume", usage: { ...budget, modelTokens: -1, attempts: 0 } }, 3));
  assert.throws(() => advanceChief(executing(), { type: "consume", usage: budget }, 3), /automatically/);
});

test("transitions do not mutate previous states or caller plans/reports", () => {
  const original = plan(), state = createChief(original, 0), before = structuredClone(state);
  (original.stages[0].criteria[0] as { maximum: number }).maximum = 99;
  assert.equal(state.plan.stages[0].criteria[0].maximum, 1);
  advanceChief(state, { type: "plan", unresolved: [] }, 1);
  assert.deepEqual(state, before);
  const evidence = report(), verified = advanceChief(verifying(), { type: "verify", stageId: "geometry", report: evidence }, 4);
  (evidence.checks[0] as { value: number }).value = 99;
  assert.equal(verified.verification?.checks[0].value, 0.5);
  assert.throws(() => createChief({ ...plan(), stages: [] }, 0));
  assert.throws(() => createChief({ ...plan(), deadlineMs: 0 }, 0));
});

function sample(): SampleContract {
  return { schemaVersion: 1, sampleId: "synthetic-1", source: { ownerId: "fixture-owner", projectId: "fixture-project", sessionId: "fixture-session", taskId: "fixture-task", sourceRef: "fixture:source" }, caseFamilyId: "fixture-family", relatedSessionGroupId: "fixture-group", sourceTimeMs: 10,
    goal: "Synthetic contract test, no real transcript", context: [], clarifications: [], plan: ["check fixture"], actions: [{ toolCallId: "fixture-tool", resultRef: "fixture:result", outcome: "failed" }], artifacts: [], decisions: [], failuresAndRepairs: ["synthetic failure"], execution: "failed", engineering: "unknown", userConfirmation: "unknown", unresolved: ["not validated"], versions: { extraction: "1", redaction: "1", annotation: "1" }, review: { status: "approved", reviewerId: "fixture-reviewer", evidenceRef: "fixture:review", redacted: true, confidentialityReviewed: true }, authorization: { purposes: ["evaluation"], evidenceRef: "fixture:consent", revoked: false }, split: "test" };
}

test("sample review keeps failures and unknowns, gates each use and withdrawal independently", () => {
  const fixture = sample();
  assert.deepEqual(reviewSample(fixture, "evaluation"), []);
  assert.match(reviewSample(fixture, "public").join(), /purpose not authorized/);
  for (const review of [{ ...fixture.review, status: "pending" }, { ...fixture.review, redacted: false }, { ...fixture.review, confidentialityReviewed: false }]) assert.match(reviewSample({ ...fixture, review: review as SampleContract["review"] }, "evaluation").join(), /review required/);
  assert.match(reviewSample({ ...fixture, authorization: { ...fixture.authorization, revoked: true } }, "evaluation").join(), /purpose not authorized/);
  assert.match(reviewSample({ ...fixture, engineering: "passed" }, "evaluation").join(), /unsupported engineering/);
  assert.match(reviewSample({ ...fixture, actions: [{ toolCallId: "x", outcome: "success" }] }, "evaluation").join(), /evidence/);
  assert.match(reviewSample({ ...fixture, artifacts: [{ ref: "fixture:file", sha256: "fake" }] }, "evaluation").join(), /hash/);
});

test("dataset rejects duplicates, future records and project/family/session leakage across splits", () => {
  const first = sample();
  assert.deepEqual(auditSampleDataset([first], "evaluation", 10), []);
  assert.match(auditSampleDataset([first, first], "evaluation", 10).join(), /duplicate sample/);
  assert.match(auditSampleDataset([first], "evaluation", 9).join(), /after cutoff/);
  const isolated: SampleContract = { ...first, sampleId: "synthetic-2", source: { ...first.source, projectId: "other", sessionId: "other" }, caseFamilyId: "other", relatedSessionGroupId: "other", split: "train" };
  assert.deepEqual(auditSampleDataset([first, isolated], "evaluation", 10), []);
  for (const changed of [
    { ...isolated, source: { ...isolated.source, projectId: first.source.projectId } },
    { ...isolated, caseFamilyId: first.caseFamilyId },
    { ...isolated, relatedSessionGroupId: first.relatedSessionGroupId },
    { ...isolated, source: { ...isolated.source, sessionId: first.source.sessionId } },
  ]) assert.match(auditSampleDataset([first, changed], "evaluation", 10).join(), /cross-split leakage/);
});
