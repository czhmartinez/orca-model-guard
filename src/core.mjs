// No provider demand, no shell, no model identity assertion.
import {createHash,randomUUID} from 'node:crypto';
import {readFile,mkdtemp,rm,writeFile,access} from 'node:fs/promises';
import {constants} from 'node:fs';
import {homedir,tmpdir} from 'node:os';
import {basename,join,isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawn} from 'node:child_process';
export const VERSIONS={cli:'0.0.1797940709991',sdk:'0.4.0'};
export const runtimePath=()=>join(homedir(),'.local','share','orca-model-guard','node_modules');
const ID=/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}$/;
const EFFORT=/^[A-Za-z][A-Za-z0-9_-]{0,24}$/;
export const safeId=(v)=>typeof v==='string'&&ID.test(v)?v:'';
export const safeEffort=(v)=>typeof v==='string'&&EFFORT.test(v)?v:'';
const allowedEnv=new Set(['PATH','HOME','USER','LOGNAME','LANG','LC_ALL','TMPDIR','TEMP','TMP','APPDATA','LOCALAPPDATA','USERPROFILE','XDG_CONFIG_HOME','XDG_DATA_HOME','XDG_RUNTIME_DIR','SSL_CERT_FILE','SSL_CERT_DIR','NODE_EXTRA_CA_CERTS','HTTPS_PROXY','HTTP_PROXY','ALL_PROXY','NO_PROXY','https_proxy','http_proxy','all_proxy','no_proxy','CODEX_HOME','CLAUDE_CONFIG_DIR','OPENAI_API_KEY','OPENAI_BASE_URL','ANTHROPIC_API_KEY','ANTHROPIC_AUTH_TOKEN','ANTHROPIC_BASE_URL']);
export function probeEnv(source={},launch={}) {
 const env={}; for(const values of [source,launch]) for(const [k,v] of Object.entries(values??{})) if(allowedEnv.has(k)&&typeof v==='string') env[k]=v;
 // Do not inherit ORCA pane/session IDs, arbitrary hook vars, loader flags, or tool permissions.
 return env;
}
// A CLI catalog is an advertised default, never the actual model of an open chat.
// No prompt or session read: only the version-matched Orca model-list command.
export async function executablePath(name,explicit=''){
 if(explicit)return explicit;
 if(!['orca','codex','claude'].includes(name))throw Error('unsupported_executable');
 for(const p of [join(homedir(),'.local','bin',name),join('/opt/homebrew/bin',name),join('/usr/local/bin',name)]){
  try{await access(p,constants.X_OK);return p;}catch{}
 }
 return name;
}
export function cleanCatalog(raw,kind){
 if(raw?.ok!==true||raw.result?.agent!==kind||!Array.isArray(raw.result.models))return [];
 return raw.result.models.slice(0,100).flatMap(m=>{const id=safeId(m.id);if(!id)return [];return [{id,label:id,isDefault:m.isDefault===true,effort:safeEffort(m.defaultEffort),efforts:Array.isArray(m.efforts)?m.efforts.map(x=>safeEffort(x.value)).filter(Boolean):[]}];});
}
export async function modelCatalog(kind,{runner=runChild,signal=AbortSignal.timeout(12000)}={}){
 if(!['codex','claude'].includes(kind))return [];
 try{const executable=await executablePath('orca');const result=await runner(executable,['agent','models','--agent',kind,'--environment','local','--json'],'',homedir(),probeEnv(process.env),signal);return cleanCatalog(JSON.parse(result),kind);}catch{return [];}
}
export function catalogDefault(rows){const defaults=rows.filter(x=>x.isDefault);return defaults.length===1?defaults[0]:null;}
export function fillDefault(t,rows,source='catalog-default'){
 if(t.model)return t;const d=catalogDefault(rows);if(!d)return t;
 return {...t,model:d.id,reference:t.reference||d.id,effort:t.effort||d.effort,source};
}
export function parseLaunch(event,settings={}) {
 const agent=String(event?.agent??'').toLowerCase();
 const kind=agent==='codex'?'codex':agent==='claude'||agent==='claude-code'?'claude':null;
 if(!kind) return null;
 const command=String(event.command??'');
 if(command.length>6000||/[\r\n;|&<>`$]/.test(command)) return null;
 const parts=command.match(/"[^"]*"|'[^']*'|[^\s]+/g)?.map(s=>s.replace(/^(['"])(.*)\1$/,'$2'))??[];
 const name=basename(parts[0]??'').replace(/\.exe$/i,'');
 if(name!==kind) return null; // no wrappers or shell expressions
 if(parts.some(x=>x==='--resume'||x==='-r'||x==='resume'||x==='--continue'||x==='-c'&&kind==='claude'||x==='--remote'||x==='--cloud'||x==='--oss'||x==='--profile'||x==='-p'&&kind==='codex'||x.startsWith('--profile='))) return null;
 let model='',effort='';
 for(let i=1;i<parts.length;i++){
  const p=parts[i];
  if(p==='--model'||p==='-m') model=safeId(parts[++i]);
  else if(p.startsWith('--model=')) model=safeId(p.slice(8));
  else if(p==='--effort') effort=safeEffort(parts[++i]);
  else if(p.startsWith('--effort=')) effort=safeEffort(p.slice(9));
  else if(p==='-c'&&kind==='codex'){const v=parts[++i]??''; const m=v.match(/^model_reasoning_effort=['"]?([\w-]+)['"]?$/); if(m) effort=safeEffort(m[1]); else return null;}
 }
 const explicit=!!model;
 model||=safeId(settings[kind+'Model']);
 effort||=safeEffort(settings[kind+'Effort']);
 return {id:randomUUID(),kind,model,effort,reference:safeId(settings[kind+'Reference'])||model,source:explicit?'launch':'configured',workspaceId:event.workspaceId??null,terminalId:event.terminalId??null,createdAt:new Date().toISOString()};
}
export function manualTarget(kind,settings) {
 if(!['codex','claude'].includes(kind)) return null;
 const model=safeId(settings[kind+'Model']);
 return {id:randomUUID(),kind,model,effort:safeEffort(settings[kind+'Effort']),reference:safeId(settings[kind+'Reference'])||model,source:'manual',workspaceId:null,terminalId:null,createdAt:new Date().toISOString()};
}
// Orca's launch event may carry a legacy repoId::absolutePath, while
// workspace.list/readContext use identity IDs. Resolve exact matching local
// rows only; never assume a host based on a path or allow ambiguous rows.
export function localWorkspaceId(rows,id){
 if(typeof id!=='string'||process.platform==='win32')return null;
 const all=rows?.workspaces??[];
 let matches=all.filter(w=>w.id===id);
 if(!matches.length){const marker=id.indexOf('::');if(marker>0&&/^[0-9a-f-]{36}$/i.test(id.slice(0,marker))){const path=id.slice(marker+2);if(path.startsWith('/'))matches=all.filter(w=>w.path===path);}}
 if(matches.length!==1)return null;
 const row=matches[0];
 if(row.hostId!=='local'||/^(?:[/\\]{2}wsl[.$])/i.test(row.path??''))return null;
 return row.id;
}
export function isLocalWorkspace(rows,id){return localWorkspaceId(rows,id)!==null;}

export function scoreRound(a,expected,known) {
 const results=Array.isArray(a?.results)?a.results.slice(0,5).filter(x=>safeId(x.model)).map(x=>({model:x.model,score:Number.isFinite(x.score)?x.score:null,probability:Number.isFinite(x.probability)&&x.probability>=0&&x.probability<=1?x.probability:null})): [];
 const top=results[0], second=results[1], probability=Number.isFinite(a?.probability)&&a.probability>=0&&a.probability<=1?a.probability:null;
 const base={prediction:top?.model??'',probability,results,usedOutputs:a?.used_outputs??0,absoluteEvidence:false};
 if(!known.has(expected)) return {...base,status:'uncertain',reason:'expected_not_in_bank'};
 if(a?.decision!=='scored'||a.used_outputs!==3||a.probability_status!=='reference_calibrated'||!top||!second||probability===null||second.probability===null)
 return {...base,status:'uncertain',reason:'rank_unavailable'};
 // SDK 0.4.0 always marks the closed-set ranking insufficient for identity evidence.
 // Only its specifically calibrated-ranking disclaimer may coexist with a relative
 // reference badge. Any other/unknown insufficient evidence remains inconclusive.
 const calibratedDisclaimer=a.evidence?.insufficient===true&&a.evidence?.method==='reference-calibrated-ranking'&&a.probability_scope==='reference-closed-set';
 if(a.evidence?.insufficient!==false&&!calibratedDisclaimer)return {...base,status:'uncertain',reason:'upstream_insufficient'};
 const thresholdMet=top.model===expected?probability>.75:probability>=.8;
 if(!thresholdMet||probability-second.probability<.2)return {...base,status:'uncertain',reason:'relative_margin_low'};
 return {...base,status:top.model===expected?'match':'different',reason:top.model===expected?'reference_match':'reference_difference'};
}
export function validSessionSample(runtime,c,text){
 if(typeof text!=='string'||text.length>20000||!/^\s*\d[\d,\s，、;；]*$/.test(text))return false;
 const raw=text.match(/\d+/g)??[];
 return raw.length===c.expected_count&&raw.every(n=>Number(n)>=1&&Number(n)<=355)&&runtime.sdk.parseNumbers(text).length===c.expected_count;
}
export function scoreSessionSamples(runtime,target,challenges,replies){
 if(!Array.isArray(challenges)||challenges.length!==3||!Array.isArray(replies)||replies.length!==3)throw Error('invalid_round');
 const samples=challenges.map((c,i)=>{const text=replies[i];if(!validSessionSample(runtime,c,text))throw Error('invalid_sample_'+(i+1));return {text,expected_count:c.expected_count};});
 const result=scoreRound(runtime.detector.analyze(samples,{strict:true}),target.reference,runtime.known);
 // These are correlated responses in one existing context, not the independent
 // reference-bank protocol. Green here is only a relative match, never a calibrated
 // confidence in the current session; do not assign red based on correlated probes.
 return {...result,status:result.status==='match'?'match':'uncertain',reason:result.status==='match'?'session_reference_match':'session_context_uncontrolled',scope:'session-manual',usedOutputs:3,bankHash:runtime.bankHash,builtAt:runtime.builtAt,versions:VERSIONS};
}
// Different is deliberately only a single-round reference discrepancy; never "downgraded".
export async function loadRuntime(root=runtimePath()) {
 const sdkDir=join(root,'lmfpd-sdk'),cliDir=join(root,'lmfpd');
 const pkg=JSON.parse(await readFile(join(sdkDir,'package.json'),'utf8'));
 const cpkg=JSON.parse(await readFile(join(cliDir,'package.json'),'utf8'));
 if(pkg.version!==VERSIONS.sdk||cpkg.version!==VERSIONS.cli) throw Error('runtime_version');
 const data=join(cliDir,'data'), bankRaw=await readFile(join(data,'unified_bank.json')), binary=await readFile(join(data,'shared_detector.bin'));
 const sdk=await import(pathToFileURL(join(sdkDir,'index.js')).href);
 const detector=await sdk.loadDetector({source:data}); // local path only; never web proxy or online scoring.
 const known=new Set(JSON.parse(bankRaw).models.map(x=>x.id));
 const bankHash=createHash('sha256').update(bankRaw).update(binary).digest('hex');
 return {sdk,detector,known,bankHash,builtAt:detector.builtAt};
}
export function buildArgs(target,dir) {
 if(!safeId(target.model)) throw Error('model_missing');
 const effort=safeEffort(target.effort);
 if(target.kind==='codex'){
  const args=['exec','--json','--ephemeral','--skip-git-repo-check','--sandbox','read-only','--web-search','disabled','--no-read-memories','--no-subagents','--disable','hooks','--color','never','--cd',dir,'--model',target.model,'-c','approval_policy="never"','-c','mcp_servers={}','-c','project_doc_max_bytes=0','-c','model_instructions_file='+JSON.stringify(join(dir,'instructions.txt'))];
  if(effort) args.push('--effort',effort);
  return [...args,'-'];
 }
 if(target.kind==='claude'){
  const args=['--print','--output-format','json','--no-session-persistence','--strict-mcp-config','--mcp-config','{"mcpServers":{}}','--setting-sources','','--settings','{"disableAllHooks":true}','--tools','','--system-prompt','Follow the user prompt. Do not use tools.','--model',target.model];
  if(effort) args.push('--effort',effort);
  return args;
 }
 throw Error('unsupported_agent');
}
export function extractResponse(kind,stdout){
 if(kind==='claude'){
  const x=JSON.parse(stdout);if(x.type!=='result'||x.subtype!=='success'||x.is_error||typeof x.result!=='string'||x.num_turns!==1)throw Error('incomplete_reply');
  return x.result;
 }
 const events=stdout.trim().split('\n').map(x=>JSON.parse(x));let answer='',complete=false;
 for(const e of events){
  if(e.type==='turn.failed'||e.type==='error')throw Error('provider_error');
  if(e.type==='turn.completed')complete=true;
  if(e.type?.startsWith('item.')){
   const t=e.item?.type;if(t!=='agent_message'&&t!=='reasoning'&&t!=='plan')throw Error('tool_or_unknown_item');
   if(e.type==='item.completed'&&t==='agent_message')answer=e.item.text;
  }
 }
 if(!complete||typeof answer!=='string'||!answer)throw Error('incomplete_reply');return answer;
}
export async function runChild(executable,args,prompt,dir,env,signal){
 return new Promise((resolve,reject)=>{
  if(signal.aborted){reject(Error('cancelled'));return;}
  // Absolute explicit executables or literal names; no shell interpolation.
  if(executable.includes('\0')||(!isAbsolute(executable)&&!['orca','codex','claude'].includes(executable))){reject(Error('invalid_executable'));return;}
  const child=spawn(executable,args,{cwd:dir,env,stdio:['pipe','pipe','pipe'],shell:false,detached:process.platform!=='win32'});
  let out='',size=0,done=false,killTimer;
  const stop=()=>{if(killTimer)return;try{if(process.platform==='win32')child.kill();else process.kill(-child.pid,'SIGTERM');}catch{} killTimer=setTimeout(()=>{try{if(process.platform==='win32')child.kill('SIGKILL');else process.kill(-child.pid,'SIGKILL');}catch{}},1500);killTimer.unref?.();};
  const finish=(err,value)=>{if(done)return;done=true;signal.removeEventListener('abort',stop);clearTimeout(killTimer);err?reject(err):resolve(value);};
  signal.addEventListener('abort',stop,{once:true});if(signal.aborted)stop();child.stdout.setEncoding('utf8');child.stdout.on('data',d=>{size+=Buffer.byteLength(d);if(size>2_000_000){stop();return;}out+=d;});
  child.stderr.resume(); // never persist or display potentially sensitive diagnostics
  child.on('error',()=>finish(Error('spawn_failed')));child.on('close',code=>finish(signal.aborted?Error('cancelled'):code!==0||size>2_000_000?Error('provider_failed'):null,out));
  child.stdin.on('error',()=>{});child.stdin.end(prompt);
 });
}
export async function runFingerprint(target,{settings,env={},signal,progress=()=>{},runtimeLoader=loadRuntime,runner=runChild}){
 const runtime=await runtimeLoader();
 const challenges=runtime.sdk.generateChallenges(3);
 const executable=await executablePath(target.kind,settings[target.kind+'Path']);
 const output=await Promise.all(challenges.map(async(c)=>{
  const dir=await mkdtemp(join(tmpdir(),'orca-model-guard-'));
  try{
   await writeFile(join(dir,'instructions.txt'),'Follow the supplied prompt. Do not use tools.',{mode:0o600});
   const text=extractResponse(target.kind,await runner(executable,buildArgs(target,dir),c.prompt,dir,probeEnv(process.env,env),signal));
   // Strict exact length: no truncation, no reconstruction.
   if(runtime.sdk.parseNumbers(text).length!==c.expected_count)throw Error('invalid_count');
   return {sample:{text,expected_count:c.expected_count}};
  }catch(e){const code=['invalid_count','incomplete_reply','tool_or_unknown_item','provider_error','provider_failed','spawn_failed','invalid_executable','cancelled','model_missing'].includes(e?.message)?e.message:'sample_error';return {failure:code};}finally{await rm(dir,{recursive:true,force:true});progress();}
 }));
 if(signal.aborted)throw Error('cancelled');
 const valid=output.flatMap(x=>x.sample?[x.sample]:[]),a=valid.length===3?runtime.detector.analyze(valid,{strict:true}):null;
 const failureCounts={};for(const x of output){if(x.failure)failureCounts[x.failure]=(failureCounts[x.failure]||0)+1;}
 const result=valid.length<3?{status:'uncertain',reason:'incomplete_samples',prediction:'',probability:null,results:[]}:scoreRound(a,target.reference,runtime.known);
 return {...result,usedOutputs:valid.length,failureCounts,bankHash:runtime.bankHash,builtAt:runtime.builtAt,versions:VERSIONS};
}
