import {readSuiteExecution} from './receipt-suite';
import {lstatSync, readFileSync} from 'node:fs';
import {readEvidence,type Receipt} from './receipt-evidence';
export function parseReceipts(text: string): Receipt[] {
  const data: unknown = JSON.parse(text);
  if (!Array.isArray(data) || data.length>300) throw Error('Expected bounded receipt array');
  const id=(x: unknown)=>typeof x==='number' && Number.isSafeInteger(x) && x>0;
  const status=(x: unknown)=>x===null || (typeof x==='string' && x!=='unknown' && x!=='not_listed' && /^[a-z_]{1,48}$/.test(x));
  for (const row of data) {
    if (!row || !id(row.run_id) || !id(row.job_id) || !status(row.conclusion) ||
        !Array.isArray(row.steps) || row.steps.length>500 ||
        row.steps.some((s:unknown)=>!Array.isArray(s)||s.length!==2||typeof s[0]!=='string'||!s[0].trim()||s[0].length>500||!status(s[1])))
      throw Error('Invalid receipt structure');
  }
  return data;
}
export function receiptCli(args: string[]) {
  try {
    if(args[0]==='--suite') return suiteEvidenceCli(args.slice(1));
    if ((args.length!==2 && args.length!==3) || !/^[1-9][0-9]*$/.test(args[1])) throw Error('Usage: ci-evidence <normalized-json-file> <run-id> [exact-step-name]');
    const info=lstatSync(args[0]);
    if(!info.isFile() || info.size>1024*1024) throw Error('Expected regular receipt file up to 1 MiB');
    const evidence=readEvidence(parseReceipts(readFileSync(args[0],'utf8')), {runId:Number(args[1]),step:args[2]});
    console.log(JSON.stringify(evidence));
    if(!['job','step'].includes(evidence.kind)) process.exitCode=3;
  } catch(e) {
    console.error('CI evidence refused: '+(e instanceof Error && (e.message.startsWith('Expected')||e.message.startsWith('Usage')||e.message.startsWith('Invalid'))?e.message:'invalid or unreadable input'));
    process.exitCode=3;
  }
}


export function suiteEvidenceCli(args: string[]) {
  if(args.length!==1) throw Error('Usage: ci-evidence --suite <job-evidence-json>');
  const info=lstatSync(args[0]);
  if(!info.isFile() || info.size>65536) throw Error('Expected regular suite evidence file up to 64 KiB');
  const data=JSON.parse(readFileSync(args[0],'utf8'));
  if(!data || !Array.isArray(data.scopeLines) || !Array.isArray(data.suiteLines))
    throw Error('Invalid suite evidence structure');
  const [row]=parseReceipts(JSON.stringify([data.receipt]));
  const result=readSuiteExecution(row,data.scopeLines,data.suiteLines);
  console.log(JSON.stringify({runId:row.run_id,jobId:row.job_id,...result}));
  if(result.execution==='unknown')process.exitCode=3;
}
