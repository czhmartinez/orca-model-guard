import {atom,Badge,Button,Card,Checkbox,Heading,Input,plugin,Progress,read,Row,Select,Separator,set,Stack,Text,Textarea,type PanelContext} from 'orca';
const state=atom<any>({current:null,pending:[],running:null,history:[]});
const language=atom('zh');const mode=atom('session');const advanced=atom(false);const details=atom(false);const showHistory=atom(false);
const sessionMode=atom('auto');const sessionRows=atom<any[]>([]);const selectedSession=atom('');const sessionLoading=atom(false);const autoConsent=atom(false);let sessionGeneration=0;
const message=atom('');const model=atom('');const reference=atom('');const effort=atom('');
const agent=atom('codex');const catalog=atom<any>({rows:[],default:'',defaultSource:''});const loading=atom(false);const chosen=atom('');const source=atom('');
const round=atom<any>(null);const step=atom(0);const replies=atom<string[]>(['','','']);const agreed=atom(false);let generation=0;
const tr=(zh:string,en:string)=>read(language)==='zh'?zh:en;
const pct=(p:number)=>Number.isFinite(p)?(p*100).toFixed(1)+'%':'—';
const tone=(s:string)=>s==='match'?'success':s==='different'?'danger':s==='running'?'accent':s==='uncertain'||s==='pending'||s==='error'?'warning':'neutral';
const label=(status:string)=>({pending:tr('待检测','Ready'),running:tr('检测中','Checking'),match:tr('参考匹配','Reference match'),different:tr('参考不符','Reference differs'),uncertain:tr('仅供参考','Inconclusive'),skipped:tr('已跳过','Skipped'),error:tr('检测未完成','Incomplete')}[status]??tr('未检测','Untested'));
const scope=(s:string)=>s==='session-auto'?tr('会话内样本 · 自动绑定','In-session · bound automatically'):s==='session-manual'?tr('会话内样本 · 用户提交','In-session · user supplied'):tr('独立探针 · 新会话','Independent · fresh calls');
const explanation=(c:any)=>{switch(c?.reason){
 case 'session_reference_match':return tr('预期模型排名第一且相对概率超过75%。同会话样本受上下文影响，未经该条件校准；不证明身份。','Expected model ranks first above 75%. Same-context samples are not calibrated for this setting; no identity proof.');
 case 'session_context_uncontrolled':return tr('真实会话中的连续样本受上下文影响，参考库并未针对这种条件校准。','Replies in one context are correlated; the bank is not calibrated for this setting.');
 case 'reference_match':return tr('预期模型排名第一且相对概率超过75%。不能证明模型身份，也不能外推到当前工作会话。','Strong reference similarity, not proof of identity or of your working session.');
 case 'reference_difference':return tr('最相似候选与预期不同。不能据此确定模型替换或能力下降。','The top reference differs; this does not prove substitution or quality loss.');
 case 'insufficient_or_ambiguous':return tr('旧版判定规则留下的结果，使用新版重新检测即可区分相似度与身份不确定性。','Legacy result; recheck to separate similarity from identity uncertainty.');
 case 'model_missing':return tr('未选择模型，未发送请求。','No model selected; no request sent.');
 case 'expected_not_in_bank':return tr('参考库未收录这个模型。','Expected model is not in the bank.');
 case 'rank_unavailable':return tr('上游未返回完整、已校准的排名。','No complete calibrated ranking.');
 case 'upstream_insufficient':return tr('上游检测器证据不足。','The detector reports insufficient evidence.');
 case 'relative_margin_low':return tr('候选相似度或领先幅度不足。','Similarity or lead margin is too low.');
 case 'incomplete_samples':return tr('有效样本不足。','Incomplete samples.');
 case 'session_busy':return tr('目标会话仍在工作，未继续发送。','Target chat is busy; stopped sending.');
 case 'message_queued':return tr('检测消息可能已排队；未继续发题。请查看目标会话。','A probe may have queued; no more sent. Inspect the target chat.');
 case 'send_unproven':case 'wait_unproven':case 'reply_unproven':case 'session_changed_after_send':case 'session_changed':return tr('无法唯一确认本轮请求与回复，已停止；最后一条可能已经发送，不会自动重发。','Could not uniquely bind the turn/reply; last probe may have been sent, no retry.');
 case 'invalid_sample':return tr('回复不符合完整纯数字格式，停止后续采样。','Invalid numeric reply; remaining probes stopped.');
 case 'session_auto_stopped':return tr('已停止发送新题目；已发送消息不会被撤回。','Stopped future probes; sent messages are not recalled.');
 case 'cancelled_or_timeout':return tr('检测已取消或超时。','Cancelled or timed out.');
 default:return c?.reason?tr('检测未完成，请复测。','Check incomplete; try again.'):'';
}};
async function loadCatalog(kind:string){const g=++generation;set(agent,kind);set(loading,true);set(catalog,{rows:[],default:'',defaultSource:''});set(chosen,'');set(model,'');set(reference,'');set(effort,'');set(source,'');try{const r:any=await plugin.request('guard.catalog',{kind});if(g!==generation)return;set(catalog,r);set(chosen,r.default||'');set(model,r.default||'');set(source,r.defaultSource||'');set(effort,r.effort||r.rows?.find((x:any)=>x.id===r.default)?.effort||'');}catch{if(g===generation)set(message,tr('无法读取模型列表，请手动填写。','Enter the model manually.'));}finally{if(g===generation)set(loading,false);}}
const target=()=>({kind:read(agent),model:read(model),reference:read(reference),effort:read(effort),modelSource:read(source)});
async function action(name:string,input:any={}){try{const r:any=await plugin.request(name,input);set(message,r?.ok===false?r.message??tr('操作未完成','Action failed'):'');set(state,await plugin.request('guard.get'));return r;}catch{set(message,tr('操作未完成','Action failed'));return null;}}
async function chooseSession(id:string){set(selectedSession,id);set(autoConsent,false);const row=read(sessionRows).find(x=>x.id===id);if(row&&row.agent!==read(agent)){if(['codex','claude'].includes(row.agent))await loadCatalog(row.agent);else{generation++;set(agent,row.agent);set(loading,false);set(catalog,{rows:[],default:'',defaultSource:''});set(chosen,'');set(model,'');set(reference,'');set(effort,'');set(source,'');}}}
async function refreshSessions(){const g=++sessionGeneration;set(sessionLoading,true);set(selectedSession,'');set(autoConsent,false);set(sessionRows,[]);try{const r:any=await action('guard.session.list');if(g!==sessionGeneration)return;if(r?.ok){set(sessionRows,r.rows||[]);const idle=r.rows?.filter((x:any)=>x.state==='done')||[];if(idle.length===1)await chooseSession(idle[0].id);}}finally{if(g===sessionGeneration)set(sessionLoading,false);}}
async function startAuto(){const r=await action('guard.session.auto',{...target(),sessionId:read(selectedSession),confirm:read(autoConsent)});if(r?.ok){set(autoConsent,false);set(sessionRows,[]);set(selectedSession,'');set(message,tr('正在向选定会话采样，请暂时不要在该 Chat 输入或切换模型。','Sampling selected chat; avoid sending messages or switching models until complete.'));}}
async function prepare(){const r=await action('guard.manual',target());if(r?.ok)set(mode,'independent');}
async function startSession(){const r=await action('guard.session.start',target());if(r?.ok){set(round,r);set(step,0);set(replies,['','','']);set(agreed,false);}}
async function copyPrompt(){const r=read(round),i=read(step);if(!r)return;const result=await action('guard.session.copy',{id:r.id,index:i});if(result?.ok)set(message,tr('题目已复制，请粘贴到同一个工作会话。','Prompt copied. Paste into the same working session.'));}
async function cancelSession(){await action('guard.session.cancel');set(round,null);set(replies,['','','']);set(step,0);set(agreed,false);}
async function finishSession(){const r=read(round);if(!r)return;const result=await action('guard.session.finish',{id:r.id,replies:read(replies)});if(result?.ok){set(round,null);set(replies,['','','']);set(step,0);set(agreed,false);set(message,tr('已在本机完成会话样本评分。','In-session samples scored locally.'));}else if(/^invalid_sample_[123]$/.test(result?.message??'')){const i=Number(result.message.slice(-1))-1;set(step,i);set(message,tr('第 '+(i+1)+' 组不是完整纯数字回复，请重新复制。','Sample '+(i+1)+' must be a complete numeric reply.'));}}
export function setup(ctx:PanelContext){ctx.subscriptions.push(plugin.on('guard.changed',(v:any)=>set(state,v)));void plugin.request('guard.get').then(v=>set(state,v)).catch(()=>set(message,tr('检测服务不可用','Worker unavailable')));void loadCatalog('codex');}
export default function Panel(){const v=read(state),c=v.current,m=read(message),rows=read(catalog).rows,r=read(round),i=read(step),samples=read(replies);const primary=read(mode)==='session',auto=primary&&read(sessionMode)==='auto',selected=read(sessionRows).find(x=>x.id===read(selectedSession));
 return <Stack gap="md">
  <Row justify="between" align="center"><Heading>Model Guard</Heading><Button size="sm" variant="ghost" onPress={()=>set(language,read(language)==='zh'?'en':'zh')}>{tr('EN','中文')}</Button></Row>
  <Card>
   <Stack gap="sm">
    <Row justify="between" align="center"><Text muted size="xs">{tr('最近一次检测','LAST CHECK')}</Text><Badge tone={tone(c?.status)}>{label(c?.status)}</Badge></Row>
    {c?<Stack gap="xs">
     <Text weight="medium" size="xs" muted>{scope(c.scope)}</Text>
     <Text weight="semibold">{c.prediction||c.model||tr('未指定','Model unset')}</Text>
     {typeof c.probability==='number'&&<><Heading level={2}>{pct(c.probability)}</Heading><Progress label={tr('参考库闭集相对概率','Closed-set reference probability')} value={Math.round(c.probability*100)}/></>}
     <Text muted size="xs">{tr('预期','Expected')} {c.model||'—'} {c.effort?'· '+c.effort:''}{typeof c.usedOutputs==='number'?' · '+c.usedOutputs+'/3':''}</Text>
     <Text muted size="xs">{explanation(c)}</Text>{c.sessionTag&&<Text muted size="xs">{tr('会话绑定','Session binding')} · {c.sessionTag}{typeof c.submitted==='number'?' · '+tr('已提交','Submitted')+' '+c.submitted+'/3':''}</Text>}
     {c.results?.length>0&&<Button size="sm" variant="ghost" onPress={()=>set(details,!read(details))}>{read(details)?tr('收起排名','Hide ranking'):tr('查看完整排名','View ranking')}</Button>}
     {read(details)&&c.results?.map((a:any)=><Stack key={a.model} gap="xs"><Row justify="between"><Text size="xs">{a.model}</Text><Text size="xs" weight="medium">{a.probability===null?'—':pct(a.probability)}</Text></Row>{a.probability!==null&&<Progress label={a.model} labelHidden value={Math.round(a.probability*100)}/>}</Stack>)}
     {c.failureCounts&&Object.entries(c.failureCounts).map(([code,count])=><Text key={code} muted size="xs">{({invalid_count:tr('数字数量不符','Count mismatch'),provider_failed:tr('模型调用失败','Provider failed'),spawn_failed:tr('CLI 启动失败','CLI start failed'),incomplete_reply:tr('回复未完成','Incomplete reply')} as Record<string,string>)[code]??code}: {String(count)}</Text>)}
    </Stack>:<Text muted size="sm">{tr('尚未检测。选择下方方式开始。','No check yet. Choose a method below.')}</Text>}
   </Stack>
  </Card>
  {v.running&&<Card><Stack gap="xs"><Text weight="medium">{v.running.scope==='session-auto'?tr('会话自动采样中','Bound chat sampling'):tr('独立探针运行中','Independent check running')} · {v.running.progress}/3</Text><Progress label={tr('进度','Progress')} labelHidden value={v.running.progress*100/3}/>{v.running.scope==='session-auto'&&<Text muted size="xs">{tr('停止仅阻止后续题目，不撤回已发送消息。','Stop prevents subsequent probes; sent messages remain.')}</Text>}<Button variant="ghost" size="sm" onPress={()=>action('guard.cancel')}>{tr('停止','Stop')}</Button></Stack></Card>}
  {v.pending.map((p:any)=><Card key={p.id} title={tr('已准备检测','Check ready')} description={tr('独立探针','Independent')+' · '+(p.model||tr('请选择模型','Select model'))}><Row gap="sm" wrap><Button disabled={!!v.running||!p.model} onPress={()=>action('guard.run',{id:p.id})}>{tr('检测','Run')}</Button><Button variant="ghost" onPress={()=>action('guard.skip',{id:p.id})}>{tr('跳过','Skip')}</Button></Row></Card>)}
  <Stack gap="xs"><Row gap="sm" wrap><Button variant={primary?'solid':'ghost'} onPress={()=>set(mode,'session')}>{tr('会话采样','Session sample')}</Button><Button variant={!primary?'solid':'ghost'} onPress={()=>set(mode,'independent')}>{tr('独立检测','Independent')}</Button></Row>
   <Text muted size="xs">{primary?tr('从正在使用的会话取样，更直接；会增加 3 条检测消息，结果仍只供参考。','Sample your working chat directly. Adds three probe messages; advisory only.'):tr('并行开启三个独立请求，验证该 CLI 路由的行为，不验证工作会话。','Three independent calls check the CLI route, not your working chat.')}</Text>{primary&&<Row gap="sm" wrap><Button size="sm" variant={auto?'solid':'ghost'} onPress={()=>set(sessionMode,'auto')} disabled={!!r||!!v.running}>{tr('自动采样','Automatic')}</Button><Button size="sm" variant={!auto?'solid':'ghost'} onPress={()=>set(sessionMode,'manual')} disabled={!!r||!!v.running}>{tr('手动采样','Manual')}</Button></Row>}</Stack>
  {r&&primary?<Card title={tr('会话内采样','In-session sampling')} description={r.model}>
   <Stack gap="sm">
    <Row justify="between" align="center"><Badge tone="accent">{tr('样本','Sample')} {i+1}/3</Badge><Button size="sm" variant="ghost" onPress={cancelSession}>{tr('取消','Cancel')}</Button></Row>
    <Progress label={tr('采样进度','Sample progress')} labelHidden value={samples.filter(Boolean).length*100/3}/>
    <Text size="xs" muted>{tr('复制题目，发到你要验证的同一会话。只将该次原始数字回复粘贴回来。','Copy the prompt into the exact chat; paste only its raw numeric reply back.')}</Text>
    <Button onPress={copyPrompt}>{tr('复制第 '+(i+1)+' 题','Copy prompt '+(i+1))}</Button>
    <Textarea label={tr('题目（也可手动复制）','Prompt (manual copy)')} rows={2} value={r.challenges[i].prompt}/>
    <Textarea label={tr('数字回复 · 预期 '+r.challenges[i].expected_count+' 个','Numeric reply · '+r.challenges[i].expected_count+' expected')} rows={4} maxLength={20000} value={samples[i]} onChange={v=>{const a=[...read(replies)];a[i]=v;set(replies,a);}}/>
    <Row gap="sm" wrap><Button size="sm" variant="ghost" disabled={i===0} onPress={()=>set(step,i-1)}>{tr('上一组','Previous')}</Button>{i<2&&<Button size="sm" disabled={!samples[i].trim()} onPress={()=>set(step,i+1)}>{tr('下一组','Next')}</Button>}</Row>
    {i===2&&<Stack gap="xs"><Checkbox label={tr('三组回复均来自同一目标会话','All three replies are from the same target chat')} checked={read(agreed)} onChange={v=>set(agreed,v)}/><Button disabled={!samples.every(x=>x.trim())||!read(agreed)} onPress={finishSession}>{tr('本地评分','Score locally')}</Button></Stack>}
   </Stack>
  </Card>:<Card title={tr('检测对象','Target')}>
   <Stack gap="sm">
    {auto?<Stack gap="xs"><Button size="sm" onPress={refreshSessions} disabled={read(sessionLoading)||!!v.running}>{read(sessionLoading)?tr('正在读取会话…','Loading chats…'):tr('选择 / 刷新当前工作区会话','Select / refresh chats')}</Button>{read(sessionRows).length>0?<Select label={tr('目标会话','Target chat')} value={read(selectedSession)||'__choose'} options={[{value:'__choose',label:tr('请选择','Choose')},...read(sessionRows).map((q:any)=>({value:q.id,label:q.title+' · '+q.agent+' · '+(q.state==='done'?tr('空闲','Idle'):tr('忙碌','Busy'))+' · '+q.tag,disabled:q.state!=='done'}))]} onChange={v=>void chooseSession(v)}/>:<Text muted size="xs">{tr('自动模式只适用于当前工作区的本机 Orca 原生 Chat，终端与远程会话使用手动模式。','Automatic mode is for local native Orca chats in the current workspace. Use manual mode for terminals and remote sessions.')}</Text>}{selected&&<Text muted size="xs">{tr('已指定','Selected')}: {selected.agent} · {selected.tag}</Text>}</Stack>:<Select label={tr('工具','Agent')} value={read(agent)} options={[{value:'codex',label:'Codex'},{value:'claude',label:'Claude Code'}]} onChange={v=>void loadCatalog(v)}/>}
    {read(loading)?<Text muted size="xs">{tr('读取模型列表…','Loading models…')}</Text>:<Select label={tr('预期模型','Expected model')} value={rows.some((r:any)=>r.id===read(chosen))?read(chosen):'__custom'} options={[...rows.map((r:any)=>({value:r.id,label:r.id+(r.isDefault?tr(' · 默认',' · Default'):'')})),{value:'__custom',label:tr('手动输入','Custom')}]} onChange={v=>{set(chosen,v);set(source,'manual');set(model,v==='__custom'?'':v);set(effort,rows.find((r:any)=>r.id===v)?.effort||'');}}/>}
    {(!rows.some((r:any)=>r.id===read(chosen))||read(advanced))&&<Input label={tr('模型 ID','Model ID')} value={read(model)} onChange={v=>{set(model,v);set(chosen,v);set(source,'manual');}}/>}
    <Text muted size="xs">{read(source)==='catalog-default'?tr('已预填 Orca 默认值，请核对当前会话。','Catalog default; verify your actual chat.'):tr('请选择与目标会话一致的模型。','Choose the model used in the target chat.')}</Text>
    <Button variant="ghost" size="sm" onPress={()=>set(advanced,!read(advanced))}>{read(advanced)?tr('收起高级设置','Hide advanced'):tr('高级设置','Advanced')}</Button>
    {read(advanced)&&<Stack gap="xs"><Input label={tr('参考库 ID（可选）','Reference ID (optional)')} value={read(reference)} onChange={v=>set(reference,v)}/><Input label={tr('推理档','Effort')} value={read(effort)} onChange={v=>set(effort,v)}/></Stack>}
    {auto&&<Checkbox label={tr('同意在选定会话内自动发送 3 条检测消息并读取对应回复；检测期间不输入其他消息。','Allow three prompts and their replies in the selected chat; avoid other messages during sampling.')} checked={read(autoConsent)} onChange={v=>set(autoConsent,v)}/>}<Button disabled={read(loading)||!read(model).trim()||!!v.running||!!r||(auto&&(!selected||selected.state!=='done'||!read(autoConsent)))} onPress={auto?startAuto:primary?startSession:prepare}>{auto?tr('开始自动会话采样','Start automatic chat sampling'):primary?tr('生成会话采样题','Generate session probes'):tr('准备独立检测','Prepare independent check')}</Button>
   </Stack>
  </Card>}
  {m&&<Text muted size="xs">{m}</Text>}
  <Separator/>
  <Row justify="between" align="center"><Button size="sm" variant="ghost" onPress={()=>set(showHistory,!read(showHistory))}>{tr('检测历史','History')} · {v.history.length}</Button><Text muted size="xs">{tr('本地保存','Local storage')}</Text></Row>
  {read(showHistory)&&<Stack gap="xs">{v.history.slice(0,10).map((h:any)=><Card key={h.id}><Stack gap="xs"><Row justify="between"><Text weight="medium" size="xs">{h.model||h.kind}</Text><Badge tone={tone(h.status)}>{label(h.status)}</Badge></Row><Text muted size="xs">{scope(h.scope)} · {new Date(h.finishedAt).toLocaleString()}</Text>{h.prediction&&<Text size="xs">{h.prediction} · {pct(h.probability)}</Text>}</Stack></Card>)}<Button variant="ghost" size="sm" onPress={()=>action('guard.clear')}>{tr('清空历史','Clear history')}</Button></Stack>}
  <Text muted size="xs">{tr('行为指纹 ≠ 模型身份证明。评分在本机完成，原始数字不保存。','Behavioral fingerprints are not identity proof. Local scoring; raw digits are not saved.')}</Text>
 </Stack>;
}
