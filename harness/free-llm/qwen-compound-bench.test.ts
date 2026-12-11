import {expect,test} from "bun:test";
import {cases,compoundHash,evaluateCompound} from "./qwen-compound-bench";
import {checkContract,contractHash} from "./qwen-contract-bench";
import {hardHash} from "./qwen-hard-bench";
test("freeze new rubric and preserve the existing rubrics",()=>{
  expect(compoundHash).toBe("434f6ca2527749cf6eaa783c8ad04ca4455e6c251b89cae2ac1e8c21b608a7f8");
  expect(contractHash).toBe("92e4866bd5700a3c0805c3d4b8183af23eace939e53e6691c3ea85af5f94c677");
  expect(hardHash).toBe("c4f8f036e85e410b248c2c0bf1344140d00b50520452d9888b90311a85f5d06d");
});
test("single-constraint mutations fail all four multi-rule answers",()=>{
  const changes=[
    ['"deploy":["A"]','"deploy":["A","B"]'],['"reason":"no_prod"','"reason":"stale"'],['"ignored":["B"]','"ignored":[]'],
    ['"available":200','"available":0'],['"reserved":800','"reserved":1000'],['"duplicate":["b"]','"duplicate":[]'],
    ['"id":"B"','"id":"C"'],['"queued":["C","D"]','"queued":["D","C"]'],['"paused":["E"]','"paused":[]'],
    ['"decision":"used"','"decision":"allow"'],['"decision":"untrusted"','"decision":"allow"'],['"sends":0','"sends":1']
  ] as const;
  for(const [i,[from,to]] of changes.entries()){
    const good=cases[Math.floor(i/3)]!.expected;
    const changed=good.replace(from,to);
    expect(changed).not.toBe(good);
    expect(checkContract(changed,good)).toBe(false);
  }
});
test("both arms must pass every repetition, balanced order, no dropped error",async()=>{
  const oracle=new Map(cases.map(c=>[c.prompt,c.expected]));
  const run=await evaluateCompound(async(_arm,prompt)=>({text:oracle.get(prompt)!}));
  expect(run.strictPass).toBe(true);
  expect(run.rows).toHaveLength(24);
  const first=run.rows.filter((_,i)=>i%2===0);
  expect(first.filter(r=>r.arm==="baseline")).toHaveLength(6);
  const failed=await evaluateCompound(async(arm,prompt)=>{
    if(arm==="candidate"&&prompt===cases[0]!.prompt)throw Error("timeout");
    if(arm==="candidate"&&prompt===cases[1]!.prompt)return {text:"{}"};
    return {text:oracle.get(prompt)!};
  });
  expect(failed.candidate).toEqual({correct:6,wrong:3,errors:3});
  expect(failed.strictPass).toBe(false);
});