import {atom,Badge,Button,Heading,Input,plugin,read,Row,Select,set,Stack,Text,type PanelContext} from 'orca';
const state=atom<any>({current:null,pending:[],running:null,history:[]});
const message=atom('');const model=atom('');const reference=atom('');const effort=atom('');
const agent=atom('codex');const catalog=atom<any>({rows:[],default:'',defaultSource:''});const loading=atom(false);const chosen=atom('');const source=atom('');let generation=0;
async function loadCatalog(kind:string){const g=++generation;set(agent,kind);set(loading,true);set(catalog,{rows:[],default:'',defaultSource:''});set(chosen,'');set(model,'');set(reference,'');set(effort,'');set(source,'');try{const r:any=await plugin.request('guard.catalog',{kind});if(g!==generation)return;set(catalog,r);set(chosen,r.default||'');set(model,r.default||'');set(source,r.defaultSource||'');set(effort,r.effort||r.rows?.find((x:any)=>x.id===r.default)?.effort||'');}catch{if(g===generation)set(message,'无法读取模型列表，请手动填写 / Enter model manually.');}finally{if(g===generation)set(loading,false);}}
const labels:Record<string,string>={pending:'待检测 / Awaiting choice',running:'检测中 / Checking',match:'参考匹配 / Match',different:'参考不符 / Difference',uncertain:'不确定 / Inconclusive',skipped:'已跳过 / Skipped',error:'未完成 / Incomplete'};
const reasons:Record<string,string>={model_missing:'未选模型，尚未发出检测请求 / No model selected',incomplete_samples:'有效样本不足 / Incomplete samples',expected_not_in_bank:'参考模型未收录 / Reference not in bank',insufficient_or_ambiguous:'样本证据不足或结果接近 / Ambiguous evidence',cancelled_or_timeout:'已取消或超时 / Cancelled or timed out',runtime_or_provider_unavailable:'检测运行环境或模型服务错误 / Runtime or provider unavailable'};
const sources:Record<string,string>={launch:'启动参数 / Launch',configured:'插件设置 / Settings','catalog-default':'Orca 默认（非当前会话） / Advertised default',manual:'手动选择 / Manual'};
const tone=(s:string)=>s==='match'?'success':s==='different'?'danger':s==='running'?'accent':s==='uncertain'||s==='pending'||s==='error'?'warning':'neutral';
async function action(name:string,input:any={}){try{const r:any=await plugin.request(name,input);set(message,r?.message??'');set(state,await plugin.request('guard.get'));}catch{set(message,'操作未完成 / Action failed');}}
export function setup(ctx:PanelContext){ctx.subscriptions.push(plugin.on('guard.changed',(v:any)=>set(state,v)));void plugin.request('guard.get').then(v=>set(state,v)).catch(()=>set(message,'Worker unavailable'));void loadCatalog('codex');}
export default function Panel(){const v=read(state),c=v.current,m=read(message),rows=read(catalog).rows;return <Stack gap="md">
 <Heading>Model Guard</Heading><Text muted size="xs">模型指纹 · 仅供参考 / Reference only. No session is blocked or modified.</Text>
 <Stack gap="xs"><Text muted size="xs">当前工作区 / Workspace</Text><Row><Badge tone={tone(c?.status)}>{labels[c?.status]??'未检测 / Untested'}</Badge></Row></Stack>
 {c&&<Stack gap="xs"><Text>{c.kind} · {c.model||'未指定 / Model unset'}</Text><Text muted size="xs">Expected bank ID: {c.reference||'—'} · Effort: {c.effort||'unknown'} · {sources[c.source]??c.source}</Text>
 {c.prediction&&<Text>候选 / Candidate: {c.prediction}</Text>}
 {typeof c.probability==='number'&&<Text>库内校准概率 / Closed-set: {(c.probability*100).toFixed(1)}%</Text>}
 {typeof c.usedOutputs==='number'&&<Text>有效样本 / Valid samples: {c.usedOutputs}/3</Text>}
 {c.reason&&<Text muted size="xs">{reasons[c.reason]??c.reason}</Text>}
 {c.failureCounts&&Object.entries(c.failureCounts).map(([code,count])=><Text key={code} muted size="xs">{({invalid_count:'数字数量不符 / Count mismatch',provider_failed:'模型调用失败 / Provider or CLI failed',spawn_failed:'CLI 无法启动 / CLI start failed',incomplete_reply:'回复未完成 / Incomplete reply',tool_or_unknown_item:'非纯文本回复 / Unexpected tool or item',sample_error:'样本异常 / Sample error'} as Record<string,string>)[code]??code}: {String(count)}</Text>)}
 {c.results?.map((r:any)=><Stack key={r.model} gap="xs"><Text size="xs">{r.model}</Text><Text muted size="xs">{r.probability==null?'—':(r.probability*100).toFixed(1)+'%'}</Text></Stack>)}</Stack>}
 {v.running&&<Row justify="between"><Text>{v.running.kind}: {v.running.progress}/3</Text><Button variant="ghost" onPress={()=>action('guard.cancel')}>取消 / Cancel</Button></Row>}
 {v.pending.map((p:any)=><Stack key={p.id} gap="xs"><Text>{p.kind} · {p.model||'请下方选择模型 / Select a model below'}</Text><Text muted size="xs">{sources[p.source]??p.source}</Text><Row gap="xs"><Button disabled={!!v.running||!p.model} onPress={()=>action('guard.run',{id:p.id})}>检测 / Run</Button><Button variant="ghost" onPress={()=>action('guard.skip',{id:p.id})}>跳过 / Skip</Button></Row></Stack>)}
 <Heading>手动复测 / Recheck</Heading><Text muted size="xs">请选择与当前会话相同的模型。默认项来自 Orca 模型目录，不代表当前 Chat 的实际模型。 / Select the session's model; the catalog default is not the active chat model.</Text>
 <Select label="工具 / Agent" value={read(agent)} options={[{value:'codex',label:'Codex'},{value:'claude',label:'Claude Code'}]} onChange={v=>void loadCatalog(v)}/>
 {read(loading)?<Text muted size="xs">读取模型列表… / Loading models…</Text>:<Select label="可用模型 / Models" value={rows.some((r:any)=>r.id===read(chosen))?read(chosen):'__custom'} options={[...rows.map((r:any)=>({value:r.id,label:r.id+(r.isDefault?' · 默认 / Default':'')})),{value:'__custom',label:'手动输入 / Custom'}]} onChange={v=>{set(chosen,v);set(source,'manual');set(model,v==='__custom'?'':v);set(effort,rows.find((r:any)=>r.id===v)?.effort||'');}}/>}
 <Input label="模型 ID / Model ID" value={read(model)} onChange={v=>{set(model,v);set(chosen,v);set(source,'manual');}} placeholder="请选择或填写模型 / Select a model"/>
 <Input label="指纹库 ID / Reference ID" value={read(reference)} onChange={v=>set(reference,v)} placeholder="默认与模型 ID 一致 / Same as model ID"/>
 <Input label="推理档 / Effort" value={read(effort)} onChange={v=>set(effort,v)} placeholder="可选 / Optional"/>
 <Button disabled={read(loading)||!read(model).trim()||!!v.running} onPress={()=>action('guard.manual',{kind:read(agent),model:read(model),reference:read(reference),effort:read(effort),modelSource:read(source)})}>准备检测 / Prepare check</Button>
 {m&&<Text muted size="xs">{m}</Text>}
 <Stack gap="xs"><Heading>历史 / History</Heading><Row><Button variant="ghost" onPress={()=>action('guard.clear')}>清除 / Clear</Button></Row>
 {v.history.slice(0,10).map((h:any)=><Stack key={h.id} gap="xs"><Text size="xs">{h.model||h.kind}</Text><Row><Badge tone={tone(h.status)}>{labels[h.status]??h.status}</Badge></Row><Text muted size="xs">{new Date(h.finishedAt).toLocaleString()} · {h.prediction||'—'}</Text></Stack>)}
 <Text muted size="xs">三组独立样本，评分在本地完成。模型/账户/推理档及未来请求可能不同；不能证明身份或判断降智。</Text>
 </Stack>
 </Stack>
}
