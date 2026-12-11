import { withLocalModel } from "./local-managed";
import { hardHash, scoreHard } from "./qwen-hard-bench";
const system="Follow the requested response format exactly. Return only the final answer.";
console.log(JSON.stringify({ hardHash,status:"starting" }));
try {
  const result=await withLocalModel("primary","paired-bench",async(complete)=>{
    await complete("Reply only READY.","Ready?",0.2);
    return scoreHard((arm,prompt)=>complete(system,prompt,arm==="baseline"?0.2:0.1));
  });
  console.log(JSON.stringify({status:"measured",...result}));
} catch(error) {
  console.error(JSON.stringify({status:"not_measured",reason:error instanceof Error?error.message:"unknown"}));
  process.exitCode=4;
}
