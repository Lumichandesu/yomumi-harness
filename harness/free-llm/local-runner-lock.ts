import { closeSync, openSync, unlinkSync } from "node:fs";

/** An occupied path is never reclaimed here, even when no server is listening. */
export function acquireRunnerLock(path: string): () => void {
  let fd: number;
  try {
    fd = openSync(path, "wx");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST")
      throw new Error("Local runner lock is occupied; no model launched or lock removed", { cause: error });
    throw error;
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    closeSync(fd);
    unlinkSync(path);
  };
}
