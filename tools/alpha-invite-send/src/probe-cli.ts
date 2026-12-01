import { DEFAULT_CODES_FILE, failClosed } from "./paths";
import { MarkdownCodesParser, formatProbe, readCodesFile } from "./codes";
import { maskCode } from "./redaction";

function arg(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const v = args[i + 1];
  if (!v || v.startsWith("--")) throw failClosed(`missing value for ${name}`);
  return v;
}

async function main() {
  try {
    const a = process.argv.slice(2);
    const path = arg(a, "--codes-file") ?? DEFAULT_CODES_FILE;
    const md = await readCodesFile(path);
    const result = new MarkdownCodesParser().parse(md);
    const out = formatProbe(result, path);
    // Never print a raw code: verify every known code is absent from stdout.
    for (const c of [...result.unused, ...result.used]) {
      if (out.includes(c)) throw failClosed("probe refused to print: a code escaped the mask");
      if (c !== maskCode(c) && out.includes(c)) throw failClosed("probe mask failed");
    }
    process.stdout.write(out);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "unknown error";
    console.error(msg);
    process.exit(1);
  }
}

if (import.meta.main) {
  await main();
}
