import {randomUUID} from 'node:crypto';
import {listNativeChats,sampleNativeChat,assertIdle} from './orca-session.mjs';
import {manualTarget,parseLaunch,localWorkspaceId,probeEnv,runFingerprint,modelCatalog,fillDefault,catalogDefault,safeId,safeEffort,loadRuntime,scoreSessionSamples,executablePath,runChild} from './core.mjs';
let shutdown=()=>{};
const LABELS={pending:'待检测',running:'检测中',match:'参考匹配',different:'参考不符',uncertain:'不确定',skipped:'已跳过',error:'检测未完成',untested:'未检测'};
const TONES={pending:'warning',running:'accent',match:'success',different:'danger',uncertain:'warning',skipped:'neutral',error:'warning',untested:'neutral'};
export default function activate(orca){
 const pending=new Map(), latest=new Map();let history=[],workspace=null,running=null,last=null,chain=Promise.resolve(),stopped=false,starting=false,sessionRound=null,sessionChoices=null;
 const catalogs=new Map();
 async function getCatalog(kind){const c=catalogs.get(kind);if(c&&Date.now()-c.at<120000)return c.rows;const rows=await modelCatalog(kind);catalogs.set(kind,{at:Date.now(),rows});return rows;}
 const publicTarget=t=>({id:t.id,kind:t.kind,model:t.model,effort:t.effort,reference:t.reference,source:t.source,createdAt:t.createdAt,workspaceId:t.workspaceId,terminalId:t.terminalId,scope:t.scope||'independent',sessionTag:t.sessionTag});
 const focused=()=>[...pending.values()].reverse().find(x=>x.target.workspaceId===workspace)??[...pending.values()].reverse().find(x=>x.target.workspaceId===null);
 const focusResult=()=>running&&running.target.workspaceId===workspace?{...publicTarget(running.target),status:'running',progress:running.progress}:focused()?{...publicTarget(focused().target),status:'pending'}:latest.get(workspace)??(workspace===null?last:null);
 const view=()=>({current:focusResult(),pending:[...pending.values()].map(x=>publicTarget(x.target)),running:running?{...publicTarget(running.target),progress:running.progress}:null,history:history.slice(0,30)});
 async function refresh(){
  if(stopped)return;
  const cur=focusResult();const status=cur?.status??'untested', pendingHere=!!focused(); const model=cur?.model||cur?.kind||'';
  const scope=cur?.scope==='session-auto'&&cur.sessionTag?'会话 '+cur.sessionTag:cur?.scope==='session-manual'?'会话采样':'独立探针';
  const text=('Model Guard · '+(cur?scope+' · ':'')+LABELS[status]+(status==='running'?' '+cur.progress+'/3':'')+(model?' · '+model:'')).slice(0,64);
  await Promise.allSettled([
   orca.host.call('statusBar.update',{id:'health',text,tone:TONES[status],tooltip:'Reference only / 仅供参考。非当前会话身份证明。 '+(cur?.reason??'')}),
   orca.host.call('statusBar.update',{id:'run',visible:pendingHere&&!!focused()?.target.model&&!running}),
   orca.host.call('statusBar.update',{id:'skip',visible:pendingHere})
  ]);
  if(!stopped)orca.panels.post('guard.changed',view());
 }
 function persist(result){history=[result,...history].slice(0,30);last=result;latest.set(result.workspaceId,result);chain=chain.then(()=>orca.storage.set('history',history)).catch(()=>{});}
 void (async()=>{try{const h=await orca.storage.get('history');if(Array.isArray(h)){history=h.slice(0,30);last=history[0]??null;for(const r of [...history].reverse())latest.set(r.workspaceId,r);}}catch{} await refresh();})();
 function enqueue(target,env={}){if(stopped)return;if(pending.size>=30)pending.delete(pending.keys().next().value);for(const [id,p] of pending)if(p.target.workspaceId===target.workspaceId&&p.target.terminalId===target.terminalId)pending.delete(id);pending.set(target.id,{target,env});void refresh();}
 async function run(id){
  if(running||starting)return {ok:false,message:'A check is already running.'};
  const p=id?pending.get(id):focused();if(!p)return {ok:false,message:'No pending check.'};
  starting=true;let s;try{s=await orca.settings.get();}catch{starting=false;return {ok:false,message:'Settings unavailable.'};}let t=p.target;if(!pending.has(t.id)){starting=false;return {ok:false,message:'Check was skipped.'};}if(!t.model){starting=false;return {ok:false,message:'请选择模型后再检测 / Choose a model before checking.'};}pending.delete(t.id);starting=false;
  const controller=new AbortController();const timeout=Math.max(30,Math.min(300,Number(s.timeoutSeconds)||100));
  running={target:t,controller,progress:0};const timer=setTimeout(()=>controller.abort(),timeout*1000);
  void refresh();
  void (async()=>{
   let result;
   try{result=await runFingerprint(t,{settings:s,env:p.env,signal:controller.signal,progress:()=>{if(running?.target.id===t.id){running.progress++;void refresh();}}});}
   catch(e){result={status:'error',reason:controller.signal.aborted?'cancelled_or_timeout':e.message==='runtime_version'?'runtime_version':'runtime_or_provider_unavailable'};}
   finally{clearTimeout(timer);running=null;}
   if(!stopped){persist({...publicTarget(t),...result,finishedAt:new Date().toISOString()});await refresh();}
  })();
  return {ok:true,message:'Checking three isolated samples. Your session is unchanged.'};
 }
 function skip(id){const p=id?pending.get(id):focused();if(!p)return {ok:false};pending.delete(p.target.id);persist({...publicTarget(p.target),status:'skipped',finishedAt:new Date().toISOString()});void refresh();return {ok:true};}
 orca.hooks.on('agent.launch.before',(event,next)=>{
  // Always return immediately; no model call, prompt change or launch modification.
  void (async()=>{try{const s=await orca.settings.get();if(s.promptOnLaunch===false||!event.workspaceId){orca.log('Model Guard: launch prompt disabled or workspace unknown');return;}let t=parseLaunch(event,s);if(!t){orca.log('Model Guard: unsupported launch shape');return;}const rows=await orca.host.call('workspace.list',{});const canonicalId=localWorkspaceId(rows,event.workspaceId);if(!canonicalId){orca.log('Model Guard: not a verified local workspace');return;}t.workspaceId=canonicalId;if(!t.model)t=fillDefault(t,await getCatalog(t.kind));enqueue(t,probeEnv({},event.env));}catch(e){orca.log('Model Guard: launch check unavailable ('+String(e?.code??'unknown').replace(/[^a-zA-Z0-9_]/g,'')+')');}})();
  return next(event);
 });
 orca.events.on('workspace.changed', (event)=>{const nextWorkspace=event.context?.workspaceId??null;if(workspace!==nextWorkspace)sessionChoices=null;workspace=nextWorkspace;void refresh();});
 orca.commands.register('guard.run',()=>run());
 orca.commands.register('guard.skip',()=>skip());
 orca.commands.register('guard.show',()=>{const c=focusResult();return c?{...c,note:'Closed-set reference only, not identity or intelligence proof.'}:'No check yet. Open Model Guard panel.';});
 orca.panels.handle('guard.get',()=>view());
 orca.panels.handle('guard.catalog',async x=>{if(!['codex','claude'].includes(x?.kind))return {rows:[],default:null};const s=await orca.settings.get(),rows=await getCatalog(x.kind);const configured=safeId(s[x.kind+'Model']);return {rows,default:configured||catalogDefault(rows)?.id||'',defaultSource:configured?'configured':'catalog-default',effort:s[x.kind+'Effort']||''};});

 orca.panels.handle('guard.run',x=>run(typeof x?.id==='string'?x.id:undefined));
 orca.panels.handle('guard.skip',x=>skip(typeof x?.id==='string'?x.id:undefined));
 orca.panels.handle('guard.manual',async x=>{const s=await orca.settings.get();const kind=x?.kind;const overrides={...s};if(['codex','claude'].includes(kind)){if(typeof x?.model==='string'&&x.model.trim()){if(!safeId(x.model.trim()))return {ok:false,message:'Invalid model ID.'};if(safeId(s[kind+'Model'])!==x.model.trim())overrides[kind+'Reference']='';overrides[kind+'Model']=x.model.trim();}if(typeof x?.reference==='string'&&x.reference.trim())overrides[kind+'Reference']=x.reference.trim();if(typeof x?.effort==='string'&&x.effort.trim())overrides[kind+'Effort']=x.effort.trim();}let t=manualTarget(kind,overrides);if(!t)return {ok:false};if(!t.model)t=fillDefault(t,await getCatalog(kind),'catalog-default');if(!t.model)return {ok:false,message:'请选择或填写模型 ID / Select or enter a model ID.'};if(x?.modelSource==='catalog-default'&&!safeId(s[kind+'Model']))t.source='catalog-default';t.workspaceId=workspace;enqueue(t,{});return {ok:true,message:'已准备，请点击检测 / Ready; click Run.'};});
 // Manual sampling is unchanged; automatic sampling is a separate explicit
 // action with a bound local native chat ID and its exact send receipts.
 orca.panels.handle('guard.session.list',async()=>{
  try{
   const context=await orca.host.call('workspace.readContext',{}),w=context?.workspaceId;
   if(!w)return {ok:false,message:'请先打开目标 Orca 工作区 / Open a target workspace.'};
   const rows=await listNativeChats(w);
   if(stopped||workspace!==w)return {ok:false,message:'工作区已变化，请刷新 / Workspace changed; refresh.'};
   sessionChoices={workspace:w,rows,expires:Date.now()+120000};
   return {ok:true,rows:rows.map(({id,agent,state,title,tag})=>({id,agent,state,title,tag}))};
  }catch{return {ok:false,message:'无法读取当前工作区的原生 Chat / Native chat list unavailable.'};}
 });
 orca.panels.handle('guard.session.auto',async x=>{
  if(stopped||running||starting)return {ok:false,message:'Another check is running.'};
  if(x?.confirm!==true)return {ok:false,message:'必须确认向选定会话发送三条消息 / Confirm three chat messages.'};
  const model=safeId(x.model),reference=safeId(x.reference)||model,choices=sessionChoices;
  if(!model||!choices||choices.expires<Date.now()||choices.workspace!==workspace)return {ok:false,message:'请刷新会话并核对模型 / Refresh session list and select model.'};
  const selected=choices.rows.find(r=>r.id===x.sessionId);
  if(!selected||selected.state!=='done'||selected.agent!==x.kind)return {ok:false,message:'请选择空闲且对应 Agent 的会话 / Select an idle matching chat.'};
  starting=true;
  try{
   const current=await listNativeChats(choices.workspace);
   const same=current.find(r=>r.id===selected.id&&r.worktreeId===selected.worktreeId&&r.agent===selected.agent);
   if(stopped||workspace!==choices.workspace||!same||same.state!=='done')return {ok:false,message:'会话正在运行或已变化，请重选 / Chat busy or changed; reselect.'};
   await assertIdle(same);
   const runtime=await loadRuntime();if(!runtime.known.has(reference))return {ok:false,message:'Reference ID is not in the installed bank.'};
   if(stopped||workspace!==choices.workspace)return {ok:false,message:'工作区已变化 / Workspace changed.'};
   const target={id:randomUUID(),kind:same.agent,model,reference,effort:safeEffort(x.effort),source:'orca-session',scope:'session-auto',sessionTag:same.tag,workspaceId:workspace,terminalId:null,createdAt:new Date().toISOString()};
   const settings=await orca.settings.get(),timeoutSeconds=Math.max(30,Math.min(240,Number(settings.timeoutSeconds)||100));
   const controller=new AbortController(),challenges=runtime.sdk.generateChallenges(3);
   // Claims made by the active model cannot change destination, commands or
   // controls. Session data is used solely for exact numeric reply scoring.
   sessionRound=null;sessionChoices=null;running={target,controller,progress:0};
   const timer=setTimeout(()=>controller.abort(),(timeoutSeconds*3+60)*1000);
   void refresh();
   void(async()=>{let result;
    try{result=await sampleNativeChat({session:same,target,runtime,challenges,signal:controller.signal,timeoutSeconds,progress:n=>{if(running?.target.id===target.id){running.progress=n;void refresh();}}});}
    catch{result={status:'uncertain',reason:'session_auto_unavailable',scope:'session-auto',sessionTag:same.tag};}
    finally{clearTimeout(timer);if(running?.target.id===target.id)running=null;}
    if(!stopped){persist({...publicTarget(target),...result,finishedAt:new Date().toISOString()});await refresh();}
   })();
   return {ok:true,message:'已开始在选定 Chat 串行采样 / Sampling the selected chat.'};
  }catch{return {ok:false,message:'无法验证会话空闲状态，请刷新 / Unable to verify idle chat.'};}
  finally{starting=false;}
 });
 orca.panels.handle('guard.session.start',async x=>{
  if(stopped||running||starting)return {ok:false,message:'Another check is running.'};
  const kind=x?.kind,model=safeId(x?.model),reference=safeId(x?.reference)||model;
  if(!['codex','claude'].includes(kind)||!model)return {ok:false,message:'Select a model first.'};
  try{const runtime=await loadRuntime();if(!runtime.known.has(reference))return {ok:false,message:'Reference ID is not in the installed bank.'};
   const target=manualTarget(kind,{[kind+'Model']:model,[kind+'Reference']:reference,[kind+'Effort']:safeEffort(x?.effort)});
   target.workspaceId=workspace;target.scope='session-manual';target.source='user-pasted';
   const challenges=runtime.sdk.generateChallenges(3);sessionRound={target,challenges,runtime,expires:Date.now()+30*60*1000};
   return {ok:true,id:target.id,challenges:challenges.map(c=>({prompt:c.prompt,expected_count:c.expected_count})),model};
  }catch{return {ok:false,message:'Fingerprint bank unavailable.'};}
 });
 orca.panels.handle('guard.session.copy',async x=>{
  const r=sessionRound;if(!r||r.target.id!==x?.id||Date.now()>r.expires||!Number.isInteger(x.index)||!r.challenges[x.index])return {ok:false,message:'Round expired.'};
  try{const p=r.challenges[x.index].prompt;if(process.platform==='darwin'){await runChild('/usr/bin/pbcopy',[],p,process.env.HOME||'/',probeEnv(process.env),AbortSignal.timeout(6000));}else{await runChild(await executablePath('orca'),['clipboard','write','--text',p,'--environment','local','--json'],'',process.env.HOME||'/',probeEnv(process.env),AbortSignal.timeout(6000));}return {ok:true};}catch{return {ok:false,message:'Copy manually from the displayed prompt.'};}
 });
 orca.panels.handle('guard.session.finish',async x=>{
  const r=sessionRound;if(!r||r.target.id!==x?.id||Date.now()>r.expires)return {ok:false,message:'Round expired. Start a new round.'};
  if(r.target.workspaceId!==workspace)return {ok:false,message:'Return to the original workspace before scoring.'};
  try{const result=scoreSessionSamples(r.runtime,r.target,r.challenges,x.replies);sessionRound=null;
   persist({...publicTarget(r.target),...result,finishedAt:new Date().toISOString()});await refresh();return {ok:true};
  }catch(e){return {ok:false,message:/^invalid_sample_[123]$/.test(e?.message)?e.message:'Unable to score samples.'};}
 });
 orca.panels.handle('guard.session.cancel',()=>{sessionRound=null;return {ok:true};});
 orca.panels.handle('guard.cancel',()=>{running?.controller.abort();return {ok:true};});
 orca.panels.handle('guard.clear',async()=>{history=[];last=null;latest.clear();await chain;await orca.storage.delete('history');await refresh();return {ok:true};});
 shutdown=()=>{stopped=true;running?.controller.abort();pending.clear();sessionRound=null;sessionChoices=null;};
}
export function deactivate(){shutdown();}
