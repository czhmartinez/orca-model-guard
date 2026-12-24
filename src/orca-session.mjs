// Version-matched Orca CLI contract (1.4.320). No direct journal access,
// no session transcript scans and no terminal input injection.
import {createHash} from 'node:crypto';
import {executablePath,runChild,probeEnv,scoreSessionSamples,validSessionSample,safeId} from './core.mjs';
const ID=/^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$/;
const isId=x=>typeof x==='string'&&ID.test(x);
const workspaceId=x=>typeof x==='string'&&x.length<4096&&/^(?:identity:|folder:|id:)/.test(x)&&!/[\r\n\0]/.test(x);
const normalized=s=>typeof s==='string'?s.replace(/\r\n/g,'\n').trim():'';
export const shortSession=id=>createHash('sha256').update(id).digest('hex').slice(0,8);
export async function orcaCall(args,{signal=AbortSignal.timeout(15000),timeoutMs=15000}={}){
 const exe=await executablePath('orca');
 const deadline=AbortSignal.any([signal,AbortSignal.timeout(timeoutMs)]);
 // Never pass provider credentials, session-specific variables or a remote
 // Orca pairing code to the CLI. The explicit local host owns these operations.
 const env=probeEnv(process.env);for(const k of ['OPENAI_API_KEY','OPENAI_BASE_URL','ANTHROPIC_API_KEY','ANTHROPIC_AUTH_TOKEN','ANTHROPIC_BASE_URL','CODEX_HOME','CLAUDE_CONFIG_DIR'])delete env[k];
 const raw=await runChild(exe,[...args,'--environment','local','--json'],'',process.env.HOME||'/',env,deadline);
 const response=JSON.parse(raw);
 if(response?.ok!==true||!response.result||typeof response.result!=='object')throw Error('orca_call_failed');
 return response.result;
}
export async function listNativeChats(workspace,{call=orcaCall,signal}={}){
 if(!workspaceId(workspace))return [];
 const r=await call(['agent','list','--worktree',workspace],{signal});
 if(r.truncated===true||!Array.isArray(r.agents))throw Error('ambiguous_workspace');
 const rows=r.agents.filter(x=>x.kind==='chat'&&x.hostId==='local'&&isId(x.orcaSessionId)&&typeof x.worktreeId==='string'&&safeId(x.agent));
 const counts=new Map();for(const x of rows)counts.set(x.orcaSessionId,(counts.get(x.orcaSessionId)||0)+1);
 return rows.filter(x=>counts.get(x.orcaSessionId)===1).map(x=>({id:x.orcaSessionId,worktreeId:x.worktreeId,agent:x.agent,state:x.state,title:String(x.title||x.agent).replace(/[\x00-\x1f\x7f]/g,' ').slice(0,96),tag:shortSession(x.orcaSessionId)}));
}
export async function assertIdle(session,{call=orcaCall,signal}={}){
 if(!isId(session?.id))throw Error('invalid_session');
 const r=await call(['agent','show','orca_session_id:'+session.id],{signal});
 if(r.orcaSessionId!==session.id||r.kind!=='chat'||!Array.isArray(r.places)||r.places.length!==1)throw Error('session_changed');
 const p=r.places[0];
 if(p.orcaSessionId!==session.id||p.kind!=='chat'||p.hostId!=='local'||p.worktreeId!==session.worktreeId||p.agent!==session.agent)throw Error('session_changed');
 if(p.state!=='done')throw Error('session_busy');
}
export function boundReply(result,session,prompt){
 if(result?.orcaSessionId!==session.id||result.kind!=='chat'||result.source!=='chat'||result.agent!==session.agent||result.state!=='done'||!Array.isArray(result.entries)||result.entries.length!==2)throw Error('reply_unproven');
 const [u,a]=result.entries;
 // A prior or later user turn, shortened text, tool use or more than one reply
 // invalidates the sample. "limited" may simply mean older history omitted.
 if(u.kind!=='message'||u.role!=='user'||u.shortened===true||u.tools?.length||normalized(u.text)!==normalized(prompt)||
    a.kind!=='message'||a.role!=='assistant'||a.shortened===true||a.tools?.length||typeof a.text!=='string')throw Error('reply_unproven');
 return a.text;
}
export async function sampleNativeChat({session,target,runtime,challenges,signal,timeoutSeconds=100,call=orcaCall,progress=()=>{}}){
 if(!isId(session?.id)||!Array.isArray(challenges)||challenges.length!==3)throw Error('invalid_round');
 const address='orca_session_id:'+session.id,replies=[];let originalEpoch=null,originalChat=null,submitted=0,attempted=0;
 const abort=()=>{if(signal?.aborted)throw Error('cancelled');};
 try{
  for(const challenge of challenges){
   abort();await assertIdle(session,{call,signal});abort();
   // The explicit user action authorizes exactly these three synthetic prompts.
   // Never steer, retry a send, launch a different session, or send on a remote host.
   let sent;attempted++;
   try{sent=await call(['agent','send',address,'--text',challenge.prompt],{signal,timeoutMs:20000});}catch{throw Error('send_unproven');}
   const receipt=sent?.receipt;
   submitted++; // Any accepted/ambiguous admission is treated as possibly submitted.
   if(sent.status!=='accepted'||receipt?.orcaSessionId!==session.id||!isId(receipt.requestId)||receipt.kind!=='chat'||!receipt.chat||typeof receipt.chat.sessionId!=='string'||typeof receipt.chat.epoch!=='string')throw Error('send_unproven');
   if(receipt.delivery!=='admitted_submitted')throw Error('message_queued');
   if(originalEpoch!==null&&(receipt.chat.epoch!==originalEpoch||receipt.chat.sessionId!==originalChat))throw Error('session_changed_after_send');
   originalEpoch=receipt.chat.epoch;originalChat=receipt.chat.sessionId;abort();
   let waited;try{waited=await call(['agent','wait',receipt.requestId,'--timeout',String(timeoutSeconds)],{signal,timeoutMs:(timeoutSeconds+12)*1000});}catch{throw Error('wait_unproven');}
   if(waited.requestId!==receipt.requestId||waited.orcaSessionId!==session.id||waited.status!=='done'||waited.outcome!=='success'||waited.turn!=='own')throw Error('wait_unproven');
   abort();
   const read=await call(['agent','read',address,'--limit','2'],{signal,timeoutMs:15000});
   const reply=boundReply(read,session,challenge.prompt);
   if(!validSessionSample(runtime,challenge,reply))throw Error('invalid_sample');
   replies.push(reply);progress(replies.length);
  }
  const result=scoreSessionSamples(runtime,target,challenges,replies);
  return {...result,scope:'session-auto',sessionTag:session.tag||shortSession(session.id),submitted,attempted};
 }catch(e){
  const known=['invalid_session','session_changed','session_busy','send_unproven','message_queued','session_changed_after_send','wait_unproven','reply_unproven','invalid_sample','cancelled'];
  return {status:'uncertain',reason:signal?.aborted?'session_auto_stopped':known.includes(e?.message)?e.message:'session_auto_unavailable',scope:'session-auto',sessionTag:session.tag||shortSession(session.id),usedOutputs:replies.length,submitted,attempted,absoluteEvidence:false};
 }
}
