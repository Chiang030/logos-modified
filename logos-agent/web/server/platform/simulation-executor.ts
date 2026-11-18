import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { TrustedExecutor, ExecutorResult } from "./execution.ts";
import type { PreparedCase } from "./preparation.ts";

export interface SimulationOutcome {
  transport_ok: boolean; script_ok: boolean | null; exit_code: number | null;
  error: { type?: string; message?: string } | null; output_truncated: boolean;
  stdout: string; stderr: string;
}
export interface SimulationParameters { action: "run"; study: string; run_id: string; args: string[]; timeout_ms: number; }
export type SimulationRunner = (params: SimulationParameters, options: { cwd: string; signal: AbortSignal }) => Promise<SimulationOutcome>;
export interface SnapshotAccess {
  /** Trusted root resolver must verify realpath/ownership and reject symlink traversal. */
  root(prepared: PreparedCase): Promise<string>;
  /** Trusted reader must resolve under that same pinned project and bound file size. */
  read(prepared: PreparedCase, path: string): Promise<Uint8Array>;
}
export interface SimulationPlan { executorId: string; args: readonly string[]; }
/** Thin managed runner adapter. Plan and filesystem access are operator-owned, never model input. */
export function simulationExecutor(plan: SimulationPlan, access: SnapshotAccess, runner: SimulationRunner): TrustedExecutor {
  if (!plan.executorId || plan.executorId.length > 100 || !Array.isArray(plan.args) || plan.args.length > 100 || plan.args.some(arg => typeof arg !== "string" || arg.length > 2048)) throw new Error("Bounded trusted simulation plan required");
  const args = [...plan.args];
  return {
    id: plan.executorId,
    async execute({ prepared, budget, signal }): Promise<ExecutorResult> {
      signal.throwIfAborted();
      if (!prepared.snapshot.inputs.length) throw new Error("Nonempty managed snapshot required");
      if (budget.timeoutMs < 100) throw new Error("Simulation runner requires at least 100 ms");
      for (const input of prepared.snapshot.inputs) {
        signal.throwIfAborted();
        const bytes = await access.read(prepared, input.snapshot);
        if (createHash("sha256").update(bytes).digest("hex") !== input.sha256) throw new Error("Snapshot input hash mismatch; execution refused");
      }
      const cwd = await access.root(prepared); signal.throwIfAborted();
      const result = await runner({ action: "run", study: prepared.snapshot.study, run_id: prepared.snapshot.id, args: [...args], timeout_ms: budget.timeoutMs }, { cwd, signal });
      const status = result.error?.type === "Cancelled" ? "cancelled" : result.error?.type === "Timeout" ? "interrupted"
        : result.error || result.exit_code !== 0 || !result.transport_ok || result.script_ok === false || result.output_truncated ? "failed" : "completed";
      return { status, stdout: result.stdout, stderr: result.stderr };
    },
  };
}

/** Explicit dynamic loader; calling it does not launch a process. Activation remains operator-owned. */
export async function loadSimulationRunner(): Promise<SimulationRunner> {
  const moduleUrl = new URL("../../../pi-domain/src/simulation/runner.mjs", import.meta.url).href;
  const module = await import(moduleUrl) as { runSimulation: SimulationRunner };
  return module.runSimulation;
}
