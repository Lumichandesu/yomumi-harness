import { expect, test } from 'bun:test';
import { buildPrompt, type PreambleInput } from '../src/preamble';
const base: PreambleInput = {
 taskId:'case', taskFile:'vault/current.md', agentLabel:'Test agent', model:null, from:'owner',
 hop:1,maxHops:3,maxHandoffs:2,rootMode:'read-only',mode:'read-only',cwd:'workspace',ownerQuote:'Check the test. Approval is read-only.',
 readmeFile:'vault/README.md',contextNotes:['vault/README.md'],dependencyFiles:['vault/check-a.md','vault/check-b.md','vault/check-a.md'],
 canReadVault:true,tasksDir:'vault',
};
test('working context preserves authorization and lets the agent reopen relied-on Results',()=>{
 const text=buildPrompt(base,'Read the evidence and report remaining work.');
 for(const keep of [base.ownerQuote,'no git push','no production migration','not approval','vault/check-a.md','vault/check-b.md','Read the evidence and report remaining work.']) expect(text).toContain(keep);
 expect(text.match(/vault\/check-a\.md/g)).toHaveLength(1);
 expect(text).toContain('reopen the Result before relying');
 expect(text).toContain('source and revision');
 expect(text).toContain('pending checks');
 expect(text).toContain('never raw logs');
});
test('no early compaction instructions for tasks with no recoverable sources',()=>{
 const noVault=buildPrompt({...base,canReadVault:false,inlineDependencySummaries:['case: transfer result']},'Continue.');
 expect(noVault).not.toContain('vault/check-a.md');
 expect(noVault).not.toContain('Working context:');
 expect(noVault).toContain('case: transfer result');
 expect(buildPrompt({...base,dependencyFiles:[]},'Continue.')).not.toContain('Working context:');
});
