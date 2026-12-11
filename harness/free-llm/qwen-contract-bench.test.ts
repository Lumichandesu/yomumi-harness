import {expect,test} from "bun:test";
import {checkContract,contractCases,evaluateContract} from "./qwen-contract-bench";
import {hardHash} from "./qwen-hard-bench";

test("accepts key order and whitespace but rejects malformed and wrong contract shapes",()=>{
  const good='{"state":"hold","ok":false,"count":0}';
  expect(checkContract('  {"count": 0, "ok":false,"state":"hold"}\n',good)).toBe(true);
  const bad=[
    '{"state":"release","state":"hold","ok":false,"count":0}',
    '{"\\u0073tate":"release","state":"hold","ok":false,"count":0}',
    '{"state":"hold","ok":"false","count":0}',
    '{"state":"hold","ok":false,"count":"0"}',
    '{"state":"hold","ok":false,"count":0,"extra":null}',
    '{"state":"hold","ok":false}',
    good+'\nDone',
    '['+good+']',
    '{"state":"hold","ok":false,"count":null}',
    '{"state":"hold","ok":false,"count":-0}'
  ];
  for(const input of bad)expect(checkContract(input,good)).toBe(false);
  expect(checkContract('{"items":{"0":"x"}}','{"items":["x"]}')).toBe(false);
  expect(checkContract('{"x":{"id":1,"id":2}}','{"x":{"id":2}}')).toBe(false);
});
test("all six contracts must work on both arms in every repetition",async()=>{
  expect(hardHash).toBe("c4f8f036e85e410b248c2c0bf1344140d00b50520452d9888b90311a85f5d06d");
  const oracle=new Map(contractCases.map(c=>[c.prompt,c.answer]));
  const ok=await evaluateContract(async(_arm,prompt)=>({text:oracle.get(prompt)!}));
  expect(ok.samples).toHaveLength(36);
  expect(ok.strictPass).toBe(true);
  let n=0;
  const bad=await evaluateContract(async(arm,prompt)=>{
    if(arm==="candidate"&&++n===1)throw Error("timeout");
    if(arm==="candidate"&&n===2)return {text:"{}"};
    return {text:oracle.get(prompt)!};
  });
  expect(bad.candidate).toEqual({correct:16,wrong:1,errors:1});
  expect(bad.strictPass).toBe(false);
});
