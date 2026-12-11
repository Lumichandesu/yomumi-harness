import {withLocalModel} from "./local-managed";
import {compoundHash,evaluateCompound} from "./qwen-compound-bench";
console.log(JSON.stringify({compoundHash,status:"starting"}));
try{
  const result=await withLocalModel("primary","paired-bench",async complete=>{
    await complete("Return only READY","Ready?",0.2);
    return evaluateCompound((arm,prompt)=>complete("Follow the requested response format exactly.",prompt,arm==="baseline"?0.2:0.1));
  });
  console.log(JSON.stringify({status:"measured",...result}));
}catch(error){
  console.error(JSON.stringify({status:"not_measured",reason:error instanceof Error?error.message:"unknown"}));
  process.exitCode=4;
}