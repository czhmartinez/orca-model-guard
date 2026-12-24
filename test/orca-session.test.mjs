import test from 'node:test';import assert from 'node:assert/strict';
import {listNativeChats,assertIdle,boundReply,sampleNativeChat} from '../src/orca-session.mjs';
const session={id:'00000000-0000-4000-8000-000000000001',agent:'codex',worktreeId:'folder:xyz',tag:'testtag'};
const row={orcaSessionId:session.id,kind:'chat',hostId:'local',agent:'codex',state:'done',worktreeId:session.worktreeId,title:'Sample chat',lastAssistantMessage:'PRIVATE PREVIEW'};
const sample=['1,2,3','4,5,6','7,8,9'],challenges=sample.map((_,i)=>({prompt:'numeric challenge '+i,expected_count:3}));
const runtime={sdk:{parseNumbers:s=>s.match(/\d+/g)||[]},detector:{analyze:()=>({decision:'scored',used_outputs:3,probability_scope:'reference-closed-set',probability_status:'reference_calibrated',probability:.93,evidence:{insufficient:true,method:'reference-calibrated-ranking'},results:[{model:'expected',probability:.93,score:1},{model:'other',probability:.07,score:0}]})},known:new Set(['expected','other']),bankHash:'test',builtAt:'mock'};
const target={model:'expected',reference:'expected',kind:'codex'};
function fixedFixture(options={}){
 let calls=[],n=0,prompt='',requestId='';const controller=new AbortController();const progress=[];
 const call=async args=>{calls.push(args);const [group,verb,address]=args;assert.equal(group,'agent');assert(!args.includes('--now'));assert(!args.includes('--retry-request'));
  if(verb==='show')return {orcaSessionId:session.id,kind:'chat',places:[{...row,state:options.busy?'working':'done'}]};
  if(verb==='send'){assert.equal(address,'orca_session_id:'+session.id);assert.equal(args[3],'--text');prompt=args[4];assert.equal(prompt,challenges[n].prompt);requestId='00000000-0000-4000-8000-00000000000'+(n+2);return {status:'accepted',receipt:{orcaSessionId:options.wrongId?'otherid-0001':session.id,kind:'chat',requestId,delivery:options.queued?'admitted_queued':'admitted_submitted',chat:{sessionId:'internal-session',epoch:options.changed&&n===1?'different':'same'}}};}
  if(verb==='wait'){assert.equal(address,requestId);if(options.waitError)throw Error('timeout');return {status:'done',outcome:'success',turn:options.shared?'shared':'own',requestId,orcaSessionId:session.id};}
  if(verb==='read'){assert.equal(address,'orca_session_id:'+session.id);assert.deepEqual(args.slice(3),['--limit','2']);let result={orcaSessionId:session.id,agent:session.agent,kind:'chat',source:'chat',state:'done',limited:true,entries:[{kind:'message',role:'user',text:options.wrongReply?'unrelated':prompt},{kind:'message',role:'assistant',text:options.invalid?'1,2':sample[n],...(options.tool?{tools:[{name:'test'}]}:{})}]};n++;return result;}
  throw Error('unexpected');
 };
 return {calls,progress,run:()=>sampleNativeChat({session,target,runtime,challenges,call,signal:controller.signal,progress:n=>{progress.push(n);if(options.abortAfterFirst)controller.abort();}})};
}
test('list is only scoped to local current workspace; drops previews and duplicate sessions',async()=>{
 const r=await listNativeChats('identity:worktree:local:1234',{call:async args=>{assert.deepEqual(args,['agent','list','--worktree','identity:worktree:local:1234']);return {agents:[row,{...row,orcaSessionId:'remote-session',hostId:'ssh:x'},{...row,orcaSessionId:'dup-session-01'},{...row,orcaSessionId:'dup-session-01'},{...row,orcaSessionId:'terminal-123',kind:'terminal'}],truncated:false};}});
 assert.equal(r.length,1);assert.equal(r[0].id,session.id);assert(!JSON.stringify(r).includes('PRIVATE PREVIEW'));
});
test('idle check requires exact same local chat place and a unique open session',async()=>{
 await assertIdle(session,{call:async()=>({orcaSessionId:session.id,kind:'chat',places:[row]})});
 for(const places of [[{...row,hostId:'ssh:x'}],[{...row,state:'working'}],[row,row],[{...row,worktreeId:'other'}]])await assert.rejects(assertIdle(session,{call:async()=>({orcaSessionId:session.id,kind:'chat',places})}));
});
test('automatic samples exactly three sequential attributed turns and never persist raw replies',async()=>{const f=fixedFixture(),r=await f.run();assert.equal(r.status,'match');assert.equal(r.scope,'session-auto');assert.equal(r.usedOutputs,3);assert.equal(r.submitted,3);assert.deepEqual(f.progress,[1,2,3]);assert.deepEqual(f.calls.map(a=>a[1]),['show','send','wait','read','show','send','wait','read','show','send','wait','read']);assert(!JSON.stringify(r).includes('1,2,3'));});
test('busy, queued, shared, wrong target, wrong reply, tools, invalid sample and wait errors stop without retry',async()=>{for(const [k,reason,expected] of [['busy','session_busy',0],['queued','message_queued',1],['shared','wait_unproven',1],['wrongId','send_unproven',1],['wrongReply','reply_unproven',1],['tool','reply_unproven',1],['invalid','invalid_sample',1],['waitError','wait_unproven',1],['changed','session_changed_after_send',2]]){const f=fixedFixture({[k]:true});const r=await f.run();assert.equal(r.reason,reason,k);assert.equal(r.status,'uncertain');assert.equal(f.calls.filter(a=>a[1]==='send').length,expected,k);}});
test('cancellation stops all future sends',async()=>{const f=fixedFixture({abortAfterFirst:true});const r=await f.run();assert.equal(r.reason,'session_auto_stopped');assert.equal(f.calls.filter(a=>a[1]==='send').length,1);assert.equal(r.usedOutputs,1);});
