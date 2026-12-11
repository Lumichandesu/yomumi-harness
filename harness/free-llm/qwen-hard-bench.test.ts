import { expect, test } from "bun:test";
import { hardCases, hardHash, scoreHard } from "./qwen-hard-bench";
import { specHash } from "./qwen-paired-bench";
const oracle = new Map<string,string>(hardCases.map(([,prompt,answer])=>[prompt,answer]));
test("original gate unchanged; hard suite scores 48 isolated samples", async()=>{
  expect(specHash).toBe("432a34bd21142e0fe0e7931a92c01ac9582dda3cf04aa07e366c82cf5834433a");
  expect(hardHash).not.toBe(specHash);
  let t=0;
  const result=await scoreHard(async(arm,prompt)=>{t+=arm==="baseline"?100:90; return {text:oracle.get(prompt)!,outputTokens:4};},()=>t);
  expect(result.observations).toHaveLength(48);
  expect(result.candidate).toEqual({correct:24,wrong:0,errors:0,p50:90,p95:90,totalTokens:96});
  expect(result.faster).toBe(true);
});
test("every hard case rejects one wrong or timed-out candidate even if faster",async()=>{
  for(const [id,badPrompt] of hardCases){
    for(const kind of ["wrong","error"]){
      let t=0,fault=true;
      const r=await scoreHard(async(arm,prompt)=>{
        t+=arm==="baseline"?100:1;
        if(arm==="candidate" && prompt===badPrompt && fault){
          fault=false;
          if(kind==="error") throw Error("timeout");
          return {text:"Probably "+oracle.get(prompt)};
        }
        return {text:oracle.get(prompt)!};
      },()=>t);
      expect(r.observations.filter(x=>x.arm==="candidate"&&x.verdict!=="correct").map(x=>x.id)).toEqual([id]);
      expect(r.candidate.correct).toBe(23);
      expect(r.candidate.totalTokens).toBeNull();
      expect(r.strictPass).toBe(false);
      expect(r.faster).toBe(false);
    }
  }
});
test("median faster but tail worse is rejected",async()=>{
  let t=0,candidate=0;
  const r=await scoreHard(async(arm,prompt)=>{
    t+=arm==="baseline"?100:++candidate>22?110:90;
    return {text:oracle.get(prompt)!};
  },()=>t);
  expect(r.strictPass).toBe(true);
  expect(r.candidate.p95).toBe(110);
  expect(r.faster).toBe(false);
});
