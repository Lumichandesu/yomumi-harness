import {expect,test} from "bun:test";
import {parseReceipts} from "./receipt-cli";
import {readEvidence} from "./receipt-evidence";
const rows = [
  {run_id:1001,job_id:2001,conclusion:"success",steps:[["Check out","success"],["Database tests","success"],["Run unit tests","success"],["Upload tree marker","success"],["Upload bundle","success"]]},
  {run_id:1002,job_id:2002,conclusion:"success",steps:[["Check out","success"],["Database tests","success"],["Run unit tests","success"],["Upload tree marker","skipped"],["Upload bundle","success"]]},
];
const checks = [["pre-marker",0,"Upload tree marker","success"],["post-marker",1,"Upload tree marker","skipped"],["post-db",1,"Database tests","success"],["post-bundle",1,"Upload bundle","success"],["post-wrapper",1,"Run unit tests","success"],["absent",1,"Deploy to production","not_listed"]] as const;
for(const [label,i,step,status] of checks) test(label,()=> {
  expect(readEvidence(parseReceipts(JSON.stringify(rows)),{runId:rows[i].run_id,step})).toMatchObject({kind:"step",status});
});
test("foreign and duplicate runs do not resolve",()=>{
  expect(readEvidence(parseReceipts(JSON.stringify(rows)),{runId:rows[1].run_id+1})).toEqual({kind:"missing_run"});
  expect(readEvidence(parseReceipts(JSON.stringify([...rows,rows[1]])),{runId:rows[1].run_id})).toEqual({kind:"ambiguous_run"});
});
test("unknown and absent semantics cannot be supplied as reported source conclusions",()=>{
  expect(readEvidence(parseReceipts(JSON.stringify([{...rows[1],steps:[["example",null]]}])),{runId:rows[1].run_id,step:"example"})).toMatchObject({kind:"step",status:"unknown"});
  expect(()=>parseReceipts(JSON.stringify([{...rows[1],conclusion:"unknown"}]))).toThrow("Invalid receipt structure");
  expect(()=>parseReceipts(JSON.stringify([{...rows[1],steps:[["example","not_listed"]]}]))).toThrow("Invalid receipt structure");
});
