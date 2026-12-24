import test from 'node:test';import assert from 'node:assert/strict';import activate,{deactivate} from '../src/worker.mjs';
const wait=()=>new Promise(r=>setTimeout(r,20));
test('launch offers opt-in, fail-open, skip makes no model request and no secrets stored',async()=>{
 const handlers={},hooks={},events={},command={},saved=[],updates=[];
 const ctx={settings:{get:async()=>({promptOnLaunch:true})},storage:{get:async()=>[],set:async(k,v)=>saved.push([k,v]),delete:async()=>{}},
 host:{call:async(n,p)=>n==='workspace.list'?{workspaces:[{id:'w',hostId:'local',path:'/tmp/w'}]}:(updates.push(p),{ok:true})},
 panels:{handle:(n,h)=>handlers[n]=h,post:()=>{}},hooks:{on:(n,h)=>hooks[n]=h},events:{on:(n,h)=>events[n]=h},commands:{register:(n,h)=>command[n]=h}};
 activate(ctx);events['workspace.changed']({context:{workspaceId:'w'}});
 const e={agent:'codex',workspaceId:'w',workspaceKind:'folder',terminalId:'t',command:'codex --model gpt-6.2-sol',env:{OPENAI_API_KEY:'should-not-persist',ORCA_PANE_KEY:'private'}};
 assert.equal(hooks['agent.launch.before'](e,x=>x),e);
 await wait();
 const v=handlers['guard.get'](); if(process.platform==='win32'){assert.equal(v.pending.length,0);deactivate();return;}
 assert.equal(v.pending.length,1);assert.equal(v.current.status,'pending');assert.equal(v.running,null);assert.equal(saved.length,0);
 await handlers['guard.skip']({id:v.pending[0].id});await wait();assert.equal(handlers['guard.get']().history[0].status,'skipped');assert(!JSON.stringify(saved).includes('should-not-persist'));assert(updates.some(u=>u?.id==='run'&&u.visible));deactivate();
});
