# Platform pilot release gates

2026-11-17. Local implementation is not a deployment authorization.

## Safe current scope

- Default-off pilot HTTP routes, project-private SQLite case/text/memory records.
- Actual workspace input snapshot bridge; durable reservations prevent blind replay.
- Injected executor protocol and historical offline replay, fixed measurement checks.
- Generic trusted-context tool registration and RSI candidate/read-only semantics.
- Pure chief ordered-stage/sample contracts with synthetic tests, no historical extraction.

## Before enabling production tools

1. Verify current deployed source differences and disk capacity, take online SQLite backup and exact-file source backup; preserve all unrelated work.
2. Implement the worker-to-service identity channel: bind user/project/task from a server-issued per-run capability, never model-selected owner/path/role. Keep database/master keys out of the Pi child's tool config. Default to only own project.
3. Provide trusted filesystem capabilities: hold project descriptors, bound source reads and no symlink traversal; bind snapshots to an isolated execution copy or another strategy preventing check/execute TOCTOU. Existing shared OS-account shell access remains a residual risk, not solved by HTTP ACLs.
4. Use fixed reviewed solver profiles and absolute software entries, license checks and budgets. Verify actual cancellation/process-tree behavior and inspect remote state after timeout. Never automatically retry a reserved operation.
5. Map platform study/run and workspace manifest identities, log/operation artifacts and failure states explicitly. Reconcile partial commit/crash states through an inspected recovery operation, not deleting reservations. File/DB commits are not one atomic transaction.
6. Run Linux integration tests of pinned file routes, runtime and real solver lifecycle in a separate authorized checkout/data directory. Verify no old project or shared result is overwritten. Re-run existing regression suite and build affected artifacts before release.
7. Configure reviewer identities and an auditable approval path; candidate content, signatures and model PASS must never certify engineering correctness. Verify withdrawal and conflicting revisions with actual concurrent service instances.
8. Run a backup restore/feature-disable drill and record manifests/hash. Only then ask for production activation; do not change service environment or restart queues without explicit authorization and safe task draining.

## Not release prerequisites for this local pilot

The user explicitly postponed historical session sampling; do not collect it to fill the plan. The three new real baselines require CAD/mass/connections, rotor/reference inputs and authorized hand-drawing/BOM materials. Missing data cannot be replaced with invented fixtures. Videos are recorded after independent case acceptance and display authorization, not as substitutes for validation. No model training or automated production RSI publication is authorized.

## RSI migration gate

The safe semantic adapter is not upstream implementation reuse. Before copying BM25F/parser/conflict-analysis logic, preserve Apache-2.0 attribution, freeze golden fixtures including Chinese text and time inputs, and keep all mutable memory writes behind the single service. Rebuild receipt target/hash/namespace bindings and report-consistency checks; do not directly trust upstream model report signing or automatic same-ID overwrites. Exploration/practice and DSH/Cordis host integration remain unported.
