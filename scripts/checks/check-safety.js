// Release safety regression checks: storage, data integrity and server sync.
// Each suite runs in a fresh process because it installs different globals and
// fixtures (including IndexedDB, Deno and fetch). No live API is contacted.
// Optional: node scripts/checks/check-safety.js /path/to/private-recovery.json
const { spawnSync } = require('node:child_process');
const suites = ['storage', 'integrity', 'server'];
const args = process.argv.slice(2);
if (args[0] === '--suite') {
  const suite = args[1];
  const recoveryFile = args[2];
  switch (suite) {
    case 'storage': run_storage(); break;
    case 'integrity': run_integrity(recoveryFile); break;
    case 'server': run_server(); break;
    default: throw new Error('Unknown safety suite: ' + suite);
  }
} else {
  if (args.length > 1) throw new Error('Expected at most one private recovery path');
  const recoveryFile = args[0];
  for (const suite of suites) {
    const flags = suite === 'server' ? ['--experimental-strip-types'] : [];
    const result = spawnSync(process.execPath, [...flags, __filename, '--suite', suite,
      ...(suite === 'integrity' && recoveryFile ? [recoveryFile] : [])], { stdio: 'inherit' });
    if (result.error) throw result.error;
    if (result.status !== 0) process.exit(result.status || 1);
  }
  console.log('All safety regression suites passed (3/3).');
}

function run_storage(recoveryFile) {
  // Regression checks for the specific V97 data-loss path. No network or credentials.
  const assert=require('node:assert/strict');
  global.window=global;
  for(const f of ['state/state-persistence','state/state-writer','state/state-merge','state/state-migration','sync/destructive-sync-guard','sync/sync-controller']) require('../../assets/js/modules/'+f+'.js');
  const merge=ProductivityStateMerge.mergeStates;
  const valid=ProductivityStateMigration.create().validate;
  const snapshot=(ids=[],badgeCount=0)=>({totalResists:0,treeProgress:0,days:{'2026-12-07':{workSeconds:ids.length*60,sessions:ids.length}},sessionLog:{'2026-12-07':ids.map(id=>({id,duration:60,updatedAt:10}))},tasks:[],events:[],collection:[],badgeUnlockLog:Array.from({length:badgeCount},()=>({icon:'⭐',label:'A',category:'B',at:'2026-12-07T00:00:00Z'}))});
  (async()=>{
    const inflated=snapshot(['a','b'],16705);
    let merged=merge(inflated,inflated);
    assert.equal(merged.badgeUnlockLog.length,1);
    for(let i=0;i<12;i++) merged=merge(merged,inflated);
    assert.equal(merged.badgeUnlockLog.length,1);
    assert.equal(merged.sessionLog['2026-12-07'].length,2);
    assert.equal(ProductivityStateMigration.create().migrate(inflated).badgeUnlockLog.length,1);
    assert.equal(valid(snapshot(['a'])),true);
    assert.equal(valid({...snapshot(),tasks:[{id:'x" onmouseover="evil'}]}),false);
    assert.equal(valid(JSON.parse('{"totalResists":0,"treeProgress":0,"days":{},"__proto__":{"x":true}}')),false);
    const old=snapshot(['a','b','c']); const sparse=snapshot(['a','b']);
    assert.equal(ProductivityDestructiveSyncGuard.risk(old,sparse).risky,true);
    const deleted={...sparse,tombstones:{sessions:{c:11}}};
    assert.equal(ProductivityDestructiveSyncGuard.risk(old,deleted).lost.length,0);
    assert.equal(merge(deleted,old).sessionLog['2026-12-07'].length,2);
    let mirrored=null;
    const storage={getItem:()=>null,setItem:()=>{throw new Error('quota');},removeItem:()=>{}};
    const repo=ProductivityStatePersistence.createRepository({storage,primaryKey:'p',backupKey:'b',idbPrimary:true,mirrorSnapshot:async s=>{mirrored=s;return true;}});
    const prev=console.error;console.error=()=>{};
    try{assert.equal(repo.commitSnapshot(JSON.stringify(old)),true);assert.equal(await repo.flush(),true);assert.deepEqual(JSON.parse(mirrored),old);}finally{console.error=prev;}
    let warned=0;
    const failed=ProductivityStatePersistence.createRepository({storage,primaryKey:'p',backupKey:'b',idbPrimary:true,mirrorSnapshot:async()=>false,onFailure:()=>warned++});
    console.error=()=>{};try{failed.commitSnapshot(JSON.stringify(old));assert.equal(await failed.flush(),false);assert.equal(warned,1);}finally{console.error=prev;}
    let current=old,applied=false;
    const controller=ProductivitySyncController.create({meta:async()=>({exists:true,revision:2}),pull:async()=>({state:sparse,revision:2}),push:async()=>{current=snapshot(['a','b','c','d']);return {revision:3};},exportState:()=>JSON.parse(JSON.stringify(current)),replaceState:async()=>{applied=true;},mergeStates:merge});
    await assert.rejects(()=>controller.run({baseRevision:1,dirty:true}),/yeni değişiklik/);
    assert.equal(applied,false);assert.equal(current.sessionLog['2026-12-07'].length,4);
    console.log('Storage safety regression checks passed (deduplication, schema, tombstones, quota fallback, concurrent edits)');
  })().catch(e=>{console.error(e);process.exit(1);});
}

function run_integrity(recoveryFile) {
  const assert=require('node:assert/strict');
  const fs=require('node:fs');
  global.window=global;
  for(const f of ['state/state-persistence','state/state-writer','state/state-merge','state/state-migration','state/recovery-store','sync/destructive-sync-guard','sync/sync-controller']) require('../../assets/js/modules/'+f+'.js');
  const {installTestIndexedDB}=require('../fixtures/test-indexeddb-fixture');
  const fixture=installTestIndexedDB(global);
  const {mergeStates:merge,sessionDuration}=ProductivityStateMerge;
  const {risk}=ProductivityDestructiveSyncGuard;
  const D='2026-12-07';
  const clone=x=>JSON.parse(JSON.stringify(x));
  const state=(sessions=[],days={})=>({schemaVersion:49,totalResists:0,treeProgress:0,days:{[D]:{workSeconds:sessions.reduce((a,s)=>a+sessionDuration(s),0),sessions:sessions.length,goalMinutes:60,...days}},sessionLog:{[D]:sessions},tasks:[],events:[],badgeUnlockLog:[],collection:[],storageMeta:{revision:1,updatedAt:1}});
  const long={id:'s1',duration:3600,updatedAt:10,workIntervals:[{start:1000,end:3601000}]};
  const short={id:'s1',duration:60,updatedAt:20,workIntervals:[{start:1000,end:61000}]};
  const test=(name,fn)=>Promise.resolve().then(fn).then(()=>console.log('PASS '+name));
  (async()=>{
   await test('same-ID timing truncation is detected and preserved in both merge directions',()=>{
     const a=state([long]),b=state([short]); assert.equal(risk(a,b).risky,true);
     for(const m of [merge(a,b),merge(b,a)]){assert.equal(m.sessionLog[D][0].duration,3600);assert.equal(m.days[D].workSeconds,3600);assert.equal(risk(a,m).risky,false);}
   });
   await test('explicit user timing edits and tombstone deletions remain possible',()=>{
     const a=state([long]),b=state([{...short,timingEditedAt:20}]);
     assert.equal(risk(a,b).risky,false); const m=merge(a,b);assert.equal(m.days[D].workSeconds,60);assert.equal(risk(a,m).risky,false);
     const del={...state([]),tombstones:{sessions:{s1:30}}};assert.equal(risk(a,del).risky,false);assert.equal(merge(a,del).days[D].workSeconds,0);
   });
   await test('empty/missing legacy session bucket preserves historic aggregates',()=>{
     const a=state([],{workSeconds:3600,sessions:2,distraction:3}),b=state([]);
     for(const m of [merge(a,b),merge(b,a)]){assert.equal(m.days[D].workSeconds,3600);assert.equal(m.days[D].sessions,2);assert.equal(m.days[D].distraction,3);}
     assert.equal(risk(a,b).risky,true);assert.equal(merge(state([short],{workSeconds:3600,sessions:2}),state([short])).days[D].workSeconds,3600);
   });
   await test('equal-duration shifted intervals without edit marker trigger protection',()=>{
     const a=state([long]);const shifted={...long,updatedAt:20,workIntervals:[{start:7200000,end:10800000}]};
     assert.equal(risk(a,state([shifted])).risky,true);
   });
   await test('badges and trees protected and idempotent',()=>{
     const a=state([long]);a.badgeUnlockLog=[{icon:'⭐',label:'A',at:'2026-12-07',category:'B'}];a.collection=[{treeNumber:1,species:'Çam',emoji:'🌲',completedAt:'2026-12-07'}];
     const b=state([long]);assert.equal(risk(a,b).risky,true);assert.equal(risk(a,b).lost.filter(x=>['collection','badgeUnlockLog'].includes(x.kind)).length,2);
     let m=merge(a,b);for(let i=0;i<10;i++)m=merge(m,a);assert.equal(m.collection.length,1);assert.equal(m.badgeUnlockLog.length,1);assert.equal(risk(a,m).risky,false);
   });
   await test('strict sync repairs missing data even if local is marked clean',async()=>{
     const a=state([long]),b=state([short]);let current=a,pushed;
     const c=ProductivitySyncController.create({strict:true,meta:async()=>({exists:true,revision:2}),pull:async()=>({revision:2,state:b}),push:async s=>{pushed=s;return {revision:3};},exportState:()=>clone(current),replaceState:async s=>{current=s;},mergeStates:merge,stateRisk:risk});
     const r=await c.run({baseRevision:1,dirty:false});assert.equal(r.ok,true);assert.equal(pushed.days[D].workSeconds,3600);assert.equal(current.days[D].workSeconds,3600);
   });
   await test('strict sync refuses destructive merge on either side',async()=>{
     const a=state([long]),b=state([long]);b.collection=[{treeNumber:2,species:'Çam',completedAt:'2026-12-07'}];let pushed=false;
     const c=ProductivitySyncController.create({strict:true,meta:async()=>({exists:true,revision:2}),pull:async()=>({revision:2,state:b}),push:async()=>{pushed=true;},exportState:()=>clone(a),replaceState:()=>{},mergeStates:()=>a,stateRisk:risk});
     assert.equal((await c.run({baseRevision:1,dirty:true})).protectedLocal,true);assert.equal(pushed,false);
   });
   await test('atomic stale-tab CAS preserves winner and separate loser snapshot, including large state',async()=>{
     const opts={dbName:'two-tabs',primaryKey:'app-data:account:A',schemaVersion:49};
     let conflicts=0;const a=ProductivityRecoveryStore.create({...opts,writerId:'a'}),b=ProductivityRecoveryStore.create({...opts,writerId:'b',onConflict:()=>conflicts++});
     a.setBaseline(null);const initial=JSON.stringify(state([long]));assert.equal(await a.mirror(initial),true);b.setBaseline(initial);
     const large='x'.repeat(1_100_000);const left=JSON.stringify({...state([long]),big:large,task:'a'}),right=JSON.stringify({...state([long]),big:large,task:'b'});
     const [aok,bok]=await Promise.all([a.mirror(left),b.mirror(right)]);assert.equal(aok,true);assert.equal(bok,false);assert.equal(conflicts,1);
     assert.equal((await a.readRaw()).payload,left);assert.equal((await b.readRaw(opts.primaryKey+':conflict:b')).payload,right);assert.equal(await b.clear(),false);
     const other=ProductivityRecoveryStore.create({...opts,primaryKey:'app-data:account:B'});assert.equal(await other.readRaw(),null);
     // A stale tab can adopt the new committed baseline and resume safely.
     b.setBaseline(left);assert.equal(await b.mirror(right),true);assert.equal((await a.readRaw()).payload,right);
   });
   await test('writer acknowledges only committed transaction; abort remains pending and retry works',async()=>{
     const store=ProductivityRecoveryStore.create({dbName:'writer',primaryKey:'app-data:guest',writerId:'writer'});store.setBaseline(null);
     const mem=new Map();const storage={getItem:k=>mem.get(k)||null,setItem:()=>{throw Error('quota');},removeItem:k=>mem.delete(k)};
     let onSaved=0,onFailure=0;const repo=ProductivityStatePersistence.createRepository({storage,primaryKey:'p',backupKey:'b',idbPrimary:true,mirrorSnapshot:s=>store.mirror(s),onFailure:()=>onFailure++});
     let current=state([long]);const writer=ProductivityStateWriter.create({getState:()=>current,persistence:repo,semanticSnapshot:ProductivityStatePersistence.semanticSnapshot,onSaved:()=>onSaved++});
     const log=console.error;console.error=()=>{};
     try{
       let release;fixture.holdNextWrite=new Promise(r=>release=r);const first=writer.save();assert.equal(first.pending,true);assert.equal(onSaved,0);release();assert.equal(await first.completion,true);assert.equal(onSaved,1);
       current.tasks.push({id:'new',text:'new'});fixture.abortNextWrite=true;const failed=writer.save();assert.equal(onSaved,1);assert.equal(await failed.completion,false);assert.equal(onFailure,1);assert.equal(onSaved,1);assert.equal(JSON.parse((await store.readRaw()).payload).tasks.length,0);
       const retry=writer.save();assert.equal(await retry.completion,true);assert.equal(onSaved,2);assert.equal(JSON.parse((await store.readRaw()).payload).tasks.length,1);
     }finally{console.error=log;}
   });
   await test('legacy source is never automatically assigned or uploaded',()=>{
     const source=fs.readFileSync(require('node:path').join(__dirname,'../../assets/js/app-main.js'),'utf8');
     assert(!source.includes('legacyOwner=accountScope'));assert(source.includes('unassigned-v97:'));assert(source.includes("const STORAGE_KEY=LEGACY_STORAGE_KEY+':'+accountScope"));assert(source.includes("const old=await RecoveryStore.readRaw('app-data')"));
   });
   if(recoveryFile) await test('private recovery input retains all distinct sessions, days, badges and trees',()=>{
     const raw=JSON.parse(fs.readFileSync(recoveryFile,'utf8'));const a=raw.data||raw;const empty=state([]);empty.days={};empty.sessionLog={};
     assert.equal(ProductivityStateMigration.create().validate(a),true);const m=merge(empty,a);
     assert.equal(risk(a,m).risky,false,JSON.stringify(risk(a,m).lost.slice(0,10)));
     const n=s=>Object.values(s.sessionLog).flat().length;assert.equal(n(a),n(m));assert.equal(m.badgeUnlockLog.length,a.badgeUnlockLog.length);assert.equal(m.collection.length,a.collection.length);
     console.log(`Private fixture: ${n(m)} sessions, ${m.badgeUnlockLog.length} badges, ${m.collection.length} trees, ${Object.keys(m.days).length} days.`);
   });
   console.log('Data integrity regression checks passed');
  })().catch(e=>{console.error(e);process.exit(1);});
}

function run_server(recoveryFile) {
  // Exercise the actual Edge Function and browser sync controller, using an
  // in-memory REST fixture only. No requests leave this process.
  const assert=require('node:assert/strict');
  const {pathToFileURL}=require('node:url');
  const path=require('node:path');
  const clone=x=>structuredClone(x);
  const D='2026-12-07';
  const long={id:'s1',duration:3600,updatedAt:10,workIntervals:[{start:1000,end:3601000}]};
  const short={id:'s1',duration:60,updatedAt:20,workIntervals:[{start:1000,end:61000}]};
  const state=(sessions=[],extra={})=>({schemaVersion:49,totalResists:0,treeProgress:0,days:{[D]:{workSeconds:sessions.reduce((n,s)=>n+s.duration,0),sessions:sessions.length,goalMinutes:60}},sessionLog:{[D]:sessions},tasks:[],events:[],collection:[],badgeUnlockLog:[],...extra});
  const base=state([long]);
  const account='account-a';
  const token='test-fixture-token-not-real-0000000000';
  let handler,stored,writeAttempts,commits,reads,race,allow,sessionActive,readFailure;
  const reply=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json'}});
  const reset=(s=base,rev=5)=>{stored=s===null?null:{account_id:account,state:clone(s),revision:rev,updated_at:'fixture'};writeAttempts=commits=reads=0;race=null;allow=true;sessionActive=true;readFailure=false;};
  const check=(name,fn)=>Promise.resolve().then(fn).then(()=>console.log('PASS '+name));
  (async()=>{
   global.window=global;
   for(const f of ['state/state-merge','sync/destructive-sync-guard','sync/sync-controller']) require('../../assets/js/modules/'+f+'.js');
   global.Deno={env:{get:k=>({SUPABASE_URL:'https://fixture.invalid',SUPABASE_SERVICE_ROLE_KEY:'fixture-only',APP_ADMIN_SECRET:'fixture-only-admin'})[k]},serve:fn=>handler=fn};
   global.fetch=async (input,init={})=>{
     const u=new URL(input);assert.equal(u.origin,'https://fixture.invalid');
     const method=init.method||'GET',p=u.pathname;
     if(p.endsWith('/app_sessions')){
       if(method==='PATCH')return reply([]);
       return reply(sessionActive?[{id:'session-a',account_id:account,device_name:'test',expires_at:'2099-01-01'}]:[]);
     }
     if(p.endsWith('/app_accounts'))return reply([{id:account,username:'TEST-0001',disabled:false}]);
     if(p.endsWith('/rpc/app_v98_allow_request'))return reply(allow);
     if(p.endsWith('/app_states')){
       if(method==='GET'){
         reads++;
         if(readFailure)return reply({error:'fixture read failed'},500);
         assert.equal(u.searchParams.get('account_id'),'eq.'+account);
         if(!stored)return reply([]);
         const out=clone(stored);if(!u.searchParams.get('select').split(',').includes('state'))delete out.state;
         return reply([out]);
       }
       writeAttempts++;
       const body=JSON.parse(init.body);
       if(method==='PATCH'){
         assert.equal(u.searchParams.get('account_id'),'eq.'+account);
         if(race){stored=clone(race);race=null;}
         if(!stored||u.searchParams.get('revision')!=='eq.'+stored.revision)return reply([]);
         stored={...stored,...body};commits++;return reply([{revision:stored.revision,updated_at:stored.updated_at}]);
       }
       if(method==='POST'){
         assert.equal(body.account_id,account);
         if(stored)return reply({error:'unique violation'},409);
         stored=clone(body);commits++;return reply([{revision:stored.revision,updated_at:stored.updated_at}]);
       }
     }
     throw Error('unexpected mock REST request '+p+' '+method);
   };
   await import(pathToFileURL(path.resolve(__dirname,'../../supabase/functions/app-api/index.ts')).href);
   assert.equal(typeof handler,'function');
   async function call(action,payload={},version=982){
     const res=await handler(new Request('https://fixture.invalid/functions/v1/app-api',{method:'POST',headers:{'content-type':'application/json',origin:'https://berra-c.github.io'},body:JSON.stringify({action,sessionToken:token,...payload,clientVersion:version})}));
     return {status:res.status,body:await res.json()};
   }
   const push=(s,rev=5)=>call('sync-push',{expectedRevision:rev,state:s});
   async function blocked(s){const original=clone(stored);const r=await push(s);assert.equal(r.status,409);assert.equal(r.body.code,'data_loss_protected');assert.deepEqual(r.body.state,original.state);assert.equal(writeAttempts,0);assert.deepEqual(stored,original);}
   await check('matching revision cannot erase cloud-only session or daily work',async()=>{reset();await blocked(state());});
   await check('matching revision cannot shorten same-ID session or shift closed intervals',async()=>{reset();await blocked(state([short]));reset();await blocked(state([{...long,updatedAt:20,workIntervals:[{start:7200000,end:10800000}]}]));});
   await check('legacy aggregate-only daily statistics cannot disappear',async()=>{reset(state([],{days:{[D]:{workSeconds:3600,sessions:2}}}));await blocked(state());});
   await check('missing tasks, events, badges and trees are blocked individually',async()=>{
     for(const [kind,item] of [['tasks',{id:'t1'}],['events',{id:'e1'}],['badgeUnlockLog',{icon:'⭐',label:'A',category:'B',at:'x'}],['collection',{treeNumber:1,species:'A',emoji:'🌲',completedAt:'x'}]]){reset(state([long],{[kind]:[item]}));await blocked(base);}
   });
   await check('normal matching revision write succeeds with one server-side state read, no full state in response',async()=>{reset();const s=state([long],{tasks:[{id:'new'}]});const r=await push(s);assert.equal(r.status,200);assert.equal(r.body.revision,6);assert.equal(r.body.state,undefined);assert.equal(reads,1);assert.equal(commits,1);assert.deepEqual(stored.state,s);});
   await check('actual timing edits and deletion tombstones still work',async()=>{reset();assert.equal((await push(state([{...short,timingEditedAt:20}]))).status,200);reset();assert.equal((await push(state([],{tombstones:{sessions:{s1:30}}}))).status,200);assert.equal(commits,1);reset(state([long],{tasks:[{id:'t1',updatedAt:10}],events:[{id:'e1',updatedAt:10}]}));assert.equal((await push(state([long],{tombstones:{tasks:{t1:20},events:{e1:20}}}))).status,200);});
   await check('duplicate badges may be compacted without removing unique badges',async()=>{const b={icon:'⭐',label:'A',category:'B',at:'x'};reset(state([long],{badgeUnlockLog:[b,b,b]}));assert.equal((await push(state([long],{badgeUnlockLog:[b,b]}))).status,200);assert.equal(stored.state.badgeUnlockLog.length,1);});
   await check('stale revision and read/write race cannot overwrite the winning state',async()=>{reset();let r=await push(base,4);assert.equal(r.status,409);assert.equal(writeAttempts,0);race={...stored,revision:6,state:state([long],{tasks:[{id:'winner'}]})};r=await push(base);assert.equal(r.status,409);assert.equal(r.body.revision,6);assert.equal(commits,0);assert.equal(stored.state.tasks[0].id,'winner');});
   await check('failed database read, unreadable row and disappeared row fail closed',async()=>{reset();readFailure=true;assert.equal((await push(base)).status,500);assert.equal(writeAttempts,0);reset();stored.state=null;assert.equal((await push(base)).status,422);assert.equal(writeAttempts,0);reset(null);assert.equal((await push(base)).status,409);assert.equal(writeAttempts,0);});
   await check('initial create succeeds, duplicate create cannot overwrite',async()=>{reset(null);assert.equal((await push(base,0)).status,200);assert.equal(stored.revision,1);assert.equal((await push(state(),0)).status,409);assert.equal(commits,1);assert.deepEqual(stored.state,base);});
   await check('old client, invalid token, blocked rate limit and invalid schema cannot write',async()=>{reset();assert.equal((await call('sync-push',{expectedRevision:5,state:base},981)).status,426);sessionActive=false;assert.equal((await push(base)).status,401);sessionActive=true;allow=false;assert.equal((await push(base)).status,429);allow=true;assert.equal((await push({})).status,400);assert.equal(writeAttempts,0);});
   await check('account ID from request is ignored; actual browser sync repairs same-revision incomplete snapshot through server guard',async()=>{
     reset();let local=state([],{tasks:[{id:'local-only'}]});let requests=0;
     const api=async(a,p={})=>{const r=await call(a,{accountId:'other-account',...p});if(r.status!==200)throw Object.assign(Error(r.body.error),{status:r.status,body:r.body});return r.body;};
     const c=ProductivitySyncController.create({strict:true,meta:()=>api('sync-meta'),pull:()=>{throw Error('no initial full pull expected');},push:(s,rev)=>{requests++;return api('sync-push',{state:s,expectedRevision:rev});},exportState:()=>clone(local),replaceState:async s=>{local=clone(s);},mergeStates:ProductivityStateMerge.mergeStates,stateRisk:ProductivityDestructiveSyncGuard.risk});
     const r=await c.run({baseRevision:5,dirty:true});assert.equal(r.action,'conflict-merge-push');assert.equal(requests,2);assert.equal(commits,1);assert.equal(stored.state.days[D].workSeconds,3600);assert.equal(stored.state.tasks[0].id,'local-only');assert.equal(local.sessionLog[D][0].id,'s1');
   });
   await check('unresolvable protected conflict stops without a second write',async()=>{
     reset();let local=state();const api=async(a,p={})=>{const r=await call(a,p);if(r.status!==200)throw Object.assign(Error(r.body.error),{status:r.status,body:r.body});return r.body;};
     const c=ProductivitySyncController.create({strict:true,meta:()=>api('sync-meta'),pull:()=>{throw Error('unexpected pull');},push:(s,rev)=>api('sync-push',{state:s,expectedRevision:rev}),exportState:()=>clone(local),replaceState:async()=>{throw Error('must not replace');},mergeStates:()=>local,stateRisk:ProductivityDestructiveSyncGuard.risk});
     const r=await c.run({baseRevision:5,dirty:true});assert.equal(r.protectedLocal,true);assert.equal(writeAttempts,0);assert.deepEqual(stored.state,base);
   });
   await check('legacy ID-less records cannot vanish silently',async()=>{const legacy={duration:60};reset(state([legacy]));await blocked(state());reset(state([legacy]));assert.equal((await push(state([{...legacy,id:'assigned'}]))).status,200);});
   console.log('Server sync regression: 14 scenarios passed (mock REST; actual Edge handler and client controller).');
  })().catch(e=>{console.error(e);process.exit(1);});
}
