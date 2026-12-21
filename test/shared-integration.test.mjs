import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { engine } from '../lib/engine.mjs';
import { Context, digest } from '../lib/core.mjs';
import { bundle } from '../lib/evidence.mjs';
import { configure } from '../lib/setup.mjs';
import { elfFixture } from './artifact-fixtures.mjs';
import { orderedSdkDelivery } from './sdk-message-order.mjs';

const root=fileURLToPath(new URL('../',import.meta.url)),testRoot=join(root,'test');
async function fixture(t){const folder=await mkdtemp(join(testRoot,'shared-integration-'));t.after(async()=>{const selected=resolve(folder);assert.ok(selected.startsWith(resolve(testRoot)+sep+'shared-integration-'));await rm(selected,{recursive:true,force:true});});return folder;}
async function sample(t){const folder=await fixture(t),js=join(folder,'javascript');await mkdir(js);await writeFile(join(js,'entry.js'),'import { twice } from "./math.js"; export const answer=twice(7);');await writeFile(join(js,'math.js'),'export function twice(value){return value*2;}');const native=join(folder,'fixture.elf'),bytes=Buffer.alloc(768);elfFixture().copy(bytes);bytes.writeBigUInt64LE(320n,40);bytes.writeUInt16LE(3,60);bytes.writeUInt16LE(1,62);const names=Buffer.from('\0.shstrtab\0.data\0');names.copy(bytes,512);bytes.writeUInt32LE(1,384);bytes.writeUInt32LE(3,388);bytes.writeBigUInt64LE(512n,408);bytes.writeBigUInt64LE(BigInt(names.length),416);bytes.writeBigUInt64LE(1n,432);bytes.writeUInt32LE(11,448);bytes.writeUInt32LE(1,452);bytes.writeBigUInt64LE(256n,472);bytes.writeBigUInt64LE(32n,480);bytes.writeBigUInt64LE(1n,496);await writeFile(native,bytes);return {folder,js,native};}
const question={question:'Synthetic unresolved behavior',severity:'high',domain:'behavior',required_authority:'controlled-replay',required_confidence:'observed',required_environment:null,recommended_probes:[],relationships:[]};

test('shared analysis views preserve actual JavaScript module inventory and native selection coverage',async t=>{const x=await sample(t),ctx=await engine();const javascript=await ctx.call('analyze_javascript_application',{input_path:x.js}),native=await ctx.call('inspect_binary_layout',{path:x.native});const summary=(await ctx.call('inspect_analysis_view',{source:{kind:'retained-evidence',evidence_id:javascript.evidence_id},view:{kind:'summary'}})).normalized_result;assert.equal(summary.parent_evidence_id,javascript.evidence_id);assert.equal(summary.summary.statistics.parsed_javascript_files,2);const modules=(await ctx.call('inspect_analysis_view',{source:{kind:'retained-evidence',evidence_id:javascript.evidence_id},view:{kind:'page',collection:'modules',offset:0,limit:1}})).normalized_result;assert.equal(modules.items.length,1,'An actual two-module analysis must not project an empty module collection');assert.equal(modules.coverage.total,javascript.normalized_result.statistics.modules);assert.equal(modules.coverage.next_offset,1);const item=(await ctx.call('inspect_analysis_view',{source:{kind:'retained-evidence',evidence_id:native.evidence_id},view:{kind:'item',collection:'sections',selector:{index:2}}})).normalized_result;assert.deepEqual(item.item.name,native.normalized_result.sections[2].name);assert.equal(item.coverage.next_offset,null,'An exact item selection is exhausted, rather than paginated from zero');});

test('inline views reject source records altered beneath their retained content identifier',async t=>{const x=await sample(t),ctx=await engine(),e=await ctx.call('inspect_binary_layout',{path:x.native}),altered=structuredClone(e);altered.normalized_result.artifact.bytes+=1;await assert.rejects(()=>ctx.call('inspect_analysis_view',{source:{kind:'inline',evidence:altered},view:{kind:'summary'}}),/digest|identifier|content/i);assert.equal(ctx.ledger.get(e.evidence_id).normalized_result.artifact.bytes,e.normalized_result.artifact.bytes);});

test('failed analysis cannot pollute retained evidence, and a later valid bundle import remains atomic',async t=>{const x=await sample(t),source=await engine(),dest=await engine();const receipt=await source.call('inspect_binary_layout',{path:x.native});const existing=await dest.call('analyze_javascript_application',{input_path:x.js}),before=[...dest.ledger.keys()];dest.handlers.inspect_binary_layout=async(args,ctx)=>ctx.evidence('inspect_binary_layout',args,{bytes:1},{subject:null});await assert.rejects(()=>dest.call('inspect_binary_layout',{path:x.native}),/output contract/);assert.deepEqual([...dest.ledger.keys()],before);const path=join(x.folder,'bundle.json');await writeFile(path,JSON.stringify(bundle(source)));const result=(await dest.call('import_evidence_bundle',{path})).result;assert.equal(result.imported,1);assert.ok(dest.ledger.has(existing.evidence_id));assert.ok(dest.ledger.has(receipt.evidence_id));const bad=bundle(source);bad.records[0].provider.name+=" altered";const badPath=join(x.folder,'altered.json');await writeFile(badPath,JSON.stringify(bad));const count=dest.ledger.size;await assert.rejects(()=>dest.call('import_evidence_bundle',{path:badPath}),/digest mismatch/);assert.equal(dest.ledger.size,count);});

test('bundle import rejects internally digested unknowns with dangling supporting evidence',async t=>{const folder=await fixture(t),source=await engine(),dest=await engine();await source.call('record_unknown',question);const b=bundle(source),u=b.unknowns[0];u.supporting_evidence_ids=['ev_'+'1'.repeat(64)];u.revision_digest=digest({...u,revision_digest:undefined});const path=join(folder,'dangling.json');await writeFile(path,JSON.stringify(b));await assert.rejects(()=>dest.call('import_evidence_bundle',{path}),/reference|supporting|missing|retained/i);assert.equal(dest.ledger.size,0);assert.equal(dest.unknowns.size,0);});

test('repeated setup and source upgrades retain original skill ownership for exact uninstall restoration',async t=>{
 const folder=await fixture(t),home=join(folder,'home'),project=join(folder,'project'),skill=join(home,'owned-skill'),cursor=join(home,'.cursor','mcp.json');
 await mkdir(join(project,'skills','real'),{recursive:true});await mkdir(skill,{recursive:true});await mkdir(join(home,'.cursor'),{recursive:true});
 const source=join(project,'skills','real','SKILL.md'),previous='Operator-owned prior skill\n';
 await writeFile(source,'Independent integration fixture skill\n');await writeFile(join(skill,'SKILL.md'),previous);
 await writeFile(cursor,JSON.stringify({mcpServers:{real:{command:'prior-operator-command'},other:{command:'other'}}}));
 const options={client:['cursor'],skill,yes:true},env={root:project,home,platform:'win32'},ctx=new Context();
 await configure('setup',options,ctx,env);await configure('setup',options,ctx,env);
 await writeFile(source,'Independent integration fixture skill, upgraded version\n');await configure('setup',options,ctx,env);
 assert.equal(await readFile(join(skill,'SKILL.md'),'utf8'),await readFile(source,'utf8'),'The source upgrade must actually be installed');
 await configure('uninstall',{purgeData:true},ctx,env);
 assert.equal(await readFile(join(skill,'SKILL.md'),'utf8'),previous,'Uninstall must restore the operator skill that preceded the first installation');
 const restored=JSON.parse(await readFile(cursor,'utf8'));assert.equal(restored.mcpServers.real.command,'prior-operator-command');assert.equal(restored.mcpServers.other.command,'other');
});

test('setup validates every client namespace before applying the first mutation',async t=>{const folder=await fixture(t),home=join(folder,'home'),project=join(folder,'project'),cursor=join(home,'.cursor','mcp.json'),codex=join(home,'.codex','config.toml');await mkdir(join(home,'.cursor'),{recursive:true});await mkdir(join(home,'.codex'),{recursive:true});await mkdir(project);const original=JSON.stringify({mcpServers:{other:{command:'preserve'}}});await writeFile(cursor,original);await writeFile(codex,'mcp_servers = "a scalar is not a server registry"\n');await assert.rejects(()=>configure('setup',{client:['cursor','codex'],yes:true},new Context(),{root:project,home,platform:'win32'}));assert.equal(await readFile(cursor,'utf8'),original,'The earlier client must remain untouched after a later invalid namespace');});

test('session availability distinguishes an unselected native-call target and reports scenario UI effects',async()=>{
 const ctx=await engine();
 const session=(await ctx.call('binary_session',{})).result;
 const native=session.tool_availability.find(t=>t.name==='observe_native_calls');
 const scenario=session.tool_availability.find(t=>t.name==='capture_browser_scenario');
 assert.equal(native.available,false,'A registered debugger handler cannot make an unselected target available');
 assert.equal(native.reason,'target_required');
 assert.equal(scenario.effects.changesUiState,true,'Caller-listed clicks/fills/navigation modify the selected application UI');
 const uiReason=process.platform==='win32'?'available':process.platform==='linux'
  ? process.env.DISPLAY&&process.env.DBUS_SESSION_BUS_ADDRESS?'available':'provider_unavailable'
  : 'unsupported_host';
 for(const name of ['observe_native_ui','capture_native_ui_scenario']){
  const ui=session.tool_availability.find(t=>t.name===name);
  assert.equal(ui.available,uiReason==='available','UI operations choose their target without open_binary');
  assert.equal(ui.reason,uiReason);
 }
});

test('official SDK with ordered test delivery observes progress and cancellation cleans the owned process',async t=>{
 const folder=await fixture(t),fixturePath=join(folder,'waiting.cjs'),pidPath=join(folder,'pid.txt');
 await writeFile(fixturePath,'require("node:fs").writeFileSync(process.argv[2],String(process.pid));setInterval(()=>{},1000);');
 const configPath=join(folder,'runtime-config.json');await writeFile(configPath,JSON.stringify({temporaryDirectory:folder}));
 const client=new Client({name:'independent-progress-cancellation',version:'1'}),transport=new StdioClientTransport({command:process.execPath,args:[join(root,'scripts','real.mjs'),'mcp'],cwd:root,stderr:'pipe',env:{REAL_CONFIG:configPath}}),controller=new AbortController(),progress=[];
 try{
  await client.connect(transport);const drain=orderedSdkDelivery(transport),wire=[],dispatch=transport.onmessage;
  transport.onmessage=(message,extra)=>{wire.push(message);return dispatch(message,extra);};
  // Two owned Node startups precede the fixture's PID write: the isolated PTY helper and its target.
  const started=performance.now(),call=client.callTool({name:'capture_process_scenario',arguments:{executable:process.execPath,arguments:[fixturePath,pidPath],working_directory:folder,timeout_ms:60000}},{signal:controller.signal,onprogress:p=>progress.push(p),timeout:90000});
  let completedReply;const outcome=call.then(result=>{completedReply={result};return completedReply;},error=>{completedReply={error:{name:error.name,message:error.message}};return {error};});
  let pid;while(performance.now()-started<45000){try{const text=await readFile(pidPath,'utf8'),candidate=Number(text);if(Number.isInteger(candidate)&&candidate>0){pid=candidate;break;}}catch(cause){if(cause.code!=='ENOENT')throw cause;}if(completedReply)break;await new Promise(r=>setTimeout(r,25));}
  assert.ok(pid,'The actual synthetic process must start before cancellation: '+JSON.stringify(completedReply??'not yet settled'));
  t.diagnostic('Owned SDK cancellation fixture readiness '+JSON.stringify({elapsed_ms:Math.round(performance.now()-started),pid,budget_ms:45000}));
  assert.ok(progress.some(p=>p.progress===0),'Progress arming must be observed through the official SDK');
  controller.abort(new Error('Integration cancellation'));const canceled=await outcome;
  assert.ok(canceled.error,'The official SDK must reject the canceled in-flight request');assert.match(canceled.error.message,/abort|cancel/i);
  const session=await client.callTool({name:'binary_session',arguments:{}},{timeout:15000});assert.equal(session.isError,undefined);assert.equal(session.structuredContent.result.open,false);
  assert.throws(()=>process.kill(pid,0),/ESRCH|not found|No such process/i);
  const completed=[],completionStart=wire.length,records=await client.callTool({name:'get_evidence_bundle',arguments:{}},{onprogress:p=>completed.push(p)});await drain();
  assert.deepEqual(completed.map(p=>p.progress),[0,1]);const frames=wire.slice(completionStart);
  assert.deepEqual(frames.map(m=>m.method??'reply'),['notifications/progress','notifications/progress','reply']);assert.equal(frames[0].params.progressToken,frames[2].id);assert.equal(frames[1].params.progressToken,frames[2].id);
  assert.equal(records.structuredContent.result.records.filter(r=>r.operation==='capture_process_scenario').length,0);
 }finally{controller.abort();await client.close();await transport.close();}
});
