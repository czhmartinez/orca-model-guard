import test from 'node:test';import assert from 'node:assert/strict';
import {parseLaunch,probeEnv,isLocalWorkspace,localWorkspaceId,manualTarget,scoreRound,buildArgs,extractResponse,runFingerprint,loadRuntime} from '../src/core.mjs';
const event=(command,agent='codex')=>({agent,command,workspaceId:'w',terminalId:'t',env:{}});
test('launch explicit model and effort, no command retention',()=>{const t=parseLaunch(event('codex --model gpt-6.2-sol --effort high'));assert.equal(t.model,'gpt-6.2-sol');assert.equal(t.effort,'high');assert.equal(t.source,'launch');assert(!('command'in t));});
test('configured fallback is labeled unknown launch selection',()=>{const t=parseLaunch(event('claude','claude'),{claudeModel:'claude-sonnet-5.5'});assert.equal(t.source,'configured');assert.equal(t.model,'claude-sonnet-5.5');});
test('unknown agent, blank model, shell wrapper, resume, profile',()=>{assert.equal(parseLaunch(event('env codex --model gpt-6')),null);assert.equal(parseLaunch(event('codex --model gpt-6; echo hi')),null);assert.equal(parseLaunch(event('codex resume')),null);assert.equal(parseLaunch(event('codex -p foo')),null);assert.equal(parseLaunch(event('gemini','gemini')),null);assert.equal(parseLaunch(event('codex')).model,'');});
test('environment only allowlisted, no Orca pane, no loader injection',()=>{const d=probeEnv({PATH:'/bin',ORCA_PANE_KEY:'abc',NODE_OPTIONS:'bad',OTHER_SECRET:'abc'},{ANTHROPIC_BASE_URL:'https://example.invalid',ORCA_SESSION_ID:'secret'});assert.deepEqual(d,{PATH:'/bin',ANTHROPIC_BASE_URL:'https://example.invalid'});});
test('workspace gate refuses remote and missing',()=>{assert.equal(isLocalWorkspace({workspaces:[{id:'a',hostId:'ssh:remote',path:'/tmp/a'}]},'a'),false);assert.equal(isLocalWorkspace({workspaces:[]},'a'),false);});
test('manual invalid model is never passed as CLI flag',()=>{const m=manualTarget('codex',{codexModel:'--bad'});assert.equal(m.model,'');assert.throws(()=>buildArgs(m,'/tmp/test'));});
const known=new Set(['gpt-a','gpt-b']);const analysis=(model='gpt-a',p=.91)=>({decision:'scored',used_outputs:3,probability_status:'reference_calibrated',evidence:{insufficient:false},probability:p,results:[{model,probability:p,score:4},{model:model==='gpt-a'?'gpt-b':'gpt-a',probability:1-p,score:2}]});
test('a high confidence match is reference only',()=>assert.equal(scoreRound(analysis(),'gpt-a',known).status,'match'));
test('different model remains advisory',()=>assert.equal(scoreRound(analysis('gpt-b'),'gpt-a',known).status,'different'));
test('unknown bank, partial, insufficient, low score are yellow',()=>{for(const [a,exp] of [[analysis(),'unknown'],[{...analysis(),used_outputs:2},'gpt-a'],[{...analysis(),evidence:{insufficient:true}},'gpt-a'],[analysis('gpt-a',.6),'gpt-a']])assert.equal(scoreRound(a,exp,known).status,'uncertain');});
test('Codex args isolate workspace/read memory and no approval bypass',()=>{const a=buildArgs({kind:'codex',model:'gpt-a',effort:'high'},'/tmp/check');assert(a.includes('--ephemeral'));assert(a.includes('--no-read-memories'));assert(a.includes('read-only'));assert(!a.some(x=>x.includes('dangerously')));});
test('Claude args disable tools and session persistence',()=>{const a=buildArgs({kind:'claude',model:'claude-sonnet-5.5'},'/tmp/check');assert(a.includes('--no-session-persistence'));assert(a.includes('--strict-mcp-config'));assert.equal(a[a.indexOf('--tools')+1],'');});
const codexOutput=t=>[JSON.stringify({type:'thread.started'}),JSON.stringify({type:'item.completed',item:{type:'agent_message',text:t}}),JSON.stringify({type:'turn.completed'})].join('\n');
test('CLI result rejects failure, tools, multiple turns',()=>{assert.equal(extractResponse('codex',codexOutput('1,2,3')),'1,2,3');assert.throws(()=>extractResponse('codex',JSON.stringify({type:'turn.failed'})));assert.throws(()=>extractResponse('codex',JSON.stringify({type:'item.completed',item:{type:'command_execution'}})+'\n'+codexOutput('x')));assert.throws(()=>extractResponse('claude',JSON.stringify({type:'result',subtype:'success',result:'x',num_turns:2})));});
test('three independent mock requests, no project context and local scoring',async()=>{let calls=0,progress=0;const dirs=new Set();const fake=async()=>({sdk:{generateChallenges:()=>[1,2,3].map(i=>({prompt:'number-only probe '+i,expected_count:3})),parseNumbers:s=>s.split(',')},detector:{analyze:()=>analysis()},known,bankHash:'fake',builtAt:'2026-12-24'});const r=await runFingerprint({kind:'codex',model:'gpt-a',reference:'gpt-a'},{settings:{},signal:new AbortController().signal,runtimeLoader:fake,progress:()=>progress++,runner:async(exe,args,prompt,cwd,env)=>{calls++;dirs.add(cwd);assert(prompt.startsWith('number-only probe'));assert(!env.ORCA_PANE_KEY);return codexOutput('1,2,3');}});assert.equal(r.status,'match');assert.equal(calls,3);assert.equal(progress,3);assert.equal(dirs.size,3);});
test('partial round never ranked',async()=>{const fake=async()=>({sdk:{generateChallenges:()=>[1,2,3].map(i=>({prompt:String(i),expected_count:3})),parseNumbers:s=>s.split(',')},detector:{analyze:()=>{throw Error('must not score partial')}},known,bankHash:'fake',builtAt:'now'});const r=await runFingerprint({kind:'codex',model:'gpt-a',reference:'gpt-a'},{settings:{},signal:new AbortController().signal,runtimeLoader:fake,runner:async(e,a,p)=>codexOutput(p==='2'?'1,2':'1,2,3')});assert.equal(r.status,'uncertain');assert.equal(r.usedOutputs,2);});
test('pinned Dubias bank loads offline (if installed)',async(t)=>{if(process.env.GUARD_TEST_RUNTIME!=='1')return t.skip('set GUARD_TEST_RUNTIME=1 after npm run setup');const d=await loadRuntime();assert(d.known.size>50);assert.equal(d.sdk.generateChallenges(3).length,3);assert.match(d.bankHash,/^[a-f0-9]{64}$/);});

test('legacy worktree launch IDs resolve to canonical workspace identity only for unique local rows',()=>{
 const path='/tmp/actual';const legacy='00000000-0000-0000-0000-000000000000::'+path;
 const row={id:'identity:wt:local:instance',hostId:'local',path};
 const expected=process.platform==='win32'?null:row.id;
 assert.equal(localWorkspaceId({workspaces:[row]},legacy),expected);
 assert.equal(localWorkspaceId({workspaces:[row]},row.id),expected);
 assert.equal(localWorkspaceId({workspaces:[row,{...row,id:'remote',hostId:'ssh:x'}]},legacy),null);
 assert.equal(localWorkspaceId({workspaces:[{...row,hostId:null}]},legacy),null);
});

test('catalog default is unique, clearly labeled, and explicit selection wins',async()=>{
 const {cleanCatalog,catalogDefault,fillDefault,modelCatalog}=await import('../src/core.mjs');
 const raw={ok:true,result:{agent:'codex',models:[{id:'gpt-6.3-astra',isDefault:true,defaultEffort:'medium'},{id:'gpt-6.2-sol',isDefault:false},{id:'--bad',isDefault:true}]}};
 const rows=cleanCatalog(raw,'codex');assert.equal(rows.length,2);assert.equal(catalogDefault(rows).id,'gpt-6.3-astra');
 const t=fillDefault(manualTarget('codex',{}),rows);assert.equal(t.model,'gpt-6.3-astra');assert.equal(t.effort,'medium');assert.equal(t.source,'catalog-default');assert.equal(t.reference,t.model);
 assert.equal(fillDefault(manualTarget('codex',{codexModel:'gpt-6.2-sol'}),rows).model,'gpt-6.2-sol');
 assert.equal(catalogDefault([...rows,{id:'other',isDefault:true}]),null);assert.deepEqual(cleanCatalog(raw,'claude'),[]);
 const r=await modelCatalog('codex',{runner:async(exe,args,prompt)=>{assert.deepEqual(args,['agent','models','--agent','codex','--environment','local','--json']);assert.equal(prompt,'');return JSON.stringify(raw);}});assert.deepEqual(r,rows);
});

test('real SDK closed-set disclaimer does not prevent an advisory relative badge',()=>{
 const a={...analysis(),probability_scope:'reference-closed-set',evidence:{insufficient:true,method:'reference-calibrated-ranking'}};
 assert.equal(scoreRound(a,'gpt-a',known).status,'match');
 assert.equal(scoreRound(a,'gpt-a',known).absoluteEvidence,false);
 assert.equal(scoreRound({...a,evidence:{insufficient:true,method:'unknown'}},'gpt-a',known).status,'uncertain');
 assert.equal(scoreRound({...a,probability_scope:null},'gpt-a',known).status,'uncertain');
});
test('session pasted replies scored locally; green only means advisory similarity',async()=>{
 const {scoreSessionSamples}=await import('../src/core.mjs');
 const fake={sdk:{parseNumbers:s=>s.match(/\d+/g)||[]},detector:{analyze:()=>analysis()},known,bankHash:'x',builtAt:'now'};
 const c=[1,2,3].map(()=>({expected_count:3}));const t={reference:'gpt-a'};
 const r=scoreSessionSamples(fake,t,c,['1,2,3','3 2 1','5, 2, 7']);assert.equal(r.prediction,'gpt-a');assert.equal(r.status,'match');assert.equal(r.reason,'session_reference_match');assert.equal(r.absoluteEvidence,false);assert.equal(r.scope,'session-manual');
 assert.throws(()=>scoreSessionSamples(fake,t,c,['1,2,3','only 3 2 1','5,2,7']),/invalid_sample_2/);
});

test('green strictly above 75 percent and only expected model; red gate unchanged',()=>{assert.equal(scoreRound(analysis('gpt-a',.75),'gpt-a',known).status,'uncertain');assert.equal(scoreRound(analysis('gpt-a',.7501),'gpt-a',known).status,'match');assert.equal(scoreRound(analysis('gpt-b',.76),'gpt-a',known).status,'uncertain');assert.equal(scoreRound(analysis('gpt-b',.8),'gpt-a',known).status,'different');});
