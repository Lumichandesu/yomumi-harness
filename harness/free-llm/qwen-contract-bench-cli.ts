import { withLocalModel } from "./local-managed";
import { contractHash,evaluateContract } from "./qwen-contract-bench";
console.log(JSON.stringify({contractHash,status:"starting"}));
try {
  const scores=await withLocalModel("primary","paired-bench",async complete=>{
    await complete("Return only READY","Ready?",0.2);
    return evaluateContract((arm,prompt)=>complete("Follow the requested response format exactly.",prompt,arm==="baseline"?0.2:0.1));
  });
  console.log(JSON.stringify({status:"measured",...scores}));
} catch(error) {
  console.error(JSON.stringify({status:"not_measured",reason:error instanceof Error?error.message:"unknown"}));
  process.exitCode=4;
}
