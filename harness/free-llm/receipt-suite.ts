import {readEvidence,type Receipt} from './receipt-evidence';

// Both strings must match your own workflow: the unit-test step name and the line it prints when it reuses a verified tree.
const step=process.env.CI_SUITE_STEP ?? 'Run unit tests';
const skip=process.env.CI_SUITE_REUSED_LINE ?? 'Suite reused: this tree already passed.';
const timestamp=/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z /;

// scopeLines and suiteLines are bounded excerpts from the named steps of this exact job.
export function readSuiteExecution(row: Receipt, scopeLines: readonly string[], suiteLines: readonly string[]) {
  const evidence=readEvidence([row],{runId:row.run_id,step});
  if(evidence.kind!=='step'||evidence.status!=='success') return {execution:'unknown'} as const;
  if(row.conclusion!=='success' || [scopeLines,suiteLines].some(xs=>
      !Array.isArray(xs)||xs.length>30||xs.some(x=>typeof x!=='string'||x.length>512||/[\r\n]/.test(x)))) return {execution:'unknown'} as const;
  const parse=(xs:readonly string[])=>xs.filter(x=>timestamp.test(x)).map(x=>x.replace(timestamp,'').trim());
  const scope=parse(scopeLines).filter(x=>x.startsWith('scope='));
  const m=scope.length===1 ? /^scope=(light|full) verified=(true|false) tree=([0-9a-f]{40})$/.exec(scope[0]) : null;
  if(!m) return {execution:'unknown'} as const;
  const suite=parse(suiteLines);
  const passes=suite.filter(x=>/^\d+ pass$/.test(x));
  const failures=suite.filter(x=>/^\d+ fail$/.test(x));
  const reused=suite.filter(x=>x===skip).length;
  if(m[2]==='true' && reused===1 && !passes.length && !failures.length)
    return {execution:'reused',tree:m[3]} as const;
  if(m[2]==='false' && reused===0 && passes.length===1 && failures.length===1 && failures[0]==='0 fail'){
    const passed=Number(passes[0].split(' ')[0]);
    if(Number.isSafeInteger(passed)&&passed>0) return {execution:'ran',tree:m[3],passed} as const;
  }
  return {execution:'unknown'} as const;
}
