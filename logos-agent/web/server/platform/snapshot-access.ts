import { realpath } from "node:fs/promises";
import type { Store, User } from "../store.ts";
import type { WorkspaceFiles } from "../files.ts";
import { HttpError } from "../errors.ts";
import type { PreparedCase } from "./preparation.ts";
import type { SnapshotAccess } from "./simulation-executor.ts";

/** Uses the existing Linux no-follow file service, not model-supplied absolute paths. */
export function projectSnapshotAccess(store: Store, files: WorkspaceFiles, user: User, project: string): SnapshotAccess {
  const scope = (prepared: PreparedCase): string => {
    const owned = store.project(user.id, project);
    if (prepared.record.project !== project || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(prepared.snapshot.study) || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(prepared.snapshot.id)) throw new HttpError(400, "Snapshot scope mismatch");
    const expected = `studies/${prepared.snapshot.study}/runs/${prepared.snapshot.id}`;
    if (prepared.snapshot.path !== expected) throw new HttpError(400, "Snapshot path mismatch");
    return owned.directory;
  };
  return {
    async root(prepared) {
      const directory = scope(prepared);
      if (process.platform !== "linux") throw new HttpError(503, "Pinned web snapshot execution requires Linux");
      const handle = await files.directory(user.id, directory);
      try { return await realpath("/proc/self/fd/" + handle.fd); }
      finally { await handle.close(); }
    },
    async read(prepared, path) {
      const directory = scope(prepared);
      if (!prepared.snapshot.inputs.some(input => input.snapshot === path) || !path.startsWith(prepared.snapshot.path + "/inputs/")) throw new HttpError(400, "Only declared snapshot inputs may be read");
      const handle = await files.read(user.id, directory + "/" + path);
      try {
        const before = await handle.stat();
        if (!before.isFile() || before.size > 32 * 1024 * 1024) throw new HttpError(413, "Snapshot input must be a regular file up to 32 MiB");
        const bytes = Buffer.alloc(before.size + 1);
        let count = 0;
        while (count < bytes.length) {
          const part = await handle.read(bytes, count, bytes.length - count, count);
          if (!part.bytesRead) break;
          count += part.bytesRead;
        }
        const after = await handle.stat();
        if (count !== before.size || before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) throw new HttpError(409, "Snapshot input changed during read");
        return bytes.subarray(0, count);
      } finally { await handle.close(); }
    },
  };
}
