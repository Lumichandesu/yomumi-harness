export type Query = {runId: number; step?: string};
export type Receipt = {run_id: number; job_id: number; conclusion: string|null; steps: [string,string|null][]};
const positive = (x: number) => Number.isSafeInteger(x) && x > 0;
const classifier = (x: string|null) => x===null ? 'unknown' : x;

export function readEvidence(receipts: readonly Receipt[], query: Query) {
  if (!positive(query.runId) || (query.step!==undefined && !query.step.trim())) return {kind:'invalid_query'} as const;
  const rows=receipts.filter(r=>r.run_id===query.runId);
  if (rows.length!==1) return {kind:rows.length ? 'ambiguous_run':'missing_run'} as const;
  const row=rows[0];
  if (!positive(row.job_id)) return {kind:'invalid_receipt'} as const;
  if (query.step===undefined) return {kind:'job',runId:row.run_id,jobId:row.job_id,status:classifier(row.conclusion)} as const;
  const steps=row.steps.filter(([name])=>name===query.step);
  if (steps.length>1) return {kind:'ambiguous_step'} as const;
  return {kind:'step',runId:row.run_id,step:query.step,status:steps.length?classifier(steps[0][1]):'not_listed'} as const;
}

