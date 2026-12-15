/**
 * Run one agent CLI hidden (no console window on Windows), capture output, enforce the timeout
 * and always kill the whole process tree on exit, timeout or cancel.
 */
import type { ChildProcess } from 'node:child_process';
import { childProcess } from './proc';
import { StringDecoder } from 'node:string_decoder';
import { isAlive } from './util';

export interface RunSpec {
  command: string;
  args: string[];
  cwd: string;
  env?: Record<string, string | undefined>;
  stdin?: string;
  timeoutMs: number;
  maxOutputBytes?: number;
  onSpawn?: (pid: number) => void;
}

export interface RunOutcome {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  cancelled: boolean;
  durationMs: number;
  pid?: number;
  spawnError?: string;
  truncated: boolean;
}

/** Kill a process and all its children. Safe to call on a pid that already exited. */
export function killTree(pid: number): void {
  if (!pid) return;
  if (process.platform === 'win32') {
    childProcess().spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', timeout: 15000 });
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {}
  }
}

function buildEnv(extra?: Record<string, string | undefined>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v;
  for (const [k, v] of Object.entries(extra ?? {})) {
    if (v === undefined) delete env[k];
    else env[k] = v;
  }
  return env;
}

/** `.cmd`/`.bat` cannot be spawned directly on Windows; wrap them in cmd.exe with strict quoting. */
function launchTarget(command: string, args: string[]): { file: string; argv: string[] } {
  if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(command)) {
    for (const a of [command, ...args]) {
      if (/["%^&|<>!\r\n]/.test(a)) throw new Error(`Refusing to pass unsafe characters through cmd.exe: ${a.slice(0, 40)}`);
    }
    const line = [command, ...args].map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ');
    return { file: process.env.ComSpec ?? 'cmd.exe', argv: ['/d', '/s', '/c', `"${line}"`] };
  }
  return { file: command, argv: args };
}

/**
 * One output stream. A pipe read can end inside a multi-byte character (Thai, Japanese, symbols), so each
 * read is decoded with a decoder that carries the unfinished bytes over to the next read.
 * The cap is in bytes: the start is kept up to the cap, cut on a character boundary, and later data is dropped.
 */
class Capture {
  truncated = false;
  private decoded = '';
  private bytes = 0;
  private readonly decoder = new StringDecoder('utf8');
  constructor(private readonly max: number) {}

  push(chunk: Buffer): void {
    if (this.truncated) return;
    const room = this.max - this.bytes;
    if (chunk.length > room) {
      this.truncated = true;
      let end = Math.max(0, room);
      // Do not keep the first bytes of a character whose remaining bytes fall past the cap.
      for (let back = 0; back < 3 && end > 0 && (chunk[end]! & 0xc0) === 0x80; back++) end--;
      chunk = chunk.subarray(0, end);
    }
    this.bytes += chunk.length;
    if (chunk.length) this.decoded += this.decoder.write(chunk);
  }

  /** The decoded output. Bytes of a character the process never finished become one replacement character. */
  text(): string {
    this.decoded += this.decoder.end();
    return this.decoded;
  }
}

export function runProcess(spec: RunSpec, signal?: AbortSignal, terminate: (pid: number) => void = killTree): Promise<RunOutcome> {
  // Do not launch a process to cancel it immediately: it could already have side effects.
  if (signal?.aborted) {
    return Promise.resolve({ exitCode: null, stdout: '', stderr: '', timedOut: false, cancelled: true, durationMs: 0, truncated: false });
  }
  const started = Date.now();
  const max = spec.maxOutputBytes ?? 20 * 1024 * 1024;
  return new Promise((resolve) => {
    const out = new Capture(max);
    const err = new Capture(max);
    let timedOut = false;
    let cancelled = false;
    let settled = false;
    let child: ChildProcess;
    const finish = (exitCode: number | null, spawnError?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(hardStop);
      signal?.removeEventListener('abort', onAbort);
      if (child?.pid && isAlive(child.pid)) killTree(child.pid);
      resolve({ exitCode, stdout: out.text(), stderr: err.text(), timedOut, cancelled, durationMs: Date.now() - started, pid: child?.pid, spawnError, truncated: out.truncated || err.truncated });
    };
    let hardStop: ReturnType<typeof setTimeout> | undefined;
    const stop = (reason: "cancelled" | "timeout") => {
      if (settled || timedOut || cancelled) return;
      timedOut = reason === "timeout";
      cancelled = reason === "cancelled";
      clearTimeout(timer);
      if (child?.pid) terminate(child.pid);
      // If the pipes never close after the kill, settle anyway.
      hardStop = setTimeout(() => finish(null), 10000);
    };
    const onAbort = () => stop('cancelled');
    let target: { file: string; argv: string[] };
    try {
      target = launchTarget(spec.command, spec.args);
    } catch (e) {
      resolve({ exitCode: null, stdout: '', stderr: '', timedOut: false, cancelled: false, durationMs: 0, spawnError: (e as Error).message, truncated: false });
      return;
    }
    try {
      child = childProcess().spawn(target.file, target.argv, {
        cwd: spec.cwd,
        env: buildEnv(spec.env),
        windowsHide: true,
        detached: process.platform !== 'win32',
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsVerbatimArguments: target.file !== spec.command,
      });
    } catch (e) {
      resolve({ exitCode: null, stdout: '', stderr: '', timedOut: false, cancelled: false, durationMs: 0, spawnError: (e as Error).message, truncated: false });
      return;
    }
    const timer = setTimeout(() => stop('timeout'), Math.max(1, spec.timeoutMs));
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    if (child.pid) spec.onSpawn?.(child.pid);
    child.stdout?.on('data', (c: Buffer) => out.push(c));
    child.stderr?.on('data', (c: Buffer) => err.push(c));
    child.on('error', (e) => finish(null, e.message));
    child.on('close', (code) => finish(code));
    child.stdin?.on('error', () => {});
    if (spec.stdin !== undefined) child.stdin?.end(spec.stdin, 'utf8');
    else child.stdin?.end();
  });
}
