import { expect,test } from 'bun:test';
import { assistantText } from './local-managed';
const result=(model='qwen4',finish_reason='stop',message:any={content:' yes '})=>({model,choices:[{finish_reason,message}]});
test('only completed text from expected model is accepted',()=>expect(assistantText(result(),'qwen4')).toBe('yes'));
test('wrong model cannot masquerade as primary',()=>expect(()=>assistantText(result('helper'),'qwen4')).toThrow());
test('truncated reply is not accepted',()=>expect(()=>assistantText(result('qwen4','length'),'qwen4')).toThrow());
test('unexpected tool proposal is rejected even with text',()=>expect(()=>assistantText(result('qwen4','stop',{content:'yes',tool_calls:[{}]}),'qwen4')).toThrow());
test('empty response is rejected',()=>expect(()=>assistantText(result('qwen4','stop',{content:'  '}),'qwen4')).toThrow());

import { existsSync, lstatSync, mkdtempSync, mkdirSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertLocalModelParts } from "./local-managed";

test("checks each declared shard before opening the runner", () => {
  const dir = mkdtempSync(join(tmpdir(), "yomumi-gguf-test-"));
  try {
    const a = join(dir, "model-00001-of-00002.gguf");
    const b = join(dir, "model-00002-of-00002.gguf");
    const parts = [{ path: a, bytes: 4 }, { path: b, bytes: 4 }];
    writeFileSync(a, "GGUF");
    expect(() => assertLocalModelParts(parts)).toThrow(/00002.*missing/);
    writeFileSync(b, "GG");
    expect(() => assertLocalModelParts(parts)).toThrow(/00002.*size/);
    rmSync(b);
    mkdirSync(b);
    expect(() => assertLocalModelParts(parts)).toThrow(/00002.*regular file/);
    rmdirSync(b);
    writeFileSync(b, "GGUF");
    expect(() => assertLocalModelParts(parts)).not.toThrow();
  } finally {
    for (const name of ["model-00001-of-00002.gguf", "model-00002-of-00002.gguf"]) {
      const part = join(dir, name);
      if (existsSync(part)) {
        if (lstatSync(part).isDirectory()) rmdirSync(part);
        else rmSync(part);
      }
    }
    rmdirSync(dir);
  }
});
