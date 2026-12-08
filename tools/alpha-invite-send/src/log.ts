/** Counts-only logger. Never accepts a code or API key argument. */
export type Counts = { sent: number; failed: number; skipped: number };

export function printCounts(c: Counts, opts?: { dryRun?: boolean }): void {
  const sentLabel = opts?.dryRun ? "test-sample sent" : "sent";
  console.log(`${sentLabel}: ${c.sent}  failed: ${c.failed}  skipped: ${c.skipped}`);
}

export function info(message: string): void {
  console.log(message);
}

export function errorStatus(httpStatus: number, brevoCode: string | undefined): void {
  const code = brevoCode ?? "(none)";
  console.error(`brevo error: http ${httpStatus} code ${code}`);
}
