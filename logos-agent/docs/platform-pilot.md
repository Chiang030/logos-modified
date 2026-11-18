# Agent platform pilot implementation

Updated: 2026-11-17. This is an incremental **local pilot**, not completion of M0–M4.

## Implemented boundaries

- `web/server/platform/cases.ts`: project-private SQLite case index, immutable revisions, exact revision reads, keyword filtering, idempotent study preparation, terminal execution records and a fixed historical beam checker. The service authenticates project ownership before lookup. Web task ID and engineering study-run ID remain separate.
- `web/server/platform/routes.ts`: `/api/platform/cases`, behind `LOGOS_PLATFORM_PILOT=1`; disabled by default. Existing application authentication and CSRF checks apply. GET queries/reads; POST `propose`, declared-input `prepare`, and real-workspace `prepare_snapshot`. No HTTP endpoint marks a solve complete, accepts model PASS, publishes a baseline or starts a solver.
- `web/server/platform/memory.ts`: local unified-memory service prototype; consult `memory-adapter.md` for its limitations. The default-off `/api/platform/memory` route permits only own-project query and candidate proposals, never browser-supplied reviewer privileges. Not an imported dsh-rsi implementation or enabled cross-user sharing.
- `web/server/platform/documents.ts`: SQLite extracted-text storage with source/hash, immutable versions, literal Chinese/ASCII keyword search and withdrawal. The default-off `/api/platform/documents` route permits own-project put/read/search/retract. No OCR or automatic source-file fetch; consult `document-store.md`.
- `web/server/platform/tools.ts`: shared trusted-context dispatcher and generic host registration; default-off `/api/platform/tool` uses the same facade. The live Pi worker is not automatically activated. See `platform-tools.md`.
- `web/server/platform/rsi.ts`: safe query/candidate/read-only reconcile semantics on that same memory, not upstream code migration or automatic trust promotion.
- `web/server/platform/execution.ts`: injected trusted-executor gateway with persistent no-replay reservation, request fingerprints, timeout/cancel signal, bounded retained logs/hash and atomic terminal bookkeeping. Tests use deterministic fake executors, not shell/solver calls; see `execution-gateway.md`. `simulation-executor.ts` additionally binds existing runSimulation to trusted fixed args and prepared study/run IDs, checks input bytes/hash, and maps failures/cancellation; real runner loading is tested without invocation. Production filesystem capabilities and actual solver activation remain deferred.
- `web/server/platform/chief.ts`: pure ordered-stage reducer and sample metadata gates; consult `chief-contract.md`. Not a runtime agent, new queue or proven improvement over the single-agent baseline.

`platform_cases` and `platform_studies` are additive tables, created only when the pilot route is enabled and used (or when the local service is explicitly constructed). Existing store/queue schemas and historical records are not rewritten. SQLite payloads are limited application contracts, not a complete component/revision/assembly/baseline relational model.

## Reproduce the offline vertical slice

From `logos-agent/web`, with installed development dependencies and Node >=22.19:

```sh
node --experimental-strip-types scripts/platform-pilot.ts ../../output/platform-pilot-UNIQUE
node --experimental-strip-types scripts/platform-managed-pilot.ts ../../output/platform-managed-pilot-UNIQUE
node --experimental-strip-types --test --test-isolation=none tests/unit_tests/platform-*.test.ts tests/integration_tests/platform-http.test.ts
npm run typecheck
```

Latest local verification: **28 platform tests passed** (including real workspace snapshot bytes/hash, concurrent preparation refusal, successful idempotent replay, cross-owner denial and failure retention), including the actual application HTTP handler's login/CSRF, default-off schema behavior, cross-owner denial, immutable case versions, memory role-spoof rejection, document withdrawal, and pure chief/sample gates. TypeScript typecheck and `git diff --check` passed. A broader Windows unit run before document additions passed 53/57; four existing cases failed on Linux-only `/proc/self/fd`, Unix socket setup and confined subprocess spawning. This is not an all-platform/full-suite pass; Linux regression and build/deployment verification remain outstanding.

The output directory must not exist and its parent must exist. The script refuses replacement. It creates a separate fixture SQLite database with synthetic identities, copies the historical APDL input and result files without overwriting, hashes them, indexes a version, prepares a study, records an **offline replay**, and evaluates displacement/force/moment against a fixed 1 m / 100 N / 210 GPa / 0.02 × 0.04 m beam. Thresholds: 1% Euler–Bernoulli tip error and 0.1 N / N·m equilibrium tolerances. These reproduce the existing regression fixture only and are not proposed acceptance thresholds for new baselines.

`report.json` explicitly records `new_solver_execution: false`. No solver, model, network, production connection, real session extraction or training is performed. The first successful local output is `output/platform-pilot-20261117` at repository root. The managed variant produced `output/platform-managed-pilot-20261117`: real workspace snapshot → injected historical byte/hash replay executor → retained logs → fixed checker. It also explicitly records no new solver execution. Its workspace manifest remains prepared because the execution gateway does not yet map back into the existing workspace execution lifecycle; the platform record holds terminal status. Do not confuse these two records or claim full runtime integration.

## Independent review follow-up

A separate read-only review found four concrete boundary issues; all have regression coverage and fixes:

- Memory request retries now include the original CAS expectedVersion, rejecting changed preconditions.
- Snapshot preparation rejects non-string request IDs before reservation or filesystem effects; tests verify zero runs/reservations.
- A shared `platform_request_kinds` claim prevents metadata-only prepare from occupying an in-flight snapshot request ID. Claims precede filesystem work and are never auto-released for replay. Old local databases with pre-existing preparations should be backed up/rehearsed rather than treated as a proven migration; no production migration occurred.
- RSI reconciliation uses an authorized exact-key current-memory lookup, not a top-100 substring search followed by filtering. A test adds 105 irrelevant matches and still detects the exact-key review requirement.

The final full platform rerun is 28/28 (including snapshot-capability denial paths), including a clean-Store initialization-order regression and actual SQLite close/reopen persistence of immutable case versions, approved memory and original CAS request preconditions (`quick_check=ok`). The four review findings added assertions within existing behavior tests rather than inflating test counts. A final managed historical replay was generated in `output/platform-managed-pilot-final-20261117`, with execution completed, measurement acceptance passed, and `new_solver_execution:false`. This review is not a security certification or proof of production isolation.

## Trust and engineering limitations

Case evidence is a source/hash reference, **not** file retention, ownership proof, engineering approval or an immutable filesystem snapshot. The local script actually copies and hashes bytes; the API's `prepare` operation only indexes declared input references. A subsequent increment adds `Preparation` and HTTP `prepare_snapshot`: it resolves the authenticated project's pinned directory and invokes existing `project_workspace.prepare_run`, indexing actual snapshot paths/hashes and retaining the workspace run ID separately from the platform study-run ID. A durable SQLite reservation precedes filesystem effects: concurrent/restarted incomplete requests are refused for inspection rather than silently replayed; successful repeats return the same record. Failed snapshots retain existing workspace preparation_failed manifests, and bridge failures retain available snapshot references. Declared-input `prepare` remains metadata-only for compatibility. Actual `simulation` execution, managed recovery and Linux pinned-handle route verification remain required for full M1. The fixed checker validates recorded measurement bytes, not solver provenance or independent physical experiments. It does not accept the report's own `passed` field as proof. It must not be exposed to model callers as authority to certify arbitrary uploaded reports.

Case proposals are not published shared baselines. No team/global scope is enabled. HTTP ownership checks do not restrict shell access under the shared server OS account. No OCR, vector index, external database product, upstream RSI execution, automatic code/prompt changes or production rollout is claimed. The SQLite text store fulfills the confirmed database-product choice at pilot scope.

## Rollback and migration

Leave `LOGOS_PLATFORM_PILOT` unset to disable new HTTP behavior. Before future production use, take an SQLite online backup, inventory live differences and disk space, and deploy exact reviewed files only. Disable the pilot to stop new access; retain added tables for audit, do not delete historical data as rollback. Pure memory/chief prototypes have no effect unless explicitly called. No production migration, backup/restore drill or deployment has occurred in this implementation.

Detailed production identity/filesystem/solver/recovery/RSI checks are tracked in [release gates](platform-release-gates.md); passing local tests does not waive these requirements.

## Remaining gates

1. **Decision confirmed 2026-11-17:** the user does not require a specific `resql` product, only comparable nonstructured-information storage. Use existing SQLite for extracted text/source metadata and keyword search; file storage remains authoritative for original binary assets. No new database dependency or dual-authority memory backend.
2. **Decision confirmed:** first release is own-project only. Do not enable team sharing. Reviewer roles still require trusted operational configuration; HTTP cannot assign them.
3. **Explicitly deferred by the user:** there is no historical session allowlist; do not collect real samples now. Sample contracts have synthetic tests only, and training/evaluation claims are out of scope.
4. Complete fixed upstream RSI source/license/dependency review and adapters; do not substitute this prototype for module migration acceptance.
5. Wire managed input snapshots, copied workspaces, solver budgets/cancellation and deterministic checking through the existing runtime, with recovery and replay protection. Run a real solver in an isolated authorized environment before claiming M1 completion.
6. Build and freeze a real authorized evaluation set; compare a single-agent baseline and the runtime chief within equal budgets before claiming M3 improvement.
7. Obtain drone CAD/mass/connections, rotor geometry/conditions/reference data, and authorized hand drawing/components. Independently accept each new baseline before replacing demo entrypoints or recording its video. Keep the current three regression examples unchanged.
8. Verify production differences/capacity and obtain release authorization before deployment; never infer release consent from prior sessions.
