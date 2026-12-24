import {atom,Badge,Button,Heading,Input,plugin,read,Row,set,Stack,Text,type PanelContext} from 'orca';
const state=atom<any>({current:null,pending:[],running:null,history:[]});
const message=atom('');
const model=atom('');const reference=atom('');const effort=atom('');
const labels:Record<string,string>={pending:'待检测 / Awaiting choice',running:'检测中 / Checking',match:'参考匹配 / Match',different:'参考不符 / Difference',uncertain:'不确定 / Inconclusive',skipped:'已跳过 / Skipped',error:'未完成 / Incomplete'};
const tone=(s:string)=>s==='match'?'success':s==='different'?'danger':s==='running'?'accent':s==='uncertain'||s==='pending'||s==='error'?'warning':'neutral';
async function action(name:string,input:any={}){try{const r:any=await plugin.request(name,input);set(message,r?.message??'');set(state,await plugin.request('guard.get'));}catch{set(message,'操作未完成 / Action failed');}}
export function setup(ctx:PanelContext){ctx.subscriptions.push(plugin.on('guard.changed',(v:any)=>set(state,v)));void plugin.request('guard.get').then(v=>set(state,v)).catch(()=>set(message,'Worker unavailable'));}
export default function Panel(){const v=read(state),c=v.current,m=read(message);return <Stack gap="md">
 <Heading>Model Guard</Heading><Text muted size="xs">模型指纹 · 仅供参考 / Reference only. No session is blocked or modified.</Text>
 <Stack gap="xs"><Text muted size="xs">当前工作区 / Workspace</Text><Row><Badge tone={tone(c?.status)}>{labels[c?.status]??'未检测 / Untested'}</Badge></Row></Stack>
 {c&&<Stack gap="xs"><Text>{c.kind} · {c.model||'未指定 / Model unset'}</Text><Text muted size="xs">Expected bank ID: {c.reference||'—'} · Effort: {c.effort||'unknown'} · {c.source}</Text>
 {c.prediction&&<Text>候选 / Candidate: {c.prediction}</Text>}
 {typeof c.probability==='number'&&<Text>库内校准概率 / Closed-set: {(c.probability*100).toFixed(1)}%</Text>}
 {c.reason&&<Text muted size="xs">{c.reason}</Text>}
 {c.results?.map((r:any)=><Stack key={r.model} gap="xs"><Text size="xs">{r.model}</Text><Text muted size="xs">{r.probability==null?'—':(r.probability*100).toFixed(1)+'%'}</Text></Stack>)}</Stack>}
 {v.running&&<Row justify="between"><Text>{v.running.kind}: {v.running.progress}/3</Text><Button variant="ghost" onPress={()=>action('guard.cancel')}>取消 / Cancel</Button></Row>}
 {v.pending.map((p:any)=><Stack key={p.id} gap="xs"><Text>{p.kind} · {p.model||'Set model in settings'}</Text><Row gap="xs"><Button disabled={!!v.running||!p.model} onPress={()=>action('guard.run',{id:p.id})}>检测 / Run</Button><Button variant="ghost" onPress={()=>action('guard.skip',{id:p.id})}>跳过 / Skip</Button></Row></Stack>)}
 <Heading>手动复测 / Recheck</Heading><Text muted size="xs">Uses the model and executable in plugin settings, not an unobservable in-session model switch.</Text>
 <Input label="模型 ID / Model ID" value={read(model)} onChange={v=>set(model,v)} placeholder="Optional: use Settings default"/>
 <Input label="指纹库 ID / Reference ID" value={read(reference)} onChange={v=>set(reference,v)} placeholder="Optional: same as model ID"/>
 <Input label="推理档 / Effort" value={read(effort)} onChange={v=>set(effort,v)} placeholder="Optional"/>
 <Row gap="xs"><Button onPress={()=>action('guard.manual',{kind:'codex',model:read(model),reference:read(reference),effort:read(effort)})}>Codex</Button><Button onPress={()=>action('guard.manual',{kind:'claude',model:read(model),reference:read(reference),effort:read(effort)})}>Claude Code</Button></Row>
 {m&&<Text muted size="xs">{m}</Text>}
 <Stack gap="xs"><Heading>历史 / History</Heading><Row><Button variant="ghost" onPress={()=>action('guard.clear')}>清除 / Clear</Button></Row></Stack>
 {v.history.slice(0,10).map((h:any)=><Stack key={h.id} gap="xs"><Text size="xs">{h.model||h.kind}</Text><Row><Badge tone={tone(h.status)}>{labels[h.status]??h.status}</Badge></Row><Text muted size="xs">{new Date(h.finishedAt).toLocaleString()} · {h.prediction||'—'}</Text></Stack>)}
 <Text muted size="xs">三组独立样本，评分在本地完成。模型/账户/推理档及未来请求可能不同；不能证明身份或判断降智。</Text>
 </Stack>}
