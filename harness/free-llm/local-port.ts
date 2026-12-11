import { createConnection } from "node:net";

/** Only an explicit TCP refusal indicates the loopback listener is absent. */
export async function assertLocalPortVacant(port: number, signal: AbortSignal, timeoutMs = 1000): Promise<void> {
  signal.throwIfAborted();
  await new Promise<void>((resolve, reject) => {
    const socket = createConnection({ host: "127.0.0.1", port, signal });
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => {
      socket.destroy();
      reject(Error("Local port already in use; no process was stopped"));
    });
    socket.once("timeout", () => {
      socket.destroy();
      reject(Error("Could not verify local port is free; no model launched"));
    });
    socket.once("error", (error: NodeJS.ErrnoException) => {
      socket.destroy();
      if (error.code === "ECONNREFUSED" && !signal.aborted) resolve();
      else reject(Error("Could not verify local port is free; no model launched", { cause: error }));
    });
  });
  signal.throwIfAborted();
}
