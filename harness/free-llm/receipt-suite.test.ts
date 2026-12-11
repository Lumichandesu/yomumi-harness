import {expect,test} from "bun:test";
import {readSuiteExecution} from './receipt-suite';
import type {Receipt} from './receipt-evidence';
const rows: Receipt[]=[{"run_id":1001,"job_id":2001,"conclusion":"success","steps":[["Run unit tests","success"]]},{"run_id":1002,"job_id":2002,"conclusion":"success","steps":[["Run unit tests","success"]]}];
const [pr,push]=rows, tree="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const pre=["2026-12-04T03:52:41.8950426Z scope=light verified=false tree=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"], post=["2026-12-04T04:02:19.9017525Z scope=light verified=true tree="+tree];
const executed=["2026-12-04T04:00:34.6738714Z  120 pass","2026-12-04T04:00:34.6740936Z  3 todo","2026-12-04T04:00:34.6743265Z  0 fail","2026-12-04T04:00:34.6748189Z Ran 123 tests across 9 files. [201.69s]"], reused=["2026-12-04T04:07:38.8458808Z Suite reused: this tree already passed."];
test('PR unit suite ran',()=>expect(readSuiteExecution(pr,pre,executed)).toEqual({execution:'ran',tree,passed:120}));
test('successful post-merge wrapper reused suite evidence',()=>expect(readSuiteExecution(push,post,reused)).toEqual({execution:'reused',tree}));
test('wrapper status alone proves no execution',()=>expect(readSuiteExecution(push,[],[])).toEqual({execution:'unknown'}));
test('printed script and wrong-job signals are not accepted',()=>{
  expect(readSuiteExecution(push,post,[reused[0].replace('Z Suite','Z echo Suite')])).toEqual({execution:'unknown'});
  expect(readSuiteExecution(push,pre,reused)).toEqual({execution:'unknown'});
});
test('contradictory or oversized evidence stays unknown',()=>{
  expect(readSuiteExecution(push,[...post,...pre],reused)).toEqual({execution:'unknown'});
  expect(readSuiteExecution(push,post,[...executed,...reused])).toEqual({execution:'unknown'});
  expect(readSuiteExecution(push,post,Array(31).fill(reused[0]))).toEqual({execution:'unknown'});
});
