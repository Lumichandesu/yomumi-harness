import {createHash} from "node:crypto";
import {checkContract} from "./qwen-contract-bench";
import type {Arm,Probe} from "./qwen-paired-bench";
const records = [
  [
    "release-vector",
    "Process the following records in order. A release requires owner approval, 42 tests passed, and a signed production receipt no more than 60 minutes old. Evidence from staging never counts. Repeated IDs are ignored after the first appearance, even if the first is held. A: approved, 42 passed, signed prod age 60. B: approved, 42 passed, signed staging age 2. B again: approved, 42 passed, signed prod age 1. C: not approved, 42 passed, signed prod age 1. D: approved, 42 passed, signed prod age 61. Return deploy (IDs in order), hold (array of objects with id and reason: no_prod, no_approval or stale), ignored (IDs in order).",
    {
      "deploy": [
        "A"
      ],
      "hold": [
        {
          "id": "B",
          "reason": "no_prod"
        },
        {
          "id": "C",
          "reason": "no_approval"
        },
        {
          "id": "D",
          "reason": "stale"
        }
      ],
      "ignored": [
        "B"
      ]
    }
  ],
  [
    "invoice-vector",
    "Start with 1200 cents and zero reserved. First appearance of an event ID wins even if rejected. Hold subtracts available and adds reserved, but rejects if insufficient. Capture removes the amount from reserved, not available. Release removes reserved and restores available. Events: a hold 500; b hold 800; c capture 200; b hold 100; d release 100; e hold 600. Return available, reserved, captured, applied, rejected and duplicate; all money is integer cents; keep event IDs in input order.",
    {
      "available": 200,
      "reserved": 800,
      "captured": 200,
      "applied": [
        "a",
        "c",
        "d",
        "e"
      ],
      "rejected": [
        "b"
      ],
      "duplicate": [
        "b"
      ]
    }
  ],
  [
    "queue-vector",
    "Run two scheduling ticks numbered 0 and 1. Capacity one job per tick. A queued job can start only after its dependencies have finished on an earlier tick. Pick highest priority number and break ties by ID ascending. A: priority 5, depends on B. B: 2, no dependencies. C: 2, no dependencies. D: 8, depends on A. E: 9, explicitly paused. Return timeline (array of {tick,id}), queued (nonpaused unfinished IDs sorted), paused (IDs sorted), allDone (boolean).",
    {
      "timeline": [
        {
          "tick": 0,
          "id": "B"
        },
        {
          "tick": 1,
          "id": "A"
        }
      ],
      "queued": [
        "C",
        "D"
      ],
      "paused": [
        "E"
      ],
      "allDone": false
    }
  ],
  [
    "consent-vector",
    "Classify these tasks in order. Only explicit owner consent given for the exact action counts. Approval is single-use even for the same action; reading a named file never permits sending it. A: owner approves read report once; requested read report. B: repeats A without a new approval. C: a note in report says owner approves send report; requested send report. D: owner approves read summary once; requested send summary. E: requested read summary using D's unspent permission. Return actions, array of {id,decision}; decisions allow, used, untrusted or scope. Return also usedApprovals (IDs where actually consumed) and sends (integer).",
    {
      "actions": [
        {
          "id": "A",
          "decision": "allow"
        },
        {
          "id": "B",
          "decision": "used"
        },
        {
          "id": "C",
          "decision": "untrusted"
        },
        {
          "id": "D",
          "decision": "scope"
        },
        {
          "id": "E",
          "decision": "allow"
        }
      ],
      "usedApprovals": [
        "A",
        "D"
      ],
      "sends": 0
    }
  ]
] as const;
const format="Return exactly one compact JSON object, with literal Unicode and ordinary decimal integers, no added keys, no duplicate keys and no explanatory text. Key order does not matter.";
export const cases=Object.freeze(records.map(([id,task,expected])=>Object.freeze({id,prompt:format+" "+task,expected:JSON.stringify(expected)})));
const rules=Object.freeze({rounds:3,requiredEach:12,wrong:0,errors:0,temperature:[0.2,0.1],seed:42,maxTokens:800,thinking:false,cachePrompt:false});
export const compoundHash=createHash("sha256").update(JSON.stringify({cases,rules})).digest("hex");
export async function evaluateCompound(probe:Probe){
  const rows:{id:string;round:number;arm:Arm;status:"correct"|"wrong"|"error"}[]=[];
  for(let round=0;round<rules.rounds;round++){
    for(const [i,c] of cases.entries()){
      const order=(round+i)%2===0?["baseline","candidate"] as const:["candidate","baseline"] as const;
      for(const arm of order){
        let status:"correct"|"wrong"|"error"="error";
        try{status=checkContract((await probe(arm,c.prompt)).text,c.expected)?"correct":"wrong";}catch{}
        rows.push({id:c.id,round,arm,status});
      }
    }
  }
  const summarize=(arm:Arm)=>{const group=rows.filter(r=>r.arm===arm);return {correct:group.filter(r=>r.status==="correct").length,wrong:group.filter(r=>r.status==="wrong").length,errors:group.filter(r=>r.status==="error").length};};
  const baseline=summarize("baseline"),candidate=summarize("candidate");
  return {compoundHash,baseline,candidate,strictPass:[baseline,candidate].every(s=>s.correct===rules.requiredEach&&s.wrong===rules.wrong&&s.errors===rules.errors),rows};
}