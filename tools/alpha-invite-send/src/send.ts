import { join } from "node:path";
import { DEFAULT_FROM, DEFAULT_REPLY_TO, DEFAULT_THROTTLE_MS, DEFAULT_MAX_PER_RUN, failClosed } from "./paths";
import { loadManifest, sendableRows, type ManifestRow } from "./manifest";
import { parseDraftPointer, resolveDraftPath, extractSection, sectionToBody, applyScopeLine, parseScopeLines, renderText, toHtml } from "./drafts";
import { parseSums, verifyAttachments, readAttachmentBase64 } from "./attachments";
import { MarkdownCodesParser, readCodesFile } from "./codes";
import { assignCodes, assertCodeSupply, loadAssignmentFile, mergeAssignments, writeAssignmentFile, type Assignment } from "./assign";
import { sendBrevo, type BrevoPayload, type BrevoResult } from "./brevo";
import { sendSmtp, type SmtpTransport } from "./smtp";
import { loadIdempotency, appendIdempotency } from "./idempotency";
import { recipientHash } from "./redaction";
import { info, printCounts, type Counts } from "./log";

export type SendArgs = {
  mode: "dry-run" | "send";
  testTo?: string;
  confirmCount?: number;
  wave?: string;
  maxPerRun?: number;
  manifestPath: string;
  codesFile: string;
  packageDir: string;
  qaHashesPath: string;
  sha256sumsPath?: string;
  assignmentFile: string;
  idempotencyFile: string;
  apiBase?: string;
  liveApi?: boolean;
  throttleMs: number;
  from: string;
  replyTo: string;
  apiKey: string;
  transport?: "http" | "smtp";
  smtp?: SmtpTransport;
  parser?: { parse(md: string): { unused: string[]; used: string[]; total: number } };
};

export type Rendered = {
  row: ManifestRow;
  assignment: Assignment;
  subject: string;
  text: string;
  html: string;
};

export async function loadApiKey(env: NodeJS.ProcessEnv, keyFile?: string): Promise<string> {
  if (keyFile) {
    const f = Bun.file(keyFile);
    if (!(await f.exists())) throw failClosed("Brevo key file not found");
    const v = (await f.text()).trim();
    if (!v) throw failClosed("Brevo key file is empty");
    return v;
  }
  const v = (env.BREVO_API_KEY ?? "").trim();
  if (!v) throw failClosed("missing BREVO_API_KEY");
  return v;
}

async function readRequired(path: string, label: string): Promise<string> {
  const f = Bun.file(path);
  if (!(await f.exists())) throw failClosed(`missing ${label}`);
  return f.text();
}

export async function prepare(args: SendArgs): Promise<{
  rows: ManifestRow[];
  assignments: Assignment[];
  rendered: Rendered[];
}> {
  const csv = await readRequired(args.manifestPath, "manifest file");
  const rows = sendableRows(loadManifest(csv), { wave: args.wave });
  const cap = args.maxPerRun ?? DEFAULT_MAX_PER_RUN;
  if (rows.length > cap) {
    throw failClosed(`sendable count ${rows.length} exceeds --max-per-run ${cap}`);
  }

  const sumsPath = args.sha256sumsPath ?? join(args.packageDir, "pdf", "SHA256SUMS.txt");
  const sums = parseSums(await readRequired(sumsPath, "SHA256SUMS"));
  const qa = parseSums(await readRequired(args.qaHashesPath, "QA hashes file"));
  const allFiles = rows.flatMap((r) => r.attachments);
  await verifyAttachments(args.packageDir, allFiles, sums, qa);

  const md = await readCodesFile(args.codesFile);
  const parser = args.parser ?? new MarkdownCodesParser();
  const parsed = parser.parse(md);
  const previous = await loadAssignmentFile(args.assignmentFile);
  const already = new Set(previous.map((a) => a.id));
  const usedCodes = new Set(previous.map((a) => a.code));
  const unused = parsed.unused.filter((c) => !usedCodes.has(c));
  assertCodeSupply(rows, unused, parsed.entries ?? [], already);
  const fresh = assignCodes(
    rows.filter((r) => !already.has(r.id)),
    unused,
    parsed.entries ?? [],
  );
  const assignments = mergeAssignments(previous, fresh);
  const byId = new Map(assignments.map((a) => [a.id, a]));
  await writeAssignmentFile(args.assignmentFile, args.codesFile, assignments);
  info(`assignment file: ${args.assignmentFile} (${assignments.length})`);

  const rendered: Rendered[] = [];
  const scopeCache = new Map<string, Map<string, string>>();
  for (const row of rows) {
    const assignment = byId.get(row.id);
    if (!assignment) throw failClosed(`no assignment for ${row.id}`);
    const ptr = parseDraftPointer(row.draft);
    const draftPath = resolveDraftPath(ptr.file, args.packageDir);
    const draftText = await readRequired(draftPath, `draft file for ${row.id}`);
    const section = extractSection(draftText, ptr.heading);
    let body = sectionToBody(section);
    if (ptr.scopeLang) {
      let lines = scopeCache.get(draftPath);
      if (!lines) {
        lines = parseScopeLines(draftText);
        scopeCache.set(draftPath, lines);
      }
      body = applyScopeLine(body, ptr.scopeLang, lines);
    }
    const subject = renderText(row.subject, row.name, assignment.code);
    const text = renderText(body, row.name, assignment.code);
    rendered.push({ row, assignment, subject, text, html: toHtml(text) });
  }
  return { rows, assignments, rendered };
}

async function payloadFor(
  args: SendArgs,
  item: Rendered,
  toEmail: string,
  toName: string,
): Promise<BrevoPayload> {
  const attachment = [];
  for (const name of item.row.attachments) {
    attachment.push({
      name,
      content: await readAttachmentBase64(args.packageDir, name),
    });
  }
  return {
    sender: { email: args.from, name: "Lumi, Yomumi" },
    replyTo: { email: args.replyTo },
    to: [{ email: toEmail, name: toName }],
    subject: item.subject,
    textContent: item.text,
    htmlContent: item.html,
    attachment,
  };
}

async function deliver(args: SendArgs, body: BrevoPayload): Promise<BrevoResult> {
  if (args.transport === "smtp") {
    if (!args.smtp) throw failClosed("SMTP transport is not configured");
    return sendSmtp(body, args.smtp);
  }
  return sendBrevo(body, args.apiKey, args.apiBase, args.liveApi === true);
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export async function runSend(args: SendArgs): Promise<Counts> {
  if (args.from !== DEFAULT_FROM) {
    // allow override but default is official@
  }
  const { rendered } = await prepare(args);
  if (args.confirmCount !== rendered.length) {
    throw failClosed(
      `--confirm-count ${args.confirmCount} does not match sendable count ${rendered.length}`,
    );
  }
  const counts: Counts = { sent: 0, failed: 0, skipped: 0 };
  const log = await loadIdempotency(args.idempotencyFile);

  if (args.mode === "dry-run") {
    const testTo = args.testTo?.trim();
    if (!testTo) throw failClosed("--dry-run requires --test-to");
    // Validate all N; send only the first rendered sample to --test-to.
    const item = rendered[0]!;
    const body = await payloadFor(args, item, testTo, "Dry-run test");
    try {
      await deliver(args, body);
      counts.sent++;
    } catch (e) {
      counts.failed++;
      printCounts(counts, { dryRun: true });
      throw e;
    }
    // Dry-run must never write the send idempotency ledger.
    printCounts(counts, { dryRun: true });
    return counts;
  }

  for (let i = 0; i < rendered.length; i++) {
    const item = rendered[i]!;
    const hash = recipientHash(item.assignment.email, item.assignment.code);
    if (log.has(hash)) {
      counts.skipped++;
      continue;
    }
    const body = await payloadFor(
      args,
      item,
      item.assignment.email,
      item.row.name,
    );
    try {
      const res = await deliver(args, body);
      counts.sent++;
      await appendIdempotency(args.idempotencyFile, args.codesFile, log, {
        recipientHash: hash,
        messageId: res.messageId,
        at: new Date().toISOString(),
      });
    } catch (e) {
      counts.failed++;
      printCounts(counts);
      throw e;
    }
    if (i < rendered.length - 1 && args.throttleMs > 0) {
      await sleep(args.throttleMs);
    }
  }
  printCounts(counts);
  return counts;
}

export const defaults = {
  from: DEFAULT_FROM,
  replyTo: DEFAULT_REPLY_TO,
  throttleMs: DEFAULT_THROTTLE_MS,
};
