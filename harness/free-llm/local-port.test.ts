import { expect, test } from "bun:test";
import { once } from "node:events";
import { createServer } from "node:net";
import { assertLocalPortVacant } from "./local-port";

test("rejects a bound listener with no HTTP response and accepts an explicitly refused connection", async () => {
  const server = createServer((socket) => socket.resume());
  const ready = once(server, "listening");
  server.listen(0, "127.0.0.1");
  await ready;
  const address = server.address();
  if (!address || typeof address === "string") throw Error("No test port");
  const signal = new AbortController().signal;
  try {
    await expect(assertLocalPortVacant(address.port, signal)).rejects.toThrow("already in use");
  } finally {
    const closed = once(server, "close");
    server.close();
    await closed;
  }
  await assertLocalPortVacant(address.port, signal);
});

test("cancelled probe cannot permit a launch", async () => {
  const controller = new AbortController();
  controller.abort(Error("cancelled"));
  await expect(assertLocalPortVacant(1, controller.signal)).rejects.toThrow("cancelled");
});
