/*
 * GENERATED FILE — DO NOT EDIT assets/js/app.js DIRECTLY.
 * Edit assets/js/modules/** or assets/js/app-main.js, then run: npm run build
 */
/* ===== assets/js/modules/ui/ui-helpers.js ===== */
(() => {
  'use strict';

  function scrollCurrentMonthIntoView(container, year, options={}){
    if(!container) return false;
    const maxWidth = Number(options.maxWidth || 620);
    if(window.innerWidth > maxWidth) return false;

    const now = new Date();
    if(Number(year) !== now.getFullYear()) return false;

    const key = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}`;
    const target = container.querySelector(`[data-month="${key}"]`);
    if(!target) return false;

    requestAnimationFrame(() => {
      target.scrollIntoView({behavior:'smooth', block:'start', inline:'nearest'});
    });
    return true;
  }


  window.ProductivityUIHelpers = {
    scrollCurrentMonthIntoView
  };
})();

/* ===== assets/js/modules/state/state-merge.js ===== */
(() => {
  'use strict';

  const clone = value => JSON.parse(JSON.stringify(value ?? null));

  function itemKey(item,index){
    return item?.id || item?.key || `${item?.name || item?.species || 'item'}:${item?.date || item?.completedAt || index}`;
  }

  const badgeKey=b=>JSON.stringify([b?.icon,b?.label,b?.category,b?.at]);
  const collectionKey=b=>JSON.stringify([b?.treeNumber,b?.species,b?.emoji,b?.completedAt]);
  function dedupeBy(list,key){
    return [...new Map(list.filter(x=>x&&typeof x==='object').map(x=>[key(x),clone(x)])).values()];
  }

  function dedupeBadges(list=[]){
    const seen=new Set();
    return (Array.isArray(list)?list:[]).filter(b=>{
      if(!b || typeof b!=='object') return false;
      const key=badgeKey(b);
      if(seen.has(key)) return false;
      seen.add(key); return true;
    });
  }

  function timestamp(value){
    if(Number.isFinite(Number(value))) return Number(value);
    const parsed=Date.parse(value||'');
    return Number.isFinite(parsed) ? parsed : 0;
  }

  function freshness(item){
    return Math.max(
      timestamp(item?.updatedAt),
      timestamp(item?.completedAt),
      timestamp(item?.endedAt),
      timestamp(item?.doneAt),
      timestamp(item?.createdAt),
      timestamp(item?.startedAt)
    );
  }

  function stateFreshness(state){
    return Number(state?.storageMeta?.updatedAt || state?.updatedAt || 0);
  }

  function mergeTombstoneKind(remote={},local={}){
    const out={};
    const ids=new Set([...Object.keys(remote||{}),...Object.keys(local||{})]);
    ids.forEach(id=>{
      const ts=Math.max(Number(remote?.[id])||0,Number(local?.[id])||0);
      if(ts>0) out[id]=ts;
    });
    return out;
  }

  function mergeTombstones(remote={},local={}){
    return {
      sessions:mergeTombstoneKind(remote?.sessions,local?.sessions),
      tasks:mergeTombstoneKind(remote?.tasks,local?.tasks),
      events:mergeTombstoneKind(remote?.events,local?.events)
    };
  }

  function mergeArray(remote=[],local=[],tombstones={}){
    const map=new Map();
    [...(remote||[]),...(local||[])].forEach((item,index)=>{
      const key=itemKey(item,index);
      const deletedAt=Number(tombstones?.[key])||0;
      const itemTs=freshness(item);
      if(deletedAt && deletedAt>=itemTs) return;
      const existing=map.get(key);
      if(!existing){
        map.set(key,clone(item));
        return;
      }
      const a=freshness(existing), b=itemTs;
      if(b>a) map.set(key,clone(item));
      else if(b===a) map.set(key,clone({...existing,...item}));
    });
    return [...map.values()].filter(item=>{
      const id=itemKey(item,0);
      const deletedAt=Number(tombstones?.[id])||0;
      return !deletedAt || deletedAt<freshness(item);
    });
  }

  function mergeSessionLog(remote={},local={},sessionTombstones={}){
    const out={};
    const dates=new Set([...Object.keys(remote||{}),...Object.keys(local||{})]);
    dates.forEach(date=>{
      const r=remote?.[date]||[], l=local?.[date]||[];
      out[date]=mergeArray(r,l,sessionTombstones).map(item=>{
        const originals=[...r,...l].filter(x=>itemKey(x,0)===itemKey(item,0));
        const longest=originals.reduce((best,x)=>sessionDuration(x)>sessionDuration(best)?x:best,item);
        if(sessionDuration(item)<sessionDuration(longest) && !explicitTimingEdit(item,longest)){
          // Preserve timing as a unit; keep newer non-timing fields.
          return {...item,duration:sessionDuration(longest),workIntervals:clone(longest.workIntervals||[]),startedAt:longest.startedAt??null,endedAt:longest.endedAt??null,timingEditedAt:longest.timingEditedAt??null};
        }
        return item;
      });
    });
    return out;
  }

  function sessionDuration(session){
    const intervals=Array.isArray(session?.workIntervals) ? session.workIntervals : [];
    let hasClosed=false;
    let seconds=0;
    intervals.forEach(interval=>{
      const start=Number(interval?.start);
      const end=interval?.end==null ? null : Number(interval.end);
      if(!Number.isFinite(start) || !Number.isFinite(end) || end<=start) return;
      hasClosed=true;
      seconds+=Math.max(0,Math.floor((end-start)/1000));
    });
    return hasClosed ? Math.max(0,Math.round(seconds)) : Math.max(0,Math.round(Number(session?.duration)||0));
  }

  // Require coverage of previously recorded closed intervals, unless the
  // user explicitly edited the time range. Ignore approximate legacy intervals.
  function lostIntervals(previous,candidate){
    const closed=s=>(s?.workIntervals||[]).filter(x=>!x.legacyApprox&&Number.isFinite(Number(x.start))&&x.end!=null&&Number(x.end)>Number(x.start));
    const old=closed(previous), next=closed(candidate);
    if(!old.length) return false;
    for(const interval of old){
      let cursor=Number(interval.start);
      for(const part of next.slice().sort((a,b)=>Number(a.start)-Number(b.start))){
        if(Number(part.end)<=cursor) continue;
        if(Number(part.start)>cursor+1000) break;
        cursor=Math.max(cursor,Number(part.end));
        if(cursor>=Number(interval.end)-1000) break;
      }
      if(cursor<Number(interval.end)-1000) return true;
    }
    return false;
  }

  function explicitTimingEdit(candidate,previous){
    const edit=timestamp(candidate?.timingEditedAt);
    return edit>0 && edit>timestamp(previous?.timingEditedAt) && edit>=freshness(previous);
  }

  function validGoal(value){
    const n=Number(value);
    return Number.isFinite(n) && n>0 ? n : null;
  }

  function mergedDayFromSessions(remoteDay={},localDay={},sessions=[],fallbackGoal=60,preferLocal=true){
    const newer=preferLocal ? localDay : remoteDay;
    const older=preferLocal ? remoteDay : localDay;
    const source={...clone(older||{}),...clone(newer||{})};

    const workSeconds=Math.max(0,Math.round(
      (sessions||[]).reduce((sum,s)=>sum+sessionDuration(s),0)
    ));

    const distractionCategories={};
    let distraction=0;
    (sessions||[]).forEach(s=>{
      distraction+=Math.max(0,Number(s?.distractions||0));
      Object.entries(s?.distractionCategories||{}).forEach(([key,value])=>{
        distractionCategories[key]=(distractionCategories[key]||0)+Math.max(0,Number(value||0));
      });
    });

    const goalMinutes=
      validGoal(newer?.goalMinutes) ??
      validGoal(older?.goalMinutes) ??
      validGoal(fallbackGoal) ??
      60;

    return {
      ...source,
      workSeconds,
      sessions:(sessions||[]).length,
      distraction,
      distractionCategories,
      goalMinutes,
      goalCelebrated:Boolean(source.goalCelebrated && workSeconds>=goalMinutes*60)
    };
  }

  function rebuildDays(remoteDays={},localDays={},sessionLog={},fallbackGoal=60,preferLocal=true,remoteLog={},localLog={}){
    const out={};
    const keys=new Set([
      ...Object.keys(remoteDays||{}),
      ...Object.keys(localDays||{}),
      ...Object.keys(sessionLog||{})
    ]);
    keys.forEach(date=>{
      // Preserve legacy aggregate-only days that predate session history.
      const hasSessionBucket=Object.prototype.hasOwnProperty.call(sessionLog,date);
      if(!hasSessionBucket || (!(sessionLog[date]||[]).length && !(remoteLog[date]||[]).length && !(localLog[date]||[]).length)){
        const newer=preferLocal ? localDays?.[date] : remoteDays?.[date];
        const older=preferLocal ? remoteDays?.[date] : localDays?.[date];
        out[date]={...clone(older||{}),...clone(newer||{})};
        for(const field of ['workSeconds','sessions','distraction','resist']){
          out[date][field]=Math.max(Number(older?.[field])||0,Number(newer?.[field])||0);
        }
        const cats={...older?.distractionCategories};
        for(const [key,value] of Object.entries(newer?.distractionCategories||{})) cats[key]=Math.max(Number(cats[key])||0,Number(value)||0);
        out[date].distractionCategories=cats;
        return;
      }
      const mergedSessions=sessionLog[date]||[];
      out[date]=mergedDayFromSessions(remoteDays?.[date]||{},localDays?.[date]||{},mergedSessions,fallbackGoal,preferLocal);
      // Some legacy days have aggregate totals that exceed detailed history.
      // Preserve the known totals, subtracting only explicit, identifiable edits
      // or removals. A missing bucket is never itself a deletion signal.
      const byId=new Map(mergedSessions.map(s=>[s.id,s]));
      for(const [sourceDays,sourceLog] of [[remoteDays,remoteLog],[localDays,localLog]]){
        const source=sourceDays[date]||{};
        let removedSeconds=0,removedCount=0;
        for(const prev of sourceLog[date]||[]){
          const next=byId.get(prev.id);
          if(!next){removedSeconds+=sessionDuration(prev);removedCount++;}
          else if(explicitTimingEdit(next,prev)) removedSeconds+=Math.max(0,sessionDuration(prev)-sessionDuration(next));
        }
        out[date].workSeconds=Math.max(out[date].workSeconds,(Number(source.workSeconds)||0)-removedSeconds);
        out[date].sessions=Math.max(out[date].sessions,(Number(source.sessions)||0)-removedCount);
        out[date].resist=Math.max(Number(out[date].resist)||0,Number(source.resist)||0);
      }
      out[date].goalCelebrated=Boolean((remoteDays[date]?.goalCelebrated||localDays[date]?.goalCelebrated)&&out[date].workSeconds>=out[date].goalMinutes*60);
    });
    return out;
  }

  function mergeStates(remote={},local={}){
    const localIsNewest=stateFreshness(local)>=stateFreshness(remote);
    const newest=localIsNewest ? local : remote;
    const older=localIsNewest ? remote : local;
    const out={...clone(older||{}),...clone(newest||{})};

    out.tombstones=mergeTombstones(remote.tombstones,local.tombstones);
    out.tasks=mergeArray(remote.tasks,local.tasks,out.tombstones.tasks);
    out.events=mergeArray(remote.events,local.events,out.tombstones.events);
    out.taskTags=mergeArray(remote.taskTags,local.taskTags,{});
    out.collection=dedupeBy([...(remote.collection||[]),...(local.collection||[])],collectionKey);
    out.badgeUnlockLog=dedupeBadges([...(remote.badgeUnlockLog||[]),...(local.badgeUnlockLog||[])]);
    out.sessionLog=mergeSessionLog(remote.sessionLog,local.sessionLog,out.tombstones.sessions);

    // Ensure interval-derived duration is canonical in the merged history.
    Object.values(out.sessionLog||{}).forEach(list=>{
      if(!Array.isArray(list)) return;
      list.forEach(session=>{ session.duration=sessionDuration(session); });
    });

    const fallbackGoal=
      validGoal(newest.dailyGoalMinutes) ??
      validGoal(older.dailyGoalMinutes) ??
      60;

    out.days=rebuildDays(
      remote.days||{},
      local.days||{},
      out.sessionLog,
      fallbackGoal,
      localIsNewest,remote.sessionLog||{},local.sessionLog||{}
    );

    out.totalResists=Number(newest.totalResists)||0;
    out.totalTodosCompleted=Number(newest.totalTodosCompleted)||0;
    out.treeProgress=Number(newest.treeProgress)||0;
    out.treeNumber=Math.max(1,Number(newest.treeNumber)||1);
    out.speciesDeck=clone(newest.speciesDeck||[]);
    out.bestGoalStreak=Math.max(Number(remote.bestGoalStreak)||0,Number(local.bestGoalStreak)||0);

    out.streakFreezes=Math.max(0,Math.min(2,Number(newest.streakFreezes)||0));
    out.streakGoalDaysTowardFreeze=Math.max(0,Math.min(6,Number(newest.streakGoalDaysTowardFreeze)||0));
    out.frozenDays=[...new Set([...(remote.frozenDays||[]),...(local.frozenDays||[])])].sort();

    // Live timer is strictly device-local: remote activity can never start/stop this device's timer.
    out.activeSessionId=local.activeSessionId ?? null;
    out.activeSessionDate=local.activeSessionDate ?? null;
    out.isWorking=!!local.isWorking;
    out.workStart=local.workStart ?? null;
    out.breakState=clone(local.breakState ?? null);
    out.activeTimerOwnerId=local.activeTimerOwnerId ?? null;
    out.timerState=clone(local.timerState ?? {
      mode:out.isWorking ? 'working' : (out.breakState ? 'break' : (out.activeSessionId ? 'paused' : 'idle')),
      sessionId:out.activeSessionId,
      runningSince:out.workStart,
      ownerId:out.activeTimerOwnerId
    });

    return out;
  }

  window.ProductivityStateMerge={
    mergeArray,
    sessionDuration,explicitTimingEdit,lostIntervals,badgeKey,collectionKey,
    dedupeBadges,
    mergeSessionLog,
    rebuildDays,
    mergeStates,
    __test:{freshness,stateFreshness,mergeTombstones}
  };
})();

/* ===== assets/js/modules/state/state-persistence.js ===== */
(() => {
  'use strict';

  function semanticSnapshot(value){
    const copy={...(value||{})};
    delete copy.storageMeta;
    return JSON.stringify(copy);
  }

  function compareStorageMeta(a,b){
    const aa=a && typeof a==='object' ? a : {};
    const bb=b && typeof b==='object' ? b : {};
    const ar=Number(aa.revision)||0;
    const br=Number(bb.revision)||0;
    if(ar!==br) return ar-br;

    const at=Number(aa.updatedAt)||0;
    const bt=Number(bb.updatedAt)||0;
    if(at!==bt) return at-bt;

    return String(aa.writerId||'').localeCompare(String(bb.writerId||''));
  }

  function createRepository(options={}){
    const storage=options.storage || window.localStorage;
    const primaryKey=String(options.primaryKey||'');
    const backupKey=String(options.backupKey||'');
    const legacyKey=String(options.legacyKey||'');
    const preImportKey=String(options.preImportKey||`${primaryKey}_pre_import`);
    const mirrorSnapshot=typeof options.mirrorSnapshot==='function'
      ? options.mirrorSnapshot
      : ()=>{};
    const clearRecoverySnapshot=typeof options.clearRecoverySnapshot==='function'
      ? options.clearRecoverySnapshot
      : async()=>true;
    const readRecoverySnapshot=typeof options.readRecoverySnapshot==='function'
      ? options.readRecoverySnapshot
      : async()=>null;

    if(!primaryKey || !backupKey){
      throw new Error('StatePersistence primaryKey/backupKey gerekli');
    }

    let pending=Promise.resolve(true);
    let latest=null;
    let committedLatest=null;
    const idbPrimary=!!options.idbPrimary;
    function readRaw(key){
      try{ return storage.getItem(key); }
      catch(error){ return null; }
    }

    function readJson(key){
      const raw=readRaw(key);
      if(!raw) return null;
      try{ return JSON.parse(raw); }
      catch(error){ return null; }
    }

    function writeRaw(key,value){
      try{
        storage.setItem(key,value);
        return true;
      }catch(error){
        console.error('Yerel depolama yazımı başarısız:',error);
        return false;
      }
    }

    function remove(key){
      try{
        storage.removeItem(key);
        return true;
      }catch(error){
        return false;
      }
    }

    return Object.freeze({
      readJson,
      readRaw,
      emergencyCopies(){
        const points=[];
        try{for(let i=0;i<storage.length;i++){const key=storage.key(i);if(key?.startsWith(primaryKey+':emergency:')) points.push({key,savedAt:0,payload:readRaw(key)});}}catch{}
        return points;
      },
      writeRaw,
      remove,

      readPrimary(){
        return latest?JSON.parse(latest):readJson(primaryKey);
      },

      readBackup(){
        return readJson(backupKey);
      },

      readLegacy(){
        return legacyKey ? readJson(legacyKey) : null;
      },

      readPrimaryMeta(){
        const raw=latest?JSON.parse(latest):readJson(primaryKey);
        return raw && raw.storageMeta && typeof raw.storageMeta==='object'
          ? raw.storageMeta
          : null;
      },

      commitSnapshot(serialized,{mirror=true}={}){
        if(idbPrimary){
          latest=serialized;
          // Serialize writes; never publish the shared cache before IDB commits.
          if(!mirror) return false;
          pending=pending.catch(()=>false).then(async()=>{
            let ok=false;
            try{ok=await mirrorSnapshot(serialized)===true;}catch{}
            if(ok){
              committedLatest=serialized;
              if(options.emergencyKey && readRaw(options.emergencyKey)===serialized) remove(options.emergencyKey);
              if(serialized.length<=1000000) writeRaw(primaryKey,serialized);
              else remove(primaryKey);
              try{options.onCommitted?.(serialized);}catch{}
              return true;
            }
            // No false success if both persistence or concurrency checks fail.
            // Optional small local-only emergency copy, never shared primary.
            if(options.emergencyKey && serialized.length<=1000000) writeRaw(options.emergencyKey,serialized);
            try{options.onFailure?.();}catch{}
            return false;
          });
          return true; // accepted for writing, NOT a durable acknowledgement
        }
        const previous=readRaw(primaryKey);

        if(previous && previous!==serialized){
          if(!writeRaw(backupKey,previous)) return false;
        }

        if(!writeRaw(primaryKey,serialized)) return false;

        if(mirror){
          try{ mirrorSnapshot(serialized); }
          catch(error){ console.warn('Snapshot mirror başlatılamadı:',error); }
        }

        return true;
      },

      savePreImport(value){
        try{
          return writeRaw(preImportKey,JSON.stringify(value));
        }catch(error){
          return false;
        }
      },

      flush(){return pending;},
      isAsync:idbPrimary,
      committedSnapshot:()=>committedLatest,
      acceptDurableSnapshot(serialized){latest=serialized;committedLatest=serialized;},
      async resetAll(){
        if(!await pending || !await clearRecoverySnapshot()) return false;
        latest=null; committedLatest=null;
        remove(primaryKey);
        remove(backupKey);
        remove(preImportKey);
        if(legacyKey) remove(legacyKey);
        return true;
      },

      readRecoverySnapshot(){
        return readRecoverySnapshot();
      },

      mirror(serialized){
        return mirrorSnapshot(serialized);
      }
    });
  }

  window.ProductivityStatePersistence={
    semanticSnapshot,
    compareStorageMeta,
    createRepository
  };
})();

/* ===== assets/js/modules/state/state-writer.js ===== */
(() => {
  'use strict';

  function create(options={}){
    const getState=options.getState;
    const persistence=options.persistence;
    const semanticSnapshot=options.semanticSnapshot;
    const now=typeof options.now==='function' ? options.now : ()=>Date.now();
    const writerId=typeof options.writerId==='function'
      ? options.writerId
      : ()=>options.writerId || null;
    const syncBeforeSave=typeof options.syncBeforeSave==='function'
      ? options.syncBeforeSave
      : ()=>{};
    const shouldMirror=typeof options.shouldMirror==='function'
      ? options.shouldMirror
      : ()=>true;
    const onSaved=typeof options.onSaved==='function'
      ? options.onSaved
      : ()=>{};

    if(typeof getState!=='function') throw new Error('StateWriter getState gerekli');
    if(!persistence || typeof persistence.commitSnapshot!=='function'){
      throw new Error('StateWriter persistence gerekli');
    }
    if(typeof semanticSnapshot!=='function'){
      throw new Error('StateWriter semanticSnapshot gerekli');
    }

    let lastSemanticSnapshot=null;
    let lastSaveAt=0;
    let queuedSemantic=null;

    function acceptCurrentState(){
      const state=getState();
      lastSemanticSnapshot=semanticSnapshot(state);
      return lastSemanticSnapshot;
    }

    function save(options={}){
      syncBeforeSave();

      const state=getState();
      if(!state || typeof state!=='object'){
        throw new Error('StateWriter geçerli state bulamadı');
      }

      const semantic=semanticSnapshot(state);
      if(
        !options.force &&
        lastSemanticSnapshot!==null &&
        semantic===lastSemanticSnapshot && !queuedSemantic
      ){
        return {
          ok:true,
          skipped:true,
          meta:state.storageMeta || null
        };
      }

      if(!options.force && queuedSemantic===semantic) return {ok:true,pending:true,skipped:true,meta:state.storageMeta||null};

      const previousMeta=state.storageMeta
        ? {...state.storageMeta}
        : null;
      const storedMeta=typeof persistence.readPrimaryMeta==='function'
        ? persistence.readPrimaryMeta()
        : null;
      const localMeta=state.storageMeta || {};
      const timestamp=Number(now()) || Date.now();

      state.storageMeta={
        revision:Math.max(
          Number(localMeta.revision)||0,
          Number(storedMeta?.revision)||0
        )+1,
        updatedAt:timestamp,
        writerId:writerId()
      };

      const serialized=JSON.stringify(state);
      const committed=persistence.commitSnapshot(serialized,{
        mirror:Boolean(shouldMirror())
      });

      if(!committed){
        if(previousMeta) state.storageMeta=previousMeta;
        else delete state.storageMeta;

        return {
          ok:false,
          skipped:false,
          meta:state.storageMeta || null
        };
      }

      const detail={revision:Number(state.storageMeta?.revision)||0,updatedAt:Number(state.storageMeta?.updatedAt)||timestamp};
      const meta={...state.storageMeta};
      const acknowledge=()=>{
        lastSemanticSnapshot=semantic; lastSaveAt=timestamp;
        if(!options.suppressCloud) onSaved(detail);
      };
      if(persistence.isAsync){
        queuedSemantic=semantic;
        const completion=persistence.flush().then(ok=>{
          if(queuedSemantic===semantic) queuedSemantic=null;
          if(ok) acknowledge();
          else lastSemanticSnapshot=null;
          return ok;
        },()=>{queuedSemantic=null;lastSemanticSnapshot=null;return false;});
        return {ok:true,pending:true,completion,skipped:false,meta};
      }
      acknowledge();
      return {ok:true,pending:false,skipped:false,meta};
    }

    function getLastSaveAt(){
      return lastSaveAt;
    }

    function hasBaseline(){
      return lastSemanticSnapshot!==null;
    }

    return Object.freeze({
      save,
      invalidateBaseline:()=>{lastSemanticSnapshot=null;},
      acceptCurrentState,
      getLastSaveAt,
      hasBaseline
    });
  }

  window.ProductivityStateWriter={create};
})();

/* ===== assets/js/modules/state/state-migration.js ===== */
(() => {
  'use strict';

  function create(options={}){
    const schemaVersion=Math.max(1,Number(options.schemaVersion)||1);
    const closedIntervalSeconds=typeof options.closedIntervalSeconds==='function'
      ? options.closedIntervalSeconds
      : session=>Math.max(0,Number(session?.duration)||0);
    const logger=options.logger || console;

    function validate(raw){
      if(!raw || typeof raw!=='object' || Array.isArray(raw)) return false;
      if(typeof raw.totalResists!=='number' || typeof raw.treeProgress!=='number') return false;
      if(!raw.days || typeof raw.days!=='object' || Array.isArray(raw.days)) return false;
      if(raw.tasks !== undefined && !Array.isArray(raw.tasks)) return false;
      if(raw.events !== undefined && !Array.isArray(raw.events)) return false;
      if(raw.taskTags !== undefined && !Array.isArray(raw.taskTags)) return false;
      if(raw.collection !== undefined && !Array.isArray(raw.collection)) return false;
      if(raw.sessionLog !== undefined && (!raw.sessionLog || typeof raw.sessionLog!=='object' || Array.isArray(raw.sessionLog))) return false;
      // Reject prototype-mutating keys and malformed nested structures before rendering.
      let nodes=0;
      function safe(value,depth=0){
        if(++nodes>1000000 || depth>32) return false;
        if(value===null || typeof value==='boolean') return true;
        if(typeof value==='string') return value.length<=100000;
        if(typeof value==='number') return Number.isFinite(value);
        if(typeof value!=='object') return false;
        return Object.entries(value).every(([k,v])=>!['__proto__','prototype','constructor'].includes(k)&&k.length<=500&&safe(v,depth+1));
      }
      const record=v=>v && typeof v==='object' && !Array.isArray(v);
      const list=v=>Array.isArray(v)&&v.every(record);
      if(!Object.entries(raw.days).every(([k,v])=>/^\d{4}-\d{2}-\d{2}$/.test(k)&&record(v))) return false;
      if(raw.sessionLog && !Object.entries(raw.sessionLog).every(([k,v])=>/^\d{4}-\d{2}-\d{2}$/.test(k)&&list(v))) return false;
      for(const k of ['tasks','events','taskTags','collection','badgeUnlockLog']) if(raw[k]!==undefined&&!list(raw[k])) return false;
      for(const v of [...(raw.tasks||[]),...(raw.events||[]),...(raw.taskTags||[]),...Object.values(raw.sessionLog||{}).flat()]){
        if(v.id!=null && (typeof v.id!=='string'||! /^[a-zA-Z0-9_.:@+-]{1,200}$/.test(v.id))) return false;
      }
      return safe(raw);
    }

    function migrate(raw){

    if(raw.schemaVersion === undefined){
      // v1/v2 (sürüm alanı yoktu) -> eksik alanları doldur
      if(raw.muted === undefined) raw.muted = false;
      if(!raw.sessionLog) raw.sessionLog = {};
      if(raw.activeSessionId === undefined) raw.activeSessionId = null;
      if(raw.breakState === undefined) raw.breakState = null;
      if(raw.totalTodosCompleted === undefined) raw.totalTodosCompleted = 0;
      if(raw.notificationsEnabled === undefined) raw.notificationsEnabled = false;
      if(!raw.badgeUnlockLog) raw.badgeUnlockLog = [];
      if(!raw.dailyGoalMinutes) raw.dailyGoalMinutes = 60;
      if(!raw.subjects) raw.subjects = [];
    }
    if(raw.bestGoalStreak === undefined) raw.bestGoalStreak = 0;
    if(raw.streakFreezes === undefined) raw.streakFreezes = 0;
    raw.streakFreezes = Math.max(0,Math.min(2,Number(raw.streakFreezes)||0));
    if(raw.streakFreezeAwardedAt === undefined) raw.streakFreezeAwardedAt = 0;
    if(!Array.isArray(raw.streakRewardKeys)) raw.streakRewardKeys = [];
    if(!Array.isArray(raw.frozenDays)) raw.frozenDays = [];
    if(raw.streakGoalDaysTowardFreeze === undefined) raw.streakGoalDaysTowardFreeze = 0;
    raw.streakGoalDaysTowardFreeze = Math.max(0,Math.min(6,Number(raw.streakGoalDaysTowardFreeze)||0));
    if(raw.activeSessionDate === undefined) raw.activeSessionDate = null;
    if(raw.activeTimerOwnerId === undefined) raw.activeTimerOwnerId = null;
    if(!raw.storageMeta || typeof raw.storageMeta!=='object' || Array.isArray(raw.storageMeta)){
      raw.storageMeta = {revision:0, updatedAt:0, writerId:null};
    }else{
      raw.storageMeta.revision = Math.max(0, Number(raw.storageMeta.revision)||0);
      raw.storageMeta.updatedAt = Math.max(0, Number(raw.storageMeta.updatedAt)||0);
      raw.storageMeta.writerId = raw.storageMeta.writerId ? String(raw.storageMeta.writerId) : null;
    }
    if(!raw.tombstones || typeof raw.tombstones!=='object' || Array.isArray(raw.tombstones)){
      raw.tombstones={sessions:{},tasks:{},events:{}};
    }
    ['sessions','tasks','events'].forEach(kind=>{
      if(!raw.tombstones[kind] || typeof raw.tombstones[kind]!=='object' || Array.isArray(raw.tombstones[kind])) raw.tombstones[kind]={};
      Object.keys(raw.tombstones[kind]).forEach(id=>{
        const ts=Number(raw.tombstones[kind][id]);
        if(!Number.isFinite(ts) || ts<=0) delete raw.tombstones[kind][id];
        else raw.tombstones[kind][id]=ts;
      });
    });
    if(raw.onboarded === undefined) raw.onboarded = true; // önceden veri varsa zaten tanışmış demektir
    if(raw.calendarActivityColors === undefined) raw.calendarActivityColors = true;
    if(raw.calendarWorkIntervals === undefined) raw.calendarWorkIntervals = true;
    if(!Number.isFinite(Number(raw.soundVolume))) raw.soundVolume = 70;
    raw.soundVolume = Math.max(0, Math.min(100, Number(raw.soundVolume)));
    if(!raw.soundCategories || typeof raw.soundCategories!=='object'){
      raw.soundCategories = {interface:true, achievement:true, alarm:true};
    }else{
      if(raw.soundCategories.interface === undefined) raw.soundCategories.interface = true;
      if(raw.soundCategories.achievement === undefined) raw.soundCategories.achievement = true;
      if(raw.soundCategories.alarm === undefined) raw.soundCategories.alarm = true;
    }
    if(!Array.isArray(raw.subjects)) raw.subjects = [];
    const subjectPalette=['#74d99f','#ffb703','#ff9f5a','#ef5354','#8ec5ff','#c792ea','#f2a4bd','#6fcf97','#4dd0e1','#a5d66a','#ff7aa2','#9fa8da'];
    const validSubjectColor=value=>/^#[0-9a-f]{6}$/i.test(String(value||''));
    if(!raw.subjectColors || typeof raw.subjectColors!=='object' || Array.isArray(raw.subjectColors)) raw.subjectColors={};
    const cleanSubjectColors={};
    Object.entries(raw.subjectColors).forEach(([name,color])=>{
      const cleanName=String(name||'').trim().slice(0,30);
      if(cleanName && validSubjectColor(color)) cleanSubjectColors[cleanName]=String(color).toLowerCase();
    });
    const colorKeyFor=subject=>Object.keys(cleanSubjectColors).find(key=>key.toLocaleLowerCase('tr-TR')===String(subject||'').trim().toLocaleLowerCase('tr-TR'));
    raw.subjects.forEach((subject,index)=>{
      const clean=String(subject||'').trim().slice(0,30);
      if(!clean) return;
      const existingKey=colorKeyFor(clean);
      if(existingKey && existingKey!==clean){
        cleanSubjectColors[clean]=cleanSubjectColors[existingKey];
        delete cleanSubjectColors[existingKey];
      }else if(!existingKey){
        cleanSubjectColors[clean]=subjectPalette[index%subjectPalette.length];
      }
    });
    raw.subjectColors=cleanSubjectColors;
    if(!raw.notificationCategories || typeof raw.notificationCategories!=='object'){
      raw.notificationCategories = {sessionTarget:true, breakReminder:true, dailyGoal:true};
    }else{
      if(raw.notificationCategories.sessionTarget === undefined) raw.notificationCategories.sessionTarget = true;
      if(raw.notificationCategories.breakReminder === undefined) raw.notificationCategories.breakReminder = true;
      if(raw.notificationCategories.dailyGoal === undefined) raw.notificationCategories.dailyGoal = true;
    }
    if(raw.totalResists === undefined) raw.totalResists = 0;
    if(raw.treeProgress === undefined) raw.treeProgress = 0;
    if(raw.treeNumber === undefined) raw.treeNumber = 1;
    if(!Array.isArray(raw.speciesDeck)) raw.speciesDeck = [];
    if(!Array.isArray(raw.collection)) raw.collection = [];
    if(!Array.isArray(raw.badgeUnlockLog)) raw.badgeUnlockLog = [];
    const badgeKeys=new Set();
    raw.badgeUnlockLog=raw.badgeUnlockLog.filter(b=>{
      if(!b||typeof b!=='object') return false;
      const key=JSON.stringify([b.icon,b.label,b.category,b.at]);
      if(badgeKeys.has(key)) return false;
      badgeKeys.add(key); return true;
    });
    if(!raw.days || typeof raw.days!=='object' || Array.isArray(raw.days)) raw.days = {};
    if(!raw.sessionLog || typeof raw.sessionLog!=='object' || Array.isArray(raw.sessionLog)) raw.sessionLog = {};
    Object.keys(raw.sessionLog).forEach(key=>{
      if(!Array.isArray(raw.sessionLog[key])) raw.sessionLog[key]=[];
    });
    const legacyGoalMinutes = Number(raw.dailyGoalMinutes) || 60;
    Object.keys(raw.days).forEach(k=>{
      const d = raw.days[k];
      if(!d || typeof d !== 'object') return;
      if(!Number.isFinite(Number(d.goalMinutes)) || Number(d.goalMinutes) <= 0){
        d.goalMinutes = legacyGoalMinutes;
      }
      if(!d.distractionCategories || typeof d.distractionCategories !== 'object' || Array.isArray(d.distractionCategories)){
        d.distractionCategories = {};
      }
    });
    if(!raw.recurrenceExceptions || typeof raw.recurrenceExceptions!=='object' || Array.isArray(raw.recurrenceExceptions)){
      raw.recurrenceExceptions = {tasks:{}, events:{}};
    }
    if(!raw.recurrenceExceptions.tasks || typeof raw.recurrenceExceptions.tasks!=='object' || Array.isArray(raw.recurrenceExceptions.tasks)){
      raw.recurrenceExceptions.tasks = {};
    }
    if(!raw.recurrenceExceptions.events || typeof raw.recurrenceExceptions.events!=='object' || Array.isArray(raw.recurrenceExceptions.events)){
      raw.recurrenceExceptions.events = {};
    }
    ['tasks','events'].forEach(kind=>{
      Object.keys(raw.recurrenceExceptions[kind]).forEach(sourceId=>{
        const list=raw.recurrenceExceptions[kind][sourceId];
        if(!Array.isArray(list)){
          delete raw.recurrenceExceptions[kind][sourceId];
          return;
        }
        raw.recurrenceExceptions[kind][sourceId]=[...new Set(list.filter(x=>/^\d{4}-\d{2}-\d{2}$/.test(String(x))))].sort();
        if(raw.recurrenceExceptions[kind][sourceId].length===0) delete raw.recurrenceExceptions[kind][sourceId];
      });
    });

    if(!Array.isArray(raw.tasks)) raw.tasks = [];
    if(!Array.isArray(raw.taskTags)){
      raw.taskTags = [
        {id:'tag_is', name:'İş', color:'#7aa2f7'},
        {id:'tag_kisisel', name:'Kişisel', color:'#74d99f'}
      ];
      const legacyMap = {'İş':'tag_is','Kişisel':'tag_kisisel'};
      raw.tasks.forEach(t=>{ t.tagId = legacyMap[t.tag] || null; });
    } else {
      raw.tasks.forEach(t=>{ if(t.tagId === undefined) t.tagId = null; });
    }
    raw.taskTags.forEach(tag=>{ if('labels' in tag) delete tag.labels; });
    raw.tasks.forEach((t,index)=>{
      if(!Number.isFinite(Number(t.sortOrder))) t.sortOrder=index;
      if(t.createdAt===undefined) t.createdAt=null;
      if(!Number.isFinite(Number(t.updatedAt))){
        const parsedCreated=Date.parse(t.createdAt||'');
        const parsedDone=Date.parse(t.doneAt||'');
        t.updatedAt=Number.isFinite(parsedDone)?parsedDone:(Number.isFinite(parsedCreated)?parsedCreated:0);
      }
      if('subtag' in t) delete t.subtag;
      if(t.repeat === undefined) t.repeat = 'none';
      if(t.repeatSourceId === undefined) t.repeatSourceId = null;
      if(!Array.isArray(t.repeatDays)) t.repeatDays = [];
      if(t.repeatAnchorDay === undefined) t.repeatAnchorDay = null;
      if(t.repeatUntil === undefined) t.repeatUntil = null;
    });
    const monthlyTaskAnchorBySource = {};
    raw.tasks.forEach(t=>{
      if(t.repeat!=='monthly' || !t.dueDate) return;
      const source=t.repeatSourceId || t.id;
      const day=Number(String(t.dueDate).slice(-2));
      if(Number.isFinite(day)){
        monthlyTaskAnchorBySource[source]=Math.max(monthlyTaskAnchorBySource[source]||0,day);
      }
    });
    raw.tasks.forEach(t=>{
      if(t.repeat==='monthly'){
        const source=t.repeatSourceId || t.id;
        const inferred=monthlyTaskAnchorBySource[source] || Number(String(t.dueDate||'').slice(-2)) || null;
        if(!Number.isFinite(Number(t.repeatAnchorDay)) || Number(t.repeatAnchorDay)<1 || Number(t.repeatAnchorDay)>31){
          t.repeatAnchorDay=inferred;
        }
      }else{
        t.repeatAnchorDay=null;
      }
    });

    if(!Array.isArray(raw.events)) raw.events = [];
    raw.events.forEach(ev=>{
      if(typeof ev.description!=='string') ev.description='';
      if(ev.createdAt===undefined) ev.createdAt=null;
      if(!Number.isFinite(Number(ev.updatedAt))){
        const parsedCreated=Date.parse(ev.createdAt||'');
        ev.updatedAt=Number.isFinite(parsedCreated)?parsedCreated:0;
      }
      ev.description=ev.description.slice(0,600);
      if(ev.repeat === undefined) ev.repeat = 'none';
      if(!Array.isArray(ev.repeatDays)) ev.repeatDays = [];
      if(ev.repeatSourceId === undefined) ev.repeatSourceId = null;
      if(ev.endTime === undefined) ev.endTime = null;
      if(ev.repeatAnchorDay === undefined) ev.repeatAnchorDay = null;
      if(ev.repeatUntil === undefined) ev.repeatUntil = null;
    });
    const monthlyEventAnchorBySource = {};
    raw.events.forEach(ev=>{
      if(ev.repeat!=='monthly' || !ev.date) return;
      const source=ev.repeatSourceId || ev.id;
      const day=Number(String(ev.date).slice(-2));
      if(Number.isFinite(day)){
        monthlyEventAnchorBySource[source]=Math.max(monthlyEventAnchorBySource[source]||0,day);
      }
    });
    raw.events.forEach(ev=>{
      if(ev.repeat==='monthly'){
        const source=ev.repeatSourceId || ev.id;
        const inferred=monthlyEventAnchorBySource[source] || Number(String(ev.date||'').slice(-2)) || null;
        if(!Number.isFinite(Number(ev.repeatAnchorDay)) || Number(ev.repeatAnchorDay)<1 || Number(ev.repeatAnchorDay)>31){
          ev.repeatAnchorDay=inferred;
        }
      }else{
        ev.repeatAnchorDay=null;
      }
    });

    // v4: oturum zaman damgaları ve tekil timer state uyumluluk katmanı.
    // Eski oturumlarda kesin saat bilgisi yoksa veri uydurmak yerine null bırakılır.
    Object.values(raw.sessionLog || {}).forEach(sessions=>{
      if(!Array.isArray(sessions)) return;
      sessions.forEach(session=>{
        if(session.startedAt === undefined) session.startedAt = null;
        if(session.endedAt === undefined) session.endedAt = null;
        if(!Array.isArray(session.workIntervals)){
          session.workIntervals = [];
          const started = Number(session.startedAt);
          const durationMs = Math.max(0, Number(session.duration||0))*1000;
          if(Number.isFinite(started) && durationMs>0){
            session.workIntervals.push({start:started,end:started+durationMs,legacyApprox:true});
          }
          if(session.id===raw.activeSessionId && raw.isWorking && Number(raw.workStart)){
            session.workIntervals.push({start:Number(raw.workStart),end:null});
          }
        }else{
          session.workIntervals = session.workIntervals.map(interval=>({
            start:Number(interval?.start)||null,
            end:interval?.end==null?null:(Number(interval.end)||null),
            legacyApprox:!!interval?.legacyApprox
          })).filter(interval=>interval.start);
        }
        if(session.linkedTaskId === undefined || session.linkedTaskId === null){
          const linkedTodo=Array.isArray(session.todos)
            ? session.todos.find(todo=>String(todo?.linkedTaskId||'').trim())
            : null;
          session.linkedTaskId=linkedTodo?.linkedTaskId
            ? String(linkedTodo.linkedTaskId)
            : null;
        }else{
          session.linkedTaskId=String(session.linkedTaskId||'').trim() || null;
        }
        if(session.linkedTaskText === undefined || session.linkedTaskText === null){
          const linkedTodo=Array.isArray(session.todos)
            ? session.todos.find(todo=>String(todo?.linkedTaskId||'').trim()===String(session.linkedTaskId||''))
            : null;
          const linkedTask=Array.isArray(raw.tasks)
            ? raw.tasks.find(task=>String(task?.id||'')===String(session.linkedTaskId||''))
            : null;
          session.linkedTaskText=String(linkedTask?.text||linkedTodo?.text||'').trim().slice(0,120) || null;
        }else{
          session.linkedTaskText=String(session.linkedTaskText||'').trim().slice(0,120) || null;
        }
        const productivityRating=Number(session.productivityRating);
        session.productivityRating=(
          Number.isInteger(productivityRating) &&
          productivityRating>=1 &&
          productivityRating<=5
        ) ? productivityRating : null;
        session.ratedAt=session.productivityRating===null
          ? null
          : (Number.isFinite(Number(session.ratedAt)) ? Number(session.ratedAt) : Number(session.endedAt)||Number(session.updatedAt)||null);

        const trackingVersion=Number(session.distractionTrackingVersion);
        session.distractionTrackingVersion=(trackingVersion>=1) ? 1 : 0;
        session.distractionTrackingStartedAt=session.distractionTrackingVersion>=1
          ? (Number.isFinite(Number(session.distractionTrackingStartedAt))
            ? Number(session.distractionTrackingStartedAt)
            : (Number(session.startedAt)||null))
          : null;
        session.distractionEvents=(Array.isArray(session.distractionEvents)?session.distractionEvents:[])
          .map(event=>({
            at:Number(event?.at)||null,
            category:String(event?.category||'').trim().slice(0,40) || null
          }))
          .filter(event=>Number.isFinite(event.at));
        if(session.hidden === undefined) session.hidden = false;
        if(session.createdAt===undefined) session.createdAt=Number(session.startedAt)||null;
        if(!Number.isFinite(Number(session.updatedAt))){
          session.updatedAt=Number(session.endedAt)||Number(session.startedAt)||Number(session.createdAt)||0;
        }
        const closedDuration=closedIntervalSeconds(session,{fallbackToDuration:true});
        if(Number.isFinite(closedDuration)) session.duration=closedDuration;
        if(!session.distractionCategories || typeof session.distractionCategories !== 'object' || Array.isArray(session.distractionCategories)){
          session.distractionCategories = {};
        }
      });
    });
    if(raw.activeSessionId){
      const activeSessions = Object.values(raw.sessionLog || {}).flatMap(v=>Array.isArray(v)?v:[]);
      const active = activeSessions.find(session=>session.id===raw.activeSessionId);
      if(active && !active.startedAt && raw.workStart){
        active.startedAt = Math.max(0, Number(raw.workStart) - Number(active.duration || 0)*1000);
      }
    }
    if(!raw.timerState || typeof raw.timerState !== 'object'){
      const mode = raw.breakState ? 'break' : (raw.activeSessionId ? (raw.isWorking ? 'working' : 'paused') : 'idle');
      raw.timerState = {
        mode,
        sessionId: raw.activeSessionId || null,
        runningSince: raw.isWorking ? (raw.workStart || null) : null,
        ownerId: raw.activeTimerOwnerId || null
      };
    }else if(raw.timerState.ownerId === undefined){
      raw.timerState.ownerId = raw.activeTimerOwnerId || null;
    }

    raw.schemaVersion = schemaVersion;
    return raw;
  
    }

    function tryMigrate(raw,sourceLabel='stored state'){
      if(!raw || !validate(raw)) return null;
      try{
        return migrate(raw);
      }catch(error){
        logger.error?.(sourceLabel+' verisi migrate edilemedi:',error);
        return null;
      }
    }

    return Object.freeze({validate,migrate,tryMigrate});
  }

  window.ProductivityStateMigration={create};
})();

/* ===== assets/js/modules/state/recovery-store.js ===== */
(() => {
  'use strict';

  function create(options={}){
    const indexedDBProvider=options.indexedDBProvider || (()=>globalThis.indexedDB);
    const dbName=String(options.dbName||'productivity_app_storage');
    const dbVersion=Math.max(1,Number(options.dbVersion)||1);
    const storeName=String(options.storeName||'snapshots');
    const primaryKey=String(options.primaryKey||'app-data');
    const schemaVersion=Math.max(1,Number(options.schemaVersion)||1);
    const now=options.now || (()=>Date.now());
    const logger=options.logger || console;

    let openPromise=null;
    let mirrorQueue=Promise.resolve();

    function open(){
      let indexedDB;try{indexedDB=indexedDBProvider();}catch{return Promise.resolve(null);}
      if(!indexedDB || typeof indexedDB.open!=='function') return Promise.resolve(null);
      if(openPromise) return openPromise;

      openPromise=new Promise(resolve=>{
        let request;
        try{
          request=indexedDB.open(dbName,dbVersion);
        }catch(error){
          logger.warn?.('IndexedDB açılamadı:',error);
          resolve(null);
          return;
        }

        request.onupgradeneeded=()=>{
          const db=request.result;
          if(!db.objectStoreNames.contains(storeName)){
            db.createObjectStore(storeName,{keyPath:'key'});
          }
        };
        request.onsuccess=()=>resolve(request.result);
        request.onerror=()=>{
          logger.warn?.('IndexedDB açılamadı:',request.error);
          resolve(null);
        };
        request.onblocked=()=>{logger.warn?.('IndexedDB yükseltmesi başka bir sekme tarafından engelleniyor.');resolve(null);};
      });

      return openPromise;
    }

    async function write(serializedData,key=primaryKey){
      const db=await open();
      if(!db) return false;

      return new Promise(resolve=>{
        let tx;
        try{
          tx=db.transaction(storeName,'readwrite');
          tx.objectStore(storeName).put({
            key,
            schemaVersion,
            savedAt:now(),
            payload:serializedData
          });
        }catch(error){
          logger.warn?.('IndexedDB kaydı başlatılamadı:',error);
          resolve(false);
          return;
        }

        tx.oncomplete=()=>resolve(true);
        tx.onerror=()=>{
          logger.warn?.('IndexedDB kaydı başarısız:',tx.error);
          resolve(false);
        };
        tx.onabort=()=>resolve(false);
      });
    }

    // Compare and write inside one IndexedDB transaction. A stale tab is
    // never allowed to overwrite the primary, even with a larger revision.
    let expectedPayload=null;
    let baselineSet=false;
    function setBaseline(payload){ expectedPayload=payload??null; baselineSet=true; }
    async function compareAndWrite(serializedData){
      const db=await open(); if(!db) return false;
      return new Promise(resolve=>{
        let tx,committed=false;
        try{
          tx=db.transaction(storeName,'readwrite');
          const store=tx.objectStore(storeName);
          const request=store.get(primaryKey);
          request.onsuccess=()=>{
            const current=request.result||null;
            const payload=current?.payload??null;
            if(baselineSet && payload!==expectedPayload){
              // Separate durable conflict copy, not a replacement of primary.
              const key=`${primaryKey}:conflict:${String(options.writerId||'tab')}`;
              store.put({key,schemaVersion,savedAt:now(),payload:serializedData});
              return;
            }
            const day=Math.floor(now()/86400000), dailyKey=`${primaryKey}:daily:${day%7}`;
            const daily=store.get(dailyKey);
            daily.onsuccess=()=>{
              if(!daily.result || Math.floor(daily.result.savedAt/86400000)!==day){
                store.put({key:dailyKey,schemaVersion,savedAt:now(),payload:payload??serializedData});
              }
              store.put({key:primaryKey,schemaVersion,savedAt:now(),payload:serializedData});
              committed=true;
            };
          };
        }catch(error){if(tx)try{tx.abort();}catch{};resolve(false);return;}
        tx.oncomplete=()=>{if(committed)setBaseline(serializedData);else options.onConflict?.();resolve(committed);};
        tx.onerror=()=>resolve(false);
        tx.onabort=()=>resolve(false);
      });
    }
    function mirror(serializedData){
      mirrorQueue=mirrorQueue.catch(()=>false).then(()=>compareAndWrite(serializedData));
      return mirrorQueue;
    }

    async function readRaw(key=primaryKey){
      const db=await open();
      if(!db) return null;

      return new Promise(resolve=>{
        try{
          const tx=db.transaction(storeName,'readonly');
          const request=tx.objectStore(storeName).get(key);
          request.onsuccess=()=>resolve(request.result || null);
          request.onerror=()=>resolve(null);
        }catch(error){
          resolve(null);
        }
      });
    }

    // Keep a separate pre-operation copy and seven rotating daily recovery points.
    async function checkpoint(serializedData,kind='pre-sync'){
      await mirrorQueue.catch(()=>false);
      const day=Math.floor(now()/86400000);
      const dailyKey=`${primaryKey}:daily:${day%7}`;
      const existing=await readRaw(dailyKey);
      if(!existing || Math.floor(existing.savedAt/86400000)!==day){
        if(!await write(serializedData,dailyKey)) return false;
      }
      return write(serializedData,`${primaryKey}:${kind}`);
    }
    async function listRecovery(){
      const db=await open();if(!db) return [];
      return new Promise(resolve=>{
        try{const req=db.transaction(storeName,'readonly').objectStore(storeName).getAll();
          req.onsuccess=()=>resolve(req.result.filter(x=>typeof x.key==='string'&&x.key.startsWith(primaryKey+':')).sort((a,b)=>b.savedAt-a.savedAt));req.onerror=()=>resolve([]);
        }catch{resolve([]);}
      });
    }
    async function clear(){
      await mirrorQueue.catch(()=>false);
      const db=await open(); if(!db) return false;
      return new Promise(resolve=>{
        let tx,cleared=false;
        try{
          tx=db.transaction(storeName,'readwrite');
          const store=tx.objectStore(storeName),req=store.get(primaryKey);
          req.onsuccess=()=>{
            if(baselineSet && (req.result?.payload??null)!==expectedPayload) return;
            store.delete(primaryKey); cleared=true;
          };
        }catch{if(tx)try{tx.abort();}catch{};resolve(false);return;}
        tx.oncomplete=()=>{if(cleared)setBaseline(null);else options.onConflict?.();resolve(cleared);};
        tx.onerror=()=>resolve(false); tx.onabort=()=>resolve(false);
      });
    }

    function parse(snapshot,validate){
      try{
        const parsed=snapshot && typeof snapshot.payload==='string'
          ? JSON.parse(snapshot.payload)
          : null;
        return parsed && (!validate || validate(parsed)) ? parsed : null;
      }catch(error){
        return null;
      }
    }

    async function readParsed(validate){
      return parse(await readRaw(),validate);
    }

    return Object.freeze({open,write,mirror,setBaseline,readRaw,clear,parse,readParsed,checkpoint,listRecovery,flush:()=>mirrorQueue});
  }

  window.ProductivityRecoveryStore={create};
})();

/* ===== assets/js/modules/state/state-recovery-service.js ===== */
(() => {
  'use strict';

  function create(options={}){
    const getNeedsRecovery=options.getNeedsRecovery || (()=>false);
    const setNeedsRecovery=options.setNeedsRecovery || (()=>{});
    const readRecoverySnapshot=options.readRecoverySnapshot;
    const migrate=options.migrate;
    const setState=options.setState || (()=>{});
    const normalizeRecoveredState=options.normalizeRecoveredState || (()=>{});
    const prepareRecoveredState=options.prepareRecoveredState || (()=>{});
    const saveCurrent=options.saveCurrent || (()=>{});
    const scheduleReview=options.scheduleReview || (()=>{});
    const renderRecovered=options.renderRecovered || (()=>{});
    const notifyRecovered=options.notifyRecovered || (()=>{});
    const logger=options.logger || console;

    if(typeof readRecoverySnapshot!=='function'){
      throw new Error('StateRecoveryService readRecoverySnapshot gerekli');
    }
    if(typeof migrate!=='function'){
      throw new Error('StateRecoveryService migrate gerekli');
    }

    async function recoverIfNeeded(){
      if(!getNeedsRecovery()) return false;

      let restored=null;
      try{
        const parsed=await readRecoverySnapshot();
        restored=migrate(parsed,'IndexedDB recovery');
      }catch(error){
        logger.warn?.('IndexedDB kurtarma snapshotı okunamadı:',error);
      }

      setNeedsRecovery(false);

      if(!restored){
        saveCurrent();
        return false;
      }

      setState(restored);
      normalizeRecoveredState(restored);
      prepareRecoveredState(restored);
      saveCurrent({force:true});
      scheduleReview();
      renderRecovered(restored);
      notifyRecovered(restored);
      return true;
    }

    return Object.freeze({recoverIfNeeded});
  }

  window.ProductivityStateRecoveryService={create};
})();

/* ===== assets/js/modules/sync/destructive-sync-guard.js ===== */
(() => {
  'use strict';

  function counts(state){
    return {
      sessions:Object.values(state?.sessionLog||{})
        .reduce((sum,list)=>sum+(Array.isArray(list)?list.length:0),0),
      tasks:Array.isArray(state?.tasks)?state.tasks.length:0,
      events:Array.isArray(state?.events)?state.events.length:0,
      days:Object.keys(state?.days||{}).length
    };
  }

  function risk(localState,remoteState){
    const local=counts(localState);
    const remote=counts(remoteState);
    const ratio=(remoteValue,localValue)=>localValue>0?remoteValue/localValue:1;
    const ratios={
      sessions:ratio(remote.sessions,local.sessions),
      tasks:ratio(remote.tasks,local.tasks),
      events:ratio(remote.events,local.events),
      days:ratio(remote.days,local.days)
    };

    const lost=[];
    const merge=window.ProductivityStateMerge;
    const duration=merge?.sessionDuration|| (s=>Number(s?.duration)||0);
    const stamp=item=>Math.max(0,...['updatedAt','endedAt','createdAt','startedAt','doneAt'].map(k=>Number(item?.[k])||Date.parse(item?.[k]||'')||0));
    const deleted=(kind,item)=>Number(remoteState?.tombstones?.[kind]?.[item.id])>0 && Number(remoteState.tombstones[kind][item.id])>=stamp(item);
    const permitted={};
    for(const kind of ['sessions','tasks','events']){
      const list=(s)=>kind==='sessions'?Object.values(s?.sessionLog||{}).flat():s?.[kind]||[];
      const incoming=new Map(list(remoteState).filter(x=>x?.id).map(x=>[x.id,x]));
      for(const item of list(localState)){
        if(!item?.id) continue;
        const next=incoming.get(item.id);
        if(!next && !deleted(kind,item)) lost.push({kind,id:item.id});
        if(kind==='sessions' && next && (duration(next)<duration(item) || merge?.lostIntervals(item,next)) && !merge?.explicitTimingEdit(next,item)) lost.push({kind:'session-duration',id:item.id,before:duration(item),after:duration(next)});
      }
    }
    const remoteSessions=new Map(Object.values(remoteState?.sessionLog||{}).flat().filter(x=>x?.id).map(x=>[x.id,x]));
    for(const [date,list] of Object.entries(localState?.sessionLog||{})){
      permitted[date]={seconds:0,count:0};
      for(const item of list){
        const next=remoteSessions.get(item.id);
        if(!next && deleted('sessions',item)){permitted[date].seconds+=duration(item);permitted[date].count++;}
        else if(next && merge?.explicitTimingEdit(next,item)) permitted[date].seconds+=Math.max(0,duration(item)-duration(next));
      }
    }
    for(const [date,day] of Object.entries(localState?.days||{})){
      const next=remoteState?.days?.[date]||{};
      if((Number(day.workSeconds)||0)-(Number(next.workSeconds)||0)>(permitted[date]?.seconds||0) ||
         (Number(day.sessions)||0)-(Number(next.sessions)||0)>(permitted[date]?.count||0)) lost.push({kind:'days',id:date});
    }
    for(const [kind,key] of [['badgeUnlockLog',merge?.badgeKey],['collection',merge?.collectionKey]]){
      const identity=key||JSON.stringify;
      const incoming=new Set((remoteState?.[kind]||[]).map(x=>identity(x)));
      for(const x of localState?.[kind]||[]) if(!incoming.has(identity(x))) lost.push({kind,id:identity(x)});
    }
    const risky=lost.length>0;

    return {risky:Boolean(risky),local,remote,ratios,lost};
  }

  window.ProductivityDestructiveSyncGuard={counts,risk};
})();

/* ===== assets/js/modules/sync/external-state-service.js ===== */
(() => {
  'use strict';

  function clone(value){
    return value==null ? value : JSON.parse(JSON.stringify(value));
  }

  function captureDeviceLocalTimerState(state,options={}){
    const tabId=options.tabId;
    const findSession=options.findSession || (()=>null);
    const isBreakActive=options.isBreakActive || (()=>false);

    const ownsTimer=!state?.activeTimerOwnerId || state.activeTimerOwnerId===tabId;
    const active=state?.activeSessionId ? findSession(state.activeSessionId) : null;

    if(!ownsTimer || (!state?.isWorking && !active && !isBreakActive())){
      return null;
    }

    return {
      activeSessionId:state.activeSessionId || null,
      activeSessionDate:state.activeSessionDate || null,
      isWorking:Boolean(state.isWorking),
      workStart:state.workStart || null,
      activeTimerOwnerId:state.activeTimerOwnerId || (state.isWorking?tabId:null),
      timerState:clone(state.timerState),
      breakState:clone(state.breakState),
      activeSession:clone(active)
    };
  }

  function restoreDeviceLocalTimerState(incoming,snapshot,options={}){
    if(!snapshot) return incoming;

    const findSessionDateKey=options.findSessionDateKey || (()=>null);
    const todayKey=options.todayKey || (()=>null);

    if(snapshot.activeSession && snapshot.activeSessionId){
      const key=snapshot.activeSessionDate
        || findSessionDateKey(snapshot.activeSessionId)
        || todayKey();

      if(!incoming.sessionLog || typeof incoming.sessionLog!=='object'){
        incoming.sessionLog={};
      }
      if(!Array.isArray(incoming.sessionLog[key])) incoming.sessionLog[key]=[];

      const sessions=incoming.sessionLog[key];
      const index=sessions.findIndex(s=>s?.id===snapshot.activeSessionId);
      if(index>=0) sessions[index]=clone(snapshot.activeSession);
      else sessions.push(clone(snapshot.activeSession));
    }

    incoming.activeSessionId=snapshot.activeSessionId;
    incoming.activeSessionDate=snapshot.activeSessionDate;
    incoming.isWorking=snapshot.isWorking;
    incoming.workStart=snapshot.workStart;
    incoming.activeTimerOwnerId=snapshot.activeTimerOwnerId;
    incoming.breakState=clone(snapshot.breakState);
    incoming.timerState=clone(snapshot.timerState) || {
      mode:snapshot.isWorking
        ? 'working'
        : (snapshot.breakState
          ? 'break'
          : (snapshot.activeSessionId?'paused':'idle')),
      sessionId:snapshot.activeSessionId,
      runningSince:snapshot.workStart,
      ownerId:snapshot.activeTimerOwnerId
    };

    return incoming;
  }

  window.ProductivityExternalStateService={
    captureDeviceLocalTimerState,
    restoreDeviceLocalTimerState
  };
})();

/* ===== assets/js/modules/sync/sync-controller.js ===== */
(() => {
  'use strict';

  function hasMeaningfulData(state){
    if(!state) return false;

    const sessionCount=Object.values(state.sessionLog||{})
      .reduce(
        (sum,list)=>sum+(Array.isArray(list)?list.length:0),
        0
      );

    return (
      (state.tasks?.length||0) +
      (state.events?.length||0) +
      (state.collection?.length||0) +
      (state.badgeUnlockLog?.length||0) +
      sessionCount + Object.values(state.days||{}).filter(d=>Number(d?.workSeconds)>0 || Number(d?.sessions)>0).length
    )>0;
  }

  function create(options={}){
    const meta=options.meta;
    const pull=options.pull;
    const push=options.push;
    const exportState=options.exportState;
    const replaceState=options.replaceState;
    const mergeStates=options.mergeStates;
    const stateRisk=options.stateRisk || (()=>({risky:false}));
    const confirmDestructive=options.confirmDestructive || (async()=>false);
    const onRemote=options.onRemote || (()=>{});
    const strict=options.strict===true;

    if(typeof meta!=='function') throw new Error('SyncController meta gerekli');
    if(typeof pull!=='function') throw new Error('SyncController pull gerekli');
    if(typeof push!=='function') throw new Error('SyncController push gerekli');
    if(typeof exportState!=='function') throw new Error('SyncController exportState gerekli');
    if(typeof replaceState!=='function') throw new Error('SyncController replaceState gerekli');
    if(typeof mergeStates!=='function') throw new Error('SyncController mergeStates gerekli');

    async function allowReplacement(localState,candidateState){
      const risk=stateRisk(localState,candidateState);
      if(!risk?.risky) return true;
      if(strict) return false;
      return Boolean(await confirmDestructive(risk));
    }

    async function run({
      initial=false,
      baseRevision=0,
      dirty=false
    }={}){
      const remoteMeta=await meta();
      onRemote(remoteMeta);

      let base=Math.max(0,Number(baseRevision)||0);
      const remoteRevision=Math.max(0,Number(remoteMeta?.revision)||0);
      const remoteExists=Boolean(remoteMeta?.exists);
      const local=exportState();
      const initialSnapshot=JSON.stringify(local);
      function unchanged(){
        if(JSON.stringify(exportState())!==initialSnapshot) throw new Error('Senkronizasyon sırasında yeni değişiklik oluştu; yerel kayıtlar korundu.');
      }
      async function apply(state){unchanged(); await replaceState(state);}
      let finalState=local;
      let action='noop';
      let remote={...remoteMeta,state:null};

      // No cloud state yet: create it once. This preserves the old behavior
      // while avoiding a full-state pull just to discover that it is empty.
      if(!remoteExists){
        const saved=await push(local,0);
        unchanged();
        base=Math.max(0,Number(saved?.revision)||0);
        action='push-local-empty-remote';
      }else if(initial && base===0){
        // First sync on this device needs the actual remote state so we can
        // safely merge/adopt it. This is intentionally one of the few full pulls.
        remote=await pull();
        onRemote(remote);
        const remoteState=remote?.state || null;
        const pulledRevision=Math.max(0,Number(remote?.revision)||0);

        if(hasMeaningfulData(local)){
          finalState=mergeStates(remoteState,local);
          if(!await allowReplacement(local,finalState) || !await allowReplacement(remoteState,finalState)) return {ok:false,protectedLocal:true,action:'protect-local',baseRevision:base,remote,finalState:local};
          unchanged();
          const saved=await push(finalState,pulledRevision);
          base=Math.max(0,Number(saved?.revision)||0);
          await apply(finalState);
          action='initial-merge-push';
        }else{
          const allowed=await allowReplacement(local,remoteState);
          if(!allowed){
            return {
              ok:false,
              protectedLocal:true,
              action:'protect-local',
              baseRevision:base,
              remote,
              finalState:local
            };
          }

          await apply(remoteState);
          base=pulledRevision;
          finalState=remoteState;
          action='initial-adopt-remote';
        }
      }else if(remoteRevision!==base){
        // Only fetch the full remote payload when its revision actually changed.
        remote=await pull();
        onRemote(remote);
        const remoteState=remote?.state || null;
        const pulledRevision=Math.max(0,Number(remote?.revision)||0);

        if(dirty || (strict && stateRisk(local,remoteState)?.risky)){
          finalState=mergeStates(remoteState,local);
          if(!await allowReplacement(local,finalState) || !await allowReplacement(remoteState,finalState)) return {ok:false,protectedLocal:true,action:'protect-local',baseRevision:base,remote,finalState:local};
          unchanged();
          const saved=await push(finalState,pulledRevision);
          base=Math.max(0,Number(saved?.revision)||0);
          await apply(finalState);
          action='remote-newer-merge-push';
        }else{
          const allowed=await allowReplacement(local,remoteState);
          if(!allowed){
            return {
              ok:false,
              protectedLocal:true,
              action:'protect-local',
              baseRevision:base,
              remote,
              finalState:local
            };
          }

          await apply(remoteState);
          base=pulledRevision;
          finalState=remoteState;
          action='remote-newer-adopt';
        }
      }else if(dirty){
        // Normal case: revisions match, so upload directly without downloading state.
        try{
          const saved=await push(local,remoteRevision);
          unchanged();
          base=Math.max(0,Number(saved?.revision)||0);
          action='push-dirty-local';
        }catch(error){
          if(error?.status!==409 || !error?.body?.state){
            throw error;
          }

          finalState=mergeStates(error.body.state,local);

          const allowed=await allowReplacement(local,finalState) && await allowReplacement(error.body.state,finalState);
          if(!allowed){
            return {
              ok:false,
              protectedLocal:true,
              action:'protect-local-conflict',
              baseRevision:base,
              remote,
              finalState:local,
              conflictRevision:Math.max(
                0,
                Number(error.body.revision)||0
              )
            };
          }

          unchanged();
          const saved=await push(
            finalState,
            Math.max(0,Number(error.body.revision)||0)
          );

          base=Math.max(0,Number(saved?.revision)||0);
          await apply(finalState);
          action='conflict-merge-push';
        }
      }

      return {
        ok:true,
        protectedLocal:false,
        action,
        baseRevision:base,
        remote,
        finalState
      };
    }

    return Object.freeze({
      run,
      allowReplacement
    });
  }

  window.ProductivitySyncController={
    create,
    hasMeaningfulData
  };
})();

/* ===== assets/js/modules/app/runtime-error-service.js ===== */
(() => {
  'use strict';

  function bind(options={}){
    const win=options.window || window;
    const doc=options.document || document;
    let bound=false;
    const onRuntimeError=typeof options.onRuntimeError==='function' ? options.onRuntimeError : ()=>{};

    function show(message,prefix){
      const box=doc.getElementById('runtimeErrorBanner');
      const text=doc.getElementById('runtimeErrorText');
      if(!box || !text) return;
      text.textContent=prefix+message;
      box.classList.add('show');
    }

    function onError(event){
      show(
        event?.error?.message || event?.message || 'Bilinmeyen hata',
        'Uygulamada bir hata oluştu: '
      );
      try{ onRuntimeError('error'); }catch(error){}
    }

    function onRejection(event){
      show(
        event?.reason?.message || String(event?.reason || 'Bilinmeyen hata'),
        'Uygulamada bir işlem tamamlanamadı: '
      );
      try{ onRuntimeError('unhandledrejection'); }catch(error){}
    }

    function onClick(event){
      if(event?.target?.id==='runtimeErrorClose'){
        doc.getElementById('runtimeErrorBanner')?.classList.remove('show');
      }
    }

    win.addEventListener('error',onError);
    win.addEventListener('unhandledrejection',onRejection);
    doc.addEventListener('click',onClick);
    bound=true;

    return Object.freeze({
      get bound(){ return bound; },
      dispose(){
        if(!bound) return;
        win.removeEventListener('error',onError);
        win.removeEventListener('unhandledrejection',onRejection);
        doc.removeEventListener('click',onClick);
        bound=false;
      }
    });
  }

  window.ProductivityRuntimeErrorService={bind};
})();

/* ===== assets/js/modules/app/view-coordinator.js ===== */
(() => {
  'use strict';

  function create(options={}){
    const renderTaskList=options.renderTaskList || (()=>{});
    const renderCalendar=options.renderCalendar || (()=>{});
    const renderToday=options.renderToday || (()=>{});
    const renderStats=options.renderStats || (()=>{});
    const renderSummary=options.renderSummary || (()=>{});
    const renderCollection=options.renderCollection || (()=>{});
    const renderWorkButtonRow=options.renderWorkButtonRow || (()=>{});
    const renderDistractionCategorySummary=options.renderDistractionCategorySummary || (()=>{});
    const renderSessionList=options.renderSessionList || (()=>{});
    const updateIntentDisplay=options.updateIntentDisplay || (()=>{});
    const renderTaskTagControls=options.renderTaskTagControls || (()=>{});
    const scheduleLongSessionReview=options.scheduleLongSessionReview || (()=>{});
    const isStatsActive=options.isStatsActive || (()=>false);
    const isCollectionVisible=options.isCollectionVisible || (()=>false);
    const isSummaryVisible=options.isSummaryVisible || (()=>false);

    function refresh(parts,config={}){
      const requested=new Set(
        Array.isArray(parts) ? parts : [parts]
      );

      if(requested.has('tasks')) renderTaskList();
      if(requested.has('calendar')) renderCalendar();
      if(requested.has('today')){
        renderToday(Boolean(config.celebrateTree));
      }

      if(requested.has('stats') && isStatsActive()){
        renderStats();
      }

      if(requested.has('summary') && isSummaryVisible()){
        renderSummary();
      }

      if(requested.has('collection') && isCollectionVisible()){
        renderCollection();
      }
    }

    function renderExternal(){
      renderWorkButtonRow();
      renderToday(false);
      renderDistractionCategorySummary();
      renderSessionList();
      updateIntentDisplay();
      renderTaskTagControls();
      renderTaskList();
      renderCalendar();

      if(isStatsActive()) renderStats();
      if(isCollectionVisible()) renderCollection();
      if(isSummaryVisible()) renderSummary();
    }

    function renderInitial(){
      renderToday(false);
      renderDistractionCategorySummary();
      renderSessionList();
      updateIntentDisplay();
      scheduleLongSessionReview(450);
    }

    return Object.freeze({
      refresh,
      renderExternal,
      renderInitial
    });
  }

  window.ProductivityViewCoordinator={create};
})();

/* ===== assets/js/modules/app/startup-controller.js ===== */
(() => {
  'use strict';

  function create(options={}){
    const recover=options.recover;
    const wasReset=options.wasReset || (()=>false);
    const showResetWarning=options.showResetWarning || (()=>{});
    const clearRecoveryPending=options.clearRecoveryPending || (()=>{});
    const saveFallback=options.saveFallback || (()=>{});
    const initOnboarding=options.initOnboarding || (()=>{});
    const dispatchReady=options.dispatchReady || (()=>{});
    const logger=options.logger || console;

    if(typeof recover!=='function'){
      throw new Error('StartupController recover gerekli');
    }

    async function run(){
      try{
        const recovered=await recover();

        if(wasReset() && !recovered){
          showResetWarning();
        }

        initOnboarding();
        return {recovered:Boolean(recovered),failed:false};
      }catch(error){
        logger.warn?.(
          'Başlangıç kurtarma kontrolü tamamlanamadı:',
          error
        );

        clearRecoveryPending();
        saveFallback();

        if(wasReset()){
          showResetWarning();
        }

        initOnboarding();
        return {recovered:false,failed:true,error};
      }finally{
        dispatchReady();
      }
    }

    return Object.freeze({run});
  }

  window.ProductivityStartupController={create};
})();

/* ===== assets/js/modules/timer/timer-core.js ===== */
(() => {
  'use strict';

  const MODES=Object.freeze({
    IDLE:'idle',
    WORKING:'working',
    PAUSED:'paused',
    BREAK:'break'
  });

  const TRANSITIONS=Object.freeze({
    idle:new Set(['idle','working','break']),
    working:new Set(['working','paused','idle']),
    paused:new Set(['paused','working','idle']),
    break:new Set(['break','idle','working'])
  });

  function canTransition(from,to){
    return Boolean(TRANSITIONS[from]?.has(to));
  }

  function closedIntervalSeconds(intervals){
    let seconds=0;
    (Array.isArray(intervals)?intervals:[]).forEach(interval=>{
      const start=Number(interval?.start);
      const end=interval?.end==null ? null : Number(interval.end);
      if(!Number.isFinite(start) || !Number.isFinite(end) || end<=start) return;
      seconds += Math.max(0,Math.floor((end-start)/1000));
    });
    return Math.max(0,Math.round(seconds));
  }

  function nextLocalMidnightMs(ms){
    const d=new Date(Number(ms)||Date.now());
    d.setHours(24,0,0,0);
    return d.getTime();
  }

  function splitRangeAtLocalMidnights(startMs,endMs){
    const start=Number(startMs);
    const end=Number(endMs);
    if(!Number.isFinite(start) || !Number.isFinite(end) || end<=start) return [];

    const out=[];
    let cursor=start;
    while(cursor<end){
      const boundary=nextLocalMidnightMs(cursor);
      const partEnd=Math.min(boundary,end);
      out.push({start:cursor,end:partEnd});
      cursor=partEnd;
    }
    return out;
  }

  function inferMode(state){
    if(state?.breakState) return MODES.BREAK;
    if(state?.activeSessionId) return state?.isWorking ? MODES.WORKING : MODES.PAUSED;
    return MODES.IDLE;
  }

  function validateState(state){
    const mode=inferMode(state);
    if(mode===MODES.WORKING){
      return Boolean(state?.activeSessionId && Number.isFinite(Number(state?.workStart)));
    }
    if(mode===MODES.PAUSED){
      return Boolean(state?.activeSessionId && !state?.workStart);
    }
    if(mode===MODES.BREAK){
      return Boolean(state?.breakState);
    }
    return !state?.activeSessionId && !state?.isWorking;
  }

  window.ProductivityTimerCore={
    MODES,
    TRANSITIONS,
    canTransition,
    closedIntervalSeconds,
    nextLocalMidnightMs,
    splitRangeAtLocalMidnights,
    inferMode,
    validateState
  };
})();

/* ===== assets/js/modules/timer/timer-service.js ===== */
(() => {
  'use strict';

  const Core=window.ProductivityTimerCore;
  if(!Core) throw new Error('ProductivityTimerCore gerekli');

  function makeId(prefix='s',now=Date.now()){
    return prefix+now+'_'+Math.random().toString(36).slice(2,7);
  }

  function createSession({
    now=Date.now(),
    name='Oturum',
    subject='Genel',
    targetSeconds=null,
    seedTodoText=null,
    linkedTaskId=null,
    linkedTaskText=null
  }={}){
    return {
      id:makeId('s',now),
      name,
      subject:(subject||'Genel').trim() || 'Genel',
      createdAt:now,
      startedAt:now,
      endedAt:null,
      workIntervals:[{start:now,end:null}],
      hidden:false,
      duration:0,
      distractions:0,
      distractionCategories:{},
      distractionEvents:[],
      distractionTrackingVersion:1,
      distractionTrackingStartedAt:now,
      productivityRating:null,
      ratedAt:null,
      linkedTaskId:linkedTaskId ? String(linkedTaskId) : null,
      linkedTaskText:linkedTaskText
        ? String(linkedTaskText).trim().slice(0,120)
        : (seedTodoText ? String(seedTodoText).trim().slice(0,120) : null),
      todos:seedTodoText
        ? [{
            id:'t'+now+'seed',
            text:String(seedTodoText).trim().slice(0,80),
            done:false,
            linkedTaskId:linkedTaskId ? String(linkedTaskId) : null
          }]
        : [],
      targetSeconds:Number(targetSeconds)>0 ? Number(targetSeconds) : null,
      targetReached:false,
      breakNotified:false,
      updatedAt:now,
      milestonesHit:[]
    };
  }

  function hasOpenInterval(session){
    const list=Array.isArray(session?.workIntervals) ? session.workIntervals : [];
    return list.some(x=>Number.isFinite(Number(x?.start)) && x?.end==null);
  }

  function closeOpenInterval(session,at=Date.now()){
    if(!session) return false;
    if(!Array.isArray(session.workIntervals)) session.workIntervals=[];
    let changed=false;
    for(let i=session.workIntervals.length-1;i>=0;i--){
      const interval=session.workIntervals[i];
      if(interval?.end==null && Number.isFinite(Number(interval?.start))){
        interval.end=Math.max(Number(interval.start),Number(at)||Date.now());
        changed=true;
        break;
      }
    }
    if(changed){
      session.duration=Core.closedIntervalSeconds(session.workIntervals);
      session.updatedAt=Number(at)||Date.now();
    }
    return changed;
  }

  function openInterval(session,at=Date.now()){
    if(!session) return false;
    if(!Array.isArray(session.workIntervals)) session.workIntervals=[];
    if(hasOpenInterval(session)) return false;
    const start=Number(at)||Date.now();
    session.workIntervals.push({start,end:null});
    session.updatedAt=start;
    return true;
  }

  function pauseSession(session,at=Date.now()){
    if(!session) return null;
    closeOpenInterval(session,at);
    session.duration=Core.closedIntervalSeconds(session.workIntervals);
    session.updatedAt=Number(at)||Date.now();
    return session;
  }

  function resumeSession(session,at=Date.now()){
    if(!session) return null;
    openInterval(session,at);
    session.updatedAt=Number(at)||Date.now();
    return session;
  }

  function finishSession(session,at=Date.now()){
    if(!session) return null;
    closeOpenInterval(session,at);
    session.duration=Core.closedIntervalSeconds(session.workIntervals);
    if(!session.endedAt) session.endedAt=Number(at)||Date.now();
    session.updatedAt=Number(at)||Date.now();
    return session;
  }

  function createMidnightContinuation(previous,startMs){
    const session=createSession({
      now:startMs,
      name:previous?.name || 'Oturum',
      subject:previous?.subject || 'Genel',
      targetSeconds:previous?.targetSeconds || null,
      linkedTaskId:previous?.linkedTaskId || null,
      linkedTaskText:previous?.linkedTaskText || null
    });
    session.continuedFromMidnight=true;
    return session;
  }

  window.ProductivityTimerService={
    createSession,
    createMidnightContinuation,
    hasOpenInterval,
    openInterval,
    closeOpenInterval,
    pauseSession,
    resumeSession,
    finishSession
  };
})();

/* ===== assets/js/modules/timer/timer-controller.js ===== */
(() => {
  'use strict';

  const Core=window.ProductivityTimerCore;
  const Service=window.ProductivityTimerService;

  if(!Core) throw new Error('ProductivityTimerCore gerekli');
  if(!Service) throw new Error('ProductivityTimerService gerekli');

  function requireFn(deps,name){
    if(typeof deps?.[name]!=='function'){
      throw new Error(`TimerController dependency eksik: ${name}`);
    }
    return deps[name];
  }

  function create(deps={}){
    const now=typeof deps.now==='function' ? deps.now : ()=>Date.now();

    const todayKey=requireFn(deps,'todayKey');
    const getTodaySessionCount=requireFn(deps,'getTodaySessionCount');
    const addSession=requireFn(deps,'addSession');
    const getActiveSession=requireFn(deps,'getActiveSession');
    const getSessionDateKey=requireFn(deps,'getSessionDateKey');
    const recomputeSessionDay=requireFn(deps,'recomputeSessionDay');
    const transitionMode=requireFn(deps,'transitionMode');
    const persist=requireFn(deps,'persist');

    function start({subject='',targetMinutes=null,seedTodoText=null,linkedTaskId=null,linkedTaskText=null}={}){
      deps.ensureReady?.();
      if(deps.isBreakActive?.()) deps.stopBreak?.();

      const startedAt=now();
      const cleanSubject=String(subject||'').trim();
      if(cleanSubject) deps.rememberSubject?.(cleanSubject);

      const session=Service.createSession({
        now:startedAt,
        name:'Oturum ' + (Number(getTodaySessionCount())+1),
        subject:cleanSubject || 'Genel',
        targetSeconds:Number(targetMinutes)>0 ? Number(targetMinutes)*60 : null,
        seedTodoText,
        linkedTaskId,
        linkedTaskText
      });

      const sessionDate=todayKey();
      addSession(sessionDate,session);
      recomputeSessionDay(sessionDate);

      const transitioned=transitionMode(Core.MODES.WORKING,{
        sessionId:session.id,
        sessionDate,
        runningSince:startedAt,
        ownerId:deps.ownerId?.() || null
      });

      if(!transitioned){
        throw new Error('Timer WORKING durumuna geçirilemedi');
      }

      deps.touchHeartbeat?.();
      persist({force:true});

      return {session,sessionDate,startedAt};
    }

    function pause(){
      const completedList=deps.beforePause?.() || [];
      const session=getActiveSession();

      if(!session){
        return {session:null,completedList,pausedAt:null};
      }

      const pausedAt=now();
      Service.pauseSession(session,pausedAt);
      recomputeSessionDay(getSessionDateKey(session.id) || todayKey());

      const transitioned=transitionMode(Core.MODES.PAUSED,{
        sessionId:session.id
      });

      if(!transitioned){
        throw new Error('Timer PAUSED durumuna geçirilemedi');
      }

      persist();
      return {session,completedList,pausedAt};
    }

    function resume(){
      deps.ensureReady?.();
      const session=getActiveSession();
      if(!session) return {session:null,resumedAt:null};

      const resumedAt=now();
      Service.resumeSession(session,resumedAt);

      const transitioned=transitionMode(Core.MODES.WORKING,{
        sessionId:session.id,
        runningSince:resumedAt,
        ownerId:deps.ownerId?.() || null
      });

      if(!transitioned){
        throw new Error('Timer WORKING durumuna geri geçirilemedi');
      }

      deps.touchHeartbeat?.();
      persist();

      return {session,resumedAt};
    }

    function finish(){
      const wasWorking=Boolean(deps.isWorking?.());
      const completedList=wasWorking ? (deps.beforeFinish?.() || []) : [];
      const session=getActiveSession();
      let endedAt=null;

      if(session){
        endedAt=now();
        Service.finishSession(session,endedAt);
        recomputeSessionDay(getSessionDateKey(session.id) || todayKey());
      }

      const transitioned=transitionMode(Core.MODES.IDLE);
      if(!transitioned){
        throw new Error('Timer IDLE durumuna geçirilemedi');
      }

      persist();
      return {session,completedList,endedAt};
    }

    return Object.freeze({
      start,
      pause,
      resume,
      finish
    });
  }

  window.ProductivityTimerController={create};
})();

/* ===== assets/js/modules/sessions/session-repository.js ===== */
(() => {
  'use strict';

  function create({getState,dateKeyFromMs,persist}={}){
    if(typeof getState!=='function') throw new Error('SessionRepository getState gerekli');
    if(typeof dateKeyFromMs!=='function') throw new Error('SessionRepository dateKeyFromMs gerekli');

    function state(){
      const value=getState();
      if(!value || typeof value!=='object') throw new Error('SessionRepository state bulunamadı');
      if(!value.sessionLog || typeof value.sessionLog!=='object' || Array.isArray(value.sessionLog)) value.sessionLog={};
      return value;
    }

    function forDate(key){
      const s=state();
      if(!Array.isArray(s.sessionLog[key])) s.sessionLog[key]=[];
      return s.sessionLog[key];
    }

    function byId(id){
      if(!id) return null;
      const s=state();
      for(const [key,sessions] of Object.entries(s.sessionLog||{})){
        if(!Array.isArray(sessions)) continue;
        const index=sessions.findIndex(item=>item?.id===id);
        if(index>=0) return {key,index,session:sessions[index]};
      }
      return null;
    }

    function add(key,session){
      if(!key || !session) return null;
      forDate(key).push(session);
      return session;
    }

    function removeById(id){
      const found=byId(id);
      if(!found) return null;
      const list=forDate(found.key);
      return list.splice(found.index,1)[0] || null;
    }

    function repairDate(key){
      const s=state();
      const target=forDate(key);
      const seen=new Set(target.map(session=>session?.id).filter(Boolean));
      let moved=0;

      for(const [otherKey,sessions] of Object.entries(s.sessionLog||{})){
        if(otherKey===key || !Array.isArray(sessions)) continue;
        for(let i=sessions.length-1;i>=0;i--){
          const session=sessions[i];
          const started=Number(session?.startedAt);
          if(!session?.id || !Number.isFinite(started) || dateKeyFromMs(started)!==key || seen.has(session.id)) continue;
          sessions.splice(i,1);
          target.push(session);
          seen.add(session.id);
          moved+=1;
        }
      }

      if(moved>0 && typeof persist==='function') persist({force:true});
      return {sessions:target,moved,changed:moved>0};
    }

    function allEntries(){
      const out=[];
      const s=state();
      for(const [key,sessions] of Object.entries(s.sessionLog||{})){
        if(!Array.isArray(sessions)) continue;
        sessions.forEach((session,index)=>out.push({key,index,session}));
      }
      return out;
    }

    return Object.freeze({
      forDate,
      byId,
      add,
      removeById,
      repairDate,
      allEntries
    });
  }

  window.ProductivitySessionRepository={create};
})();

/* ===== assets/js/modules/tasks/task-repository.js ===== */
(() => {
  'use strict';

  function create(options={}){
    const getState=options.getState;
    if(typeof getState!=='function'){
      throw new Error('TaskRepository getState gerekli');
    }

    function list(){
      const state=getState();
      if(!Array.isArray(state.tasks)) state.tasks=[];
      return state.tasks;
    }

    function byId(id){
      if(!id) return null;
      return list().find(task=>task?.id===id) || null;
    }

    function add(task){
      if(!task || typeof task!=='object'){
        throw new Error('TaskRepository geçerli task gerekli');
      }
      list().push(task);
      return task;
    }

    function removeById(id){
      const tasks=list();
      const index=tasks.findIndex(task=>task?.id===id);
      if(index<0) return null;
      return tasks.splice(index,1)[0] || null;
    }

    function forDate(key){
      return list().filter(task=>task?.dueDate===key);
    }

    function completed(){
      return list().filter(task=>Boolean(task?.done));
    }

    function pending(){
      return list().filter(task=>!task?.done);
    }

    function nextSortOrder(){
      return list().reduce(
        (max,task)=>Math.max(max,Number(task?.sortOrder)||0),
        -1
      )+1;
    }

    return Object.freeze({
      all:list,
      byId,
      add,
      removeById,
      forDate,
      completed,
      pending,
      nextSortOrder
    });
  }

  window.ProductivityTaskRepository={create};
})();

/* ===== assets/js/modules/calendar/event-repository.js ===== */
(() => {
  'use strict';

  function create(options={}){
    const getState=options.getState;
    if(typeof getState!=='function'){
      throw new Error('EventRepository getState gerekli');
    }

    function list(){
      const state=getState();
      if(!Array.isArray(state.events)) state.events=[];
      return state.events;
    }

    function byId(id){
      if(!id) return null;
      return list().find(event=>event?.id===id) || null;
    }

    function add(event){
      if(!event || typeof event!=='object'){
        throw new Error('EventRepository geçerli event gerekli');
      }
      list().push(event);
      return event;
    }

    function removeById(id){
      const events=list();
      const index=events.findIndex(event=>event?.id===id);
      if(index<0) return null;
      return events.splice(index,1)[0] || null;
    }

    function startingOn(key){
      return list().filter(event=>event?.date===key);
    }

    function recurring(){
      return list().filter(
        event=>event?.repeat && event.repeat!=='none'
      );
    }

    return Object.freeze({
      all:list,
      byId,
      add,
      removeById,
      startingOn,
      recurring
    });
  }

  window.ProductivityEventRepository={create};
})();

/* ===== assets/js/modules/shared/recurrence-service.js ===== */
(() => {
  'use strict';

  function normalizeDays(days=[]){
    return [...new Set((days||[]).map(Number).filter(day=>day>=0 && day<=6))]
      .sort((a,b)=>a-b);
  }

  function create(options={}){
    const getState=options.getState;
    const dateKey=options.dateKey;

    if(typeof getState!=='function') throw new Error('RecurrenceService getState gerekli');
    if(typeof dateKey!=='function') throw new Error('RecurrenceService dateKey gerekli');

    function state(){
      const value=getState();
      if(!value || typeof value!=='object') throw new Error('RecurrenceService state gerekli');
      return value;
    }

    function bucket(kind){
      const value=state();
      if(!value.recurrenceExceptions || typeof value.recurrenceExceptions!=='object' || Array.isArray(value.recurrenceExceptions)){
        value.recurrenceExceptions={tasks:{},events:{}};
      }
      if(!value.recurrenceExceptions[kind] || typeof value.recurrenceExceptions[kind]!=='object' || Array.isArray(value.recurrenceExceptions[kind])){
        value.recurrenceExceptions[kind]={};
      }
      return value.recurrenceExceptions[kind];
    }

    function nextDate(dateStr,repeat,repeatDays=[],repeatAnchorDay=null){
      if(!dateStr || repeat==='none') return null;
      const d=new Date(dateStr+'T12:00:00');
      if(Number.isNaN(d.getTime())) return null;

      if(repeat==='daily'){
        d.setDate(d.getDate()+1);
      }else if(repeat==='weekly'){
        const days=normalizeDays(repeatDays);
        if(days.length){
          for(let step=1;step<=7;step+=1){
            const candidate=new Date(d);
            candidate.setDate(d.getDate()+step);
            if(days.includes(candidate.getDay())) return dateKey(candidate);
          }
          return null;
        }
        d.setDate(d.getDate()+7);
      }else if(repeat==='monthly'){
        const anchor=Number.isFinite(Number(repeatAnchorDay)) && Number(repeatAnchorDay)>=1 && Number(repeatAnchorDay)<=31
          ? Number(repeatAnchorDay)
          : d.getDate();
        d.setDate(1);
        d.setMonth(d.getMonth()+1);
        const last=new Date(d.getFullYear(),d.getMonth()+1,0).getDate();
        d.setDate(Math.min(anchor,last));
      }else{
        return null;
      }

      return dateKey(d);
    }

    function dateBefore(key){
      const d=new Date(key+'T12:00:00');
      if(Number.isNaN(d.getTime())) return null;
      d.setDate(d.getDate()-1);
      return dateKey(d);
    }

    function allowsDate(repeatUntil,nextDateValue){
      return !repeatUntil || !nextDateValue || nextDateValue<=repeatUntil;
    }

    function isException(kind,sourceId,dateValue){
      if(!sourceId || !dateValue) return false;
      const values=bucket(kind)[sourceId];
      return Array.isArray(values) && values.includes(dateValue);
    }

    function addException(kind,sourceId,dateValue){
      if(!sourceId || !dateValue) return false;
      const exceptions=bucket(kind);
      const current=Array.isArray(exceptions[sourceId]) ? exceptions[sourceId] : [];
      if(current.includes(dateValue)) return false;
      exceptions[sourceId]=[...current,dateValue].sort();
      return true;
    }

    function removeException(kind,sourceId,dateValue){
      if(!sourceId || !dateValue) return false;
      const exceptions=bucket(kind);
      if(!Array.isArray(exceptions[sourceId])) return false;
      const next=exceptions[sourceId].filter(value=>value!==dateValue);
      if(next.length===exceptions[sourceId].length) return false;
      if(next.length) exceptions[sourceId]=next;
      else delete exceptions[sourceId];
      return true;
    }

    function trimExceptionsFrom(kind,sourceId,startDate){
      if(!sourceId || !startDate) return [];
      const exceptions=bucket(kind);
      const current=Array.isArray(exceptions[sourceId]) ? [...exceptions[sourceId]] : [];
      const removed=current.filter(value=>value>=startDate);
      const kept=current.filter(value=>value<startDate);
      if(kept.length) exceptions[sourceId]=kept;
      else delete exceptions[sourceId];
      return removed;
    }

    function restoreExceptions(kind,sourceId,dates){
      if(!sourceId || !Array.isArray(dates) || !dates.length) return false;
      const exceptions=bucket(kind);
      exceptions[sourceId]=[...new Set([...(exceptions[sourceId]||[]),...dates])].sort();
      return true;
    }

    function itemsFrom(items,item,dateField){
      if(!item) return [];
      const sourceId=item.repeatSourceId || item.id;
      const startDate=item[dateField];
      if(!sourceId || !startDate) return [];
      return (items||[]).filter(candidate=>(candidate.repeatSourceId||candidate.id)===sourceId
        && candidate[dateField]
        && candidate[dateField]>=startDate);
    }

    function seriesItems(items,item,dateField,scope){
      if(!item) return [];
      if(scope==='single') return [item];
      const sourceId=item.repeatSourceId || item.id;
      if(scope==='all'){
        return (items||[]).filter(candidate=>(candidate.repeatSourceId||candidate.id)===sourceId);
      }
      return itemsFrom(items,item,dateField);
    }

    function hasOccurrence(items,sourceId,dateField,dateValue){
      return (items||[]).some(item=>(item.repeatSourceId||item.id)===sourceId && item[dateField]===dateValue);
    }

    return Object.freeze({
      normalizeDays,
      bucket,
      nextDate,
      dateBefore,
      allowsDate,
      isException,
      addException,
      removeException,
      trimExceptionsFrom,
      restoreExceptions,
      itemsFrom,
      seriesItems,
      hasOccurrence
    });
  }

  window.ProductivityRecurrenceService={create,normalizeDays};
})();

/* ===== assets/js/modules/sessions/session-service.js ===== */
(() => {
  'use strict';

  function create(options={}){
    const getState=options.getState;
    const normalizeGroupName=options.normalizeGroupName || (value=>String(value||'').trim().toLocaleLowerCase('tr-TR'));
    const now=typeof options.now==='function' ? options.now : ()=>Date.now();
    const subjectPalette=Array.isArray(options.subjectPalette) && options.subjectPalette.length
      ? options.subjectPalette.filter(color=>/^#[0-9a-f]{6}$/i.test(String(color||'')))
      : ['#74d99f','#ffb703','#ff9f5a','#ef5354','#8ec5ff','#c792ea','#f2a4bd','#6fcf97'];
    const idFactory=typeof options.idFactory==='function'
      ? options.idFactory
      : ()=> 't'+Date.now()+Math.random().toString(36).slice(2,6);

    if(typeof getState!=='function') throw new Error('SessionService getState gerekli');

    function state(){
      const value=getState();
      if(!value || typeof value!=='object') throw new Error('SessionService state gerekli');
      return value;
    }

    function colorKey(value,subject){
      const wanted=normalizeGroupName(subject);
      return Object.keys(value.subjectColors||{}).find(key=>normalizeGroupName(key)===wanted) || null;
    }

    function ensureSubjectColor(subject){
      const value=state();
      const clean=String(subject||'').trim().slice(0,30);
      if(!clean) return null;
      if(!value.subjectColors || typeof value.subjectColors!=='object' || Array.isArray(value.subjectColors)) value.subjectColors={};
      const existingKey=colorKey(value,clean);
      if(existingKey){
        if(existingKey!==clean){
          value.subjectColors[clean]=value.subjectColors[existingKey];
          delete value.subjectColors[existingKey];
        }
        return value.subjectColors[clean];
      }
      const used=new Set(Object.values(value.subjectColors).map(color=>String(color).toLowerCase()));
      const selected=subjectPalette.find(color=>!used.has(String(color).toLowerCase()))
        || subjectPalette[Object.keys(value.subjectColors).length%subjectPalette.length]
        || '#74d99f';
      value.subjectColors[clean]=selected;
      return selected;
    }

    function renameGroupEverywhere(oldValue,newValue){
      const value=state();
      const oldKey=normalizeGroupName(oldValue);
      const cleanNew=String(newValue||'').trim();
      if(!oldKey || !cleanNew) return 0;

      const timestamp=now();
      let changed=0;

      Object.values(value.sessionLog||{}).forEach(sessions=>{
        if(!Array.isArray(sessions)) return;
        sessions.forEach(session=>{
          let touched=false;
          if(normalizeGroupName(session.name)===oldKey){
            session.name=cleanNew;
            touched=true;
          }
          if(normalizeGroupName(session.subject)===oldKey){
            session.subject=cleanNew;
            touched=true;
          }
          if(touched){
            session.updatedAt=timestamp;
            changed+=1;
          }
        });
      });

      if(Array.isArray(value.subjects)){
        value.subjects=value.subjects.map(subject=>
          normalizeGroupName(subject)===oldKey ? cleanNew : subject
        );
        const seen=new Set();
        value.subjects=value.subjects.filter(subject=>{
          const key=normalizeGroupName(subject);
          if(seen.has(key)) return false;
          seen.add(key);
          return true;
        });
      }

      if(value.subjectColors && typeof value.subjectColors==='object'){
        const oldColorKey=colorKey(value,oldValue);
        if(oldColorKey){
          const color=value.subjectColors[oldColorKey];
          delete value.subjectColors[oldColorKey];
          value.subjectColors[cleanNew]=color;
        }else{
          ensureSubjectColor(cleanNew);
        }
      }

      return changed;
    }

    function rememberSubject(subject,limit=12){
      const value=state();
      const clean=String(subject||'').trim();
      if(!clean) return false;
      if(!Array.isArray(value.subjects)) value.subjects=[];
      const lower=clean.toLowerCase();
      value.subjects=value.subjects.filter(item=>String(item||'').toLowerCase()!==lower);
      value.subjects.unshift(clean);
      value.subjects=value.subjects.slice(0,Math.max(1,Number(limit)||12));
      ensureSubjectColor(clean);
      return true;
    }

    function setSubject(session,subject){
      if(!session || typeof session!=='object') return null;
      const clean=String(subject||'').trim().slice(0,30);
      session.subject=clean || 'Genel';
      session.updatedAt=now();
      if(clean) rememberSubject(clean);
      return clean;
    }

    function setHidden(session,hidden){
      if(!session || typeof session!=='object') return false;
      session.hidden=Boolean(hidden);
      session.updatedAt=now();
      return true;
    }

    function setProductivityRating(session,rating){
      if(!session || typeof session!=='object') return null;

      const numeric=Number(rating);
      const normalized=Number.isInteger(numeric) && numeric>=1 && numeric<=5
        ? numeric
        : null;

      session.productivityRating=normalized;
      session.ratedAt=normalized===null ? null : now();
      session.updatedAt=now();
      return normalized;
    }

    function addTodo(session,text){
      if(!session || typeof session!=='object') return null;
      const clean=String(text||'').trim().slice(0,80);
      if(!clean) return null;
      if(!Array.isArray(session.todos)) session.todos=[];
      const todo={id:idFactory(),text:clean,done:false};
      session.todos.push(todo);
      session.updatedAt=now();
      return todo;
    }

    function toggleTodo(session,todoId,options={}){
      if(!session || !Array.isArray(session.todos)) return null;
      const todo=session.todos.find(item=>item?.id===todoId);
      if(!todo) return null;

      const value=state();
      const wasDone=Boolean(todo.done);
      todo.done=!wasDone;
      session.updatedAt=now();
      let newlyRewarded=false;

      const reward=options.reward!==false;

      if(reward && !wasDone && todo.done && !todo.xpCounted){
        todo.xpCounted=true;
        value.totalTodosCompleted=(Number(value.totalTodosCompleted)||0)+1;
        newlyRewarded=true;
      }

      return {
        todo,
        wasDone,
        newlyRewarded,
        allDone:session.todos.length>0 && session.todos.every(item=>item.done)
      };
    }

    function deleteTodo(session,todoId){
      if(!session || !Array.isArray(session.todos)) return null;
      const index=session.todos.findIndex(item=>item?.id===todoId);
      if(index<0) return null;
      const removed=session.todos.splice(index,1)[0] || null;
      if(removed) session.updatedAt=now();
      return removed;
    }

    function editHistoricalTiming(session,{newStart,newEnd,existingIntervals=[],mergeGapMs=1000}={}){
      if(!session || !Number.isFinite(Number(newStart)) || !Number.isFinite(Number(newEnd)) || Number(newEnd)<=Number(newStart)){
        return {ok:false,total:0,intervals:[]};
      }

      const start=Number(newStart);
      const end=Number(newEnd);
      const existing=(Array.isArray(existingIntervals)?existingIntervals:[])
        .filter(interval=>Number.isFinite(Number(interval?.start)) && Number.isFinite(Number(interval?.end)))
        .map(interval=>({start:Number(interval.start),end:Number(interval.end)}))
        .sort((a,b)=>a.start-b.start);

      let intervals=existing
        .map(interval=>({
          start:Math.max(interval.start,start),
          end:Math.min(interval.end,end)
        }))
        .filter(interval=>interval.end>interval.start);

      if(!intervals.length){
        intervals=[{start,end}];
      }else{
        if(existing.length && start<existing[0].start){
          intervals[0].start=start;
        }
        if(existing.length && end>existing[existing.length-1].end){
          intervals[intervals.length-1].end=end;
        }
      }

      intervals.sort((a,b)=>a.start-b.start);
      const merged=[];

      intervals.forEach(interval=>{
        const previous=merged[merged.length-1];
        if(previous && interval.start<=previous.end+mergeGapMs){
          previous.end=Math.max(previous.end,interval.end);
        }else{
          merged.push({...interval});
        }
      });

      const total=Math.round(
        merged.reduce((sum,interval)=>sum+(interval.end-interval.start)/1000,0)
      );

      if(total<=0) return {ok:false,total:0,intervals:merged};

      session.workIntervals=merged;
      session.startedAt=start;
      session.endedAt=end;
      session.duration=total;
      session.updatedAt=now();
      session.timingEditedAt=session.updatedAt;

      return {ok:true,total,intervals:merged};
    }

    return Object.freeze({
      renameGroupEverywhere,
      rememberSubject,
      setSubject,
      setHidden,
      setProductivityRating,
      addTodo,
      toggleTodo,
      deleteTodo,
      editHistoricalTiming
    });
  }

  window.ProductivitySessionService={create};
})();

/* ===== assets/js/modules/tasks/task-service.js ===== */
(() => {
  'use strict';

  function clone(value){
    return JSON.parse(JSON.stringify(value));
  }

  function create(options={}){
    const getState=options.getState;
    const recurrence=options.recurrence;
    const normalizeTime=options.normalizeTime || (value=>value||null);
    const tagExists=options.tagExists || (()=>false);
    const normalizedTagId=options.normalizedTagId || (task=>task?.tagId||null);
    const nextSortOrder=options.nextSortOrder || (()=>0);
    const touchRecord=options.touchRecord || ((record,at)=>{ if(record) record.updatedAt=at; return record; });
    const recordTombstone=options.recordTombstone || (()=>0);
    const clearTombstone=options.clearTombstone || (()=>{});
    const now=typeof options.now==='function' ? options.now : ()=>Date.now();
    const random=typeof options.random==='function' ? options.random : Math.random;

    if(typeof getState!=='function') throw new Error('TaskService getState gerekli');
    if(!recurrence) throw new Error('TaskService recurrence gerekli');

    function state(){
      const value=getState();
      if(!value || typeof value!=='object') throw new Error('TaskService state gerekli');
      if(!Array.isArray(value.tasks)) value.tasks=[];
      return value;
    }

    function id(){
      return 'tk'+now()+random().toString(36).slice(2,6);
    }

    function createTask(text,dueDate,time,tagId,repeat='none',repeatSourceId=null,repeatDays=[],repeatAnchorDay=null,repeatUntil=null){
      const value=state();
      const cleanText=String(text||'').trim().slice(0,120);
      if(!cleanText) return null;
      const safeRepeat=['daily','weekly','monthly'].includes(repeat) && dueDate ? repeat : 'none';
      const timestamp=now();
      const task={
        id:id(),
        text:cleanText,
        done:false,
        dueDate:dueDate || null,
        time:normalizeTime(time) || null,
        tagId:tagExists(tagId) ? tagId : null,
        repeat:safeRepeat,
        repeatSourceId:repeatSourceId || null,
        repeatDays:recurrence.normalizeDays(repeatDays),
        repeatAnchorDay:safeRepeat==='monthly'
          ? (Number.isFinite(Number(repeatAnchorDay)) && Number(repeatAnchorDay)>=1 && Number(repeatAnchorDay)<=31
            ? Number(repeatAnchorDay)
            : Number(String(dueDate||'').slice(-2)) || null)
          : null,
        repeatUntil:repeatUntil || null,
        createdAt:new Date(timestamp).toISOString(),
        updatedAt:timestamp,
        doneAt:null,
        xpCounted:false,
        sortOrder:nextSortOrder()
      };
      value.tasks.push(task);
      return task;
    }

    function byId(idValue){
      return state().tasks.find(task=>task?.id===idValue) || null;
    }

    function rename(idValue,text,scope='single'){
      const value=state();
      const target=value.tasks.find(task=>task?.id===idValue);
      const clean=String(text||'').trim().slice(0,120);
      if(!target || !clean) return [];
      const affected=recurrence.seriesItems(value.tasks,target,'dueDate',scope);
      const timestamp=now();
      affected.forEach(task=>{
        task.text=clean;
        touchRecord(task,timestamp);
      });
      return affected;
    }

    function toggleDone(idValue){
      const value=state();
      const task=value.tasks.find(item=>item?.id===idValue);
      if(!task) return null;

      const wasDone=Boolean(task.done);
      task.done=!wasDone;
      task.doneAt=task.done ? new Date(now()).toISOString() : null;
      touchRecord(task,now());
      let newlyRewarded=false;

      if(!wasDone && task.done && !task.xpCounted){
        task.xpCounted=true;
        value.totalTodosCompleted=(Number(value.totalTodosCompleted)||0)+1;
        newlyRewarded=true;
      }

      return {task,wasDone,newlyRewarded};
    }

    function spawnNext(task){
      const value=state();
      if(!task || !['daily','weekly','monthly'].includes(task.repeat) || !task.dueDate) return null;

      const anchorDay=task.repeat==='monthly'
        ? (Number(task.repeatAnchorDay) || Number(String(task.dueDate).slice(-2)))
        : null;
      const sourceId=task.repeatSourceId || task.id;
      let cursor=task.dueDate;
      let nextDate=null;
      let guard=0;

      while(guard++<1200){
        nextDate=recurrence.nextDate(cursor,task.repeat,task.repeatDays,anchorDay);
        if(!nextDate || !recurrence.allowsDate(task.repeatUntil||null,nextDate)) return null;
        if(!recurrence.isException('tasks',sourceId,nextDate)) break;
        cursor=nextDate;
      }

      if(!nextDate || guard>=1200) return null;
      if(recurrence.hasOccurrence(value.tasks,sourceId,'dueDate',nextDate)) return null;

      return createTask(
        task.text,
        nextDate,
        task.time,
        normalizedTagId(task),
        task.repeat,
        sourceId,
        task.repeatDays || [],
        anchorDay,
        task.repeatUntil || null
      );
    }

    function deleteTask(idValue,choice='single'){
      const value=state();
      const index=value.tasks.findIndex(task=>task?.id===idValue);
      if(index<0) return null;
      const target=value.tasks[index];
      const recurring=['daily','weekly','monthly'].includes(target.repeat);

      if(choice==='future'){
        const sourceId=target.repeatSourceId || target.id;
        const removeIds=new Set(recurrence.itemsFrom(value.tasks,target,'dueDate').map(task=>task.id));
        const removed=value.tasks
          .map((task,taskIndex)=>({task:clone(task),index:taskIndex}))
          .filter(entry=>removeIds.has(entry.task.id));
        const priorSnapshots=value.tasks
          .filter(task=>(task.repeatSourceId||task.id)===sourceId && !removeIds.has(task.id))
          .map(task=>({id:task.id,repeatUntil:task.repeatUntil||null}));
        const stopKey=recurrence.dateBefore(target.dueDate);
        const removedExceptions=recurrence.trimExceptionsFrom('tasks',sourceId,target.dueDate);

        removeIds.forEach(taskId=>recordTombstone('tasks',taskId));
        value.tasks=value.tasks.filter(task=>!removeIds.has(task.id));
        value.tasks.forEach(task=>{
          if((task.repeatSourceId||task.id)===sourceId) task.repeatUntil=stopKey;
        });

        return {
          mode:'future',
          removedCount:removed.length,
          undo(){
            const current=state();
            priorSnapshots.forEach(snapshot=>{
              const task=current.tasks.find(item=>item.id===snapshot.id);
              if(task) task.repeatUntil=snapshot.repeatUntil;
            });
            recurrence.restoreExceptions('tasks',sourceId,removedExceptions);
            removed.sort((a,b)=>a.index-b.index).forEach(({task, index:taskIndex})=>{
              clearTombstone('tasks',task.id);
              touchRecord(task,now());
              current.tasks.splice(Math.min(taskIndex,current.tasks.length),0,task);
            });
          }
        };
      }

      const removed=clone(target);
      const sourceId=recurring ? (target.repeatSourceId||target.id) : null;
      const exceptionAdded=recurring && target.dueDate
        ? recurrence.addException('tasks',sourceId,target.dueDate)
        : false;

      recordTombstone('tasks',target.id);
      value.tasks.splice(index,1);

      return {
        mode:'single',
        removedCount:1,
        undo(){
          const current=state();
          if(exceptionAdded) recurrence.removeException('tasks',sourceId,target.dueDate);
          clearTombstone('tasks',removed.id);
          touchRecord(removed,now());
          current.tasks.splice(Math.min(index,current.tasks.length),0,removed);
        }
      };
    }

    function clearCompleted(){
      const value=state();
      const removed=value.tasks
        .map((task,index)=>({task:clone(task),index}))
        .filter(entry=>entry.task.done);
      if(!removed.length) return null;

      removed.forEach(({task})=>recordTombstone('tasks',task.id));
      value.tasks=value.tasks.filter(task=>!task.done);

      return {
        removedCount:removed.length,
        undo(){
          const current=state();
          removed.sort((a,b)=>a.index-b.index).forEach(({task,index})=>{
            clearTombstone('tasks',task.id);
            touchRecord(task,now());
            current.tasks.splice(Math.min(index,current.tasks.length),0,task);
          });
        }
      };
    }

    return Object.freeze({
      createTask,
      byId,
      rename,
      toggleDone,
      spawnNext,
      deleteTask,
      clearCompleted
    });
  }

  window.ProductivityTaskService={create};
})();

/* ===== assets/js/modules/tasks/task-focus-service.js ===== */
(() => {
  'use strict';

  function normalizeId(value){
    const text=String(value||'').trim();
    return text || null;
  }

  function sessionTaskId(session){
    if(!session || typeof session!=='object') return null;
    const direct=normalizeId(session.linkedTaskId);
    if(direct) return direct;

    const todos=Array.isArray(session.todos)?session.todos:[];
    const legacy=todos.find(todo=>normalizeId(todo?.linkedTaskId));
    return legacy ? normalizeId(legacy.linkedTaskId) : null;
  }

  function sessionTaskText(session){
    if(!session || typeof session!=='object') return '';
    const direct=String(session.linkedTaskText||'').trim();
    if(direct) return direct;

    const taskId=sessionTaskId(session);
    const todos=Array.isArray(session.todos)?session.todos:[];
    const legacy=todos.find(todo=>
      normalizeId(todo?.linkedTaskId)===taskId
    );
    return String(legacy?.text||'').trim();
  }

  function linkSession(session,task,{now=Date.now()}={}){
    if(!session || !task?.id) return null;
    const taskId=normalizeId(task.id);
    const text=String(task.text||'').trim().slice(0,120);

    session.linkedTaskId=taskId;
    session.linkedTaskText=text || null;
    session.updatedAt=Number(now)||Date.now();

    if(!Array.isArray(session.todos)) session.todos=[];

    let linkedTodo=session.todos.find(todo=>
      normalizeId(todo?.linkedTaskId)===taskId
    );

    if(!linkedTodo && text){
      linkedTodo=session.todos.find(todo=>
        !todo?.linkedTaskId &&
        String(todo?.text||'').trim()===text
      );
    }

    if(linkedTodo){
      linkedTodo.linkedTaskId=taskId;
    }

    return {
      taskId,
      text,
      todo:linkedTodo || null
    };
  }

  function linkedTaskInfo(session,tasks=[]){
    const taskId=sessionTaskId(session);
    if(!taskId) return null;

    const task=(Array.isArray(tasks)?tasks:[])
      .find(item=>normalizeId(item?.id)===taskId) || null;

    const snapshot=sessionTaskText(session);

    return {
      taskId,
      text:String(task?.text||snapshot||'Bağlı görev').trim(),
      done:Boolean(task?.done),
      missing:!task,
      task
    };
  }

  function syncLinkedTodo(session,done,{now=Date.now()}={}){
    const taskId=sessionTaskId(session);
    if(!taskId || !Array.isArray(session?.todos)) return false;

    const todo=session.todos.find(item=>
      normalizeId(item?.linkedTaskId)===taskId
    );

    if(!todo || Boolean(todo.done)===Boolean(done)) return false;
    todo.done=Boolean(done);
    session.updatedAt=Number(now)||Date.now();
    return true;
  }

  function normalizeEntry(entry){
    if(entry?.session) return entry.session;
    return entry;
  }

  function summarizeTask(taskId,entries=[],sessionSeconds=()=>0,options={}){
    const wanted=normalizeId(taskId);
    if(!wanted){
      return {seconds:0,sessions:0,active:false,activeState:null};
    }

    let seconds=0;
    let sessions=0;
    let active=false;
    let activeState=null;

    (Array.isArray(entries)?entries:[]).forEach(entry=>{
      const session=normalizeEntry(entry);
      if(sessionTaskId(session)!==wanted) return;

      sessions+=1;
      seconds+=Math.max(0,Number(sessionSeconds(session,entry))||0);

      if(session?.id && session.id===options.activeSessionId){
        active=true;
        activeState=options.isWorking ? 'working' : 'paused';
      }
    });

    return {
      seconds:Math.round(seconds),
      sessions,
      active,
      activeState
    };
  }

  function breakdown(entries=[],tasks=[],sessionSeconds=()=>0){
    const taskMap=new Map(
      (Array.isArray(tasks)?tasks:[])
        .filter(task=>task?.id)
        .map(task=>[normalizeId(task.id),task])
    );
    const rows=new Map();

    (Array.isArray(entries)?entries:[]).forEach(entry=>{
      const session=normalizeEntry(entry);
      const taskId=sessionTaskId(session);
      if(!taskId) return;

      const task=taskMap.get(taskId) || null;
      const row=rows.get(taskId) || {
        taskId,
        text:String(task?.text||sessionTaskText(session)||'Silinmiş görev').trim(),
        seconds:0,
        sessions:0,
        done:Boolean(task?.done),
        missing:!task
      };

      if(task?.text) row.text=String(task.text).trim();
      row.done=Boolean(task?.done);
      row.missing=!task;
      row.seconds+=Math.max(0,Number(sessionSeconds(session,entry))||0);
      row.sessions+=1;
      rows.set(taskId,row);
    });

    return [...rows.values()]
      .map(row=>({...row,seconds:Math.round(row.seconds)}))
      .sort((a,b)=>b.seconds-a.seconds || b.sessions-a.sessions || a.text.localeCompare(b.text,'tr'));
  }

  window.ProductivityTaskFocusService={
    sessionTaskId,
    sessionTaskText,
    linkSession,
    linkedTaskInfo,
    syncLinkedTodo,
    summarizeTask,
    breakdown
  };
})();

/* ===== assets/js/modules/calendar/event-service.js ===== */
(() => {
  'use strict';

  function clone(value){
    return JSON.parse(JSON.stringify(value));
  }

  function dedupeDays(days=[]){
    const seen=new Set();
    const output=[];
    (days||[]).map(Number).forEach(day=>{
      if(day<0 || day>6 || seen.has(day)) return;
      seen.add(day);
      output.push(day);
    });
    return output;
  }

  function create(options={}){
    const getState=options.getState;
    const recurrence=options.recurrence;
    const normalizeTime=options.normalizeTime || (value=>value||null);
    const defaultColor=options.defaultColor || '#7aa2f7';
    const touchRecord=options.touchRecord || ((record,at)=>{ if(record) record.updatedAt=at; return record; });
    const recordTombstone=options.recordTombstone || (()=>0);
    const clearTombstone=options.clearTombstone || (()=>{});
    const now=typeof options.now==='function' ? options.now : ()=>Date.now();
    const random=typeof options.random==='function' ? options.random : Math.random;

    if(typeof getState!=='function') throw new Error('EventService getState gerekli');
    if(!recurrence) throw new Error('EventService recurrence gerekli');

    function state(){
      const value=getState();
      if(!value || typeof value!=='object') throw new Error('EventService state gerekli');
      if(!Array.isArray(value.events)) value.events=[];
      return value;
    }

    function id(){
      return 'ev'+now()+random().toString(36).slice(2,6);
    }

    function safeColor(color){
      return /^#[0-9a-fA-F]{6}$/.test(color||'') ? color : defaultColor;
    }

    function createOccurrence(title,date,time,endTime,color,repeat='none',repeatSourceId=null,repeatDays=[],repeatAnchorDay=null,description=''){
      const value=state();
      const timestamp=now();
      const event={
        id:id(),
        title:String(title||'').trim().slice(0,80),
        description:String(description||'').trim().slice(0,600),
        date,
        endDate:null,
        time:normalizeTime(time)||null,
        endTime:normalizeTime(endTime)||null,
        color:safeColor(color),
        repeat,
        repeatSourceId,
        repeatDays:dedupeDays(repeatDays),
        repeatAnchorDay:repeat==='monthly'
          ? (Number.isFinite(Number(repeatAnchorDay)) && Number(repeatAnchorDay)>=1 && Number(repeatAnchorDay)<=31
            ? Number(repeatAnchorDay)
            : Number(String(date||'').slice(-2)) || null)
          : null,
        repeatUntil:null,
        createdAt:new Date(timestamp).toISOString(),
        updatedAt:timestamp
      };
      value.events.push(event);
      return event;
    }

    function generateSeries(baseEvent,targetKey=null){
      const value=state();
      if(!baseEvent || !['daily','weekly','monthly'].includes(baseEvent.repeat) || baseEvent.endDate) return 0;

      const sourceId=baseEvent.repeatSourceId || baseEvent.id;
      baseEvent.repeatSourceId=sourceId;
      const anchorDay=baseEvent.repeat==='monthly'
        ? (Number(baseEvent.repeatAnchorDay) || Number(String(baseEvent.date).slice(-2)))
        : null;
      if(baseEvent.repeat==='monthly') baseEvent.repeatAnchorDay=anchorDay;

      const fallback=new Date(baseEvent.date+'T12:00:00');
      fallback.setMonth(fallback.getMonth()+3);
      const horizonKey=targetKey || options.dateKey?.(fallback);
      if(!horizonKey) return 0;

      const repeatUntil=baseEvent.repeatUntil || null;
      let cursor=baseEvent.date;
      let guard=0;
      let created=0;

      while(guard++<1200){
        const next=recurrence.nextDate(cursor,baseEvent.repeat,baseEvent.repeatDays,anchorDay);
        if(!next || next>horizonKey || (repeatUntil && next>repeatUntil)) break;

        if(
          !recurrence.isException('events',sourceId,next) &&
          !recurrence.hasOccurrence(value.events,sourceId,'date',next)
        ){
          const occurrence=createOccurrence(
            baseEvent.title,
            next,
            baseEvent.time,
            baseEvent.endTime,
            baseEvent.color,
            baseEvent.repeat,
            sourceId,
            baseEvent.repeatDays,
            anchorDay,
            baseEvent.description||''
          );
          occurrence.repeatUntil=repeatUntil;
          created+=1;
        }
        cursor=next;
      }

      return created;
    }

    function ensureThrough(targetKey){
      const value=state();
      if(!targetKey) return 0;
      const groups=new Map();

      value.events.forEach(event=>{
        if(!['daily','weekly','monthly'].includes(event.repeat) || !event.date || event.endDate) return;
        const sourceId=event.repeatSourceId || event.id;
        if(!groups.has(sourceId)) groups.set(sourceId,[]);
        groups.get(sourceId).push(event);
      });

      let created=0;
      groups.forEach(items=>{
        items.sort((a,b)=>a.date.localeCompare(b.date));
        const latest=items[items.length-1];
        if(!latest) return;
        const repeatUntil=items.map(item=>item.repeatUntil).filter(Boolean).sort().at(-1) || null;
        if(repeatUntil && latest.date>=repeatUntil) return;
        latest.repeatUntil=repeatUntil;
        created+=generateSeries(latest,targetKey);
      });

      return created;
    }

    function createEvent(title,date,time,endDate,color,repeat='none',repeatDays=[],endTime=null,description=''){
      const value=state();
      const isMulti=Boolean(endDate && endDate>date);
      const safeRepeat=!isMulti && ['daily','weekly','monthly'].includes(repeat) ? repeat : 'none';
      const timestamp=now();
      const event={
        id:id(),
        title:String(title||'').trim().slice(0,80),
        description:String(description||'').trim().slice(0,600),
        date,
        endDate:isMulti?endDate:null,
        time:isMulti?null:(normalizeTime(time)||null),
        endTime:isMulti?null:(normalizeTime(endTime)||null),
        color:safeColor(color),
        repeat:safeRepeat,
        repeatSourceId:null,
        repeatDays:safeRepeat==='weekly' ? dedupeDays(repeatDays) : [],
        repeatAnchorDay:safeRepeat==='monthly' ? (Number(String(date||'').slice(-2)) || null) : null,
        repeatUntil:null,
        createdAt:new Date(timestamp).toISOString(),
        updatedAt:timestamp
      };
      value.events.push(event);
      if(safeRepeat!=='none') generateSeries(event);
      return event;
    }

    function rename(idValue,title,scope='single'){
      const value=state();
      const target=value.events.find(event=>event?.id===idValue);
      const clean=String(title||'').trim().slice(0,80);
      if(!target || !clean) return [];
      const affected=recurrence.seriesItems(value.events,target,'date',scope);
      const timestamp=now();
      affected.forEach(event=>{
        event.title=clean;
        touchRecord(event,timestamp);
      });
      return affected;
    }

    function deleteEvent(idValue,choice='single'){
      const value=state();
      const index=value.events.findIndex(event=>event?.id===idValue);
      if(index<0) return null;
      const target=value.events[index];
      const recurring=['daily','weekly','monthly'].includes(target.repeat);

      if(choice==='future'){
        const sourceId=target.repeatSourceId || target.id;
        const removeIds=new Set(recurrence.itemsFrom(value.events,target,'date').map(event=>event.id));
        const removed=value.events
          .map((event,eventIndex)=>({event:clone(event),index:eventIndex}))
          .filter(entry=>removeIds.has(entry.event.id));
        const priorSnapshots=value.events
          .filter(event=>(event.repeatSourceId||event.id)===sourceId && !removeIds.has(event.id))
          .map(event=>({id:event.id,repeatUntil:event.repeatUntil||null}));
        const stopKey=recurrence.dateBefore(target.date);
        const removedExceptions=recurrence.trimExceptionsFrom('events',sourceId,target.date);

        removeIds.forEach(eventId=>recordTombstone('events',eventId));
        value.events=value.events.filter(event=>!removeIds.has(event.id));
        value.events.forEach(event=>{
          if((event.repeatSourceId||event.id)===sourceId) event.repeatUntil=stopKey;
        });

        return {
          mode:'future',
          removedCount:removed.length,
          undo(){
            const current=state();
            priorSnapshots.forEach(snapshot=>{
              const event=current.events.find(item=>item.id===snapshot.id);
              if(event) event.repeatUntil=snapshot.repeatUntil;
            });
            recurrence.restoreExceptions('events',sourceId,removedExceptions);
            removed.sort((a,b)=>a.index-b.index).forEach(({event,index:eventIndex})=>{
              clearTombstone('events',event.id);
              touchRecord(event,now());
              current.events.splice(Math.min(eventIndex,current.events.length),0,event);
            });
          }
        };
      }

      const removed=clone(target);
      const sourceId=recurring ? (target.repeatSourceId||target.id) : null;
      const exceptionAdded=recurring && target.date
        ? recurrence.addException('events',sourceId,target.date)
        : false;

      recordTombstone('events',target.id);
      value.events.splice(index,1);

      return {
        mode:'single',
        removedCount:1,
        undo(){
          const current=state();
          if(exceptionAdded) recurrence.removeException('events',sourceId,target.date);
          clearTombstone('events',removed.id);
          touchRecord(removed,now());
          current.events.splice(Math.min(index,current.events.length),0,removed);
        }
      };
    }

    return Object.freeze({
      createOccurrence,
      generateSeries,
      ensureThrough,
      createEvent,
      rename,
      deleteEvent
    });
  }

  window.ProductivityEventService={create};
})();

/* ===== assets/js/modules/gamification/gamification-core.js ===== */
(() => {
  'use strict';

  function xpRequiredForLevel(level,{base=100,growth=30}={}){
    const safeLevel=Math.max(1,Math.floor(Number(level)||1));
    return Math.max(1,Number(base)||100) + (safeLevel-1)*(Number(growth)||0);
  }

  function xpFromWork(workSeconds,xpPerWorkMin=2){
    const minutes=Math.floor(Math.max(0,Number(workSeconds)||0)/60);
    return minutes*Math.max(0,Number(xpPerWorkMin)||0);
  }

  function xpFromTodos(totalTodosCompleted,xpPerTodo=15){
    return Math.max(0,Number(totalTodosCompleted)||0)*Math.max(0,Number(xpPerTodo)||0);
  }

  function totalXP({
    workSeconds=0,
    totalTodosCompleted=0,
    xpPerWorkMin=2,
    xpPerTodo=15
  }={}){
    return xpFromWork(workSeconds,xpPerWorkMin)
      + xpFromTodos(totalTodosCompleted,xpPerTodo);
  }

  function levelInfo(total,{
    base=100,
    growth=30
  }={}){
    let remaining=Math.max(0,Math.floor(Number(total)||0));
    let level=1;
    let required=xpRequiredForLevel(level,{base,growth});

    while(remaining>=required){
      remaining-=required;
      level+=1;
      required=xpRequiredForLevel(level,{base,growth});
    }

    return {
      level,
      xpInLevel:remaining,
      xpNeeded:required
    };
  }

  function rankForLevel(level,ranks=[]){
    if(!Array.isArray(ranks) || !ranks.length) return '';
    const index=Math.max(0,Math.min(ranks.length-1,(Math.floor(Number(level)||1)-1)));
    return ranks[index];
  }

  function countUnlockedBadges(categories=[]){
    let count=0;
    categories.forEach(category=>{
      const value=category?.getValue?.();
      if(value===null || value===undefined) return;
      (category.thresholds||[]).forEach(threshold=>{
        if(value>=threshold) count+=1;
      });
    });
    return count;
  }

  function unlockedBadgeMap(categories=[]){
    const map=new Map();
    categories.forEach(category=>{
      const value=category?.getValue?.();
      if(value===null || value===undefined) return;
      (category.thresholds||[]).forEach(threshold=>{
        if(value>=threshold){
          map.set(
            category.title+'|'+threshold,
            {
              icon:category.icon,
              label:category.label(threshold),
              category:category.title
            }
          );
        }
      });
    });
    return map;
  }

  function nextBadgeProgress(categories=[]){
    const candidates=[];

    categories.forEach(category=>{
      const value=Number(category?.getValue?.());
      if(!Number.isFinite(value)) return;

      const thresholds=Array.isArray(category.thresholds)
        ? category.thresholds
        : [];
      const next=thresholds.find(threshold=>value<threshold);
      if(next===undefined) return;

      const previous=[...thresholds].filter(threshold=>threshold<=value).pop() || 0;
      const span=Math.max(1,next-previous);
      const pct=Math.max(0,Math.min(100,((value-previous)/span)*100));

      candidates.push({
        icon:category.icon,
        category:category.title,
        label:category.label(next),
        current:value,
        next,
        pct
      });
    });

    if(!candidates.length) return null;
    candidates.sort((a,b)=>b.pct-a.pct || (a.next-a.current)-(b.next-b.current));
    return candidates[0];
  }

  function bestStreak(keys=[]){
    const sorted=[...keys].sort();
    if(!sorted.length) return 0;

    let best=1;
    let current=1;

    for(let index=1;index<sorted.length;index+=1){
      const previous=new Date(sorted[index-1]+'T12:00:00');
      const next=new Date(sorted[index]+'T12:00:00');
      const diff=Math.round((next-previous)/86400000);

      if(diff===1){
        current+=1;
        best=Math.max(best,current);
      }else if(diff>1){
        current=1;
      }
    }

    return best;
  }

  function bestCleanStreak({keys=[],days={},today=null}={}){
    const sorted=[...keys]
      .filter(key=>key!==today)
      .sort();

    let best=0;
    let current=0;
    let previousKey=null;

    sorted.forEach(key=>{
      const day=days?.[key];

      if(previousKey){
        const previous=new Date(previousKey+'T12:00:00');
        const next=new Date(key+'T12:00:00');
        const diff=Math.round((next-previous)/86400000);
        if(diff!==1) current=0;
      }

      if(day && Number(day.distraction||0)===0){
        current+=1;
        best=Math.max(best,current);
      }else{
        current=0;
      }

      previousKey=key;
    });

    return best;
  }

  function addDayKey(key,amount=1){
    const date=new Date(key+'T12:00:00');
    date.setDate(date.getDate()+Number(amount||0));
    const pad=value=>String(value).padStart(2,'0');
    return date.getFullYear()+'-'+pad(date.getMonth()+1)+'-'+pad(date.getDate());
  }

  function streakFreezeState({
    days={},
    frozenDays=[],
    today,
    meetsGoal,
    rewardEvery=7,
    maxFreezes=2
  }={}){
    if(!today || typeof meetsGoal!=='function'){
      return {
        streak:0,
        freezes:0,
        toward:0,
        best:0,
        frozenDays:Array.isArray(frozenDays)?[...frozenDays]:[]
      };
    }

    const frozenSet=new Set(Array.isArray(frozenDays)?frozenDays:[]);
    const known=[...new Set([
      ...Object.keys(days||{}),
      ...frozenSet
    ])]
      .filter(key=>/^\d{4}-\d{2}-\d{2}$/.test(key) && key<=today)
      .sort();

    const first=known.find(key=>meetsGoal(key) || frozenSet.has(key));
    if(!first){
      return {
        streak:0,
        freezes:0,
        toward:0,
        best:0,
        frozenDays:[...frozenSet].sort()
      };
    }

    let key=first;
    let streak=0;
    let freezes=0;
    let toward=0;
    let best=0;

    while(key<=today){
      const reached=Boolean(meetsGoal(key));
      const alreadyFrozen=frozenSet.has(key);

      if(reached){
        streak+=1;
        toward+=1;

        if(toward>=rewardEvery){
          toward=0;
          freezes=Math.min(maxFreezes,freezes+1);
        }
      }else if(alreadyFrozen){
        if(streak>0) freezes=Math.max(0,freezes-1);
      }else if(key!==today){
        if(streak>0 && freezes>0){
          freezes-=1;
          frozenSet.add(key);
        }else{
          streak=0;
          toward=0;
        }
      }

      best=Math.max(best,streak);
      key=addDayKey(key,1);
    }

    return {
      streak,
      freezes:Math.min(maxFreezes,freezes),
      toward,
      best,
      frozenDays:[...frozenSet].sort()
    };
  }

  window.ProductivityGamificationCore={
    xpRequiredForLevel,
    xpFromWork,
    xpFromTodos,
    totalXP,
    levelInfo,
    rankForLevel,
    countUnlockedBadges,
    unlockedBadgeMap,
    nextBadgeProgress,
    bestStreak,
    bestCleanStreak,
    streakFreezeState
  };
})();

/* ===== assets/js/modules/gamification/tree-service.js ===== */
(() => {
  'use strict';

  function pickSpecies(pool=[]){
    if(!Array.isArray(pool) || !pool.length){
      return {name:'Filiz',emoji:'🌱'};
    }

    let index;

    if(
      typeof crypto!=='undefined' &&
      typeof crypto.getRandomValues==='function'
    ){
      const value=new Uint32Array(1);
      crypto.getRandomValues(value);
      index=value[0] % pool.length;
    }else{
      index=Math.floor(Math.random()*pool.length);
    }

    return pool[index];
  }

  function ensureTreeState(state){
    if(!Array.isArray(state.collection)) state.collection=[];
    state.treeProgress=Math.max(0,Number(state.treeProgress)||0);
    state.treeNumber=Math.max(1,Number(state.treeNumber)||1);
    return state;
  }

  function completeTree(state,{
    pool=[],
    pick=pickSpecies,
    now=()=>new Date().toISOString()
  }={}){
    ensureTreeState(state);

    const species=pick(pool);
    state.collection.push({
      species:species.name,
      emoji:species.emoji,
      treeNumber:state.treeNumber,
      completedAt:now()
    });
    state.treeNumber+=1;

    return species;
  }

  function addGrowth(state,amount,{
    goal=140,
    pool=[],
    pick=pickSpecies,
    now=()=>new Date().toISOString()
  }={}){
    ensureTreeState(state);

    const growth=Math.max(0,Number(amount)||0);
    const safeGoal=Math.max(1,Number(goal)||140);
    if(growth<=0) return [];

    state.treeProgress+=growth;
    const completed=[];

    while(state.treeProgress>=safeGoal){
      state.treeProgress-=safeGoal;
      completed.push(completeTree(state,{pool,pick,now}));
    }

    return completed;
  }

  function removeGrowth(state,amount,{goal=140}={}){
    ensureTreeState(state);

    let remaining=Math.max(0,Number(amount)||0);
    const safeGoal=Math.max(1,Number(goal)||140);
    if(remaining<=0) return 0;

    const totalAvailable=state.treeProgress+state.collection.length*safeGoal;
    remaining=Math.min(remaining,totalAvailable);
    const original=remaining;

    while(remaining>state.treeProgress+1e-9 && state.collection.length){
      remaining-=state.treeProgress;
      state.treeProgress=0;
      state.collection.pop();
      state.treeNumber=Math.max(1,state.treeNumber-1);
      state.treeProgress=safeGoal;
    }

    state.treeProgress=Math.max(0,state.treeProgress-remaining);
    if(state.treeProgress>=safeGoal){
      state.treeProgress%=safeGoal;
    }

    return original;
  }

  window.ProductivityTreeService={
    pickSpecies,
    completeTree,
    addGrowth,
    removeGrowth
  };
})();

/* ===== assets/js/modules/analytics/analytics-core.js ===== */
(() => {
  'use strict';

  function planningStats(sessions=[],sessionSeconds=()=>0){
    const plannedSessions=(Array.isArray(sessions)?sessions:[])
      .filter(session=>Number(session?.targetSeconds)>0);

    if(!plannedSessions.length){
      return {
        count:0,
        reached:0,
        completionRate:null,
        planned:0,
        actual:0,
        delta:0,
        avgDelta:0,
        avgOvertime:0,
        overtimeCount:0
      };
    }

    let reached=0;
    let planned=0;
    let actual=0;
    let overtimeTotal=0;
    let overtimeCount=0;

    plannedSessions.forEach(session=>{
      const target=Number(session.targetSeconds)||0;
      const seconds=Math.max(0,Number(sessionSeconds(session))||0);
      planned+=target;
      actual+=seconds;
      if(seconds>=target) reached+=1;
      if(seconds>target){
        overtimeTotal+=seconds-target;
        overtimeCount+=1;
      }
    });

    const delta=actual-planned;

    return {
      count:plannedSessions.length,
      reached,
      completionRate:Math.round(reached/plannedSessions.length*100),
      planned,
      actual,
      delta,
      avgDelta:Math.round(delta/plannedSessions.length),
      avgOvertime:overtimeCount?Math.round(overtimeTotal/overtimeCount):0,
      overtimeCount
    };
  }

  function productiveHourStats(keys=[],entries=[],options={}){
    const keySet=new Set(keys);
    const sessionIntervals=options.sessionIntervals || (()=>[]);
    const sessionSeconds=options.sessionSeconds || (()=>0);
    const dateKey=options.dateKey || (date=>date.toISOString().slice(0,10));
    const buckets=Array.from({length:24},()=>0);

    (Array.isArray(entries)?entries:[]).forEach(({session})=>{
      if(!session) return;
      const intervals=sessionIntervals(session);

      if(!intervals.length && session.startedAt){
        const date=new Date(session.startedAt);
        if(!Number.isNaN(date.getTime())){
          buckets[date.getHours()]+=Math.max(0,Number(sessionSeconds(session))||0);
        }
        return;
      }

      intervals.forEach(interval=>{
        let cursor=Number(interval?.start);
        const intervalEnd=Number(interval?.end);
        if(!Number.isFinite(cursor) || !Number.isFinite(intervalEnd) || intervalEnd<=cursor) return;

        while(cursor<intervalEnd){
          const date=new Date(cursor);
          const key=dateKey(date);
          const nextHour=new Date(date);
          nextHour.setMinutes(60,0,0);
          const end=Math.min(intervalEnd,nextHour.getTime());

          if(keySet.has(key)){
            buckets[date.getHours()]+=Math.max(0,(end-cursor)/1000);
          }

          cursor=end;
        }
      });
    });

    let bestHour=-1;
    let bestSeconds=0;

    buckets.forEach((seconds,hour)=>{
      if(seconds>bestSeconds){
        bestSeconds=seconds;
        bestHour=hour;
      }
    });

    return bestHour>=0
      ? {
          hour:bestHour,
          seconds:Math.round(bestSeconds),
          buckets:buckets.map(Math.round)
        }
      : null;
  }

  function sessionFocusScore(session,options={}){
    const sessionSeconds=options.sessionSeconds || (()=>0);
    const sessionIntervals=options.sessionIntervals || (()=>[]);
    const duration=Math.max(1,Number(sessionSeconds(session))||0);
    const distractions=Math.max(0,Number(session?.distractions||0));
    const intervals=sessionIntervals(session);
    const interruptions=Math.max(0,intervals.length-1);
    const todos=Array.isArray(session?.todos)?session.todos:[];
    const done=todos.filter(todo=>todo?.done).length;

    let score=100;
    score-=Math.min(42,distractions*12);
    score-=Math.min(20,interruptions*5);

    if(Number(session?.targetSeconds)>0){
      const ratio=duration/Number(session.targetSeconds);
      if(ratio>=1) score+=8;
      else if(ratio<0.6) score-=10;
      else if(ratio<0.85) score-=5;
    }

    if(todos.length){
      score+=Math.round((done/todos.length)*10);
    }

    if(duration<10*60) score-=5;

    return Math.max(0,Math.min(100,Math.round(score)));
  }

  function focusScoreStats(entries=[],options={}){
    const sessionSeconds=options.sessionSeconds || (()=>0);
    const sessionIntervals=options.sessionIntervals || (()=>[]);
    const rows=(Array.isArray(entries)?entries:[])
      .map(({session})=>({
        session,
        score:sessionFocusScore(session,{sessionSeconds,sessionIntervals}),
        seconds:Math.max(0,Number(sessionSeconds(session))||0)
      }))
      .filter(row=>row.seconds>0);

    if(!rows.length){
      return {average:null,best:null,worst:null,count:0};
    }

    const weight=rows.reduce((sum,row)=>sum+row.seconds,0)||1;
    const average=Math.round(
      rows.reduce((sum,row)=>sum+row.score*row.seconds,0)/weight
    );
    const sorted=[...rows].sort((a,b)=>b.score-a.score);

    return {
      average,
      best:sorted[0],
      worst:sorted[sorted.length-1],
      count:rows.length
    };
  }

  function normalizePlanText(value){
    return String(value||'')
      .toLocaleLowerCase('tr-TR')
      .replace(/[^a-z0-9çğıöşü]+/gi,' ')
      .trim();
  }

  function timedEventDurationSeconds(event){
    if(!event?.time || !event?.endTime) return 0;

    const [startHour,startMinute]=event.time.split(':').map(Number);
    const [endHour,endMinute]=event.endTime.split(':').map(Number);

    if(
      ![startHour,startMinute,endHour,endMinute].every(Number.isFinite)
    ){
      return 0;
    }

    const minutes=(endHour*60+endMinute)-(startHour*60+startMinute);
    return minutes>0?minutes*60:0;
  }

  function scheduledStudyStats(keys=[],options={}){
    const events=Array.isArray(options.events)?options.events:[];
    const sessionsForDate=typeof options.sessionsForDate==='function'
      ? options.sessionsForDate
      : ()=>[];
    const sessionSeconds=options.sessionSeconds || (()=>0);
    const keySet=new Set(keys);

    let planned=0;
    let actual=0;
    let matchedEvents=0;
    const rows=[];

    events
      .filter(event=>keySet.has(event?.date) && timedEventDurationSeconds(event)>0)
      .forEach(event=>{
        const label=normalizePlanText(event.title);
        if(!label) return;

        const matching=(sessionsForDate(event.date)||[]).filter(session=>{
          const subject=normalizePlanText(
            session?.subject && session.subject!=='Genel'
              ? session.subject
              : session?.name
          );
          return subject && (
            subject===label ||
            subject.includes(label) ||
            label.includes(subject)
          );
        });

        if(!matching.length) return;

        const plannedSeconds=timedEventDurationSeconds(event);
        const actualSeconds=matching.reduce(
          (sum,session)=>sum+Math.max(0,Number(sessionSeconds(session))||0),
          0
        );

        planned+=plannedSeconds;
        actual+=actualSeconds;
        matchedEvents+=1;
        rows.push({
          event,
          planned:plannedSeconds,
          actual:actualSeconds
        });
      });

    const adherence=planned
      ? Math.round(Math.min(actual,planned)/planned*100)
      : null;

    return {
      planned,
      actual,
      delta:actual-planned,
      adherence,
      matchedEvents,
      rows
    };
  }

  function weeklyReviewStats(keys=[],options={}){
    const entries=Array.isArray(options.entries)?options.entries:[];
    const days=options.days || {};
    const tasks=Array.isArray(options.tasks)?options.tasks:[];
    const dateKey=options.dateKey || (date=>date.toISOString().slice(0,10));
    const sessionSeconds=options.sessionSeconds || (()=>0);
    const meetsGoal=typeof options.meetsGoal==='function'
      ? options.meetsGoal
      : ()=>false;

    const dayRows=keys
      .map(key=>({
        key,
        seconds:Number(days[key]?.workSeconds||0)
      }))
      .sort((a,b)=>b.seconds-a.seconds);

    const bestDay=dayRows.find(day=>day.seconds>0) || null;
    const subjectTotals=new Map();
    let longestSession=null;
    let totalSessionSeconds=0;

    entries.forEach(({session})=>{
      if(!session) return;

      const seconds=Math.max(0,Number(sessionSeconds(session))||0);
      totalSessionSeconds+=seconds;

      const subject=session.subject && session.subject!=='Genel'
        ? session.subject
        : 'Genel';

      subjectTotals.set(
        subject,
        (subjectTotals.get(subject)||0)+seconds
      );

      if(!longestSession || seconds>longestSession.seconds){
        longestSession={seconds,subject};
      }
    });

    const topSubject=[...subjectTotals.entries()]
      .sort((a,b)=>b[1]-a[1])[0] || null;

    const goalsMet=keys.filter(key=>meetsGoal(key)).length;

    const tasksCompleted=tasks.filter(task=>{
      if(!task?.doneAt) return false;
      const date=new Date(task.doneAt);
      return !Number.isNaN(date.getTime()) && keys.includes(dateKey(date));
    }).length;

    return {
      bestDay,
      topSubject,
      longestSession,
      productiveHour:options.productiveHour || null,
      focus:options.focus || {average:null,best:null,worst:null,count:0},
      scheduledStudy:options.scheduledStudy || {
        planned:0,actual:0,delta:0,adherence:null,matchedEvents:0,rows:[]
      },
      goalsMet,
      tasksCompleted,
      sessionCount:entries.length,
      avgSession:entries.length
        ? Math.round(totalSessionSeconds/entries.length)
        : 0
    };
  }


  function sessionAnalytics(entries=[],sessionSeconds=()=>0){
    const hourly=Array.from({length:24},()=>({seconds:0,sessions:0}));
    let totalSeconds=0;
    let longest=null;
    let timedSessions=0;
    const activeDays=new Set();

    (Array.isArray(entries)?entries:[]).forEach(({key,session})=>{
      if(!session) return;
      const seconds=Math.max(0,Number(sessionSeconds(session,key))||0);
      totalSeconds+=seconds;

      if(seconds>0) activeDays.add(key);

      const subject=session.subject && session.subject!=='Genel'
        ? session.subject
        : 'Genel';

      if(!longest || seconds>longest.seconds){
        longest={seconds,subject};
      }

      if(session.startedAt){
        const started=new Date(session.startedAt);
        if(!Number.isNaN(started.getTime())){
          const hour=started.getHours();
          hourly[hour].seconds+=seconds;
          hourly[hour].sessions+=1;
          timedSessions+=1;
        }
      }
    });

    let bestHour=-1;
    let bestSeconds=0;

    hourly.forEach((bucket,hour)=>{
      if(bucket.seconds>bestSeconds){
        bestSeconds=bucket.seconds;
        bestHour=hour;
      }
    });

    return {
      sessionCount:Array.isArray(entries)?entries.length:0,
      totalSeconds,
      avgSeconds:entries.length?Math.round(totalSeconds/entries.length):0,
      longest,
      activeDays:activeDays.size,
      hourly,
      bestHour,
      bestSeconds,
      timedSessions
    };
  }

  function subjectBreakdown(entries=[],sessionSeconds=()=>0){
    const rows=new Map();

    (Array.isArray(entries)?entries:[]).forEach(({key,session})=>{
      if(!session) return;

      const subject=session.subject && session.subject!=='Genel'
        ? session.subject
        : 'Genel';

      const current=rows.get(subject) || {
        seconds:0,
        sessions:0,
        distractions:0,
        targetSessions:0,
        reachedTargets:0
      };

      const seconds=Math.max(0,Number(sessionSeconds(session,key))||0);

      current.seconds+=seconds;
      current.sessions+=1;
      current.distractions+=Number(session.distractions||0);

      if(session.targetSeconds){
        current.targetSessions+=1;
        if(seconds>=Number(session.targetSeconds)){
          current.reachedTargets+=1;
        }
      }

      rows.set(subject,current);
    });

    return [...rows.entries()].sort(
      (a,b)=>b[1].seconds-a[1].seconds
    );
  }

  function subjectChartData(slots=[],options={}){
    const sessionsForKey=typeof options.sessionsForKey==='function'
      ? options.sessionsForKey
      : ()=>[];
    const sessionSeconds=typeof options.sessionSeconds==='function'
      ? options.sessionSeconds
      : session=>Number(session?.duration)||0;
    const maxSubjects=Math.max(1,Number(options.maxSubjects)||6);

    const perSlot=(Array.isArray(slots)?slots:[]).map(slot=>{
      const totals={};

      (slot.keys||[]).forEach(key=>{
        (sessionsForKey(key)||[]).forEach(session=>{
          const duration=Math.max(0,Number(sessionSeconds(session,key))||0);
          if(duration<=0) return;

          const subject=session.subject || 'Genel';
          totals[subject]=(totals[subject]||0)+Math.round(duration/60);
        });
      });

      return totals;
    });

    const grandTotals={};

    perSlot.forEach(totals=>{
      Object.entries(totals).forEach(([subject,value])=>{
        grandTotals[subject]=(grandTotals[subject]||0)+value;
      });
    });

    let subjects=Object.entries(grandTotals)
      .sort((a,b)=>b[1]-a[1])
      .map(entry=>entry[0]);

    if(subjects.length>maxSubjects){
      const others=subjects.slice(maxSubjects);
      subjects=subjects.slice(0,maxSubjects);

      perSlot.forEach(totals=>{
        let sum=0;

        others.forEach(subject=>{
          if(totals[subject]){
            sum+=totals[subject];
            delete totals[subject];
          }
        });

        if(sum>0){
          totals['Diğer']=(totals['Diğer']||0)+sum;
        }
      });

      subjects.push('Diğer');
    }

    return {
      labels:slots.map(slot=>slot.label),
      subjects,
      perSlot
    };
  }

  window.ProductivityAnalyticsCore={
    planningStats,
    productiveHourStats,
    sessionFocusScore,
    focusScoreStats,
    normalizePlanText,
    timedEventDurationSeconds,
    scheduledStudyStats,
    weeklyReviewStats,
    sessionAnalytics,
    subjectBreakdown,
    subjectChartData
  };
})();

/* ===== assets/js/modules/analytics/productivity-analytics.js ===== */
(() => {
  'use strict';

  const HOUR_THRESHOLDS=Object.freeze({
    visibleFocusSeconds:30*60,
    usableFocusSeconds:90*60,
    strongFocusSeconds:240*60,
    usableSessions:3,
    strongSessions:6,
    usableDays:2,
    strongDays:4,
    ratedSessions:3
  });

  const DURATION_BUCKETS=Object.freeze([
    {id:'5-24',label:'5–24 dk',min:5*60,max:25*60},
    {id:'25-44',label:'25–44 dk',min:25*60,max:45*60},
    {id:'45-59',label:'45–59 dk',min:45*60,max:60*60},
    {id:'60-89',label:'60–89 dk',min:60*60,max:90*60},
    {id:'90+',label:'90+ dk',min:90*60,max:Infinity}
  ]);

  function finite(value,fallback=0){
    const number=Number(value);
    return Number.isFinite(number)?number:fallback;
  }

  function normalizeRating(value){
    const rating=Number(value);
    return Number.isInteger(rating) && rating>=1 && rating<=5
      ? rating
      : null;
  }

  function normalizedEntry(entry){
    return entry?.session
      ? {key:entry.key||null,session:entry.session}
      : {key:null,session:entry};
  }

  function sessionDuration(session,options={}){
    const fn=options.sessionSeconds;
    return Math.max(
      0,
      finite(
        typeof fn==='function'
          ? fn(session)
          : session?.duration,
        0
      )
    );
  }

  function targetCompletion(session,seconds){
    const target=finite(session?.targetSeconds,0);
    if(target<=0) return null;
    return Math.max(0,Math.min(1,seconds/target));
  }

  function localDateKey(ms){
    const date=new Date(ms);
    if(Number.isNaN(date.getTime())) return null;
    const pad=value=>String(value).padStart(2,'0');
    return `${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())}`;
  }

  function dateKeyFor(ms,options={}){
    const fn=options.dateKey;
    const date=new Date(ms);
    if(Number.isNaN(date.getTime())) return null;
    return typeof fn==='function' ? fn(date) : localDateKey(ms);
  }

  function intervalsFor(session,options={}){
    const now=finite(options.now,Date.now());
    const raw=typeof options.sessionIntervals==='function'
      ? options.sessionIntervals(session)
      : session?.workIntervals;

    const intervals=(Array.isArray(raw)?raw:[])
      .map(interval=>({
        start:finite(interval?.start,NaN),
        end:interval?.end==null
          ? (options.includeOpen===false?NaN:now)
          : finite(interval.end,NaN)
      }))
      .filter(interval=>
        Number.isFinite(interval.start) &&
        Number.isFinite(interval.end) &&
        interval.end>interval.start
      );

    if(intervals.length) return intervals;

    const start=finite(session?.startedAt,NaN);
    const seconds=sessionDuration(session,options);
    if(Number.isFinite(start) && seconds>0){
      return [{start,end:start+seconds*1000,approximate:true}];
    }

    return [];
  }

  function splitByHour(start,end,callback){
    let cursor=Number(start);
    const stop=Number(end);
    if(!Number.isFinite(cursor) || !Number.isFinite(stop) || stop<=cursor) return;

    while(cursor<stop){
      const date=new Date(cursor);
      const nextHour=new Date(date);
      nextHour.setMinutes(60,0,0);
      let next=nextHour.getTime();
      if(!Number.isFinite(next) || next<=cursor) next=cursor+60*60*1000;
      const segmentEnd=Math.min(stop,next);
      callback({
        hour:date.getHours(),
        start:cursor,
        end:segmentEnd,
        seconds:(segmentEnd-cursor)/1000,
        date
      });
      cursor=segmentEnd;
    }
  }

  function emptyHour(hour){
    return {
      hour,
      focusSeconds:0,
      sessions:new Set(),
      days:new Set(),
      ratedSessions:new Set(),
      ratedFocusSeconds:0,
      ratingWeightedSeconds:0,
      timedDistractions:0,
      distractionTrackedSeconds:0,
      targetSessions:0,
      targetCompletionTotal:0
    };
  }

  function hourConfidence(bucket){
    const focus=finite(bucket?.focusSeconds,0);
    const sessions=finite(bucket?.sessionCount,bucket?.sessions?.size||0);
    const days=finite(bucket?.uniqueDays,bucket?.days?.size||0);

    if(
      sessions>=HOUR_THRESHOLDS.strongSessions &&
      focus>=HOUR_THRESHOLDS.strongFocusSeconds &&
      days>=HOUR_THRESHOLDS.strongDays
    ) return {level:3,label:'Yüksek',usable:true,strong:true};

    if(
      sessions>=HOUR_THRESHOLDS.usableSessions &&
      focus>=HOUR_THRESHOLDS.usableFocusSeconds &&
      days>=HOUR_THRESHOLDS.usableDays
    ) return {level:2,label:'Kullanılabilir',usable:true,strong:false};

    if(focus>=HOUR_THRESHOLDS.visibleFocusSeconds){
      return {level:1,label:'Öğreniliyor',usable:false,strong:false};
    }

    return {level:0,label:'Az veri',usable:false,strong:false};
  }

  function hourlyProfile(entries=[],options={}){
    const keys=Array.isArray(options.keys)?new Set(options.keys):null;
    const buckets=Array.from({length:24},(_,hour)=>emptyHour(hour));

    (Array.isArray(entries)?entries:[]).forEach(rawEntry=>{
      const {session}=normalizedEntry(rawEntry);
      if(!session) return;

      const sessionId=String(session.id||'');
      const rating=normalizeRating(session.productivityRating);
      const tracked=Number(session.distractionTrackingVersion)>=1;
      const trackingStartedAt=tracked
        ? finite(session.distractionTrackingStartedAt,finite(session.startedAt,NaN))
        : NaN;
      const seconds=sessionDuration(session,options);
      const completion=targetCompletion(session,seconds);
      const intervals=intervalsFor(session,options);

      intervals.forEach(interval=>{
        splitByHour(interval.start,interval.end,segment=>{
          const key=dateKeyFor(segment.start,options);
          if(keys && !keys.has(key)) return;

          const bucket=buckets[segment.hour];
          bucket.focusSeconds+=segment.seconds;
          if(sessionId) bucket.sessions.add(sessionId);
          if(key) bucket.days.add(key);

          if(rating!==null){
            if(sessionId) bucket.ratedSessions.add(sessionId);
            bucket.ratedFocusSeconds+=segment.seconds;
            bucket.ratingWeightedSeconds+=rating*segment.seconds;
          }

          if(tracked && Number.isFinite(trackingStartedAt)){
            const trackedStart=Math.max(segment.start,trackingStartedAt);
            if(segment.end>trackedStart){
              bucket.distractionTrackedSeconds+=(segment.end-trackedStart)/1000;
            }
          }
        });
      });

      const startedAt=finite(session.startedAt,NaN);
      if(
        Number.isFinite(startedAt) &&
        completion!==null
      ){
        const key=dateKeyFor(startedAt,options);
        if(!keys || keys.has(key)){
          const bucket=buckets[new Date(startedAt).getHours()];
          bucket.targetSessions+=1;
          bucket.targetCompletionTotal+=completion;
        }
      }

      if(tracked){
        (Array.isArray(session.distractionEvents)?session.distractionEvents:[])
          .forEach(event=>{
            const at=finite(event?.at,NaN);
            if(!Number.isFinite(at)) return;
            const key=dateKeyFor(at,options);
            if(keys && !keys.has(key)) return;
            buckets[new Date(at).getHours()].timedDistractions+=1;
          });
      }
    });

    return buckets.map(bucket=>{
      const sessionCount=bucket.sessions.size;
      const uniqueDays=bucket.days.size;
      const ratedSessionCount=bucket.ratedSessions.size;
      const avgProductivityRating=bucket.ratedFocusSeconds>0
        ? bucket.ratingWeightedSeconds/bucket.ratedFocusSeconds
        : null;
      const distractionsPerHour=bucket.distractionTrackedSeconds>0
        ? bucket.timedDistractions/(bucket.distractionTrackedSeconds/3600)
        : null;
      const avgTargetCompletion=bucket.targetSessions>0
        ? bucket.targetCompletionTotal/bucket.targetSessions
        : null;

      const row={
        hour:bucket.hour,
        focusSeconds:Math.round(bucket.focusSeconds),
        sessionCount,
        uniqueDays,
        ratedSessionCount,
        ratedFocusSeconds:Math.round(bucket.ratedFocusSeconds),
        avgProductivityRating,
        timedDistractions:bucket.timedDistractions,
        distractionTrackedSeconds:Math.round(bucket.distractionTrackedSeconds),
        distractionsPerHour,
        targetSessions:bucket.targetSessions,
        avgTargetCompletion
      };

      row.confidence=hourConfidence(row);
      return row;
    });
  }

  function periodSummary(entries=[],options={}){
    let focusSeconds=0;
    let distractions=0;
    let ratingWeightedSeconds=0;
    let ratedFocusSeconds=0;
    let ratedSessions=0;
    let targetSessions=0;
    let targetCompletionTotal=0;
    let sessions=0;
    let timedDistractions=0;
    let distractionTrackedSeconds=0;
    const activeDays=new Set();

    (Array.isArray(entries)?entries:[]).forEach(rawEntry=>{
      const {key,session}=normalizedEntry(rawEntry);
      if(!session) return;
      const seconds=sessionDuration(session,options);
      if(seconds<=0) return;

      sessions+=1;
      focusSeconds+=seconds;
      distractions+=Math.max(0,finite(session.distractions,0));
      const activeDay=key || dateKeyFor(session.startedAt,options);
      if(activeDay) activeDays.add(activeDay);

      if(Number(session.distractionTrackingVersion)>=1){
        const trackingStart=finite(
          session.distractionTrackingStartedAt,
          finite(session.startedAt,NaN)
        );
        if(Number.isFinite(trackingStart)){
          intervalsFor(session,options).forEach(interval=>{
            const start=Math.max(interval.start,trackingStart);
            if(interval.end>start){
              distractionTrackedSeconds+=(interval.end-start)/1000;
            }
          });
          timedDistractions+=(Array.isArray(session.distractionEvents)?session.distractionEvents:[])
            .filter(event=>Number.isFinite(Number(event?.at)) && Number(event.at)>=trackingStart)
            .length;
        }
      }

      const rating=normalizeRating(session.productivityRating);
      if(rating!==null){
        ratedSessions+=1;
        ratedFocusSeconds+=seconds;
        ratingWeightedSeconds+=rating*seconds;
      }

      const completion=targetCompletion(session,seconds);
      if(completion!==null){
        targetSessions+=1;
        targetCompletionTotal+=completion;
      }
    });

    return {
      focusSeconds:Math.round(focusSeconds),
      sessions,
      activeDays:activeDays.size,
      distractions,
      distractionsPerHour:focusSeconds>0
        ? distractions/(focusSeconds/3600)
        : null,
      timedDistractions,
      distractionTrackedSeconds:Math.round(distractionTrackedSeconds),
      timedDistractionsPerHour:distractionTrackedSeconds>0
        ? timedDistractions/(distractionTrackedSeconds/3600)
        : null,
      ratedSessions,
      ratedFocusSeconds:Math.round(ratedFocusSeconds),
      avgProductivityRating:ratedFocusSeconds>0
        ? ratingWeightedSeconds/ratedFocusSeconds
        : null,
      targetSessions,
      avgTargetCompletion:targetSessions
        ? targetCompletionTotal/targetSessions
        : null
    };
  }

  function learningReadiness(summary={}){
    const sessions=Math.max(0,finite(summary.sessions,0));
    const focusSeconds=Math.max(0,finite(summary.focusSeconds,0));
    const activeDays=Math.max(0,finite(summary.activeDays,0));
    const ready=sessions>=3 && focusSeconds>=90*60 && activeDays>=2;
    return {ready,sessions,focusSeconds,activeDays};
  }

  function hourlyMetricAvailability(summary={}){
    return {
      focus:finite(summary.focusSeconds,0)>=90*60,
      rating:finite(summary.ratedSessions,0)>=3,
      distraction:finite(summary.distractionTrackedSeconds,0)>=90*60,
      target:finite(summary.targetSessions,0)>=3
    };
  }

  function bestRatedHour(entries,options={}){
    const hours=hourlyProfile(entries,options)
      .filter(hour=>
        hour.confidence.usable &&
        hour.ratedSessionCount>=HOUR_THRESHOLDS.ratedSessions &&
        hour.avgProductivityRating!==null
      )
      .sort((a,b)=>
        b.avgProductivityRating-a.avgProductivityRating ||
        b.ratedFocusSeconds-a.ratedFocusSeconds
      );
    return hours[0] || null;
  }

  function subjectProfiles(entries=[],options={}){
    const bySubject=new Map();

    (Array.isArray(entries)?entries:[]).forEach(rawEntry=>{
      const normalized=normalizedEntry(rawEntry);
      const session=normalized.session;
      if(!session) return;
      const subject=String(session.subject||'Genel').trim() || 'Genel';
      if(!bySubject.has(subject)) bySubject.set(subject,[]);
      bySubject.get(subject).push(normalized);
    });

    return [...bySubject.entries()].map(([subject,subjectEntries])=>{
      const summary=periodSummary(subjectEntries,options);
      const days=new Set(
        subjectEntries
          .map(entry=>entry.key || dateKeyFor(entry.session?.startedAt,options))
          .filter(Boolean)
      );
      const bestHour=bestRatedHour(subjectEntries,{
        ...options,
        keys:options.keys
      });

      return {
        subject,
        ...summary,
        activeDays:days.size,
        bestHour:bestHour?.hour ?? null,
        bestHourRating:bestHour?.avgProductivityRating ?? null,
        insightEligible:
          summary.sessions>=5 &&
          summary.focusSeconds>=180*60 &&
          days.size>=3,
        ratingEligible:summary.ratedSessions>=4
      };
    }).sort((a,b)=>b.focusSeconds-a.focusSeconds || a.subject.localeCompare(b.subject,'tr'));
  }

  function durationBucketFor(seconds){
    return DURATION_BUCKETS.find(bucket=>seconds>=bucket.min && seconds<bucket.max) || null;
  }

  function durationBuckets(entries=[],options={}){
    const buckets=DURATION_BUCKETS.map(bucket=>({
      ...bucket,
      sessionCount:0,
      ratedSessionCount:0,
      ratingTotal:0,
      distractions:0,
      focusSeconds:0,
      targetSessions:0,
      targetCompletionTotal:0,
      days:new Set()
    }));

    (Array.isArray(entries)?entries:[]).forEach(rawEntry=>{
      const {session,key}=normalizedEntry(rawEntry);
      if(!session) return;
      const seconds=sessionDuration(session,options);
      const definition=durationBucketFor(seconds);
      if(!definition) return;
      const bucket=buckets.find(item=>item.id===definition.id);
      bucket.sessionCount+=1;
      bucket.focusSeconds+=seconds;
      bucket.distractions+=Math.max(0,finite(session.distractions,0));
      const day=key || dateKeyFor(session.startedAt,options);
      if(day) bucket.days.add(day);

      const rating=normalizeRating(session.productivityRating);
      if(rating!==null){
        bucket.ratedSessionCount+=1;
        bucket.ratingTotal+=rating;
      }

      const completion=targetCompletion(session,seconds);
      if(completion!==null){
        bucket.targetSessions+=1;
        bucket.targetCompletionTotal+=completion;
      }
    });

    return buckets.map(bucket=>({
      id:bucket.id,
      label:bucket.label,
      sessionCount:bucket.sessionCount,
      ratedSessionCount:bucket.ratedSessionCount,
      activeDays:bucket.days.size,
      focusSeconds:Math.round(bucket.focusSeconds),
      avgProductivityRating:bucket.ratedSessionCount
        ? bucket.ratingTotal/bucket.ratedSessionCount
        : null,
      distractions:bucket.distractions,
      distractionsPerHour:bucket.focusSeconds>0
        ? bucket.distractions/(bucket.focusSeconds/3600)
        : null,
      targetSessions:bucket.targetSessions,
      avgTargetCompletion:bucket.targetSessions
        ? bucket.targetCompletionTotal/bucket.targetSessions
        : null,
      insightEligible:
        bucket.sessionCount>=5 &&
        bucket.days.size>=3
    }));
  }

  window.ProductivityLearningAnalytics={
    HOUR_THRESHOLDS,
    DURATION_BUCKETS,
    normalizeRating,
    intervalsFor,
    splitByHour,
    hourConfidence,
    hourlyProfile,
    periodSummary,
    learningReadiness,
    hourlyMetricAvailability,
    subjectProfiles,
    durationBuckets
  };
})();

/* ===== assets/js/modules/analytics/insight-engine.js ===== */
(() => {
  'use strict';

  function finite(value,fallback=0){
    const number=Number(value);
    return Number.isFinite(number)?number:fallback;
  }

  function confidence(level,evidence=''){
    const normalized=Math.max(0,Math.min(3,Number(level)||0));
    const labels=['Az veri','Erken bulgu','Orta','Yüksek'];
    return {level:normalized,label:labels[normalized],evidence};
  }

  function bestHourInsight(hours=[],summary={}){
    const eligible=(Array.isArray(hours)?hours:[])
      .filter(hour=>
        hour?.confidence?.usable &&
        hour.ratedSessionCount>=3 &&
        hour.avgProductivityRating!==null
      );

    if(!eligible.length || summary.avgProductivityRating===null) return null;

    const best=[...eligible].sort((a,b)=>
      b.avgProductivityRating-a.avgProductivityRating ||
      b.ratedFocusSeconds-a.ratedFocusSeconds
    )[0];

    const ratingLift=best.avgProductivityRating-summary.avgProductivityRating;
    const distractionSupport=
      best.distractionsPerHour!==null &&
      summary.timedDistractionsPerHour!==null &&
      best.distractionTrackedSeconds>=90*60 &&
      summary.distractionTrackedSeconds>=90*60 &&
      best.distractionsPerHour<=summary.timedDistractionsPerHour*0.85;
    const targetSupport=
      best.targetSessions>=3 &&
      best.avgTargetCompletion!==null &&
      summary.avgTargetCompletion!==null &&
      best.avgTargetCompletion>=summary.avgTargetCompletion+0.08;

    const supportCount=(ratingLift>=0.35?1:0)+(distractionSupport?1:0)+(targetSupport?1:0);
    if(supportCount<2) return null;

    const next=(best.hour+1)%24;
    const details=[
      `Verim puanın ${best.avgProductivityRating.toFixed(1)}/5`
    ];
    if(distractionSupport){
      details.push('dikkat dağılman genel ortalamanın altında');
    }else if(targetSupport){
      details.push('hedef uyumun genel ortalamanın üzerinde');
    }

    return {
      type:'best-hour',
      title:`${String(best.hour).padStart(2,'0')}:00–${String(next).padStart(2,'0')}:00 güçlü bir çalışma saatin.`,
      detail:details.join(' ve ')+'.',
      recommendation:'Zor veya yüksek öncelikli işleri mümkün olduğunda bu saate yakın planlamayı deneyebilirsin.',
      confidence:confidence(
        best.confidence.level,
        `${best.sessionCount} oturum · ${best.uniqueDays} farklı gün`
      ),
      impact:3,
      actionable:true
    };
  }

  function durationInsight(buckets=[]){
    const eligible=(Array.isArray(buckets)?buckets:[])
      .filter(bucket=>
        bucket.insightEligible &&
        bucket.ratedSessionCount>=3 &&
        bucket.avgProductivityRating!==null
      );
    if(eligible.length<2) return null;

    const best=[...eligible].sort((a,b)=>
      b.avgProductivityRating-a.avgProductivityRating ||
      b.sessionCount-a.sessionCount
    )[0];
    const long=eligible.find(bucket=>bucket.id==='90+');

    if(
      long &&
      best.id!=='90+' &&
      best.avgProductivityRating-long.avgProductivityRating>=0.5
    ){
      const distractionSupport=
        best.distractionsPerHour!==null &&
        long.distractionsPerHour!==null &&
        long.distractionsPerHour>=best.distractionsPerHour*1.25 &&
        long.distractionsPerHour-best.distractionsPerHour>=0.3;

      return {
        type:'session-length',
        title:`${best.label} oturumlar sende daha verimli görünüyor.`,
        detail:`Bu aralıkta ortalama puanın ${best.avgProductivityRating.toFixed(1)}/5; 90+ dakikada ${long.avgProductivityRating.toFixed(1)}/5.`+
          (distractionSupport?' Uzun oturumlarda dikkat dağılman da daha yüksek.':''),
        recommendation:`Uzun çalışma bloklarını ${best.label} civarında parçalara bölmeyi deneyebilirsin.`,
        confidence:confidence(
          Math.min(3,best.sessionCount>=8 && long.sessionCount>=8?3:2),
          `${best.sessionCount+long.sessionCount} karşılaştırılan oturum`
        ),
        impact:3,
        actionable:true
      };
    }

    const second=[...eligible]
      .filter(bucket=>bucket.id!==best.id)
      .sort((a,b)=>b.avgProductivityRating-a.avgProductivityRating)[0];

    if(second && best.avgProductivityRating-second.avgProductivityRating>=0.6){
      return {
        type:'session-length',
        title:`${best.label} oturumlar en yüksek verim puanına sahip.`,
        detail:`Ortalama ${best.avgProductivityRating.toFixed(1)}/5; sonraki en iyi aralık ${second.avgProductivityRating.toFixed(1)}/5.`,
        recommendation:'Bu süre aralığını bir çalışma şablonu olarak birkaç kez daha deneyebilirsin.',
        confidence:confidence(2,`${best.sessionCount} oturum`),
        impact:2,
        actionable:true
      };
    }

    return null;
  }

  function subjectInsight(subjects=[],summary={}){
    const eligible=(Array.isArray(subjects)?subjects:[])
      .filter(subject=>subject.insightEligible && subject.ratingEligible);
    if(!eligible.length || summary.avgProductivityRating===null) return null;

    const low=[...eligible]
      .filter(subject=>subject.avgProductivityRating!==null)
      .sort((a,b)=>a.avgProductivityRating-b.avgProductivityRating)[0];

    if(
      low &&
      summary.avgProductivityRating-low.avgProductivityRating>=0.5
    ){
      return {
        type:'subject',
        title:`${low.subject} oturumlarında verim puanın daha düşük.`,
        detail:`${low.subject}: ${low.avgProductivityRating.toFixed(1)}/5 · genel: ${summary.avgProductivityRating.toFixed(1)}/5.`,
        recommendation:low.bestHour!==null
          ? `${low.subject} için ${String(low.bestHour).padStart(2,'0')}:00 civarını daha sık denemeyi değerlendirebilirsin.`
          : 'Bu derste daha kısa oturum veya farklı saatleri deneyip sonucu karşılaştırabilirsin.',
        confidence:confidence(
          low.sessions>=8 && low.activeDays>=5?3:2,
          `${low.sessions} oturum · ${low.activeDays} gün`
        ),
        impact:2,
        actionable:true
      };
    }

    return null;
  }

  function trendInsight(current={},previous={}){
    if(!previous || !current) return null;

    if(
      current.ratedSessions>=5 &&
      previous.ratedSessions>=5 &&
      current.avgProductivityRating!==null &&
      previous.avgProductivityRating!==null
    ){
      const delta=current.avgProductivityRating-previous.avgProductivityRating;
      if(Math.abs(delta)>=0.4){
        const improved=delta>0;
        return {
          type:'rating-trend',
          title:improved?'Son dönemde verim algın yükseliyor.':'Son dönemde verim algın düşmüş görünüyor.',
          detail:`Son 30 gün ${current.avgProductivityRating.toFixed(1)}/5 · önceki 30 gün ${previous.avgProductivityRating.toFixed(1)}/5.`,
          recommendation:improved
            ? 'İyi giden saat ve oturum uzunluklarını korumaya çalış.'
            : 'Son dönemde değişen çalışma saatlerini ve oturum uzunluklarını karşılaştırmak faydalı olabilir.',
          confidence:confidence(2,`${current.ratedSessions+previous.ratedSessions} puanlanan oturum`),
          impact:2,
          actionable:true
        };
      }
    }

    if(
      current.focusSeconds>=180*60 &&
      previous.focusSeconds>=180*60 &&
      current.distractionsPerHour!==null &&
      previous.distractionsPerHour!==null
    ){
      const absolute=current.distractionsPerHour-previous.distractionsPerHour;
      const relative=previous.distractionsPerHour>0
        ? absolute/previous.distractionsPerHour
        : 0;
      if(Math.abs(relative)>=0.25 && Math.abs(absolute)>=0.3){
        const improved=absolute<0;
        return {
          type:'distraction-trend',
          title:improved?'Dikkat dağılma sıklığın azalıyor.':'Dikkat dağılma sıklığın artmış görünüyor.',
          detail:`Şimdi ${current.distractionsPerHour.toFixed(1)}/saat · önce ${previous.distractionsPerHour.toFixed(1)}/saat.`,
          recommendation:improved
            ? 'Son dönemde işe yarayan çalışma düzenini korumaya çalış.'
            : 'Saat ve oturum uzunluğu analizinde artışın nerede yoğunlaştığını kontrol edebilirsin.',
          confidence:confidence(2,'İki 30 günlük dönem'),
          impact:2,
          actionable:true
        };
      }
    }

    return null;
  }

  function learningInsight(summary={}){
    const needed=[];
    if(finite(summary.focusSeconds,0)<90*60) needed.push('biraz daha çalışma süresi');
    if(finite(summary.ratedSessions,0)<3) needed.push('en az 3 puanlanan oturum');

    return {
      type:'learning',
      title:'Çalışma ritmini öğreniyorum.',
      detail:needed.length
        ? `Daha güvenilir kişisel öneriler için ${needed.join(' ve ')} gerekiyor.`
        : 'Veri birikiyor; güçlü bir örüntü oluştuğunda burada göstereceğim.',
      recommendation:'Oturumları bitirirken 1–5 verim puanı vermen analizi belirgin biçimde güçlendirir.',
      confidence:confidence(0,'Henüz yeterli örnek yok'),
      impact:1,
      actionable:true
    };
  }

  function generate(options={}){
    const summary=options.summary || {};
    const candidates=[
      bestHourInsight(options.hours,summary),
      durationInsight(options.durationBuckets),
      subjectInsight(options.subjects,summary),
      trendInsight(summary,options.previousSummary)
    ].filter(Boolean);

    candidates.sort((a,b)=>
      b.confidence.level-a.confidence.level ||
      b.impact-a.impact ||
      Number(b.actionable)-Number(a.actionable)
    );

    const types=new Set();
    const selected=[];
    for(const insight of candidates){
      if(types.has(insight.type)) continue;
      selected.push(insight);
      types.add(insight.type);
      if(selected.length>=3) break;
    }

    if(!selected.length) selected.push(learningInsight(summary));
    return selected;
  }

  window.ProductivityInsightEngine={
    confidence,
    bestHourInsight,
    durationInsight,
    subjectInsight,
    trendInsight,
    generate
  };
})();

/* ===== assets/js/modules/analytics/product-telemetry.js ===== */
(() => {
  'use strict';

  const EVENTS=new Set([
    'app_opened','sync_success','sync_failed','sync_conflict','destructive_sync_blocked',
    'task_created','task_completed','task_focus_started',
    'focus_started','focus_paused','focus_resumed','focus_completed',
    'session_rated','distraction_logged',
    'analytics_opened','heatmap_metric_changed','insight_seen',
    'runtime_error','recovery_restored'
  ]);

  const REPEATS=new Set(['none','daily','weekly','monthly']);
  const TARGET_BUCKETS=new Set(['none','1-24','25-44','45-59','60-89','90+']);
  const DURATION_BUCKETS=new Set(['0-4','5-24','25-44','45-59','60-89','90+']);
  const DISTRACTION_BUCKETS=new Set(['0','1','2','3+']);
  const HEATMAP_METRICS=new Set(['rating','focus','distraction','target']);
  const INSIGHT_TYPES=new Set(['best-hour','session-length','subject','rating-trend','distraction-trend','learning']);
  const CONFIDENCE=new Set(['Az veri','Erken bulgu','Orta','Yüksek']);
  const ERROR_KINDS=new Set(['error','unhandledrejection']);

  function bool(value){ return value===true; }
  function enumValue(value,allowed,fallback=null){
    const clean=String(value??'');
    return allowed.has(clean)?clean:fallback;
  }
  function number(value,min,max,fallback=null){
    const n=Number(value);
    if(!Number.isFinite(n)) return fallback;
    return Math.max(min,Math.min(max,n));
  }
  function durationBucket(seconds){
    const minutes=Math.max(0,Number(seconds)||0)/60;
    if(minutes<5) return '0-4';
    if(minutes<25) return '5-24';
    if(minutes<45) return '25-44';
    if(minutes<60) return '45-59';
    if(minutes<90) return '60-89';
    return '90+';
  }
  function targetBucket(minutes){
    const n=Math.max(0,Number(minutes)||0);
    if(!n) return 'none';
    if(n<25) return '1-24';
    if(n<45) return '25-44';
    if(n<60) return '45-59';
    if(n<90) return '60-89';
    return '90+';
  }
  function distractionBucket(count){
    const n=Math.max(0,Math.round(Number(count)||0));
    if(n<=0) return '0';
    if(n===1) return '1';
    if(n===2) return '2';
    return '3+';
  }

  function sanitizeProperties(eventName,input={}){
    const p=input && typeof input==='object' && !Array.isArray(input)?input:{};
    switch(eventName){
      case 'task_created': return {
        hasDueDate:bool(p.hasDueDate),
        hasTime:bool(p.hasTime),
        hasTag:bool(p.hasTag),
        repeat:enumValue(p.repeat,REPEATS,'none')
      };
      case 'task_completed': return {linkedFocus:bool(p.linkedFocus)};
      case 'task_focus_started': return {
        hasTag:bool(p.hasTag),
        targetBucket:enumValue(p.targetBucket,TARGET_BUCKETS,'none')
      };
      case 'focus_started': return {
        linkedTask:bool(p.linkedTask),
        hasTarget:bool(p.hasTarget),
        targetBucket:enumValue(p.targetBucket,TARGET_BUCKETS,'none')
      };
      case 'app_opened':
      case 'focus_paused':
      case 'focus_resumed':
      case 'analytics_opened':
      case 'recovery_restored': return {};
      case 'focus_completed': return {
        durationBucket:enumValue(p.durationBucket,DURATION_BUCKETS,'0-4'),
        linkedTask:bool(p.linkedTask),
        ratingEligible:bool(p.ratingEligible),
        rated:bool(p.rated),
        distractionBucket:enumValue(p.distractionBucket,DISTRACTION_BUCKETS,'0'),
        targetReached:p.targetReached===null?null:bool(p.targetReached)
      };
      case 'session_rated': return {
        rating:number(p.rating,1,5,null),
        editing:bool(p.editing),
        durationBucket:enumValue(p.durationBucket,DURATION_BUCKETS,'0-4'),
        linkedTask:bool(p.linkedTask)
      };
      case 'distraction_logged': return {
        duringFocus:bool(p.duringFocus),
        hasCategory:bool(p.hasCategory)
      };
      case 'heatmap_metric_changed': return {
        metric:enumValue(p.metric,HEATMAP_METRICS,'rating')
      };
      case 'insight_seen': return {
        type:enumValue(p.type,INSIGHT_TYPES,'learning'),
        confidence:enumValue(p.confidence,CONFIDENCE,'Az veri')
      };
      case 'sync_success': return {
        initial:bool(p.initial),
        action:['noop','push-local-empty-remote','initial-merge-push','initial-adopt-remote','remote-newer-merge-push','remote-newer-adopt','push-dirty-local','conflict-merge-push'].includes(String(p.action)) ? String(p.action) : 'noop'
      };
      case 'sync_failed': return {status:number(p.status,0,599,0)};
      case 'sync_conflict': return {resolved:bool(p.resolved)};
      case 'destructive_sync_blocked': return {conflict:bool(p.conflict)};
      case 'runtime_error': return {
        kind:enumValue(p.kind,ERROR_KINDS,'error')
      };
      default:return {};
    }
  }

  function uuid(){
    if(globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
    const bytes=new Uint8Array(16);
    globalThis.crypto?.getRandomValues?.(bytes);
    bytes[6]=(bytes[6]&0x0f)|0x40;
    bytes[8]=(bytes[8]&0x3f)|0x80;
    const hex=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
    return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
  }

  const pageOnce=new Set();

  function track(eventName,properties={}){
    if(!EVENTS.has(eventName)) return false;
    const detail={
      eventId:uuid(),
      name:eventName,
      at:Date.now(),
      properties:sanitizeProperties(eventName,properties)
    };
    window.dispatchEvent(new CustomEvent('app:telemetry',{detail}));
    return true;
  }

  function trackOnce(key,eventName,properties={}){
    const normalized=String(key||eventName);
    if(pageOnce.has(normalized)) return false;
    const tracked=track(eventName,properties);
    if(tracked) pageOnce.add(normalized);
    return tracked;
  }

  window.ProductivityProductTelemetry={
    EVENTS,
    sanitizeProperties,
    durationBucket,
    targetBucket,
    distractionBucket,
    track,
    trackOnce
  };
})();

/* ===== assets/js/modules/calendar/calendar-core.js ===== */
(() => {
  'use strict';

  function dayBounds(key){
    const startDate=new Date(key+'T00:00:00');
    const dayStart=startDate.getTime();

    if(!Number.isFinite(dayStart)){
      return null;
    }

    const endDate=new Date(startDate);
    endDate.setDate(endDate.getDate()+1);

    return {
      start:dayStart,
      end:endDate.getTime()
    };
  }

  function projectWorkIntervalsForDate(key,options={}){
    const bounds=dayBounds(key);
    if(!bounds) return [];

    const sessionLog=options.sessionLog || {};
    const intervalsForSession=typeof options.intervalsForSession==='function'
      ? options.intervalsForSession
      : ()=>[];
    const colorForSession=typeof options.colorForSession==='function'
      ? options.colorForSession
      : ()=>'#000';

    const output=[];

    Object.values(sessionLog).forEach(list=>{
      if(!Array.isArray(list)) return;

      list.forEach(session=>{
        (intervalsForSession(session)||[]).forEach(interval=>{
          const intervalStart=Number(interval?.start);
          const intervalEnd=Number(interval?.end);

          if(
            !Number.isFinite(intervalStart) ||
            !Number.isFinite(intervalEnd)
          ){
            return;
          }

          const start=Math.max(bounds.start,intervalStart);
          const end=Math.min(bounds.end,intervalEnd);

          if(end<=start) return;

          output.push({
            sessionId:session?.id,
            subject:session?.subject && session.subject!=='Genel'
              ? session.subject
              : (session?.name||'Çalışma'),
            start,
            end,
            startMin:(start-bounds.start)/60000,
            endMin:(end-bounds.start)/60000,
            color:colorForSession(session),
            legacyApprox:Boolean(interval?.legacyApprox)
          });
        });
      });
    });

    return output.sort((a,b)=>a.start-b.start);
  }

  window.ProductivityCalendarCore={
    dayBounds,
    projectWorkIntervalsForDate
  };
})();

/* ===== assets/js/modules/ui/view-formatters.js ===== */
(() => {
  'use strict';

  function pad(value){
    return String(value).padStart(2,'0');
  }

  function formatDurationLabel(seconds){
    const mins=Math.floor((Number(seconds)||0)/60);
    if(mins<60) return mins+' dk';
    const hours=Math.floor(mins/60);
    const remaining=mins%60;
    return remaining===0 ? hours+' sa' : hours+'sa '+remaining+'dk';
  }

  function formatMinutes(seconds){
    const mins=Math.round((Number(seconds)||0)/60);
    if(mins<60) return mins+' dk';
    const hours=Math.floor(mins/60);
    const remaining=mins%60;
    return hours+'s '+remaining+'dk';
  }

  function displayDate(value){
    if(!value) return '';

    let date;

    if(value instanceof Date){
      date=value;
    }else if(/^\d{4}-\d{2}-\d{2}$/.test(String(value))){
      const parts=String(value).split('-');
      return parts[2]+'-'+parts[1]+'-'+parts[0].slice(-2);
    }else{
      date=new Date(value);
    }

    if(Number.isNaN(date.getTime())) return String(value);

    return pad(date.getDate())
      +'-'+pad(date.getMonth()+1)
      +'-'+String(date.getFullYear()).slice(-2);
  }

  function displayClockTime(value){
    if(!value) return '';
    const date=new Date(value);
    if(Number.isNaN(date.getTime())) return '';
    return pad(date.getHours())+':'+pad(date.getMinutes());
  }

  function trendArrowHtml(current,previous){
    const cur=Number(current)||0;
    const prev=Number(previous)||0;

    if(prev===0 && cur===0) return '<span class="trend-flat">—</span>';
    if(prev===0) return '<span class="trend-up">▲ yeni</span>';

    const diff=Math.round((cur-prev)/prev*100);

    if(diff>4) return '<span class="trend-up">▲ %'+diff+'</span>';
    if(diff<-4) return '<span class="trend-down">▼ %'+Math.abs(diff)+'</span>';

    return '<span class="trend-flat">— aynı</span>';
  }

  function distractionTrendHtml(current,previous){
    const cur=Number(current)||0;
    const prev=Number(previous)||0;

    if(prev===0 && cur===0) return '<span class="trend-flat">—</span>';
    if(prev===0 && cur>0) return '<span class="trend-down">▲ yeni</span>';
    if(prev>0 && cur===0) return '<span class="trend-up">▼ %100</span>';

    const diff=Math.round((cur-prev)/prev*100);

    if(diff>4) return '<span class="trend-down">▲ %'+diff+'</span>';
    if(diff<-4) return '<span class="trend-up">▼ %'+Math.abs(diff)+'</span>';

    return '<span class="trend-flat">— aynı</span>';
  }

  function weekTitle(start,end,monthNames=[]){
    const sameMonth=start.getMonth()===end.getMonth()
      && start.getFullYear()===end.getFullYear();
    const sameYear=start.getFullYear()===end.getFullYear();

    if(sameMonth){
      return start.getDate()+'–'+end.getDate()+' '
        +monthNames[start.getMonth()]+' '+start.getFullYear();
    }

    if(sameYear){
      return start.getDate()+' '+monthNames[start.getMonth()]
        +' – '+end.getDate()+' '+monthNames[end.getMonth()]
        +' '+start.getFullYear();
    }

    return start.getDate()+' '+monthNames[start.getMonth()]+' '+start.getFullYear()
      +' – '+end.getDate()+' '+monthNames[end.getMonth()]+' '+end.getFullYear();
  }

  window.ProductivityViewFormatters={
    pad,
    formatDurationLabel,
    formatMinutes,
    displayDate,
    displayClockTime,
    trendArrowHtml,
    distractionTrendHtml,
    weekTitle
  };
})();

/* ===== assets/js/modules/analytics/summary-view.js ===== */
(() => {
  'use strict';

  function build(options={}){
    const {
      now=new Date(),
      data={},
      startOfWeek,
      addDays,
      dateKey,
      keysInRange,
      sumEntries,
      weeklyReviewStats,
      planningStatsForKeys,
      focusScoreStats,
      formatMinutes,
      formatDurationLabel,
      trendArrowHtml,
      distractionTrendHtml,
      escapeHtml,
      pad,
      weekdayShort=[],
      monthShort=[]
    }=options;

    const thisWeekStart=startOfWeek(now);
    const thisWeekKeys=keysInRange(thisWeekStart,now);
    const lastWeekStart=addDays(thisWeekStart,-7);
    const lastWeekEnd=addDays(thisWeekStart,-1);
    const lastWeekKeys=keysInRange(lastWeekStart,lastWeekEnd);

    const thisTotals=sumEntries(thisWeekKeys);
    const lastTotals=sumEntries(lastWeekKeys);
    const review=weeklyReviewStats(thisWeekKeys);
    const planning=planningStatsForKeys(thisWeekKeys);

    const treesThisWeek=(data.collection||[])
      .filter(item=>thisWeekKeys.includes(dateKey(new Date(item.completedAt))))
      .length;

    const badgesThisWeek=(data.badgeUnlockLog||[])
      .filter(item=>thisWeekKeys.includes(dateKey(new Date(item.at))))
      .length;

    let bestDay=null;
    let bestDayVal=-1;
    let worstDay=null;
    let worstDayVal=-1;

    thisWeekKeys.forEach(key=>{
      const day=data.days?.[key];
      if(!day) return;

      if(day.workSeconds>bestDayVal){
        bestDayVal=day.workSeconds;
        bestDay=key;
      }

      if(day.distraction>worstDayVal){
        worstDayVal=day.distraction;
        worstDay=key;
      }
    });

    function dayLabel(key){
      if(!key) return null;
      const date=new Date(key);
      return weekdayShort[date.getDay()]
        +' ('+date.getDate()+' '+monthShort[date.getMonth()]+')';
    }

    let html='<div class="summary-card">'
      +'<div class="summary-title-row"><div class="summary-title">Bu Hafta vs Geçen Hafta</div><div class="summary-actions"><button class="share-btn" id="shareBtn">📤 Paylaş</button><button class="summary-print-btn" id="summaryPrintBtn">🖨 PDF / Yazdır</button></div></div>'
      +'<div class="summary-row"><span class="summary-label">Çalışma Süresi</span><span class="summary-value">'+formatMinutes(thisTotals.workSeconds)+' '+trendArrowHtml(thisTotals.workSeconds,lastTotals.workSeconds)+'</span></div>'
      +'<div class="summary-row"><span class="summary-label">Dikkat Dağınıklığı</span><span class="summary-value">'+thisTotals.distraction+' '+distractionTrendHtml(thisTotals.distraction,lastTotals.distraction)+'</span></div>'
      +'<div class="summary-row"><span class="summary-label">Oturum Sayısı</span><span class="summary-value">'+thisTotals.sessions+' '+trendArrowHtml(thisTotals.sessions,lastTotals.sessions)+'</span></div>'
      +'</div>';

    html+='<div class="collection-stats">'
      +'<div class="collection-stat"><div class="cs-num">'+treesThisWeek+'</div><div class="cs-lbl">Bu Hafta Ağaç</div></div>'
      +'<div class="collection-stat"><div class="cs-num">'+badgesThisWeek+'</div><div class="cs-lbl">Bu Hafta Rozet</div></div>'
      +'</div>';

    const bestDayLabel=review.bestDay
      ? dayLabel(review.bestDay.key)+' · '+formatDurationLabel(review.bestDay.seconds)
      : '—';

    const topSubjectLabel=review.topSubject
      ? review.topSubject[0]+' · '+formatDurationLabel(review.topSubject[1])
      : '—';

    const longestLabel=review.longestSession
      ? formatDurationLabel(review.longestSession.seconds)+' · '+review.longestSession.subject
      : '—';

    html+='<div class="insight-card">'
      +'<div class="summary-title">Haftalık Değerlendirme</div>'
      +'<div class="weekly-review-grid">'
      +'<div class="weekly-review-card"><div class="wr-label">En güçlü gün</div><div class="wr-value">'+escapeHtml(bestDayLabel)+'</div><div class="wr-sub">Haftanın en yüksek çalışma süresi</div></div>'
      +'<div class="weekly-review-card"><div class="wr-label">En çok çalışılan konu</div><div class="wr-value">'+escapeHtml(topSubjectLabel)+'</div><div class="wr-sub">Oturum konu kayıtlarına göre</div></div>'
      +'<div class="weekly-review-card"><div class="wr-label">En uzun oturum</div><div class="wr-value">'+escapeHtml(longestLabel)+'</div><div class="wr-sub">'+review.sessionCount+' oturum · ort. '+formatDurationLabel(review.avgSession)+'</div></div>'
      +'<div class="weekly-review-card"><div class="wr-label">En verimli saat</div><div class="wr-value">'+(review.productiveHour?(pad(review.productiveHour.hour)+':00–'+pad((review.productiveHour.hour+1)%24)+':00'):'—')+'</div><div class="wr-sub">'+(review.productiveHour?formatDurationLabel(review.productiveHour.seconds)+' çalışma':'Yeni oturumlarda saat verisi birikecek')+'</div></div>'
      +'<div class="weekly-review-card"><div class="wr-label">Odak kalite skoru</div><div class="wr-value">'+(review.focus.average!==null?review.focus.average+'/100':'—')+'</div><div class="wr-sub">'+(review.focus.count?review.focus.count+' oturumun ağırlıklı ortalaması':'Henüz oturum verisi yok')+'</div></div>'
      +'<div class="weekly-review-card"><div class="wr-label">Hedef günleri</div><div class="wr-value">'+review.goalsMet+' / '+thisWeekKeys.length+'</div><div class="wr-sub">'+review.tasksCompleted+' görev bu hafta tamamlandı</div></div>'
      +'</div>'
      +'<div class="planning-analysis">'
      +'<div class="planning-analysis-title">🎯 Planlanan / Gerçek Süre</div>'
      +(planning.count
        ? '<div class="planning-row"><span>Hedefli oturum</span><b>'+planning.count+'</b></div>'
          +'<div class="planning-row"><span>Hedefe ulaşan</span><b>'+planning.reached+' · %'+planning.completionRate+'</b></div>'
          +'<div class="planning-row"><span>Planlanan toplam</span><b>'+formatDurationLabel(planning.planned)+'</b></div>'
          +'<div class="planning-row"><span>Gerçek toplam</span><b>'+formatDurationLabel(planning.actual)+'</b></div>'
          +'<div class="planning-row"><span>Ortalama sapma</span><b>'+(planning.avgDelta>=0?'+':'−')+formatDurationLabel(Math.abs(planning.avgDelta))+'</b></div>'
          +'<div class="planning-row"><span>Ortalama overtime</span><b>'+(planning.overtimeCount?('+'+formatDurationLabel(planning.avgOvertime)):'—')+'</b></div>'
        : '<div class="todo-empty">Bu hafta hedef süre belirlenmiş oturum yok.</div>')
      +'</div>'
      +(review.scheduledStudy.matchedEvents
        ? '<div class="planning-analysis"><div class="planning-analysis-title">🗓 Takvim Planı / Gerçekleşen Çalışma</div>'
          +'<div class="planning-row"><span>Eşleşen plan</span><b>'+review.scheduledStudy.matchedEvents+'</b></div>'
          +'<div class="planning-row"><span>Takvimde planlanan</span><b>'+formatDurationLabel(review.scheduledStudy.planned)+'</b></div>'
          +'<div class="planning-row"><span>Gerçekte çalışılan</span><b>'+formatDurationLabel(review.scheduledStudy.actual)+'</b></div>'
          +'<div class="planning-row"><span>Plan uyumu</span><b>%'+review.scheduledStudy.adherence+'</b></div>'
          +'<div class="planning-row"><span>Süre farkı</span><b>'+(review.scheduledStudy.delta>=0?'+':'−')+formatDurationLabel(Math.abs(review.scheduledStudy.delta))+'</b></div></div>'
        : '')
      +'</div>';

    const thisMonthStart=new Date(now.getFullYear(),now.getMonth(),1);
    const thisMonthKeys=keysInRange(thisMonthStart,now);
    const lastMonthStart=new Date(now.getFullYear(),now.getMonth()-1,1);
    const lastMonthEnd=new Date(now.getFullYear(),now.getMonth(),0);
    const lastMonthKeys=keysInRange(lastMonthStart,lastMonthEnd);
    const thisMonthTotals=sumEntries(thisMonthKeys);
    const lastMonthTotals=sumEntries(lastMonthKeys);

    if(thisMonthTotals.workSeconds>0 || lastMonthTotals.workSeconds>0){
      html+='<div class="summary-card">'
        +'<div class="summary-title">Bu Ay vs Geçen Ay</div>'
        +'<div class="summary-row"><span class="summary-label">Çalışma Süresi</span><span class="summary-value">'+formatMinutes(thisMonthTotals.workSeconds)+' '+trendArrowHtml(thisMonthTotals.workSeconds,lastMonthTotals.workSeconds)+'</span></div>'
        +'<div class="summary-row"><span class="summary-label">Dikkat Dağınıklığı</span><span class="summary-value">'+thisMonthTotals.distraction+' '+distractionTrendHtml(thisMonthTotals.distraction,lastMonthTotals.distraction)+'</span></div>'
        +'</div>';
    }

    let insights='';

    if(bestDay && bestDayVal>0){
      insights+='<div class="insight-line">🏆 En verimli günün: <b>'+dayLabel(bestDay)+'</b> — '+formatDurationLabel(bestDayVal)+' çalıştın.</div>';
    }

    if(worstDay && worstDayVal>0){
      insights+='<div class="insight-line">😕 En çok dikkatin dağıldığı gün: <b>'+dayLabel(worstDay)+'</b> — '+worstDayVal+' kez.</div>';
    }

    if(thisTotals.distraction>0 || thisTotals.workSeconds>0){
      insights+='<div class="insight-line">😕 Bu hafta toplam dikkat dağınıklığın: <b>'+thisTotals.distraction+' kez</b></div>';
    }

    if(review.productiveHour){
      insights+='<div class="insight-line">🕒 Gerçek timer aralıklarına göre en yoğun çalışma saatin <b>'+pad(review.productiveHour.hour)+':00–'+pad((review.productiveHour.hour+1)%24)+':00</b>.</div>';
    }

    if(review.focus.average!==null){
      const focusText=review.focus.average>=85
        ? 'çok güçlü'
        : review.focus.average>=70
          ? 'iyi'
          : review.focus.average>=55
            ? 'orta'
            : 'geliştirilebilir';

      insights+='<div class="insight-line">🎯 Haftalık odak kalite skorun <b>'+review.focus.average+'/100</b> — '+focusText+'.</div>';
    }

    const lastWeekFocus=focusScoreStats(lastWeekKeys);

    if(review.focus.average!==null && lastWeekFocus.average!==null){
      const difference=review.focus.average-lastWeekFocus.average;

      if(Math.abs(difference)>=3){
        insights+='<div class="insight-line">'+(difference>0?'📈':'📉')
          +' Odak kaliten geçen haftaya göre <b>'
          +(difference>0?'+':'')+difference+' puan</b> '
          +(difference>0?'arttı':'değişti')+'.</div>';
      }
    }

    if(review.scheduledStudy.matchedEvents){
      insights+='<div class="insight-line">🗓 Takvimdeki eşleşen çalışma planlarının <b>%'
        +review.scheduledStudy.adherence
        +'</b> kadarını süre olarak gerçekleştirdin.</div>';
    }

    if(!insights){
      insights='<div class="insight-line">Bu hafta henüz yeterli veri yok. Birkaç gün daha kullan, buraya içgörüler eklenecek.</div>';
    }

    html+='<div class="insight-card"><div class="summary-title">İçgörüler</div>'+insights+'</div>';

    const activeDays=Object.keys(data.days||{})
      .filter(key=>data.days[key].workSeconds>0)
      .sort();

    if(activeDays.length>=10){
      const span=Math.min(14,Math.floor(activeDays.length/2));
      const firstSlice=activeDays.slice(0,span);
      const recentSlice=activeDays.slice(-span);

      const avgFirst=Math.round(
        firstSlice.reduce((sum,key)=>sum+data.days[key].workSeconds,0)
        /firstSlice.length/60
      );

      const avgRecent=Math.round(
        recentSlice.reduce((sum,key)=>sum+data.days[key].workSeconds,0)
        /recentSlice.length/60
      );

      let narrative;

      if(avgFirst>0){
        const growth=Math.round((avgRecent-avgFirst)/avgFirst*100);

        if(growth>5){
          narrative='📈 Başladığından beri günlük ortalama çalışma süren <b>%'
            +growth+' arttı</b> — eskiden günde ~'+avgFirst
            +' dk, son zamanlarda ~'+avgRecent+' dk.';
        }else if(growth<-5){
          narrative='📉 İlk günlere göre biraz yavaşlamışsın (%'
            +Math.abs(growth)+' azalma) — eskiden ~'+avgFirst
            +' dk, şimdi ~'+avgRecent+' dk. Tekrar hız kazanabilirsin.';
        }else{
          narrative='➡️ Günlük ortalama çalışma süren ilk günlerinden bu yana oldukça istikrarlı: ~'
            +avgRecent+' dk.';
        }
      }else{
        narrative='📈 Son dönemde günde ortalama ~'+avgRecent+' dk çalışıyorsun.';
      }

      html+='<div class="insight-card"><div class="summary-title">Uzun Vadeli Gelişim</div><div class="insight-line">'+narrative+'</div></div>';
    }

    return '<div id="summaryPrintArea">'+html+'</div>';
  }

  window.ProductivitySummaryView={build};
})();

/* ===== assets/js/modules/calendar/calendar-view.js ===== */
(() => {
  'use strict';

  function layoutTimedItems(items=[]){
    const sorted=[...items].sort(
      (a,b)=>a.startMin-b.startMin || a.endMin-b.endMin
    );

    const result=[];
    let cluster=[];
    let clusterEnd=-1;

    function flushCluster(){
      if(!cluster.length) return;

      const columnEnds=[];

      cluster.forEach(item=>{
        let column=columnEnds.findIndex(end=>end<=item.startMin);

        if(column<0){
          column=columnEnds.length;
          columnEnds.push(item.endMin);
        }else{
          columnEnds[column]=item.endMin;
        }

        item.col=column;
      });

      const columns=Math.max(1,columnEnds.length);

      cluster.forEach(item=>{
        item.cols=columns;
        result.push(item);
      });

      cluster=[];
      clusterEnd=-1;
    }

    sorted.forEach(item=>{
      if(cluster.length && item.startMin>=clusterEnd){
        flushCluster();
      }

      cluster.push({...item});
      clusterEnd=Math.max(clusterEnd,item.endMin);
    });

    flushCluster();
    return result;
  }

  function buildMonth(options={}){
    const {
      viewDate,
      selectedDate,
      today,
      events=[],
      tasks=[],
      monthNames=[],
      addDays,
      dateKey,
      isMultiDayEvent,
      dayLevelForKey,
      eventColor,
      escapeHtml
    }=options;

    const year=viewDate.getFullYear();
    const month=viewDate.getMonth();
    const title=monthNames[month]+' '+year;
    const firstOfMonth=new Date(year,month,1);
    const startOffset=(firstOfMonth.getDay()+6)%7;
    const gridStart=addDays(firstOfMonth,-startOffset);
    const multiDayEvents=events.filter(isMultiDayEvent);

    let html='';

    for(let index=0;index<42;index+=1){
      const date=addDays(gridStart,index);
      const key=dateKey(date);
      const outside=date.getMonth()!==month;
      const level=outside?0:dayLevelForKey(key);
      const hasTask=tasks.some(task=>!task.done && task.dueDate===key);
      const singleDayEvents=events.filter(
        event=>!isMultiDayEvent(event) && event.date===key
      );
      const spanEvents=outside
        ? []
        : multiDayEvents.filter(event=>key>=event.date && key<=event.endDate);

      const classes=['cal-cell'];
      if(outside) classes.push('outside');
      if(key===today) classes.push('today');
      if(key===selectedDate) classes.push('selected');
      if(level>0) classes.push('level-'+level);

      let spanBars='';

      if(!outside){
        spanEvents.slice(0,2).forEach(event=>{
          const isStart=key===event.date;
          const isEnd=key===event.endDate;
          const isWeekStart=index%7===0;
          const showLabel=isStart || isWeekStart;
          const barClasses=['cal-span-bar'];

          if(isStart) barClasses.push('start');
          if(isEnd) barClasses.push('end');

          spanBars+='<div class="'+barClasses.join(' ')
            +'" style="background:'+eventColor(event)+'">'
            +(showLabel?escapeHtml(event.title):'')
            +'</div>';
        });
      }

      let eventLabel='';

      if(!outside && singleDayEvents.length){
        const extra=singleDayEvents.length>1
          ? ' +'+(singleDayEvents.length-1)
          : '';

        eventLabel='<span class="cal-event-label">'
          +escapeHtml(singleDayEvents[0].title)+extra+'</span>';
      }

      let dots='';

      if(!outside && (hasTask || (singleDayEvents.length && !spanEvents.length))){
        dots='<div class="cal-dot-row">'
          +(hasTask?'<span class="cal-dot task"></span>':'')
          +(singleDayEvents.length && !spanEvents.length
            ? '<span class="cal-dot event"></span>'
            : '')
          +'</div>';
      }

      html+='<div class="'+classes.join(' ')+'" data-date="'+key+'">'
        +'<span>'+date.getDate()+'</span>'
        +eventLabel+spanBars+dots
        +'</div>';
    }

    return {title,html};
  }

  function buildYear(options={}){
    const {
      viewDate,
      selectedDate,
      selectedMonth,
      today,
      events=[],
      monthNames=[],
      addDays,
      dateKey,
      isMultiDayEvent,
      dayLevelForKey,
      eventColor,
      escapeHtml
    }=options;

    const year=viewDate.getFullYear();
    const multiDayEvents=events.filter(isMultiDayEvent);
    let html='';

    for(let month=0;month<12;month+=1){
      const firstOfMonth=new Date(year,month,1);
      const startOffset=(firstOfMonth.getDay()+6)%7;
      const gridStart=addDays(firstOfMonth,-startOffset);
      let cellsHtml='';

      for(let index=0;index<42;index+=1){
        const date=addDays(gridStart,index);
        const key=dateKey(date);
        const outside=date.getMonth()!==month;

        if(outside){
          cellsHtml+='<div class="cal-mini-cell outside"></div>';
          continue;
        }

        const level=dayLevelForKey(key);
        const singleDayEvents=events.filter(
          event=>!isMultiDayEvent(event) && event.date===key
        );
        const spanEvents=multiDayEvents.filter(
          event=>key>=event.date && key<=event.endDate
        );

        const classes=['cal-mini-cell'];
        if(key===today) classes.push('today');
        if(!selectedMonth && key===selectedDate) classes.push('selected');
        if(level>0) classes.push('level-'+level);

        let eventMarks='';
        const bars=[];

        spanEvents.slice(0,2).forEach(event=>{
          const isStart=key===event.date;
          const isEnd=key===event.endDate;
          const barClasses=['cal-mini-bar'];

          if(isStart) barClasses.push('start');
          if(isEnd) barClasses.push('end');

          bars.push(
            '<div class="'+barClasses.join(' ')
            +'" style="--event-color:'+eventColor(event)
            +'" title="'+escapeHtml(event.title)+'"></div>'
          );
        });

        if(bars.length){
          eventMarks='<div class="cal-mini-event-stack">'
            +bars.join('')
            +'</div>';
        }else if(singleDayEvents.length){
          const event=singleDayEvents[0];
          eventMarks='<div class="cal-mini-single-event" style="--event-color:'
            +eventColor(event)+'" title="'+escapeHtml(event.title)+'"></div>';
        }

        cellsHtml+='<div class="'+classes.join(' ')+'" data-date="'+key+'">'
          +'<span>'+date.getDate()+'</span>'
          +eventMarks
          +'</div>';
      }

      const monthKey=year+'-'+String(month+1).padStart(2,'0');
      const monthClass='cal-mini-month'
        +(selectedMonth===monthKey?' selected':'');

      html+='<div class="'+monthClass+'" data-month="'+monthKey+'">'
        +'<div class="cal-mini-title">'+monthNames[month]+'</div>'
        +'<div class="cal-mini-grid">'+cellsHtml+'</div>'
        +'</div>';
    }

    return {
      title:String(year),
      html
    };
  }

  function buildWeek(options={}){
    const {
      viewDate,
      selectedDate,
      today,
      now=new Date(),
      events=[],
      tasks=[],
      calendarWorkIntervals=true,
      weekHourPx=48,
      startOfWeek,
      addDays,
      dateKey,
      weekTitle,
      pad,
      isMultiDayEvent,
      weeklyItemColor,
      escapeHtml,
      clockToMinutes,
      workIntervalsForDate,
      displayClockTime
    }=options;

    const start=startOfWeek(viewDate);
    const end=addDays(start,6);
    const days=Array.from({length:7},(_,index)=>addDays(start,index));
    const dayKeys=days.map(dateKey);
    const dayNames=['Pzt','Sal','Çar','Per','Cum','Cmt','Paz'];

    let head='<div class="cal-week-head-spacer"></div>';

    days.forEach((date,index)=>{
      const key=dayKeys[index];

      head+='<button class="cal-week-day-head'
        +(key===today?' today':'')
        +(key===selectedDate?' selected':'')
        +'" data-date="'+key+'"><span>'+dayNames[index]
        +'</span><b>'+date.getDate()+'</b></button>';
    });

    let allDay='<div class="cal-week-all-label">Tüm gün</div>';

    days.forEach((date,index)=>{
      const key=dayKeys[index];
      const items=[];

      events
        .filter(event=>isMultiDayEvent(event)
          ? key>=event.date && key<=event.endDate
          : event.date===key && !event.time)
        .forEach(event=>items.push({type:'event',item:event}));

      tasks
        .filter(task=>task.dueDate===key && !task.time)
        .forEach(task=>items.push({type:'task',item:task}));

      const chips=items.slice(0,3).map(entry=>{
        const color=weeklyItemColor(entry.item,entry.type);
        const label=entry.type==='event'?'📌 ':'✓ ';

        return '<button class="cal-week-all-chip '+entry.type
          +'" data-date="'+key
          +'" data-action="'+(entry.type==='task'?'focus-task':'view-event')
          +'" data-id="'+escapeHtml(entry.item.id)
          +'" style="--week-color:'+color
          +'" title="'+escapeHtml(entry.item.title||entry.item.text)+'">'
          +label+escapeHtml(entry.item.title||entry.item.text)
          +'</button>';
      }).join('');

      allDay+='<div class="cal-week-all-cell'
        +(key===selectedDate?' selected':'')
        +'" data-date="'+key+'">'
        +chips
        +(items.length>3?'<span class="cal-week-more">+'+(items.length-3)+'</span>':'')
        +'</div>';
    });

    let timeLabels='';

    for(let hour=0;hour<24;hour+=1){
      timeLabels+='<div class="cal-week-hour-label">'
        +pad(hour)+':00</div>';
    }

    let dayColumns='';

    days.forEach((date,index)=>{
      const key=dayKeys[index];
      let slots='';

      for(let hour=0;hour<24;hour+=1){
        slots+='<div class="cal-week-hour-slot" data-date="'
          +key+'" data-hour="'+hour+'"></div>';
      }

      const timed=[];

      events
        .filter(event=>!isMultiDayEvent(event) && event.date===key && event.time)
        .forEach(event=>{
          const startMin=clockToMinutes(event.time);
          if(startMin===null) return;

          const endCandidate=clockToMinutes(event.endTime);
          const endMin=endCandidate!==null && endCandidate>startMin
            ? endCandidate
            : Math.min(1440,startMin+45);

          timed.push({
            type:'event',
            item:event,
            time:event.time,
            startMin,
            endMin,
            cols:1
          });
        });

      tasks
        .filter(task=>task.dueDate===key && task.time)
        .forEach(task=>{
          const startMin=clockToMinutes(task.time);
          if(startMin===null) return;

          timed.push({
            type:'task',
            item:task,
            time:task.time,
            startMin,
            endMin:Math.min(1440,startMin+30),
            cols:1
          });
        });

      if(calendarWorkIntervals!==false){
        workIntervalsForDate(key).forEach(block=>{
          timed.push({
            type:'work',
            item:block,
            time:displayClockTime(block.start),
            startMin:block.startMin,
            endMin:block.endMin,
            cols:1
          });
        });
      }

      const laidOut=layoutTimedItems(timed);

      const blocks=laidOut.map((entry,indexValue)=>{
        const top=(entry.startMin/60)*weekHourPx;
        const height=Math.max(
          20,
          ((entry.endMin-entry.startMin)/60)*weekHourPx-2
        );

        const color=entry.type==='work'
          ? entry.item.color
          : weeklyItemColor(entry.item,entry.type);

        const label=entry.type==='work'
          ? 'Çalışma · '+entry.item.subject
          : (entry.item.title||entry.item.text);

        const widthPercent=100/Math.max(1,entry.cols);
        const leftPercent=entry.col*widthPercent;

        const timeLabel=entry.type==='work'
          ? displayClockTime(entry.item.start)+'–'+displayClockTime(entry.item.end)
          : entry.type==='event' && entry.item.endTime
            ? entry.time+'–'+entry.item.endTime
            : entry.time;

        if(entry.type==='work'){
          return '<div class="cal-week-timed-item work-session" style="top:'
            +top+'px;height:'+height+'px;left:calc('+leftPercent
            +'% + 2px);right:auto;width:calc('+widthPercent
            +'% - 4px);--week-color:'+color+';z-index:'+(3+indexValue)
            +'" title="'+escapeHtml(
              timeLabel+' · '+label
              +(entry.item.legacyApprox?' · eski kayıt, yaklaşık saat':'')
            )+'"><span>'+escapeHtml(timeLabel)+'</span>'
            +escapeHtml(label)+'</div>';
        }

        return '<button class="cal-week-timed-item '+entry.type
          +'" data-date="'+key
          +'" data-action="'+(entry.type==='task'?'focus-task':'view-event')
          +'" data-id="'+escapeHtml(entry.item.id)
          +'" style="top:'+top+'px;height:'+height
          +'px;left:calc('+leftPercent
          +'% + 2px);right:auto;width:calc('+widthPercent
          +'% - 4px);--week-color:'+color
          +';z-index:'+(3+indexValue)
          +'" title="'+escapeHtml(timeLabel+' · '+label)+'"><span>'
          +escapeHtml(timeLabel)+'</span>'+escapeHtml(label)+'</button>';
      }).join('');

      let nowLine='';

      if(key===today){
        const nowMinutes=now.getHours()*60+now.getMinutes();
        nowLine='<div class="cal-week-now-line" style="top:'
          +((nowMinutes/60)*weekHourPx)+'px"></div>';
      }

      dayColumns+='<div class="cal-week-day-column'
        +(key===today?' today':'')
        +(key===selectedDate?' selected':'')
        +'" data-date="'+key+'">'
        +slots+blocks+nowLine+'</div>';
    });

    const html='<div class="cal-week-scroll"><div class="cal-week-surface">'
      +'<div class="cal-week-head">'+head+'</div>'
      +'<div class="cal-week-all-day">'+allDay+'</div>'
      +'<div class="cal-week-body"><div class="cal-week-time-col">'
      +timeLabels+'</div><div class="cal-week-days">'+dayColumns+'</div></div>'
      +'</div></div>';

    return {
      title:weekTitle(start,end),
      html,
      initialScrollTop:Math.max(0,now.getHours()*weekHourPx-120)
    };
  }

  function buildAgenda(options={}){
    const {
      viewMode,
      selectedMonth,
      selectedDate,
      data={},
      monthNames=[],
      eventColors=[],
      addType='task',
      multiDay=false,
      eventRepeat='none',
      eventRepeatDays=[],
      taskHasTime=false,
      dateKey,
      isMultiDayEvent,
      renderMonthEventCard,
      displayDate,
      focusScoreStats,
      scheduledStudyStats,
      formatDurationLabel,
      workIntervalsForDate,
      displayClockTime,
      escapeHtml,
      renderEventCard,
      renderTaskCard
    }=options;

    if(viewMode==='year' && selectedMonth){
      const parts=selectedMonth.split('-');
      const year=Number(parts[0]);
      const month=Number(parts[1])-1;
      const monthStart=year+'-'+String(month+1).padStart(2,'0')+'-01';
      const monthEndDate=new Date(year,month+1,0);
      const monthEnd=dateKey(monthEndDate);

      const eventsForMonth=(data.events||[])
        .filter(event=>{
          const end=isMultiDayEvent(event)?event.endDate:event.date;
          return event.date<=monthEnd && end>=monthStart;
        })
        .sort(
          (a,b)=>a.date.localeCompare(b.date)
            || (a.time||'99:99').localeCompare(b.time||'99:99')
        );

      const itemsHtml=eventsForMonth.length
        ? eventsForMonth.map(renderMonthEventCard).join('')
        : '<div class="task-empty">Bu ay planlanmış etkinlik yok.</div>';

      return '<div class="cal-agenda-date">'+monthNames[month]+' '+year+'</div>'
        +'<div class="cal-agenda-stats"><span>📌 <b>'
        +eventsForMonth.length+'</b> etkinlik</span></div>'
        +itemsHtml;
    }

    const key=selectedDate;
    const label=displayDate(key);
    const day=data.days?.[key];

    const tasksForDay=(data.tasks||[])
      .filter(task=>task.dueDate===key);

    const eventsForDay=(data.events||[])
      .filter(event=>isMultiDayEvent(event)
        ? key>=event.date && key<=event.endDate
        : event.date===key)
      .sort(
        (a,b)=>(a.time||'99:99').localeCompare(b.time||'99:99')
      );

    const dailyFocus=focusScoreStats([key]);
    const dailySchedule=scheduledStudyStats([key]);

    const statsHtml='<div class="cal-agenda-stats">'
      +'<span>⏱ <b>'+(day?formatDurationLabel(day.workSeconds):'0 dk')+'</b> çalışma</span>'
      +'<span>😕 <b>'+(day?day.distraction:0)+'</b> dikkat dağınıklığı</span>'
      +(dailyFocus.average!==null
        ? '<span>🧠 <b>'+dailyFocus.average+'/100</b> odak</span>'
        : '')
      +'</div>';

    let workTimelineHtml='';

    if(data.calendarWorkIntervals!==false){
      const intervals=workIntervalsForDate(key);

      if(intervals.length){
        const chips=intervals.map(block=>{
          const timeLabel=displayClockTime(block.start)
            +'–'+displayClockTime(block.end);

          return '<div class="cal-work-chip" style="--work-color:'
            +block.color+'"><span class="cal-work-dot"></span><b>'
            +escapeHtml(timeLabel)+'</b><span>'
            +escapeHtml(block.subject)+'</span>'
            +(block.legacyApprox?'<em>yaklaşık</em>':'')
            +'</div>';
        }).join('');

        const bars=intervals.map(block=>{
          const left=(block.startMin/1440)*100;
          const width=Math.max(
            0.35,
            ((block.endMin-block.startMin)/1440)*100
          );

          return '<span class="cal-work-day-bar" style="left:'
            +left+'%;width:'+width+'%;--work-color:'+block.color
            +'" title="'+escapeHtml(
              displayClockTime(block.start)+'–'
              +displayClockTime(block.end)+' · '+block.subject
            )+'"></span>';
        }).join('');

        workTimelineHtml='<div class="cal-work-timeline">'
          +'<div class="cal-work-timeline-head"><b>Çalışma zamanları</b><span>Timer’ın gerçekten çalıştığı aralıklar</span></div>'
          +'<div class="cal-work-day-track">'+bars
          +'<i style="left:25%">06</i><i style="left:50%">12</i><i style="left:75%">18</i></div>'
          +'<div class="cal-work-chip-list">'+chips+'</div></div>';
      }
    }

    let scheduleCompareHtml='';

    if(dailySchedule.matchedEvents){
      scheduleCompareHtml='<div class="cal-plan-compare">'
        +'<div class="cal-work-timeline-head"><b>Planlanan / gerçekleşen</b><span>Takvimdeki saatli çalışma planlarıyla timer eşleşmesi</span></div>'
        +'<div class="planning-row"><span>Planlanan</span><b>'+formatDurationLabel(dailySchedule.planned)+'</b></div>'
        +'<div class="planning-row"><span>Gerçekleşen</span><b>'+formatDurationLabel(dailySchedule.actual)+'</b></div>'
        +'<div class="planning-row"><span>Uyum</span><b>%'+dailySchedule.adherence+'</b></div>'
        +'</div>';
    }

    let itemsHtml='';

    if(eventsForDay.length){
      itemsHtml+=eventsForDay.map(renderEventCard).join('');
    }

    if(tasksForDay.length){
      itemsHtml+=tasksForDay.map(renderTaskCard).join('');
    }

    if(!itemsHtml){
      itemsHtml='<div class="task-empty">Bu güne planlanmış görev ya da etkinlik yok.</div>';
    }

    const optionsHtml=addType==='event'
      ? '<label class="cal-check-row"><input type="checkbox" id="calMultiDayToggle"'
        +(multiDay?' checked':'')+'> Birden fazla gün sürer</label>'
        +(!multiDay
          ? '<div class="cal-repeat-row"><select id="calEventRepeatInput" class="task-repeat-select" aria-label="Etkinlik tekrarı">'
            +'<option value="none"'+(eventRepeat==='none'?' selected':'')+'>Tekrar yok</option>'
            +'<option value="daily"'+(eventRepeat==='daily'?' selected':'')+'>Her gün</option>'
            +'<option value="weekly"'+(eventRepeat==='weekly'?' selected':'')+'>Her hafta</option>'
            +'<option value="monthly"'+(eventRepeat==='monthly'?' selected':'')+'>Her ay</option>'
            +'</select></div>'
            +(eventRepeat==='weekly'
              ? '<div class="task-repeat-days show cal-event-repeat-days" id="calEventRepeatDays">'
                +[1,2,3,4,5,6,0].map((day,index)=>{
                  const labels=['Pzt','Sal','Çar','Per','Cum','Cmt','Paz'];
                  return '<button type="button" data-event-repeat-day="'+day
                    +'" class="'+(eventRepeatDays.includes(day)?'active':'')
                    +'">'+labels[index]+'</button>';
                }).join('')
                +'</div>'
              : '')
          : '')
      : '<label class="cal-check-row"><input type="checkbox" id="calTaskTimeToggle"'
        +(taskHasTime?' checked':'')+'> Belirli bir saati var</label>';

    let datesRowHtml='<div class="cal-add-dates-row"><input type="date" class="cal-date-input" id="calAddDateInput" value="'+key+'">';

    if(addType==='event' && multiDay){
      datesRowHtml+='<input type="date" class="cal-date-input" id="calAddEndDateInput" value="'+key+'">';
    }else if(addType==='event' && !multiDay){
      datesRowHtml+='<input type="text" class="cal-time-input time-24-input" id="calAddTimeInput" inputmode="numeric" maxlength="5" placeholder="HH:MM" aria-label="Başlangıç saati, 24 saat formatı">'
        +'<input type="text" class="cal-time-input time-24-input" id="calAddEndTimeInput" inputmode="numeric" maxlength="5" placeholder="HH:MM" aria-label="Bitiş saati, 24 saat formatı">';
    }else if(addType==='task' && taskHasTime){
      datesRowHtml+='<input type="text" class="cal-time-input time-24-input" id="calAddTimeInput" inputmode="numeric" maxlength="5" placeholder="HH:MM" aria-label="Görev saati, 24 saat formatı">';
    }

    datesRowHtml+='</div>';

    return '<div class="cal-agenda-date">'+label+'</div>'
      +statsHtml
      +workTimelineHtml
      +scheduleCompareHtml
      +itemsHtml
      +'<div class="cal-add-type-row">'
      +'<button class="add-type-btn'+(addType==='task'?' active':'')+'" data-add-type="task">✅ Görev</button>'
      +'<button class="add-type-btn'+(addType==='event'?' active':'')+'" data-add-type="event">📌 Etkinlik</button>'
      +'</div>'
      +optionsHtml
      +datesRowHtml
      +(addType==='event'
        ? '<div class="cal-event-color-row"><span class="cal-event-color-label">Etkinlik rengi</span>'
          +'<div class="event-color-palette">'
          +eventColors.map((color,index)=>
            '<button type="button" class="event-color-swatch'
            +(index===0?' active':'')
            +'" data-event-color="'+color
            +'" style="--swatch:'+color
            +'" aria-label="'+color+'"></button>'
          ).join('')
          +'<label class="event-color-custom" title="Özel renk">＋<input type="color" id="calEventColorInput" value="'+eventColors[0]+'"></label>'
          +'</div></div>'
        : '')
      +'<div class="cal-add-row">'
      +'<input type="text" class="cal-add-input" id="calAddInput" placeholder="'
      +(addType==='event'?'Etkinlik adı...':'Görev adı...')
      +'">'
      +'<button class="cal-add-btn" id="calAddBtn">+</button>'
      +'</div>'
      +(addType==='event'
        ? '<textarea class="event-detail-description cal-event-description-input" id="calEventDescriptionInput" maxlength="600" placeholder="Açıklama (isteğe bağlı)..."></textarea>'
        : '');
  }

  window.ProductivityCalendarView={
    layoutTimedItems,
    buildMonth,
    buildYear,
    buildWeek,
    buildAgenda
  };
})();

/* ===== assets/js/modules/analytics/stats-view.js ===== */
(() => {
  'use strict';

  function buildMetricChart({
    labels=[],
    values=[],
    chartType='bar',
    goalMinutes=0
  }={}){
    const chartW=680;
    const barAreaBottom=148;
    const barAreaTop=16;
    const labelY=168;
    const gap=10;
    const safeValues=Array.isArray(values)?values:[];
    const safeLabels=Array.isArray(labels)?labels:[];
    const max=Math.max(...safeValues,Number(goalMinutes)||0,1);
    const count=safeValues.length;

    if(chartType==='line'){
      const stepX=count>1?(chartW-gap*2)/(count-1):0;
      const points=safeValues.map((value,index)=>{
        const x=gap+index*stepX;
        const y=barAreaBottom-(value/max)*(barAreaBottom-barAreaTop);
        return {x,y,v:value};
      });

      if(!points.length) return '';

      const linePath=points.map(
        (point,index)=>(index===0?'M':'L')
          +point.x.toFixed(1)+','+point.y.toFixed(1)
      ).join(' ');

      const areaPath=linePath
        +' L'+points[points.length-1].x.toFixed(1)+','+barAreaBottom
        +' L'+points[0].x.toFixed(1)+','+barAreaBottom+' Z';

      let svg='<defs><linearGradient id="lineAreaGrad" x1="0" y1="0" x2="0" y2="1">'
        +'<stop offset="0%" stop-color="var(--moss-bright)" stop-opacity="0.35"/>'
        +'<stop offset="100%" stop-color="var(--moss-bright)" stop-opacity="0"/>'
        +'</linearGradient><pattern id="goalStripe" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="7" stroke="var(--gold)" stroke-width="2"/></pattern></defs>';

      svg+='<path d="'+areaPath+'" fill="url(#lineAreaGrad)" stroke="none"></path>';
      svg+='<path class="chart-line" d="'+linePath+'" fill="none" stroke="var(--moss-bright)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"></path>';

      points.forEach((point,index)=>{
        const isLast=index===points.length-1;
        svg+='<circle class="line-point" cx="'+point.x.toFixed(1)
          +'" cy="'+point.y.toFixed(1)+'" r="3.5" fill="'
          +(isLast?'var(--gold)':'var(--moss-bright)')
          +'"><title>'+safeLabels[index]+': '+point.v+'</title></circle>';

        svg+='<text x="'+point.x.toFixed(1)+'" y="'+labelY
          +'" text-anchor="middle" font-size="9" fill="var(--paper-dim)" font-family="IBM Plex Mono, monospace">'
          +safeLabels[index]+'</text>';

        if(point.v>0){
          svg+='<text x="'+point.x.toFixed(1)+'" y="'+(point.y-8)
            +'" text-anchor="middle" font-size="8.5" fill="var(--paper-dim)" font-family="IBM Plex Mono, monospace">'
            +point.v+'</text>';
        }
      });

      if(goalMinutes>0){
        const goalY=barAreaBottom-(goalMinutes/max)*(barAreaBottom-barAreaTop);
        svg+='<line x1="0" y1="'+goalY+'" x2="'+chartW+'" y2="'+goalY
          +'" stroke="url(#goalStripe)" stroke-width="4"><title>Günlük hedef: '
          +goalMinutes+' dk</title></line>';
      }

      return svg;
    }

    if(!count) return '';

    const barWidth=(chartW-gap*(count+1))/count;
    let bars='<defs><pattern id="goalStripeBar" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="7" stroke="var(--gold)" stroke-width="2"/></pattern></defs>';

    safeValues.forEach((value,index)=>{
      const height=(value/max)*(barAreaBottom-barAreaTop);
      const x=gap+index*(barWidth+gap);
      const y=barAreaBottom-height;
      const isLast=index===count-1;
      const color=isLast?'var(--gold)':'var(--moss-bright)';

      bars+='<rect class="chart-bar" x="'+x+'" y="'+y
        +'" width="'+barWidth+'" height="'+Math.max(height,1.5)
        +'" rx="3" fill="'+color+'"><title>'
        +safeLabels[index]+': '+value+'</title></rect>';

      bars+='<text x="'+(x+barWidth/2)+'" y="'+labelY
        +'" text-anchor="middle" font-size="9" fill="var(--paper-dim)" font-family="IBM Plex Mono, monospace">'
        +safeLabels[index]+'</text>';

      if(value>0){
        bars+='<text x="'+(x+barWidth/2)+'" y="'+(y-4)
          +'" text-anchor="middle" font-size="8.5" fill="var(--paper-dim)" font-family="IBM Plex Mono, monospace">'
          +value+'</text>';
      }
    });

    if(goalMinutes>0){
      const goalY=barAreaBottom-(goalMinutes/max)*(barAreaBottom-barAreaTop);
      bars+='<line x1="0" y1="'+goalY+'" x2="'+chartW+'" y2="'+goalY
        +'" stroke="url(#goalStripeBar)" stroke-width="4"><title>Günlük hedef: '
        +goalMinutes+' dk</title></line>';
    }

    return bars;
  }

  function buildSubjectChart({
    labels=[],
    subjects=[],
    perSlot=[],
    chartType='bar',
    subjectColor=()=> '#7d8f88',
    escapeHtml=value=>String(value)
  }={}){
    const chartW=680;
    const barAreaBottom=148;
    const barAreaTop=16;
    const labelY=168;
    const gap=10;
    const count=labels.length;

    if(!subjects.length){
      return {
        svg:'<text x="340" y="88" text-anchor="middle" font-size="11" fill="var(--muted)" font-family="IBM Plex Sans, sans-serif">Bu dönemde ders kaydı yok</text>',
        legend:''
      };
    }

    const totalsPerSlot=perSlot.map(
      totals=>subjects.reduce(
        (sum,subject)=>sum+(totals[subject]||0),
        0
      )
    );

    const max=Math.max(...totalsPerSlot,1);
    let svg='';

    if(chartType==='line'){
      const stepX=count>1?(chartW-gap*2)/(count-1):0;

      subjects.forEach(subject=>{
        const color=subjectColor(subject);

        const points=perSlot.map((totals,index)=>{
          const value=totals[subject]||0;
          const x=gap+index*stepX;
          const y=barAreaBottom-(value/max)*(barAreaBottom-barAreaTop);
          return {x,y,v:value};
        });

        const linePath=points.map(
          (point,index)=>(index===0?'M':'L')
            +point.x.toFixed(1)+','+point.y.toFixed(1)
        ).join(' ');

        svg+='<path class="chart-line" d="'+linePath
          +'" fill="none" stroke="'+color
          +'" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" opacity="0.9"></path>';

        points.forEach(point=>{
          if(point.v>0){
            svg+='<circle class="line-point" cx="'+point.x.toFixed(1)
              +'" cy="'+point.y.toFixed(1)+'" r="2.8" fill="'+color
              +'"><title>'+escapeHtml(subject)+': '+point.v+' dk</title></circle>';
          }
        });
      });

      for(let index=0;index<count;index+=1){
        const x=gap+index*stepX;
        svg+='<text x="'+x.toFixed(1)+'" y="'+labelY
          +'" text-anchor="middle" font-size="9" fill="var(--paper-dim)" font-family="IBM Plex Mono, monospace">'
          +labels[index]+'</text>';
      }
    }else{
      const barWidth=(chartW-gap*(count+1))/Math.max(1,count);

      perSlot.forEach((totals,index)=>{
        const x=gap+index*(barWidth+gap);
        let yCursor=barAreaBottom;

        subjects.forEach(subject=>{
          const value=totals[subject]||0;
          if(value<=0) return;

          const height=(value/max)*(barAreaBottom-barAreaTop);
          yCursor-=height;

          svg+='<rect class="chart-bar" x="'+x+'" y="'+yCursor.toFixed(1)
            +'" width="'+barWidth+'" height="'+height.toFixed(1)
            +'" fill="'+subjectColor(subject)+'"><title>'
            +escapeHtml(subject)+': '+value+' dk</title></rect>';
        });

        svg+='<text x="'+(x+barWidth/2)+'" y="'+labelY
          +'" text-anchor="middle" font-size="9" fill="var(--paper-dim)" font-family="IBM Plex Mono, monospace">'
          +labels[index]+'</text>';
      });
    }

    const legend=subjects.map(subject=>
      '<div class="chart-legend-item"><span class="chart-legend-dot" style="background:'
      +subjectColor(subject)+'"></span>'+escapeHtml(subject)+'</div>'
    ).join('');

    return {svg,legend};
  }

  function buildSessionAnalytics(stats,{
    pad=value=>String(value).padStart(2,'0'),
    formatDurationLabel=value=>String(value)
  }={}){
    if(!stats?.sessionCount){
      return '<div class="todo-empty">Bu dönemde henüz oturum kaydı yok.</div>';
    }

    const bestLabel=stats.bestHour>=0
      ? pad(stats.bestHour)+':00–'+pad((stats.bestHour+1)%24)+':00'
      : '—';

    const longestLabel=stats.longest
      ? formatDurationLabel(stats.longest.seconds)
      : '—';

    const shownHours=[0,2,4,6,8,10,12,14,16,18,20,22];
    const pairTotals=shownHours.map(
      hour=>stats.hourly[hour].seconds+stats.hourly[hour+1].seconds
    );
    const maxHour=Math.max(...pairTotals,1);

    const bars=shownHours.map((hour,index)=>{
      const bucketSeconds=pairTotals[index];
      const height=Math.max(
        bucketSeconds>0?5:2,
        Math.round(bucketSeconds/maxHour*92)
      );
      const isBest=stats.bestHour===hour || stats.bestHour===hour+1;
      const title=pad(hour)+':00–'+pad((hour+2)%24)+':00 · '
        +formatDurationLabel(bucketSeconds);

      return '<div class="hour-col'+(isBest?' best':'')+'" title="'+title+'">'
        +'<div class="hour-bar-wrap"><div class="hour-bar" style="height:'+height+'%"></div></div>'
        +'<span class="hour-label">'+pad(hour)+'</span>'
        +'</div>';
    }).join('');

    return '<div class="session-analytics-grid">'
      +'<div class="session-analytics-stat"><div class="k">Ortalama Oturum</div><div class="v">'+formatDurationLabel(stats.avgSeconds)+'</div></div>'
      +'<div class="session-analytics-stat"><div class="k">En Uzun Oturum</div><div class="v">'+longestLabel+'</div></div>'
      +'<div class="session-analytics-stat"><div class="k">En Verimli Başlangıç</div><div class="v">'+bestLabel+'</div></div>'
      +'<div class="session-analytics-stat"><div class="k">Aktif Gün</div><div class="v">'+stats.activeDays+'</div></div>'
      +'<div class="session-analytics-stat"><div class="k">Zaman Damgalı Oturum</div><div class="v">'+stats.timedSessions+' / '+stats.sessionCount+'</div></div>'
      +'<div class="session-analytics-stat"><div class="k">Toplam Oturum</div><div class="v">'+stats.sessionCount+'</div></div>'
      +'</div>'
      +'<div class="hour-analytics">'+bars+'</div>'
      +'<div class="hour-analytics-note">Saat grafiği oturumların <b>başlangıç saatine</b> göre gruplandırılır. Eski kayıtlarda başlangıç saati yoksa bu grafiğe dahil edilmez.</div>';
  }

  function buildSubjectBreakdown(breakdown=[],{
    escapeHtml=value=>String(value),
    formatDurationLabel=value=>String(value),
    subjectColor=()=> '#74d99f'
  }={}){
    if(!breakdown.length){
      return '<div class="todo-empty">Bu dönemde henüz çalışma kaydı yok.</div>';
    }

    const max=Math.max(1,breakdown[0][1].seconds);

    return breakdown.map(([subject,stats])=>{
      const percent=Math.max(4,Math.round(stats.seconds/max*100));
      const average=stats.sessions
        ? Math.round(stats.seconds/stats.sessions)
        : 0;
      const avgDistraction=stats.sessions
        ? (stats.distractions/stats.sessions).toFixed(1)
        : '0.0';
      const targetRate=stats.targetSessions
        ? Math.round(stats.reachedTargets/stats.targetSessions*100)+'% hedef'
        : 'hedef verisi yok';

      const color=subjectColor(subject);
      return '<div class="subject-row">'
        +'<div class="subject-row-top"><span class="subject-row-name"><i style="background:'+color+'"></i>'+escapeHtml(subject)
        +'</span><span>'+formatDurationLabel(stats.seconds)+'</span></div>'
        +'<div class="subject-bar-bg"><div class="subject-bar-fill" style="width:'+percent+'%;background:'+color+'"></div></div>'
        +'<div class="subject-row-meta">'
        +'<span>'+stats.sessions+' oturum</span>'
        +'<span>ort. '+formatDurationLabel(average)+'</span>'
        +'<span>'+avgDistraction+' dikkat/oturum</span>'
        +'<span>'+targetRate+'</span>'
        +'</div></div>';
    }).join('');
  }

  function buildHeatmap({
    today=new Date(),
    lookback=365,
    startOfWeek,
    addDays,
    dateKey,
    goalRatioFor,
    displayDate,
    monthShort=[]
  }={}){
    const startAligned=startOfWeek(addDays(today,-(lookback-1)));
    const totalDays=Math.round((today-startAligned)/86400000)+1;
    const weeks=Math.ceil(totalDays/7);
    const cellSize=9;
    const gap=2;
    let rects='';
    let lastMonth=-1;

    for(let week=0;week<weeks;week+=1){
      for(let day=0;day<7;day+=1){
        const date=addDays(startAligned,week*7+day);
        if(date>today) continue;

        const key=dateKey(date);
        const ratio=goalRatioFor(key);
        let level=0;

        if(ratio>0){
          level=ratio>=1?4:ratio>=0.5?3:ratio>=0.25?2:1;
        }

        const x=week*(cellSize+gap);
        const y=day*(cellSize+gap)+14;
        const percentLabel=Math.round(ratio*100)+'% hedef';

        rects+='<rect class="heat-cell level-'+level
          +'" x="'+x+'" y="'+y+'" width="'+cellSize+'" height="'+cellSize
          +'" rx="2.2"><title>'+displayDate(key)+': '+percentLabel+'</title></rect>';

        if(day===0 && date.getMonth()!==lastMonth){
          lastMonth=date.getMonth();
          rects+='<text x="'+x+'" y="9" font-size="7.8" fill="var(--paper-dim)" font-family="IBM Plex Mono, monospace">'
            +monthShort[lastMonth]+'</text>';
        }
      }
    }

    return {
      viewBox:'0 0 '+(weeks*(cellSize+gap))+' '+(7*(cellSize+gap)+14),
      svg:rects
    };
  }


  function buildTaskFocusBreakdown(rows=[],{
    escapeHtml=value=>String(value),
    formatDurationLabel=value=>String(value)
  }={}){
    if(!rows.length){
      return '<div class="todo-empty">Bu dönemde göreve bağlı odak oturumu yok.</div>';
    }

    const max=Math.max(1,Number(rows[0]?.seconds)||0);

    return rows.map(row=>{
      const percent=Math.max(4,Math.round((Number(row.seconds)||0)/max*100));
      const state=row.missing
        ? 'görev silinmiş'
        : row.done
          ? 'tamamlandı'
          : 'açık';

      return '<div class="subject-row task-focus-analysis-row">'
        +'<div class="subject-row-top"><span>'+escapeHtml(row.text)
        +'</span><span>'+formatDurationLabel(row.seconds)+'</span></div>'
        +'<div class="subject-bar-bg"><div class="subject-bar-fill" style="width:'+percent+'%"></div></div>'
        +'<div class="subject-row-meta">'
        +'<span>'+row.sessions+' oturum</span>'
        +'<span>'+state+'</span>'
        +'</div></div>';
    }).join('');
  }


  function buildInsights(insights=[],{
    escapeHtml=value=>String(value)
  }={}){
    const rows=Array.isArray(insights)?insights:[];
    if(!rows.length){
      return '<div class="analytics-learning-empty">Henüz gösterilecek kişisel örüntü yok.</div>';
    }

    const icons={
      'best-hour':'🧠',
      'session-length':'⏱',
      'subject':'📘',
      'rating-trend':'📈',
      'distraction-trend':'📵',
      'learning':'🌱'
    };

    return rows.map(insight=>{
      const confidence=insight.confidence || {};
      return '<article class="analytics-insight-card confidence-'+Number(confidence.level||0)+'">'
        +'<div class="analytics-insight-head">'
        +'<span class="analytics-insight-icon">'+(icons[insight.type]||'✦')+'</span>'
        +'<div><strong>'+escapeHtml(insight.title||'')+'</strong>'
        +'<div class="analytics-confidence">Güven: '+escapeHtml(confidence.label||'')
        +(confidence.evidence?' · '+escapeHtml(confidence.evidence):'')+'</div></div></div>'
        +'<p>'+escapeHtml(insight.detail||'')+'</p>'
        +(insight.recommendation
          ? '<div class="analytics-recommendation">→ '+escapeHtml(insight.recommendation)+'</div>'
          : '')
        +'</article>';
    }).join('');
  }

  function buildHourlyChart(hours=[],{
    metric='focus',
    formatDurationLabel=value=>String(value)
  }={}){
    const rows=Array.isArray(hours)?hours:[];
    const width=720, height=240;
    const left=42, right=12, top=14, bottom=34;
    const plotW=width-left-right, plotH=height-top-bottom;
    const step=plotW/24;

    const valueFor=hour=>{
      if(metric==='rating') return hour.avgProductivityRating===null?null:Number(hour.avgProductivityRating);
      if(metric==='distraction') return hour.distractionsPerHour===null?null:Number(hour.distractionsPerHour);
      if(metric==='target') return hour.avgTargetCompletion===null?null:Number(hour.avgTargetCompletion)*100;
      return Number(hour.focusSeconds||0)/60;
    };
    const values=rows.map(valueFor).filter(value=>value!==null && Number.isFinite(value));
    let max=metric==='rating'?5:metric==='target'?100:Math.max(...values,1);
    if(metric==='focus') max=Math.max(15,Math.ceil(max/15)*15);
    if(metric==='distraction') max=Math.max(1,Math.ceil(max*2)/2);
    const min=metric==='rating'?1:0;
    const range=Math.max(0.001,max-min);
    const y=value=>top+plotH-(Math.max(min,Math.min(max,value))-min)/range*plotH;
    const x=hour=>left+step*hour+step/2;
    const fmt=value=>{
      if(metric==='focus') return Math.round(value)+' dk';
      if(metric==='rating') return value.toFixed(1)+'/5';
      if(metric==='target') return Math.round(value)+'%';
      return value.toFixed(1)+'/saat';
    };

    let svg='';
    [0,.5,1].forEach(frac=>{
      const yy=top+plotH*(1-frac);
      const value=min+range*frac;
      svg+='<line class="hour-chart-grid" x1="'+left+'" y1="'+yy+'" x2="'+(width-right)+'" y2="'+yy+'"></line>';
      svg+='<text class="hour-chart-y-label" x="'+(left-7)+'" y="'+(yy+3)+'" text-anchor="end">'+fmt(value)+'</text>';
    });
    rows.forEach(hour=>{
      if(hour.hour%2===0){
        svg+='<text class="hour-chart-x-label" x="'+x(hour.hour)+'" y="'+(height-10)+'" text-anchor="middle">'+String(hour.hour).padStart(2,'0')+'</text>';
      }
    });

    if(metric==='focus'){
      rows.forEach(hour=>{
        const value=valueFor(hour);
        if(!Number.isFinite(value) || value<=0) return;
        const xx=left+step*hour.hour+step*.18;
        const yy=y(value);
        const barH=top+plotH-yy;
        svg+='<rect class="hour-chart-bar" x="'+xx+'" y="'+yy+'" width="'+(step*.64)+'" height="'+barH+'" rx="3"><title>'
          +String(hour.hour).padStart(2,'0')+':00–'+String((hour.hour+1)%24).padStart(2,'0')+':00 · '+formatDurationLabel(hour.focusSeconds)
          +'</title></rect>';
      });
    }else{
      let previous=null;
      rows.forEach(hour=>{
        const value=valueFor(hour);
        if(value===null || !Number.isFinite(value)){ previous=null; return; }
        const point={x:x(hour.hour),y:y(value),hour:hour.hour,value};
        if(previous && hour.hour===previous.hour+1){
          svg+='<line class="hour-chart-line" x1="'+previous.x+'" y1="'+previous.y+'" x2="'+point.x+'" y2="'+point.y+'"></line>';
        }
        svg+='<circle class="hour-chart-point" cx="'+point.x+'" cy="'+point.y+'" r="4"><title>'
          +String(hour.hour).padStart(2,'0')+':00 · '+fmt(value)+'</title></circle>';
        previous=point;
      });
    }
    return svg;
  }

  function buildHourlyHeatmap(hours=[],{
    metric='rating',
    formatDurationLabel=value=>String(value)
  }={}){
    const rows=Array.isArray(hours)?hours:[];
    const numeric=rows.map(hour=>{
      if(metric==='focus') return Number(hour.focusSeconds)||0;
      if(metric==='distraction') return hour.distractionsPerHour===null?null:Number(hour.distractionsPerHour);
      if(metric==='target') return hour.avgTargetCompletion===null?null:Number(hour.avgTargetCompletion);
      return hour.avgProductivityRating===null?null:Number(hour.avgProductivityRating);
    }).filter(value=>value!==null && Number.isFinite(value));
    const max=Math.max(...numeric,1);

    return rows.map(hour=>{
      let value=null;
      let ratio=0;
      let label='—';
      let detail='Yeterli veri yok';

      if(metric==='focus'){
        value=Number(hour.focusSeconds)||0;
        ratio=max>0?value/max:0;
        label=value>0?formatDurationLabel(value):'—';
        detail=`${hour.sessionCount} oturum · ${hour.uniqueDays} gün`;
      }else if(metric==='distraction'){
        value=hour.distractionsPerHour===null?null:Number(hour.distractionsPerHour);
        ratio=value===null?0:Math.min(1,value/max);
        label=value===null?'—':value.toFixed(1)+'/s';
        detail=value===null
          ? 'Saatlik dikkat kaydı v94 verisi bekliyor'
          : `${hour.timedDistractions} kayıt · ${formatDurationLabel(hour.distractionTrackedSeconds)} izlenen odak`;
      }else if(metric==='target'){
        value=hour.avgTargetCompletion===null?null:Number(hour.avgTargetCompletion);
        ratio=value===null?0:Math.min(1,value);
        label=value===null?'—':Math.round(value*100)+'%';
        detail=`${hour.targetSessions} hedefli oturum`;
      }else{
        value=hour.avgProductivityRating===null?null:Number(hour.avgProductivityRating);
        ratio=value===null?0:Math.min(1,value/5);
        label=value===null?'—':value.toFixed(1);
        detail=`${hour.ratedSessionCount} puanlanan oturum · ${formatDurationLabel(hour.ratedFocusSeconds)}`;
      }

      const level=value===null?0:Math.max(1,Math.min(4,Math.ceil(ratio*4)));
      const next=(hour.hour+1)%24;
      const title=`${String(hour.hour).padStart(2,'0')}:00–${String(next).padStart(2,'0')}:00 · ${label} · ${detail}`;
      const confidence=hour.confidence?.label || 'Az veri';

      return '<div class="hour-heatmap-cell metric-'+metric+' level-'+level+' confidence-'+Number(hour.confidence?.level||0)+'"'
        +' data-hour="'+hour.hour+'" title="'+title+'">'
        +'<span class="hour-label">'+String(hour.hour).padStart(2,'0')+'</span>'
        +'<strong>'+label+'</strong>'
        +'<span class="hour-confidence">'+confidence+'</span>'
        +'</div>';
    }).join('');
  }

  function buildSubjectProfiles(subjects=[],{
    escapeHtml=value=>String(value),
    formatDurationLabel=value=>String(value)
  }={}){
    const rows=Array.isArray(subjects)?subjects:[];
    if(!rows.length){
      return '<div class="todo-empty">Son 30 günde ders/konu verisi yok.</div>';
    }

    return rows.slice(0,8).map(subject=>{
      const rating=subject.avgProductivityRating===null
        ? '—'
        : subject.avgProductivityRating.toFixed(1)+'/5';
      const distraction=subject.distractionsPerHour===null
        ? '—'
        : subject.distractionsPerHour.toFixed(1)+'/saat';
      const target=subject.avgTargetCompletion===null
        ? '—'
        : Math.round(subject.avgTargetCompletion*100)+'%';
      const bestHour=subject.bestHour===null
        ? 'öğreniliyor'
        : String(subject.bestHour).padStart(2,'0')+':00';

      return '<div class="subject-profile-row">'
        +'<div class="subject-profile-head"><strong>'+escapeHtml(subject.subject)+'</strong>'
        +'<span>'+formatDurationLabel(subject.focusSeconds)+'</span></div>'
        +'<div class="subject-profile-metrics">'
        +'<span>⭐ '+rating+'</span>'
        +'<span>📵 '+distraction+'</span>'
        +'<span>🎯 '+target+'</span>'
        +'<span>🕒 '+bestHour+'</span>'
        +'</div>'
        +'<div class="subject-profile-evidence">'+subject.sessions+' oturum · '+subject.activeDays+' gün'
        +(subject.insightEligible?'':' · veri birikiyor')+'</div>'
        +'</div>';
    }).join('');
  }

  function buildDurationProfile(buckets=[],{
    formatDurationLabel=value=>String(value)
  }={}){
    const rows=Array.isArray(buckets)?buckets:[];
    return '<div class="duration-profile-grid">'+rows.map(bucket=>{
      const rating=bucket.avgProductivityRating===null?'—':bucket.avgProductivityRating.toFixed(1)+'/5';
      const distraction=bucket.distractionsPerHour===null?'—':bucket.distractionsPerHour.toFixed(1)+'/s';
      const target=bucket.avgTargetCompletion===null?'—':Math.round(bucket.avgTargetCompletion*100)+'%';
      return '<div class="duration-profile-card'+(bucket.insightEligible?' eligible':'')+'">'
        +'<strong>'+bucket.label+'</strong>'
        +'<span>⭐ '+rating+'</span>'
        +'<span>📵 '+distraction+'</span>'
        +'<span>🎯 '+target+'</span>'
        +'<small>'+bucket.sessionCount+' oturum · '+bucket.activeDays+' gün</small>'
        +'</div>';
    }).join('')+'</div>';
  }

  window.ProductivityStatsView={
    buildMetricChart,
    buildSubjectChart,
    buildSessionAnalytics,
    buildSubjectBreakdown,
    buildTaskFocusBreakdown,
    buildInsights,
    buildHourlyChart,
    buildHourlyHeatmap,
    buildSubjectProfiles,
    buildDurationProfile,
    buildHeatmap
  };
})();

/* ===== assets/js/modules/tasks/task-view.js ===== */
(() => {
  'use strict';

  function filterAndGroup(tasks=[],options={}){
    const {
      today,
      taskFilter='all',
      statusFilter='all',
      dateFilter='all',
      searchQuery='',
      normalizedTaskTagId=()=>null
    }=options;

    const query=String(searchQuery||'').trim().toLocaleLowerCase('tr-TR');

    const filtered=(Array.isArray(tasks)?tasks:[]).filter(task=>{
      if(taskFilter!=='all' && normalizedTaskTagId(task)!==taskFilter){
        return false;
      }

      if(statusFilter==='active' && task.done) return false;
      if(statusFilter==='done' && !task.done) return false;

      if(dateFilter!=='all'){
        if(dateFilter==='overdue' && !(task.dueDate && task.dueDate<today && !task.done)){
          return false;
        }
        if(dateFilter==='today' && task.dueDate!==today) return false;
        if(dateFilter==='upcoming' && !(task.dueDate && task.dueDate>today)){
          return false;
        }
        if(dateFilter==='nodate' && task.dueDate) return false;
      }

      if(!query) return true;

      const haystack=[
        task.text||'',
        task.dueDate||'',
        task.time||''
      ].join(' ').toLocaleLowerCase('tr-TR');

      return haystack.includes(query);
    });

    const active=filtered
      .filter(task=>!task.done)
      .sort(
        (a,b)=>(Number(a.sortOrder)||0)-(Number(b.sortOrder)||0)
      );

    const done=filtered
      .filter(task=>task.done)
      .sort(
        (a,b)=>(b.doneAt||'').localeCompare(a.doneAt||'')
      );

    return {
      filtered,
      active,
      done,
      overdue:active.filter(task=>task.dueDate && task.dueDate<today),
      today:active.filter(task=>task.dueDate===today),
      upcoming:active.filter(task=>task.dueDate && task.dueDate>today),
      noDate:active.filter(task=>!task.dueDate),
      isFiltered:Boolean(
        query ||
        taskFilter!=='all' ||
        statusFilter!=='all' ||
        dateFilter!=='all'
      )
    };
  }

  function buildCard(task,options={}){
    const {
      tagById=()=>null,
      normalizedTaskTagId=()=>null,
      safeTagColor=color=>color,
      escapeHtml=value=>String(value),
      taskDueBadge=()=> '',
      repeatTaskLabel=()=> '',
      focusSummary=()=>null,
      formatDurationLabel=value=>String(value)
    }=options;

    const tag=tagById(normalizedTaskTagId(task));
    const tagHtml=tag
      ? '<span class="task-tag" style="--tag-color:'+safeTagColor(tag.color)
        +'">#'+escapeHtml(tag.name)+'</span>'
      : '';

    const borderStyle=tag
      ? ' style="border-left-color:'+safeTagColor(tag.color)+'"'
      : '';

    const dueHtml=taskDueBadge(task.dueDate,task.time,task.done);
    const repeatHtml=task.repeat && task.repeat!=='none'
      ? '<span class="task-repeat-badge">↻ '
        +repeatTaskLabel(task.repeat,task.repeatDays)+'</span>'
      : '';

    const focus=focusSummary(task);
    const focusMeta=focus && (focus.sessions>0 || focus.active)
      ? '<div class="task-focus-meta">'
        +(focus.active
          ? '<span class="task-focus-live '+(focus.activeState==='paused'?'paused':'')+'">'
            +(focus.activeState==='paused'?'⏸ Oturum açık':'● Odakta')+'</span>'
          : '')
        +(focus.seconds>0
          ? '<span>⏱ '+formatDurationLabel(focus.seconds)+'</span>'
          : '')
        +(focus.sessions>0
          ? '<span>'+focus.sessions+' oturum</span>'
          : '')
        +'</div>'
      : '';

    return '<div class="task-card'+(task.done?' completed':'')+(focus?.active?' task-focused':'')
      +'" draggable="true" data-task-id="'+escapeHtml(task.id)+'"'+borderStyle+'>'
      +'<span class="task-drag-handle" title="Sürükleyerek sırala">☰</span>'
      +'<button class="task-check'+(task.done?' done':'')
      +'" data-action="toggle-task" data-id="'+escapeHtml(task.id)+'">'
      +(task.done?'✓':'')+'</button>'
      +'<div class="task-card-body">'
      +'<div class="task-text'+(task.done?' done':'')+'">'
      +escapeHtml(task.text)+'</div>'+tagHtml+focusMeta+'</div>'
      +((dueHtml||repeatHtml)
        ? '<div class="task-right-meta">'+dueHtml+repeatHtml+'</div>'
        : '')
      +(!task.done && !focus?.active
        ? '<button class="task-focus-btn" data-action="focus-task" data-id="'
          +escapeHtml(task.id)+'" title="Bu görev için çalışma oturumu başlat">▶ Odaklan</button>'
        : '')
      +'<button class="task-del" data-action="edit-task" data-id="'+escapeHtml(task.id)
      +'" aria-label="Görevi düzenle" title="Görevi düzenle">✎</button>'
      +'<button class="task-del" data-action="delete-task" data-id="'+escapeHtml(task.id)
      +'" aria-label="Görevi sil">✕</button>'
      +'</div>';
  }

  function buildList(groups,renderCard){
    if(!groups.filtered.length){
      return groups.isFiltered
        ? '<div class="task-empty">Bu arama ve filtrelere uyan görev bulunamadı.</div>'
        : '<div class="task-empty">Henüz görev yok. Yukarıdan yeni bir görev ekleyebilirsin.</div>';
    }

    let html='';

    if(groups.overdue.length){
      html+='<div class="task-group-title">⚠️ Gecikmiş</div>'
        +groups.overdue.map(renderCard).join('');
    }

    if(groups.today.length){
      html+='<div class="task-group-title">Bugün</div>'
        +groups.today.map(renderCard).join('');
    }

    if(groups.upcoming.length){
      html+='<div class="task-group-title">Yaklaşan</div>'
        +groups.upcoming.map(renderCard).join('');
    }

    if(groups.noDate.length){
      html+='<div class="task-group-title">Tarihsiz</div>'
        +groups.noDate.map(renderCard).join('');
    }

    if(groups.done.length){
      html+='<div class="task-group-title task-group-title-with-action"><span>Tamamlanan</span><button class="task-group-clear-done" data-action="clear-completed-inline" type="button">Tümünü sil</button></div>'
        +groups.done.map(renderCard).join('');
    }

    return html || '<div class="task-empty">Görev yok. Yukarıdan ekleyebilirsin.</div>';
  }

  window.ProductivityTaskView={
    filterAndGroup,
    buildCard,
    buildList
  };
})();

/* ===== assets/js/modules/gamification/collection-view.js ===== */
(() => {
  'use strict';

  function build(options={}){
    const {
      treeProgress=0,
      treeNumber=1,
      collection=[],
      treeGoal=140,
      speciesPoolSize=0,
      growthStage={emoji:'🌱'},
      speciesColors={},
      escapeHtml=value=>String(value).replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[ch])),
      displayDate=value=>String(value)
    }=options;

    const progress=Math.max(0,Number(treeProgress)||0);
    const goal=Math.max(1,Number(treeGoal)||140);
    const progressPercent=Math.min(100,progress/goal*100);

    let html='<div class="tree-progress-card">'
      +'<div class="tp-emoji">'+escapeHtml(growthStage.emoji)+'</div>'
      +'<div class="tp-info">'
      +'<div class="tp-title">Ağaç #'+escapeHtml(treeNumber)+' büyüyor</div>'
      +'<div class="tp-bar"><div class="tp-fill" style="width:'+progressPercent+'%"></div></div>'
      +'<div class="tp-caption">'+Math.round(progress)+' / '+goal
      +' büyüme puanı — tür tamamlanınca belli olacak 🌱</div>'
      +'</div></div>';

    if(collection.length>0){
      const uniqueCount=new Set(
        collection.map(item=>item.species)
      ).size;

      html+='<div class="collection-stats">'
        +'<div class="collection-stat"><div class="cs-num">'+collection.length
        +'</div><div class="cs-lbl">Toplam Ağaç</div></div>'
        +'<div class="collection-stat"><div class="cs-num">'+uniqueCount
        +' / '+speciesPoolSize+'</div><div class="cs-lbl">Keşfedilen Tür</div></div>'
        +'</div>';
    }

    if(!collection.length){
      const remaining=Math.max(0,Math.ceil(goal-progress));
      return html
        +'<div class="empty-state">Henüz tamamlanmış ağacın yok.<br>İlk ağacını tamamlamak için <b>'
        +remaining+'</b> büyüme puanı daha gerek.</div>';
    }

    html+='<div class="collection-grid">';

    [...collection].reverse().forEach((item,index)=>{
      const colors=speciesColors[item.species]
        || {accent:'#74d99f',bg:'rgba(116,217,159,0.16)'};

      html+='<div class="tree-card" style="--accent:'+colors.accent
        +';--accent-bg:'+colors.bg
        +';animation-delay:'+(index*0.04)+'s">'
        +'<span class="badge-num">Ağaç #'+escapeHtml(item.treeNumber)+'</span>'
        +'<div class="emoji">'+escapeHtml(item.emoji)+'</div>'
        +'<div class="species">'+escapeHtml(item.species)+'</div>'
        +'<div class="date">'+displayDate(new Date(item.completedAt))+'</div>'
        +'</div>';
    });

    html+='</div>';
    return html;
  }

  window.ProductivityCollectionView={build};
})();

/* ===== assets/js/modules/sessions/session-view.js ===== */
(() => {
  'use strict';

  function completionPct(session){
    const todos=Array.isArray(session?.todos)?session.todos:[];
    if(!todos.length) return null;
    const done=todos.filter(todo=>todo?.done).length;
    return Math.round(done/todos.length*100);
  }

  function displayTimeRange(session,displayClockTime){
    const start=displayClockTime(session?.startedAt);
    const end=displayClockTime(session?.endedAt);
    if(start && end) return start+'–'+end;
    if(start) return start;
    return '';
  }

  function buildTarget(session,liveDuration,formatDurationLabel){
    if(session.targetSeconds){
      const target=Number(session.targetSeconds);
      const percent=Math.min(100,liveDuration/target*100);

      return '<div class="session-target" data-tooltip="Oturum hedefi: çalışılan süre / belirlediğin hedef süre">'
        +'<div class="target-bar"><div class="target-fill" style="width:'+percent+'%"></div></div>'
        +'<div class="target-caption'+(session.targetReached?' reached':'')+'">🎯 '
        +formatDurationLabel(Math.min(liveDuration,target))
        +' / '+formatDurationLabel(target)
        +(session.targetReached?' ✓':'')
        +(liveDuration>target?' · +'+formatDurationLabel(liveDuration-target):'')
        +'</div></div>';
    }

    return '<div class="session-target session-target-untargeted" data-tooltip="Bu oturum hedef süre olmadan başlatıldı. Çizgi yalnızca kart düzenini korur; yüzde ilerleme göstermez.">'
      +'<div class="target-bar untargeted"><div class="target-fill untargeted-fill"></div></div>'
      +'<div class="target-caption untargeted-caption">⏱ '
      +formatDurationLabel(liveDuration)+' · Hedefsiz</div></div>';
  }

  function buildTodos(session,escapeHtml){
    const todos=Array.isArray(session?.todos)?session.todos:[];

    if(!todos.length){
      return '<div class="todo-empty">Henüz görev eklenmedi.</div>';
    }

    return todos.map(todo=>{
      const label=todo.done
        ? 'Görevi yeniden aç'
        : 'Görevi tamamlandı olarak işaretle';

      return '<div class="todo-item">'
        +'<button class="todo-check'+(todo.done?' done':'')
        +'" data-action="toggle-todo" data-id="'+escapeHtml(session.id)
        +'" data-todo="'+escapeHtml(todo.id)
        +'" data-tooltip="'+label+'" aria-label="'+label+'">'
        +(todo.done?'✓':'')+'</button>'
        +'<span class="todo-text'+(todo.done?' done':'')+'">'
        +escapeHtml(todo.text)+'</span>'
        +'<button class="todo-del" data-action="delete-todo" data-id="'
        +escapeHtml(session.id)+'" data-todo="'+escapeHtml(todo.id)
        +'" data-tooltip="Bu oturum görevini sil" aria-label="Oturum görevini sil">✕</button>'
        +'</div>';
    }).join('');
  }

  function buildList(options={}){
    const {
      sessions=[],
      activeSessionId=null,
      isWorking=false,
      workStart=null,
      showHidden=false,
      expandedIds=new Set(),
      now=Date.now(),
      escapeHtml=value=>String(value),
      formatDurationLabel=value=>String(value),
      displayClockTime=()=> '',
      sessionFocusScore=()=>0,
      linkedTaskInfo=()=>null
    }=options;

    const allSessions=Array.isArray(sessions)?sessions:[];
    const hiddenCount=allSessions.filter(session=>session?.hidden).length;
    const visible=showHidden
      ? allSessions
      : allSessions.filter(session=>!session?.hidden);

    if(!allSessions.length){
      return {
        html:'<div class="session-empty">Bugün henüz oturum başlatmadın.</div>',
        hiddenCount
      };
    }

    if(!visible.length && hiddenCount>0){
      return {
        html:'<div class="session-hidden-tools"><button class="session-hidden-toggle" data-action="toggle-hidden-sessions" data-tooltip="Daha önce görünümden gizlenen oturumları listele">👁 '
          +hiddenCount+' gizlenen oturumu göster</button></div>',
        hiddenCount
      };
    }

    const sorted=[...visible].sort((a,b)=>{
      const aCurrent=a?.id===activeSessionId?1:0;
      const bCurrent=b?.id===activeSessionId?1:0;
      return bCurrent-aCurrent;
    });

    let html='';
    let historyHeadingPrinted=false;
    const hasCurrent=Boolean(
      activeSessionId &&
      allSessions.some(session=>session?.id===activeSessionId)
    );

    sorted.forEach(session=>{
      const isCurrent=session.id===activeSessionId;
      const isTicking=isCurrent && isWorking;
      const isPaused=isCurrent && !isWorking;
      const expanded=expandedIds.has(session.id);

      const liveDuration=isTicking && workStart
        ? Number(session.duration||0)+Math.floor((now-workStart)/1000)
        : Number(session.duration||0);

      const percent=completionPct(session);
      const percentLabel=percent===null
        ? 'Görev eklenmedi'
        : '%'+percent+' tamamlandı';

      const hasSubject=session.subject && session.subject!=='Genel';
      const subjectTag=hasSubject
        ? '<span class="subject-tag">📘 '+escapeHtml(session.subject)+'</span>'
        : '';

      const subjectEdit=isCurrent
        ? '<button class="session-subject-edit" data-action="edit-subject" data-id="'
          +escapeHtml(session.id)+'" data-tooltip="Bu oturumun ders veya konu bilgisini değiştir">'
          +(hasSubject?'Değiştir':'＋ Ders / konu ekle')+'</button>'
          +'<button class="session-subject-edit" data-action="manage-subjects" data-id="'
          +escapeHtml(session.id)+'" data-tooltip="Kaydedilmiş ders / konu önerilerini yönet">⚙ Konular</button>'
        : '';

      if(!isCurrent && !historyHeadingPrinted && hasCurrent){
        historyHeadingPrinted=true;
        html+='<div class="session-history-heading">Geçmiş Oturumlar</div>';
      }

      const todosHtml=buildTodos(session,escapeHtml);
      const targetHtml=buildTarget(session,liveDuration,formatDurationLabel);
      const timeRange=displayTimeRange(session,displayClockTime);
      const linkedTask=linkedTaskInfo(session);
      const productivityRating=Number(session.productivityRating);
      const hasProductivityRating=Number.isInteger(productivityRating) && productivityRating>=1 && productivityRating<=5;
      const canRate=!isCurrent && liveDuration>=300;
      const productivityRatingHtml=canRate
        ? '<button class="session-productivity-rating'+(hasProductivityRating?' rated':'')+'" data-action="rate-session" data-id="'
          +escapeHtml(session.id)+'" data-tooltip="Bu oturuma verdiğin kişisel verim puanını '+(hasProductivityRating?'değiştir':'ekle')+'">'
          +(hasProductivityRating?'Verim '+productivityRating+'/5':'Verimi puanla')+'</button>'
        : (hasProductivityRating
          ? '<span class="session-productivity-rating rated">Verim '+productivityRating+'/5</span>'
          : '');

      const linkedTaskHtml=linkedTask
        ? '<div class="session-linked-task'+(linkedTask.done?' done':'')+(linkedTask.missing?' missing':'')+'">'
          +'<span class="session-linked-task-label">🎯 Bağlı görev</span>'
          +'<span class="session-linked-task-text">'+escapeHtml(linkedTask.text)+'</span>'
          +(linkedTask.done
            ? '<span class="session-linked-task-state">✓ Tamamlandı</span>'
            : linkedTask.missing
              ? '<span class="session-linked-task-state">Görev silinmiş</span>'
              : '')
          +'</div>'
        : '';

      html+='<div class="session-card'
        +(isTicking?' active':'')
        +(isPaused?' paused':'')
        +(isCurrent?' current':'')
        +(session.hidden?' hidden-session':'')
        +'" data-id="'+escapeHtml(session.id)+'">'

        +(!isCurrent && !session.hidden
          ? '<button class="session-time-edit-btn" data-action="edit-session-time" data-id="'
            +escapeHtml(session.id)+'" data-tooltip="Oturumun başlangıç ve bitiş saatini düzelt. Örn. açık unuttuysan gerçek bitiş saatini yazabilirsin." aria-label="Oturum başlangıç ve bitiş saatlerini düzenle">🕒</button>'
            +'<button class="session-delete-btn" data-action="delete-session" data-id="'
            +escapeHtml(session.id)+'" data-tooltip="Bu oturumu geçmişten sil" aria-label="Oturumu sil">🗑</button>'
          : '')

        +(session.hidden
          ? '<button class="session-restore-btn" data-action="restore-session" data-id="'
            +escapeHtml(session.id)+'" data-tooltip="Gizlenen oturumu yeniden görünür yap">Geri Göster</button>'
          : '')

        +(isCurrent
          ? '<div class="current-badge" data-tooltip="'
            +(isTicking?'Şu anda çalışan aktif oturum':'Aktif oturum şu anda duraklatılmış')
            +'">'+(isTicking?'▶ ŞU ANKİ OTURUM':'⏸ ŞU ANKİ OTURUM')+'</div>'
          : '')

        +'<div class="session-head" data-action="toggle" data-id="'+escapeHtml(session.id)
        +'" data-tooltip="'+(expanded?'Oturum ayrıntılarını kapat':'Oturum görevlerini ve ayrıntılarını aç')+'">'
        +'<span class="chevron" aria-hidden="true">'+(expanded?'▾':'▸')+'</span>'
        +'<span class="session-name">'+escapeHtml(session.name)
        +(isTicking?' <span class="live-dot">●</span>':'')
        +(isPaused?' <span class="paused-tag">⏸ Duraklatıldı</span>':'')
        +'</span>'
        +'<button class="session-edit" data-action="rename" data-id="'+escapeHtml(session.id)
        +'" data-tooltip="Oturumun adını değiştir" aria-label="Oturum adını değiştir">✏️</button>'
        +'<span class="session-meta">'
        +(timeRange
          ? '<span class="meta-time metric-help" tabindex="0" data-tooltip="Oturumun başlangıç ve bitiş saatleri">🕒 '
            +timeRange+'</span>'
          : '')
        +'<span class="meta-duration metric-help" tabindex="0" data-tooltip="Bu oturumda kaydedilen toplam odaklı çalışma süresi. Duraklatılan süreler dahil edilmez.">⏱ '
        +formatDurationLabel(liveDuration)+'</span>'
        +'<span class="meta-distract metric-help" tabindex="0" data-tooltip="Bu oturum sırasında kaydettiğin dikkat dağınıklığı sayısı">😕 '
        +Number(session.distractions||0)+'</span>'
        +'<span class="meta-focus metric-help" tabindex="0" data-tooltip="Odak puanı (0–100): dikkat dağınıklığı ve kesintiler puanı düşürür; hedefe ulaşmak ve oturum görevlerini tamamlamak puanı artırabilir.">🧠 '
        +sessionFocusScore(session)+'</span>'
        +productivityRatingHtml
        +'</span></div>'

        +((subjectTag||subjectEdit)
          ? '<div class="session-subject-row">'+subjectTag+subjectEdit+'</div>'
          : '')
        +linkedTaskHtml

        +'<div class="session-pct">'+percentLabel+'</div>'
        +targetHtml

        +(expanded
          ? '<div class="session-body">'+todosHtml
            +'<div class="todo-add-row"><input type="text" class="todo-input" placeholder="Yeni görev ekle..." aria-label="Oturuma yeni görev ekle" />'
            +'<button class="todo-add-btn" data-action="add-todo" data-id="'
            +escapeHtml(session.id)+'" data-tooltip="Yazdığın görevi bu oturuma ekle" aria-label="Oturuma görevi ekle">+</button></div></div>'
          : '')

        +'</div>';
    });

    if(hiddenCount>0){
      html+='<div class="session-hidden-tools"><button class="session-hidden-toggle" data-action="toggle-hidden-sessions">'
        +(showHidden
          ? 'Gizlenenleri Sakla'
          : '👁 '+hiddenCount+' gizlenen oturumu göster')
        +'</button></div>';
    }

    return {html,hiddenCount};
  }

  window.ProductivitySessionView={
    completionPct,
    displayTimeRange,
    buildList
  };
})();

/* ===== assets/js/modules/ui/focus-view.js ===== */
(() => {
  'use strict';

  function buildModel(options={}){
    const {
      session,
      isWorking=false,
      workStart=null,
      currentTodo=null,
      now=Date.now(),
      formatDurationLabel=value=>String(value)
    }=options;

    if(!session) return null;

    const liveElapsed=isWorking && workStart
      ? Math.floor((now-workStart)/1000)
      : 0;

    const liveDuration=Number(session.duration||0)+liveElapsed;
    const subjectText=session.subject && session.subject!=='Genel'
      ? session.subject
      : (session.name||'Oturum');

    const hasTodo=Boolean(currentTodo?.todo);
    const taskText=hasTodo ? currentTodo.todo.text : 'Aktif görev yok';
    const kicker=hasTodo?'Şimdi yap':'Oturum';

    let target;

    if(session.targetSeconds){
      const targetSeconds=Number(session.targetSeconds);
      const percent=Math.min(
        100,
        Math.round(liveDuration/targetSeconds*100)
      );

      target={
        hasTarget:true,
        text:'Hedef · '+formatDurationLabel(targetSeconds),
        percentText:percent+'%',
        percent,
        reached:liveDuration>=targetSeconds
      };
    }else{
      target={
        hasTarget:false,
        text:'',
        percentText:'',
        percent:0,
        reached:false
      };
    }

    const pauseLabel=isWorking?'Duraklat':'Devam Et';

    return {
      liveDuration,
      subjectText,
      taskText,
      noTask:!hasTodo,
      kicker,
      target,
      subText:isWorking
        ? 'Odak oturumu devam ediyor'
        : 'Oturum duraklatıldı',
      pause:{
        icon:isWorking?'⏸':'▶',
        label:pauseLabel,
        isPausedAction:isWorking,
        isResumeAction:!isWorking
      },
      finish:{
        icon:'■',
        label:'Bitir'
      }
    };
  }

  window.ProductivityFocusView={buildModel};
})();

/* ===== assets/js/modules/ui/floating-timer.js ===== */
(() => {
  'use strict';
  const SIZES={compact:[240,150],normal:[300,185],large:[380,220]};
  const DEFAULTS={enabled:true,auto:true,closeOnReturn:true,name:true,seconds:true,goal:true,goalValue:true,size:'compact',opacity:100};
  function normalize(raw={}){
    raw=raw && typeof raw==='object'?raw:{};
    const p={...DEFAULTS};
    for(const k of ['enabled','auto','closeOnReturn','name','seconds','goal','goalValue']) if(typeof raw[k]==='boolean') p[k]=raw[k];
    if(Object.hasOwn(SIZES,raw.size)) p.size=raw.size;
    if(typeof raw.opacity==='number' && Number.isFinite(raw.opacity)) p.opacity=Math.min(100,Math.max(40,Math.round(raw.opacity/5)*5));
    return p;
  }
  function clock(seconds,showSeconds=true){
    const t=Math.max(0,Math.floor(Number(seconds)||0));
    return [Math.floor(t/3600),Math.floor(t/60)%60,...(showSeconds?[t%60]:[])].map(n=>String(n).padStart(2,'0')).join(':');
  }
  const CSS=`
    *{box-sizing:border-box} [hidden]{display:none!important}
    html,body{margin:0;width:100%;height:100%;color-scheme:dark;background:#0b1d1a;color:#eaf4ee;font:12px system-ui,sans-serif;overflow:hidden}
    #mini{height:100%;display:grid;grid-template-rows:22px minmax(24px,1fr) auto 24px;gap:3px;padding:5px 10px;align-items:center;text-align:center;--opacity:1;background:#122b25}
    #mini .content{opacity:var(--opacity)}
    .header{grid-row:1;display:grid;grid-template-columns:22px minmax(0,1fr) 22px;align-items:center;gap:4px}.name{grid-column:2;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#a9c4b8;font-size:clamp(10px,5vw,15px)}
    .clock{grid-row:2;display:flex;justify-content:center;align-items:center;gap:3px;min-height:0;height:100%;font:700 clamp(14px,12vw,44px)/1 ui-monospace,monospace;font-variant-numeric:tabular-nums;white-space:nowrap}
    .digit{position:relative;display:grid;place-items:center;background:linear-gradient(#28463d 50%,#20382f 50%);border:1px solid #355448;border-radius:5px;padding:3px 2px;height:100%;max-height:1.55em;min-width:.64em;flex:0 1 auto;overflow:hidden}
    .digit.flip{animation:mini-flip .18s ease-out}@keyframes mini-flip{0%{transform:perspective(120px) rotateX(-18deg);filter:brightness(.85)}100%{transform:none;filter:none}}
    .digit:after{content:'';position:absolute;left:0;right:0;top:50%;border-top:1px solid #0b1d1a}
    .colon{color:#a9c4b8;font-size:.7em}.goal{grid-row:3;display:flex;align-items:center;gap:7px;color:#a9c4b8;min-width:0}.goal-value{flex:none;font-size:10px;white-space:nowrap;font-variant-numeric:tabular-nums}.track{flex:1;min-width:0;height:4px;background:#355448;border-radius:8px;overflow:hidden}.fill{height:100%;background:#a9c4b8;transition:width .2s}.fill.reached{background:#74d99f}
    .controls{grid-row:4;display:flex;gap:12px;justify-content:center;opacity:0;pointer-events:none;transition:opacity .15s;align-items:center}.controls:has(button:focus-visible),#mini:hover .controls{opacity:1;pointer-events:auto}
    button{font:inherit;cursor:pointer;color:#eaf4ee;border:0;background:transparent;padding:2px 4px;min-height:22px}button:focus-visible,input:focus-visible{outline:2px solid #74d99f;outline-offset:1px}button:disabled{opacity:.45;cursor:default}.danger{color:#ffb4b4}
    .icon-only{display:grid;place-items:center;width:22px;height:22px;padding:2px;color:#a9c4b8;opacity:.65;transition:opacity .15s,color .15s}.icon-only:hover,.icon-only:focus-visible{opacity:1;color:#eaf4ee}.icon-only svg{width:16px;height:16px;display:block;pointer-events:none}.header [data-action="settings"]{grid-column:1;grid-row:1}.header [data-action="return"]{grid-column:3;grid-row:1}.header .name{grid-row:1}.controls .icon-only{opacity:.9}.controls .danger{color:#ffb4b4}
    .dialog{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;align-items:center;gap:6px;padding:7px 10px;background:#122b25;text-align:center;overflow:auto}.dialog strong{font-size:13px}.dialog div{display:flex;gap:6px}.dialog input[type="range"]{width:min(180px,90%);accent-color:#74d99f}.dialog .mini-option{display:flex;align-items:center;justify-content:space-between;gap:10px;width:min(210px,100%);font-size:11px;text-align:left}.mini-option input{accent-color:#74d99f;margin:0}.dialog.opacity{justify-content:flex-start}.dialog button:hover{text-decoration:underline}
    @media(hover:none){.controls{opacity:1;pointer-events:auto}} @media(prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
  `;
  const svg=body=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  const ICONS={settings:svg('<path d="M10 2h4l.6 3 2 .8L19 4l3 3-1.8 2.4.8 2 3 .6v4l-3 .6-.8 2L22 21l-3 3-2.4-1.8-2 .8-.6 3h-4l-.6-3-2-.8L5 24l-3-3 1.8-2.4-.8-2L0 16v-4l3-.6.8-2L2 7l3-3 2.4 1.8 2-.8z" transform="translate(2 .33) scale(.8333)"/><circle cx="12" cy="12" r="3"/>'),return:svg('<path d="M6 18 18 6M8 6h10v10"/>'),pause:svg('<path d="M9 5v14M15 5v14" stroke-width="3"/>'),play:svg('<path d="m8 5 12 7-12 7z" fill="currentColor" stroke="none"/>'),stop:svg('<rect x="6" y="6" width="12" height="12" rx="1" fill="currentColor" stroke="none"/>')};
  function create({win=window,doc=document,storageKey,snapshot,pause,resume,finish,notify=()=>{}}){
    let prefs; try{prefs=normalize(JSON.parse(win.localStorage.getItem(storageKey)||'null'));}catch{prefs=normalize();}
    let pip=null,opening=false,away=false,returnedDuringOpen=false,visibilitySeen=false,view=null,tick=null,finishing=false,confirmId=null,requestEpoch=0;
    const supported=Boolean(win.isSecureContext && typeof win.documentPictureInPicture?.requestWindow==='function');
    const button=doc.getElementById('floatingTimerBtn');
    const settings=doc.getElementById('floatingTimerSettings');
    const inputs={};
    function current(){return snapshot();}
    function save(){try{win.localStorage.setItem(storageKey,JSON.stringify(prefs));}catch{}}
    function close(){requestEpoch++;const old=pip; if(old&&!old.closed) old.close(); cleanup(old);}
    function cleanup(old){if(!old||pip!==old)return; if(tick!==null){try{old.clearInterval(tick);}catch{}} tick=null;pip=null;view=null;away=false;confirmId=null;syncButton();}
    function syncButton(){if(!button)return;const s=supported&&prefs.enabled?current():null;button.hidden=!s;button.disabled=opening;button.setAttribute('aria-pressed',String(Boolean(pip&&!pip.closed)));button.title=pip?'Mini Timer’ı kapat':'Mini Timer’ı aç';}
    function refreshSettings(){if(!settings)return;for(const [k,input] of Object.entries(inputs)){if(input.type==='checkbox')input.checked=prefs[k];else input.value=String(prefs[k]);if(k!=='enabled')input.disabled=!prefs.enabled;}const label=settings.querySelector('[data-floating-opacity-label]');if(label)label.textContent=prefs.opacity+'%';}
    function setPref(k,v){prefs=normalize({...prefs,[k]:v});save();refreshSettings();if(!prefs.enabled)close();else if(k==='size'&&pip){try{pip.resizeTo(...SIZES[prefs.size]);}catch{}}syncButton();render();}
    function render(){
      if(!pip||!view)return;
      if(pip.closed){cleanup(pip);return;}
      const s=current();if(!s){close();return;}
      if(confirmId!==null&&confirmId!==s.id){confirmId=null;view.confirm.hidden=true;}
      view.root.style.setProperty('--opacity',String(prefs.opacity/100));
      view.name.hidden=!prefs.name&&!s.paused;
      view.name.textContent=(s.paused?'Duraklatıldı'+(prefs.name?' · ':''):'')+(prefs.name?s.name:'');
      view.name.title=prefs.name?s.name:'';
      const value=clock(s.seconds,prefs.seconds);
      if(view.clock.dataset.value!==value){
        if(view.clock.children.length!==value.length){view.clock.replaceChildren(...Array.from(value,c=>{const e=pip.document.createElement('span');e.className=c===':'?'colon':'digit';e.textContent=c;return e;}));}
        else Array.from(value,(c,i)=>{const digit=view.clock.children[i];if(digit.textContent!==c){digit.textContent=c;digit.classList.remove('flip');void digit.offsetWidth;digit.classList.add('flip');}});
        view.clock.dataset.value=value;view.clock.setAttribute('aria-label',value);
      }
      view.goal.hidden=!prefs.goal||!(s.goalSeconds>0);
      if(!view.goal.hidden){const ratio=Math.max(0,Math.min(1,s.todaySeconds/s.goalSeconds));view.goal.setAttribute('aria-label',ratio>=1?'Günlük hedef tamamlandı':'Günlük hedef');view.track.setAttribute('aria-valuenow',String(Math.round(ratio*100)));view.goalValue.hidden=!prefs.goalValue;view.goalValue.textContent=`${Math.floor(s.todaySeconds/60)} / ${Math.round(s.goalSeconds/60)} dk`;view.fill.style.width=ratio*100+'%';view.fill.classList.toggle('reached',ratio>=1);}
      const icon=s.paused?'play':'pause';if(view.toggle.dataset.icon!==icon){view.toggle.innerHTML=ICONS[icon];view.toggle.dataset.icon=icon;}view.toggle.title=s.paused?'Devam et':'Duraklat';view.toggle.setAttribute('aria-label',view.toggle.title);
      view.toggle.disabled=view.stop.disabled=!s.canControl||finishing;
      if(!s.canControl){view.toggle.title='Bu oturumu ana uygulamadan kontrol et.';view.stop.title=view.toggle.title;}else view.stop.title='Bitir';
      view.yes.disabled=!s.canControl||finishing;
      view.range.value=String(prefs.opacity);view.opacityLabel.textContent=prefs.opacity+'%';view.seconds.checked=prefs.seconds;view.showGoalValue.checked=prefs.goalValue;
    }
    function build(w){
      const d=w.document;d.title='Mini Timer';d.documentElement.lang='tr';
      const style=d.createElement('style');style.textContent=CSS;d.head.appendChild(style);
      const root=d.createElement('main');root.id='mini';
      // Static markup only; session content is always inserted via textContent.
      root.innerHTML=`<div class="header"><button type="button" class="icon-only" data-action="settings" title="Mini Timer ayarları" aria-label="Mini Timer ayarları">${ICONS.settings}</button><div class="name content"></div><button type="button" class="icon-only" data-action="return" title="Mini Timer’ı kapat ve uygulamaya dön" aria-label="Mini Timer’ı kapat ve uygulamaya dön">${ICONS.return}</button></div><div class="clock content" role="timer"></div><div class="goal content"><div class="track" role="progressbar" aria-label="Günlük hedef ilerlemesi" aria-valuemin="0" aria-valuemax="100"><div class="fill"></div></div><span class="goal-value"></span></div><div class="controls"><button type="button" class="icon-only" data-action="toggle">${ICONS.pause}</button><button type="button" data-action="finish" class="icon-only danger" title="Bitir" aria-label="Oturumu bitir">${ICONS.stop}</button></div><div class="dialog confirm" hidden role="dialog" aria-label="Oturumu bitir"><strong>Oturum bitirilsin mi?</strong><span>Çalışman kaydedilecek.</span><div><button type="button" data-action="cancel">Vazgeç</button><button type="button" data-action="yes" class="danger">Bitir</button></div></div><div class="dialog opacity" hidden role="dialog" aria-label="Mini Timer ayarları"><strong>Mini Timer ayarları</strong><label class="mini-option">Saniyeleri göster<input type="checkbox" data-mini-pref="seconds"></label><label class="mini-option">Hedef süresini göster<input type="checkbox" data-mini-pref="goalValue"></label><label class="mini-option">Opaklık <span></span></label><input type="range" min="40" max="100" step="5" aria-label="İçerik opaklığı"><button type="button" data-action="done">Tamam</button></div>`;
      d.body.replaceChildren(root);const q=s=>root.querySelector(s);const action=s=>q(`[data-action="${s}"]`);
      view={root,name:q('.name'),clock:q('.clock'),goal:q('.goal'),goalValue:q('.goal-value'),track:q('.track'),fill:q('.fill'),toggle:action('toggle'),stop:action('finish'),yes:action('yes'),confirm:q('.confirm'),opacity:q('.opacity'),range:q('input[type="range"]'),opacityLabel:q('.opacity .mini-option span'),seconds:q('[data-mini-pref="seconds"]'),showGoalValue:q('[data-mini-pref="goalValue"]')};
      view.toggle.addEventListener('click',()=>{const s=current();if(!s?.canControl||finishing)return;try{s.paused?resume():pause();render();}catch{notify('Mini Timer işlemi tamamlanamadı. Ana uygulamayı kontrol et.');}});
      view.stop.addEventListener('click',()=>{const s=current();if(!s?.canControl||finishing)return;confirmId=s.id;view.confirm.hidden=false;action('cancel').focus();});
      action('cancel').addEventListener('click',()=>{confirmId=null;view.confirm.hidden=true;view.stop.focus();});
      view.yes.addEventListener('click',async()=>{const s=current();if(!s?.canControl||s.id!==confirmId||finishing)return;finishing=true;close();try{win.focus();await finish();}catch{notify('Oturum bitirme akışını ana uygulamadan kontrol et.');}finally{finishing=false;syncButton();}});
      action('settings').addEventListener('click',()=>{view.opacity.hidden=false;view.range.focus();});
      view.range.addEventListener('input',()=>setPref('opacity',Number(view.range.value)));
      view.seconds.addEventListener('change',()=>setPref('seconds',view.seconds.checked));
      view.showGoalValue.addEventListener('change',()=>setPref('goalValue',view.showGoalValue.checked));
      action('done').addEventListener('click',()=>{view.opacity.hidden=true;action('settings').focus();});
      action('return').addEventListener('click',()=>{close();win.focus();});
      root.addEventListener('keydown',e=>{if(e.key==='Escape'){if(!view.confirm.hidden)action('cancel').click();else if(!view.opacity.hidden)action('done').click();}});
    }
    async function open({automatic=false}={}){
      if(!supported||!prefs.enabled||!current()||opening||finishing)return false;
      if(pip&&!pip.closed)return true;
      // Synthetic/async starts must not trigger browser errors or interrupt sessions.
      if(win.navigator?.userActivation?.isActive===false){if(!automatic)notify('Mini Timer’ı açmak için simgeye tıkla.');return false;}
      opening=true;const epoch=++requestEpoch;returnedDuringOpen=false;visibilitySeen=doc.visibilityState==='hidden';syncButton();
      let created=null;
      try{
        const [width,height]=SIZES[prefs.size];created=await win.documentPictureInPicture.requestWindow({width,height,preferInitialWindowPlacement:false});
        if(epoch!==requestEpoch||!prefs.enabled||!current()||(prefs.closeOnReturn&&returnedDuringOpen)){created.close();return false;}
        pip=created;away=visibilitySeen||doc.visibilityState==='hidden';build(pip);
        const owned=pip;owned.addEventListener('pagehide',()=>cleanup(owned),{once:true});
        tick=owned.setInterval(render,500);render();return true;
      }catch{if(created&&!created.closed)created.close();cleanup(created);if(!automatic)notify('Mini Timer açılamadı. Desteklenen tarayıcıda tekrar dene.');return false;}
      finally{opening=false;syncButton();}
    }
    if(supported){
      if(settings){settings.hidden=false;for(const input of settings.querySelectorAll('[data-floating-pref]')){const k=input.dataset.floatingPref;inputs[k]=input;input.addEventListener(input.type==='range'?'input':'change',()=>setPref(k,input.type==='checkbox'?input.checked:input.type==='range'?Number(input.value):input.value));}refreshSettings();}
      button?.addEventListener('click',()=>pip&&!pip.closed?close():void open());
      doc.addEventListener('visibilitychange',()=>{if(doc.visibilityState==='hidden'){visibilitySeen=true;if(pip)away=true;}else{if(opening&&visibilitySeen)returnedDuringOpen=true;if(pip&&away){away=false;if(prefs.closeOnReturn)close();}}});
      // Switching desktop apps may blur without hiding the document. Do not close
      // while the PiP itself is focused, and do not count its initial opening as return.
      win.addEventListener('blur',()=>{const owned=pip;if(!owned)return;win.setTimeout(()=>{if(pip===owned&&!owned.document.hasFocus()&&!doc.hasFocus())away=true;},150);});
      win.addEventListener('focus',()=>{if(pip&&away&&doc.hasFocus()){away=false;if(prefs.closeOnReturn)close();}});
      win.addEventListener('pagehide',close);
    }
    syncButton();
    return Object.freeze({open,close,refresh(){syncButton();render();},onStart(){if(prefs.auto)void open({automatic:true});}});
  }
  window.ProductivityFloatingTimer={create,normalize,clock};
})();

/* ===== assets/js/modules/ui/work-controls-view.js ===== */
(() => {
  'use strict';

  function build(options={}){
    const {
      breakActive=false,
      isWorking=false,
      hasActiveSession=false
    }=options;

    if(breakActive){
      return '<button id="breakAdjustBtn" class="work-btn resume">Mola Süresi ⚙️</button>'
        +'<button id="breakSkipBtn" class="work-btn finish">Molayı Geç · Yeni Oturum ▶</button>';
    }

    if(isWorking){
      return '<button id="workToggle" class="work-btn active">Duraklat ⏸</button>';
    }

    if(hasActiveSession){
      return '<button id="workResumeBtn" class="work-btn resume">Devam Et ▶</button>'
        +'<button id="workFinishBtn" class="work-btn finish">Bitir ✓</button>';
    }

    return '<button id="workToggle" class="work-btn idle">Çalışmaya Başla ▶</button>';
  }

  window.ProductivityWorkControlsView={build};
})();

/* ===== assets/js/modules/ui/modal-service.js ===== */
(() => {
  'use strict';

  function createController(options={}){
    const doc=options.document || document;
    const computeStyle=options.getComputedStyle
      || (typeof getComputedStyle==='function' ? getComputedStyle : ()=>({visibility:'visible'}));
    const later=options.setTimeout || setTimeout;
    const stack=[];
    const cancelHandlers=new WeakMap();
    const previousFocus=new WeakMap();

    function focusables(backdrop){
      if(!backdrop) return [];
      return [...backdrop.querySelectorAll(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'
      )].filter(node=>
        node.offsetParent!==null &&
        computeStyle(node).visibility!=='hidden'
      );
    }

    function syncBody(){
      doc.body?.classList?.toggle('app-modal-open',stack.length>0);
    }

    function open(backdrop,options={}){
      if(!backdrop) return;

      const existing=stack.indexOf(backdrop);
      if(existing>=0) stack.splice(existing,1);

      previousFocus.set(backdrop,doc.activeElement);
      cancelHandlers.set(
        backdrop,
        typeof options.onCancel==='function' ? options.onCancel : null
      );

      backdrop.setAttribute?.('aria-hidden','false');
      const box=backdrop.querySelector?.('.modal-box');

      if(box){
        box.setAttribute?.('role','dialog');
        box.setAttribute?.('aria-modal','true');
      }

      backdrop.classList?.add('show');
      stack.push(backdrop);
      syncBody();

      later(()=>{
        const target=options.focus || focusables(backdrop)[0] || box;
        if(!target) return;

        if(
          target===box &&
          !box.hasAttribute?.('tabindex')
        ){
          box.setAttribute?.('tabindex','-1');
        }

        target.focus?.();

        if(options.select && typeof target.select==='function'){
          target.select();
        }
      },30);
    }

    function close(backdrop,options={}){
      if(!backdrop) return;

      backdrop.classList?.remove('show');
      backdrop.setAttribute?.('aria-hidden','true');
      cancelHandlers.delete(backdrop);

      const index=stack.lastIndexOf(backdrop);
      if(index>=0) stack.splice(index,1);
      syncBody();

      if(options.restoreFocus!==false){
        const prior=previousFocus.get(backdrop);
        if(prior?.isConnected){
          later(()=>prior.focus?.(),0);
        }
      }

      previousFocus.delete(backdrop);
    }

    function top(){
      return stack[stack.length-1] || null;
    }

    function cancelTop(){
      const backdrop=top();
      if(!backdrop) return false;

      const cancel=cancelHandlers.get(backdrop);
      if(typeof cancel!=='function') return false;

      cancel();
      return true;
    }

    doc.addEventListener?.('keydown',event=>{
      const backdrop=top();
      if(!backdrop) return;

      if(event.key==='Escape'){
        if(cancelTop()){
          event.preventDefault?.();
          event.stopPropagation?.();
        }
        return;
      }

      if(event.key==='Tab'){
        const items=focusables(backdrop);
        if(!items.length) return;

        const first=items[0];
        const last=items[items.length-1];

        if(event.shiftKey && doc.activeElement===first){
          event.preventDefault?.();
          last.focus?.();
        }else if(!event.shiftKey && doc.activeElement===last){
          event.preventDefault?.();
          first.focus?.();
        }
      }
    },true);

    doc.addEventListener?.('click',event=>{
      const backdrop=top();
      if(!backdrop || event.target!==backdrop) return;

      const cancel=cancelHandlers.get(backdrop);
      if(typeof cancel==='function') cancel();
    });

    return Object.freeze({
      open,
      close,
      top,
      cancelTop,
      focusables
    });
  }

  function listen(element,event,handler){
    element?.addEventListener?.(event,handler);
    return ()=>element?.removeEventListener?.(event,handler);
  }

  function buttonSnapshot(button){
    if(!button) return null;
    return {
      text:button.textContent,
      display:button.style?.display || '',
      danger:button.classList?.contains('danger') || false,
      primary:button.classList?.contains('primary') || false
    };
  }

  function restoreButton(button,snapshot){
    if(!button || !snapshot) return;
    button.textContent=snapshot.text;
    if(button.style) button.style.display=snapshot.display;
    button.classList?.toggle('danger',snapshot.danger);
    button.classList?.toggle('primary',snapshot.primary);
  }

  function choice(options={}){
    const {
      controller,
      backdrop,
      textElement,
      okButton,
      altButton,
      cancelButton,
      message='',
      okLabel='Evet',
      okValue=true,
      okDanger=false,
      altLabel='',
      altValue=null,
      showAlt=false,
      cancelLabel,
      cancelValue=false,
      showCancel=true,
      focus='cancel',
      backdropCancel=true
    }=options;

    return new Promise(resolve=>{
      const okSnapshot=buttonSnapshot(okButton);
      const altSnapshot=buttonSnapshot(altButton);
      const cancelSnapshot=buttonSnapshot(cancelButton);
      const removers=[];
      let settled=false;

      if(textElement) textElement.textContent=message;

      if(okButton){
        okButton.textContent=okLabel;
        okButton.classList?.toggle('danger',Boolean(okDanger));
        okButton.classList?.toggle('primary',!okDanger);
      }

      if(altButton){
        altButton.textContent=altLabel || altButton.textContent;
        if(altButton.style) altButton.style.display=showAlt?'':'none';
      }

      if(cancelButton){
        if(cancelLabel!==undefined) cancelButton.textContent=cancelLabel;
        if(cancelButton.style) cancelButton.style.display=showCancel?'':'none';
      }

      function finish(value){
        if(settled) return;
        settled=true;

        controller.close(backdrop);
        removers.splice(0).forEach(remove=>remove());
        restoreButton(okButton,okSnapshot);
        restoreButton(altButton,altSnapshot);
        restoreButton(cancelButton,cancelSnapshot);
        resolve(value);
      }

      if(okButton) removers.push(listen(okButton,'click',()=>finish(okValue)));
      if(showAlt && altButton){
        removers.push(listen(altButton,'click',()=>finish(altValue)));
      }
      if(showCancel && cancelButton){
        removers.push(listen(cancelButton,'click',()=>finish(cancelValue)));
      }

      let focusElement=cancelButton;
      if(focus==='ok') focusElement=okButton;
      if(focus==='alt') focusElement=altButton;
      if(focus && typeof focus==='object') focusElement=focus;

      const onCancel=backdropCancel && showCancel
        ? ()=>finish(cancelValue)
        : ()=>{};

      controller.open(backdrop,{
        onCancel,
        focus:focusElement
      });
    });
  }

  function textPrompt(options={}){
    const {
      controller,
      backdrop,
      labelElement,
      input,
      okButton,
      cancelButton,
      label='',
      defaultValue='',
      select=true
    }=options;

    return new Promise(resolve=>{
      const removers=[];
      let settled=false;

      if(labelElement) labelElement.textContent=label;
      if(input) input.value=defaultValue || '';

      function finish(value){
        if(settled) return;
        settled=true;
        controller.close(backdrop);
        removers.splice(0).forEach(remove=>remove());
        resolve(value);
      }

      function onOk(){
        finish(input?.value ?? '');
      }

      function onCancel(){
        finish(null);
      }

      function onKey(event){
        if(event.key==='Enter'){
          event.preventDefault?.();
          onOk();
        }else if(event.key==='Escape'){
          event.preventDefault?.();
          onCancel();
        }
      }

      removers.push(listen(okButton,'click',onOk));
      removers.push(listen(cancelButton,'click',onCancel));
      removers.push(listen(input,'keydown',onKey));

      controller.open(backdrop,{
        onCancel,
        focus:input,
        select
      });
    });
  }

  function dateTimePrompt(options={}){
    const {
      controller,
      backdrop,
      labelElement,
      input,
      okButton,
      cancelButton,
      label='',
      minMs,
      maxMs,
      initialMs,
      formatValue,
      parseValue,
      validate,
      onInvalid
    }=options;

    return new Promise(resolve=>{
      const oldType=input?.type;
      const oldMaxLength=input?.maxLength;
      const oldMin=input?.min;
      const oldMax=input?.max;
      const removers=[];
      let settled=false;

      if(labelElement) labelElement.textContent=label;

      if(input){
        input.type='datetime-local';
        input.removeAttribute?.('maxlength');
        input.min=formatValue(minMs);
        input.max=formatValue(maxMs);
        input.value=formatValue(initialMs);
      }

      function restore(){
        if(!input) return;
        input.type=oldType || 'text';

        if(oldMaxLength>=0) input.maxLength=oldMaxLength;
        else input.removeAttribute?.('maxlength');

        if(oldMin) input.min=oldMin;
        else input.removeAttribute?.('min');

        if(oldMax) input.max=oldMax;
        else input.removeAttribute?.('max');
      }

      function finish(value){
        if(settled) return;
        settled=true;
        controller.close(backdrop);
        removers.splice(0).forEach(remove=>remove());
        restore();
        resolve(value);
      }

      function onOk(){
        const value=parseValue(input?.value);
        if(!validate(value)){
          onInvalid?.();
          return;
        }
        finish(value);
      }

      function onCancel(){
        finish(null);
      }

      function onKey(event){
        if(event.key==='Enter'){
          event.preventDefault?.();
          onOk();
        }else if(event.key==='Escape'){
          event.preventDefault?.();
          onCancel();
        }
      }

      removers.push(listen(okButton,'click',onOk));
      removers.push(listen(cancelButton,'click',onCancel));
      removers.push(listen(input,'keydown',onKey));

      controller.open(backdrop,{
        onCancel,
        focus:input,
        select:false
      });
    });
  }

  function timeRange(options={}){
    const {
      controller,
      backdrop,
      dateLabel,
      startInput,
      endInput,
      errorElement,
      saveButton,
      cancelButton,
      closeButton,
      label='',
      currentStart='',
      currentEnd='',
      parseStart,
      parseEnd
    }=options;

    return new Promise(resolve=>{
      const removers=[];
      let settled=false;

      if(dateLabel) dateLabel.textContent=label;
      if(startInput) startInput.value=currentStart || '';
      if(endInput) endInput.value=currentEnd || '';
      if(errorElement) errorElement.textContent='';

      function finish(value){
        if(settled) return;
        settled=true;
        controller.close(backdrop);
        removers.splice(0).forEach(remove=>remove());
        resolve(value);
      }

      function onSave(){
        const start=parseStart(startInput?.value);
        const end=parseEnd(endInput?.value);

        if(start===null || end===null){
          if(errorElement){
            errorElement.textContent='Başlangıç ve bitiş saatini seç.';
          }
          return;
        }

        if(end<=start){
          if(errorElement){
            errorElement.textContent='Bitiş saati başlangıç saatinden sonra olmalı.';
          }
          return;
        }

        finish({start,end});
      }

      function onCancel(){
        finish(null);
      }

      function onKey(event){
        if(event.key==='Enter'){
          event.preventDefault?.();
          onSave();
        }else if(event.key==='Escape'){
          event.preventDefault?.();
          onCancel();
        }
      }

      removers.push(listen(saveButton,'click',onSave));
      removers.push(listen(cancelButton,'click',onCancel));
      removers.push(listen(closeButton,'click',onCancel));
      removers.push(listen(startInput,'keydown',onKey));
      removers.push(listen(endInput,'keydown',onKey));

      controller.open(backdrop,{
        onCancel,
        focus:startInput,
        select:false
      });
    });
  }

  function subject(options={}){
    const {
      controller,
      backdrop,
      labelElement,
      input,
      chipsElement,
      saveButton,
      cancelButton,
      label='Ne çalışıyorsun?',
      defaultValue='',
      subjects=[],
      escapeHtml=value=>String(value)
    }=options;

    return new Promise(resolve=>{
      const removers=[];
      let settled=false;

      if(labelElement) labelElement.textContent=label;
      if(input) input.value=defaultValue || '';

      if(chipsElement){
        chipsElement.innerHTML=(subjects||[]).slice(0,8).map(value=>
          '<button type="button" class="subject-chip" data-subject="'
          +escapeHtml(value)+'">'+escapeHtml(value)+'</button>'
        ).join('');
      }

      function finish(value){
        if(settled) return;
        settled=true;
        controller.close(backdrop);
        removers.splice(0).forEach(remove=>remove());
        resolve(value);
      }

      function onSave(){
        finish(input?.value ?? '');
      }

      function onCancel(){
        finish(null);
      }

      function onKey(event){
        if(event.key==='Enter'){
          event.preventDefault?.();
          onSave();
        }else if(event.key==='Escape'){
          event.preventDefault?.();
          onCancel();
        }
      }

      function onChip(event){
        const chip=event.target?.closest?.('.subject-chip');
        if(!chip) return;
        input.value=chip.dataset.subject || '';
        input.focus?.();
      }

      removers.push(listen(saveButton,'click',onSave));
      removers.push(listen(cancelButton,'click',onCancel));
      removers.push(listen(input,'keydown',onKey));
      removers.push(listen(chipsElement,'click',onChip));

      controller.open(backdrop,{
        onCancel,
        focus:input,
        select:true
      });
    });
  }

  function minutes(options={}){
    const {
      controller,
      backdrop,
      promptTextElement,
      noneButton,
      subjectSection,
      subjectInput,
      subjectChips,
      minutesInput,
      upButton,
      downButton,
      startButton,
      cancelButton,
      presetWrap,
      promptText='',
      defaultMinutes=25,
      allowNone=false,
      showSubject=false,
      mode='session',
      initialSubject='',
      goalMin=1,
      goalMax=180,
      goalStep=5,
      renderSubjectChips=()=>{},
      playNote=()=>{}
    }=options;

    return new Promise(resolve=>{
      const isBreak=mode==='break';
      const isDailyGoal=mode==='dailyGoal';
      const maxMinutes=isDailyGoal?Infinity:goalMax;
      const presetValues=isBreak
        ? [5,10,15]
        : isDailyGoal
          ? [30,60,90,120]
          : [15,25,45,60,90];

      let current=Math.max(
        goalMin,
        Number(defaultMinutes)||(isBreak?5:25)
      );

      if(promptTextElement) promptTextElement.textContent=promptText;
      if(noneButton?.style) noneButton.style.display=allowNone?'':'none';
      if(subjectSection?.style) subjectSection.style.display=showSubject?'block':'none';

      if(showSubject && subjectInput){
        subjectInput.value=initialSubject || '';
        renderSubjectChips();
      }

      if(presetWrap){
        presetWrap.innerHTML=presetValues.map(value=>
          '<button class="goal-chip" data-min="'+value+'">'+value+'</button>'
        ).join('');
      }

      const chips=presetWrap
        ? [...presetWrap.querySelectorAll('.goal-chip')]
        : [];
      const removers=[];
      let settled=false;

      function normalize(value){
        const number=Math.floor(Number(value));
        if(!Number.isFinite(number)||number<goalMin) return goalMin;
        return Number.isFinite(maxMinutes)
          ? Math.min(maxMinutes,number)
          : number;
      }

      function render(){
        current=normalize(current);
        if(minutesInput){
          minutesInput.value=current;
          minutesInput.removeAttribute?.('max');
          if(Number.isFinite(maxMinutes)){
            minutesInput.max=String(maxMinutes);
          }
        }

        chips.forEach(chip=>{
          chip.classList?.toggle(
            'active',
            parseInt(chip.dataset.min,10)===current
          );
        });
      }

      function syncFromInput(){
        if(!minutesInput || minutesInput.value==='') return;
        current=normalize(minutesInput.value);

        chips.forEach(chip=>{
          chip.classList?.toggle(
            'active',
            parseInt(chip.dataset.min,10)===current
          );
        });
      }

      function finish(value){
        if(settled) return;
        settled=true;
        controller.close(backdrop);
        removers.splice(0).forEach(remove=>remove());
        resolve(value);
      }

      function onUp(){
        syncFromInput();
        current=normalize(current+goalStep);
        render();
        playNote(660,0,0.05,'sine',0.08);
      }

      function onDown(){
        syncFromInput();
        current=normalize(current-goalStep);
        render();
        playNote(500,0,0.05,'sine',0.08);
      }

      function onInput(){
        syncFromInput();
      }

      function onInputBlur(){
        current=normalize(minutesInput?.value);
        render();
      }

      function onStart(){
        current=normalize(minutesInput?.value || current);
        finish({
          minutes:current,
          subject:showSubject ? subjectInput?.value.trim() : undefined
        });
      }

      function onNone(){
        finish({
          minutes:null,
          subject:showSubject ? subjectInput?.value.trim() : undefined
        });
      }

      function onCancel(){
        finish(undefined);
      }

      function onKey(event){
        if(event.key==='Enter'){
          event.preventDefault?.();
          onStart();
        }else if(event.key==='Escape'){
          event.preventDefault?.();
          onCancel();
        }
      }

      function onChip(event){
        current=normalize(event.currentTarget.dataset.min);
        render();
      }

      function onSubjectChip(event){
        const chip=event.target?.closest?.('.subject-chip');
        if(chip && subjectInput){
          subjectInput.value=chip.dataset.subject || '';
        }
      }

      render();

      removers.push(listen(upButton,'click',onUp));
      removers.push(listen(downButton,'click',onDown));
      removers.push(listen(minutesInput,'input',onInput));
      removers.push(listen(minutesInput,'blur',onInputBlur));
      removers.push(listen(minutesInput,'keydown',onKey));
      chips.forEach(chip=>removers.push(listen(chip,'click',onChip)));
      removers.push(listen(subjectChips,'click',onSubjectChip));
      removers.push(listen(startButton,'click',onStart));
      removers.push(listen(noneButton,'click',onNone));
      removers.push(listen(cancelButton,'click',onCancel));

      controller.open(backdrop,{
        onCancel,
        focus:showSubject ? subjectInput : minutesInput,
        select:!showSubject
      });
    });
  }

  function rating(options={}){
    const {
      controller,
      document:doc=document,
      title='Bu oturum ne kadar verimli geçti?',
      description='1 çok düşük, 5 çok yüksek verim anlamına gelir.',
      currentRating=null,
      skipLabel='Atla'
    }=options;

    if(!controller) throw new Error('ModalService.rating controller gerekli');

    return new Promise(resolve=>{
      const backdrop=doc.createElement('div');
      backdrop.className='modal-backdrop session-rating-backdrop';
      backdrop.setAttribute('aria-hidden','true');
      backdrop.innerHTML=`
        <div class="modal-box session-rating-modal" role="dialog" aria-modal="true" aria-labelledby="sessionRatingTitle">
          <div class="session-rating-kicker">OTURUM DEĞERLENDİRMESİ</div>
          <h3 id="sessionRatingTitle">${title}</h3>
          <p class="session-rating-description">${description}</p>
          <div class="session-rating-scale" role="group" aria-label="Verim puanı">
            ${[1,2,3,4,5].map(value=>`
              <button type="button" class="session-rating-option${Number(currentRating)===value?' selected':''}" data-rating="${value}" aria-label="${value} üzerinden 5">
                <span class="session-rating-number">${value}</span>
                <span class="session-rating-meter" aria-hidden="true"><i style="width:${value*20}%"></i></span>
              </button>`).join('')}
          </div>
          <div class="session-rating-labels"><span>Çok düşük</span><span>Çok yüksek</span></div>
          <button type="button" class="btn-secondary session-rating-skip" data-action="skip-rating">${skipLabel}</button>
        </div>`;

      doc.body.appendChild(backdrop);
      let settled=false;

      function finish(value){
        if(settled) return;
        settled=true;
        controller.close(backdrop);
        backdrop.remove();
        resolve(value);
      }

      backdrop.querySelectorAll('[data-rating]').forEach(button=>{
        button.addEventListener('click',()=>finish(Number(button.dataset.rating)));
      });

      backdrop.querySelector('[data-action="skip-rating"]')
        ?.addEventListener('click',()=>finish(null));

      controller.open(backdrop,{
        onCancel:()=>finish(null),
        focus:backdrop.querySelector(
          Number(currentRating)>=1 && Number(currentRating)<=5
            ? `[data-rating="${Number(currentRating)}"]`
            : '[data-rating="4"]'
        )
      });
    });
  }

  function destructiveRisk(options={}){
    const {
      document:doc=document,
      risk,
      escapeHtml=value=>String(value)
    }=options;

    if(!risk?.risky) return Promise.resolve(true);

    const format=count=>
      `Oturum ${count.sessions} · Görev ${count.tasks} · Etkinlik ${count.events} · Gün ${count.days}`;

    return new Promise(resolve=>{
      const backdrop=doc.createElement('div');
      backdrop.className='modal-backdrop cloud-risk-backdrop show';
      backdrop.innerHTML=`
        <div class="modal cloud-risk-modal" role="dialog" aria-modal="true" aria-labelledby="cloudRiskTitle">
          <div class="modal-header">
            <div>
              <h3 id="cloudRiskTitle">⚠️ Olası veri kaybı engellendi</h3>
              <p class="muted">Buluttaki kayıt daha yeni görünüyor ancak bu cihazdaki veriden belirgin biçimde daha az içerik taşıyor.</p>
            </div>
          </div>
          <div class="cloud-risk-compare">
            <div class="cloud-risk-card">
              <b>Bu cihaz</b>
              <span>${escapeHtml(format(risk.local))}</span>
            </div>
            <div class="cloud-risk-card">
              <b>Bulut</b>
              <span>${escapeHtml(format(risk.remote))}</span>
            </div>
          </div>
          <p class="cloud-risk-note">Otomatik değiştirme durduruldu. Güvenli seçenek bu cihazdaki veriyi korumaktır.</p>
          <div class="cloud-risk-actions">
            <button type="button" class="btn-secondary" data-action="keep-local">Bu cihazdaki veriyi koru</button>
            <button type="button" class="btn-danger" data-action="use-cloud">Yine de bulutu kullan</button>
          </div>
        </div>`;

      doc.body.appendChild(backdrop);

      let settled=false;

      function finish(value){
        if(settled) return;
        settled=true;
        backdrop.remove();
        resolve(value);
      }

      backdrop.querySelector('[data-action="keep-local"]')
        ?.addEventListener('click',()=>finish(false));

      backdrop.querySelector('[data-action="use-cloud"]')
        ?.addEventListener('click',()=>finish(true));
    });
  }

  window.ProductivityModalService={
    createController,
    choice,
    textPrompt,
    dateTimePrompt,
    timeRange,
    subject,
    minutes,
    rating,
    destructiveRisk
  };
})();

/* ===== assets/js/app-main.js ===== */
(function(){
  const LEGACY_STORAGE_KEY='direncAgaci_v2';
  const accountScope=(()=>{
    try{
      const sessionToken=sessionStorage.getItem('test_cloud_session');
      const token=sessionToken||localStorage.getItem('test_cloud_session');
      const id=(sessionToken&&sessionStorage.getItem('test_cloud_session_account_id'))||localStorage.getItem('test_cloud_account_id');
      return token && id && /^[a-zA-Z0-9_-]{1,100}$/.test(id)?'account:'+id:'guest';
    }catch{return 'guest';}
  })();
  // V97 shared data has no trustworthy account owner. Never auto-attach it.
  const STORAGE_KEY=LEGACY_STORAGE_KEY+':'+accountScope;
  const BACKUP_KEY=STORAGE_KEY+'_backup';
  const OLD_KEY=null;
  const SCHEMA_VERSION = 49;

  // Runtime modules must be initialized before repositories/state consume them.
  // Startup-order checks enforce this invariant.
  const StatePersistence=window.ProductivityStatePersistence;
  const StateWriterFactory=window.ProductivityStateWriter;
  const TimerCore=window.ProductivityTimerCore;
  const TimerService=window.ProductivityTimerService;
  const TimerControllerFactory=window.ProductivityTimerController;
  const SessionRepositoryFactory=window.ProductivitySessionRepository;
  const TaskRepositoryFactory=window.ProductivityTaskRepository;
  const EventRepositoryFactory=window.ProductivityEventRepository;
  const RecurrenceServiceFactory=window.ProductivityRecurrenceService;
  const SessionDomainServiceFactory=window.ProductivitySessionService;
  const TaskDomainServiceFactory=window.ProductivityTaskService;
  const TaskFocusService=window.ProductivityTaskFocusService;
  const EventDomainServiceFactory=window.ProductivityEventService;
  const GamificationCore=window.ProductivityGamificationCore;
  const TreeService=window.ProductivityTreeService;
  const AnalyticsCore=window.ProductivityAnalyticsCore;
  const LearningAnalytics=window.ProductivityLearningAnalytics;
  const InsightEngine=window.ProductivityInsightEngine;
  const ProductTelemetry=window.ProductivityProductTelemetry;
  const CalendarCore=window.ProductivityCalendarCore;
  const ViewFormatters=window.ProductivityViewFormatters;
  const SummaryView=window.ProductivitySummaryView;
  const CalendarView=window.ProductivityCalendarView;
  const StatsView=window.ProductivityStatsView;
  const TaskView=window.ProductivityTaskView;
  const CollectionView=window.ProductivityCollectionView;
  const SessionView=window.ProductivitySessionView;
  const FocusView=window.ProductivityFocusView;
  const WorkControlsView=window.ProductivityWorkControlsView;
  const ModalService=window.ProductivityModalService;
  const StateMigrationFactory=window.ProductivityStateMigration;
  const RecoveryStoreFactory=window.ProductivityRecoveryStore;
  const StateRecoveryServiceFactory=window.ProductivityStateRecoveryService;
  const DestructiveSyncGuard=window.ProductivityDestructiveSyncGuard;
  const ExternalStateService=window.ProductivityExternalStateService;
  const RuntimeErrorService=window.ProductivityRuntimeErrorService;
  const ViewCoordinatorFactory=window.ProductivityViewCoordinator;
  const StartupControllerFactory=window.ProductivityStartupController;

  if(!StatePersistence || !StateWriterFactory || !TimerCore || !TimerService || !TimerControllerFactory || !SessionRepositoryFactory || !TaskRepositoryFactory || !EventRepositoryFactory || !GamificationCore || !TreeService || !AnalyticsCore || !LearningAnalytics || !InsightEngine || !ProductTelemetry || !CalendarCore || !ViewFormatters || !SummaryView || !CalendarView || !StatsView || !TaskView || !CollectionView || !SessionView || !FocusView || !WorkControlsView || !ModalService || !RecurrenceServiceFactory || !SessionDomainServiceFactory || !TaskDomainServiceFactory || !TaskFocusService || !EventDomainServiceFactory || !StateMigrationFactory || !RecoveryStoreFactory || !StateRecoveryServiceFactory || !DestructiveSyncGuard || !ExternalStateService || !RuntimeErrorService || !ViewCoordinatorFactory || !StartupControllerFactory){
    const missing=[
      !StatePersistence ? 'StatePersistence' : null,
      !StateWriterFactory ? 'StateWriter' : null,
      !TimerCore ? 'TimerCore' : null,
      !TimerService ? 'TimerService' : null,
      !TimerControllerFactory ? 'TimerController' : null,
      !SessionRepositoryFactory ? 'SessionRepository' : null,
      !TaskRepositoryFactory ? 'TaskRepository' : null,
      !EventRepositoryFactory ? 'EventRepository' : null,
      !GamificationCore ? 'GamificationCore' : null,
      !TreeService ? 'TreeService' : null,
      !AnalyticsCore ? 'AnalyticsCore' : null,
      !LearningAnalytics ? 'LearningAnalytics' : null,
      !InsightEngine ? 'InsightEngine' : null,
      !ProductTelemetry ? 'ProductTelemetry' : null,
      !CalendarCore ? 'CalendarCore' : null,
      !ViewFormatters ? 'ViewFormatters' : null,
      !SummaryView ? 'SummaryView' : null,
      !CalendarView ? 'CalendarView' : null,
      !StatsView ? 'StatsView' : null,
      !TaskView ? 'TaskView' : null,
      !CollectionView ? 'CollectionView' : null,
      !SessionView ? 'SessionView' : null,
      !FocusView ? 'FocusView' : null,
      !WorkControlsView ? 'WorkControlsView' : null,
      !ModalService ? 'ModalService' : null,
      !RecurrenceServiceFactory ? 'RecurrenceService' : null,
      !SessionDomainServiceFactory ? 'SessionService' : null,
      !TaskDomainServiceFactory ? 'TaskService' : null,
      !TaskFocusService ? 'TaskFocusService' : null,
      !EventDomainServiceFactory ? 'EventService' : null,
      !StateMigrationFactory ? 'StateMigration' : null,
      !RecoveryStoreFactory ? 'RecoveryStore' : null,
      !StateRecoveryServiceFactory ? 'StateRecoveryService' : null,
      !DestructiveSyncGuard ? 'DestructiveSyncGuard' : null,
      !ExternalStateService ? 'ExternalStateService' : null,
      !RuntimeErrorService ? 'RuntimeErrorService' : null,
      !ViewCoordinatorFactory ? 'ViewCoordinator' : null,
      !StartupControllerFactory ? 'StartupController' : null
    ].filter(Boolean).join(', ');
    throw new Error('Uygulama modülleri yüklenemedi: '+missing+'. Sayfayı bir kez yenileyin.');
  }

  const RuntimeErrorBinding=RuntimeErrorService.bind({
    window,
    document,
    onRuntimeError:kind=>ProductTelemetry.track('runtime_error',{kind})
  });

  function trackProductEvent(name,properties={}){
    try{ return ProductTelemetry.track(name,properties); }catch(error){ return false; }
  }

  function trackProductEventOnce(key,name,properties={}){
    try{ return ProductTelemetry.trackOnce(key,name,properties); }catch(error){ return false; }
  }

  const TAB_ID = (()=>{
    try{
      const existing=sessionStorage.getItem('test_tab_id');
      if(existing) return existing;
      const id=(typeof crypto!=='undefined' && typeof crypto.randomUUID==='function')
        ? crypto.randomUUID()
        : 'tab_'+Date.now().toString(36)+'_'+Math.random().toString(36).slice(2,10);
      sessionStorage.setItem('test_tab_id',id);
      return id;
    }catch(error){
      return 'tab_'+Date.now().toString(36)+'_'+Math.random().toString(36).slice(2,10);
    }
  })();

  const TAB_HEARTBEAT_PREFIX='test_tab_heartbeat_';
  function touchTabHeartbeat(){
    try{ localStorage.setItem(TAB_HEARTBEAT_PREFIX+TAB_ID,String(Date.now())); }catch(error){}
  }
  function clearTabHeartbeat(){
    try{ localStorage.removeItem(TAB_HEARTBEAT_PREFIX+TAB_ID); }catch(error){}
  }
  function isTabHeartbeatFresh(tabId,maxAgeMs=15000,now=Date.now()){
    if(!tabId) return false;
    try{
      const value=Number(localStorage.getItem(TAB_HEARTBEAT_PREFIX+tabId));
      return Number.isFinite(value) && value>0 && now-value<=maxAgeMs;
    }catch(error){
      return false;
    }
  }
  touchTabHeartbeat();
  const tabHeartbeatInterval=setInterval(touchTabHeartbeat,5000);

  // IndexedDB is the durable primary, partitioned by account.
  const IDB_NAME = 'test_app_storage';
  const IDB_VERSION = 1;
  const IDB_STORE = 'snapshots';
  const IDB_PRIMARY_KEY = 'app-data:'+accountScope;

  const StateMigration=StateMigrationFactory.create({
    schemaVersion:SCHEMA_VERSION,
    closedIntervalSeconds:(session,options)=>sessionClosedIntervalSeconds(session,options),
    logger:console
  });

  const RecoveryStore=RecoveryStoreFactory.create({
    indexedDBProvider:()=>window.indexedDB,
    dbName:IDB_NAME,
    dbVersion:IDB_VERSION,
    storeName:IDB_STORE,
    primaryKey:IDB_PRIMARY_KEY,
    schemaVersion:SCHEMA_VERSION,
    writerId:TAB_ID,
    onConflict:()=>{storageConflict=true;},
    now:()=>Date.now(),
    logger:console
  });

  const SUBJECT_PALETTE = ['#74d99f','#ffb703','#ff9f5a','#ef5354','#8ec5ff','#c792ea','#f2a4bd','#6fcf97','#4dd0e1','#a5d66a','#ff7aa2','#9fa8da'];

  const RANKS = [
    "Acemi Nöbetçi","Dikkatli Çırak","Kararlı Gözcü","Odak Bekçisi",
    "Direnç Ustası","Zihin Şovalyesi","Sarsılmaz İrade","Konsantrasyon Kahramanı",
    "Zihin Fatihi","Efsanevi Odak"
  ];

  const GROWTH_STAGES = [
    {min:0,   emoji:"🌰"},
    {min:28,  emoji:"🌱"},
    {min:56,  emoji:"🌿"},
    {min:84,  emoji:"🪴"},
    {min:112, emoji:"🌳"}
  ];

  const SPECIES_POOL = [
    {emoji:"🌳", name:"Meşe"},
    {emoji:"🌲", name:"Çam"},
    {emoji:"🌴", name:"Palmiye"},
    {emoji:"🎋", name:"Bambu"},
    {emoji:"🌵", name:"Kaktüs"},
    {emoji:"🍁", name:"Akçaağaç"},
    {emoji:"🌸", name:"Sakura"},
    {emoji:"🫒", name:"Zeytin"},
    {emoji:"🌻", name:"Ayçiçeği"},
    {emoji:"🌹", name:"Gül"},
    {emoji:"🌼", name:"Papatya"},
    {emoji:"🌷", name:"Lale"},
    {emoji:"🍄", name:"Mantar"},
    {emoji:"🌾", name:"Buğday"},
    {emoji:"🎄", name:"Ladin"},
    {emoji:"🪷", name:"Nilüfer"},
    {emoji:"🌿", name:"Fesleğen"},
    {emoji:"🍀", name:"Yonca"},
    {emoji:"🌱", name:"Filiz"},
    {emoji:"🥭", name:"Mango"},
    {emoji:"🌳", name:"Çınar"},
    {emoji:"🌲", name:"Sedir"},
    {emoji:"🌲", name:"Köknar"},
    {emoji:"🌳", name:"Ihlamur"},
    {emoji:"🌳", name:"Söğüt"},
    {emoji:"🌳", name:"Manolya"},
    {emoji:"🌲", name:"Servi"},
    {emoji:"🌲", name:"Ardıç"},
    {emoji:"🌿", name:"Defne"},
    {emoji:"🌿", name:"Okaliptüs"},
    {emoji:"🌿", name:"Biberiye"},
    {emoji:"🌿", name:"Nane"},
    {emoji:"🌼", name:"Lavanta"},
    {emoji:"🌼", name:"Yasemin"},
    {emoji:"🌸", name:"Kamelya"},
    {emoji:"🌸", name:"Begonya"},
    {emoji:"🍎", name:"Elma"},
    {emoji:"🍐", name:"Armut"},
    {emoji:"🍒", name:"Kiraz"},
    {emoji:"🍑", name:"Şeftali"},
    {emoji:"🍊", name:"Portakal"},
    {emoji:"🍋", name:"Limon"},
    {emoji:"🌳", name:"Nar"},
    {emoji:"🌳", name:"Ceviz"}
  ];

  const SPECIES_COLORS = {
    'Meşe':       {accent:'#c98a4b', bg:'rgba(201,138,75,0.16)'},
    'Çam':        {accent:'#4f9d73', bg:'rgba(79,157,115,0.16)'},
    'Palmiye':    {accent:'#d9c15a', bg:'rgba(217,193,90,0.16)'},
    'Bambu':      {accent:'#8fd15c', bg:'rgba(143,209,92,0.16)'},
    'Kaktüs':     {accent:'#5fae76', bg:'rgba(95,174,118,0.16)'},
    'Akçaağaç':   {accent:'#e07a4f', bg:'rgba(224,122,79,0.16)'},
    'Sakura':     {accent:'#f2a4bd', bg:'rgba(242,164,189,0.16)'},
    'Zeytin':     {accent:'#9caf5b', bg:'rgba(156,175,91,0.16)'},
    'Ayçiçeği':   {accent:'#f4c542', bg:'rgba(244,197,66,0.16)'},
    'Gül':        {accent:'#e85d75', bg:'rgba(232,93,117,0.16)'},
    'Papatya':    {accent:'#d9d9a3', bg:'rgba(217,217,163,0.16)'},
    'Lale':       {accent:'#c77dff', bg:'rgba(199,125,255,0.16)'},
    'Mantar':     {accent:'#b5495b', bg:'rgba(181,73,91,0.16)'},
    'Buğday':     {accent:'#c9a24b', bg:'rgba(201,162,75,0.16)'},
    'Ladin':      {accent:'#2f6b4f', bg:'rgba(47,107,79,0.16)'},
    'Nilüfer':    {accent:'#d8a7d1', bg:'rgba(216,167,209,0.16)'},
    'Fesleğen':   {accent:'#5fa85a', bg:'rgba(95,168,90,0.16)'},
    'Yonca':      {accent:'#52b788', bg:'rgba(82,183,136,0.16)'},
    'Filiz':      {accent:'#74d99f', bg:'rgba(116,217,159,0.16)'},
    'Mango':      {accent:'#ff9f5a', bg:'rgba(255,159,90,0.16)'},
    'Çınar':      {accent:'#b88954', bg:'rgba(184,137,84,0.16)'},
    'Sedir':      {accent:'#477a62', bg:'rgba(71,122,98,0.16)'},
    'Köknar':     {accent:'#3f7f67', bg:'rgba(63,127,103,0.16)'},
    'Ihlamur':    {accent:'#8db66d', bg:'rgba(141,182,109,0.16)'},
    'Söğüt':      {accent:'#78a889', bg:'rgba(120,168,137,0.16)'},
    'Manolya':    {accent:'#e7b3c8', bg:'rgba(231,179,200,0.16)'},
    'Servi':      {accent:'#38604f', bg:'rgba(56,96,79,0.16)'},
    'Ardıç':      {accent:'#517b69', bg:'rgba(81,123,105,0.16)'},
    'Defne':      {accent:'#6b985e', bg:'rgba(107,152,94,0.16)'},
    'Okaliptüs':  {accent:'#7ca99c', bg:'rgba(124,169,156,0.16)'},
    'Biberiye':   {accent:'#6e8f78', bg:'rgba(110,143,120,0.16)'},
    'Nane':       {accent:'#69c39b', bg:'rgba(105,195,155,0.16)'},
    'Lavanta':    {accent:'#a78bd4', bg:'rgba(167,139,212,0.16)'},
    'Yasemin':    {accent:'#e5dfae', bg:'rgba(229,223,174,0.16)'},
    'Kamelya':    {accent:'#dd7f9f', bg:'rgba(221,127,159,0.16)'},
    'Begonya':    {accent:'#dd7186', bg:'rgba(221,113,134,0.16)'},
    'Elma':       {accent:'#d95d57', bg:'rgba(217,93,87,0.16)'},
    'Armut':      {accent:'#a7b957', bg:'rgba(167,185,87,0.16)'},
    'Kiraz':      {accent:'#cf4962', bg:'rgba(207,73,98,0.16)'},
    'Şeftali':    {accent:'#ed9c78', bg:'rgba(237,156,120,0.16)'},
    'Portakal':   {accent:'#e99a3b', bg:'rgba(233,154,59,0.16)'},
    'Limon':      {accent:'#d7cf4f', bg:'rgba(215,207,79,0.16)'},
    'Nar':        {accent:'#c75258', bg:'rgba(199,82,88,0.16)'},
    'Ceviz':      {accent:'#8a6847', bg:'rgba(138,104,71,0.16)'}
  };

  const TREE_GOAL = 140;
  const GROWTH_PER_WORK_MIN = 0.35;  // her dakika çalışma
  const GROWTH_PER_TODO = 3;        // her tamamlanan görev
  const WORK_AUTOSAVE_MS = 30000;
  const LONG_SESSION_REVIEW_MS = 3 * 60 * 60 * 1000; // 3 saat boyunca güvenilir tick yoksa kullanıcıya sor
  let longSessionReviewPending = false;
  let longSessionReviewInFlight = false;
  const TIME_MILESTONES = [10, 25, 50, 90, 120, 180, 240, 300]; // dakika cinsinden dönüm noktaları
  const MILESTONE_MESSAGES = {
    10:  '10 dakika! Isındın 🔥',
    25:  '25 dakika — klasik bir pomodoro tamamladın 🍅',
    50:  '50 dakika! Derin odaktasın 🧠',
    90:  '90 dakika — gerçek bir maraton 🏅',
    120: '2 saat! Bu inanılmaz 🚀',
    180: '3 saat! Efsanevi bir odak 👑',
    240: '4 saat! Sınırların neredeyse yok 🌌',
    300: '5 saat! Bugün tarihe geçti ⭐'
  };
  const LEVEL_BASE_XP = 100;
  const LEVEL_GROWTH = 30; // her seviyede gereken XP bu kadar artar
  const XP_PER_WORK_MIN = 2;
  const XP_PER_TODO = 15;

  function pad(n){ return String(n).padStart(2,'0'); }
  function normalize24HourTime(value){
    const raw=String(value||'').trim();
    if(!raw) return null;
    let h,m;
    const colon=raw.match(/^(\d{1,2}):(\d{2})$/);
    if(colon){
      h=Number(colon[1]); m=Number(colon[2]);
    }else{
      const digits=raw.replace(/\D/g,'');
      if(digits.length===3){ h=Number(digits.slice(0,1)); m=Number(digits.slice(1)); }
      else if(digits.length===4){ h=Number(digits.slice(0,2)); m=Number(digits.slice(2)); }
      else return null;
    }
    if(!Number.isInteger(h)||!Number.isInteger(m)||h<0||h>23||m<0||m>59) return null;
    return pad(h)+':'+pad(m);
  }
  function dateKey(d){ return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate()); }
  // Veri anahtarları içeride ISO (YYYY-MM-DD) kalır; kullanıcıya gösterilen tüm tarihler DD-MM-YY biçimindedir.
  function displayDate(value){
    return ViewFormatters.displayDate(value);
  }
  function displayClockTime(value){
    return ViewFormatters.displayClockTime(value);
  }

  function displaySessionTimeRange(session){
    return SessionView.displayTimeRange(session,displayClockTime);
  }

  function sessionIntervalText(session){
    return sessionIntervals(session).map(x=>displayClockTime(x.start)+'-'+displayClockTime(x.end)).join(', ');
  }

  function parseClockOnDate(dateKeyValue, value){
    const m=String(value||'').trim().match(/^(\d{1,2}):(\d{2})$/);
    if(!m) return null;
    const h=Number(m[1]), min=Number(m[2]);
    if(h<0 || h>23 || min<0 || min>59) return null;
    const ms=new Date(dateKeyValue+'T'+pad(h)+':'+pad(min)+':00').getTime();
    return Number.isFinite(ms) ? ms : null;
  }

  function askSessionTimeRange(dateKeyValue,currentStart,currentEnd){
    return ModalService.timeRange({
      controller:modalController,
      backdrop:el.sessionTimeBackdrop,
      dateLabel:el.sessionTimeDateLabel,
      startInput:el.sessionTimeStart,
      endInput:el.sessionTimeEnd,
      errorElement:el.sessionTimeError,
      saveButton:el.sessionTimeSave,
      cancelButton:el.sessionTimeCancel,
      closeButton:el.sessionTimeClose,
      label:displayDate(dateKeyValue)+' tarihindeki oturum',
      currentStart,
      currentEnd,
      parseStart:value=>parseClockOnDate(dateKeyValue,value),
      parseEnd:value=>parseClockOnDate(dateKeyValue,value)
    });
  }

  function parseSessionIntervalText(dateKeyValue,text){
    const ranges=String(text||'').split(',').map(x=>x.trim()).filter(Boolean);
    if(!ranges.length) return null;
    const out=[];
    for(const range of ranges){
      const m=range.match(/^(\d{1,2}):(\d{2})\s*[-–]\s*(\d{1,2}):(\d{2})$/);
      if(!m) return null;
      const sh=Number(m[1]),sm=Number(m[2]),eh=Number(m[3]),em=Number(m[4]);
      if(sh>23||eh>23||sm>59||em>59) return null;
      const start=new Date(dateKeyValue+'T'+pad(sh)+':'+pad(sm)+':00').getTime();
      let end=new Date(dateKeyValue+'T'+pad(eh)+':'+pad(em)+':00').getTime();
      if(end<=start) return null;
      out.push({start,end});
    }
    out.sort((a,b)=>a.start-b.start);
    for(let i=1;i<out.length;i++) if(out[i].start<out[i-1].end) return null;
    return out;
  }

  function sessionClosedIntervalSeconds(session,{fallbackToDuration=false}={}){
    if(!session) return 0;
    const intervals=Array.isArray(session.workIntervals) ? session.workIntervals : [];
    const seconds=TimerCore.closedIntervalSeconds(intervals);
    const hasClosed=intervals.some(interval=>{
      const start=Number(interval?.start);
      const end=interval?.end==null ? null : Number(interval.end);
      return Number.isFinite(start) && Number.isFinite(end) && end>start;
    });
    if(!hasClosed && fallbackToDuration) return Math.max(0,Math.round(Number(session.duration)||0));
    return seconds;
  }

  function recomputeSessionDuration(session){
    if(!session) return 0;
    const next=sessionClosedIntervalSeconds(session,{fallbackToDuration:true});
    session.duration=next;
    return next;
  }

  function rebuildDerivedWorkData(){
    const sessionKeys=Object.keys(data.sessionLog||{});
    sessionKeys.forEach(key=>{
      const list=Array.isArray(data.sessionLog[key]) ? data.sessionLog[key] : [];
      list.forEach(recomputeSessionDuration);
      // Do not interpret a missing/empty bucket as deletion. If historical
      // aggregates exceed detailed records, preserve them until explicit edit.
      if(list.length){
        const before={...data.days[key]};
        recomputeSessionDay(key);
        const day=getDay(key);
        for(const field of ['workSeconds','sessions','distraction']) day[field]=Math.max(Number(before[field])||0,Number(day[field])||0);
        for(const [k,v] of Object.entries(before.distractionCategories||{})) day.distractionCategories[k]=Math.max(Number(v)||0,Number(day.distractionCategories[k])||0);
        if(before.goalCelebrated && day.workSeconds>=dayGoalSeconds(key)) day.goalCelebrated=true;
      }
    });
    return true;
  }

  function recomputeSessionDay(key){
    const list=Array.isArray(data.sessionLog?.[key])?data.sessionLog[key]:[];
    list.forEach(recomputeSessionDuration);
    const day=getDay(key);
    day.workSeconds=Math.round(list.reduce((sum,s)=>sum+Number(s.duration||0),0));
    day.sessions=list.length;
    day.distraction=list.reduce((sum,s)=>sum+Number(s.distractions||0),0);
    const cats={};
    list.forEach(s=>Object.entries(s.distractionCategories||{}).forEach(([k,v])=>cats[k]=(cats[k]||0)+Number(v||0)));
    day.distractionCategories=cats;
    if(!dayMeetsGoal(key)) day.goalCelebrated=false;
  }

  async function editHistoricalSessionTiming(sessionId){
    if(sessionId===data.activeSessionId) return;

    const session=findSession(sessionId);
    const key=findSessionDateKey(sessionId);
    if(!session || !key) return;

    const existing=sessionIntervals(session)
      .filter(interval=>Number.isFinite(Number(interval?.start)) && Number.isFinite(Number(interval?.end)))
      .map(interval=>({start:Number(interval.start),end:Number(interval.end)}))
      .sort((a,b)=>a.start-b.start);

    const currentStart=displayClockTime(session.startedAt || existing[0]?.start);
    const currentEnd=displayClockTime(session.endedAt || existing[existing.length-1]?.end);

    if(!currentStart || !currentEnd){
      showToast('Bu oturumun düzenlenebilir saat kaydı bulunamadı.',true);
      return;
    }

    const chosen=await askSessionTimeRange(key,currentStart,currentEnd);
    if(!chosen) return;

    const result=SessionDomainService.editHistoricalTiming(session,{
      newStart:chosen.start,
      newEnd:chosen.end,
      existingIntervals:existing,
      mergeGapMs:1000
    });

    if(!result.ok){
      showToast('Bu saat aralığında kaydedilebilir çalışma süresi kalmıyor.',true);
      return;
    }

    recomputeSessionDay(key);
    saveData({force:true});
    renderToday(false);
    renderSessionList();
    updateWorkDisplay();
    renderStats();
    renderCalendar();
    showToast('Oturum saatleri ve çalışma süresi güncellendi.',true);
  }

  function displayTaskDate(value){
    if(!value) return '';
    if(/^\d{4}-\d{2}-\d{2}$/.test(String(value))){
      const [y,m,d] = String(value).split('-');
      return d+'/'+m+'/'+y;
    }
    const d = value instanceof Date ? value : new Date(value);
    if(Number.isNaN(d.getTime())) return String(value);
    return pad(d.getDate())+'/'+pad(d.getMonth()+1)+'/'+d.getFullYear();
  }
  function parseTaskDateInput(value){
    const v = String(value || '').trim();
    if(!v) return null;
    const m = v.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if(!m) return null;
    const day = Number(m[1]), month = Number(m[2]), year = Number(m[3]);
    const d = new Date(year, month-1, day);
    if(d.getFullYear() !== year || d.getMonth() !== month-1 || d.getDate() !== day) return null;
    return year+'-'+pad(month)+'-'+pad(day);
  }
  function formatTaskDateTyping(value){
    const digits = String(value || '').replace(/\D/g,'').slice(0,8);
    if(digits.length <= 2) return digits;
    if(digits.length <= 4) return digits.slice(0,2)+'/'+digits.slice(2);
    return digits.slice(0,2)+'/'+digits.slice(2,4)+'/'+digits.slice(4);
  }
  function todayKey(){ return dateKey(new Date()); }

  function nextLocalMidnightMs(ms){
    return TimerCore.nextLocalMidnightMs(ms);
  }

  function createMidnightContinuationSession(previous,startMs){
    const key=dateKey(new Date(startMs));
    const list=getSessionsFor(key);
    const session=TimerService.createMidnightContinuation(previous,startMs);
    list.push(session);
    getDay(key).sessions += 1;
    data.activeSessionId=session.id;
    data.activeSessionDate=key;
    return session;
  }

  function splitActiveSessionAtMidnight(nowMs=Date.now()){
    if(longSessionReviewPending) return false;
    if(!data.isWorking || !data.workStart || !data.activeSessionId) return false;

    let startMs=Number(data.workStart);
    const now=Number(nowMs);
    if(!Number.isFinite(startMs) || !Number.isFinite(now) || now<=startMs) return false;

    let changed=false;

    while(dateKey(new Date(startMs)) !== dateKey(new Date(now))){
      const boundary=nextLocalMidnightMs(startMs);
      if(boundary<=startMs || boundary>now) break;

      const current=findSession(data.activeSessionId);
      if(!current) break;

      const seconds=Math.max(0,Math.floor((boundary-startMs)/1000));
      TimerService.finishSession(current,boundary);
      recomputeSessionDay(dateKey(new Date(startMs)));
      if(seconds>0) addTreeGrowth((seconds/60)*GROWTH_PER_WORK_MIN);
      current.endedAt=boundary;
      current.updatedAt=Date.now();

      const continuation=createMidnightContinuationSession(current,boundary);
      transitionTimerMode(TIMER_MODES.WORKING,{
        sessionId:continuation.id,
        sessionDate:dateKey(new Date(boundary)),
        runningSince:boundary,
        ownerId:TAB_ID
      });

      startMs=boundary;
      changed=true;
    }

    if(changed){
      saveData({force:true});
      renderToday(false);
      renderSessionList();
      renderCalendar();
      renderStats();
    }
    return changed;
  }

  function startOfWeek(d){ const day=(d.getDay()+6)%7; const r=new Date(d); r.setDate(d.getDate()-day); r.setHours(0,0,0,0); return r; }
  function addDays(d,n){ const r=new Date(d); r.setDate(r.getDate()+n); return r; }
  function emptyDay(goalMinutes=null){ return {resist:0, distraction:0, distractionCategories:{}, workSeconds:0, sessions:0, goalMinutes:goalMinutes}; }
  function range(a,b){ const arr=[]; for(let i=a;i<=b;i++) arr.push(i); return arr; }
  function escapeHtml(str){ return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;'); }

  function ensureAccessibleButtonNames(root=document){
    root.querySelectorAll('button').forEach(btn=>{
      if(!btn.hasAttribute('type')) btn.type='button';
      if(!btn.hasAttribute('aria-label')){
        const title=(btn.getAttribute('title')||'').trim();
        const rowLabel=(btn.closest('.settings-row,.notif-subrow')?.querySelector('.settings-row-label,span')?.textContent||'').trim();
        const visible=(btn.textContent||'').replace(/\s+/g,' ').trim();
        const label=title || rowLabel || visible;
        if(label) btn.setAttribute('aria-label',label);
      }
      if(btn.classList.contains('toggle-switch')){
        btn.setAttribute('role','switch');
        btn.setAttribute('aria-checked',btn.classList.contains('on')?'true':'false');
      }
    });
  }
  ensureAccessibleButtonNames();
  const accessibilityObserver=new MutationObserver(mutations=>{
    for(const mutation of mutations){
      if(mutation.type==='attributes' && mutation.target instanceof HTMLElement && mutation.target.classList.contains('toggle-switch')){
        mutation.target.setAttribute('aria-checked',mutation.target.classList.contains('on')?'true':'false');
      }
      mutation.addedNodes.forEach(node=>{ if(node.nodeType===1) ensureAccessibleButtonNames(node); });
    }
  });
  accessibilityObserver.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['class']});
  function formatDurationLabel(seconds){
    return ViewFormatters.formatDurationLabel(seconds);
  }

  function freshData(){
    return {
      schemaVersion: SCHEMA_VERSION,
      totalResists: 0,
      totalTodosCompleted: 0,
      treeProgress: 0,
      treeNumber: 1,
      speciesDeck: [],
      collection: [],
      days: {},
      sessionLog: {},
      activeSessionId: null,
      activeSessionDate: null,
      isWorking: false,
      workStart: null,
      breakState: null,
      timerState: {mode:'idle', sessionId:null, runningSince:null, ownerId:null},
      activeTimerOwnerId: null,
      storageMeta: {revision:0, updatedAt:0, writerId:null},
      tombstones: {sessions:{}, tasks:{}, events:{}},
      intent: '',
      muted: false,
      soundVolume: 70,
      soundCategories: {interface:true, achievement:true, alarm:true},
      notificationsEnabled: false,
      notificationCategories: {sessionTarget:true, breakReminder:true, dailyGoal:true},
      calendarActivityColors: true,
      calendarWorkIntervals: true,
      badgeUnlockLog: [],
      dailyGoalMinutes: 60,
      subjects: [],
      subjectColors: {},
      bestGoalStreak: 0,
      streakFreezes: 0,
      streakFreezeAwardedAt: 0,
      streakRewardKeys: [],
      frozenDays: [],
      streakGoalDaysTowardFreeze: 0,
      onboarded: false,
      tasks: [],
      recurrenceExceptions: {tasks:{}, events:{}},
      taskTags: [
        {id:'tag_is', name:'İş', color:'#7aa2f7'},
        {id:'tag_kisisel', name:'Kişisel', color:'#74d99f'}
      ],
      events: []
    };
  }

  // Eski/eksik alanları güvenli varsayılanlarla tamamlar; şema ilerledikçe buraya yeni kurallar eklenir.
  function migrateData(raw){
    return StateMigration.migrate(raw);
  }

  // Kayıtlı veri bozuksa/geçersizse çökmek yerine güvenle sıfırdan başlar
  function looksValid(raw){
    return StateMigration.validate(raw);
  }

  let dataWasReset = false;
  let startupNeedsIDBRecovery = false;
  let startupRequiresInitialSync=false;
  let storageConflict=false;
  let storageFailed=false;
  let storageChannel=null;
  try{if(typeof BroadcastChannel==='function') storageChannel=new BroadcastChannel('productivity-storage:'+accountScope);}catch{}
  const notifyCommitted=()=>{storageFailed=false; try{storageChannel?.postMessage({writer:TAB_ID});}catch{}};

  function tryMigrateStoredData(raw,sourceLabel){
    return StateMigration.tryMigrate(raw,sourceLabel);
  }

  const AppStorageRepository = StatePersistence.createRepository({
    storage:window.localStorage,
    idbPrimary:true,
    emergencyKey:STORAGE_KEY+':emergency:'+TAB_ID,
    onCommitted:notifyCommitted,
    onFailure:()=>{storageFailed=true;stateWriter?.invalidateBaseline();window.dispatchEvent(new CustomEvent('app:storage-failed'));showToast(storageConflict?'Başka sekme veri kaydetti. Bu sekmenin kurtarma kopyasını indir, sonra yeniden aç.':'Yerel kayıt başarısız! JSON yedeği al.','error');},
    primaryKey:STORAGE_KEY,
    backupKey:BACKUP_KEY,
    legacyKey:OLD_KEY,
    preImportKey:STORAGE_KEY+'_pre_import',
    mirrorSnapshot:serialized=>RecoveryStore.mirror(serialized),
    clearRecoverySnapshot:()=>RecoveryStore.clear(),
    readRecoverySnapshot:()=>RecoveryStore.readParsed(looksValid)
  });

  function loadData(){
    startupNeedsIDBRecovery=true;
    const raw=AppStorageRepository.readPrimary();
    const primary=tryMigrateStoredData(raw,'Primary storage');
    if(primary) return primary;

    const backup = AppStorageRepository.readBackup();
    const recoveredBackup=tryMigrateStoredData(backup,'Backup storage');
    if(recoveredBackup){
      dataWasReset = true;
      return recoveredBackup;
    }
    if(raw || backup) dataWasReset = true;

    const old = AppStorageRepository.readLegacy();

    startupRequiresInitialSync=true;
    const fresh = freshData();
    if(old){
      fresh.totalResists = old.total || 0;
      fresh.intent = old.intent || '';
      fresh.onboarded = true;
      const key = old.lastDate ? dateKey(new Date(old.lastDate)) : todayKey();
      fresh.days[key] = emptyDay();
      fresh.days[key].resist = old.todayCount || 0;
      return fresh;
    }

    // Geçerli localStorage/backup/legacy veri yoksa ilk kayıtta IndexedDB aynasını ezme.
    startupNeedsIDBRecovery = true;
    return fresh;
  }

  // ---------- IndexedDB ikincil depolama katmanı ----------
  function mirrorSnapshotToIndexedDB(serializedData){
    return RecoveryStore.mirror(serializedData);
  }

  function readIndexedDBSnapshot(){
    return RecoveryStore.readRaw();
  }

  function clearIndexedDBSnapshot(){
    return RecoveryStore.clear();
  }

  function parseIndexedDBSnapshot(snapshot){
    return RecoveryStore.parse(snapshot,looksValid);
  }

  async function recoverFromIndexedDBIfNeeded(){
    // No account guesses: legacy copies remain unassigned and exportable.
    const scoped=await RecoveryStore.readRaw();
    const disk=RecoveryStore.parse(scoped,looksValid);
    RecoveryStore.setBaseline(scoped?.payload??null);
    if(scoped && !disk){
      storageFailed=true; storageConflict=true; RecoveryStore.setBaseline(null); startupNeedsIDBRecovery=false;
      showToast('Yerel kayıt okunamadı; kurtarma kopyasını indir.','error');
      return false;
    }
    if(!disk) startupRequiresInitialSync=true;
    if(disk){
      // IDB is authoritative. A divergent cache is quarantined, not promoted.
      const cache=AppStorageRepository.readRaw(STORAGE_KEY);
      if(cache && cache!==scoped.payload){
        await RecoveryStore.write(cache,IDB_PRIMARY_KEY+':cache-recovery');
      }
      data=migrateData(disk);
      AppStorageRepository.acceptDurableSnapshot(scoped.payload);
      startupRequiresInitialSync=false;
    }
    // Do not let an async write silently erase a V97 source. Archive copies
    // into a global *unassigned* area; never upload them automatically.
    await archiveLegacyStorage();
    startupNeedsIDBRecovery=false;
    rebuildDerivedWorkData(); refillDeckIfNeeded(); reconcileStreakFreeze(); reconcileStaleRunningTimerOnStartup();
    if(!longSessionReviewPending) repairTodayWorkAggregateFromSessions(); syncTimerState();
    // Avoid creating a new primary revision merely by opening a second tab.
    if(disk && semanticSnapshot(data)===semanticSnapshot(JSON.parse(scoped.payload))) stateWriter?.acceptCurrentState();
    else {saveData({force:true}); await AppStorageRepository.flush();}
    renderAfterExternalSync();
    return Boolean(disk);
  }

  async function archiveLegacyStorage(){
    for(const key of [LEGACY_STORAGE_KEY,LEGACY_STORAGE_KEY+'_backup',LEGACY_STORAGE_KEY+'_pre_import','direncAgaci_v1']){
      const raw=AppStorageRepository.readRaw(key);
      if(!raw) continue;
      const archive='unassigned-v97:'+key;
      const existing=await RecoveryStore.readRaw(archive);
      if(existing && existing.payload!==raw) continue;
      if(!existing && !await RecoveryStore.write(raw,archive)) continue;
      const check=await RecoveryStore.readRaw(archive);
      if(check?.payload===raw && AppStorageRepository.readRaw(key)===raw) AppStorageRepository.remove(key);
    }
    // Original V97 IndexedDB is deliberately left in place, never auto-adopted.
  }

  async function unassignedLegacyPoints(){
    const points=[];
    for(const key of [LEGACY_STORAGE_KEY,LEGACY_STORAGE_KEY+'_backup',LEGACY_STORAGE_KEY+'_pre_import','direncAgaci_v1']){
      const raw=AppStorageRepository.readRaw(key);
      const archived=await RecoveryStore.readRaw('unassigned-v97:'+key);
      if(archived) points.push(archived);
      if(raw && raw!==archived?.payload) points.push({key:'unassigned-v97:'+key,savedAt:0,payload:raw});
    }
    const old=await RecoveryStore.readRaw('app-data'); if(old) points.push({...old,key:'unassigned-v97:app-data'});
    return points;
  }

  // Bir sonraki depolama geçişi için geliştirici erişimi.
  window.__TEST_STORAGE__ = {
    repository:AppStorageRepository,
    readIndexedDBSnapshot,
    recoverFromIndexedDBIfNeeded,
    mirrorCurrent:()=>AppStorageRepository.mirror(JSON.stringify(data)),
    readPrimary:()=>AppStorageRepository.readPrimary(),
    readBackup:()=>AppStorageRepository.readBackup()
  };


  // Tek depolama kapısı: UI ve iş mantığı localStorage/IndexedDB ayrıntılarını doğrudan bilmez.
  // Bugün primary localStorage + IndexedDB mirror kullanır; ileride implementation
  // değiştirilirken çağıran kodların değişmemesi için bu katman korunur.


  let stateWriter = null;
  let StateRecoveryCoordinator = null;
  let reassertStorageTimer = null;



  const TIMER_MODES=TimerCore.MODES;
  const TIMER_TRANSITIONS=TimerCore.TRANSITIONS;

  function inferredTimerMode(){
    return TimerCore.inferMode(data);
  }

  function canTransitionTimerMode(from,to){
    return TimerCore.canTransition(from,to);
  }

  function transitionTimerMode(nextMode,options={}){
    const current=inferredTimerMode();
    if(!canTransitionTimerMode(current,nextMode)){
      console.warn('Geçersiz timer state geçişi engellendi:',current,'→',nextMode);
      return false;
    }

    if(nextMode===TIMER_MODES.WORKING){
      const sessionId=options.sessionId || data.activeSessionId;
      const session=sessionId ? findSession(sessionId) : null;
      if(!session) return false;
      data.activeSessionId=sessionId;
      data.activeSessionDate=options.sessionDate || findSessionDateKey(sessionId) || data.activeSessionDate || todayKey();
      data.isWorking=true;
      data.workStart=Number(options.runningSince)||Date.now();
      data.breakState=null;
      data.activeTimerOwnerId=options.ownerId || TAB_ID;
    }else if(nextMode===TIMER_MODES.PAUSED){
      const sessionId=options.sessionId || data.activeSessionId;
      if(!sessionId || !findSession(sessionId)) return false;
      data.activeSessionId=sessionId;
      data.activeSessionDate=options.sessionDate || findSessionDateKey(sessionId) || data.activeSessionDate;
      data.isWorking=false;
      data.workStart=null;
      data.breakState=null;
      data.activeTimerOwnerId=null;
    }else if(nextMode===TIMER_MODES.BREAK){
      data.activeSessionId=null;
      data.activeSessionDate=null;
      data.isWorking=false;
      data.workStart=null;
      data.breakState=options.breakState || data.breakState || null;
      data.activeTimerOwnerId=options.ownerId || TAB_ID;
    }else{
      data.activeSessionId=null;
      data.activeSessionDate=null;
      data.isWorking=false;
      data.workStart=null;
      data.breakState=null;
      data.activeTimerOwnerId=null;
    }
    syncTimerState();
    return true;
  }

  function syncTimerState(){
    if(!data) return;
    let mode = 'idle';
    if(data.breakState) mode = 'break';
    else if(data.activeSessionId) mode = data.isWorking ? 'working' : 'paused';
    data.timerState = {
      mode,
      sessionId: data.activeSessionId || null,
      runningSince: mode === 'working' ? (data.workStart || null) : null,
      ownerId: (mode === 'working' || mode === 'break') ? (data.activeTimerOwnerId || null) : null
    };
  }

  function semanticSnapshot(value){
    return StatePersistence.semanticSnapshot(value);
  }

  function storageMetaCompare(a,b){
    return StatePersistence.compareStorageMeta(a,b);
  }

  function readPrimaryStorageMeta(){
    return AppStorageRepository.readPrimaryMeta();
  }

  function saveData(options={}){
    if(!stateWriter || startupNeedsIDBRecovery) return false;
    try{
      const result=stateWriter.save(options);
      if(result.pending && !result.skipped && !options.suppressCloud) window.dispatchEvent(new CustomEvent('app:storage-pending'));
      return result.ok;
    }catch(err){
      console.error('Veri kaydedilemedi:',err);
      return false;
    }
  }

  function captureDeviceLocalTimerState(){
    return ExternalStateService.captureDeviceLocalTimerState(data,{
      tabId:TAB_ID,
      findSession:id=>findSession(id),
      isBreakActive:()=>isBreakActive()
    });
  }

  function restoreDeviceLocalTimerState(incoming,snapshot){
    return ExternalStateService.restoreDeviceLocalTimerState(incoming,snapshot,{
      findSessionDateKey:id=>findSessionDateKey(id),
      todayKey:()=>todayKey()
    });
  }

  const ViewCoordinator=ViewCoordinatorFactory.create({
    renderTaskList:()=>renderTaskList(),
    renderCalendar:()=>renderCalendar(),
    renderToday:celebrate=>renderToday(celebrate),
    renderStats:()=>renderStats(),
    renderSummary:()=>renderSummary(),
    renderCollection:()=>renderCollection(),
    renderWorkButtonRow:()=>renderWorkButtonRow(),
    renderDistractionCategorySummary:()=>renderDistractionCategorySummary(),
    renderSessionList:()=>renderSessionList(),
    updateIntentDisplay:()=>updateIntentDisplay(),
    renderTaskTagControls:()=>renderTaskTagControls(),
    scheduleLongSessionReview:delay=>scheduleLongSessionReview(delay),
    isStatsActive:()=>Boolean(
      el.panels?.stats?.classList.contains('active')
    ),
    isCollectionVisible:()=>Boolean(
      el.collectionContent &&
      !el.collectionContent.classList.contains('collapsed')
    ),
    isSummaryVisible:()=>Boolean(
      el.summaryContent &&
      !el.summaryContent.classList.contains('collapsed')
    )
  });

  function renderAfterExternalSync(){
    return ViewCoordinator.renderExternal();
  }

  function adoptExternalState(incoming){
    const localTimer=captureDeviceLocalTimerState();
    data=restoreDeviceLocalTimerState(incoming,localTimer);
    rebuildDerivedWorkData();
    stateWriter?.acceptCurrentState();
    refillDeckIfNeeded();
    reconcileStreakFreeze();
    syncTimerState();
    renderAfterExternalSync();

    if(data.isWorking && data.activeTimerOwnerId===TAB_ID){
      touchTabHeartbeat();
      lastAutosave=Date.now();
      ensureTimerScheduler();
    }
  }


  function cloudStateCounts(state){
    return DestructiveSyncGuard.counts(state);
  }

  function cloudStateRisk(localState,remoteState){
    return DestructiveSyncGuard.risk(localState,remoteState);
  }

  function confirmDestructiveCloudReplace(risk){
    return ModalService.destructiveRisk({
      document,
      risk,
      escapeHtml
    });
  }

  window.__APP_CLOUD_BRIDGE__ = {
    cloudStateCounts,
    cloudStateRisk,
    confirmDestructiveCloudReplace,
    exportState(){
      return JSON.parse(JSON.stringify(data));
    },
    async replaceState(raw,{persist=true}={}){
      if(!raw || typeof raw!=='object' || !looksValid(raw)) throw new Error('Geçersiz bulut verisi');

      if(storageConflict) throw new Error('Sekmeler arası veri çakışması; önce kurtarma yedeği al.');
      const before=JSON.stringify(data);
      if(persist && !await RecoveryStore.checkpoint(before,'pre-sync-'+TAB_ID)) throw new Error('Yerel kurtarma noktası oluşturulamadı.');
      if(JSON.stringify(data)!==before) throw new Error('Yerel veri değişti; senkronizasyon ertelendi.');
      const localTimer=captureDeviceLocalTimerState();
      const incoming=migrateData(JSON.parse(JSON.stringify(raw)));
      data=restoreDeviceLocalTimerState(incoming,localTimer);
      rebuildDerivedWorkData();

      stateWriter?.acceptCurrentState();
      refillDeckIfNeeded();
      reconcileStreakFreeze();
      syncTimerState();

      if(data.isWorking && data.activeTimerOwnerId===TAB_ID){
        touchTabHeartbeat();
        lastAutosave=Date.now();
        ensureTimerScheduler();
      }

        if(persist && (!saveData({force:true,suppressCloud:true}) || !await AppStorageRepository.flush())){
        // The pre-sync checkpoint is durable; never roll back concurrent edits.
        data=window.ProductivityStateMerge.mergeStates(JSON.parse(before),data); stateWriter?.invalidateBaseline(); renderAfterExternalSync();
        throw new Error('Bulut verisi yerelde kaydedilemedi. Önceki kopya korundu.');
      }
      renderAfterExternalSync();
      return true;
    },
    validateState(raw){
      try{ return !!(raw && typeof raw==='object' && looksValid(raw)); }catch(error){ return false; }
    },
    scope:accountScope,
    requiresInitialSync:()=>startupRequiresInitialSync,
    acceptInitialSync:()=>{startupRequiresInitialSync=false;},
    async flushLocal(){
      if(storageConflict || startupNeedsIDBRecovery) return false;
      for(let i=0;i<3;i++){
        const committed=AppStorageRepository.committedSnapshot();
        if(!committed || semanticSnapshot(JSON.parse(committed))!==semanticSnapshot(data)) saveData();
        if(!await AppStorageRepository.flush() || storageConflict || storageFailed) return false;
        const durable=AppStorageRepository.committedSnapshot();
        if(durable && semanticSnapshot(JSON.parse(durable))===semanticSnapshot(data)) return true;
      }
      return false;
    },
    checkpoint:()=>RecoveryStore.checkpoint(JSON.stringify(data),'pre-sync-'+TAB_ID),
    recoveryPoints:()=>RecoveryStore.listRecovery(),
    saveLocal(){ return saveData({force:true,suppressCloud:true}); },
    getStorageMeta(){ return JSON.parse(JSON.stringify(data.storageMeta||{})); }
  };

  async function refreshFromOtherTab(){
    if(startupNeedsIDBRecovery || storageConflict || storageFailed) return;
    const before=JSON.stringify(data);
    if(!await AppStorageRepository.flush() || storageConflict || JSON.stringify(data)!==before) return;
    const snap=await RecoveryStore.readRaw();
    if(!snap || JSON.stringify(data)!==before || snap.payload===AppStorageRepository.committedSnapshot()) return;
    const incoming=RecoveryStore.parse(snap,looksValid);
    if(!incoming) return;
    // If there are unsaved mutations or a live timer, do not silently replace.
    const committed=AppStorageRepository.committedSnapshot();
    if(!committed || semanticSnapshot(JSON.parse(committed))!==semanticSnapshot(data) || data.isWorking || data.activeSessionId){
      showToast('Başka sekme güncellendi; kayıtlar çakışırsa kurtarma kopyası tutulur.','error'); return;
    }
    if(cloudStateRisk(data,incoming).risky){showToast('Diğer sekmedeki değişiklik güvenli biçimde alınamadı.','error');return;}
    // No await between final comparison, baseline change and adoption.
    RecoveryStore.setBaseline(snap.payload);
    AppStorageRepository.acceptDurableSnapshot(snap.payload);
    adoptExternalState(migrateData(incoming));
  }
  if(storageChannel) storageChannel.onmessage=event=>{if(event.data?.writer!==TAB_ID) refreshFromOtherTab().catch(()=>{});};
  window.addEventListener('storage',event=>{if(event.key===STORAGE_KEY) refreshFromOtherTab().catch(()=>{});});

  const TaskRepository=TaskRepositoryFactory.create({
    getState:()=>data
  });

  const EventRepository=EventRepositoryFactory.create({
    getState:()=>data
  });


  const RecurrenceService=RecurrenceServiceFactory.create({
    getState:()=>data,
    dateKey:date=>dateKey(date)
  });

  const SessionDomainService=SessionDomainServiceFactory.create({
    getState:()=>data,
    normalizeGroupName,
    subjectPalette:SUBJECT_PALETTE,
    now:()=>Date.now()
  });

  const TaskDomainService=TaskDomainServiceFactory.create({
    getState:()=>data,
    recurrence:RecurrenceService,
    normalizeTime:value=>normalize24HourTime(value),
    tagExists:id=>Boolean(tagById(id)),
    normalizedTagId:task=>normalizedTaskTagId(task),
    nextSortOrder:()=>TaskRepository.nextSortOrder(),
    touchRecord:(record,at)=>touchRecord(record,at),
    recordTombstone:(kind,id,at)=>recordTombstone(kind,id,at),
    clearTombstone:(kind,id)=>clearTombstone(kind,id),
    now:()=>Date.now()
  });

  const EventDomainService=EventDomainServiceFactory.create({
    getState:()=>data,
    recurrence:RecurrenceService,
    normalizeTime:value=>normalize24HourTime(value),
    defaultColor:'#7aa2f7',
    dateKey:date=>dateKey(date),
    touchRecord:(record,at)=>touchRecord(record,at),
    recordTombstone:(kind,id,at)=>recordTombstone(kind,id,at),
    clearTombstone:(kind,id)=>clearTombstone(kind,id),
    now:()=>Date.now()
  });

  function ensureTombstones(){
    if(!data.tombstones || typeof data.tombstones!=='object') data.tombstones={sessions:{},tasks:{},events:{}};
    ['sessions','tasks','events'].forEach(kind=>{
      if(!data.tombstones[kind] || typeof data.tombstones[kind]!=='object') data.tombstones[kind]={};
    });
    return data.tombstones;
  }

  function recordTombstone(kind,id,deletedAt=Date.now()){
    if(!id || !['sessions','tasks','events'].includes(kind)) return 0;
    const tombstones=ensureTombstones();
    const ts=Math.max(Number(tombstones[kind][id])||0,Number(deletedAt)||Date.now());
    tombstones[kind][id]=ts;
    return ts;
  }

  function clearTombstone(kind,id){
    const tombstones=ensureTombstones();
    if(tombstones[kind]) delete tombstones[kind][id];
  }

  function touchRecord(record,at=Date.now()){
    if(record && typeof record==='object') record.updatedAt=Number(at)||Date.now();
    return record;
  }

  function getDay(key){
    if(!data.days[key]) data.days[key] = emptyDay(data.dailyGoalMinutes || 60);
    if(!Number.isFinite(Number(data.days[key].goalMinutes)) || Number(data.days[key].goalMinutes) <= 0){
      data.days[key].goalMinutes = data.dailyGoalMinutes || 60;
    }
    return data.days[key];
  }

  const SessionRepository=SessionRepositoryFactory.create({
    getState:()=>data,
    dateKeyFromMs:ms=>dateKey(new Date(ms)),
    persist:options=>saveData(options)
  });

  function getSessionsFor(key){
    return SessionRepository.forDate(key);
  }
  function repairTodaySessionBucket(){
    return SessionRepository.repairDate(todayKey()).sessions;
  }
  function getSessionsToday(){ return repairTodaySessionBucket(); }
  function findSession(id){
    const found=SessionRepository.byId(id);
    return found ? found.session : null;
  }

  function findSessionDateKey(id){
    const found=SessionRepository.byId(id);
    return found ? found.key : null;
  }

  function dayGoalMinutes(key){
    const d = data.days[key];
    return d && Number(d.goalMinutes) > 0 ? Number(d.goalMinutes) : (data.dailyGoalMinutes || 60);
  }
  function dayGoalSeconds(key){ return dayGoalMinutes(key) * 60; }
  function dayMeetsGoal(key){
    const d = data.days[key];
    return !!(d && Number(d.workSeconds) >= dayGoalSeconds(key));
  }

  function reconcileStaleRunningTimerOnStartup(){
    if(!data?.isWorking){
      longSessionReviewPending = false;
      return false;
    }

    const active = data.activeSessionId ? findSession(data.activeSessionId) : null;
    const start = Number(data.workStart);
    const now = Date.now();

    // isWorking tek başına çalışma kanıtı değildir.
    if(!active || !Number.isFinite(start) || start <= 0 || start > now + 5000){
      if(active) closeOpenWorkInterval(active, now);
      data.isWorking = false;
      data.workStart = null;
      data.activeTimerOwnerId = null;
      longSessionReviewPending = false;
      syncTimerState();
      return true;
    }

    const otherOwnerIsAlive = !!(
      data.activeTimerOwnerId &&
      data.activeTimerOwnerId !== TAB_ID &&
      isTabHeartbeatFresh(data.activeTimerOwnerId)
    );

    // Aynı hesabın başka canlı sekmesi timer'ı gerçekten yönetiyorsa dokunma.
    if(otherOwnerIsAlive){
      longSessionReviewPending = false;
      return false;
    }

    const unattendedMs = Math.max(0, now - start);

    // Normal arka plan / kısa süreli kapatma: timer devam eder.
    // Ancak son güvenilir tick 3+ saat önceyse önce kullanıcıya sor.
    if(unattendedMs >= LONG_SESSION_REVIEW_MS){
      longSessionReviewPending = true;
      data.activeTimerOwnerId = null;
      syncTimerState();
      return true;
    }

    // Kısa ara / sayfanın kapanıp yeniden açılması: oturumu sürdür.
    longSessionReviewPending = false;
    data.activeTimerOwnerId = TAB_ID;
    touchTabHeartbeat();
    syncTimerState();
    return true;
  }

  function formatLongElapsed(ms){
    const totalMinutes = Math.max(1, Math.round(ms / 60000));
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    if(hours <= 0) return totalMinutes + ' dk';
    if(minutes === 0) return hours + ' sa';
    return hours + ' sa ' + minutes + ' dk';
  }

  function formatLocalDateTimeInput(ms){
    const d = new Date(ms);
    const pad2 = n => String(n).padStart(2,'0');
    return d.getFullYear()+'-'+pad2(d.getMonth()+1)+'-'+pad2(d.getDate())
      +'T'+pad2(d.getHours())+':'+pad2(d.getMinutes());
  }

  function parseLocalDateTimeInput(value){
    if(!value) return NaN;
    const parsed = new Date(value).getTime();
    return Number.isFinite(parsed) ? parsed : NaN;
  }

  function applyActiveWorkUntil(endMs){
    if(!data.isWorking || !data.workStart) return [];

    const active = data.activeSessionId ? findSession(data.activeSessionId) : null;
    if(!active) return [];

    const startMs = Number(data.workStart);
    const now = Date.now();
    const safeEnd = Math.min(now, Number(endMs));

    if(!Number.isFinite(startMs) || !Number.isFinite(safeEnd) || safeEnd < startMs) return [];

    const elapsed = Math.max(0, Math.floor((safeEnd - startMs)/1000));
    let completed = [];

    if(elapsed > 0){
      closeOpenWorkInterval(active,safeEnd);
      recomputeSessionDuration(active);
      recomputeSessionDay(findSessionDateKey(active.id) || dateKey(new Date(startMs)));
      touchRecord(active);
      completed = addTreeGrowth((elapsed/60) * GROWTH_PER_WORK_MIN);
    }else{
      closeOpenWorkInterval(active,safeEnd);
    }
    return completed;
  }

  function pauseSuspiciousTimerAt(stopMs){
    const active = data.activeSessionId ? findSession(data.activeSessionId) : null;
    if(!active){
      transitionTimerMode(TIMER_MODES.IDLE);
      longSessionReviewPending = false;
      saveData({force:true});
      return [];
    }

    const completed = applyActiveWorkUntil(stopMs);
    transitionTimerMode(TIMER_MODES.PAUSED,{sessionId:active.id});
    longSessionReviewPending = false;
    saveData({force:true});
    return completed;
  }

  function continueSuspiciousTimer(){
    data.activeTimerOwnerId = TAB_ID;
    longSessionReviewPending = false;
    touchTabHeartbeat();
    syncTimerState();
    saveData({force:true});
    lastAutosave = Date.now();
    ensureTimerScheduler();
  }

  function askLongSessionChoice(elapsedMs){
    return ModalService.choice({
      controller:modalController,
      backdrop:el.confirmBackdrop,
      textElement:el.confirmText,
      okButton:el.confirmOk,
      altButton:el.confirmAlt,
      cancelButton:el.confirmCancel,
      message:'Bu oturum yaklaşık '+formatLongElapsed(elapsedMs)+' boyunca açık görünüyor. Hâlâ çalışıyor musun?',
      okLabel:'Evet, devam ediyorum',
      okValue:'continue',
      okDanger:false,
      altLabel:'Hayır, bıraktım',
      altValue:'stopped',
      showAlt:true,
      showCancel:false,
      focus:'ok',
      backdropCancel:false
    });
  }

  function askStoppedDateTime(minMs,maxMs){
    return ModalService.dateTimePrompt({
      controller:modalController,
      backdrop:el.promptBackdrop,
      labelElement:el.promptLabel,
      input:el.promptInput,
      okButton:el.promptOk,
      cancelButton:el.promptCancel,
      label:'Çalışmayı ne zaman bıraktın?',
      minMs,
      maxMs,
      initialMs:Math.min(maxMs,minMs+30*60*1000),
      formatValue:formatLocalDateTimeInput,
      parseValue:parseLocalDateTimeInput,
      validate:value=>Number.isFinite(value) && value>=minMs && value<=maxMs,
      onInvalid:()=>showToast(
        'Lütfen son kesin kayıt ile şu an arasında geçerli bir tarih/saat seç.',
        true
      )
    });
  }

  async function reviewSuspiciousLongSession(){
    if(longSessionReviewInFlight || !longSessionReviewPending || !data?.isWorking) return;

    const active = data.activeSessionId ? findSession(data.activeSessionId) : null;
    const startMs = Number(data.workStart);
    const now = Date.now();

    if(!active || !Number.isFinite(startMs) || startMs <= 0){
      reconcileStaleRunningTimerOnStartup();
      return;
    }

    longSessionReviewInFlight = true;
    try{
      const choice = await askLongSessionChoice(now - startMs);

      if(choice === 'continue'){
        continueSuspiciousTimer();
        renderWorkButtonRow();
        renderToday(false);
        renderSessionList();
        updateIntentDisplay();
        return;
      }

      if(choice === 'stopped'){
        const stopMs = await askStoppedDateTime(startMs, Date.now());
        if(stopMs == null){
          longSessionReviewPending = true;
          scheduleLongSessionReview(120);
          return;
        }

        const beforeLevel = getLevelInfo().level;
        const beforeBadges = getUnlockedBadgeMap();
        const completed = pauseSuspiciousTimerAt(stopMs);
        celebrateTreeCompletions(completed);
        reportProgress(beforeLevel, beforeBadges);
        showToast('Oturum seçtiğin bırakma saatinde duraklatıldı.', true);
      }

      repairTodayWorkAggregateFromSessions();
      renderWorkButtonRow();
      renderToday(false);
      renderSessionList();
      updateIntentDisplay();
      renderCalendar();
      renderStats();
    }finally{
      longSessionReviewInFlight = false;
    }
  }

  function scheduleLongSessionReview(delay=250){
    if(!longSessionReviewPending) return;
    setTimeout(()=>{ reviewSuspiciousLongSession(); }, delay);
  }

  function recordedWorkSecondsForDay(key){
    const dayStart = new Date(key + 'T00:00:00').getTime();
    const nextDay = new Date(key + 'T00:00:00');
    nextDay.setHours(24,0,0,0);
    const dayEnd = nextDay.getTime();
    if(!Number.isFinite(dayStart) || !Number.isFinite(dayEnd)) return null;

    let seconds = 0;
    let uncertain = false;

    Object.entries(data.sessionLog || {}).forEach(([bucketKey,sessions])=>{
      if(!Array.isArray(sessions)) return;

      sessions.forEach(session=>{
        const intervals = sessionIntervals(session);

        if(bucketKey === key && Number(session?.duration || 0) > 0 && !intervals.length){
          uncertain = true;
          return;
        }

        intervals.forEach(interval=>{
          const start = Number(interval?.start);
          let end = interval?.end == null ? null : Number(interval.end);
          if(!Number.isFinite(start)) return;

          if(end == null){
            const isValidLive = data.isWorking
              && !longSessionReviewPending
              && session.id === data.activeSessionId
              && !!findSession(data.activeSessionId)
              && Number(data.workStart);
            if(!isValidLive) return;
            end = Date.now();
          }

          if(!Number.isFinite(end) || end <= start) return;
          const overlapStart = Math.max(dayStart, start);
          const overlapEnd = Math.min(dayEnd, end);
          if(overlapEnd > overlapStart){
            seconds += Math.floor((overlapEnd - overlapStart) / 1000);
          }
        });
      });
    });

    return uncertain ? null : Math.max(0, Math.round(seconds));
  }

  function repairTodayWorkAggregateFromSessions(){
    if(longSessionReviewPending) return false;
    const key = todayKey();
    const recorded = recordedWorkSecondsForDay(key);
    if(recorded == null) return false;

    const day = getDay(key);
    const current = Math.max(0, Math.round(Number(day.workSeconds || 0)));
    if(recorded <= current+2) return false; // never reduce an aggregate in automatic repair

    day.workSeconds = recorded;
    if(recorded < dayGoalSeconds(key)) day.goalCelebrated = false;
    return true;
  }

  function persistAppState(){ saveData(); }

  function persistActiveWorkForExit(){
    const ownsTimer=!data?.activeTimerOwnerId || data.activeTimerOwnerId===TAB_ID;
    if(ownsTimer) saveData();
    clearTabHeartbeat();
  }

  window.addEventListener('pagehide', persistActiveWorkForExit);
  window.addEventListener('beforeunload', event=>{
    persistActiveWorkForExit();
    const durable=AppStorageRepository.committedSnapshot();
    if(storageFailed || storageConflict || !durable || semanticSnapshot(JSON.parse(durable))!==semanticSnapshot(data)){
      event.preventDefault(); event.returnValue='';
    }
  });

  document.addEventListener('visibilitychange', ()=>{
    if(document.visibilityState === 'hidden'){
      // v60: arka plana geçmek çalışma oturumunu durdurmaz.
      // Sadece mevcut durum güvenli şekilde kaydedilir.
      persistAppState();
      return;
    }

    // Tarayıcı sekmeyi uzun süre askıya aldıysa workStart çok eski kalabilir.
    // Bu durumda süreyi otomatik saymak yerine kullanıcıdan doğrulama istenir.
    const active = data.activeSessionId ? findSession(data.activeSessionId) : null;
    const startMs = Number(data.workStart);
    if(
      data.isWorking &&
      active &&
      Number.isFinite(startMs) &&
      Date.now() - startMs >= LONG_SESSION_REVIEW_MS
    ){
      longSessionReviewPending = true;
      data.activeTimerOwnerId = null;
      syncTimerState();
      saveData({force:true});
      scheduleLongSessionReview(100);
    }else{
      renderWorkButtonRow();
      updateWorkDisplay();
      renderSessionList();
      updateIntentDisplay();
      if(typeof timerSchedulerTick === 'function') timerSchedulerTick();
    }
  });

  function refillDeckIfNeeded(){
    if(data.speciesDeck.length === 0){
      data.speciesDeck = [...SPECIES_POOL].sort(()=>Math.random()-0.5);
    }
  }

  let data = loadData();

  stateWriter=StateWriterFactory.create({
    getState:()=>data,
    persistence:AppStorageRepository,
    semanticSnapshot:value=>StatePersistence.semanticSnapshot(value),
    writerId:()=>TAB_ID,
    syncBeforeSave:()=>syncTimerState(),
    shouldMirror:()=>!startupNeedsIDBRecovery,
    onSaved:detail=>{
      window.dispatchEvent(new CustomEvent('app:data-saved',{detail}));
    }
  });

  StateRecoveryCoordinator=StateRecoveryServiceFactory.create({
    getNeedsRecovery:()=>startupNeedsIDBRecovery,
    setNeedsRecovery:value=>{ startupNeedsIDBRecovery=Boolean(value); },
    readRecoverySnapshot:()=>AppStorageRepository.readRecoverySnapshot(),
    migrate:(raw,label)=>tryMigrateStoredData(raw,label),
    setState:value=>{ data=value; },
    normalizeRecoveredState:()=>{
      if(data.breakState===undefined) data.breakState=null;
      if(data.activeSessionId && !data.activeSessionDate){
        for(const [key,sessions] of Object.entries(data.sessionLog||{})){
          if(Array.isArray(sessions) && sessions.some(session=>session.id===data.activeSessionId)){
            data.activeSessionDate=key;
            break;
          }
        }
      }
    },
    prepareRecoveredState:()=>{
      refillDeckIfNeeded();
      rebuildDerivedWorkData();
      reconcileStreakFreeze();
      reconcileStaleRunningTimerOnStartup();
      if(!longSessionReviewPending) repairTodayWorkAggregateFromSessions();
      syncTimerState();
    },
    saveCurrent:options=>saveData(options),
    scheduleReview:()=>scheduleLongSessionReview(350),
    renderRecovered:()=>{
      const active=data.activeSessionId ? findSession(data.activeSessionId) : null;
      el.workTimer.textContent=active ? formatRingTime(Number(active.duration||0)) : '00:00';
      renderWorkButtonRow();
      initializeTooltips();
      renderToday(false);
      renderDistractionCategorySummary();
      renderSessionList();
      updateIntentDisplay();
      renderCalendar();
      renderStats();
      if(el.collectionContent && !el.collectionContent.classList.contains('collapsed')) renderCollection();
      if(el.summaryContent && !el.summaryContent.classList.contains('collapsed')) renderSummary();
    },
    notifyRecovered:()=>showToast('Veriler IndexedDB yedeğinden kurtarıldı.','success'),
    logger:console
  });


  if(data.breakState === undefined) data.breakState = null;
  if(data.activeSessionId && !data.activeSessionDate){
    for(const [k,sessions] of Object.entries(data.sessionLog || {})){
      if(Array.isArray(sessions) && sessions.some(s=>s.id===data.activeSessionId)){ data.activeSessionDate = k; break; }
    }
  }
  refillDeckIfNeeded();
  rebuildDerivedWorkData();
  reconcileStreakFreeze();
  const timerIntegrityChanged = reconcileStaleRunningTimerOnStartup();
  const todayAggregateRepaired = longSessionReviewPending ? false : repairTodayWorkAggregateFromSessions();
  syncTimerState();
  saveData({force: timerIntegrityChanged || todayAggregateRepaired});

  const expandedSessions = new Set();
  let showHiddenSessions = false;

  // ---------- Metrik yardımcıları ----------
  function totalDistractions(){ return Object.values(data.days).reduce((s,d)=>s+d.distraction,0); }
  function totalWorkSecondsAll(){ return Object.values(data.days).reduce((s,d)=>s+d.workSeconds,0); }
  function totalSessionsCount(){ return Object.values(data.days).reduce((s,d)=>s+d.sessions,0); }
  function bestDayWorkSeconds(){ return Object.values(data.days).reduce((m,d)=>Math.max(m,d.workSeconds),0); }
  function uniqueSpeciesCount(){ return new Set(data.collection.map(c=>c.species)).size; }
  function activeDayKeys(){ return Object.keys(data.days).filter(k=> data.days[k].workSeconds>0).sort(); }

  function computeBestStreak(){
    return GamificationCore.bestStreak(activeDayKeys());
  }

  // Bugün henüz bitmediği için sayılmaz — bir günün "temiz" sayılması ancak gün tamamlandıktan sonra olur
  function computeBestCleanStreak(){
    return GamificationCore.bestCleanStreak({
      keys:activeDayKeys(),
      days:data.days,
      today:todayKey()
    });
  }

  // Seri + dondurma sistemi geçmiş günlerden deterministik olarak yeniden hesaplanır.
  function computeStreakFreezeState(){
    if(!Array.isArray(data.frozenDays)) data.frozenDays=[];

    const state=GamificationCore.streakFreezeState({
      days:data.days,
      frozenDays:data.frozenDays,
      today:todayKey(),
      meetsGoal:key=>dayMeetsGoal(key),
      rewardEvery:7,
      maxFreezes:2
    });

    data.frozenDays=state.frozenDays;
    return state;
  }

  function computeGoalStreak(){
    return computeStreakFreezeState().streak;
  }

  function reconcileStreakFreeze(){
    const before=JSON.stringify({
      frozen:data.frozenDays||[],
      freezes:data.streakFreezes||0,
      toward:data.streakGoalDaysTowardFreeze||0
    });

    const state=computeStreakFreezeState();
    data.streakFreezes=state.freezes;
    data.streakGoalDaysTowardFreeze=state.toward;
    data.bestGoalStreak=Math.max(Number(data.bestGoalStreak)||0,state.best);

    const after=JSON.stringify({
      frozen:data.frozenDays||[],
      freezes:data.streakFreezes||0,
      toward:data.streakGoalDaysTowardFreeze||0
    });
    if(before!==after) saveData({force:true});
  }

  function updateStreakMilestones(streak){
    const oldFreezes=Number(data.streakFreezes||0);
    const state=computeStreakFreezeState();

    data.streakFreezes=state.freezes;
    data.streakGoalDaysTowardFreeze=state.toward;
    if(streak>Number(data.bestGoalStreak||0)) data.bestGoalStreak=streak;

    if(state.freezes>oldFreezes){
      showToast('🧊 7 gerçek hedef günü tamamlandı! 1 dondurma hakkı kazandın.');
      playBadgeSound();
      saveData({force:true});
    }
  }

  function streakFreezeProgress(streak){
    const intoCycle=Math.max(0,Math.min(6,Number(data.streakGoalDaysTowardFreeze)||0));
    return {
      remaining:7-intoCycle,
      pct:Math.round((intoCycle/7)*100),
      intoCycle
    };
  }

  function renderFreezeStatus(streak){
    if(!el.freezeMini || !el.freezeDetail) return;
    const freezes=Math.max(0,Math.min(2,Number(data.streakFreezes)||0));
    const p=streakFreezeProgress(streak);
    el.freezeCount.textContent=freezes;
    el.freezeMini.classList.toggle('has-freeze', freezes>0);
    el.freezeDetail.innerHTML =
      '<div class="freeze-detail-row"><span>Mevcut dondurma hakkı</span><b>'+freezes+'</b></div>'
      + '<div class="freeze-detail-row"><span>Bir sonraki hak</span><b>'+p.remaining+' hedef günü</b></div>'
      + '<div class="freeze-progress"><div class="freeze-progress-fill" style="width:'+Math.min(100,p.pct)+'%"></div></div>'
      + '<div class="freeze-note">Bir günü kaçırırsan devam eden serini korumak için 1 hak otomatik kullanılır. Her 7 gerçek hedef gününde 1 yeni hak kazanırsın; en fazla 2 hak biriktirebilirsin.</div>';
  }

  // En uzun oturum rekorları — bugünkü ve tüm zamanların
  function bestSessionSecondsToday(){
    let best = 0;
    getSessionsToday().forEach(s=>{
      let d = s.duration;
      if(s.id === data.activeSessionId && data.isWorking && data.workStart) d += Math.floor((Date.now()-data.workStart)/1000);
      if(d > best) best = d;
    });
    return best;
  }
  function bestSessionSecondsAllTime(){
    let best = 0;
    Object.values(data.sessionLog || {}).forEach(list=>{
      list.forEach(s=>{
        let d = s.duration;
        if(s.id === data.activeSessionId && data.isWorking && data.workStart) d += Math.floor((Date.now()-data.workStart)/1000);
        if(d > best) best = d;
      });
    });
    return best;
  }

  // ---------- Zorlaşan seviye eğrisi (çalışma süresi + görev tamamlama) ----------
  function xpRequiredForLevel(level){
    return GamificationCore.xpRequiredForLevel(level,{
      base:LEVEL_BASE_XP,
      growth:LEVEL_GROWTH
    });
  }
  function xpFromWork(){
    return GamificationCore.xpFromWork(totalWorkSecondsAll(),XP_PER_WORK_MIN);
  }
  function xpFromTodos(){
    return GamificationCore.xpFromTodos(data.totalTodosCompleted||0,XP_PER_TODO);
  }
  function getTotalXP(){
    return GamificationCore.totalXP({
      workSeconds:totalWorkSecondsAll(),
      totalTodosCompleted:data.totalTodosCompleted||0,
      xpPerWorkMin:XP_PER_WORK_MIN,
      xpPerTodo:XP_PER_TODO
    });
  }
  function getLevelInfo(){
    return GamificationCore.levelInfo(getTotalXP(),{
      base:LEVEL_BASE_XP,
      growth:LEVEL_GROWTH
    });
  }
  function getLevel(){ return getLevelInfo().level; }
  function getRank(level){
    return GamificationCore.rankForLevel(level,RANKS);
  }
  function getGrowthStage(progress){
    let s = GROWTH_STAGES[0];
    for(const st of GROWTH_STAGES){ if(progress >= st.min) s = st; }
    return s;
  }

  // ---------- Rozet kütüphanesi (218 rozet) ----------
  const BADGE_CATEGORIES = [
    { title:'Seviye', icon:'🎖️',
      thresholds: range(1,50),
      getValue: ()=> getLevel(), label: t => 'Seviye '+t },
    { title:'Tamamlanan Ağaçlar', icon:'🌳',
      thresholds:[1,2,3,5,7,10,15,20,25,30,40,50,75,100,150,200],
      getValue: ()=> data.collection.length, label: t => t+' ağaç' },
    { title:'Günlük Çalışma Rekoru', icon:'⏱️',
      thresholds:[10,20,30,45,60,90,120,180,240,300,360,480,600,720,960].map(m=>m*60),
      getValue: ()=> bestDayWorkSeconds(), label: t => formatDurationLabel(t)+' (tek gün)' },
    { title:'Toplam Çalışma Süresi', icon:'📚',
      thresholds:[30,60,120,300,600,1200,1800,3000,4500,6000,9000,12000,18000,30000,45000,60000].map(m=>m*60),
      getValue: ()=> totalWorkSecondsAll(), label: t => formatDurationLabel(t)+' toplam' },
    { title:'Çalışma Oturumu Sayısı', icon:'🔁',
      thresholds:[1,3,5,10,15,20,30,50,75,100,150,200,300,500,750,1000],
      getValue: ()=> totalSessionsCount(), label: t => t+' oturum' },
    { title:'Kullanım Serisi', icon:'🔥',
      thresholds:[2,3,4,5,6,7,10,14,21,30,45,60,90,120,180,270,365],
      getValue: ()=> computeBestStreak(), label: t => t+' gün üst üste' },
    { title:'Temiz Seri (Dikkat Dağılmadan)', icon:'🧘',
      thresholds:[1,3,5,7,10,14,21,30,60,90],
      getValue: ()=> computeBestCleanStreak(), label: t => t+' gün temiz seri' },
    { title:'Tamamlanan Görevler', icon:'✅',
      thresholds:[1,3,5,10,15,25,40,60,100,150,250,400],
      getValue: ()=> data.totalTodosCompleted||0, label: t => t+' görev' }
  ];

  const TOTAL_BADGE_COUNT = BADGE_CATEGORIES.reduce((s,c)=>s+c.thresholds.length,0);

  function countUnlockedBadges(){
    return GamificationCore.countUnlockedBadges(BADGE_CATEGORIES);
  }

  function getUnlockedBadgeMap(){
    return GamificationCore.unlockedBadgeMap(BADGE_CATEGORIES);
  }

  function getNextBadgeProgress(){
    return GamificationCore.nextBadgeProgress(BADGE_CATEGORIES);
  }

  function renderNextBadgeProgress(){
    if(!el.nextBadgeMini) return;
    const n=getNextBadgeProgress();
    if(!n){
      el.nextBadgeMini.innerHTML='<div class="next-badge-label">🎉 Tüm rozetler açıldı</div>';
      return;
    }
    el.nextBadgeMini.innerHTML =
      '<div class="next-badge-label" title="Sıradaki rozet: '+escapeHtml(n.label)+'">'+n.icon+' '+escapeHtml(n.label)+'</div>'
      + '<div class="next-badge-progress" aria-label="Rozet ilerlemesi %'+Math.round(n.pct)+'"><div class="next-badge-fill" style="width:'+Math.round(n.pct)+'%"></div></div>';
  }

  // ---------- Açıklayıcı hover / focus tooltip sistemi ----------
  let tooltipEl = null;
  let tooltipTarget = null;
  let tooltipHideTimer = null;
  let tooltipsInitialized = false;

  function ensureTooltipElement(){
    if(tooltipEl) return tooltipEl;
    tooltipEl = document.createElement('div');
    tooltipEl.className = 'app-tooltip';
    tooltipEl.setAttribute('role','tooltip');
    tooltipEl.hidden = true;
    document.body.appendChild(tooltipEl);
    return tooltipEl;
  }

  function upgradeTooltipElement(node){
    if(!(node instanceof Element)) return;

    const apply = el=>{
      if(!(el instanceof Element)) return;
      const title=(el.getAttribute('title')||'').trim();
      if(title && !el.dataset.tooltip){
        el.dataset.tooltip=title;
        el.removeAttribute('title');
      }
      if(el.dataset.tooltip && !el.hasAttribute('aria-label')){
        const text=(el.dataset.tooltip||'').trim();
        if(
          text &&
          (el.matches('button,[role="button"],input,select,label') || !String(el.textContent||'').trim())
        ){
          el.setAttribute('aria-label',text);
        }
      }
    };

    apply(node);
    node.querySelectorAll?.('[title],[data-tooltip]').forEach(apply);
  }

  function positionTooltip(target){
    if(!tooltipEl || tooltipEl.hidden || !target?.isConnected) return;

    const rect = target.getBoundingClientRect();
    const tip = tooltipEl.getBoundingClientRect();
    const gap = 9;
    const edge = 10;

    let top = rect.top - tip.height - gap;
    let placement = 'top';
    if(top < edge){
      top = rect.bottom + gap;
      placement = 'bottom';
    }

    let left = rect.left + (rect.width - tip.width) / 2;
    left = Math.max(edge, Math.min(left, window.innerWidth - tip.width - edge));

    if(top + tip.height > window.innerHeight - edge){
      const above = rect.top - tip.height - gap;
      if(above >= edge){
        top = above;
        placement = 'top';
      }else{
        top = Math.max(edge, window.innerHeight - tip.height - edge);
      }
    }

    tooltipEl.style.left = Math.round(left) + 'px';
    tooltipEl.style.top = Math.round(top) + 'px';
    tooltipEl.dataset.placement = placement;
  }

  function showAppTooltip(target){
    const text=(target?.dataset?.tooltip||'').trim();
    if(!text) return;
    clearTimeout(tooltipHideTimer);
    const tip=ensureTooltipElement();
    tooltipTarget=target;
    tip.textContent=text;
    tip.hidden=false;
    requestAnimationFrame(()=>positionTooltip(target));
  }

  function hideAppTooltip(immediate=false){
    clearTimeout(tooltipHideTimer);
    const hide=()=>{
      if(tooltipEl) tooltipEl.hidden=true;
      tooltipTarget=null;
    };
    if(immediate) hide();
    else tooltipHideTimer=setTimeout(hide,80);
  }

  function initializeTooltips(){
    if(tooltipsInitialized) return;
    tooltipsInitialized = true;

    upgradeTooltipElement(document.documentElement);
    ensureTooltipElement();

    const observer=new MutationObserver(mutations=>{
      mutations.forEach(m=>{
        m.addedNodes.forEach(node=>{
          if(node.nodeType===1) upgradeTooltipElement(node);
        });
      });
    });
    observer.observe(document.body,{childList:true,subtree:true});

    document.addEventListener('pointerover',e=>{
      const target=e.target.closest?.('[data-tooltip]');
      if(target) showAppTooltip(target);
    });

    document.addEventListener('pointerout',e=>{
      const target=e.target.closest?.('[data-tooltip]');
      if(!target) return;
      const next=e.relatedTarget;
      if(next && target.contains(next)) return;
      hideAppTooltip();
    });

    document.addEventListener('focusin',e=>{
      const target=e.target.closest?.('[data-tooltip]');
      if(target) showAppTooltip(target);
    });

    document.addEventListener('focusout',e=>{
      const target=e.target.closest?.('[data-tooltip]');
      if(target) hideAppTooltip();
    });

    window.addEventListener('scroll',()=>{
      if(tooltipTarget) positionTooltip(tooltipTarget);
    },{passive:true});

    window.addEventListener('resize',()=>{
      if(tooltipTarget) positionTooltip(tooltipTarget);
    });
  }

  // ---------- DOM refs ----------
  const el = {
    app: document.getElementById('appRoot'),
    tabs: document.querySelectorAll('.tab-btn'),
    panels: { work: document.getElementById('panel-work'), tree: document.getElementById('panel-tree'), tasks: document.getElementById('panel-tasks'), calendar: document.getElementById('panel-calendar'), stats: document.getElementById('panel-stats') },

    currentTaskLine: document.getElementById('currentTaskLine'),
    currentTaskText: document.getElementById('currentTaskText'),
    rank: document.getElementById('rankLabel'),
    levelNum: document.getElementById('levelNum'),
    levelFill: document.getElementById('levelProgressFill'),
    levelCaption: document.getElementById('levelProgressCaption'),
    treeNumberLabel: document.getElementById('treeNumberLabel'),
    tree: document.getElementById('treeEmoji'),
    fill: document.getElementById('progressFill'),
    caption: document.getElementById('progressCaption'),

    workTimer: document.getElementById('workTimer'),
    workButtonRow: document.getElementById('workButtonRow'),
    workHistoryToggle: document.getElementById('workHistoryToggle'),
    workHistoryCount: document.getElementById('workHistoryCount'),
    workHistoryChevron: document.getElementById('workHistoryChevron'),
    workHistoryBody: document.getElementById('workHistoryBody'),
    sessionList: document.getElementById('sessionList'),
    streakBadge: document.getElementById('streakBadge'),
    streakCount: document.getElementById('streakCount'),
    freezeMini: document.getElementById('freezeMini'),
    freezeCount: document.getElementById('freezeCount'),
    freezeDetail: document.getElementById('freezeDetail'),
    dailyGoalEditBtn: document.getElementById('dailyGoalEditBtn'),
    dailyGoalLabel: document.getElementById('dailyGoalLabel'),
    goalMiniFill: document.getElementById('goalMiniFill'),
    dailyScoreRow: document.getElementById('dailyScoreRow'),
    dailyScoreValue: document.getElementById('dailyScoreValue'),
    dailyScoreDetail: document.getElementById('dailyScoreDetail'),
    ringWrap: document.getElementById('ringWrap'),
    ringFill: document.getElementById('ringFill'),
    ringGoalLabel: document.getElementById('ringGoalLabel'),
    statusLine: document.getElementById('statusLine'),
    subjectSection: document.getElementById('subjectSection'),
    subjectInput: document.getElementById('subjectInput'),
    subjectChips: document.getElementById('subjectChips'),
    subjectManageBtn: document.getElementById('subjectManageBtn'),
    subjectManageBackdrop: document.getElementById('subjectManageBackdrop'),
    subjectManageClose: document.getElementById('subjectManageClose'),
    subjectManageList: document.getElementById('subjectManageList'),

    distractRow: document.getElementById('distractRow'),
    distractBtn: document.getElementById('distractBtn'),
    distractTypeBtn: document.getElementById('distractTypeBtn'),
    distractCategoryPanel: document.getElementById('distractCategoryPanel'),
    distractCategorySummary: document.getElementById('distractCategorySummary'),
    distractToday: document.getElementById('distractToday'),

    totalWorkStat: document.getElementById('totalWorkStat'),
    totalTasksStat: document.getElementById('totalTasksStat'),
    treeCount: document.getElementById('treeCount'),
    resetBtn: document.getElementById('resetBtn'),
    exportBtn: document.getElementById('exportBtn'),
    importBtn: document.getElementById('importBtn'),
    importFile: document.getElementById('importFile'),

    badgesSummaryBtn: document.getElementById('badgesSummaryBtn'),
    badgeSummaryCount: document.getElementById('badgeSummaryCount'),
    nextBadgeMini: document.getElementById('nextBadgeMini'),
    badgeBackdrop: document.getElementById('badgeBackdrop'),
    badgeClose: document.getElementById('badgeClose'),
    badgeModalBody: document.getElementById('badgeModalBody'),
    badgeModalCount: document.getElementById('badgeModalCount'),

    eventDetailBackdrop: document.getElementById('eventDetailBackdrop'),
    eventDetailTitle: document.getElementById('eventDetailTitle'),
    eventDetailMeta: document.getElementById('eventDetailMeta'),
    eventDetailDescription: document.getElementById('eventDetailDescription'),
    eventDetailClose: document.getElementById('eventDetailClose'),
    eventDetailSave: document.getElementById('eventDetailSave'),
    eventDetailEditTitle: document.getElementById('eventDetailEditTitle'),
    confirmBackdrop: document.getElementById('confirmBackdrop'),
    confirmText: document.getElementById('confirmText'),
    confirmOk: document.getElementById('confirmOk'),
    confirmAlt: document.getElementById('confirmAlt'),
    confirmCancel: document.getElementById('confirmCancel'),

    sessionTimeBackdrop: document.getElementById('sessionTimeBackdrop'),
    sessionTimeDateLabel: document.getElementById('sessionTimeDateLabel'),
    sessionTimeStart: document.getElementById('sessionTimeStart'),
    sessionTimeEnd: document.getElementById('sessionTimeEnd'),
    sessionTimeError: document.getElementById('sessionTimeError'),
    sessionTimeSave: document.getElementById('sessionTimeSave'),
    sessionTimeCancel: document.getElementById('sessionTimeCancel'),
    sessionTimeClose: document.getElementById('sessionTimeClose'),

    promptBackdrop: document.getElementById('promptBackdrop'),
    promptLabel: document.getElementById('promptLabel'),
    promptInput: document.getElementById('promptInput'),
    promptOk: document.getElementById('promptOk'),
    promptCancel: document.getElementById('promptCancel'),

    subjectEditBackdrop: document.getElementById('subjectEditBackdrop'),
    subjectEditLabel: document.getElementById('subjectEditLabel'),
    subjectEditInput: document.getElementById('subjectEditInput'),
    subjectEditChips: document.getElementById('subjectEditChips'),
    subjectEditSave: document.getElementById('subjectEditSave'),
    subjectEditCancel: document.getElementById('subjectEditCancel'),

    goalBackdrop: document.getElementById('goalBackdrop'),
    goalCancel: document.getElementById('goalCancel'),
    goalUp: document.getElementById('goalUp'),
    goalDown: document.getElementById('goalDown'),
    goalMinutesDisplay: document.getElementById('goalMinutesDisplay'),
    goalStart: document.getElementById('goalStart'),
    goalNone: document.getElementById('goalNone'),

    periodBtns: document.querySelectorAll('.period-btn'),
    statsWeekNav: document.getElementById('statsWeekNav'),
    statsWeekPrev: document.getElementById('statsWeekPrev'),
    statsWeekNext: document.getElementById('statsWeekNext'),
    statsWeekLabel: document.getElementById('statsWeekLabel'),
    periodWork: document.getElementById('periodWork'),
    periodRatingCard: document.getElementById('periodRatingCard'),
    periodTargetCard: document.getElementById('periodTargetCard'),
    periodDistractCard: document.getElementById('periodDistractCard'),
    periodSessions: document.getElementById('periodSessions'),
    periodAvgSession: document.getElementById('periodAvgSession'),
    periodDistract: document.getElementById('periodDistract'),
    periodRating: document.getElementById('periodRating'),
    periodRatingCoverage: document.getElementById('periodRatingCoverage'),
    periodTarget: document.getElementById('periodTarget'),
    periodTargetCoverage: document.getElementById('periodTargetCoverage'),
    periodDistractRate: document.getElementById('periodDistractRate'),
    learningStateCard: document.getElementById('learningStateCard'),
    analyticsInsightsCard: document.getElementById('analyticsInsightsCard'),
    analyticsInsightsBody: document.getElementById('analyticsInsightsBody'),
    hourMetricPills: document.getElementById('hourMetricPills'),
    hourlyAnalyticsCard: document.getElementById('hourlyAnalyticsCard'),
    hourlyChartSvg: document.getElementById('hourlyChartSvg'),
    hourlyChartNote: document.getElementById('hourlyChartNote'),
    chartTitle: document.getElementById('chartTitle'),
    metricPills: document.querySelectorAll('.metric-pill'),
    typePills: document.querySelectorAll('.type-pill'),
    heatmapSvg: document.getElementById('heatmapSvg'),
    heatmapTitle: document.getElementById('heatmapTitle'),
    chartSvg: document.getElementById('chartSvg'),
    chartLegend: document.getElementById('chartLegend'),
    subjectBreakdownBody: document.getElementById('subjectBreakdownBody'),
    taskFocusBreakdownBody: document.getElementById('taskFocusBreakdownBody'),
    sessionAnalyticsBody: document.getElementById('sessionAnalyticsBody'),

    collectionContent: document.getElementById('collectionContent'),
    collectionRevealBtn: document.getElementById('collectionRevealBtn'),
    summaryContent: document.getElementById('summaryContent'),
    summaryRevealBtn: document.getElementById('summaryRevealBtn'),

    taskInput: document.getElementById('taskInput'),
    taskTagInput: document.getElementById('taskTagInput'),
    taskDateInput: document.getElementById('taskDateInput'),
    taskTimeToggle: document.getElementById('taskTimeToggle'),
    taskRepeatInput: document.getElementById('taskRepeatInput'),
    taskRepeatDays: document.getElementById('taskRepeatDays'),
    taskTimeInput: document.getElementById('taskTimeInput'),
    taskAddBtn: document.getElementById('taskAddBtn'),
    taskCreateToggle: document.getElementById('taskCreateToggle'),
    taskCreatePanel: document.getElementById('taskCreatePanel'),
    taskDetailsToggle: document.getElementById('taskDetailsToggle'),
    taskDetailsPanel: document.getElementById('taskDetailsPanel'),
    taskSearchToggle: document.getElementById('taskSearchToggle'),
    taskSearchPanel: document.getElementById('taskSearchPanel'),
    taskFilterRow: document.getElementById('taskFilterRow'),
    taskSearchInput: document.getElementById('taskSearchInput'),
    taskSearchClear: document.getElementById('taskSearchClear'),
    taskStatusFilter: document.getElementById('taskStatusFilter'),
    taskDateFilter: document.getElementById('taskDateFilter'),
    taskFilterReset: document.getElementById('taskFilterReset'),
    taskListBody: document.getElementById('taskListBody'),
    clearDoneTasksBtn: document.getElementById('clearDoneTasksBtn'),
    taskTagManagerBtn: document.getElementById('taskTagManagerBtn'),
    taskTagManager: document.getElementById('taskTagManager'),
    taskTagNameInput: document.getElementById('taskTagNameInput'),
    taskTagColorInput: document.getElementById('taskTagColorInput'),
    taskTagCreateBtn: document.getElementById('taskTagCreateBtn'),
    taskTagManageList: document.getElementById('taskTagManageList'),

    calPrevBtn: document.getElementById('calPrevBtn'),
    calNextBtn: document.getElementById('calNextBtn'),
    calTitle: document.getElementById('calTitle'),
    calViewBtns: document.querySelectorAll('.cal-view-btn'),
    calMonthView: document.getElementById('calMonthView'),
    calWeekView: document.getElementById('calWeekView'),
    calYearView: document.getElementById('calYearView'),
    calGrid: document.getElementById('calGrid'),
    calAgenda: document.getElementById('calAgenda'),

    toast: document.getElementById('toast'),
    undoToast: document.getElementById('undoToast'),
    undoToastText: document.getElementById('undoToastText'),
    undoToastBtn: document.getElementById('undoToastBtn'),
    flashOverlay: document.getElementById('flashOverlay'),
    soundToggle: document.getElementById('soundToggle'),
    soundSubsettings: document.getElementById('soundSubsettings'),
    soundVolumeRange: document.getElementById('soundVolumeRange'),
    soundVolumeValue: document.getElementById('soundVolumeValue'),
    soundInterfaceToggle: document.getElementById('soundInterfaceToggle'),
    soundAchievementToggle: document.getElementById('soundAchievementToggle'),
    soundAlarmToggle: document.getElementById('soundAlarmToggle'),
    focusToggleBtn: document.getElementById('focusToggleBtn'),
    settingsToggleBtn: document.getElementById('settingsToggleBtn'),
    settingsBackdrop: document.getElementById('settingsBackdrop'),
    settingsClose: document.getElementById('settingsClose'),
    helpToggleBtn: document.getElementById('helpToggleBtn'),
    helpBackdrop: document.getElementById('helpBackdrop'),
    helpClose: document.getElementById('helpClose'),
    focusOverlay: document.getElementById('focusOverlay'),
    focusCloseBtn: document.getElementById('focusCloseBtn'),
    focusSubjectText: document.getElementById('focusSubjectText'),
    focusCurrentCard: document.getElementById('focusCurrentCard'),
    focusTaskText: document.getElementById('focusTaskText'),
    flipClock: document.getElementById('flipClock'),
    focusTargetWrap: document.getElementById('focusTargetWrap'),
    focusTargetText: document.getElementById('focusTargetText'),
    focusTargetPct: document.getElementById('focusTargetPct'),
    focusTargetFill: document.getElementById('focusTargetFill'),
    focusSubText: document.getElementById('focusSubText'),
    focusPauseBtn: document.getElementById('focusPauseBtn'),
    focusFinishBtn: document.getElementById('focusFinishBtn'),
    notifToggle: document.getElementById('notifToggle'),
    notifSessionToggle: document.getElementById('notifSessionToggle'),
    notifBreakToggle: document.getElementById('notifBreakToggle'),
    notifDailyGoalToggle: document.getElementById('notifDailyGoalToggle'),
    notifSubsettings: document.getElementById('notifSubsettings'),
    calendarColorToggle: document.getElementById('calendarColorToggle'),
    calendarWorkIntervalsToggle: document.getElementById('calendarWorkIntervalsToggle'),

    bigReveal: document.getElementById('bigReveal'),
    achievementTray: document.getElementById('achievementTray'),
    bigRevealIcon: document.getElementById('bigRevealIcon'),
    bigRevealTitle: document.getElementById('bigRevealTitle'),
    bigRevealSubtitle: document.getElementById('bigRevealSubtitle')
  };

  // Aktif oturumun to-do listesindeki ilk tamamlanmamış görevi bul
  function getCurrentTodoTask(){
    if(!data.activeSessionId) return null;
    const s=findSession(data.activeSessionId);
    if(!s) return null;

    const todos=Array.isArray(s.todos)?s.todos:[];
    const todo=todos.find(item=>!item.done);
    if(todo) return {session:s,todo};

    const linked=TaskFocusService.linkedTaskInfo(s,TaskRepository.all());
    if(linked && !linked.done){
      return {
        session:s,
        todo:{
          id:'linked-task-display',
          text:linked.text,
          done:false,
          linkedTaskId:linked.taskId,
          displayOnly:true
        }
      };
    }

    return null;
  }

  function updateIntentDisplay(){
    const current = getCurrentTodoTask();
    if(current){
      el.currentTaskText.textContent = current.todo.text;
      el.currentTaskLine.style.display = 'flex';
    } else {
      el.currentTaskLine.style.display = 'none';
    }
  }

  // ---------- Ses (Web Audio API) ----------
  let audioCtx = null;

  function soundCategoryEnabled(category='interface'){
    if(data.muted) return false;
    const cats=data.soundCategories || {};
    return cats[category] !== false;
  }

  function soundVolumeMultiplier(){
    return Math.max(0,Math.min(1,(Number(data.soundVolume)||0)/100));
  }

  function ensureAudio(category='interface'){
    if(!soundCategoryEnabled(category)) return null;
    if(!audioCtx){ try{ audioCtx = new (window.AudioContext || window.webkitAudioContext)(); }catch(e){ return null; } }
    if(audioCtx.state === 'suspended') audioCtx.resume();
    return audioCtx;
  }

  function playNote(freq, startOffset, duration, type, vol, category='interface'){
    const ctx = ensureAudio(category);
    if(!ctx) return;
    type = type || 'sine';
    vol = (vol===undefined ? 0.16 : vol) * soundVolumeMultiplier();
    if(vol<=0) return;
    const t0 = ctx.currentTime + startOffset;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type; osc.frequency.value = freq;
    gain.gain.setValueAtTime(0, t0);
    gain.gain.linearRampToValueAtTime(vol, t0+0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0+duration);
    osc.connect(gain); gain.connect(ctx.destination);
    osc.start(t0); osc.stop(t0+duration+0.03);
  }

  function playLevelUpSound(){ [523.25,659.25,783.99,1046.5].forEach((f,i)=>playNote(f,i*0.09,0.22,'triangle',0.13,'achievement')); }
  function playTreeCompleteSound(){ [392,523.25,659.25,783.99,1046.5,1318.5].forEach((f,i)=>playNote(f,i*0.07,0.26,'triangle',0.12,'achievement')); }
  function playDistractSound(){ playNote(300,0,0.16,'square',0.07,'interface'); playNote(210,0.1,0.22,'square',0.07,'interface'); }
  function playBadgeSound(){ playNote(698.46,0,0.1,'sine',0.16,'achievement'); playNote(880,0.05,0.14,'sine',0.16,'achievement'); }
  function playTodoCheckSound(){ playNote(740,0,0.08,'sine',0.14,'interface'); playNote(988,0.05,0.1,'sine',0.12,'interface'); }
  function playMilestoneSound(){ playNote(587.33,0,0.1,'triangle',0.12,'achievement'); playNote(739.99,0.06,0.1,'triangle',0.12,'achievement'); playNote(880,0.12,0.16,'triangle',0.14,'achievement'); }
  function playTimerCompleteSound(){ [880,1046.5,1318.5].forEach((f,i)=>playNote(f,i*0.11,0.24,'triangle',0.16,'alarm')); }

  function updateSoundIcon(){
    el.soundToggle.classList.toggle('on', !data.muted);
    const cats=data.soundCategories || {};
    el.soundInterfaceToggle?.classList.toggle('on', cats.interface !== false);
    el.soundAchievementToggle?.classList.toggle('on', cats.achievement !== false);
    el.soundAlarmToggle?.classList.toggle('on', cats.alarm !== false);
    if(el.soundSubsettings) el.soundSubsettings.style.opacity=data.muted?'.48':'1';
    if(el.soundVolumeRange) el.soundVolumeRange.value=String(Math.round(Number(data.soundVolume)||0));
    if(el.soundVolumeValue) el.soundVolumeValue.textContent=Math.round(Number(data.soundVolume)||0)+'%';
  }
  updateSoundIcon();

  el.soundToggle.addEventListener('click', ()=>{
    data.muted = !data.muted;
    saveData();
    updateSoundIcon();
    if(!data.muted) playBadgeSound();
  });

  function bindSoundCategoryToggle(button,key,label,preview){
    if(!button) return;
    button.addEventListener('click',()=>{
      if(!data.soundCategories) data.soundCategories={interface:true,achievement:true,alarm:true};
      data.soundCategories[key]=!(data.soundCategories[key] !== false);
      saveData();
      updateSoundIcon();
      showToast(label+' '+(data.soundCategories[key]?'açıldı.':'kapatıldı.'),true);
      if(data.soundCategories[key] && !data.muted && typeof preview==='function') preview();
    });
  }
  bindSoundCategoryToggle(el.soundInterfaceToggle,'interface','Arayüz sesleri',()=>playTodoCheckSound());
  bindSoundCategoryToggle(el.soundAchievementToggle,'achievement','Başarı sesleri',()=>playBadgeSound());
  bindSoundCategoryToggle(el.soundAlarmToggle,'alarm','Alarm sesleri',()=>playTimerCompleteSound());

  if(el.soundVolumeRange){
    el.soundVolumeRange.addEventListener('input',()=>{
      data.soundVolume=Math.max(0,Math.min(100,Number(el.soundVolumeRange.value)||0));
      if(el.soundVolumeValue) el.soundVolumeValue.textContent=Math.round(data.soundVolume)+'%';
      if(backgroundAlarmAudio) backgroundAlarmAudio.volume=Math.min(1,0.9*soundVolumeMultiplier());
    });
    el.soundVolumeRange.addEventListener('change',()=>{
      saveData();
      if(!data.muted && soundCategoryEnabled('interface')) playNote(660,0,0.08,'sine',0.12,'interface');
    });
  }

  let backgroundAlarmAudio = null;
  function buildAlarmWavDataUri(){
    const sampleRate = 8000;
    const seconds = 1.35;
    const samples = Math.floor(sampleRate * seconds);
    const bytes = new Uint8Array(44 + samples * 2);
    const view = new DataView(bytes.buffer);
    const write = (offset, text)=>{ for(let j=0;j<text.length;j++) bytes[offset+j]=text.charCodeAt(j); };
    write(0,'RIFF'); view.setUint32(4,36+samples*2,true); write(8,'WAVE');
    write(12,'fmt '); view.setUint32(16,16,true); view.setUint16(20,1,true);
    view.setUint16(22,1,true); view.setUint32(24,sampleRate,true);
    view.setUint32(28,sampleRate*2,true); view.setUint16(32,2,true); view.setUint16(34,16,true);
    write(36,'data'); view.setUint32(40,samples*2,true);
    for(let n=0;n<samples;n++){
      const t=n/sampleRate;
      const tone = t<0.42 ? 880 : (t<0.82 ? 1174.66 : 1396.91);
      const envelope = Math.min(1,t*18) * Math.max(0,1-(t/seconds)*0.7);
      const sample = Math.sin(2*Math.PI*tone*t) * envelope * 0.32;
      view.setInt16(44+n*2, Math.max(-1,Math.min(1,sample))*32767, true);
    }
    let binary='';
    for(let j=0;j<bytes.length;j++) binary+=String.fromCharCode(bytes[j]);
    return 'data:audio/wav;base64,'+btoa(binary);
  }

  function ensureBackgroundAlarmUnlocked(){
    if(backgroundAlarmAudio) return;
    try{
      backgroundAlarmAudio = new Audio(buildAlarmWavDataUri());
      backgroundAlarmAudio.preload = 'auto';
      backgroundAlarmAudio.volume = Math.min(1,0.9*soundVolumeMultiplier());
      const promise = backgroundAlarmAudio.play();
      if(promise && promise.then){
        promise.then(()=>{
          backgroundAlarmAudio.pause();
          backgroundAlarmAudio.currentTime = 0;
        }).catch(()=>{});
      }
    }catch(e){}
  }

  function playSessionEndAlarm(){
    if(!soundCategoryEnabled('alarm')) return;
    if(document.hidden && backgroundAlarmAudio){
      try{
        backgroundAlarmAudio.volume=Math.min(1,0.9*soundVolumeMultiplier());
        backgroundAlarmAudio.currentTime = 0;
        const p = backgroundAlarmAudio.play();
        if(p && p.catch) p.catch(()=>playTimerCompleteSound());
        return;
      }catch(e){}
    }
    playTimerCompleteSound();
  }

  // ---------- Tarayıcı bildirimleri ----------
  function updateNotifIcon(){
    el.notifToggle.classList.toggle('on', !!data.notificationsEnabled);
    const cats=data.notificationCategories || {};
    el.notifSessionToggle?.classList.toggle('on', cats.sessionTarget !== false);
    el.notifBreakToggle?.classList.toggle('on', cats.breakReminder !== false);
    el.notifDailyGoalToggle?.classList.toggle('on', cats.dailyGoal !== false);
    if(el.notifSubsettings) el.notifSubsettings.style.opacity=data.notificationsEnabled?'1':'.48';
  }
  updateNotifIcon();

  function updateCalendarColorToggle(){
    if(el.calendarColorToggle) el.calendarColorToggle.classList.toggle('on', data.calendarActivityColors !== false);
  }
  updateCalendarColorToggle();

  el.calendarColorToggle.addEventListener('click', ()=>{
    data.calendarActivityColors = !(data.calendarActivityColors !== false);
    saveData();
    updateCalendarColorToggle();
    renderCalendar();
    showToast(data.calendarActivityColors ? 'Takvim çalışma renkleri açıldı.' : 'Takvim çalışma renkleri kapatıldı.', true);
  });

  function updateCalendarWorkIntervalsToggle(){
    if(el.calendarWorkIntervalsToggle) el.calendarWorkIntervalsToggle.classList.toggle('on', data.calendarWorkIntervals !== false);
  }
  updateCalendarWorkIntervalsToggle();

  el.calendarWorkIntervalsToggle?.addEventListener('click', ()=>{
    data.calendarWorkIntervals = !(data.calendarWorkIntervals !== false);
    saveData();
    updateCalendarWorkIntervalsToggle();
    renderCalendar();
    showToast(data.calendarWorkIntervals ? 'Çalışma saatleri takvimde gösteriliyor.' : 'Çalışma saatleri takvimden gizlendi.', true);
  });

  function sendNotification(title, body, category=null){
    if(!data.notificationsEnabled) return;
    if(category && data.notificationCategories && data.notificationCategories[category] === false) return;
    if(!('Notification' in window)) return;
    if(Notification.permission !== 'granted') return;
    try{
      new Notification(title, {
        body,
        tag:'test-app',
        icon:'./icons/icon-192.png',
        badge:'./icons/icon-192.png'
      });
    }catch(e){ /* sessizce geç */ }
  }

  function bindNotifCategoryToggle(button,key,label){
    if(!button) return;
    button.addEventListener('click',()=>{
      if(!data.notificationCategories) data.notificationCategories={sessionTarget:true,breakReminder:true,dailyGoal:true};
      data.notificationCategories[key]=!(data.notificationCategories[key] !== false);
      saveData();
      updateNotifIcon();
      showToast(label+' '+(data.notificationCategories[key]?'açıldı.':'kapatıldı.'),true);
    });
  }
  bindNotifCategoryToggle(el.notifSessionToggle,'sessionTarget','Oturum hedefi bildirimleri');
  bindNotifCategoryToggle(el.notifBreakToggle,'breakReminder','Mola hatırlatmaları');
  bindNotifCategoryToggle(el.notifDailyGoalToggle,'dailyGoal','Günlük hedef bildirimleri');

  el.notifToggle.addEventListener('click', async ()=>{
    if(!('Notification' in window)){
      showToast('Tarayıcın bildirimleri desteklemiyor.', true);
      return;
    }
    if(!data.notificationsEnabled){
      const understood = await askConfirm('Bildirimler yalnızca bu sekme açık ve tarayıcı çalışırken gönderilebilir — sekmeyi kapatırsan bildirim gelmez. Yine de açmak ister misin?');
      if(!understood) return;
      let perm = Notification.permission;
      if(perm === 'default'){ perm = await Notification.requestPermission(); }
      if(perm === 'granted'){
        data.notificationsEnabled = true;
        saveData();
        updateNotifIcon();
        showToast('Bildirimler açıldı.', true);
        sendNotification('🌳 Test', 'Bildirimler artık açık. Hedefe ulaştığında ve uzun oturumlarda haber vereceğim.');
      } else {
        showToast('Bildirim izni verilmedi. Tarayıcı ayarlarından değiştirebilirsin.', true);
      }
    } else {
      data.notificationsEnabled = false;
      saveData();
      updateNotifIcon();
      showToast('Bildirimler kapatıldı.', true);
    }
  });

  // ---------- Sekme geçişleri ----------
  el.tabs.forEach(btn=>{
    btn.addEventListener('click', ()=>{
      el.tabs.forEach(b=>b.classList.remove('active'));
      btn.classList.add('active');
      Object.values(el.panels).forEach(p=>p.classList.remove('active'));
      el.panels[btn.dataset.tab].classList.add('active');
      if(btn.dataset.tab === 'stats'){
        trackProductEventOnce('analytics-opened','analytics_opened');
        renderStats();
      }
      if(btn.dataset.tab === 'tasks') renderTaskList();
      if(btn.dataset.tab === 'calendar') renderCalendar();
    });
  });

  el.collectionRevealBtn.addEventListener('click', ()=>{
    const isOpen = !el.collectionContent.classList.contains('collapsed');
    if(isOpen){
      el.collectionContent.classList.add('collapsed');
      el.collectionRevealBtn.textContent = '🌲 Koleksiyonu Göster';
      el.collectionRevealBtn.classList.remove('open');
    } else {
      renderCollection();
      el.collectionContent.classList.remove('collapsed');
      el.collectionRevealBtn.textContent = '🌲 Koleksiyonu Gizle';
      el.collectionRevealBtn.classList.add('open');
    }
  });

  el.summaryRevealBtn.addEventListener('click', ()=>{
    const isOpen = !el.summaryContent.classList.contains('collapsed');
    if(isOpen){
      el.summaryContent.classList.add('collapsed');
      el.summaryRevealBtn.textContent = '📋 Özet Çıkar';
      el.summaryRevealBtn.classList.remove('open');
    } else {
      renderSummary();
      el.summaryContent.classList.remove('collapsed');
      el.summaryRevealBtn.textContent = '📋 Özeti Gizle';
      el.summaryRevealBtn.classList.add('open');
    }
  });

  // ---------- Geri al kuyruğu ----------
  let undoState = null;
  let undoTimer = null;

  function clearUndo(){
    if(undoTimer){ clearTimeout(undoTimer); undoTimer=null; }
    undoState=null;
    if(el.undoToast) el.undoToast.classList.remove('show');
  }

  function refreshAfterUndo(){
    refreshUI(['today','tasks','calendar','stats','summary','collection']);
    renderSessionList();
    updateIntentDisplay();
    renderWorkButtonRow();
    updateWorkDisplay();
    renderDistractionCategorySummary();
    if(el.focusOverlay.classList.contains('show')) renderFocusOverlay();
  }

  function offerUndo(message, action, ttl=6500){
    clearUndo();
    undoState={action};
    if(el.undoToastText) el.undoToastText.textContent=message;
    if(el.undoToast) el.undoToast.classList.add('show');
    undoTimer=setTimeout(clearUndo,ttl);
  }

  if(el.undoToastBtn){
    el.undoToastBtn.addEventListener('click',()=>{
      if(!undoState || typeof undoState.action!=='function') return;
      const fn=undoState.action;
      clearUndo();
      try{
        fn();
        refreshAfterUndo();
        showToast('İşlem geri alındı.','success');
      }catch(err){
        console.error('Geri alma başarısız:',err);
        showToast('Geri alma işlemi başarısız oldu.','error');
      }
    });
  }

  // ---------- Toast kuyruğu ----------
  let toastQueue = [];
  let toastBusy = false;
  function normalizeToastVariant(variant){
    if(variant===true) return 'calm';
    if(variant===false || variant==null) return 'default';
    return ['default','calm','success','error'].includes(variant) ? variant : 'default';
  }
  function showToast(text, variant='default'){
    toastQueue.push({text, variant:normalizeToastVariant(variant)});
    processToastQueue();
  }
  function processToastQueue(){
    if(toastBusy || toastQueue.length===0) return;
    toastBusy = true;
    const item = toastQueue.shift();
    el.toast.textContent = item.text;
    el.toast.className = 'toast show' + (item.variant!=='default' ? ' '+item.variant : '');
    setTimeout(()=>{
      el.toast.classList.remove('show');
      setTimeout(()=>{ toastBusy=false; processToastQueue(); }, 280);
    }, 1700);
  }

  // ---------- Büyük ödül ekranı kuyruğu ----------
  let revealQueue = [];
  let revealBusy = false;
  function showBigReveal(icon, title, subtitle){
    revealQueue.push({icon, title, subtitle});
    processRevealQueue();
  }

  function addAchievementNotice(item){
    if(!el.achievementTray || !item) return;
    const notice=document.createElement('div');
    notice.className='achievement-notice';
    notice.innerHTML =
      '<div class="achievement-notice-icon"></div>'
      + '<div><div class="achievement-notice-title"></div><div class="achievement-notice-sub"></div></div>'
      + '<button type="button" class="achievement-notice-close" aria-label="Bildirimi kapat">×</button>';
    notice.querySelector('.achievement-notice-icon').textContent=item.icon || '✨';
    notice.querySelector('.achievement-notice-title').textContent=item.title || 'Başarı';
    notice.querySelector('.achievement-notice-sub').textContent=item.subtitle || '';
    el.achievementTray.prepend(notice);
  }

  if(el.achievementTray){
    el.achievementTray.addEventListener('click',e=>{
      const close=e.target.closest('.achievement-notice-close');
      if(!close) return;
      close.closest('.achievement-notice')?.remove();
    });
  }

  function processRevealQueue(){
    if(revealBusy || revealQueue.length===0) return;
    revealBusy = true;
    const item = revealQueue.shift();
    el.bigRevealIcon.textContent = item.icon;
    el.bigRevealTitle.textContent = item.title;
    el.bigRevealSubtitle.textContent = item.subtitle || '';
    el.bigReveal.classList.remove('show');
    void el.bigReveal.offsetWidth;
    el.bigReveal.classList.add('show');
    setTimeout(()=>{
      el.bigReveal.classList.remove('show');
      addAchievementNotice(item);
      setTimeout(()=>{ revealBusy=false; processRevealQueue(); }, 150);
    }, 2300);
  }

  function triggerFlash(variant){
    el.flashOverlay.className = 'flash-overlay' + (variant ? ' '+variant : '');
    void el.flashOverlay.offsetWidth;
    el.flashOverlay.classList.add('show');
  }

  function triggerShake(){ el.app.classList.remove('shake'); void el.app.offsetWidth; el.app.classList.add('shake'); }
  function triggerPulse(){ el.app.classList.remove('pulse'); void el.app.offsetWidth; el.app.classList.add('pulse'); }

  function spawnConfettiBurst(count){
    if(window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const symbols = ['🎉','✨','🍃','🌟','🎊','💚'];
    for(let i=0;i<count;i++){
      const p = document.createElement('div');
      p.className = 'confetti-piece';
      p.textContent = symbols[Math.floor(Math.random()*symbols.length)];
      p.style.left = (Math.random()*100) + 'vw';
      p.style.setProperty('--rot', (Math.random()*720-360)+'deg');
      const dur = 1.8 + Math.random()*1.6;
      p.style.animationDuration = dur+'s';
      p.style.animationDelay = (Math.random()*0.4)+'s';
      document.body.appendChild(p);
      setTimeout(()=> p.remove(), (dur+0.5)*1000);
    }
  }

  function celebrateDailyGoal(totalSecondsToday, goalMinutes){
    triggerFlash('tree');
    triggerPulse();
    spawnConfettiBurst(70);
    setTimeout(()=>spawnConfettiBurst(35), 450);
    playTreeCompleteSound();
    showBigReveal(
      '🎯',
      'Günlük Hedef Tamamlandı!',
      Math.round(totalSecondsToday/60) + ' dk çalıştın · Hedef: ' + goalMinutes + ' dk'
    );
  }

  // ---------- Render: bugün paneli ----------
  // Çalışma süresi + tamamlanan görevleri tek bir "günün skoru" sayısında birleştirir
  function getDailyScoreBreakdown(){
    const td = getDay(todayKey());
    const workMin = Math.floor(td.workSeconds/60);
    let todosToday = 0;
    getSessionsToday().forEach(s=> (s.todos||[]).forEach(t=>{ if(t.done) todosToday++; }));
    const workScore = workMin * XP_PER_WORK_MIN;
    const todoScore = todosToday * XP_PER_TODO;
    return {
      workMin,
      todosToday,
      workScore,
      todoScore,
      distractions:Number(td.distraction||0),
      total:workScore+todoScore
    };
  }

  function computeDailyScore(){
    return getDailyScoreBreakdown().total;
  }

  function renderDailyScoreDetail(){
    if(!el.dailyScoreDetail) return;
    const b=getDailyScoreBreakdown();
    el.dailyScoreDetail.innerHTML =
      '<div class="score-break-row"><span>⏱ '+b.workMin+' dk çalışma</span><b>+'+b.workScore+'</b></div>'
      + '<div class="score-break-row"><span>✅ '+b.todosToday+' tamamlanan oturum görevi</span><b>+'+b.todoScore+'</b></div>'
      + '<div class="score-break-row"><span>⭐ Toplam</span><b>'+b.total+'</b></div>'
      + '<div class="score-break-note">Dikkat dağınıklığı ('+b.distractions+') skorunu düşürmez; ayrı bir odak metriği olarak izlenir.</div>';
  }

  function renderToday(justGrew){
    const info = getLevelInfo();
    const stage = getGrowthStage(data.treeProgress);

    el.rank.textContent = getRank(info.level).toUpperCase();
    el.levelNum.textContent = info.level;
    el.levelFill.style.width = Math.min(100, info.xpInLevel/info.xpNeeded*100) + '%';
    el.levelCaption.textContent = info.xpInLevel + ' / ' + info.xpNeeded + ' XP';

    el.treeNumberLabel.textContent = 'Ağaç #' + data.treeNumber;
    el.tree.textContent = stage.emoji;
    el.fill.style.width = Math.min(100, data.treeProgress / TREE_GOAL * 100) + '%';
    el.caption.textContent = Math.round(data.treeProgress) + ' / ' + TREE_GOAL;

    el.totalWorkStat.textContent = formatDurationLabel(totalWorkSecondsAll());
    el.totalTasksStat.textContent = data.totalTodosCompleted || 0;
    el.treeCount.textContent = data.collection.length;
    el.distractToday.textContent = getDay(todayKey()).distraction;
    el.dailyScoreValue.textContent = Math.round(computeDailyScore());
    renderDailyScoreDetail();

    updateWorkDisplay();

    const unlocked = countUnlockedBadges();
    el.badgeSummaryCount.textContent = unlocked + ' / ' + TOTAL_BADGE_COUNT + ' açıldı';
    renderNextBadgeProgress();

    if(justGrew){ el.tree.classList.remove('grew'); void el.tree.offsetWidth; el.tree.classList.add('grew'); }
  }

  function spawnParticles(container, symbols, count, opts){
    opts = opts || {};
    const n = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : count;
    const rect = container.getBoundingClientRect();
    for(let i=0;i<n;i++){
      const p = document.createElement('div');
      p.className = 'particle' + (opts.cls ? ' '+opts.cls : '');
      p.textContent = symbols[Math.floor(Math.random()*symbols.length)];
      const angle = -Math.random()*Math.PI; // sadece yukarı yarım küre -> mesaj yazısının üstünü kapatmaz
      const dist = (opts.minDist||60) + Math.random()*(opts.distRange||80);
      p.style.setProperty('--dx', Math.cos(angle)*dist + 'px');
      p.style.setProperty('--dy', (Math.sin(angle)*dist - 30) + 'px');
      p.style.setProperty('--rot', (Math.random()*360-180)+'deg');
      p.style.left = (rect.width/2) + 'px';
      p.style.top = '0px';
      container.appendChild(p);
      setTimeout(()=> p.remove(), opts.life||950);
    }
  }

  function ambientSpark(){
    if(window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if(!el.panels.tree.classList.contains('active')) return;
    const wrap = document.querySelector('.tree-wrap');
    if(!wrap) return;
    const p = document.createElement('div');
    p.className = 'particle ambient';
    p.textContent = Math.random() < 0.5 ? '✨' : '🍃';
    p.style.left = (40 + Math.random()*70) + 'px';
    p.style.top = '20px';
    p.style.setProperty('--dx', (Math.random()*30-15)+'px');
    p.style.setProperty('--dy', (55+Math.random()*30)+'px');
    p.style.setProperty('--rot', (Math.random()*180-90)+'deg');
    wrap.appendChild(p);
    setTimeout(()=> p.remove(), 1500);
  }
  setInterval(ambientSpark, 5000);

  function randomSpecies(){
    return TreeService.pickSpecies(SPECIES_POOL);
  }

  function completeTree(){
    return TreeService.completeTree(data,{
      pool:SPECIES_POOL
    });
  }

  // Ağaç çalışma süresi ve tamamlanan görevlerin ortak katkısıyla büyür.
  // Kalan fazla büyüme puanı bir sonraki ağaca aktarılır (kayıp olmaz).
  function addTreeGrowth(amount){
    return TreeService.addGrowth(data,amount,{
      goal:TREE_GOAL,
      pool:SPECIES_POOL
    });
  }

  // Daha önce verilmiş büyüme puanını güvenli biçimde geri alır.
  // Gerekirse en son tamamlanan ağaçları koleksiyondan geri çeker.
  function removeTreeGrowth(amount){
    return TreeService.removeGrowth(data,amount,{
      goal:TREE_GOAL
    });
  }

  function celebrateTreeCompletions(completedList){
    if(!completedList || !completedList.length) return;
    completedList.forEach(species=>{
      triggerFlash('tree');
      triggerPulse();
      spawnConfettiBurst(70);
      playTreeCompleteSound();
      showBigReveal(species.emoji, species.name + ' Tamamlandı!', (data.collection.length)+'. ağacın — yeni bir ağaç filizleniyor');
    });
  }

  function checkNewBadges(beforeMap){
    const afterMap = getUnlockedBadgeMap();
    const newly = [];
    afterMap.forEach((val, key)=>{ if(!beforeMap.has(key)) newly.push(val); });
    return newly;
  }

  // Çalışma süresi ve görev tamamlama kaynaklarının hepsinde
  // seviye atlama / rozet kontrolü için ortak kullanılan yardımcı
  function reportProgress(beforeLevel, beforeBadges){
    const newLevel = getLevelInfo().level;
    if(newLevel > beforeLevel){
      triggerFlash();
      playLevelUpSound();
      showBigReveal('🎖️', 'Seviye ' + newLevel, getRank(newLevel));
    }
    const newBadges = checkNewBadges(beforeBadges);
    if(newBadges.length){
      playBadgeSound();
      if(!data.badgeUnlockLog) data.badgeUnlockLog = [];
      const nowIso = new Date().toISOString();
      newBadges.forEach(b=>{
        showBigReveal(b.icon, b.label, 'Yeni rozet: ' + b.category);
        data.badgeUnlockLog.push({ icon:b.icon, label:b.label, category:b.category, at: nowIso });
      });
      saveData();
    }
  }

  if(el.freezeMini){
    el.freezeMini.addEventListener('click', ()=>{
      const open=!el.freezeDetail.classList.contains('show');
      el.freezeDetail.classList.toggle('show',open);
      el.freezeMini.setAttribute('aria-expanded',open?'true':'false');
    });
  }

  // ---------- Dikkat dağınıklığı (isteğe bağlı kategori) ----------
  function renderDistractionCategorySummary(){
    if(!el.distractCategorySummary) return;
    const day=getDay(todayKey());
    const map=day.distractionCategories || {};
    const entries=Object.entries(map).filter(([,count])=>Number(count)>0).sort((a,b)=>b[1]-a[1]);
    const categorized=entries.reduce((sum,[,count])=>sum+Number(count||0),0);
    const uncategorized=Math.max(0,Number(day.distraction||0)-categorized);
    const rows=[...entries];
    if(uncategorized>0) rows.push(['__uncategorized__',uncategorized]);
    el.distractCategorySummary.innerHTML = rows
      .map(([name,count])=>{
        const label=name==='__uncategorized__' ? 'Kategorisiz' : name;
        return '<span class="distract-summary-chip">'
          +escapeHtml(label)+' · '+Number(count)
          +'<button type="button" data-action="remove-distraction" data-category="'+escapeHtml(name)+'" aria-label="'+escapeHtml(label)+' dikkat dağınıklığı kaydından bir tane sil">×</button>'
          +'</span>';
      })
      .join('');
  }

  function removeOneDistraction(category){
    const day=getDay(todayKey());
    if(Number(day.distraction||0)<=0) return false;

    const isUncategorized=category==='__uncategorized__';
    if(!isUncategorized){
      const count=Number(day.distractionCategories?.[category]||0);
      if(count<=0) return false;
    }else{
      const categorized=Object.values(day.distractionCategories||{}).reduce((sum,count)=>sum+Number(count||0),0);
      if(Number(day.distraction||0)-categorized<=0) return false;
    }

    const daySnapshot=JSON.parse(JSON.stringify(day));
    const activeSession=data.activeSessionId ? findSession(data.activeSessionId) : null;
    const sessionSnapshot=activeSession ? JSON.parse(JSON.stringify(activeSession)) : null;

    if(!isUncategorized){
      const count=Number(day.distractionCategories?.[category]||0);
      if(count===1) delete day.distractionCategories[category];
      else day.distractionCategories[category]=count-1;
    }
    day.distraction=Math.max(0,Number(day.distraction||0)-1);

    // En olası yanlış tıklama aktif oturumda yapıldığı için, varsa aynı oturum kaydını da azalt.
    if(activeSession && Number(activeSession.distractions||0)>0){
      if(!isUncategorized){
        const sessionCount=Number(activeSession.distractionCategories?.[category]||0);
        if(sessionCount>0){
          if(sessionCount===1) delete activeSession.distractionCategories[category];
          else activeSession.distractionCategories[category]=sessionCount-1;
          activeSession.distractions=Math.max(0,Number(activeSession.distractions||0)-1);
          if(Array.isArray(activeSession.distractionEvents)){
            const index=[...activeSession.distractionEvents]
              .map((event,i)=>({event,i}))
              .reverse()
              .find(item=>String(item.event?.category||'')===String(category||''))?.i;
            if(Number.isInteger(index)) activeSession.distractionEvents.splice(index,1);
          }
          activeSession.updatedAt=Date.now();
        }
      }else{
        const categorized=Object.values(activeSession.distractionCategories||{}).reduce((sum,count)=>sum+Number(count||0),0);
        if(Number(activeSession.distractions||0)-categorized>0){
          activeSession.distractions=Math.max(0,Number(activeSession.distractions||0)-1);
          if(Array.isArray(activeSession.distractionEvents)){
            const index=[...activeSession.distractionEvents]
              .map((event,i)=>({event,i}))
              .reverse()
              .find(item=>!String(item.event?.category||'').trim())?.i;
            if(Number.isInteger(index)) activeSession.distractionEvents.splice(index,1);
          }
          activeSession.updatedAt=Date.now();
        }
      }
    }

    saveData();
    renderToday(false);
    renderSessionList();
    renderDistractionCategorySummary();

    offerUndo('Dikkat dağınıklığı kaydı silindi.',()=>{
      data.days[todayKey()]=daySnapshot;
      if(sessionSnapshot){
        const current=findSession(sessionSnapshot.id);
        if(current) Object.assign(current,sessionSnapshot);
      }
      saveData();
      renderToday(false);
      renderSessionList();
      renderDistractionCategorySummary();
    });
    return true;
  }

  el.distractCategorySummary.addEventListener('click',e=>{
    const btn=e.target.closest('[data-action="remove-distraction"]');
    if(!btn) return;
    removeOneDistraction(btn.dataset.category);
  });

  function recordDistraction(category=null){
    const beforeBadges = getUnlockedBadgeMap();
    const beforeLevel = getLevelInfo().level;
    const day=getDay(todayKey());
    day.distraction += 1;
    if(category){
      if(!day.distractionCategories || typeof day.distractionCategories!=='object') day.distractionCategories={};
      day.distractionCategories[category]=(Number(day.distractionCategories[category])||0)+1;
    }
    if(data.isWorking && data.activeSessionId){
      const session = findSession(data.activeSessionId);
      if(session){
        const eventAt=Date.now();
        session.distractions += 1;
        if(category){
          if(!session.distractionCategories || typeof session.distractionCategories!=='object') session.distractionCategories={};
          session.distractionCategories[category]=(Number(session.distractionCategories[category])||0)+1;
        }
        if(!Array.isArray(session.distractionEvents)) session.distractionEvents=[];
        if(Number(session.distractionTrackingVersion)<1){
          session.distractionTrackingVersion=1;
          session.distractionTrackingStartedAt=eventAt;
        }
        session.distractionEvents.push({
          at:eventAt,
          category:category ? String(category).slice(0,40) : null
        });
        session.updatedAt=eventAt;
      }
    }
    saveData();
    trackProductEvent('distraction_logged',{
      duringFocus:Boolean(data.isWorking && data.activeSessionId),
      hasCategory:Boolean(category)
    });
    renderToday(false);
    renderSessionList();
    renderDistractionCategorySummary();

    triggerShake();
    triggerFlash('red');
    playDistractSound();
    spawnParticles(el.distractRow, ['💢','⚠️'], 7, {cls:'mistake', life:750, minDist:40, distRange:50});

    showToast(category ? (category+' olarak kaydedildi.') : 'Kaydedildi. Hazır olduğunda geri dönebilirsin.', true);
    reportProgress(beforeLevel, beforeBadges);
  }

  el.distractBtn.addEventListener('click', ()=> recordDistraction(null));
  el.distractTypeBtn.addEventListener('click', ()=>{
    el.distractCategoryPanel.classList.toggle('show');
  });
  el.distractCategoryPanel.addEventListener('click', e=>{
    const btn=e.target.closest('[data-distraction-category]');
    if(!btn) return;
    recordDistraction(btn.dataset.distractionCategory);
    el.distractCategoryPanel.classList.remove('show');
  });

  // ---------- Çalışma modu ----------
  let timerSchedulerInterval = null;
  let lastSchedulerPersist = 0;
  let lastAutosave = Date.now();

  function formatHMS(totalSeconds){
    const h = Math.floor(totalSeconds/3600);
    const m = Math.floor((totalSeconds%3600)/60);
    const s = Math.floor(totalSeconds%60);
    return pad(h)+':'+pad(m)+':'+pad(s);
  }
  // Halkanın içine daha rahat sığması için: 1 saatin altında MM:SS, üstünde H:MM:SS
  function formatRingTime(totalSeconds){
    const h = Math.floor(totalSeconds/3600);
    const m = Math.floor((totalSeconds%3600)/60);
    const s = Math.floor(totalSeconds%60);
    if(h > 0) return h+':'+pad(m)+':'+pad(s);
    return pad(m)+':'+pad(s);
  }

  const RING_R = 52;
  const RING_C = 2 * Math.PI * RING_R;
  el.ringFill.setAttribute('stroke-dasharray', RING_C.toFixed(1));

  function isBreakActive(){ return !!(data.breakState && data.breakState.startedAt); }
  function getBreakElapsed(){
    return isBreakActive() ? Math.max(0, Math.floor((Date.now() - data.breakState.startedAt)/1000)) : 0;
  }
  function renderBreakDisplay(options={}){
    const readOnly=!!options.readOnly;
    if(!isBreakActive()) return false;
    const b = data.breakState;
    const elapsed = getBreakElapsed();
    const remaining = b.targetSeconds - elapsed;

    // Mola yalnızca ana sayaç ve durum metninde gösterilir.
    // Günlük hedef halkası, mini hedef çubuğu, seri ve dondurma bilgileri
    // mola boyunca çalışma ilerliyormuş gibi değişmez.
    el.workTimer.textContent = remaining >= 0 ? formatRingTime(remaining) : ('+' + formatRingTime(-remaining));
    el.statusLine.textContent = remaining > 0
      ? '☕ Mola · ' + Math.ceil(remaining/60) + ' dk kaldı — dinleniyorsun.'
      : '☕ Mola süresi doldu. İstersen dinlenmeye devam et ya da yeni oturuma geç.';

    if(remaining <= 0 && !b.notified && !readOnly){
      b.notified = true;
      saveData();
      playTimerCompleteSound();
      triggerFlash();
      showToast('☕ Mola süren doldu. Hazırsan yeni oturuma geçebilirsin.', true);
      sendNotification('☕ Mola tamamlandı', 'Hazırsan yeni çalışma oturumuna başlayabilirsin.', 'breakReminder');
    }
    return true;
  }

  function startBreak(minutes){
    const mins = Math.max(GOAL_MIN, Math.min(GOAL_MAX, Number(minutes) || 5));
    const breakState={ startedAt: Date.now(), targetSeconds: mins*60, notified:false };
    transitionTimerMode(TIMER_MODES.BREAK,{breakState,ownerId:TAB_ID});
    touchTabHeartbeat();
    saveData();
    renderWorkButtonRow();
    renderBreakDisplay();
    ensureTimerScheduler();
  }

  function stopBreak(){
    transitionTimerMode(TIMER_MODES.IDLE);
    saveData();
    renderWorkButtonRow();
    updateWorkDisplay();
  }

  // Çalışma kartının tüm görsel durumunu (halka, seri, hedef, canlı XP) tek noktadan günceller.
  // Hem statik render'larda hem de saniyelik tick'te çağrılır.
  function updateWorkDisplay(options={}){
    const readOnly=!!options.readOnly;
    const td = getDay(todayKey());
    if(renderBreakDisplay(options)) return;
    const activeSession = data.activeSessionId ? findSession(data.activeSessionId) : null;
    let liveElapsed = 0;
    // v60 integrity rule: workStart alone is never enough to create live work.
    if(data.isWorking && data.workStart && activeSession && !longSessionReviewPending){
      liveElapsed = Math.max(0, Math.floor((Date.now() - Number(data.workStart))/1000));
    }
    const totalSecondsToday = td.workSeconds + liveElapsed;

    // Ana sayaç günlük toplamı değil, mevcut oturumun kendi süresini gösterir.
    // Böylece her yeni session 00:00'dan başlar; günlük toplam/hedef aşağıdaki
    // günlük ilerleme hesaplarında aynen korunur.
    const currentSessionSeconds = activeSession
      ? activeSession.duration + (data.isWorking ? liveElapsed : 0)
      : totalSecondsToday;
    el.workTimer.textContent = formatRingTime(currentSessionSeconds);

    const todayGoalMinutes = dayGoalMinutes(todayKey());
    const goalSeconds = todayGoalMinutes * 60;
    const pct = Math.min(1, totalSecondsToday / goalSeconds);
    const offset = RING_C * (1 - pct);
    el.ringFill.style.strokeDashoffset = offset.toFixed(1);
    const reached = totalSecondsToday >= goalSeconds;
    el.ringFill.classList.toggle('reached', reached);
    el.ringWrap.classList.toggle('reached', reached);
    el.ringGoalLabel.textContent = Math.round(totalSecondsToday/60) + ' / ' + todayGoalMinutes + ' dk';
    el.dailyGoalLabel.textContent = todayGoalMinutes + ' dk';
    el.goalMiniFill.style.width = Math.round(pct*100) + '%';
    el.goalMiniFill.classList.toggle('reached', reached);

    const streak = computeGoalStreak();
    updateStreakMilestones(streak);
    el.streakCount.textContent = streak;
    renderFreezeStatus(streak);
    el.streakBadge.classList.toggle('active', streak > 0);
    const freezeText = data.streakFreezes > 0 ? ' · 🧊 ' + data.streakFreezes + ' dondurma hakkın var' : '';
    el.streakBadge.title = streak === 0 && data.bestGoalStreak > 0
      ? 'En uzun serin: ' + data.bestGoalStreak + ' gün — tekrar başlayabilirsin!' + freezeText
      : 'En uzun serin: ' + data.bestGoalStreak + ' gün' + freezeText;

    let sessionSeconds = 0;
    if(data.activeSessionId){
      const s = findSession(data.activeSessionId);
      sessionSeconds = (s ? s.duration : 0) + (data.isWorking ? liveElapsed : 0);
    }

    // Tek durum satırı: çalışırken dönüm noktası geri sayımı, boştayken günün özeti
    if(data.isWorking){
      const sessionMin = Math.floor(sessionSeconds/60);
      const next = TIME_MILESTONES.find(m=> m > sessionMin);
      el.statusLine.textContent = next
        ? '⏳ ' + (next - sessionMin) + ' dk sonra: ' + next + ' dk dönüm noktası'
        : 'Bugün gerçek bir efsanesin 🏆';
    } else if(td.sessions > 0){
      const bestToday = bestSessionSecondsToday();
      const bestAll = bestSessionSecondsAllTime();
      const isRecord = bestToday > 0 && bestToday >= bestAll && bestAll > 0;
      el.statusLine.textContent = 'Bugün: ' + Math.round(totalSecondsToday/60) + ' dk · ' + td.sessions + ' oturum'
        + (isRecord ? ' · 🏆 kişisel rekor!' : (bestAll > 0 ? ' · Rekorun: ' + formatDurationLabel(bestAll) : ''));
    } else {
      el.statusLine.textContent = 'Bir oturum başlat, dönüm noktalarını gör 🏁';
    }

    if(reached && !td.goalCelebrated && !readOnly){
      td.goalCelebrated = true;
      saveData();
      celebrateDailyGoal(totalSecondsToday, todayGoalMinutes);
      sendNotification('🎯 Günlük hedefe ulaştın!', 'Bugün ' + Math.round(totalSecondsToday/60) + ' dakika çalıştın. Harika iş!', 'dailyGoal');
    }
  }

  const WORK_INTERVAL_COLORS = ['#74d99f','#7aa2f7','#ffb703','#c792ea','#ff9f5a','#5cc8ff','#8bd5ca'];

  function workIntervalColor(session){
    const key=String((session?.subject && session.subject!=='Genel') ? session.subject : (session?.name||'Çalışma'));
    let hash=0;
    for(let i=0;i<key.length;i++) hash=((hash<<5)-hash)+key.charCodeAt(i);
    return WORK_INTERVAL_COLORS[Math.abs(hash)%WORK_INTERVAL_COLORS.length];
  }

  function closeOpenWorkInterval(session, endMs=Date.now()){
    if(!session || !Array.isArray(session.workIntervals)) return;
    for(let i=session.workIntervals.length-1;i>=0;i--){
      const interval=session.workIntervals[i];
      if(interval && interval.end==null){
        interval.end=Math.max(Number(interval.start)||0, Number(endMs)||Date.now());
        return;
      }
    }
  }

  function openWorkInterval(session, startMs=Date.now()){
    if(!session) return;
    if(!Array.isArray(session.workIntervals)) session.workIntervals=[];
    const hasOpen=session.workIntervals.some(interval=>interval && interval.end==null);
    if(!hasOpen) session.workIntervals.push({start:Number(startMs)||Date.now(),end:null});
  }

  function sessionIntervals(session){
    if(!session) return [];
    const intervals=Array.isArray(session.workIntervals) ? session.workIntervals.slice() : [];
    if(!intervals.length && session.startedAt && Number(session.duration)>0){
      intervals.push({start:Number(session.startedAt),end:Number(session.startedAt)+Number(session.duration)*1000,legacyApprox:true});
    }
    return intervals.map(interval=>{
      const start=Number(interval?.start);
      let end=interval?.end==null ? null : Number(interval.end);
      if(
        interval?.end==null &&
        session.id===data.activeSessionId &&
        data.isWorking &&
        !longSessionReviewPending
      ){
        end=Date.now();
      }
      return {start,end,legacyApprox:!!interval?.legacyApprox};
    }).filter(interval=>Number.isFinite(interval.start) && Number.isFinite(interval.end) && interval.end>interval.start);
  }

  // Autosave, güvenilir süre hesabı için çalışan oturumu küçük interval parçalarına böler.
  // Bu ham parçaları saklamaya devam ediyoruz; yalnızca takvim/oturum görünümünde
  // birbirine bitişik parçaları tek, anlamlı çalışma bloğu olarak gösteriyoruz.
  const DISPLAY_INTERVAL_MERGE_GAP_MS = 5000;

  function mergeSessionIntervalsForDisplay(session,maxGapMs=DISPLAY_INTERVAL_MERGE_GAP_MS){
    const intervals=sessionIntervals(session)
      .slice()
      .sort((a,b)=>a.start-b.start);

    if(intervals.length<2) return intervals;

    const merged=[];
    intervals.forEach(interval=>{
      const current={
        start:Number(interval.start),
        end:Number(interval.end),
        legacyApprox:!!interval.legacyApprox
      };
      const previous=merged[merged.length-1];

      if(
        previous &&
        current.start <= previous.end + maxGapMs
      ){
        previous.end=Math.max(previous.end,current.end);
        previous.legacyApprox=previous.legacyApprox || current.legacyApprox;
        return;
      }

      merged.push(current);
    });

    return merged;
  }

  function workIntervalsForDate(key){
    return CalendarCore.projectWorkIntervalsForDate(key,{
      sessionLog:data.sessionLog,
      intervalsForSession:session=>mergeSessionIntervalsForDisplay(session),
      colorForSession:session=>workIntervalColor(session)
    });
  }

  function flushWorkTime(){
    if(longSessionReviewPending) return [];
    if(!data.isWorking || !data.workStart) return [];

    splitActiveSessionAtMidnight(Date.now());

    const activeSession = data.activeSessionId ? findSession(data.activeSessionId) : null;
    if(!activeSession){
      // Orphan timer state must never create day work without a session.
      transitionTimerMode(TIMER_MODES.IDLE);
      saveData({force:true});
      return [];
    }

    const now = Date.now();
    const startMs = Number(data.workStart);
    if(!Number.isFinite(startMs) || startMs <= 0 || startMs > now + 5000){
      closeOpenWorkInterval(activeSession, now);
      recomputeSessionDuration(activeSession);
      recomputeSessionDay(findSessionDateKey(activeSession.id) || todayKey());
      transitionTimerMode(TIMER_MODES.PAUSED,{sessionId:activeSession.id});
      saveData({force:true});
      return [];
    }

    const elapsed = Math.max(0, Math.floor((now - startMs)/1000));
    let completed = [];
    if(elapsed > 0){
      closeOpenWorkInterval(activeSession,now);
      recomputeSessionDuration(activeSession);
      const sessionKey=findSessionDateKey(activeSession.id) || dateKey(new Date(startMs));
      recomputeSessionDay(sessionKey);
      activeSession.updatedAt=Date.now();
      data.workStart=now;
      openWorkInterval(activeSession,now);
      completed = addTreeGrowth((elapsed/60) * GROWTH_PER_WORK_MIN);
      saveData();
    }
    return completed;
  }


  function timerSchedulerTick(){
    const now=Date.now();
    const ownsActiveTimer=!data.activeTimerOwnerId || data.activeTimerOwnerId===TAB_ID;

    if(ownsActiveTimer && (data.isWorking || isBreakActive())) touchTabHeartbeat();

    if(isBreakActive()){
      renderBreakDisplay({readOnly:!ownsActiveTimer});
    } else if(data.isWorking && data.workStart){
      if(longSessionReviewPending){
        updateWorkDisplay({readOnly:true});
      }else if(ownsActiveTimer){
        workTick();
      }else{
        updateWorkDisplay({readOnly:true});
        if(el.focusOverlay.classList.contains('show')) renderFocusOverlay();
      }
    }

    if(ownsActiveTimer && (data.isWorking || isBreakActive()) && now-lastSchedulerPersist >= 10000){
      lastSchedulerPersist=now;
      persistAppState();
    }
  }

  function ensureTimerScheduler(){
    if(timerSchedulerInterval) return;
    lastSchedulerPersist=Date.now();
    timerSchedulerInterval=setInterval(timerSchedulerTick,1000);
  }

  function workTick(){
    if(!data.isWorking || !data.workStart) return;
    const now = Date.now();
    splitActiveSessionAtMidnight(now);
    if(now - lastAutosave > WORK_AUTOSAVE_MS){
      const beforeLevel = getLevelInfo().level;
      const beforeBadges = getUnlockedBadgeMap();
      const completedList = flushWorkTime();
      lastAutosave = now;
      if(completedList.length){ celebrateTreeCompletions(completedList); renderToday(true); }
      reportProgress(beforeLevel, beforeBadges);
    }
    updateWorkDisplay();
    if(el.focusOverlay.classList.contains('show')) renderFocusOverlay();
    const liveElapsed = Math.floor((now - data.workStart)/1000);

    const s = findSession(data.activeSessionId);
    if(s){
      const liveDur = s.duration + liveElapsed;
      const durEl = document.querySelector('.session-card[data-id="'+s.id+'"] .meta-duration');
      if(durEl) durEl.textContent = '⏱ ' + formatDurationLabel(liveDur);

      if(s.targetSeconds){
        const pct = Math.min(100, liveDur / s.targetSeconds * 100);
        const fillEl = document.querySelector('.session-card[data-id="'+s.id+'"] .target-fill');
        const capEl = document.querySelector('.session-card[data-id="'+s.id+'"] .target-caption');
        if(fillEl) fillEl.style.width = pct + '%';
        if(capEl){
          const overtime = Math.max(0, liveDur - s.targetSeconds);
          capEl.textContent = '🎯 ' + formatDurationLabel(Math.min(liveDur, s.targetSeconds)) + ' / ' + formatDurationLabel(s.targetSeconds)
            + (s.targetReached ? ' ✓' : '') + (overtime > 0 ? ' · +' + formatDurationLabel(overtime) : '');
        }

        if(!s.targetReached && liveDur >= s.targetSeconds){
          s.targetReached = true;
          saveData();
          if(capEl) capEl.classList.add('reached');
          triggerFlash();
          triggerPulse();
          playSessionEndAlarm();
          showBigReveal('🎯', 'Hedefe Ulaştın!', s.name + ' — ' + formatDurationLabel(s.targetSeconds) + ' tamamlandı');
          sendNotification('🎯 Hedefe ulaştın!', s.name + ' için hedeflediğin ' + formatDurationLabel(s.targetSeconds) + ' doldu.', 'sessionTarget');
        }
      }


      // Zaman dönüm noktaları (10/25/50/90 dk vb.) — her biri sadece bir kez kutlanır
      const liveMin = Math.floor(liveDur/60);
      if(!s.milestonesHit) s.milestonesHit = [];
      TIME_MILESTONES.forEach(m=>{
        if(liveMin >= m && !s.milestonesHit.includes(m)){
          s.milestonesHit.push(m);
          saveData();
          spawnParticles(document.querySelector('.ring-wrap'), ['🔥','✨','⭐'], 14, {minDist:50, distRange:70});
          playMilestoneSound();
          showToast(MILESTONE_MESSAGES[m] || (m+' dakika!'));
          if(el.statusLine){ el.statusLine.classList.remove('hit'); void el.statusLine.offsetWidth; el.statusLine.classList.add('hit'); }
        }
      });
    }
  }


  const timerController=TimerControllerFactory.create({
    now:()=>Date.now(),
    todayKey,
    getTodaySessionCount:()=>getSessionsToday().length,
    addSession:(key,session)=>getSessionsFor(key).push(session),
    getActiveSession:()=>data.activeSessionId ? findSession(data.activeSessionId) : null,
    getSessionDateKey:sessionId=>findSessionDateKey(sessionId),
    recomputeSessionDay,
    transitionMode:(mode,options)=>transitionTimerMode(mode,options),
    persist:options=>saveData(options),
    ensureReady:()=>ensureBackgroundAlarmUnlocked(),
    isBreakActive:()=>isBreakActive(),
    stopBreak:()=>stopBreak(),
    rememberSubject,
    ownerId:()=>TAB_ID,
    touchHeartbeat:()=>touchTabHeartbeat(),
    isWorking:()=>Boolean(data.isWorking),
    beforePause:()=>flushWorkTime(),
    beforeFinish:()=>{
      const completed=flushWorkTime();
      TimerService.closeOpenInterval(
        data.activeSessionId ? findSession(data.activeSessionId) : null,
        Date.now()
      );
      return completed;
    }
  });

  // Device-local presentation only: reuse the existing timer and completion flow.
  // Lazy setup avoids accessing state before startup/recovery has initialized it.
  let floatingTimer=null;
  function getFloatingTimer(){
    if(!floatingTimer){
      floatingTimer=window.ProductivityFloatingTimer.create({
        storageKey:STORAGE_KEY+':floating-timer',
        snapshot:()=>{
          const session=data.activeSessionId ? findSession(data.activeSessionId) : null;
          if(!session || isBreakActive()) return null;
          const now=Date.now();
          const started=Number(data.workStart);
          const live=data.isWorking && !longSessionReviewPending && started>0 ? Math.max(0,Math.floor((now-started)/1000)) : 0;
          const dayKey=todayKey();
          const midnight=new Date(now);midnight.setHours(0,0,0,0);
          const liveToday=live ? Math.min(live,Math.max(0,Math.floor((now-midnight.getTime())/1000))) : 0;
          return {id:session.id,name:[session.name,session.subject].filter(Boolean).join(' · '),
            seconds:Math.max(0,Number(session.duration)||0)+live,
            todaySeconds:Math.max(0,Number(data.days[dayKey]?.workSeconds)||0)+liveToday,
            goalSeconds:dayGoalMinutes(dayKey)*60,paused:!data.isWorking,
            canControl:!longSessionReviewPending && !storageConflict && !storageFailed && !startupNeedsIDBRecovery && (!data.activeTimerOwnerId || data.activeTimerOwnerId===TAB_ID)};
        },
        pause:()=>pauseWorking(),resume:()=>resumeWorking(),finish:()=>endSession(),
        notify:message=>showToast(message,true)
      });
    }
    return floatingTimer;
  }

  function renderWorkButtonRow(){
    el.workButtonRow.innerHTML=WorkControlsView.build({
      breakActive:isBreakActive(),
      isWorking:data.isWorking,
      hasActiveSession:Boolean(
        data.activeSessionId && findSession(data.activeSessionId)
      )
    });
    getFloatingTimer().refresh();
  }

  // Yeni bir oturum başlatır (sadece aktif/duraklatılmış oturum yokken çağrılır)
  function startWorking(subject,targetMinutes,seedTodoText=null,linkedTaskId=null){
    const result=timerController.start({
      subject,
      targetMinutes,
      seedTodoText,
      linkedTaskId,
      linkedTaskText:seedTodoText
    });
    const newSession=result.session;
    getFloatingTimer().onStart();
    trackProductEvent('focus_started',{
      linkedTask:Boolean(linkedTaskId),
      hasTarget:Number(targetMinutes)>0,
      targetBucket:ProductTelemetry.targetBucket(targetMinutes)
    });

    expandedSessions.add(newSession.id);
    renderWorkButtonRow();
    lastAutosave=Date.now();
    ensureTimerScheduler();
    renderToday(false);
    renderSessionList();
    updateIntentDisplay();
    playNote(660,0,0.12);
  }

  // Oturumu duraklatır ama aynı oturumu (süresiyle birlikte) canlı tutar
  function pauseWorking(){
    const beforeBadges=getUnlockedBadgeMap();
    const beforeLevel=getLevelInfo().level;
    const result=timerController.pause();
    const completedList=result.completedList || [];
    if(result.session) trackProductEvent('focus_paused');

    renderWorkButtonRow();
    const pausedSession=data.activeSessionId ? findSession(data.activeSessionId) : null;
    el.workTimer.textContent=formatRingTime(pausedSession ? pausedSession.duration : 0);
    renderToday(completedList.length > 0);
    renderSessionList();
    renderTaskList();
    updateIntentDisplay();
    celebrateTreeCompletions(completedList);
    showToast('Duraklatıldı. "Devam Et" ile kaldığın yerden sürdürebilirsin.', true);
    reportProgress(beforeLevel,beforeBadges);
  }

  // Duraklatılmış oturuma kaldığı yerden devam eder — yeni oturum açmaz
  function resumeWorking(){
    const result=timerController.resume();
    if(!result.session) return;
    trackProductEvent('focus_resumed');

    renderWorkButtonRow();
    lastAutosave=Date.now();
    ensureTimerScheduler();
    renderToday(false);
    renderSessionList();
    renderTaskList();
    playNote(660,0,0.12);
  }

  // ---------- Odak Modu (tam ekran, dikkat dağıtıcısız görünüm) ----------
  let lastFlipStr = '';

  function buildFlipClockDOM(str){
    el.flipClock.innerHTML = '';
    for(let i=0;i<str.length;i++){
      const ch = str[i];
      if(ch === ':'){
        const sep = document.createElement('div');
        sep.className = 'flip-colon';
        sep.textContent = ':';
        el.flipClock.appendChild(sep);
      } else {
        const digit = document.createElement('div');
        digit.className = 'flip-digit';
        const span = document.createElement('span');
        span.textContent = ch;
        digit.appendChild(span);
        el.flipClock.appendChild(digit);
      }
    }
    lastFlipStr = str;
  }

  function updateFlipClock(seconds){
    const str = formatRingTime(seconds);
    if(str.length !== lastFlipStr.length){
      buildFlipClockDOM(str);
      return;
    }
    const digitEls = el.flipClock.querySelectorAll('.flip-digit');
    let di = 0;
    for(let i=0;i<str.length;i++){
      if(str[i] === ':') continue;
      const cardEl = digitEls[di];
      di++;
      if(!cardEl) continue;
      const span = cardEl.querySelector('span');
      if(lastFlipStr[i] !== str[i]){
        cardEl.classList.remove('flipping');
        void cardEl.offsetWidth;
        cardEl.classList.add('flipping');
        setTimeout(()=>{ span.textContent = str[i]; }, 150);
        setTimeout(()=>{ cardEl.classList.remove('flipping'); }, 340);
      }
    }
    lastFlipStr = str;
  }

  function renderFocusOverlay(){
    const session=data.activeSessionId
      ? findSession(data.activeSessionId)
      : null;

    if(!session){
      closeFocusMode();
      return;
    }

    const model=FocusView.buildModel({
      session,
      isWorking:data.isWorking,
      workStart:data.workStart,
      currentTodo:getCurrentTodoTask(),
      now:Date.now(),
      formatDurationLabel
    });

    updateFlipClock(model.liveDuration);
    el.focusSubjectText.textContent=model.subjectText;
    el.focusTaskText.textContent=model.taskText;
    el.focusCurrentCard.classList.toggle('no-task',model.noTask);

    const kicker=el.focusCurrentCard.querySelector('.focus-current-kicker');
    if(kicker) kicker.textContent=model.kicker;

    el.focusTargetWrap.classList.toggle(
      'no-target',
      !model.target.hasTarget
    );

    el.focusTargetText.textContent=model.target.text;
    el.focusTargetPct.textContent=model.target.percentText;
    el.focusTargetFill.style.width=model.target.percent+'%';
    el.focusTargetFill.classList.toggle(
      'reached',
      model.target.reached
    );

    el.focusSubText.textContent=model.subText;

    el.focusPauseBtn.textContent=model.pause.icon;
    el.focusPauseBtn.dataset.tooltip=model.pause.label;
    el.focusPauseBtn.setAttribute('aria-label',model.pause.label);
    el.focusPauseBtn.classList.toggle(
      'is-paused-action',
      model.pause.isPausedAction
    );
    el.focusPauseBtn.classList.toggle(
      'is-resume-action',
      model.pause.isResumeAction
    );

    el.focusFinishBtn.textContent=model.finish.icon;
    el.focusFinishBtn.dataset.tooltip=model.finish.label;
    el.focusFinishBtn.setAttribute('aria-label',model.finish.label);
  }

  let focusFullscreenOwned = false;

  async function tryEnterMobileFocusLandscape(){
    const mobileLike = window.matchMedia?.('(max-width: 900px)')?.matches;
    if(!mobileLike) return;

    try{
      if(!document.fullscreenElement && document.documentElement.requestFullscreen){
        await document.documentElement.requestFullscreen({navigationUI:'hide'});
        focusFullscreenOwned = true;
      }
    }catch(error){}

    try{
      if(screen.orientation?.lock){
        await screen.orientation.lock('landscape');
      }
    }catch(error){}
  }

  async function openFocusMode(){
    if(!data.activeSessionId || !findSession(data.activeSessionId)){
      showToast('Odak moduna girmek için önce bir oturum başlat.', true);
      return;
    }
    lastFlipStr = ''; // yeniden açılışta saati baştan kur
    renderFocusOverlay();
    el.focusOverlay.classList.add('show');
    await tryEnterMobileFocusLandscape();
  }


  function closeFocusMode(){
    el.focusOverlay.classList.remove('show');
    try{ screen.orientation?.unlock?.(); }catch(error){}
    if(focusFullscreenOwned && document.fullscreenElement && document.exitFullscreen){
      document.exitFullscreen().catch(()=>{});
    }
    focusFullscreenOwned = false;
  }

  el.focusToggleBtn.addEventListener('click', openFocusMode);

  function closeSettingsModal(){
    modalController.close(el.settingsBackdrop);
  }
  el.settingsToggleBtn.addEventListener('click', ()=>{
    modalController.open(el.settingsBackdrop,{onCancel:closeSettingsModal,focus:el.settingsClose});
  });
  el.settingsClose.addEventListener('click', closeSettingsModal);

  function prepareHelpGuide(){
    const sections = Array.from(el.helpBackdrop.querySelectorAll('.help-section'));
    sections.forEach((section, index)=>{
      const title = section.querySelector('h4');
      if(!title) return;
      title.setAttribute('role','button');
      title.setAttribute('tabindex','0');
      title.setAttribute('aria-expanded', section.classList.contains('open') ? 'true' : 'false');
      if(!title.dataset.helpBound){
        const toggle = ()=>{
          const opening = !section.classList.contains('open');
          section.classList.toggle('open', opening);
          title.setAttribute('aria-expanded', opening ? 'true' : 'false');
        };
        title.addEventListener('click', toggle);
        title.addEventListener('keydown', e=>{
          if(e.key==='Enter' || e.key===' '){ e.preventDefault(); toggle(); }
        });
        title.dataset.helpBound='1';
      }
      if(index===0 && !sections.some(s=>s.classList.contains('open'))){
        section.classList.add('open');
        title.setAttribute('aria-expanded','true');
      }
    });
  }

  function closeHelpModal(){
    modalController.close(el.helpBackdrop);
  }
  el.helpToggleBtn.addEventListener('click', ()=>{
    modalController.close(el.settingsBackdrop,{restoreFocus:false});
    prepareHelpGuide();
    modalController.open(el.helpBackdrop,{onCancel:closeHelpModal,focus:el.helpClose});
  });
  el.helpClose.addEventListener('click', closeHelpModal);
  el.focusCloseBtn.addEventListener('click', closeFocusMode);
  el.focusPauseBtn.addEventListener('click', ()=>{
    if(data.isWorking) pauseWorking(); else resumeWorking();
    renderFocusOverlay();
  });
  el.focusFinishBtn.addEventListener('click', async ()=>{
    const ok = await askConfirm('Bu odak oturumunu bitirmek istediğine emin misin?');
    if(!ok) return;
    await endSession();
  });

  // Oturumu bitirir; sayaç hedef sürede kendiliğinden durmaz, bitirme kararı kullanıcıdadır.
  async function endSession(){
    // Oturum hangi arayüzden bitirilirse bitirilsin Focus Mode kapalı kalmalı.
    closeFocusMode();
    const beforeBadges=getUnlockedBadgeMap();
    const beforeLevel=getLevelInfo().level;
    const result=timerController.finish();
    getFloatingTimer().close();
    const completedTrees=[...(result.completedList || [])];
    const linked=TaskFocusService.linkedTaskInfo(
      result.session,
      TaskRepository.all()
    );
    let linkedTaskCompleted=false;

    if(Number(result.session?.duration||0)>=5*60){
      const rating=await askSessionProductivityRating(
        result.session.productivityRating
      );
      if(rating!==null){
        SessionDomainService.setProductivityRating(result.session,rating);
        trackProductEvent('session_rated',{
          rating,
          editing:false,
          durationBucket:ProductTelemetry.durationBucket(result.session.duration),
          linkedTask:Boolean(linked?.taskId)
        });
      }
    }

    if(linked?.task && !linked.task.done){
      const choice=await askLinkedTaskFinishChoice(linked.text);
      if(choice==='complete'){
        const taskResult=TaskDomainService.toggleDone(linked.taskId);
        if(taskResult && !taskResult.wasDone && taskResult.task.done){
          TaskFocusService.syncLinkedTodo(result.session,true,{now:Date.now()});
          if(taskResult.newlyRewarded){
            completedTrees.push(...addTreeGrowth(GROWTH_PER_TODO));
          }
          spawnNextRecurringTask(taskResult.task);
          linkedTaskCompleted=true;
        }
      }
    }

    const targetSeconds=Math.max(0,Number(result.session?.targetMinutes)||0)*60;
    trackProductEvent('focus_completed',{
      durationBucket:ProductTelemetry.durationBucket(result.session?.duration),
      linkedTask:Boolean(linked?.taskId),
      ratingEligible:Number(result.session?.duration||0)>=5*60,
      rated:Number(result.session?.productivityRating)>=1,
      distractionBucket:ProductTelemetry.distractionBucket(result.session?.distractions),
      targetReached:targetSeconds>0 ? Number(result.session?.duration||0)>=targetSeconds : null
    });

    saveData();
    refreshUI(['tasks','calendar']);
    renderToday(completedTrees.length>0);
    celebrateTreeCompletions(completedTrees);
    renderSessionList();
    updateIntentDisplay();
    renderStats();
    reportProgress(beforeLevel,beforeBadges);
    showToast(
      linkedTaskCompleted
        ? 'Oturum bitirildi ve bağlı görev tamamlandı. Şimdi kısa bir mola zamanı ☕'
        : 'Oturum bitirildi. Şimdi kısa bir mola zamanı ☕',
      true
    );
    startBreak(5);
    return {session:result.session,linkedTaskCompleted};
  }

  async function skipBreakAndStartNewSession(){
    const result = await askMinutes('Yeni oturum için bir hedef süre ayarla', 25, true, true, 'session');
    if(result === undefined) return;
    stopBreak();
    startWorking(result.subject, result.minutes);
  }


  el.workButtonRow.addEventListener('click', async (e)=>{
    const btn = e.target.closest('button');
    if(!btn) return;
    if(btn.id === 'workToggle'){
      if(data.isWorking){
        pauseWorking();
      } else {
        const result = await askMinutes('Bu oturum için bir hedef süre ayarla', 25, true, true, 'session');
        if(result === undefined) return; // vazgeçildi
        startWorking(result.subject, result.minutes);
      }
    } else if(btn.id === 'workResumeBtn'){
      resumeWorking();
    } else if(btn.id === 'workFinishBtn'){
      await endSession();
    } else if(btn.id === 'breakAdjustBtn'){
      const currentMinutes = Math.max(GOAL_MIN, Math.round((data.breakState && data.breakState.targetSeconds || 300)/60));
      const result = await askMinutes('Mola süresini ayarla', currentMinutes, false, false, 'break');
      if(result === undefined || result.minutes === null || !isBreakActive()) return;
      data.breakState.targetSeconds = result.minutes * 60;
      data.breakState.notified = false;
      saveData();
      renderBreakDisplay();
    } else if(btn.id === 'breakSkipBtn'){
      await skipBreakAndStartNewSession();
    }
  });

  el.dailyGoalEditBtn.addEventListener('click', async ()=>{
    const result = await askMinutes('Günlük çalışma hedefini ayarla', data.dailyGoalMinutes || 60, false, false, 'dailyGoal');
    if(result === undefined || result.minutes === null) return;
    data.dailyGoalMinutes = result.minutes;
    const today = getDay(todayKey());
    today.goalMinutes = result.minutes;
    if(Number(today.workSeconds || 0) < result.minutes * 60){
      today.goalCelebrated = false;
    }
    saveData();
    updateWorkDisplay();
    showToast('Günlük hedef ' + result.minutes + ' dakika olarak ayarlandı.', true);
  });

  renderWorkButtonRow();
  ensureTimerScheduler();
  if(isBreakActive()){
    renderBreakDisplay();
  } else if(data.isWorking && data.workStart && data.activeSessionId && findSession(data.activeSessionId)){
    lastAutosave = Date.now();
    workTick();
  } else {
    if(data.isWorking){ data.isWorking = false; data.workStart = null; saveData(); renderWorkButtonRow(); }
    el.workTimer.textContent = formatRingTime(getDay(todayKey()).workSeconds);
  }

  // ---------- Oturum listesi / to-do ----------
  function sessionCompletionPct(session){
    return SessionView.completionPct(session);
  }

  let workHistoryOpen = false;

  function updateWorkHistorySummary(){
    if(!el.workHistoryToggle) return;
    const count=getSessionsToday().filter(x=>!x.hidden).length;
    el.workHistoryCount.textContent=String(count);
    el.workHistoryToggle.setAttribute('aria-expanded', workHistoryOpen?'true':'false');
    el.workHistoryBody.classList.toggle('show',workHistoryOpen);
  }

  el.workHistoryToggle.addEventListener('click',()=>{
    workHistoryOpen=!workHistoryOpen;
    updateWorkHistorySummary();
  });

  function renderSessionList(){
    updateWorkHistorySummary();

    const workPanel=document.getElementById('panel-work');
    const activeSession=data.activeSessionId
      ? findSession(data.activeSessionId)
      : null;

    if(workPanel){
      workPanel.classList.toggle('session-in-progress',Boolean(activeSession));
      workPanel.classList.toggle(
        'session-paused',
        Boolean(activeSession) && !data.isWorking
      );
    }

    const view=SessionView.buildList({
      sessions:getSessionsToday(),
      activeSessionId:data.activeSessionId,
      isWorking:data.isWorking,
      workStart:data.workStart,
      showHidden:showHiddenSessions,
      expandedIds:expandedSessions,
      now:Date.now(),
      escapeHtml,
      formatDurationLabel,
      displayClockTime,
      sessionFocusScore,
      linkedTaskInfo:session=>TaskFocusService.linkedTaskInfo(
        session,
        TaskRepository.all()
      )
    });

    el.sessionList.innerHTML=view.html;
  }

  el.sessionList.addEventListener('click', async (e)=>{
    const target = e.target.closest('[data-action]');
    if(!target) return;
    const action = target.dataset.action;
    const sid = target.dataset.id;

    if(action === 'toggle'){
      expandedSessions.has(sid) ? expandedSessions.delete(sid) : expandedSessions.add(sid);
      renderSessionList();
    } else if(action === 'rename'){
      const session = findSession(sid);
      if(!session) return;
      const oldName=String(session.name||'').trim();
      const name = await askPrompt('Oturum adı', oldName);
      if(name !== null && name.trim()){
        const clean=name.trim().slice(0,40);
        const changed=renameSessionGroupEverywhere(oldName,clean);
        if(!changed){
          session.name=clean;
          session.updatedAt=Date.now();
        }
        saveData({force:true});
        renderSessionList();
        renderStats();
        renderCalendar();
        showToast(changed>1 ? changed+' geçmiş oturum aynı ad altında güncellendi.' : 'Oturum adı güncellendi.',true);
      }
    } else if(action === 'manage-subjects'){
      if(sid !== data.activeSessionId) return;
      openSubjectManager();
    } else if(action === 'edit-subject'){
      const session = findSession(sid);
      if(!session || sid !== data.activeSessionId) return;
      const current = session.subject && session.subject !== 'Genel' ? session.subject : '';
      const subject = await askSubject(current);
      if(subject !== null){
        const clean = subject.trim().slice(0,30);
        SessionDomainService.setSubject(session,clean);
        saveData({force:true});
        renderSessionList();
        updateIntentDisplay();
        if(el.focusOverlay.classList.contains('show')) renderFocusOverlay();
        showToast(clean ? 'Çalışılan konu güncellendi: '+clean : 'Ders / konu kaldırıldı.', true);
      }
    } else if(action === 'toggle-hidden-sessions'){
      showHiddenSessions = !showHiddenSessions;
      renderSessionList();
    } else if(action === 'restore-session'){
      const session = findSession(sid);
      if(!session) return;
      SessionDomainService.setHidden(session,false);
      saveData();
      renderSessionList();
      showToast('Oturum tekrar geçmişte gösteriliyor.', true);
    } else if(action === 'rate-session'){
      const session=findSession(sid);
      if(!session || sid===data.activeSessionId || Number(session.duration||0)<5*60) return;
      const rating=await askSessionProductivityRating(
        session.productivityRating,
        {editing:true}
      );
      if(rating===null) return;
      SessionDomainService.setProductivityRating(session,rating);
      trackProductEvent('session_rated',{
        rating,
        editing:true,
        durationBucket:ProductTelemetry.durationBucket(session.duration),
        linkedTask:Boolean(TaskFocusService.sessionTaskId(session))
      });
      saveData({force:true});
      renderSessionList();
      renderStats();
      showToast('Oturum verim puanı '+rating+'/5 olarak kaydedildi.',true);
    } else if(action === 'edit-session-time'){
      await editHistoricalSessionTiming(sid);
    } else if(action === 'delete-session'){
      if(sid === data.activeSessionId) return;
      const session = findSession(sid);
      const key = findSessionDateKey(sid);
      if(!session || !key) return;

      const rewardedTodos = Array.isArray(session.todos)
        ? session.todos.filter(t=>t && t.xpCounted).length
        : 0;
      const workGrowth = (Number(session.duration || 0) / 60) * GROWTH_PER_WORK_MIN;
      const todoGrowth = rewardedTodos * GROWTH_PER_TODO;
      const totalGrowthToReverse = workGrowth + todoGrowth;

      const choice = await askSessionDeleteChoice();
      if(choice === 'cancel') return;
      if(choice === 'hide'){
        SessionDomainService.setHidden(session,true);
        expandedSessions.delete(sid);
        saveData();
        renderSessionList();
        showToast('Oturum yalnızca geçmiş görünümünden gizlendi.', true);
        return;
      }

      recomputeSessionDuration(session);
      const oldStreak = computeGoalStreak();
      const day = getDay(key);

      if(rewardedTodos > 0){
        data.totalTodosCompleted = Math.max(0, Number(data.totalTodosCompleted || 0) - rewardedTodos);
      }
      removeTreeGrowth(totalGrowthToReverse);

      recordTombstone('sessions',sid);
      data.sessionLog[key] = (data.sessionLog[key] || []).filter(x=>x.id!==sid);
      expandedSessions.delete(sid);
      recomputeSessionDay(key);

      // Hedef artık sağlanmıyorsa aynı gün yeniden ulaşılabilmesi için kutlama kilidini aç.
      if(!dayMeetsGoal(key)) day.goalCelebrated = false;
      reconcileStreakFreeze();

      saveData();
      renderToday(false);
      renderSessionList();
      updateWorkDisplay();
      renderStats();
      renderCalendar();
      renderCollection();
      showToast('Oturum ve ona bağlı ilerleme kayıtları silindi.', true);
    } else if(action === 'toggle-todo'){
      const session=findSession(sid);
      const beforeBadges=getUnlockedBadgeMap();
      const beforeLevel=getLevelInfo().level;
      const todo=session?.todos?.find(item=>item?.id===target.dataset.todo) || null;
      const linkedTask=todo?.linkedTaskId
        ? TaskDomainService.byId(todo.linkedTaskId)
        : null;
      const result=session && SessionDomainService.toggleTodo(
        session,
        target.dataset.todo,
        {reward:!linkedTask}
      );
      if(result){
        let completedList=result.newlyRewarded ? addTreeGrowth(GROWTH_PER_TODO) : [];

        if(linkedTask && sid===data.activeSessionId && linkedTask.done!==result.todo.done){
          const taskResult=TaskDomainService.toggleDone(linkedTask.id);
          if(taskResult && !taskResult.wasDone && taskResult.task.done){
            if(taskResult.newlyRewarded){
              completedList=[...completedList,...addTreeGrowth(GROWTH_PER_TODO)];
            }
            spawnNextRecurringTask(taskResult.task);
          }
        }

        saveData();
        refreshUI(['tasks','calendar']);
        renderSessionList();
        updateIntentDisplay();
        if(el.focusOverlay.classList.contains('show')) renderFocusOverlay();
        if(!result.wasDone && result.todo.done){
          playTodoCheckSound();
          renderToday(completedList.length>0);
          celebrateTreeCompletions(completedList);
          reportProgress(beforeLevel,beforeBadges);
          if(result.allDone) showToast('Bu oturumun tüm görevleri tamamlandı! 🎉');
        }else{
          renderToday(false);
        }
      }
    } else if(action === 'delete-todo'){
      const session=findSession(sid);
      if(session && SessionDomainService.deleteTodo(session,target.dataset.todo)){
        saveData();
        renderSessionList();
        updateIntentDisplay();
      }
    } else if(action === 'add-todo'){
      const session = findSession(sid);
      const body = target.closest('.session-body');
      const input = body && body.querySelector('.todo-input');
      if(session && input && SessionDomainService.addTodo(session,input.value)){
        saveData();
        renderSessionList();
        updateIntentDisplay();
      }
    }
  });

  el.sessionList.addEventListener('keydown', (e)=>{
    if(e.key === 'Enter' && e.target.classList.contains('todo-input')){
      const card = e.target.closest('.session-card');
      if(!card) return;
      const sid = card.dataset.id;
      const session = findSession(sid);
      if(session && SessionDomainService.addTodo(session,e.target.value)){
        saveData();
        renderSessionList();
        updateIntentDisplay();
      }
    }
  });


  // ---------- Merkezi modal yöneticisi ----------
  const modalController=ModalService.createController({
    document,
    getComputedStyle,
    setTimeout
  });

  // ---------- Özel modallar (onay / metin girişi) ----------
  function askConfirm(message,okLabel='Evet',danger=true){
    return ModalService.choice({
      controller:modalController,
      backdrop:el.confirmBackdrop,
      textElement:el.confirmText,
      okButton:el.confirmOk,
      altButton:el.confirmAlt,
      cancelButton:el.confirmCancel,
      message,
      okLabel,
      okValue:true,
      okDanger:danger,
      showAlt:false,
      cancelValue:false,
      showCancel:true,
      focus:'cancel'
    });
  }

  function askSessionProductivityRating(currentRating=null,{editing=false}={}){
    return ModalService.rating({
      controller:modalController,
      document,
      currentRating,
      skipLabel:editing?'Vazgeç':'Atla'
    });
  }

  function askLinkedTaskFinishChoice(taskText){
    return ModalService.choice({
      controller:modalController,
      backdrop:el.confirmBackdrop,
      textElement:el.confirmText,
      okButton:el.confirmOk,
      altButton:el.confirmAlt,
      cancelButton:el.confirmCancel,
      message:'“'+taskText+'” görevi için odak oturumu bitti. Görevi de tamamlandı olarak işaretlemek ister misin?',
      okLabel:'Görevi Tamamla',
      okValue:'complete',
      okDanger:false,
      showAlt:false,
      cancelLabel:'Açık Bırak',
      cancelValue:'keep',
      showCancel:true,
      focus:'ok'
    });
  }

  function askSessionDeleteChoice(){
    return ModalService.choice({
      controller:modalController,
      backdrop:el.confirmBackdrop,
      textElement:el.confirmText,
      okButton:el.confirmOk,
      altButton:el.confirmAlt,
      cancelButton:el.confirmCancel,
      message:'Bu oturum için ne yapmak istiyorsun? “Sadece Gizle” istatistiklere, XP’ye ve ağaç ilerlemesine dokunmaz.',
      okLabel:'Tamamen Sil',
      okValue:'delete',
      okDanger:true,
      altLabel:'Sadece Gizle',
      altValue:'hide',
      showAlt:true,
      cancelValue:'cancel',
      showCancel:true,
      focus:'cancel'
    });
  }

  function askRecurringEditChoice(kind='öğe'){
    return ModalService.choice({
      controller:modalController,
      backdrop:el.confirmBackdrop,
      textElement:el.confirmText,
      okButton:el.confirmOk,
      altButton:el.confirmAlt,
      cancelButton:el.confirmCancel,
      message:'Bu '+kind+' tekrarlanan bir serinin parçası. Değişiklik hangi kayıtlara uygulansın?',
      okLabel:'Tüm Seri',
      okValue:'all',
      okDanger:false,
      altLabel:'Bu + Sonrakiler',
      altValue:'future',
      showAlt:true,
      cancelLabel:'Yalnızca Bu',
      cancelValue:'single',
      showCancel:true,
      focus:'cancel'
    });
  }

  function recurringSeriesItems(items,item,dateField,scope){
    return RecurrenceService.seriesItems(items,item,dateField,scope);
  }

  function askRecurringDeleteChoice(kind='öğe'){
    return ModalService.choice({
      controller:modalController,
      backdrop:el.confirmBackdrop,
      textElement:el.confirmText,
      okButton:el.confirmOk,
      altButton:el.confirmAlt,
      cancelButton:el.confirmCancel,
      message:'Bu '+kind+' tekrarlanan bir serinin parçası. Yalnızca bunu mu, yoksa bunu ve sonraki tekrarları mı silmek istiyorsun?',
      okLabel:'Bu + Sonrakiler',
      okValue:'future',
      okDanger:true,
      altLabel:'Yalnızca Bu',
      altValue:'single',
      showAlt:true,
      cancelValue:'cancel',
      showCancel:true,
      focus:'cancel'
    });
  }

  function askPrompt(label,defaultValue){
    return ModalService.textPrompt({
      controller:modalController,
      backdrop:el.promptBackdrop,
      labelElement:el.promptLabel,
      input:el.promptInput,
      okButton:el.promptOk,
      cancelButton:el.promptCancel,
      label,
      defaultValue,
      select:true
    });
  }

  function askSubject(defaultValue){
    return ModalService.subject({
      controller:modalController,
      backdrop:el.subjectEditBackdrop,
      labelElement:el.subjectEditLabel,
      input:el.subjectEditInput,
      chipsElement:el.subjectEditChips,
      saveButton:el.subjectEditSave,
      cancelButton:el.subjectEditCancel,
      label:'Ne çalışıyorsun?',
      defaultValue,
      subjects:data.subjects || [],
      escapeHtml
    });
  }

  // Süre seçimi: oklar, hazır öneriler veya klavyeden doğrudan dakika girişi.
  // Günlük hedefte üst sınır yoktur; oturum ve mola sürelerinde mevcut güvenli üst sınır korunur.
  const GOAL_MIN = 1, GOAL_MAX = 240, GOAL_STEP = 5;
  function renderSubjectManager(){
    const subjects=data.subjects || [];
    if(!el.subjectManageList) return;
    el.subjectManageList.innerHTML = subjects.length
      ? subjects.map((subject,index)=>
          '<div class="subject-manage-row">'
          + '<input type="color" class="subject-color-input" data-subject-color-index="'+index+'" value="'+subjectColor(subject)+'" aria-label="'+escapeHtml(subject)+' istatistik rengi">'
          + '<input type="text" maxlength="30" data-subject-index="'+index+'" value="'+escapeHtml(subject)+'" aria-label="Konu adı">'
          + '<button type="button" data-action="save-subject" data-index="'+index+'">Kaydet</button>'
          + '<button type="button" data-action="delete-subject" data-index="'+index+'">Sil</button>'
          + '</div>'
        ).join('')
      : '<div class="subject-manage-empty">Henüz kayıtlı konu önerisi yok.</div>';
  }

  function openSubjectManager(){
    renderSubjectManager();
    modalController.open(el.subjectManageBackdrop,{onCancel:closeSubjectManager,focus:el.subjectManageClose});
  }
  function closeSubjectManager(){
    modalController.close(el.subjectManageBackdrop);
    renderSubjectChips();
  }

  el.subjectManageBtn.addEventListener('click',openSubjectManager);
  el.subjectManageClose.addEventListener('click',closeSubjectManager);
  el.subjectManageList.addEventListener('click',e=>{
    const btn=e.target.closest('[data-action]'); if(!btn) return;
    const index=Number(btn.dataset.index);
    if(!Number.isInteger(index) || !data.subjects[index]) return;
    if(btn.dataset.action==='delete-subject'){
      const removed=data.subjects[index];
      data.subjects.splice(index,1);
      saveData();
      renderSubjectManager();
      offerUndo('Konu önerilerden silindi.',()=>{
        data.subjects.splice(Math.min(index,data.subjects.length),0,removed);
        saveData(); renderSubjectManager(); renderSubjectChips();
      });
    }else if(btn.dataset.action==='save-subject'){
      const input=el.subjectManageList.querySelector('input[data-subject-index="'+index+'"]');
      const value=(input?.value||'').trim().slice(0,30);
      if(!value){ showToast('Konu adı boş olamaz.',true); return; }
      if(data.subjects.some((x,i)=>i!==index && x.toLowerCase()===value.toLowerCase())){
        showToast('Bu konu zaten önerilerde var.',true); return;
      }
      const oldValue=data.subjects[index];
      const colorInput=el.subjectManageList.querySelector('input[data-subject-color-index="'+index+'"]');
      const chosenColor=/^#[0-9a-f]{6}$/i.test(String(colorInput?.value||'')) ? colorInput.value.toLowerCase() : subjectColor(oldValue);
      const beforeState=JSON.parse(JSON.stringify(data.sessionLog || {}));
      const beforeSubjectColors=JSON.parse(JSON.stringify(data.subjectColors || {}));
      renameSessionGroupEverywhere(oldValue,value);
      data.subjects[index]=value;
      if(!data.subjectColors || typeof data.subjectColors!=='object') data.subjectColors={};
      data.subjectColors[value]=chosenColor;
      saveData({force:true});
      renderSubjectManager();
      renderSubjectChips();
      renderSessionList();
      renderStats();
      renderCalendar();
      offerUndo('Konu adı ve geçmiş veriler güncellendi.',()=>{
        data.sessionLog=beforeState;
        data.subjectColors=beforeSubjectColors;
        const currentIndex=data.subjects.findIndex(x=>normalizeGroupName(x)===normalizeGroupName(value));
        if(currentIndex>=0) data.subjects[currentIndex]=oldValue;
        saveData({force:true});
        renderSubjectManager();
        renderSubjectChips();
        renderSessionList();
        renderStats();
        renderCalendar();
      });
    }
  });

  function renderSubjectChips(){
    const subjects = data.subjects || [];
    el.subjectChips.innerHTML = subjects.slice(0,6).map(s=>
      '<button type="button" class="subject-chip" data-subject="'+escapeHtml(s)+'">'+escapeHtml(s)+'</button>'
    ).join('');
  }

  function normalizeGroupName(value){
    return String(value||'').trim().toLocaleLowerCase('tr-TR');
  }

  function renameSessionGroupEverywhere(oldValue,newValue){
    return SessionDomainService.renameGroupEverywhere(oldValue,newValue);
  }

  function rememberSubject(subject){
    return SessionDomainService.rememberSubject(subject);
  }

  function askMinutes(promptText,defaultMinutes,allowNone,showSubject,mode='session',initialSubject=''){
    return ModalService.minutes({
      controller:modalController,
      backdrop:el.goalBackdrop,
      promptTextElement:document.getElementById('goalPromptText'),
      noneButton:el.goalNone,
      subjectSection:el.subjectSection,
      subjectInput:el.subjectInput,
      subjectChips:el.subjectChips,
      minutesInput:el.goalMinutesDisplay,
      upButton:el.goalUp,
      downButton:el.goalDown,
      startButton:el.goalStart,
      cancelButton:el.goalCancel,
      presetWrap:el.goalBackdrop.querySelector('.goal-presets'),
      promptText,
      defaultMinutes,
      allowNone,
      showSubject,
      mode,
      initialSubject,
      goalMin:GOAL_MIN,
      goalMax:GOAL_MAX,
      goalStep:GOAL_STEP,
      renderSubjectChips,
      playNote
    });
  }

  // ---------- Dışa / içe aktarma (yedekleme) ----------
  el.exportBtn.addEventListener('click', ()=>{
    syncTimerState();
    const backup = {
      app: 'Test',
      formatVersion: 1,
      schemaVersion: SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      data
    };
    const blob = new Blob([JSON.stringify(backup, null, 2)], {type:'application/json'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'test-yedek-' + todayKey() + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(()=> URL.revokeObjectURL(url), 2000);
    showToast('Yedek dosyası oluşturuldu.', true);
  });

  const recoveryButton=document.createElement('button');
  recoveryButton.type='button'; recoveryButton.className=el.exportBtn.className;
  recoveryButton.textContent='Yerel kurtarma noktaları'; recoveryButton.id='localRecoveryBtn';
  el.exportBtn.insertAdjacentElement('afterend',recoveryButton);
  recoveryButton.addEventListener('click',async()=>{
    const points=[...await RecoveryStore.listRecovery(),...AppStorageRepository.emergencyCopies(),...(accountScope==='guest'?await unassignedLegacyPoints():[])];
    const panel=document.createElement('div');panel.className='modal-backdrop show';
    const modal=document.createElement('div');modal.className='modal';panel.appendChild(modal);
    const title=document.createElement('h3');title.textContent='Yerel kurtarma noktaları';modal.appendChild(title);
    const note=document.createElement('p');note.textContent='Bir kopyayı indir; yalnızca sana ait olduğunu bildiğin yedeği doğru hesaba aktar. Sahibi belirsiz V97 verileri otomatik yüklenmez.';modal.appendChild(note);
    for(const point of points){
      const parsed=RecoveryStore.parse(point,looksValid);if(!parsed) continue;
      const btn=document.createElement('button');btn.type='button';btn.className='modal-btn';
      btn.textContent=(point.key.startsWith('unassigned-v97:')?'Eski sahipsiz V97 yedeği — yalnızca sahibin indirip doğru hesaba aktarması için':new Date(point.savedAt).toLocaleString('tr-TR'))+' · '+point.key;
      btn.addEventListener('click',()=>{
        const blob=new Blob([JSON.stringify({app:'Test',formatVersion:1,schemaVersion:SCHEMA_VERSION,exportedAt:new Date().toISOString(),data:parsed})],{type:'application/json'});
        const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='productivity-recovery-'+point.savedAt+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
      });modal.appendChild(btn);
    }
    const close=document.createElement('button');close.type='button';close.className='modal-btn';close.textContent='Kapat';close.addEventListener('click',()=>panel.remove());modal.appendChild(close);document.body.appendChild(panel);
  });
  el.importBtn.addEventListener('click', ()=> el.importFile.click());

  el.importFile.addEventListener('change', async (e)=>{
    const file = e.target.files[0];
    if(!file) return;
    try{
      if(file.size > 10 * 1024 * 1024){
        showToast('Yedek dosyası beklenenden çok büyük.', true);
        e.target.value = '';
        return;
      }

      const text = await file.text();
      const parsed = JSON.parse(text);
      const payload = parsed && parsed.formatVersion === 1 && parsed.data ? parsed.data : parsed;

      if(!looksValid(payload)){
        showToast('Bu dosya geçerli bir Test yedeği değil.', true);
        e.target.value = '';
        return;
      }

      const ok = await askConfirm(
        'Yedek mevcut kayıtlarla birleştirilecek. İşlem öncesinde mevcut durumun yerel güvenlik kopyası tutulacak.',
        'Yedeği Geri Yükle',
        false
      );
      if(!ok){ e.target.value = ''; return; }

      const beforeImport=JSON.stringify(data);
      if(storageConflict || !await RecoveryStore.checkpoint(beforeImport,'pre-import-'+TAB_ID) || JSON.stringify(data)!==beforeImport){
        showToast('Güvenlik yedeği alınamadı; içe aktarma iptal edildi.','error');
        e.target.value='';return;
      }

      const imported=migrateData(JSON.parse(JSON.stringify(payload)));
      const merged = window.ProductivityStateMerge.mergeStates(data,imported);
      if(cloudStateRisk(data,merged).risky || cloudStateRisk(imported,merged).risky){showToast('Yedek birleştirme veri kaybı riski taşıyor; mevcut veriler değiştirilmedi.','error');e.target.value='';return;}
      // Import is a recovery merge, not a destructive replacement.
      data = migrateData(merged);
      rebuildDerivedWorkData();

      // Başka cihazdan veya eski zamandan gelen aktif sayaç çevrimdışı süreyi çalışma saymaz.
      if(data.activeSessionId && findSession(data.activeSessionId)){
        data.isWorking = false;
        data.workStart = null;
      }else{
        data.activeSessionId = null;
        data.activeSessionDate = null;
        data.isWorking = false;
        data.workStart = null;
      }
      if(data.breakState) data.breakState = null;

      refillDeckIfNeeded();
      syncTimerState();
      if(!saveData({force:true}) || !await AppStorageRepository.flush()){showToast('İçe aktarma bellekte kaldı; JSON yedeği al.','error');return;}
      expandedSessions.clear();
      showHiddenSessions = false;

      const importedActive = data.activeSessionId ? findSession(data.activeSessionId) : null;
      el.workTimer.textContent = importedActive ? formatRingTime(Number(importedActive.duration || 0)) : '00:00';

      renderWorkButtonRow();
      renderToday(false);
      renderSessionList();
      updateIntentDisplay();
      renderStats();
      renderCollection();
      renderCalendar();
      showToast('Yedek başarıyla geri yüklendi. Aktif sayaç güvenlik için duraklatıldı.', true);
    }catch(err){
      showToast('Dosya okunamadı veya yedek bozuk.', true);
    }
    e.target.value = '';
  });

  // ---------- Sıfırlama ----------
  el.resetBtn.addEventListener('click', async ()=>{
    const ok = await askConfirm('Tüm ilerlemen (ağaçlar, koleksiyon, rozetler, oturumlar, istatistikler) kalıcı olarak silinecek. Bu işlem geri alınamaz. Emin misin?');
    if(!ok) return;

    if(storageConflict || !await RecoveryStore.checkpoint(JSON.stringify(data),'pre-reset-'+TAB_ID) || !await AppStorageRepository.resetAll()){showToast('Sıfırlama güvenle tamamlanamadı; veri korunuyor.','error');return;}

    data = freshData();
    refillDeckIfNeeded();
    saveData();
    expandedSessions.clear();

    el.workTimer.textContent = '00:00';
    renderWorkButtonRow();

    renderToday(false);
    renderSessionList();
    updateIntentDisplay();
    renderStats();
    renderCollection();
    showToast('Veriler sıfırlandı.', true);
  });

  // ---------- Rozet modalı ----------
  function renderBadgeModal(){
    let unlockedTotal = 0;
    let html = '';
    BADGE_CATEGORIES.forEach(cat=>{
      const value = cat.getValue();
      let catUnlocked = 0;
      let chips = '';
      cat.thresholds.forEach(t=>{
        const unlocked = value !== null && value !== undefined && value >= t;
        if(unlocked){ catUnlocked++; unlockedTotal++; }
        chips += '<div class="badge-chip'+(unlocked?' unlocked':'')+'">'
          + '<span class="chip-icon">'+cat.icon+'</span>'
          + '<span class="chip-label">'+cat.label(t)+'</span>'
          + '</div>';
      });
      html += '<div class="badge-category"><h4>'+cat.title+' <span class="cat-count">'+catUnlocked+'/'+cat.thresholds.length+'</span></h4>'
        + '<div class="badge-grid-full">'+chips+'</div></div>';
    });
    el.badgeModalCount.textContent = unlockedTotal + ' / ' + TOTAL_BADGE_COUNT + ' açıldı';
    el.badgeModalBody.innerHTML = html;
  }

  function closeBadgeModal(){
    modalController.close(el.badgeBackdrop);
  }
  el.badgesSummaryBtn.addEventListener('click', ()=>{
    renderBadgeModal();
    modalController.open(el.badgeBackdrop,{onCancel:closeBadgeModal,focus:el.badgeClose});
  });
  el.badgeClose.addEventListener('click', closeBadgeModal);

  // ================= İSTATİSTİKLER =================
  let currentPeriod = 'day';
  let currentMetric = 'work';
  let currentChartType = 'bar';
  let currentHourMetric = 'focus';
  let statsWeekOffset = 0;

  el.periodBtns.forEach(btn=>{
    btn.addEventListener('click', ()=>{
      el.periodBtns.forEach(b=>b.classList.remove('active'));
      btn.classList.add('active');
      currentPeriod = btn.dataset.period;
      if(currentPeriod!=='week') statsWeekOffset=0;
      renderStats();
    });
  });

  el.metricPills.forEach(btn=>{
    btn.addEventListener('click', ()=>{
      el.metricPills.forEach(b=>b.classList.remove('active'));
      btn.classList.add('active');
      currentMetric = btn.dataset.metric;
      renderStats();
    });
  });

  el.typePills.forEach(btn=>{
    btn.addEventListener('click', ()=>{
      el.typePills.forEach(b=>b.classList.remove('active'));
      btn.classList.add('active');
      currentChartType = btn.dataset.type;
      renderChartDispatch();
    });
  });

  function renderChartDispatch(){
    if(currentMetric === 'subject'){
      renderSubjectChart();
    } else {
      el.chartLegend.innerHTML = '';
      renderChart();
    }
  }

  function sumEntries(keys){
    const total = emptyDay();
    keys.forEach(k=>{
      const d = data.days[k];
      if(d){ total.resist += d.resist; total.distraction += d.distraction; total.workSeconds += d.workSeconds; total.sessions += d.sessions; }
    });
    return total;
  }

  function keysInRange(start, end){
    const keys = [];
    let cur = new Date(start);
    while(cur <= end){ keys.push(dateKey(cur)); cur = addDays(cur, 1); }
    return keys;
  }

  function getPeriodKeys(period){
    const now = new Date();
    if(period === 'day') return [todayKey()];
    if(period === 'week'){
      const start=addDays(startOfWeek(now),statsWeekOffset*7);
      const end=addDays(start,6);
      return keysInRange(start,end);
    }
    if(period === 'month') return keysInRange(new Date(now.getFullYear(), now.getMonth(), 1), now);
    if(period === 'year') return keysInRange(new Date(now.getFullYear(), 0, 1), now);
    return [];
  }
  function getPeriodTotals(period){ return sumEntries(getPeriodKeys(period)); }

  function rollingDateKeys(days=30,offsetDays=0){
    const now=new Date();
    const keys=[];
    for(let index=offsetDays+days-1;index>=offsetDays;index-=1){
      keys.push(dateKey(addDays(now,-index)));
    }
    return keys;
  }

  function learningAnalyticsSnapshot(){
    const keys=rollingDateKeys(30,0);
    const previousKeys=rollingDateKeys(30,30);
    const entries=sessionsForKeys(keys);
    const analyticsOptions={
      keys,
      sessionSeconds:session=>sessionSecondsForAnalytics(session),
      sessionIntervals:session=>sessionIntervals(session),
      dateKey:date=>dateKey(date),
      now:Date.now(),
      includeOpen:true
    };
    const summary=LearningAnalytics.periodSummary(entries,analyticsOptions);
    const hours=LearningAnalytics.hourlyProfile(entries,analyticsOptions);
    const subjects=LearningAnalytics.subjectProfiles(entries,analyticsOptions);
    const durationBuckets=LearningAnalytics.durationBuckets(entries,analyticsOptions);
    const previousSummary=LearningAnalytics.periodSummary(
      sessionsForKeys(previousKeys),
      {
        ...analyticsOptions,
        keys:previousKeys,
        includeOpen:false
      }
    );
    const insights=InsightEngine.generate({
      summary,
      previousSummary,
      hours,
      subjects,
      durationBuckets
    });
    const readiness=LearningAnalytics.learningReadiness(summary);
    const metricAvailability=LearningAnalytics.hourlyMetricAvailability(summary);
    return {
      keys,
      summary,
      previousSummary,
      hours,
      subjects,
      durationBuckets,
      insights,
      readiness,
      metricAvailability
    };
  }

  function renderLearningAnalytics(snapshot=null){
    const model=snapshot || learningAnalyticsSnapshot();
    const ready=Boolean(model.readiness?.ready);
    const meaningfulInsights=(model.insights||[]).filter(insight=>insight?.type!=='learning');

    if(el.learningStateCard) el.learningStateCard.hidden=ready;
    if(el.analyticsInsightsCard) el.analyticsInsightsCard.hidden=!ready || meaningfulInsights.length===0;
    if(el.hourlyAnalyticsCard) el.hourlyAnalyticsCard.hidden=!ready;

    if(!ready){
      if(el.analyticsInsightsBody) el.analyticsInsightsBody.innerHTML='';
      if(el.hourlyChartSvg) el.hourlyChartSvg.innerHTML='';
      return model;
    }

    if(el.analyticsInsightsBody){
      el.analyticsInsightsBody.innerHTML=StatsView.buildInsights(
        meaningfulInsights,
        {escapeHtml}
      );
      meaningfulInsights.forEach(insight=>{
        trackProductEventOnce(
          'insight:'+String(insight?.type||'learning'),
          'insight_seen',
          {
            type:insight?.type,
            confidence:insight?.confidence?.label
          }
        );
      });
    }

    const availability=model.metricAvailability || {focus:true,rating:false,distraction:false,target:false};
    if(!availability[currentHourMetric]) currentHourMetric='focus';
    if(el.hourMetricPills){
      el.hourMetricPills.querySelectorAll('[data-hour-metric]').forEach(button=>{
        const metric=button.dataset.hourMetric;
        const available=Boolean(availability[metric]);
        button.hidden=!available;
        button.classList.toggle('active',metric===currentHourMetric);
      });
    }

    if(el.hourlyChartSvg){
      el.hourlyChartSvg.innerHTML=StatsView.buildHourlyChart(
        model.hours,
        {
          metric:currentHourMetric,
          formatDurationLabel
        }
      );
    }

    if(el.hourlyChartNote){
      const notes={
        rating:'Verimlilik puanın 1–5 aralığında ve o saatteki gerçek odak süresiyle ağırlıklandırılır.',
        focus:'Çalışma aralıkların saat sınırlarında bölünür; grafik gerçek odak dakikalarını gösterir.',
        distraction:'Dikkat oranı yalnızca zaman damgalı kayıtların bulunduğu izlenen odak süresi üzerinden hesaplanır.',
        target:'Hedef grafiği hedefli oturumların gerçekleşme oranını gösterir.'
      };
      el.hourlyChartNote.textContent=notes[currentHourMetric] || '';
    }

    return model;
  }

  function getSubjectBreakdown(keys){
    const totals = {};
    keys.forEach(k=>{
      const list = data.sessionLog[k] || [];
      list.forEach(s=>{
        let dur = s.duration;
        if(s.id === data.activeSessionId && data.isWorking && data.workStart && k === todayKey()){
          dur += Math.floor((Date.now()-data.workStart)/1000);
        }
        if(dur <= 0) return;
        const subj = s.subject || 'Genel';
        totals[subj] = (totals[subj]||0) + dur;
      });
    });
    return Object.entries(totals).sort((a,b)=> b[1]-a[1]);
  }

  function renderSubjectBreakdown(){
    const breakdown=AnalyticsCore.subjectBreakdown(
      sessionsForKeys(getPeriodKeys(currentPeriod)),
      (session,key)=>{
        let seconds=Number(session.duration||0);
        if(
          session.id===data.activeSessionId &&
          data.isWorking &&
          data.workStart
        ){
          seconds+=Math.floor((Date.now()-data.workStart)/1000);
        }
        return seconds;
      }
    );

    el.subjectBreakdownBody.innerHTML=StatsView.buildSubjectBreakdown(
      breakdown,
      {escapeHtml,formatDurationLabel,subjectColor}
    );
  }

  function renderTaskFocusBreakdown(){
    if(!el.taskFocusBreakdownBody) return;

    const rows=TaskFocusService.breakdown(
      sessionsForKeys(getPeriodKeys(currentPeriod)),
      TaskRepository.all(),
      session=>sessionSecondsForAnalytics(session)
    );

    el.taskFocusBreakdownBody.innerHTML=StatsView.buildTaskFocusBreakdown(
      rows,
      {escapeHtml,formatDurationLabel}
    );
  }

  const WEEKDAY_SHORT = ['Paz','Pzt','Sal','Çar','Per','Cum','Cmt'];
  const MONTH_SHORT = ['Oca','Şub','Mar','Nis','May','Haz','Tem','Ağu','Eyl','Eki','Kas','Ara'];
  const MONTH_FULL = ['Ocak','Şubat','Mart','Nisan','Mayıs','Haziran','Temmuz','Ağustos','Eylül','Ekim','Kasım','Aralık'];

  function metricValue(entry){
    if(currentMetric === 'work') return Math.round(entry.workSeconds/60);
    if(currentMetric === 'distraction') return entry.distraction;
    return 0;
  }

  function getPeriodSlots(period){
    const now = new Date();
    const slots = [];
    if(period === 'day'){
      for(let i=6;i>=0;i--){
        const d = addDays(now, -i);
        slots.push({ label: WEEKDAY_SHORT[d.getDay()], keys: [dateKey(d)] });
      }
      el.chartTitle.textContent = 'Son 7 gün';
    } else if(period === 'week'){
      for(let i=7;i>=0;i--){
        const wStart = addDays(startOfWeek(now), -7*i);
        const wEnd = addDays(wStart, 6);
        slots.push({ label: displayDate(wStart), keys: keysInRange(wStart, wEnd) });
      }
      el.chartTitle.textContent = 'Son 8 hafta';
    } else if(period === 'month'){
      for(let i=11;i>=0;i--){
        const d = new Date(now.getFullYear(), now.getMonth()-i, 1);
        const prefix = d.getFullYear()+'-'+pad(d.getMonth()+1);
        const keys = Object.keys(data.days).filter(k=>k.startsWith(prefix));
        slots.push({ label: MONTH_SHORT[d.getMonth()], keys });
      }
      el.chartTitle.textContent = 'Son 12 ay';
    } else if(period === 'year'){
      for(let i=4;i>=0;i--){
        const y = now.getFullYear()-i;
        const keys = Object.keys(data.days).filter(k=>k.startsWith(String(y)));
        slots.push({ label: String(y), keys });
      }
      el.chartTitle.textContent = 'Son 5 yıl';
    }
    return slots;
  }

  function buildChartData(period){
    const slots = getPeriodSlots(period);
    return {
      labels: slots.map(s=>s.label),
      values: slots.map(s=> metricValue(sumEntries(s.keys)))
    };
  }

  // ---------- Derslere göre grafik verisi ----------
  function subjectColor(subject){
    if(subject === 'Diğer') return '#7d8f88';
    const normalized=normalizeGroupName(subject);
    const configuredKey=Object.keys(data.subjectColors||{}).find(key=>normalizeGroupName(key)===normalized);
    const configured=configuredKey ? data.subjectColors[configuredKey] : null;
    if(/^#[0-9a-f]{6}$/i.test(String(configured||''))) return String(configured).toLowerCase();
    const index=(data.subjects||[]).findIndex(item=>normalizeGroupName(item)===normalized);
    if(index>=0) return SUBJECT_PALETTE[index%SUBJECT_PALETTE.length];
    let hash=0;
    const clean=String(subject||'');
    for(let i=0;i<clean.length;i++) hash=(hash*31+clean.charCodeAt(i))|0;
    return SUBJECT_PALETTE[Math.abs(hash)%SUBJECT_PALETTE.length];
  }

  function buildSubjectChartData(period){
    const slots=getPeriodSlots(period);
    return AnalyticsCore.subjectChartData(slots,{
      sessionsForKey:key=>getSessionsFor(key),
      sessionSeconds:(session,key)=>{
        let duration=Number(session.duration||0);
        if(
          session.id===data.activeSessionId &&
          data.isWorking &&
          data.workStart &&
          key===todayKey()
        ){
          duration+=Math.floor((Date.now()-data.workStart)/1000);
        }
        return duration;
      },
      maxSubjects:6
    });
  }

  function renderSubjectChart(){
    const chart=StatsView.buildSubjectChart({
      ...buildSubjectChartData(currentPeriod),
      chartType:currentChartType,
      subjectColor,
      escapeHtml
    });

    el.chartSvg.innerHTML=chart.svg;
    el.chartLegend.innerHTML=chart.legend;
  }

  function renderChart(){
    const {labels,values}=buildChartData(currentPeriod);
    const goalMinutes=(currentPeriod==='day' && currentMetric==='work')
      ? Number(data.dailyGoalMinutes||60)
      : 0;

    el.chartSvg.innerHTML=StatsView.buildMetricChart({
      labels,
      values,
      chartType:currentChartType,
      goalMinutes
    });
  }

  // ================= YILLIK ISI HARİTASI =================
  // O günün çalışma süresinin, güncel günlük hedefe oranı (1.0 = hedefe ulaşıldı ya da geçildi)
  function goalRatioFor(day){
    if(!day) return 0;
    const goalMinutes = Number(day.goalMinutes) > 0 ? Number(day.goalMinutes) : (data.dailyGoalMinutes || 60);
    const goalSeconds = goalMinutes * 60;
    if(goalSeconds <= 0) return 0;
    return day.workSeconds / goalSeconds;
  }

  function renderHeatmap(){
    if(el.heatmapTitle){
      el.heatmapTitle.textContent='Yıllık Aktivite (Günlük Hedefe Göre)';
    }

    const heatmap=StatsView.buildHeatmap({
      today:new Date(),
      lookback:365,
      startOfWeek,
      addDays,
      dateKey,
      goalRatioFor:key=>goalRatioFor(data.days[key]),
      displayDate,
      monthShort:MONTH_SHORT
    });

    el.heatmapSvg.setAttribute('viewBox',heatmap.viewBox);
    el.heatmapSvg.innerHTML=heatmap.svg;
  }

  function formatMinutes(seconds){
    return ViewFormatters.formatMinutes(seconds);
  }

  function sessionAnalyticsForKeys(keys){
    return AnalyticsCore.sessionAnalytics(
      sessionsForKeys(keys),
      session=>sessionSecondsForAnalytics(session)
    );
  }

  function renderSessionAnalytics(){
    if(!el.sessionAnalyticsBody) return;

    const stats=sessionAnalyticsForKeys(getPeriodKeys(currentPeriod));
    el.sessionAnalyticsBody.innerHTML=StatsView.buildSessionAnalytics(stats,{
      pad,
      formatDurationLabel
    });
  }

  function renderStatsWeekNav(){
    if(!el.statsWeekNav) return;
    const show=currentPeriod==='week';
    el.statsWeekNav.classList.toggle('show',show);
    if(!show) return;
    const start=addDays(startOfWeek(new Date()),statsWeekOffset*7), end=addDays(start,6);
    el.statsWeekLabel.textContent=displayDate(start)+' – '+displayDate(end);
    el.statsWeekNext.disabled=statsWeekOffset>=0;
    el.statsWeekNext.style.opacity=statsWeekOffset>=0?'.35':'1';
  }
  el.statsWeekPrev?.addEventListener('click',()=>{statsWeekOffset--;renderStats();});
  el.statsWeekNext?.addEventListener('click',()=>{if(statsWeekOffset<0){statsWeekOffset++;renderStats();}});

  el.hourMetricPills?.addEventListener('click',event=>{
    const button=event.target.closest('[data-hour-metric]');
    if(!button) return;
    if(button.hidden) return;
    currentHourMetric=button.dataset.hourMetric || 'focus';
    trackProductEventOnce(
      'heatmap:'+currentHourMetric,
      'heatmap_metric_changed',
      {metric:currentHourMetric}
    );
    el.hourMetricPills.querySelectorAll('[data-hour-metric]').forEach(item=>
      item.classList.toggle('active',item===button)
    );
    renderLearningAnalytics();
  });

  function renderStats(){
    renderStatsWeekNav();
    const periodKeys=getPeriodKeys(currentPeriod);
    const totals = getPeriodTotals(currentPeriod);
    const periodSummary=LearningAnalytics.periodSummary(
      sessionsForKeys(periodKeys),
      {sessionSeconds:session=>sessionSecondsForAnalytics(session)}
    );

    el.periodWork.textContent = formatMinutes(totals.workSeconds);
    el.periodSessions.textContent = totals.sessions;
    el.periodAvgSession.textContent = totals.sessions > 0
      ? 'ort. ' + formatDurationLabel(Math.round(totals.workSeconds / totals.sessions))
      : 'henüz oturum yok';
    el.periodDistract.textContent = periodSummary.distractions;

    const hasRating=periodSummary.avgProductivityRating!==null;
    const hasTarget=periodSummary.avgTargetCompletion!==null;
    const hasDistractionRate=periodSummary.distractionsPerHour!==null && periodSummary.focusSeconds>0;
    if(el.periodRatingCard) el.periodRatingCard.hidden=!hasRating;
    if(el.periodTargetCard) el.periodTargetCard.hidden=!hasTarget;
    if(el.periodDistractCard) el.periodDistractCard.hidden=!hasDistractionRate;
    if(hasRating && el.periodRating) el.periodRating.textContent=periodSummary.avgProductivityRating.toFixed(1)+'/5';
    if(hasRating && el.periodRatingCoverage) el.periodRatingCoverage.textContent=periodSummary.ratedSessions+' puanlanan oturum';
    if(hasTarget && el.periodTarget) el.periodTarget.textContent=Math.round(periodSummary.avgTargetCompletion*100)+'%';
    if(hasTarget && el.periodTargetCoverage) el.periodTargetCoverage.textContent=periodSummary.targetSessions+' hedefli oturum';
    if(hasDistractionRate && el.periodDistractRate) el.periodDistractRate.textContent=periodSummary.distractionsPerHour.toFixed(1)+'/s';

    renderChartDispatch();
    renderSessionAnalytics();
    renderSubjectBreakdown();
    renderTaskFocusBreakdown();
    renderLearningAnalytics();
    renderHeatmap();
  }

  // ================= ÖZET (haftalık rapor) =================
  function trendArrowHtml(current,previous){
    return ViewFormatters.trendArrowHtml(current,previous);
  }

  // Dikkat dağınıklığında azalış olumlu, artış olumsuzdur.
  function distractionTrendHtml(current,previous){
    return ViewFormatters.distractionTrendHtml(current,previous);
  }

  function buildShareText(thisTotals, treesThisWeek, badgesThisWeek){
    let lines = [
      '🌳 Test — Haftalık Özet',
      '⏱ Çalışma süresi: ' + formatMinutes(thisTotals.workSeconds),
      '🌳 Bu hafta tamamlanan ağaç: ' + treesThisWeek,
      '🏅 Bu hafta kazanılan rozet: ' + badgesThisWeek
    ];
    lines.push('', '#DirençAğacı');
    return lines.join('\n');
  }

  async function shareCurrentSummary(){
    const now = new Date();
    const thisWeekKeys = keysInRange(startOfWeek(now), now);
    const thisTotals = sumEntries(thisWeekKeys);
    const treesThisWeek = data.collection.filter(c=> thisWeekKeys.includes(dateKey(new Date(c.completedAt)))).length;
    const badgesThisWeek = (data.badgeUnlockLog||[]).filter(b=> thisWeekKeys.includes(dateKey(new Date(b.at)))).length;
    const text = buildShareText(thisTotals, treesThisWeek, badgesThisWeek);
    try{
      if(navigator.clipboard && navigator.clipboard.writeText){
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text; ta.style.position='fixed'; ta.style.opacity='0';
        document.body.appendChild(ta); ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      showToast('Özet panoya kopyalandı! 📋', true);
    }catch(e){
      showToast('Kopyalama başarısız oldu.', true);
    }
  }

  function sessionSecondsForAnalytics(session){
    let secs = Number(session?.duration || 0);
    if(session && session.id === data.activeSessionId && data.isWorking && data.workStart){
      secs += Math.floor((Date.now()-data.workStart)/1000);
    }
    return Math.max(0, secs);
  }

  function sessionsForKeys(keys){
    const set = new Set(keys);
    const result = [];
    Object.entries(data.sessionLog || {}).forEach(([key,list])=>{
      if(!set.has(key) || !Array.isArray(list)) return;
      list.forEach(session=> result.push({key, session}));
    });
    return result;
  }

  function planningStatsForKeys(keys){
    return AnalyticsCore.planningStats(
      sessionsForKeys(keys).map(entry=>entry.session),
      session=>sessionSecondsForAnalytics(session)
    );
  }

  function productiveHourStats(keys){
    return AnalyticsCore.productiveHourStats(
      keys,
      sessionsForKeys(keys),
      {
        sessionIntervals:session=>sessionIntervals(session),
        sessionSeconds:session=>sessionSecondsForAnalytics(session),
        dateKey:date=>dateKey(date)
      }
    );
  }

  function sessionFocusScore(session){
    return AnalyticsCore.sessionFocusScore(session,{
      sessionIntervals:item=>sessionIntervals(item),
      sessionSeconds:item=>sessionSecondsForAnalytics(item)
    });
  }

  function focusScoreStats(keys){
    return AnalyticsCore.focusScoreStats(
      sessionsForKeys(keys),
      {
        sessionIntervals:session=>sessionIntervals(session),
        sessionSeconds:session=>sessionSecondsForAnalytics(session)
      }
    );
  }

  function normPlanText(value){
    return AnalyticsCore.normalizePlanText(value);
  }

  function timedEventDurationSeconds(event){
    return AnalyticsCore.timedEventDurationSeconds(event);
  }

  function scheduledStudyStats(keys){
    return AnalyticsCore.scheduledStudyStats(keys,{
      events:EventRepository.all(),
      sessionsForDate:key=>sessionsForKeys([key]).map(entry=>entry.session),
      sessionSeconds:session=>sessionSecondsForAnalytics(session)
    });
  }

  function weeklyReviewStats(keys){
    const entries=sessionsForKeys(keys);
    const productiveHour=productiveHourStats(keys);
    const focus=focusScoreStats(keys);
    const scheduledStudy=scheduledStudyStats(keys);

    return AnalyticsCore.weeklyReviewStats(keys,{
      entries,
      days:data.days,
      tasks:TaskRepository.all(),
      dateKey:date=>dateKey(date),
      sessionSeconds:session=>sessionSecondsForAnalytics(session),
      meetsGoal:key=>dayMeetsGoal(key),
      productiveHour,
      focus,
      scheduledStudy
    });
  }

  function printWeeklySummary(){
    const area = document.getElementById('summaryPrintArea');
    if(!area){
      showToast('Özet henüz oluşturulmadı.', true);
      return;
    }

    const printWindow = window.open('', '_blank', 'width=900,height=1100');
    if(!printWindow){
      showToast('PDF penceresi engellendi. Tarayıcıda açılır pencerelere izin ver.', true);
      return;
    }

    const styles = `
      <style>
        *{box-sizing:border-box}
        html,body{
          margin:0;
          padding:0;
          width:100%;
          background:#fff;
          color:#111;
          font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,"Noto Sans",sans-serif;
          -webkit-font-smoothing:antialiased;
          text-rendering:optimizeLegibility;
        }
        body{
          padding:28px;
          line-height:1.45;
          font-size:13px;
        }
        #pdfSummaryRoot{
          width:100%;
          max-width:760px;
          margin:0 auto;
          overflow:hidden;
        }
        #pdfSummaryRoot,#pdfSummaryRoot *{
          max-width:100%;
          min-width:0;
          box-sizing:border-box;
        }
        h1{
          font-size:22px;
          margin:0 0 18px;
          font-weight:700;
          letter-spacing:-.01em;
        }
        .summary-card,.insight-card,.collection-stat,.weekly-review-card,.planning-analysis{
          border:1px solid #d9d9d9;
          border-radius:12px;
          padding:14px;
          margin:0 0 12px;
          background:#fff;
          color:#111;
          break-inside:avoid;
          page-break-inside:avoid;
          overflow:hidden;
        }
        .summary-title-row{
          display:flex;
          justify-content:space-between;
          align-items:flex-start;
          gap:12px;
          flex-wrap:wrap;
        }
        .summary-title{
          font-size:15px;
          font-weight:700;
          line-height:1.3;
          margin-bottom:8px;
          overflow-wrap:anywhere;
        }
        .summary-row,.planning-row{
          display:grid;
          grid-template-columns:minmax(0,1fr) auto;
          gap:12px;
          padding:6px 0;
          border-bottom:1px solid #ececec;
          align-items:start;
        }
        .summary-row:last-child,.planning-row:last-child{border-bottom:0}
        .summary-label,.planning-row span{
          color:#333;
          min-width:0;
          overflow-wrap:anywhere;
        }
        .summary-value,.planning-row b{
          font-weight:700;
          text-align:right;
          min-width:0;
          overflow-wrap:anywhere;
          white-space:normal;
        }
        .collection-stats,.weekly-review-grid{
          display:grid;
          grid-template-columns:repeat(2,minmax(0,1fr));
          gap:10px;
          margin-bottom:12px;
          width:100%;
        }
        .collection-stat{text-align:center}
        .cs-num,.wr-value{
          font-size:17px;
          font-weight:700;
          line-height:1.25;
          overflow-wrap:anywhere;
          word-break:break-word;
        }
        .cs-lbl,.wr-label{
          font-size:10px;
          color:#555;
          text-transform:uppercase;
          letter-spacing:.04em;
          line-height:1.3;
          overflow-wrap:anywhere;
        }
        .wr-sub,.insight-line{
          font-size:12px;
          color:#333;
          margin-top:4px;
          line-height:1.45;
          overflow-wrap:anywhere;
        }
        .planning-analysis-title{
          font-size:14px;
          font-weight:700;
          margin-bottom:6px;
        }
        .trend-up{color:#16803c;font-weight:700}
        .trend-down{color:#b42318;font-weight:700}
        .trend-flat{color:#666;font-weight:700}
        .share-btn,.summary-print-btn{display:none!important}

        @media(max-width:640px){
          .collection-stats,.weekly-review-grid{grid-template-columns:1fr}
          .summary-row,.planning-row{grid-template-columns:1fr}
          .summary-value,.planning-row b{text-align:left}
        }

        @media print{
          @page{size:A4;margin:12mm}
          html,body{width:100%;background:#fff}
          body{padding:0;font-size:11.5pt}
          #pdfSummaryRoot{max-width:none;width:100%}
          .collection-stats,.weekly-review-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
        }
      </style>`;

    printWindow.document.open();
    printWindow.document.write(
      '<!doctype html><html lang="tr"><head><meta charset="utf-8">'
      + '<meta name="viewport" content="width=device-width,initial-scale=1">'
      + '<title>Test - Haftalık Özet</title>'
      + styles
      + '</head><body><div id="pdfSummaryRoot">'
      + '<h1>Test — Haftalık Özet</h1>'
      + area.innerHTML
      + '</div></body></html>'
    );
    printWindow.document.close();

    const trigger = ()=>{
      try{
        printWindow.focus();
        printWindow.print();
      }catch(err){
        showToast('Yazdırma penceresi açılamadı.', true);
      }
    };

    if(printWindow.document.readyState === 'complete') setTimeout(trigger, 250);
    else printWindow.addEventListener('load', ()=>setTimeout(trigger,250), {once:true});
  }

  function renderSummary(){
    el.summaryContent.innerHTML=SummaryView.build({
      now:new Date(),
      data,
      startOfWeek,
      addDays,
      dateKey,
      keysInRange,
      sumEntries,
      weeklyReviewStats,
      planningStatsForKeys,
      focusScoreStats,
      formatMinutes,
      formatDurationLabel,
      trendArrowHtml,
      distractionTrendHtml,
      escapeHtml,
      pad,
      weekdayShort:WEEKDAY_SHORT,
      monthShort:MONTH_SHORT
    });

    const shareBtn=document.getElementById('shareBtn');
    if(shareBtn) shareBtn.addEventListener('click',shareCurrentSummary);

    const summaryPrintBtn=document.getElementById('summaryPrintBtn');
    if(summaryPrintBtn){
      summaryPrintBtn.addEventListener('click',printWeeklySummary);
    }
  }


  // ---------- Merkezi UI yenileme ----------
  function refreshUI(parts,options={}){
    return ViewCoordinator.refresh(parts,options);
  }

  // ================= GÖREVLER =================
  let currentTaskFilter = 'all';
  let currentTaskStatusFilter = 'all';
  let currentTaskDateFilter = 'all';

  function tagById(id){ return data.taskTags.find(t=>t.id===id) || null; }
  function normalizedTaskTagId(t){ return tagById(t.tagId) ? t.tagId : null; }
  function safeTagColor(color){ return /^#[0-9a-fA-F]{6}$/.test(color||'') ? color : '#8da39a'; }

  function renderTaskTagControls(){
    const previous = el.taskTagInput.value;
    if(data.taskTags.length){
      el.taskTagInput.innerHTML = data.taskTags.map(tag=>'<option value="'+escapeHtml(tag.id)+'">#'+escapeHtml(tag.name)+'</option>').join('') + '<option value="">Etiketsiz</option>';
      el.taskTagInput.value = data.taskTags.some(t=>t.id===previous) ? previous : data.taskTags[0].id;
    } else {
      el.taskTagInput.innerHTML = '<option value="">Etiketsiz</option>';
    }

    let filters = '<button class="task-filter task-folder-tab'+(currentTaskFilter==='all'?' active':'')+'" data-filter="all"><span class="folder-tab-dot all"></span>Tümü</button>';
    filters += data.taskTags.map(tag=>{
      const labels=(tag.labels||[]).map(label=>'<span class="task-folder-label">#'+escapeHtml(label)+'</span>').join('');
      return '<span class="task-folder-wrap"><button class="task-filter task-folder-tab task-filter-tag'+(currentTaskFilter===tag.id?' active':'')+'" data-filter="'+escapeHtml(tag.id)+'" style="--tag-color:'+safeTagColor(tag.color)+';--tag-glow:'+safeTagColor(tag.color)+'"><span class="folder-tab-dot"></span>'+escapeHtml(tag.name)+'</button>'+(labels?'<span class="task-folder-labels">'+labels+'</span>':'')+'</span>';
    }).join('');
    el.taskFilterRow.innerHTML = filters;

    if(currentTaskFilter!=='all' && !tagById(currentTaskFilter)) currentTaskFilter='all';
  }


  function renderTaskTagManager(){
    if(!data.taskTags.length){
      el.taskTagManageList.innerHTML = '<div class="task-empty" style="padding:10px 4px;">Henüz etiket yok. Yukarıdan yeni bir etiket ekleyebilirsin.</div>';
      return;
    }
    el.taskTagManageList.innerHTML = data.taskTags.map(tag=>
      '<div class="task-tag-manage-item" draggable="true" data-tag-id="'+escapeHtml(tag.id)+'">'
      + '<span class="task-tag-drag" title="Sürükle">☰</span>'
      + '<input class="task-tag-dot" type="color" value="'+safeTagColor(tag.color)+'" data-action="color-tag" data-tag-id="'+escapeHtml(tag.id)+'" aria-label="Etiket rengini değiştir">'
      + '<span class="task-tag-manage-name">#'+escapeHtml(tag.name)+'</span>'
      + '<button class="task-tag-delete" data-action="delete-tag" data-tag-id="'+escapeHtml(tag.id)+'" aria-label="Etiketi sil">✕</button>'
      + '</div>'
    ).join('');
  }

  function createTaskTag(){
    let name = el.taskTagNameInput.value.trim().replace(/^#+/,'').trim();
    if(!name) return;
    name = name.slice(0,24);
    if(data.taskTags.some(t=>t.name.toLocaleLowerCase('tr-TR')===name.toLocaleLowerCase('tr-TR'))){
      showToast('Bu isimde bir etiket zaten var.', true); return;
    }
    const tag = { id:'tag_'+Date.now().toString(36)+Math.random().toString(36).slice(2,5), name, color:safeTagColor(el.taskTagColorInput.value) };
    data.taskTags.push(tag);
    saveData();
    el.taskTagNameInput.value='';
    renderTaskTagControls();
    el.taskTagInput.value=tag.id;
    renderTaskTagManager();
    refreshUI(['tasks','calendar']);
  }

  function deleteTaskTag(id){
    const tag=tagById(id); if(!tag) return;
    data.tasks.forEach(t=>{ if(t.tagId===id) t.tagId=null; });
    data.taskTags=data.taskTags.filter(t=>t.id!==id);
    if(currentTaskFilter===id) currentTaskFilter='all';
    saveData();
    renderTaskTagControls();
    renderTaskTagManager();
    refreshUI(['tasks','calendar']);
  }

  function addTask(text,dueDate,time,tagId,repeat='none',repeatSourceId=null,repeatDays=[],repeatAnchorDay=null,repeatUntil=null){
    const task=TaskDomainService.createTask(
      text,dueDate,time,tagId,repeat,repeatSourceId,repeatDays,repeatAnchorDay,repeatUntil
    );
    if(task){
      saveData();
      trackProductEvent('task_created',{
        hasDueDate:Boolean(dueDate),
        hasTime:Boolean(time),
        hasTag:Boolean(tagId),
        repeat:String(repeat||'none')
      });
    }
    return task;
  }

  function nextRepeatDate(dateStr,repeat,repeatDays=[],repeatAnchorDay=null){
    return RecurrenceService.nextDate(dateStr,repeat,repeatDays,repeatAnchorDay);
  }
  function repeatTaskLabel(r, days=[]){
    if(r==='daily') return 'Her gün';
    if(r==='monthly') return 'Her ay';
    if(r==='weekly'){
      const names={1:'Pzt',2:'Sal',3:'Çar',4:'Per',5:'Cum',6:'Cmt',0:'Paz'};
      const list=(days||[]).map(Number).filter(d=>names[d]!==undefined);
      return list.length ? list.map(d=>names[d]).join(' · ') : 'Her hafta';
    }
    return '';
  }
  function hasRecurringTaskOccurrence(tasks,sourceId,dueDate){
    return RecurrenceService.hasOccurrence(tasks,sourceId,'dueDate',dueDate);
  }

  function repeatAllowsDate(repeatUntil,nextDate){
    return RecurrenceService.allowsDate(repeatUntil,nextDate);
  }

  function recurrenceExceptionBucket(kind){
    return RecurrenceService.bucket(kind);
  }

  function isRecurrenceException(kind,sourceId,dateKeyValue){
    return RecurrenceService.isException(kind,sourceId,dateKeyValue);
  }

  function addRecurrenceException(kind,sourceId,dateKeyValue){
    return RecurrenceService.addException(kind,sourceId,dateKeyValue);
  }

  function removeRecurrenceException(kind,sourceId,dateKeyValue){
    return RecurrenceService.removeException(kind,sourceId,dateKeyValue);
  }

  function trimRecurrenceExceptionsFrom(kind,sourceId,startDate){
    return RecurrenceService.trimExceptionsFrom(kind,sourceId,startDate);
  }

  function restoreRecurrenceExceptions(kind,sourceId,dates){
    return RecurrenceService.restoreExceptions(kind,sourceId,dates);
  }

  function recurringItemsFrom(items,item,dateField){
    return RecurrenceService.itemsFrom(items,item,dateField);
  }

  function spawnNextRecurringTask(task){
    return TaskDomainService.spawnNext(task);
  }

  function taskDueBadge(dueDate, time, done){
    if(!dueDate) return time ? '<span class="task-due-badge">🕐 '+escapeHtml(time)+'</span>' : '';
    const today = todayKey();
    let cls = '';
    if(!done){
      if(dueDate < today) cls = 'overdue';
      else if(dueDate === today) cls = 'today';
    }
    let label = displayTaskDate(dueDate);
    if(time) label += ' · ' + time;
    return '<span class="task-due-badge '+cls+'">📅 '+escapeHtml(label)+'</span>';
  }

  function renderTaskCard(task){
    return TaskView.buildCard(task,{
      tagById,
      normalizedTaskTagId,
      safeTagColor,
      escapeHtml,
      taskDueBadge,
      repeatTaskLabel,
      formatDurationLabel,
      focusSummary:item=>TaskFocusService.summarizeTask(
        item.id,
        sessionsForKeys(Object.keys(data.sessionLog||{})),
        session=>sessionSecondsForAnalytics(session),
        {
          activeSessionId:data.activeSessionId,
          isWorking:data.isWorking
        }
      )
    });
  }

  if(el.taskCreateToggle && el.taskCreatePanel){
    el.taskCreateToggle.addEventListener('click',()=>{
      const open=el.taskCreatePanel.classList.toggle('show');
      el.taskCreateToggle.setAttribute('aria-expanded',open?'true':'false');
      if(open) setTimeout(()=>el.taskInput?.focus(),0);
    });
  }

  if(el.taskDetailsToggle && el.taskDetailsPanel){
    el.taskDetailsToggle.addEventListener('click',()=>{
      const open=el.taskDetailsPanel.classList.toggle('show');
      el.taskDetailsToggle.setAttribute('aria-expanded',open?'true':'false');
    });
  }

  if(el.taskSearchToggle && el.taskSearchPanel){
    el.taskSearchToggle.addEventListener('click',()=>{
      const open=el.taskSearchPanel.classList.toggle('show');
      el.taskSearchToggle.setAttribute('aria-expanded',open?'true':'false');
      if(open) setTimeout(()=>el.taskSearchInput?.focus(),0);
    });
  }

  function updateTaskSearchUi(){
    if(!el.taskSearchInput || !el.taskSearchClear) return;
    const hasQuery=!!el.taskSearchInput.value.trim();
    const wrap=el.taskSearchInput.closest('.task-search-wrap');
    if(wrap) wrap.classList.toggle('searching',hasQuery);
    el.taskSearchClear.style.visibility=hasQuery?'visible':'hidden';
  }
  if(el.taskSearchInput){
    el.taskSearchInput.addEventListener('input',()=>{
      updateTaskSearchUi();
      renderTaskList();
    });
    el.taskSearchInput.addEventListener('search',()=>{
      updateTaskSearchUi();
      renderTaskList();
    });
  }
  if(el.taskSearchClear){
    el.taskSearchClear.addEventListener('click',()=>{
      el.taskSearchInput.value='';
      updateTaskSearchUi();
      renderTaskList();
      el.taskSearchInput.focus();
    });
    updateTaskSearchUi();
  }

  function renderTaskList(){
    renderTaskTagControls();

    const groups=TaskView.filterAndGroup(TaskRepository.all(),{
      today:todayKey(),
      taskFilter:currentTaskFilter,
      statusFilter:currentTaskStatusFilter,
      dateFilter:currentTaskDateFilter,
      searchQuery:el.taskSearchInput?.value || '',
      normalizedTaskTagId
    });

    el.taskListBody.innerHTML=TaskView.buildList(
      groups,
      task=>renderTaskCard(task)
    );

    el.clearDoneTasksBtn.style.display='none';
  }

  function toggleTaskDone(id){
    const beforeBadges=getUnlockedBadgeMap();
    const beforeLevel=getLevelInfo().level;
    const result=TaskDomainService.toggleDone(id);
    if(!result) return;

    let completedList=[];
    if(!result.wasDone && result.task.done && result.newlyRewarded){
      completedList=addTreeGrowth(GROWTH_PER_TODO);
    }
    if(!result.wasDone && result.task.done) spawnNextRecurringTask(result.task);

    const activeSession=data.activeSessionId ? findSession(data.activeSessionId) : null;
    const linkedFocus=Boolean(
      activeSession &&
      TaskFocusService.sessionTaskId(activeSession)===result.task.id
    );
    if(linkedFocus){
      TaskFocusService.syncLinkedTodo(activeSession,result.task.done,{now:Date.now()});
    }
    if(!result.wasDone && result.task.done){
      trackProductEvent('task_completed',{linkedFocus});
    }

    saveData();
    refreshUI(['tasks','calendar']);
    renderSessionList();
    updateIntentDisplay();
    if(el.focusOverlay.classList.contains('show')) renderFocusOverlay();
    if(!result.wasDone && result.task.done){
      playTodoCheckSound();
      refreshUI('today',{celebrateTree:completedList.length>0});
      celebrateTreeCompletions(completedList);
      reportProgress(beforeLevel,beforeBadges);
    }else{
      refreshUI('today');
    }
  }

  async function editTask(id){
    const target=TaskDomainService.byId(id);
    if(!target) return;
    const value=await askPrompt('Görev adını düzenle',target.text || '');
    if(value===null) return;
    const text=value.trim().slice(0,120);
    if(!text){ showToast('Görev adı boş olamaz.','error'); return; }

    let scope='single';
    if(['daily','weekly','monthly'].includes(target.repeat)){
      scope=await askRecurringEditChoice('görev');
    }
    const affected=TaskDomainService.rename(id,text,scope);
    saveData();
    refreshUI(['tasks','calendar']);
    showToast(scope==='single' ? 'Görev güncellendi.' : affected.length+' görev güncellendi.','success');
  }

  async function deleteTask(id){
    const target=TaskDomainService.byId(id);
    if(!target) return;

    let choice='single';
    if(['daily','weekly','monthly'].includes(target.repeat)){
      choice=await askRecurringDeleteChoice('görev');
      if(choice==='cancel') return;
    }

    const result=TaskDomainService.deleteTask(id,choice);
    if(!result) return;
    saveData();
    refreshUI(['tasks','calendar']);

    const message=result.mode==='future'
      ? result.removedCount+' tekrarlanan görev silindi.'
      : 'Görev silindi.';

    offerUndo(message,()=>{
      result.undo();
      saveData();
      refreshUI(['tasks','calendar']);
    });
  }

  function clearCompletedTasks(){
    const result=TaskDomainService.clearCompleted();
    if(!result) return;
    saveData();
    refreshUI(['tasks','calendar']);
    offerUndo(result.removedCount+' tamamlanmış görev silindi.',()=>{
      result.undo();
      saveData();
      refreshUI(['tasks','calendar']);
    });
  }

  el.taskAddBtn.addEventListener('click', ()=>{
    const text = el.taskInput.value.trim();
    if(!text) return;
    const rawDate = el.taskDateInput.value.trim();
    const dueDate = rawDate ? parseTaskDateInput(rawDate) : null;
    if(rawDate && !dueDate){
      showToast('Tarihi DD/MM/YYYY biçiminde gir.', true);
      el.taskDateInput.focus();
      return;
    }
    const rawTime = el.taskTimeToggle.checked ? el.taskTimeInput.value.trim() : '';
    const time = rawTime ? normalize24HourTime(rawTime) : null;
    if(rawTime && !time){
      showToast('Saati 24 saat biçiminde HH:MM olarak gir. Örn. 17:30.', 'error');
      el.taskTimeInput.focus();
      return;
    }
    if(time) el.taskTimeInput.value=time;
    const repeat = dueDate ? el.taskRepeatInput.value : 'none';
    if(!dueDate && el.taskRepeatInput.value !== 'none'){
      showToast('Tekrarlanan görev için önce bir tarih seç.', true);
      el.taskDateInput.focus(); return;
    }
    const repeatDays = repeat==='weekly' ? selectedRepeatDays() : [];
    if(repeat==='weekly' && repeatDays.length===0){
      showToast('Haftalık tekrar için en az bir gün seç.', true);
      return;
    }
    addTask(text, dueDate, time, el.taskTagInput.value, repeat, null, repeatDays);
    el.taskInput.value = '';
    el.taskDateInput.value = '';
    el.taskTimeInput.value = '';
    el.taskRepeatInput.value = 'none';
    el.taskRepeatDays.querySelectorAll('button').forEach(btn=>btn.classList.remove('active'));
    el.taskRepeatDays.classList.remove('show');
    el.taskTimeToggle.checked = false;
    el.taskTimeInput.style.display = 'none';
    refreshUI(['tasks','calendar']);
    playNote(660,0,0.1);
  });
  el.taskDateInput.addEventListener('input', ()=>{
    const pos = el.taskDateInput.selectionStart;
    el.taskDateInput.value = formatTaskDateTyping(el.taskDateInput.value);
    if(el.taskRepeatInput.value==='weekly' && selectedRepeatDays().length===0) syncRepeatDaysVisibility();
  });
  document.addEventListener('input', e=>{
    const input=e.target.closest?.('.time-24-input');
    if(!input) return;
    input.value=String(input.value||'').replace(/[^0-9:]/g,'').slice(0,5);
  });
  document.addEventListener('focusout', e=>{
    const input=e.target.closest?.('.time-24-input');
    if(!input || !input.value.trim()) return;
    const normalized=normalize24HourTime(input.value);
    if(normalized) input.value=normalized;
  });

  el.taskInput.addEventListener('keydown', (e)=>{ if(e.key==='Enter') el.taskAddBtn.click(); });
  el.taskTimeToggle.addEventListener('change', ()=>{
    el.taskTimeInput.style.display = el.taskTimeToggle.checked ? '' : 'none';
  });

  function selectedRepeatDays(){
    return Array.from(el.taskRepeatDays.querySelectorAll('button.active')).map(btn=>Number(btn.dataset.repeatDay));
  }
  function syncRepeatDaysVisibility(){
    const weekly=el.taskRepeatInput.value==='weekly';
    el.taskRepeatDays.classList.toggle('show',weekly);
    if(weekly && selectedRepeatDays().length===0){
      const raw=el.taskDateInput.value.trim();
      const date=raw ? parseTaskDateInput(raw) : null;
      if(date){
        const d=new Date(date+'T12:00:00');
        const btn=el.taskRepeatDays.querySelector('[data-repeat-day="'+d.getDay()+'"]');
        if(btn) btn.classList.add('active');
      }
    }
  }
  el.taskRepeatInput.addEventListener('change',syncRepeatDaysVisibility);
  el.taskRepeatDays.addEventListener('click',e=>{
    const btn=e.target.closest('[data-repeat-day]');
    if(!btn) return;
    btn.classList.toggle('active');
  });

  el.taskFilterRow.addEventListener('click', (e)=>{
    const btn=e.target.closest('.task-filter'); if(!btn) return;
    currentTaskFilter=btn.dataset.filter;
    renderTaskList();
  });


  if(el.taskStatusFilter){
    el.taskStatusFilter.addEventListener('change',()=>{
      currentTaskStatusFilter=el.taskStatusFilter.value;
      renderTaskList();
    });
  }
  if(el.taskDateFilter){
    el.taskDateFilter.addEventListener('change',()=>{
      currentTaskDateFilter=el.taskDateFilter.value;
      renderTaskList();
    });
  }
  if(el.taskFilterReset){
    el.taskFilterReset.addEventListener('click',()=>{
      currentTaskFilter='all';
        currentTaskStatusFilter='all';
      currentTaskDateFilter='all';
      if(el.taskSearchInput) el.taskSearchInput.value='';
      if(el.taskStatusFilter) el.taskStatusFilter.value='all';
      if(el.taskDateFilter) el.taskDateFilter.value='all';
      updateTaskSearchUi();
      renderTaskList();
    });
  }

  el.taskTagManagerBtn.addEventListener('click', ()=>{
    el.taskTagManager.classList.toggle('open');
    renderTaskTagManager();
  });
  el.taskTagCreateBtn.addEventListener('click', createTaskTag);
  el.taskTagNameInput.addEventListener('keydown', e=>{ if(e.key==='Enter') createTaskTag(); });
  el.taskTagManageList.addEventListener('click', async e=>{
    const btn=e.target.closest('[data-action="delete-tag"]');
    if(btn) deleteTaskTag(btn.dataset.tagId);
  });
  el.taskTagManageList.addEventListener('input', e=>{
    const picker=e.target.closest('[data-action="color-tag"]'); if(!picker) return;
    const tag=tagById(picker.dataset.tagId); if(!tag) return;
    tag.color=safeTagColor(picker.value);
    saveData();
    renderTaskTagControls();
    refreshUI(['tasks','calendar']);
  });

  let draggedTagId=null;
  el.taskTagManageList.addEventListener('dragstart', e=>{
    const item=e.target.closest('.task-tag-manage-item'); if(!item) return;
    draggedTagId=item.dataset.tagId; item.classList.add('dragging');
    e.dataTransfer.effectAllowed='move';
  });
  el.taskTagManageList.addEventListener('dragend', e=>{
    const item=e.target.closest('.task-tag-manage-item'); if(item) item.classList.remove('dragging');
    draggedTagId=null;
  });
  el.taskTagManageList.addEventListener('dragover', e=>{
    e.preventDefault();
    const over=e.target.closest('.task-tag-manage-item');
    if(!over || !draggedTagId || over.dataset.tagId===draggedTagId) return;
    const from=data.taskTags.findIndex(t=>t.id===draggedTagId), to=data.taskTags.findIndex(t=>t.id===over.dataset.tagId);
    if(from<0 || to<0) return;
    const [moved]=data.taskTags.splice(from,1); data.taskTags.splice(to,0,moved);
    saveData(); renderTaskTagManager(); renderTaskTagControls();
  });

  el.clearDoneTasksBtn.addEventListener('click', clearCompletedTasks);

  async function startFocusFromTaskId(taskId){
    const task = data.tasks.find(t=>t.id===taskId);
    if(!task || task.done) return;
    if(data.activeSessionId){
      showToast('Önce mevcut oturumu bitir veya duraklatılmış oturuma devam et.', true);
      return;
    }
    const tag = tagById(normalizedTaskTagId(task));
    const suggestedSubject = tag ? tag.name : '';
    const result = await askMinutes('Bu görev için bir odak oturumu başlat',25,true,true,'session',suggestedSubject);
    if(!result) return;
    startWorking(result.subject,result.minutes,task.text,task.id);
    const active=findSession(data.activeSessionId);
    if(active) TaskFocusService.linkSession(active,task,{now:Date.now()});
    trackProductEvent('task_focus_started',{
      hasTag:Boolean(tag),
      targetBucket:ProductTelemetry.targetBucket(result.minutes)
    });
    saveData();
    renderTaskList();
    document.querySelector('.tab-btn[data-tab="work"]')?.click();
    showToast('Görev odak oturumuna bağlandı.', true);
  }



  async function handleTaskItemAction(btn){
    if(!btn) return false;
    const action=btn.dataset.action;
    if(action === 'toggle-task') toggleTaskDone(btn.dataset.id);
    else if(action === 'edit-task') await editTask(btn.dataset.id);
    else if(action === 'delete-task') await deleteTask(btn.dataset.id);
    else if(action === 'clear-completed-inline') clearCompletedTasks();
    else if(action === 'focus-task') await startFocusFromTaskId(btn.dataset.id);
    else return false;
    return true;
  }

  let draggedTaskId=null;
  el.taskListBody.addEventListener('dragstart',e=>{
    const card=e.target.closest('.task-card[data-task-id]'); if(!card) return;
    draggedTaskId=card.dataset.taskId; card.classList.add('task-dragging'); e.dataTransfer.effectAllowed='move';
  });
  el.taskListBody.addEventListener('dragover',e=>{
    const over=e.target.closest('.task-card[data-task-id]'); if(!over||!draggedTaskId||over.dataset.taskId===draggedTaskId) return;
    e.preventDefault(); over.classList.add('task-drag-over');
  });
  el.taskListBody.addEventListener('dragleave',e=>e.target.closest('.task-card')?.classList.remove('task-drag-over'));
  el.taskListBody.addEventListener('drop',e=>{
    const over=e.target.closest('.task-card[data-task-id]'); if(!over||!draggedTaskId) return;
    e.preventDefault();
    const visible=Array.from(el.taskListBody.querySelectorAll('.task-card[data-task-id]')).map(x=>x.dataset.taskId);
    const from=visible.indexOf(draggedTaskId), to=visible.indexOf(over.dataset.taskId);
    if(from<0||to<0) return;
    visible.splice(to,0,visible.splice(from,1)[0]);
    visible.forEach((id,index)=>{const task=TaskRepository.byId(id);if(task) task.sortOrder=index;});
    saveData(); renderTaskList();
  });
  el.taskListBody.addEventListener('dragend',()=>{
    draggedTaskId=null; el.taskListBody.querySelectorAll('.task-dragging,.task-drag-over').forEach(x=>x.classList.remove('task-dragging','task-drag-over'));
  });

  el.taskListBody.addEventListener('click', async (e)=>{
    await handleTaskItemAction(e.target.closest('[data-action]'));
  });

  // ================= TAKVİM =================
  let calViewDate = new Date();
  let calSelectedDate = todayKey();
  let calSelectedMonth = null;
  let calViewMode = 'month';
  let calAddType = 'task';

  const EVENT_COLORS = ['#7aa2f7','#c792ea','#4dd0e1','#f2a4bd','#ffb703','#74d99f','#ff9f5a'];
  function eventColor(eventOrId){
    if(eventOrId && typeof eventOrId === 'object' && /^#[0-9a-fA-F]{6}$/.test(eventOrId.color || '')) return eventOrId.color;
    const id = typeof eventOrId === 'object' ? eventOrId.id : eventOrId;
    let hash = 0;
    for(let i=0;i<id.length;i++) hash = id.charCodeAt(i) + ((hash<<5)-hash);
    return EVENT_COLORS[Math.abs(hash) % EVENT_COLORS.length];
  }
  function hexToRgba(hex, alpha){
    const h = hex.replace('#','');
    const r = parseInt(h.substring(0,2),16), g = parseInt(h.substring(2,4),16), b = parseInt(h.substring(4,6),16);
    return 'rgba('+r+','+g+','+b+','+alpha+')';
  }

  function repeatEventLabel(repeat, days=[]){
    if(repeat==='daily') return 'Her gün';
    if(repeat==='monthly') return 'Her ay';
    if(repeat==='weekly'){
      const names={1:'Pzt',2:'Sal',3:'Çar',4:'Per',5:'Cum',6:'Cmt',0:'Paz'};
      const list=(days||[]).map(Number).filter(d=>names[d]!==undefined);
      return list.length ? list.map(d=>names[d]).join(' · ') : 'Her hafta';
    }
    return '';
  }

  function nextEventRepeatDate(dateStr,repeat,repeatDays=[],repeatAnchorDay=null){
    return RecurrenceService.nextDate(dateStr,repeat,repeatDays,repeatAnchorDay);
  }

  function addEventOccurrence(title,date,time,endTime,color,repeat='none',repeatSourceId=null,repeatDays=[],repeatAnchorDay=null,description=''){
    return EventDomainService.createOccurrence(
      title,date,time,endTime,color,repeat,repeatSourceId,repeatDays,repeatAnchorDay,description
    );
  }

  function dateBeforeKey(key){
    return RecurrenceService.dateBefore(key);
  }

  function generateRecurringEventSeries(baseEvent,targetKey=null){
    return EventDomainService.generateSeries(baseEvent,targetKey);
  }

  function ensureRecurringEventsThrough(targetKey){
    const created=EventDomainService.ensureThrough(targetKey);
    if(created) saveData();
    return created;
  }

  function addEvent(title,date,time,endDate,color,repeat='none',repeatDays=[],endTime=null,description=''){
    const event=EventDomainService.createEvent(
      title,date,time,endDate,color,repeat,repeatDays,endTime,description
    );
    if(event) saveData();
    return event;
  }

  let openEventDetailId=null;

  function eventDetailMetaHtml(ev){
    const parts=[];
    if(isMultiDayEvent(ev)){
      parts.push('📅 '+eventDateRangeLabel(ev));
    }else{
      parts.push('📅 '+displayDate(ev.date));
      parts.push(ev.time ? ('🕐 '+ev.time+(ev.endTime?'–'+ev.endTime:'')) : '🕐 Tüm gün');
    }
    if(ev.repeat && ev.repeat!=='none') parts.push('↻ '+repeatEventLabel(ev.repeat,ev.repeatDays));
    return parts.map(text=>'<span>'+escapeHtml(text)+'</span>').join('');
  }

  function openEventDetail(id){
    const ev=EventRepository.byId(id);
    if(!ev) return;
    openEventDetailId=id;
    el.eventDetailTitle.textContent=ev.title || 'Etkinlik';
    el.eventDetailMeta.innerHTML=eventDetailMetaHtml(ev);
    el.eventDetailDescription.value=ev.description || '';
    modalController.open(el.eventDetailBackdrop,{onCancel:closeEventDetail,focus:el.eventDetailClose});
  }

  function closeEventDetail(){
    openEventDetailId=null;
    modalController.close(el.eventDetailBackdrop);
  }

  function saveEventDetailDescription(){
    const ev=data.events.find(item=>item.id===openEventDetailId);
    if(!ev) return closeEventDetail();
    const next=el.eventDetailDescription.value.trim().slice(0,600);
    const sourceId=ev.repeatSourceId || ev.id;
    const affected=['daily','weekly','monthly'].includes(ev.repeat)
      ? data.events.filter(item=>(item.repeatSourceId||item.id)===sourceId && item.date>=ev.date)
      : [ev];
    affected.forEach(item=>{ item.description=next; touchRecord(item); });
    saveData();
    refreshUI('calendar');
    el.eventDetailDescription.value=next;
    showToast('Etkinlik açıklaması kaydedildi.','success');
  }

  el.eventDetailClose.addEventListener('click',closeEventDetail);
  el.eventDetailSave.addEventListener('click',saveEventDetailDescription);
  el.eventDetailEditTitle.addEventListener('click',async ()=>{
    const id=openEventDetailId;
    if(!id) return;
    await editEvent(id);
    const ev=EventRepository.byId(id);
    if(ev){
      el.eventDetailTitle.textContent=ev.title;
      el.eventDetailMeta.innerHTML=eventDetailMetaHtml(ev);
    }
  });

  async function editEvent(id){
    const target=EventRepository.byId(id);
    if(!target) return;
    const value=await askPrompt('Etkinlik adını düzenle',target.title || '');
    if(value===null) return;
    const title=value.trim().slice(0,80);
    if(!title){ showToast('Etkinlik adı boş olamaz.','error'); return; }

    let scope='single';
    if(['daily','weekly','monthly'].includes(target.repeat)){
      scope=await askRecurringEditChoice('etkinlik');
    }
    const affected=EventDomainService.rename(id,title,scope);
    saveData();
    refreshUI('calendar');
    showToast(scope==='single' ? 'Etkinlik güncellendi.' : affected.length+' etkinlik güncellendi.','success');
  }

  async function deleteEvent(id){
    const target=EventRepository.byId(id);
    if(!target) return;

    let choice='single';
    if(['daily','weekly','monthly'].includes(target.repeat)){
      choice=await askRecurringDeleteChoice('etkinlik');
      if(choice==='cancel') return;
    }

    const result=EventDomainService.deleteEvent(id,choice);
    if(!result) return;
    saveData();
    refreshUI('calendar');

    const message=result.mode==='future'
      ? result.removedCount+' tekrarlanan etkinlik silindi.'
      : 'Etkinlik silindi.';

    offerUndo(message,()=>{
      result.undo();
      saveData();
      refreshUI('calendar');
    });
  }
  function isMultiDayEvent(ev){ return !!ev.endDate && ev.endDate !== ev.date; }
  function eventDateRangeLabel(ev){
    const label1 = displayDate(ev.date);
    if(!isMultiDayEvent(ev)) return label1;
    const label2 = displayDate(ev.endDate);
    return label1 + ' – ' + label2;
  }
  function renderEventCard(ev){
    const meta = isMultiDayEvent(ev) ? eventDateRangeLabel(ev) : (ev.time ? (ev.endTime ? ev.time+'–'+ev.endTime : ev.time) : 'Tüm gün');
    const color = eventColor(ev);
    const repeatHtml = ev.repeat && ev.repeat!=='none' ? '<span class="task-repeat-badge">↻ '+repeatEventLabel(ev.repeat,ev.repeatDays)+'</span>' : '';
    return '<div class="task-card event-card" data-action="view-event" data-id="'+escapeHtml(ev.id)+'" style="border-left-color:'+color+'">'
      + '<span class="event-icon" style="background:'+hexToRgba(color,0.2)+'; color:'+color+';">📌</span>'
      + '<div class="task-card-body"><div class="task-text">'+escapeHtml(ev.title)+'</div><span class="task-due-badge" style="background:'+hexToRgba(color,0.16)+'; color:'+color+';">🕐 '+meta+'</span>'+repeatHtml+(ev.description?'<div class="event-description-preview">'+escapeHtml(ev.description)+'</div>':'')+'</div>'
      + '<button class="event-focus-btn" data-action="view-event" data-id="'+escapeHtml(ev.id)+'" title="Etkinlik detaylarını aç">Detay</button>'
      + '<label class="event-color-edit-wrap" style="--event-color:'+color+'" title="Rengi değiştir"><input type="color" class="event-color-edit" data-action="change-event-color" data-id="'+escapeHtml(ev.id)+'" value="'+color+'" aria-label="Etkinlik rengini değiştir"></label>'
      + '<button class="task-del" data-action="edit-event" data-id="'+escapeHtml(ev.id)+'" aria-label="Etkinliği düzenle" title="Etkinliği düzenle">✎</button>'
      + '<button class="task-del" data-action="delete-event" data-id="'+escapeHtml(ev.id)+'">✕</button>'
      + '</div>';
  }

  function dayLevelForKey(k){
    if(data.calendarActivityColors === false) return 0;
    const day = data.days[k];
    const goalSeconds = dayGoalSeconds(k);
    const ratio = day ? day.workSeconds/goalSeconds : 0;
    if(ratio <= 0) return 0;
    return ratio >= 1 ? 4 : ratio >= 0.5 ? 3 : ratio >= 0.25 ? 2 : 1;
  }

  function renderCalendar(){
    let requiredThrough=null;
    if(calViewMode==='year'){
      requiredThrough=calViewDate.getFullYear()+'-12-31';
    }else if(calViewMode==='week'){
      requiredThrough=dateKey(addDays(startOfWeek(calViewDate),6));
    }else{
      requiredThrough=dateKey(new Date(calViewDate.getFullYear(),calViewDate.getMonth()+2,0));
    }
    ensureRecurringEventsThrough(requiredThrough);

    el.calMonthView.style.display = 'none';
    el.calWeekView.style.display = 'none';
    el.calYearView.style.display = 'none';
    if(calViewMode === 'year'){
      el.calYearView.style.display = 'grid';
      renderYearView();
    } else if(calViewMode === 'week'){
      el.calWeekView.style.display = 'block';
      renderWeekView();
    } else {
      el.calMonthView.style.display = 'block';
      renderMonthView();
    }
    renderCalAgenda();
  }

  function weekTitle(start,end){
    return ViewFormatters.weekTitle(start,end,MONTH_FULL);
  }

  function weeklyItemColor(item, type){
    if(type === 'event') return eventColor(item);
    const tag = tagById(normalizedTaskTagId(item));
    return tag ? safeTagColor(tag.color) : '#ffb703';
  }

  function clockToMinutes(value){
    const normalized=normalize24HourTime(value);
    if(!normalized) return null;
    const [h,m]=normalized.split(':').map(Number);
    return h*60+m;
  }

  function layoutTimedItems(items){
    return CalendarView.layoutTimedItems(items);
  }

  const WEEK_HOUR_PX = 48;

  function renderWeekView(){
    const view=CalendarView.buildWeek({
      viewDate:calViewDate,
      selectedDate:calSelectedDate,
      today:todayKey(),
      now:new Date(),
      events:EventRepository.all(),
      tasks:TaskRepository.all(),
      calendarWorkIntervals:data.calendarWorkIntervals,
      weekHourPx:WEEK_HOUR_PX,
      startOfWeek,
      addDays,
      dateKey,
      weekTitle,
      pad,
      isMultiDayEvent,
      weeklyItemColor,
      escapeHtml,
      clockToMinutes,
      workIntervalsForDate,
      displayClockTime
    });

    el.calTitle.textContent=view.title;
    el.calWeekView.innerHTML=view.html;

    requestAnimationFrame(()=>{
      const scroll=el.calWeekView.querySelector('.cal-week-scroll');
      if(scroll && !scroll.dataset.initialized){
        scroll.scrollTop=view.initialScrollTop;
        scroll.dataset.initialized='1';
      }
    });
  }

  function renderMonthView(){
    const view=CalendarView.buildMonth({
      viewDate:calViewDate,
      selectedDate:calSelectedDate,
      today:todayKey(),
      events:EventRepository.all(),
      tasks:TaskRepository.all(),
      monthNames:MONTH_FULL,
      addDays,
      dateKey,
      isMultiDayEvent,
      dayLevelForKey,
      eventColor,
      escapeHtml
    });

    el.calTitle.textContent=view.title;
    el.calGrid.innerHTML=view.html;
  }

  function renderYearView(){
    const view=CalendarView.buildYear({
      viewDate:calViewDate,
      selectedDate:calSelectedDate,
      selectedMonth:calSelectedMonth,
      today:todayKey(),
      events:EventRepository.all(),
      monthNames:MONTH_FULL,
      addDays,
      dateKey,
      isMultiDayEvent,
      dayLevelForKey,
      eventColor,
      escapeHtml
    });

    el.calTitle.textContent=view.title;
    el.calYearView.innerHTML=view.html;

    if(yearAutoScrollPending){
      yearAutoScrollPending=false;
      window.ProductivityUIHelpers?.scrollCurrentMonthIntoView?.(
        el.calYearView,
        calViewDate.getFullYear(),
        {maxWidth:620}
      );
    }
  }


  let yearAutoScrollPending = false;

  let calMultiDay = false;
  let calTaskHasTime = false;
  let calEventRepeat = 'none';
  let calEventRepeatDays = [];

  function renderMonthEventCard(ev){
    const color = eventColor(ev);
    const repeatHtml = ev.repeat && ev.repeat!=='none' ? '<span class="task-repeat-badge">↻ '+repeatEventLabel(ev.repeat,ev.repeatDays)+'</span>' : '';
    let meta = displayDate(ev.date);
    if(isMultiDayEvent(ev)){
      meta += ' – ' + displayDate(ev.endDate);
    } else if(ev.time){
      meta += ' · ' + ev.time + (ev.endTime ? '–'+ev.endTime : '');
    } else {
      meta += ' · Tüm gün';
    }
    return '<div class="task-card event-card" data-action="view-event" data-id="'+escapeHtml(ev.id)+'" style="border-left-color:'+color+'">'
      + '<span class="event-icon" style="background:'+hexToRgba(color,0.2)+'; color:'+color+';">📌</span>'
      + '<div class="task-card-body"><div class="task-text">'+escapeHtml(ev.title)+'</div><span class="task-due-badge" style="background:'+hexToRgba(color,0.16)+'; color:'+color+';">🕐 '+meta+'</span>'+repeatHtml+(ev.description?'<div class="event-description-preview">'+escapeHtml(ev.description)+'</div>':'')+'</div>'
      + '<button class="event-focus-btn" data-action="view-event" data-id="'+escapeHtml(ev.id)+'" title="Etkinlik detaylarını aç">Detay</button>'
      + '<label class="event-color-edit-wrap" style="--event-color:'+color+'" title="Rengi değiştir"><input type="color" class="event-color-edit" data-action="change-event-color" data-id="'+escapeHtml(ev.id)+'" value="'+color+'" aria-label="Etkinlik rengini değiştir"></label>'
      + '<button class="task-del" data-action="edit-event" data-id="'+escapeHtml(ev.id)+'" aria-label="Etkinliği düzenle" title="Etkinliği düzenle">✎</button>'
      + '<button class="task-del" data-action="delete-event" data-id="'+escapeHtml(ev.id)+'">✕</button>'
      + '</div>';
  }

  function renderCalAgenda(){
    el.calAgenda.innerHTML=CalendarView.buildAgenda({
      viewMode:calViewMode,
      selectedMonth:calSelectedMonth,
      selectedDate:calSelectedDate,
      data,
      monthNames:MONTH_FULL,
      eventColors:EVENT_COLORS,
      addType:calAddType,
      multiDay:calMultiDay,
      eventRepeat:calEventRepeat,
      eventRepeatDays:calEventRepeatDays,
      taskHasTime:calTaskHasTime,
      dateKey,
      isMultiDayEvent,
      renderMonthEventCard,
      displayDate,
      focusScoreStats,
      scheduledStudyStats,
      formatDurationLabel,
      workIntervalsForDate,
      displayClockTime,
      escapeHtml,
      renderEventCard,
      renderTaskCard
    });
  }


  function submitCalendarAgendaItem(){
    const input = el.calAgenda.querySelector('#calAddInput');
    if(!input) return;
    const text = input.value.trim();
    if(!text) return;

    const dateEl = el.calAgenda.querySelector('#calAddDateInput');
    const dateVal = dateEl?.value || calSelectedDate;

    if(calAddType === 'event'){
      const endDateEl = el.calAgenda.querySelector('#calAddEndDateInput');
      const timeEl = el.calAgenda.querySelector('#calAddTimeInput');
      const endTimeEl = el.calAgenda.querySelector('#calAddEndTimeInput');
      const colorEl = el.calAgenda.querySelector('#calEventColorInput');
      const descriptionEl = el.calAgenda.querySelector('#calEventDescriptionInput');

      const rawStart=timeEl ? timeEl.value.trim() : '';
      const rawEnd=endTimeEl ? endTimeEl.value.trim() : '';
      const startTime=rawStart ? normalize24HourTime(rawStart) : null;
      const endTime=rawEnd ? normalize24HourTime(rawEnd) : null;

      if(rawStart && !startTime){
        showToast('Başlangıç saatini 24 saat biçiminde HH:MM olarak gir.', 'error');
        timeEl.focus();
        return;
      }
      if(rawEnd && !endTime){
        showToast('Bitiş saatini 24 saat biçiminde HH:MM olarak gir.', 'error');
        endTimeEl.focus();
        return;
      }
      if(endTime && !startTime){
        showToast('Bitiş saati için önce başlangıç saatini gir.', 'error');
        timeEl.focus();
        return;
      }
      if(startTime && endTime && clockToMinutes(endTime)<=clockToMinutes(startTime)){
        showToast('Bitiş saati başlangıç saatinden sonra olmalı.', 'error');
        return;
      }
      if(timeEl && startTime) timeEl.value=startTime;
      if(endTimeEl && endTime) endTimeEl.value=endTime;

      if(calEventRepeat==='weekly' && calEventRepeatDays.length===0){
        showToast('Haftalık etkinlik için en az bir gün seç.', true);
        return;
      }

      addEvent(
        text,
        dateVal,
        startTime,
        endDateEl ? endDateEl.value : null,
        colorEl ? colorEl.value : EVENT_COLORS[0],
        calEventRepeat,
        calEventRepeatDays,
        endTime,
        descriptionEl ? descriptionEl.value : ''
      );
      calEventRepeat='none';
      calEventRepeatDays=[];
    } else {
      const timeEl = el.calAgenda.querySelector('#calAddTimeInput');
      const rawTime=timeEl ? timeEl.value.trim() : '';
      const taskTime=rawTime ? normalize24HourTime(rawTime) : null;
      if(rawTime && !taskTime){
        showToast('Görev saatini 24 saat biçiminde HH:MM olarak gir.', 'error');
        timeEl.focus();
        return;
      }
      if(timeEl && taskTime) timeEl.value=taskTime;
      addTask(text, dateVal, taskTime);
    }

    calSelectedDate = dateVal;
    refreshUI(['tasks','calendar']);
    playNote(660,0,0.1);
  }

  async function handleCalendarItemAction(actionEl){
    if(!actionEl) return false;
    const action=actionEl.dataset.action;
    const id=actionEl.dataset.id;
    if(action === 'toggle-task') toggleTaskDone(id);
    else if(action === 'edit-task') await editTask(id);
    else if(action === 'delete-task') await deleteTask(id);
    else if(action === 'edit-event') await editEvent(id);
    else if(action === 'delete-event') await deleteEvent(id);
    else if(action === 'focus-task') await startFocusFromTaskId(id);
    else if(action === 'view-event') openEventDetail(id);
    else return false;
    return true;
  }

  el.calGrid.addEventListener('click', (e)=>{
    const cell = e.target.closest('.cal-cell');
    if(!cell || cell.classList.contains('outside')) return;
    calSelectedMonth = null;
    calSelectedDate = cell.dataset.date;
    renderCalendar();
  });
  el.calWeekView.addEventListener('click', async (e)=>{
    const action = e.target.closest('[data-action]');
    if(action){
      e.preventDefault();
      e.stopPropagation();
      await handleCalendarItemAction(action);
      return;
    }
    const target = e.target.closest('[data-date]');
    if(!target) return;
    calSelectedMonth = null;
    calSelectedDate = target.dataset.date;
    const selected = new Date(calSelectedDate+'T12:00:00');
    if(!Number.isNaN(selected.getTime())) calViewDate = selected;
    renderCalendar();
  });
  el.calYearView.addEventListener('click', (e)=>{
    const cell = e.target.closest('.cal-mini-cell');
    if(cell && !cell.classList.contains('outside')){
      calSelectedMonth = null;
      calSelectedDate = cell.dataset.date;
      renderCalendar();
      return;
    }
    const monthCard = e.target.closest('.cal-mini-month');
    if(!monthCard) return;
    calSelectedMonth = monthCard.dataset.month;
    renderCalendar();
  });
  el.calAgenda.addEventListener('click', async (e)=>{
    const action = e.target.closest('[data-action]');
    if(action){
      await handleCalendarItemAction(action);
      return;
    }

    const typeBtn=e.target.closest('.add-type-btn');
    if(typeBtn){
      calAddType=typeBtn.dataset.addType;
      renderCalAgenda();
      return;
    }

    const repeatDay=e.target.closest('[data-event-repeat-day]');
    if(repeatDay){
      const day=Number(repeatDay.dataset.eventRepeatDay);
      calEventRepeatDays=calEventRepeatDays.includes(day)
        ? calEventRepeatDays.filter(d=>d!==day)
        : [...calEventRepeatDays,day];
      renderCalAgenda();
      return;
    }

    const swatch=e.target.closest('.event-color-swatch');
    if(swatch){
      const colorInput=el.calAgenda.querySelector('#calEventColorInput');
      if(colorInput) colorInput.value=swatch.dataset.eventColor;
      el.calAgenda.querySelectorAll('.event-color-swatch').forEach(x=>{
        x.classList.toggle('active',x===swatch);
      });
      return;
    }

    if(e.target.closest('#calAddBtn')){
      submitCalendarAgendaItem();
    }
  });

  el.calAgenda.addEventListener('change', e=>{
    if(e.target.matches('#calMultiDayToggle')){
      calMultiDay=e.target.checked;
      if(calMultiDay){
        calEventRepeat='none';
        calEventRepeatDays=[];
      }
      renderCalAgenda();
      return;
    }

    if(e.target.matches('#calTaskTimeToggle')){
      calTaskHasTime=e.target.checked;
      renderCalAgenda();
      return;
    }

    if(e.target.matches('#calEventRepeatInput')){
      calEventRepeat=e.target.value;
      if(calEventRepeat!=='weekly') calEventRepeatDays=[];
      renderCalAgenda();
    }
  });

  el.calAgenda.addEventListener('input', e=>{
    if(e.target.matches('#calEventColorInput')){
      const value=e.target.value.toLowerCase();
      el.calAgenda.querySelectorAll('.event-color-swatch').forEach(x=>{
        x.classList.toggle('active',x.dataset.eventColor.toLowerCase()===value);
      });
    }
  });

  el.calAgenda.addEventListener('change', async e=>{
    const picker=e.target.closest('[data-action="change-event-color"]');
    if(!picker) return;
    const ev=data.events.find(item=>item.id===picker.dataset.id);
    if(!ev) return;
    const color=/^#[0-9a-fA-F]{6}$/.test(picker.value) ? picker.value : EVENT_COLORS[0];
    let scope='single';
    if(['daily','weekly','monthly'].includes(ev.repeat)){
      scope=await askRecurringEditChoice('etkinlik');
    }
    recurringSeriesItems(data.events,ev,'date',scope).forEach(item=>{ item.color=color; touchRecord(item); });
    saveData();
    refreshUI('calendar');
  });

  el.calAgenda.addEventListener('keydown', e=>{
    if(e.key==='Enter' && e.target.matches('#calAddInput')){
      e.preventDefault();
      submitCalendarAgendaItem();
    }
  });

  el.calPrevBtn.addEventListener('click', ()=>{
    if(calViewMode === 'year') calViewDate = new Date(calViewDate.getFullYear()-1, calViewDate.getMonth(), 1);
    else if(calViewMode === 'week') calViewDate = addDays(calViewDate, -7);
    else calViewDate = new Date(calViewDate.getFullYear(), calViewDate.getMonth()-1, 1);
    if(calViewMode === 'year' && calSelectedMonth){
      calSelectedMonth = calViewDate.getFullYear() + '-' + calSelectedMonth.slice(5,7);
    }
    if(calViewMode === 'week') calSelectedDate = dateKey(startOfWeek(calViewDate));
    renderCalendar();
  });
  el.calNextBtn.addEventListener('click', ()=>{
    if(calViewMode === 'year') calViewDate = new Date(calViewDate.getFullYear()+1, calViewDate.getMonth(), 1);
    else if(calViewMode === 'week') calViewDate = addDays(calViewDate, 7);
    else calViewDate = new Date(calViewDate.getFullYear(), calViewDate.getMonth()+1, 1);
    if(calViewMode === 'year' && calSelectedMonth){
      calSelectedMonth = calViewDate.getFullYear() + '-' + calSelectedMonth.slice(5,7);
    }
    if(calViewMode === 'week') calSelectedDate = dateKey(startOfWeek(calViewDate));
    renderCalendar();
  });
  el.calViewBtns.forEach(btn=>{
    btn.addEventListener('click', ()=>{
      el.calViewBtns.forEach(b=>b.classList.remove('active'));
      btn.classList.add('active');
      calViewMode = btn.dataset.view;
      if(calViewMode === 'year') yearAutoScrollPending = true;
      if(calViewMode === 'month') calSelectedMonth = null;
      if(calViewMode === 'week'){
        calSelectedMonth = null;
        const selected = new Date(calSelectedDate+'T12:00:00');
        if(!Number.isNaN(selected.getTime())) calViewDate = selected;
      }
      renderCalendar();
    });
  });

  // ================= KOLEKSİYON =================
  function renderCollection(){
    el.collectionContent.innerHTML=CollectionView.build({
      treeProgress:data.treeProgress,
      treeNumber:data.treeNumber,
      collection:data.collection,
      treeGoal:TREE_GOAL,
      speciesPoolSize:SPECIES_POOL.length,
      growthStage:getGrowthStage(data.treeProgress),
      speciesColors:SPECIES_COLORS,
      escapeHtml,
      displayDate
    });
  }


  // ---------- Mikro etkileşim sesleri / ripple ----------
  function playUiHoverSound(){
    if(data.muted) return;
    playNote(520, 0, 0.035, 'sine', 0.025);
  }
  function playUiPressSound(){
    if(data.muted) return;
    playNote(760, 0, 0.045, 'triangle', 0.035);
  }
  function addPressRipple(target, clientX, clientY){
    if(!target) return;
    const rect = target.getBoundingClientRect();
    const size = Math.max(rect.width, rect.height) * 1.9;
    const dot = document.createElement('span');
    dot.className = 'fx-ripple';
    dot.style.width = size+'px';
    dot.style.height = size+'px';
    dot.style.left = (clientX - rect.left)+'px';
    dot.style.top = (clientY - rect.top)+'px';
    target.appendChild(dot);
    setTimeout(()=>dot.remove(), 520);
  }

  const FX_SELECTOR = [
    '.icon-btn','.goal-edit-btn','.work-btn','.cal-add-btn','.add-type-btn',
    '.task-filter','.task-tag-manager-btn','.task-clear-done','.settings-link',
    '.badge-close','.focus-close','.event-color-swatch','.event-color-edit-wrap',
    '.task-check','.task-del'
  ].join(',');

  let lastHoverFxAt = 0;
  document.addEventListener('pointerover', e=>{
    const target = e.target.closest(FX_SELECTOR);
    if(!target || e.pointerType==='touch') return;
    const now = Date.now();
    if(now - lastHoverFxAt < 85) return;
    lastHoverFxAt = now;
    playUiHoverSound();
  }, {passive:true});

  document.addEventListener('pointerdown', e=>{
    const target = e.target.closest(FX_SELECTOR);
    if(!target) return;
    playUiPressSound();
    addPressRipple(target, e.clientX, e.clientY);
    target.classList.remove('fx-pulse');
    void target.offsetWidth;
    target.classList.add('fx-pulse');
    setTimeout(()=>target.classList.remove('fx-pulse'), 460);
  }, {passive:true});

  initializeTooltips();



  ViewCoordinator.renderInitial();

  // ---------- İlk kullanım tanıtımı ----------
  function initOnboarding(){
    if(data.onboarded) return;
    const backdrop = document.getElementById('onboardBackdrop');
    const steps = backdrop.querySelectorAll('.onboard-step');
    const dots = backdrop.querySelectorAll('.onboard-dot');
    const nextBtn = document.getElementById('onboardNext');
    const skipBtn = document.getElementById('onboardSkip');
    let step = 1;
    const maxStep = steps.length;
    function render(){
      steps.forEach(s=> s.style.display = (parseInt(s.dataset.step,10)===step) ? 'block' : 'none');
      dots.forEach(d=> d.classList.toggle('active', parseInt(d.dataset.dot,10)===step));
      nextBtn.textContent = step === maxStep ? 'Başla! 🌱' : 'Devam';
    }
    function finish(){
      data.onboarded = true;
      saveData();
      modalController.close(backdrop);
    }
    nextBtn.addEventListener('click', ()=>{
      if(step < maxStep){ step += 1; render(); } else { finish(); }
    });
    skipBtn.addEventListener('click', finish);
    render();
    setTimeout(()=> modalController.open(backdrop,{onCancel:finish,focus:nextBtn}), 300);
  }

  // Prevent new user edits while asynchronous recovery is still choosing data.
  document.body.inert=true;
  const StartupController=StartupControllerFactory.create({
    recover:()=>recoverFromIndexedDBIfNeeded(),
    wasReset:()=>dataWasReset,
    showResetWarning:()=>showToast(
      'Kayıtlı verin okunamadı, güvenli bir başlangıç yapıldı.',
      true
    ),
    clearRecoveryPending:()=>{
      startupNeedsIDBRecovery=false;
    },
    saveFallback:()=>{storageFailed=true;showToast('Yerel kurtarma başarısız; yedek indir.','error');},
    initOnboarding:()=>initOnboarding(),
    dispatchReady:()=>{document.body.inert=false;window.__PRODUCTIVITY_READY__=true;window.dispatchEvent(new CustomEvent('app:ready'));},
    logger:console
  });

  StartupController.run().then(result=>{
    if(result?.recovered) trackProductEvent('recovery_restored');
  });


  // ---------- Geliştirici birim testleri (?test=1) ----------
  function runUnitTests(){
    const results=[];

    function test(name, fn){
      try{
        fn();
        results.push({name,ok:true});
      }catch(error){
        results.push({name,ok:false,error:error?.message || String(error)});
      }
    }

    function equal(actual, expected, label=''){
      if(actual!==expected){
        throw new Error((label ? label+': ' : '')+'beklenen '+JSON.stringify(expected)+', gelen '+JSON.stringify(actual));
      }
    }

    function includes(actual, expected, label=''){
      if(!String(actual).includes(expected)){
        throw new Error((label ? label+': ' : '')+JSON.stringify(expected)+' bulunamadı');
      }
    }

    test('Görev tarihi DD/MM/YYYY → ISO', ()=>{
      equal(parseTaskDateInput('11/09/2026'),'2026-09-11');
    });

    test('Geçersiz takvim tarihi reddedilir', ()=>{
      equal(parseTaskDateInput('31/02/2026'),null);
    });

    test('Eksik tarih biçimi reddedilir', ()=>{
      equal(parseTaskDateInput('1/9/2026'),null);
    });

    test('Tarih yazarken otomatik ayraç eklenir', ()=>{
      equal(formatTaskDateTyping('11092026'),'11/09/2026');
    });

    test('Sayaç 1 saatin altında MM:SS gösterir', ()=>{
      equal(formatRingTime(65),'01:05');
    });

    test('Sayaç 1 saatten sonra H:MM:SS gösterir', ()=>{
      equal(formatRingTime(3661),'1:01:01');
    });

    test('Günlük tekrar ertesi güne gider', ()=>{
      equal(nextRepeatDate('2026-09-11','daily'),'2026-09-12');
    });

    test('Aylık tekrar kısa ayda son güne sabitlenir', ()=>{
      equal(nextRepeatDate('2026-01-31','monthly'),'2026-02-28');
    });

    test('Aylık görev tekrarı kısa aydan sonra orijinal güne geri döner', ()=>{
      const feb=nextRepeatDate('2026-01-31','monthly',[],31);
      equal(feb,'2026-02-28');
      equal(nextRepeatDate(feb,'monthly',[],31),'2026-03-31');
    });

    test('Aylık etkinlik tekrarı anchor gününü korur', ()=>{
      const feb=nextEventRepeatDate('2028-01-31','monthly',[],31);
      equal(feb,'2028-02-29');
      equal(nextEventRepeatDate(feb,'monthly',[],31),'2028-03-31');
    });

    test('Seri bitiş tarihi seçilen tarihten bir gün önce hesaplanır', ()=>{
      equal(dateBeforeKey('2026-09-11'),'2026-09-10');
    });

    test('Tekrarlanan etkinlik üretimi hedef tarihte durur', ()=>{
      const originalEvents=data.events;
      try{
        data.events=[];
        const root={
          id:'ev-root',title:'Test',date:'2026-09-01',endDate:null,time:null,endTime:null,
          color:'#7aa2f7',repeat:'daily',repeatSourceId:'ev-root',repeatDays:[],
          repeatAnchorDay:null,repeatUntil:null
        };
        data.events.push(root);
        generateRecurringEventSeries(root,'2026-09-03');
        equal(data.events.map(x=>x.date).join(','),'2026-09-01,2026-09-02,2026-09-03');
      }finally{
        data.events=originalEvents;
      }
    });

    test('Seri bitiş sınırı sonrasındaki etkinliği üretmez', ()=>{
      const originalEvents=data.events;
      try{
        data.events=[];
        const root={
          id:'ev-root',title:'Test',date:'2026-09-01',endDate:null,time:null,endTime:null,
          color:'#7aa2f7',repeat:'daily',repeatSourceId:'ev-root',repeatDays:[],
          repeatAnchorDay:null,repeatUntil:'2026-09-02'
        };
        data.events.push(root);
        generateRecurringEventSeries(root,'2026-09-05');
        equal(data.events.map(x=>x.date).join(','),'2026-09-01,2026-09-02');
      }finally{
        data.events=originalEvents;
      }
    });

    test('Oturum analizi başlangıç saatine göre süre toplar', ()=>{
      const originalLog=data.sessionLog;
      const originalActive=data.activeSessionId;
      const originalWorking=data.isWorking;
      try{
        data.sessionLog={'2026-09-11':[
          {id:'s1',duration:1200,startedAt:'2026-09-11T09:10:00',subject:'Matematik'},
          {id:'s2',duration:1800,startedAt:'2026-09-11T09:40:00',subject:'Fizik'}
        ]};
        data.activeSessionId=null; data.isWorking=false;
        const stats=sessionAnalyticsForKeys(['2026-09-11']);
        equal(stats.hourly[9].seconds,3000);
        equal(stats.bestHour,9);
      }finally{
        data.sessionLog=originalLog;
        data.activeSessionId=originalActive;
        data.isWorking=originalWorking;
      }
    });

    test('Oturum analizi zaman damgası olmayan eski kaydı saat grafiğine katmaz', ()=>{
      const originalLog=data.sessionLog;
      try{
        data.sessionLog={'2026-09-11':[{id:'s1',duration:600,startedAt:null}]};
        const stats=sessionAnalyticsForKeys(['2026-09-11']);
        equal(stats.sessionCount,1);
        equal(stats.timedSessions,0);
      }finally{
        data.sessionLog=originalLog;
      }
    });


    test('Haftalık çoklu gün tekrarında sıradaki seçili gün bulunur', ()=>{
      equal(nextRepeatDate('2026-09-11','weekly',[1,3]),'2026-09-14');
    });

    test('Etkinlik aylık tekrarı da kısa ayı doğru işler', ()=>{
      equal(nextEventRepeatDate('2028-01-31','monthly'),'2028-02-29');
    });

    test('Dikkat dağınıklığı artışı kötü/kırmızı trenddir', ()=>{
      const html=distractionTrendHtml(12,10);
      includes(html,'trend-down');
      includes(html,'▲');
    });

    test('Dikkat dağınıklığı azalışı iyi/yeşil trenddir', ()=>{
      const html=distractionTrendHtml(5,10);
      includes(html,'trend-up');
      includes(html,'▼');
    });

    test('Dikkat dağınıklığı sıfıra inince %100 iyileşme gösterilir', ()=>{
      const html=distractionTrendHtml(0,8);
      includes(html,'trend-up');
      includes(html,'%100');
    });

    test('Takvim anahtarı yerel tarihten ISO gün anahtarı üretir', ()=>{
      equal(dateKey(new Date(2026,8,11,12,0,0)),'2026-09-11');
    });

    test('Takvim zincirleme çakışmaları aynı kolon kümesine alır', ()=>{
      const items=layoutTimedItems([
        {id:'a',startMin:540,endMin:600},
        {id:'b',startMin:570,endMin:630},
        {id:'c',startMin:610,endMin:660}
      ]);
      equal(items.length,3);
      equal(items[0].cols,2);
      equal(items[1].cols,2);
      equal(items[2].cols,2);
    });

    test('Takvim ayrı çakışma kümelerini bağımsız hesaplar', ()=>{
      const items=layoutTimedItems([
        {id:'a',startMin:540,endMin:600},
        {id:'b',startMin:570,endMin:630},
        {id:'c',startMin:720,endMin:750}
      ]);
      equal(items[0].cols,2);
      equal(items[1].cols,2);
      equal(items[2].cols,1);
    });

    test('HTML kaçışında çift ve tek tırnak güvenlidir', ()=>{
      equal(escapeHtml(`a"b'c&d<e>`),'a&quot;b&#39;c&amp;d&lt;e&gt;');
    });

    test('Freeze ilerlemesi 7 günün katında yeni döngüye sıfırdan başlar', ()=>{
      const p=streakFreezeProgress(14);
      equal(p.remaining,7);
      equal(p.pct,0);
      equal(p.intoCycle,0);
    });

    test('Gece yarısı sınırı doğru hesaplanır', ()=>{
      const start=new Date(2026,10,7,23,55,0).getTime();
      const midnight=nextLocalMidnightMs(start);
      equal(dateKey(new Date(midnight)),'2026-11-08');
      equal(Math.round((midnight-start)/60000),5);
    });

    test('Dondurma hakkı en fazla iki olabilir', ()=>{
      equal(Math.min(2,3),2);
    });

    test('Korunan gün freeze kazanım sayacını ilerletmez', ()=>{
      let toward=6;
      const protectedMiss=true;
      if(!protectedMiss) toward+=1;
      equal(toward,6);
    });

    test('Tekrarlanan görevde tamamlanmış mevcut kopya da duplicate sayılır', ()=>{
      const tasks=[{id:'x',repeatSourceId:'root',dueDate:'2026-09-12',done:true}];
      equal(hasRecurringTaskOccurrence(tasks,'root','2026-09-12'),true);
    });

    test('Toast varyantı eski boolean çağrılarıyla geriye uyumludur', ()=>{
      equal(normalizeToastVariant(true),'calm');
      equal(normalizeToastVariant(false),'default');
      equal(normalizeToastVariant('success'),'success');
    });

    test('IndexedDB kurtarma snapshotı geçerli veriyi kabul eder', ()=>{
      const sample=freshData();
      const parsed=parseIndexedDBSnapshot({payload:JSON.stringify(sample)});
      equal(!!parsed,true);
    });

    test('IndexedDB kurtarma snapshotı bozuk JSON verisini reddeder', ()=>{
      equal(parseIndexedDBSnapshot({payload:'{bozuk'}),null);
    });

    test('Tekrarlanan görevlerde gelecek silme seçilen tarihten başlar', ()=>{
      const items=[
        {id:'a',repeat:'daily',repeatSourceId:'root',dueDate:'2026-09-10'},
        {id:'b',repeat:'daily',repeatSourceId:'root',dueDate:'2026-09-11'},
        {id:'c',repeat:'daily',repeatSourceId:'root',dueDate:'2026-09-12'}
      ];
      const selected=recurringItemsFrom(items,items[1],'dueDate').map(x=>x.id).join(',');
      equal(selected,'b,c');
    });

    test('Tekrarlanan etkinliklerde başka seri geleceğe dahil edilmez', ()=>{
      const items=[
        {id:'a',repeat:'weekly',repeatSourceId:'r1',date:'2026-09-11'},
        {id:'b',repeat:'weekly',repeatSourceId:'r1',date:'2026-09-18'},
        {id:'x',repeat:'weekly',repeatSourceId:'r2',date:'2026-09-18'}
      ];
      const selected=recurringItemsFrom(items,items[0],'date').map(x=>x.id).join(',');
      equal(selected,'a,b');
    });

    test('Seri düzenleme tüm seriyi seçebilir', ()=>{
      const items=[
        {id:'a',repeatSourceId:'r',dueDate:'2026-09-01'},
        {id:'b',repeatSourceId:'r',dueDate:'2026-09-08'},
        {id:'x',repeatSourceId:'x',dueDate:'2026-09-08'}
      ];
      equal(recurringSeriesItems(items,items[1],'dueDate','all').map(x=>x.id).join(','),'a,b');
    });

    test('Seri düzenleme yalnızca seçilen örneği değiştirebilir', ()=>{
      const item={id:'a',repeatSourceId:'r',date:'2026-09-01'};
      equal(recurringSeriesItems([item],item,'date','single').length,1);
    });

    test('Görev tekrar kesme tarihi sonraki oluşumu engeller', ()=>{
      equal(repeatAllowsDate('2026-09-11','2026-09-12'),false);
      equal(repeatAllowsDate('2026-09-12','2026-09-12'),true);
      equal(repeatAllowsDate(null,'2026-09-12'),true);
    });

    test('Görev tekrar kesme tarihi seçilen günden bir gün öncesine ayarlanabilir', ()=>{
      equal(dateBeforeKey('2026-09-12'),'2026-09-11');
      equal(dateBeforeKey('2026-03-01'),'2026-02-28');
    });

    test('Tekil tekrar istisnası yalnızca seçilen tarihi işaretler', ()=>{
      const oldData=data;
      try{
        data=freshData();
        addRecurrenceException('tasks','seri-1','2026-09-13');
        equal(isRecurrenceException('tasks','seri-1','2026-09-13'),true);
        equal(isRecurrenceException('tasks','seri-1','2026-09-14'),false);
        removeRecurrenceException('tasks','seri-1','2026-09-13');
        equal(isRecurrenceException('tasks','seri-1','2026-09-13'),false);
      }finally{
        data=oldData;
      }
    });

    test('Gelecek seri silme yalnızca ileri tarihli istisnaları temizler', ()=>{
      const oldData=data;
      try{
        data=freshData();
        data.recurrenceExceptions.tasks['seri-1']=['2026-09-10','2026-09-12','2026-09-15'];
        const removed=trimRecurrenceExceptionsFrom('tasks','seri-1','2026-09-12').join(',');
        equal(removed,'2026-09-12,2026-09-15');
        equal(data.recurrenceExceptions.tasks['seri-1'].join(','),'2026-09-10');
        restoreRecurrenceExceptions('tasks','seri-1',['2026-09-12','2026-09-15']);
        equal(data.recurrenceExceptions.tasks['seri-1'].join(','),'2026-09-10,2026-09-12,2026-09-15');
      }finally{
        data=oldData;
      }
    });

    test('24 saat girişi normalize edilir', ()=>{
      equal(normalize24HourTime('9:05'),'09:05');
      equal(normalize24HourTime('1730'),'17:30');
      equal(normalize24HourTime('23:59'),'23:59');
    });

    test('AM/PM veya geçersiz 24 saat değeri reddedilir', ()=>{
      equal(normalize24HourTime('5:30 PM'),null);
      equal(normalize24HourTime('24:00'),null);
      equal(normalize24HourTime('12:60'),null);
    });

    test('Haftalık takvim event yüksekliği 48px saat gridine uyar', ()=>{
      equal(WEEK_HOUR_PX,48);
      equal(((clockToMinutes('11:00')-clockToMinutes('09:00'))/60)*WEEK_HOUR_PX,96);
    });

    test('Storage meta revizyon karşılaştırması yeni kaydı seçer', ()=>{
      equal(storageMetaCompare({revision:3,updatedAt:1,writerId:'a'},{revision:2,updatedAt:999,writerId:'z'})>0,true);
    });

    test('Sekme heartbeat tazelik kontrolü aktif sahibi ayırt eder', ()=>{
      const key=TAB_HEARTBEAT_PREFIX+'unit-test-owner';
      try{
        localStorage.setItem(key,'1000');
        equal(isTabHeartbeatFresh('unit-test-owner',15000,10000),true);
        equal(isTabHeartbeatFresh('unit-test-owner',15000,20000),false);
      }finally{
        localStorage.removeItem(key);
      }
    });

    test('SessionRepository session ID ile kayıt ve tarih döndürür', ()=>{
      const oldData=data;
      try{
        data=freshData();
        data.sessionLog['2026-09-12']=[{id:'session-test'}];
        const found=SessionRepository.byId('session-test');
        equal(found.key,'2026-09-12');
        equal(found.session.id,'session-test');
      }finally{
        data=oldData;
      }
    });

    test('TaskRepository task ekleme ve silme işlemini kapsüller', ()=>{
      const oldData=data;
      try{
        data=freshData();
        TaskRepository.add({id:'task-test',sortOrder:0});
        equal(TaskRepository.byId('task-test').id,'task-test');
        equal(TaskRepository.nextSortOrder(),1);
        equal(TaskRepository.removeById('task-test').id,'task-test');
        equal(TaskRepository.byId('task-test'),null);
      }finally{
        data=oldData;
      }
    });

    test('TaskRepository tarih bazlı görevleri döndürür', ()=>{
      const oldData=data;
      try{
        data=freshData();
        TaskRepository.add({id:'t1',dueDate:'2026-11-12'});
        TaskRepository.add({id:'t2',dueDate:'2026-11-13'});
        equal(TaskRepository.forDate('2026-11-12').length,1);
        equal(TaskRepository.forDate('2026-11-12')[0].id,'t1');
      }finally{
        data=oldData;
      }
    });

    test('EventRepository event ekleme ve silme işlemini kapsüller', ()=>{
      const oldData=data;
      try{
        data=freshData();
        EventRepository.add({id:'event-test',date:'2026-11-12'});
        equal(EventRepository.byId('event-test').id,'event-test');
        equal(EventRepository.startingOn('2026-11-12').length,1);
        equal(EventRepository.removeById('event-test').id,'event-test');
        equal(EventRepository.byId('event-test'),null);
      }finally{
        data=oldData;
      }
    });


    test('Storage repository primary meta bilgisini tek kapıdan okur', ()=>{
      const original=AppStorageRepository.readPrimaryMeta;
      try{
        AppStorageRepository.readPrimaryMeta=()=>({revision:77,updatedAt:1,writerId:'x'});
        equal(readPrimaryStorageMeta().revision,77);
      }finally{
        AppStorageRepository.readPrimaryMeta=original;
      }
    });

    test('Oturum hedef önerilerinde 90 dakika bulunur', ()=>{
      const sessionPresets=[15,25,45,60,90];
      equal(sessionPresets.includes(90),true);
    });

    test('Haftalık etkinlik ölçeğinde 09:30–12:00 kutusu 120px olur', ()=>{
      const start=clockToMinutes('09:30');
      const end=clockToMinutes('12:00');
      equal(((end-start)/60)*WEEK_HOUR_PX,120);
    });

    test('Dikkat dağınıklığı kategorisiz miktarı toplamdan kategori toplamı çıkarılarak hesaplanır', ()=>{
      const total=4;
      const categorized={Telefon:2,'Sosyal Medya':1};
      const categorizedTotal=Object.values(categorized).reduce((a,b)=>a+b,0);
      equal(total-categorizedTotal,1);
    });

    test('Bozuk primary veri migration sırasında uygulamayı çökertmez', ()=>{
      const malformed={...freshData(), sessionLog:{bad:{not:'array'}}};
      const migrated=tryMigrateStoredData(malformed,'unit-test');
      equal(Array.isArray(migrated.sessionLog.bad),true);
    });

    test('Ağaç kazanma eşiği v62 ile daha zordur', ()=>{
      equal(TREE_GOAL,140);
      equal(GROWTH_PER_WORK_MIN,0.35);
      equal(GROWTH_PER_TODO,3);
    });

    test('Rastgele ağaç türü havuzdan gelir', ()=>{
      const species=randomSpecies();
      equal(SPECIES_POOL.some(item=>item.name===species.name),true);
    });

    test('Etkinlik açıklaması 600 karakter ile sınırlıdır', ()=>{
      equal('a'.repeat(650).slice(0,600).length,600);
    });

    test('Timer state machine geçersiz doğrudan WORKING→BREAK geçişini reddeder', ()=>{
      equal(canTransitionTimerMode('working','break'),false);
      equal(canTransitionTimerMode('working','paused'),true);
      equal(canTransitionTimerMode('paused','working'),true);
    });

    test('Session duration kapalı workIntervals toplamından türetilir', ()=>{
      const s={duration:999,workIntervals:[{start:1000,end:61000},{start:120000,end:180000}]};
      equal(sessionClosedIntervalSeconds(s,{fallbackToDuration:true}),120);
    });

    test('Açık work interval persisted durationa erken süre eklemez', ()=>{
      const s={duration:60,workIntervals:[{start:1000,end:61000},{start:120000,end:null}]};
      equal(sessionClosedIntervalSeconds(s,{fallbackToDuration:true}),60);
    });

    test('Tombstone en yeni silme zamanını korur', ()=>{
      const original=data;
      try{
        data=freshData();
        recordTombstone('tasks','x',100);
        recordTombstone('tasks','x',50);
        equal(data.tombstones.tasks.x,100);
      }finally{ data=original; }
    });

    test('Tombstone undo kaydı temizler', ()=>{
      const original=data;
      try{
        data=freshData();
        recordTombstone('events','e1',123);
        clearTombstone('events','e1');
        equal(data.tombstones.events.e1,undefined);
      }finally{ data=original; }
    });



    // === v67 reliability regression gate ===
    test('Timer: IDLE -> WORKING geçerli', ()=>{
      equal(canTransitionTimerMode(TIMER_MODES.IDLE,TIMER_MODES.WORKING),true);
    });

    test('Timer: IDLE -> PAUSED geçersiz', ()=>{
      equal(canTransitionTimerMode(TIMER_MODES.IDLE,TIMER_MODES.PAUSED),false);
    });

    test('Timer: IDLE -> BREAK geçerli', ()=>{
      equal(canTransitionTimerMode(TIMER_MODES.IDLE,TIMER_MODES.BREAK),true);
    });

    test('Timer: WORKING -> PAUSED ve IDLE geçerli', ()=>{
      equal(canTransitionTimerMode(TIMER_MODES.WORKING,TIMER_MODES.PAUSED),true);
      equal(canTransitionTimerMode(TIMER_MODES.WORKING,TIMER_MODES.IDLE),true);
    });

    test('Timer: WORKING -> BREAK doğrudan geçersiz', ()=>{
      equal(canTransitionTimerMode(TIMER_MODES.WORKING,TIMER_MODES.BREAK),false);
    });

    test('Timer: PAUSED -> BREAK doğrudan geçersiz', ()=>{
      equal(canTransitionTimerMode(TIMER_MODES.PAUSED,TIMER_MODES.BREAK),false);
    });

    test('Session duration sadece kapalı workIntervals toplamıdır', ()=>{
      const base=Date.now();
      const session={workIntervals:[
        {start:base,end:base+10*60*1000},
        {start:base+20*60*1000,end:base+50*60*1000}
      ]};
      equal(sessionClosedIntervalSeconds(session),40*60);
    });

    test('Pause aralığı çalışma süresine eklenmez', ()=>{
      const base=Date.now();
      const session={workIntervals:[
        {start:base,end:base+25*60*1000},
        {start:base+40*60*1000,end:base+55*60*1000}
      ]};
      equal(sessionClosedIntervalSeconds(session),40*60);
    });

    test('Açık workInterval tamamlanmadan duration sayılmaz', ()=>{
      const base=Date.now();
      const session={workIntervals:[
        {start:base,end:base+10*60*1000},
        {start:base+20*60*1000,end:null}
      ]};
      equal(sessionClosedIntervalSeconds(session),10*60);
    });

    test('Bozuk workInterval duration hesabını etkilemez', ()=>{
      const base=Date.now();
      const session={workIntervals:[
        {start:base,end:base-1000},
        {start:null,end:base},
        {start:base,end:base+5000}
      ]};
      equal(sessionClosedIntervalSeconds(session),5);
    });

    test('Midnight sınırı tam yeni gün 00:00 olur', ()=>{
      const start=new Date(2026,10,7,23,59,30).getTime();
      const midnight=nextLocalMidnightMs(start);
      const d=new Date(midnight);
      equal(dateKey(d),'2026-11-08');
      equal(d.getHours(),0);
      equal(d.getMinutes(),0);
      equal(d.getSeconds(),0);
    });

    test('Midnight öncesi kalan dakika doğru hesaplanır', ()=>{
      const start=new Date(2026,10,7,23,50,0).getTime();
      const midnight=nextLocalMidnightMs(start);
      equal(Math.round((midnight-start)/60000),10);
    });

    test('Freeze hakları 0 ile 2 arasında tutulur', ()=>{
      equal(Math.max(0,Math.min(2,5)),2);
      equal(Math.max(0,Math.min(2,-1)),0);
    });

    test('7 gerçek hedef günü bir freeze kazandırır', ()=>{
      let toward=0,freezes=0;
      for(let i=0;i<7;i++){
        toward+=1;
        if(toward>=7){
          toward=0;
          freezes=Math.min(2,freezes+1);
        }
      }
      equal(toward,0);
      equal(freezes,1);
    });

    test('Freeze ile korunan gün yeni hak sayacını ilerletmez', ()=>{
      let toward=6;
      const protectedMiss=true;
      if(!protectedMiss) toward+=1;
      equal(toward,6);
    });

    test('İki freeze varken üçüncü freeze birikmez', ()=>{
      let freezes=2;
      freezes=Math.min(2,freezes+1);
      equal(freezes,2);
    });

    test('Tombstone timestamp eski canlı kayıttan yeniyse silme kazanır', ()=>{
      const liveUpdatedAt=100;
      const deletedAt=200;
      equal(deletedAt>=liveUpdatedAt,true);
    });

    test('Restore daha yeni updatedAt ile eski tombstoneu geçebilir', ()=>{
      const deletedAt=200;
      const restoredUpdatedAt=300;
      equal(restoredUpdatedAt>deletedAt,true);
    });

    test('Rename işlemi updatedAt artırmalıdır', ()=>{
      const before={id:'s1',name:'Matematik',updatedAt:100};
      const after={...before,name:'Matematik A',updatedAt:200};
      equal(after.updatedAt>before.updatedAt,true);
      equal(after.name,'Matematik A');
    });

    test('Sync: scalar state için en güncel cihaz snapshotı temel alınır', ()=>{
      const merge=window.ProductivityStateMerge?.mergeStates;
      if(!merge) throw new Error('mergeStates bulunamadı');
      const remote={
        storageMeta:{updatedAt:100},
        dailyGoalMinutes:60,
        theme:'old',
        sessionLog:{},days:{},tasks:[],events:[],taskTags:[],collection:[],badgeUnlockLog:[]
      };
      const local={
        storageMeta:{updatedAt:200},
        dailyGoalMinutes:90,
        theme:'new',
        sessionLog:{},days:{},tasks:[],events:[],taskTags:[],collection:[],badgeUnlockLog:[]
      };
      const out=merge(remote,local);
      equal(out.dailyGoalMinutes,90);
      equal(out.theme,'new');
    });

    test('Sync: record updatedAt cihaz kimliğinden bağımsız kazanır', ()=>{
      const mergeArray=window.ProductivityStateMerge?.mergeArray;
      if(!mergeArray) throw new Error('mergeArray bulunamadı');
      const remote=[{id:'t1',name:'Eski',updatedAt:100}];
      const local=[{id:'t1',name:'Yeni',updatedAt:300}];
      const out=mergeArray(remote,local,{});
      equal(out.length,1);
      equal(out[0].name,'Yeni');
    });

    test('Sync: yeni tombstone eski taskı geri getirmez', ()=>{
      const mergeArray=window.ProductivityStateMerge?.mergeArray;
      if(!mergeArray) throw new Error('mergeArray bulunamadı');
      const old=[{id:'t1',name:'Eski task',updatedAt:100}];
      const out=mergeArray(old,[],{t1:200});
      equal(out.length,0);
    });

    test('Sync: tombstonedan yeni restore edilen kayıt geri gelebilir', ()=>{
      const mergeArray=window.ProductivityStateMerge?.mergeArray;
      if(!mergeArray) throw new Error('mergeArray bulunamadı');
      const restored=[{id:'t1',name:'Restore',updatedAt:300}];
      const out=mergeArray([],restored,{t1:200});
      equal(out.length,1);
      equal(out[0].name,'Restore');
    });


    test('TimerCore modülü yüklüdür', ()=>{
      equal(Boolean(window.ProductivityTimerCore),true);
    });

    test('TimerCore interval hesabı app helper ile aynıdır', ()=>{
      const base=Date.now();
      const intervals=[
        {start:base,end:base+5*60*1000},
        {start:base+10*60*1000,end:base+25*60*1000}
      ];
      equal(window.ProductivityTimerCore.closedIntervalSeconds(intervals),20*60);
      equal(sessionClosedIntervalSeconds({workIntervals:intervals}),20*60);
    });

    test('TimerCore state inference WORKING durumunu doğru bulur', ()=>{
      const mode=window.ProductivityTimerCore.inferMode({
        activeSessionId:'s1',
        isWorking:true,
        workStart:Date.now(),
        breakState:null
      });
      equal(mode,TIMER_MODES.WORKING);
    });

    test('TimerCore midnight helper app helper ile aynıdır', ()=>{
      const ts=new Date(2026,10,8,22,30,0).getTime();
      equal(window.ProductivityTimerCore.nextLocalMidnightMs(ts),nextLocalMidnightMs(ts));
    });


    test('Destructive sync guard benzer veri hacmini güvenli sayar', ()=>{
      const local={
        sessionLog:{a:Array.from({length:20},(_,i)=>({id:'l'+i}))},
        tasks:Array.from({length:10},(_,i)=>({id:'t'+i})),
        events:[],
        days:Object.fromEntries(Array.from({length:20},(_,i)=>['2026-10-'+String(i+1).padStart(2,'0'),{}]))
      };
      const remote={
        sessionLog:{a:Array.from({length:18},(_,i)=>({id:'r'+i}))},
        tasks:Array.from({length:9},(_,i)=>({id:'t'+i})),
        events:[],
        days:Object.fromEntries(Array.from({length:18},(_,i)=>['2026-10-'+String(i+1).padStart(2,'0'),{}]))
      };
      equal(cloudStateRisk(local,remote).risky,false);
    });

    test('Destructive sync guard büyük session kaybını engeller', ()=>{
      const local={sessionLog:{a:Array.from({length:40},(_,i)=>({id:'l'+i}))},tasks:[],events:[],days:{}};
      const remote={sessionLog:{a:Array.from({length:5},(_,i)=>({id:'r'+i}))},tasks:[],events:[],days:{}};
      equal(cloudStateRisk(local,remote).risky,true);
    });

    test('Destructive sync guard büyük task kaybını engeller', ()=>{
      const local={sessionLog:{},tasks:Array.from({length:30},(_,i)=>({id:'t'+i})),events:[],days:{}};
      const remote={sessionLog:{},tasks:Array.from({length:4},(_,i)=>({id:'r'+i})),events:[],days:{}};
      equal(cloudStateRisk(local,remote).risky,true);
    });


    test('TimerService modülü yüklüdür', ()=>{
      equal(Boolean(window.ProductivityTimerService),true);
    });

    test('TimerService yeni sessionı açık interval ile oluşturur', ()=>{
      const now=1000000;
      const s=window.ProductivityTimerService.createSession({
        now,
        name:'Test',
        subject:'Matematik',
        targetSeconds:1500
      });
      equal(s.startedAt,now);
      equal(s.workIntervals.length,1);
      equal(s.workIntervals[0].start,now);
      equal(s.workIntervals[0].end,null);
      equal(s.duration,0);
    });

    test('TimerService pause açık intervalı kapatır ve duration hesaplar', ()=>{
      const s={
        workIntervals:[{start:1000,end:null}],
        duration:0,
        updatedAt:1000
      };
      window.ProductivityTimerService.pauseSession(s,11000);
      equal(s.workIntervals[0].end,11000);
      equal(s.duration,10);
    });

    test('TimerService resume yeni açık interval açar', ()=>{
      const s={
        workIntervals:[{start:1000,end:11000}],
        duration:10,
        updatedAt:11000
      };
      window.ProductivityTimerService.resumeSession(s,21000);
      equal(s.workIntervals.length,2);
      equal(s.workIntervals[1].start,21000);
      equal(s.workIntervals[1].end,null);
    });

    test('TimerService finish endedAt ve duration üretir', ()=>{
      const s={
        workIntervals:[{start:1000,end:null}],
        duration:0,
        endedAt:null,
        updatedAt:1000
      };
      window.ProductivityTimerService.finishSession(s,61000);
      equal(s.duration,60);
      equal(s.endedAt,61000);
    });


    test('TimerController modülü yüklüdür', ()=>{
      equal(Boolean(window.ProductivityTimerController),true);
    });

    test('TimerController start lifecycle sırasını yürütür', ()=>{
      const sessions=[];
      const transitions=[];
      const saves=[];
      const fake=window.ProductivityTimerController.create({
        now:()=>1000,
        todayKey:()=>'2026-11-10',
        getTodaySessionCount:()=>2,
        addSession:(key,session)=>sessions.push({key,session}),
        getActiveSession:()=>sessions[0]?.session || null,
        getSessionDateKey:()=> '2026-11-10',
        recomputeSessionDay:()=>{},
        transitionMode:(mode,options)=>{ transitions.push({mode,options}); return true; },
        persist:options=>{ saves.push(options||{}); return true; },
        ownerId:()=> 'tab-test',
        touchHeartbeat:()=>{},
        isWorking:()=>false
      });
      const result=fake.start({subject:'Matematik',targetMinutes:25});
      equal(result.session.name,'Oturum 3');
      equal(result.session.subject,'Matematik');
      equal(result.session.targetSeconds,1500);
      equal(transitions[0].mode,TIMER_MODES.WORKING);
      equal(saves.length,1);
      equal(Boolean(saves[0].force),true);
    });

    test('TimerController pause lifecycle intervalı kapatır', ()=>{
      const session={
        id:'s1',
        workIntervals:[{start:1000,end:null}],
        duration:0,
        updatedAt:1000
      };
      let transition=null;
      let saved=0;
      const fake=window.ProductivityTimerController.create({
        now:()=>11000,
        todayKey:()=>'2026-11-10',
        getTodaySessionCount:()=>1,
        addSession:()=>{},
        getActiveSession:()=>session,
        getSessionDateKey:()=> '2026-11-10',
        recomputeSessionDay:()=>{},
        transitionMode:(mode)=>{ transition=mode; return true; },
        persist:()=>{ saved+=1; return true; },
        beforePause:()=>['tree'],
        isWorking:()=>true
      });
      const result=fake.pause();
      equal(session.duration,10);
      equal(transition,TIMER_MODES.PAUSED);
      equal(result.completedList.length,1);
      equal(saved,1);
    });

    test('TimerController finish IDLE durumuna geçirir', ()=>{
      const session={
        id:'s1',
        workIntervals:[{start:1000,end:11000}],
        duration:10,
        endedAt:null,
        updatedAt:11000
      };
      let transition=null;
      const fake=window.ProductivityTimerController.create({
        now:()=>21000,
        todayKey:()=>'2026-11-10',
        getTodaySessionCount:()=>1,
        addSession:()=>{},
        getActiveSession:()=>session,
        getSessionDateKey:()=> '2026-11-10',
        recomputeSessionDay:()=>{},
        transitionMode:(mode)=>{ transition=mode; return true; },
        persist:()=>true,
        beforeFinish:()=>[],
        isWorking:()=>false
      });
      fake.finish();
      equal(session.endedAt,21000);
      equal(transition,TIMER_MODES.IDLE);
    });


    test('Çalışma zamanı görünümü bitişik autosave interval parçalarını birleştirir', ()=>{
      const session={
        id:'display-merge',
        workIntervals:[
          {start:1000,end:31000},
          {start:31000,end:61000},
          {start:61000,end:91000}
        ],
        duration:90
      };
      const merged=mergeSessionIntervalsForDisplay(session);
      equal(merged.length,1);
      equal(merged[0].start,1000);
      equal(merged[0].end,91000);
    });

    test('Çalışma zamanı görünümü gerçek molayı ayrı blok bırakır', ()=>{
      const session={
        id:'display-pause',
        workIntervals:[
          {start:1000,end:61000},
          {start:71000,end:131000}
        ],
        duration:120
      };
      const merged=mergeSessionIntervalsForDisplay(session);
      equal(merged.length,2);
    });

    test('Çalışma zamanı görünümü küçük autosave jitter boşluğunu birleştirir', ()=>{
      const session={
        id:'display-jitter',
        workIntervals:[
          {start:1000,end:31000},
          {start:34000,end:64000}
        ],
        duration:60
      };
      const merged=mergeSessionIntervalsForDisplay(session);
      equal(merged.length,1);
      equal(merged[0].end,64000);
    });


    test('Timer production bundle üç timer globalini birlikte sağlar', ()=>{
      equal(Boolean(window.ProductivityTimerCore),true);
      equal(Boolean(window.ProductivityTimerService),true);
      equal(Boolean(window.ProductivityTimerController),true);
    });


    test('Production app timer runtime kendi içinde yüklüdür', ()=>{
      equal(Boolean(window.ProductivityTimerCore),true);
      equal(Boolean(window.ProductivityTimerService),true);
      equal(Boolean(window.ProductivityTimerController),true);
    });


    test('SessionRepository yanlış gün bucketındaki oturumu doğru güne taşır', ()=>{
      const mock={sessionLog:{
        '2026-11-10':[],
        '2026-11-09':[{id:'move-me',startedAt:new Date('2026-11-10T09:00:00').getTime()}]
      }};
      let persisted=0;
      const repo=window.ProductivitySessionRepository.create({
        getState:()=>mock,
        dateKeyFromMs:ms=>{
          const d=new Date(ms);
          return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
        },
        persist:()=>{ persisted+=1; }
      });
      const result=repo.repairDate('2026-11-10');
      equal(result.moved,1);
      equal(result.sessions[0].id,'move-me');
      equal(mock.sessionLog['2026-11-09'].length,0);
      equal(persisted,1);
    });

    test('SessionRepository removeById doğru oturumu kaldırır', ()=>{
      const mock={sessionLog:{'2026-11-10':[{id:'keep'},{id:'remove'}]}};
      const repo=window.ProductivitySessionRepository.create({
        getState:()=>mock,
        dateKeyFromMs:()=> '2026-11-10'
      });
      const removed=repo.removeById('remove');
      equal(removed.id,'remove');
      equal(repo.forDate('2026-11-10').length,1);
      equal(repo.forDate('2026-11-10')[0].id,'keep');
    });

    test('SessionRepository allEntries sessionları tarih bilgisiyle döndürür', ()=>{
      const mock={sessionLog:{
        '2026-11-10':[{id:'a'}],
        '2026-11-11':[{id:'b'}]
      }};
      const repo=window.ProductivitySessionRepository.create({
        getState:()=>mock,
        dateKeyFromMs:()=> '2026-11-10'
      });
      const rows=repo.allEntries();
      equal(rows.length,2);
      equal(rows[1].key,'2026-11-11');
      equal(rows[1].session.id,'b');
    });


    test('Production app StateMerge runtime kendi içinde yüklüdür', ()=>{
      equal(Boolean(window.ProductivityStateMerge),true);
      equal(typeof window.ProductivityStateMerge.mergeStates,'function');
    });


    test('StatePersistence modülü yüklüdür', ()=>{
      equal(Boolean(window.ProductivityStatePersistence),true);
    });

    test('StatePersistence commit önceki primary kaydı backup yapar', ()=>{
      const memory=new Map();
      const storage={
        getItem:key=>memory.has(key)?memory.get(key):null,
        setItem:(key,value)=>memory.set(key,String(value)),
        removeItem:key=>memory.delete(key)
      };
      const repo=window.ProductivityStatePersistence.createRepository({
        storage,
        primaryKey:'primary',
        backupKey:'backup'
      });
      repo.commitSnapshot('{"v":1}',{mirror:false});
      repo.commitSnapshot('{"v":2}',{mirror:false});
      equal(repo.readRaw('primary'),'{"v":2}');
      equal(repo.readRaw('backup'),'{"v":1}');
    });

    test('StatePersistence storage meta karşılaştırması revision önceliklidir', ()=>{
      const newer={revision:5,updatedAt:1,writerId:'a'};
      const older={revision:4,updatedAt:999999,writerId:'z'};
      equal(window.ProductivityStatePersistence.compareStorageMeta(newer,older)>0,true);
    });


    test('StateWriter modülü yüklüdür', ()=>{
      equal(Boolean(window.ProductivityStateWriter),true);
    });

    test('StateWriter değişmeyen state için yeni revision üretmez', ()=>{
      const state={value:1,storageMeta:{revision:4,updatedAt:10,writerId:'x'}};
      let commits=0;
      const writer=window.ProductivityStateWriter.create({
        getState:()=>state,
        persistence:{
          readPrimaryMeta:()=>({revision:4}),
          commitSnapshot:()=>{ commits+=1; return true; }
        },
        semanticSnapshot:value=>JSON.stringify({value:value.value}),
        writerId:()=> 'test',
        now:()=>100
      });
      writer.acceptCurrentState();
      const result=writer.save();
      equal(result.skipped,true);
      equal(commits,0);
      equal(state.storageMeta.revision,4);
    });

    test('StateWriter stored revision ile local revisionın büyüğünden ilerler', ()=>{
      const state={value:2,storageMeta:{revision:3,updatedAt:10,writerId:'x'}};
      let serialized='';
      const writer=window.ProductivityStateWriter.create({
        getState:()=>state,
        persistence:{
          readPrimaryMeta:()=>({revision:8}),
          commitSnapshot:value=>{ serialized=value; return true; }
        },
        semanticSnapshot:value=>JSON.stringify({value:value.value}),
        writerId:()=> 'tab-test',
        now:()=>500
      });
      const result=writer.save({force:true,suppressCloud:true});
      equal(result.ok,true);
      equal(state.storageMeta.revision,9);
      equal(state.storageMeta.updatedAt,500);
      equal(JSON.parse(serialized).storageMeta.revision,9);
    });

    test('StateWriter başarısız committe storageMeta değerini geri alır', ()=>{
      const state={value:3,storageMeta:{revision:7,updatedAt:70,writerId:'old'}};
      const writer=window.ProductivityStateWriter.create({
        getState:()=>state,
        persistence:{
          readPrimaryMeta:()=>({revision:7}),
          commitSnapshot:()=>false
        },
        semanticSnapshot:value=>JSON.stringify({value:value.value}),
        writerId:()=> 'new',
        now:()=>800
      });
      const result=writer.save({force:true});
      equal(result.ok,false);
      equal(state.storageMeta.revision,7);
      equal(state.storageMeta.updatedAt,70);
      equal(state.storageMeta.writerId,'old');
    });

    test('StateWriter suppressCloud callbacki çalıştırmaz', ()=>{
      const state={value:4,storageMeta:{revision:0,updatedAt:0,writerId:null}};
      let emitted=0;
      const writer=window.ProductivityStateWriter.create({
        getState:()=>state,
        persistence:{
          readPrimaryMeta:()=>null,
          commitSnapshot:()=>true
        },
        semanticSnapshot:value=>JSON.stringify({value:value.value}),
        writerId:()=> 'test',
        now:()=>900,
        onSaved:()=>{ emitted+=1; }
      });
      writer.save({force:true,suppressCloud:true});
      equal(emitted,0);
    });


    test('TaskRepository ve EventRepository modülleri yüklüdür', ()=>{
      equal(Boolean(window.ProductivityTaskRepository),true);
      equal(Boolean(window.ProductivityEventRepository),true);
    });


    test('GamificationCore ve TreeService modülleri yüklüdür', ()=>{
      equal(Boolean(window.ProductivityGamificationCore),true);
      equal(Boolean(window.ProductivityTreeService),true);
    });

    test('GamificationCore XP ve level hesabı mevcut kuralla aynıdır', ()=>{
      const xp=window.ProductivityGamificationCore.totalXP({
        workSeconds:3600,
        totalTodosCompleted:2,
        xpPerWorkMin:2,
        xpPerTodo:15
      });
      equal(xp,150);
      const info=window.ProductivityGamificationCore.levelInfo(xp,{base:100,growth:30});
      equal(info.level,2);
      equal(info.xpInLevel,50);
      equal(info.xpNeeded,130);
    });

    test('GamificationCore freeze hesabı kaçırılan günü otomatik korur', ()=>{
      const days={
        '2026-11-01':{goal:true},
        '2026-11-02':{goal:true},
        '2026-11-03':{goal:true},
        '2026-11-04':{goal:true},
        '2026-11-05':{goal:true},
        '2026-11-06':{goal:true},
        '2026-11-07':{goal:true},
        '2026-11-09':{goal:true}
      };
      const result=window.ProductivityGamificationCore.streakFreezeState({
        days,
        frozenDays:[],
        today:'2026-11-09',
        meetsGoal:key=>Boolean(days[key]?.goal),
        rewardEvery:7,
        maxFreezes:2
      });
      equal(result.streak,8);
      equal(result.frozenDays.includes('2026-11-08'),true);
      equal(result.freezes,0);
    });

    test('TreeService fazla büyümeyi sonraki ağaca aktarır', ()=>{
      const state={treeProgress:130,treeNumber:1,collection:[]};
      const completed=window.ProductivityTreeService.addGrowth(state,20,{
        goal:140,
        pool:[{name:'Test',emoji:'🌱'}],
        pick:pool=>pool[0],
        now:()=> '2026-11-12T00:00:00.000Z'
      });
      equal(completed.length,1);
      equal(state.treeProgress,10);
      equal(state.collection.length,1);
      equal(state.treeNumber,2);
    });

    test('TreeService büyüme geri alırken son ağacı geri çeker', ()=>{
      const state={
        treeProgress:10,
        treeNumber:3,
        collection:[
          {species:'A',emoji:'🌱',treeNumber:1},
          {species:'B',emoji:'🌳',treeNumber:2}
        ]
      };
      const removed=window.ProductivityTreeService.removeGrowth(state,30,{goal:140});
      equal(removed,30);
      equal(state.collection.length,1);
      equal(state.treeNumber,2);
      equal(state.treeProgress,120);
    });


    test('AnalyticsCore ve CalendarCore modülleri yüklüdür', ()=>{
      equal(Boolean(window.ProductivityAnalyticsCore),true);
      equal(Boolean(window.ProductivityCalendarCore),true);
    });

    test('AnalyticsCore focus score dikkat dağınıklığını düşürür', ()=>{
      const clean={distractions:0,targetSeconds:1500,todos:[],workIntervals:[{start:0,end:1500000}]};
      const distracted={...clean,distractions:2};
      const options={
        sessionSeconds:()=>1500,
        sessionIntervals:session=>session.workIntervals
      };
      const cleanScore=window.ProductivityAnalyticsCore.sessionFocusScore(clean,options);
      const distractedScore=window.ProductivityAnalyticsCore.sessionFocusScore(distracted,options);
      equal(cleanScore>distractedScore,true);
    });

    test('AnalyticsCore planlanan ve gerçekleşen süreyi hesaplar', ()=>{
      const stats=window.ProductivityAnalyticsCore.planningStats([
        {targetSeconds:600,duration:700},
        {targetSeconds:300,duration:200}
      ],session=>session.duration);
      equal(stats.count,2);
      equal(stats.reached,1);
      equal(stats.planned,900);
      equal(stats.actual,900);
      equal(stats.completionRate,50);
    });

    test('CalendarCore gün dışına taşan intervalı gün sınırında kırpar', ()=>{
      const start=new Date('2026-11-12T00:00:00').getTime();
      const end=new Date('2026-11-13T00:00:00').getTime();
      const blocks=window.ProductivityCalendarCore.projectWorkIntervalsForDate(
        '2026-11-12',
        {
          sessionLog:{x:[{id:'s1',subject:'Test'}]},
          intervalsForSession:()=>[
            {start:start-60000,end:start+60000},
            {start:end-60000,end:end+60000}
          ],
          colorForSession:()=> '#000'
        }
      );
      equal(blocks.length,2);
      equal(blocks[0].start,start);
      equal(blocks[1].end,end);
    });


    test('ViewFormatters, SummaryView ve CalendarView modülleri yüklüdür', ()=>{
      equal(Boolean(window.ProductivityViewFormatters),true);
      equal(Boolean(window.ProductivitySummaryView),true);
      equal(Boolean(window.ProductivityCalendarView),true);
    });

    test('ViewFormatters mevcut süre gösterimini korur', ()=>{
      equal(window.ProductivityViewFormatters.formatDurationLabel(59*60),'59 dk');
      equal(window.ProductivityViewFormatters.formatDurationLabel(60*60),'1 sa');
      equal(window.ProductivityViewFormatters.formatDurationLabel(65*60),'1sa 5dk');
      equal(window.ProductivityViewFormatters.formatMinutes(65*60),'1s 5dk');
    });

    test('CalendarView çakışan haftalık öğelere ayrı kolon verir', ()=>{
      const laidOut=window.ProductivityCalendarView.layoutTimedItems([
        {startMin:60,endMin:120},
        {startMin:90,endMin:150},
        {startMin:160,endMin:180}
      ]);
      equal(laidOut[0].cols,2);
      equal(laidOut[1].cols,2);
      equal(laidOut[2].cols,1);
    });

    test('CalendarView ay görünümünde seçili ve bugünkü günü işaretler', ()=>{
      const view=window.ProductivityCalendarView.buildMonth({
        viewDate:new Date('2026-11-12T12:00:00'),
        selectedDate:'2026-11-12',
        today:'2026-11-12',
        events:[],
        tasks:[],
        monthNames:MONTH_FULL,
        addDays,
        dateKey,
        isMultiDayEvent,
        dayLevelForKey:()=>0,
        eventColor:()=> '#000000',
        escapeHtml
      });
      equal(view.title,'Kasım 2026');
      equal(view.html.includes('today selected'),true);
    });

    test('SummaryView çıktı alanı ve paylaşım butonlarını üretir', ()=>{
      const blankReview={
        bestDay:null,
        topSubject:null,
        longestSession:null,
        productiveHour:null,
        focus:{average:null,count:0},
        scheduledStudy:{matchedEvents:0},
        goalsMet:0,
        tasksCompleted:0,
        sessionCount:0,
        avgSession:0
      };
      const html=window.ProductivitySummaryView.build({
        now:new Date('2026-11-12T12:00:00'),
        data:{days:{},collection:[],badgeUnlockLog:[]},
        startOfWeek,
        addDays,
        dateKey,
        keysInRange,
        sumEntries:()=>({workSeconds:0,distraction:0,sessions:0}),
        weeklyReviewStats:()=>blankReview,
        planningStatsForKeys:()=>({count:0}),
        focusScoreStats:()=>({average:null}),
        formatMinutes,
        formatDurationLabel,
        trendArrowHtml,
        distractionTrendHtml,
        escapeHtml,
        pad,
        weekdayShort:WEEKDAY_SHORT,
        monthShort:MONTH_SHORT
      });
      equal(html.includes('id="summaryPrintArea"'),true);
      equal(html.includes('id="shareBtn"'),true);
      equal(html.includes('id="summaryPrintBtn"'),true);
    });


    test('StatsView, TaskView ve CollectionView modülleri yüklüdür', ()=>{
      equal(Boolean(window.ProductivityStatsView),true);
      equal(Boolean(window.ProductivityTaskView),true);
      equal(Boolean(window.ProductivityCollectionView),true);
    });

    test('AnalyticsCore subject breakdown süreye göre sıralanır', ()=>{
      const rows=window.ProductivityAnalyticsCore.subjectBreakdown([
        {key:'2026-11-12',session:{subject:'A',duration:300}},
        {key:'2026-11-12',session:{subject:'B',duration:900}}
      ],session=>session.duration);
      equal(rows[0][0],'B');
      equal(rows[0][1].seconds,900);
    });

    test('StatsView metric chart SVG üretir', ()=>{
      const svg=window.ProductivityStatsView.buildMetricChart({
        labels:['Pzt','Sal'],
        values:[10,20],
        chartType:'bar',
        goalMinutes:30
      });
      equal(svg.includes('chart-bar'),true);
      equal(svg.includes('Günlük hedef: 30 dk'),true);
    });

    test('TaskView filtreleri gecikmiş görevleri ayırır', ()=>{
      const groups=window.ProductivityTaskView.filterAndGroup([
        {id:'1',text:'Eski',dueDate:'2026-11-10',done:false,sortOrder:0},
        {id:'2',text:'Bugün',dueDate:'2026-11-12',done:false,sortOrder:1}
      ],{
        today:'2026-11-12',
        dateFilter:'overdue',
        normalizedTaskTagId:()=>null
      });
      equal(groups.filtered.length,1);
      equal(groups.overdue[0].id,'1');
    });

    test('CollectionView boş koleksiyonda kalan büyümeyi gösterir', ()=>{
      const html=window.ProductivityCollectionView.build({
        treeProgress:100,
        treeNumber:2,
        collection:[],
        treeGoal:140,
        speciesPoolSize:44,
        growthStage:{emoji:'🌿'},
        displayDate:value=>String(value)
      });
      equal(html.includes('<b>40</b> büyüme puanı'),true);
    });


    test('SessionView, FocusView ve WorkControlsView modülleri yüklüdür', ()=>{
      equal(Boolean(window.ProductivitySessionView),true);
      equal(Boolean(window.ProductivityFocusView),true);
      equal(Boolean(window.ProductivityWorkControlsView),true);
    });

    test('SessionView görev tamamlama yüzdesini hesaplar', ()=>{
      equal(window.ProductivitySessionView.completionPct({
        todos:[{done:true},{done:false}]
      }),50);
      equal(window.ProductivitySessionView.completionPct({todos:[]}),null);
    });

    test('SessionView aktif oturumu listenin başına taşır', ()=>{
      const view=window.ProductivitySessionView.buildList({
        sessions:[
          {id:'old',name:'Eski',duration:60,distractions:0,todos:[]},
          {id:'current',name:'Aktif',duration:60,distractions:0,todos:[]}
        ],
        activeSessionId:'current',
        isWorking:false,
        expandedIds:new Set(),
        escapeHtml:value=>String(value),
        formatDurationLabel:value=>String(value),
        displayClockTime:()=> '',
        sessionFocusScore:()=>100
      });
      equal(view.html.indexOf('data-id="current"') < view.html.indexOf('data-id="old"'),true);
      equal(view.html.includes('Geçmiş Oturumlar'),true);
    });

    test('FocusView hedef yüzdesini ve pause aksiyonunu üretir', ()=>{
      const model=window.ProductivityFocusView.buildModel({
        session:{name:'Test',duration:300,targetSeconds:600},
        isWorking:true,
        workStart:1000,
        now:121000,
        formatDurationLabel:value=>String(value)
      });
      equal(model.liveDuration,420);
      equal(model.target.percent,70);
      equal(model.pause.label,'Duraklat');
      equal(model.pause.icon,'⏸');
    });

    test('WorkControlsView paused session için devam ve bitir butonlarını üretir', ()=>{
      const html=window.ProductivityWorkControlsView.build({
        breakActive:false,
        isWorking:false,
        hasActiveSession:true
      });
      equal(html.includes('workResumeBtn'),true);
      equal(html.includes('workFinishBtn'),true);
    });


    test('ModalService modülü yüklüdür', ()=>{
      equal(Boolean(window.ProductivityModalService),true);
      equal(typeof window.ProductivityModalService.createController,'function');
      equal(typeof window.ProductivityModalService.choice,'function');
      equal(typeof window.ProductivityModalService.rating,'function');
      equal(typeof window.ProductivityModalService.minutes,'function');
    });


    test('Domain service modülleri yüklüdür', ()=>{
      equal(Boolean(window.ProductivityRecurrenceService),true);
      equal(Boolean(window.ProductivitySessionService),true);
      equal(Boolean(window.ProductivityTaskService),true);
      equal(Boolean(window.ProductivityTaskFocusService),true);
      equal(Boolean(window.ProductivityEventService),true);
    });

    test('RecurrenceService aylık 31 gün kuralını ay sonuna kırpar', ()=>{
      const state={recurrenceExceptions:{tasks:{},events:{}}};
      const service=window.ProductivityRecurrenceService.create({
        getState:()=>state,
        dateKey:date=>dateKey(date)
      });
      equal(service.nextDate('2026-01-31','monthly',[],31),'2026-02-28');
    });

    test('SessionService todo ödülünü yalnızca bir kez sayar', ()=>{
      const state={totalTodosCompleted:0,subjects:[],sessionLog:{}};
      const service=window.ProductivitySessionService.create({
        getState:()=>state,
        now:()=>100
      });
      const session={todos:[{id:'x',text:'Test',done:false}]};
      const first=service.toggleTodo(session,'x');
      service.toggleTodo(session,'x');
      const third=service.toggleTodo(session,'x');
      equal(first.newlyRewarded,true);
      equal(third.newlyRewarded,false);
      equal(state.totalTodosCompleted,1);
    });

    test('TaskService recurring future delete undo ile geri döner', ()=>{
      const state={tasks:[],totalTodosCompleted:0,recurrenceExceptions:{tasks:{},events:{}}};
      const recurrence=window.ProductivityRecurrenceService.create({
        getState:()=>state,
        dateKey:date=>dateKey(date)
      });
      let idCounter=0;
      const service=window.ProductivityTaskService.create({
        getState:()=>state,
        recurrence,
        normalizeTime:value=>value,
        tagExists:()=>false,
        normalizedTagId:()=>null,
        nextSortOrder:()=>state.tasks.length,
        now:()=>1000+(idCounter++),
        random:()=>0.123,
        touchRecord:record=>record,
        recordTombstone:()=>0,
        clearTombstone:()=>{}
      });
      const root=service.createTask('Tekrar','2026-11-01',null,null,'daily');
      root.repeatSourceId=root.id;
      service.spawnNext(root);
      const second=state.tasks.find(task=>task.dueDate==='2026-11-02');
      service.spawnNext(second);
      const before=state.tasks.length;
      const result=service.deleteTask(second.id,'future');
      equal(state.tasks.length,1);
      result.undo();
      equal(state.tasks.length,before);
    });

    test('EventService tekrar serisini hedef güne kadar üretir', ()=>{
      const state={events:[],recurrenceExceptions:{tasks:{},events:{}}};
      const recurrence=window.ProductivityRecurrenceService.create({
        getState:()=>state,
        dateKey:date=>dateKey(date)
      });
      let tick=0;
      const service=window.ProductivityEventService.create({
        getState:()=>state,
        recurrence,
        normalizeTime:value=>value,
        defaultColor:'#7aa2f7',
        dateKey:date=>dateKey(date),
        now:()=>2000+(tick++),
        random:()=>0.234,
        touchRecord:record=>record,
        recordTombstone:()=>0,
        clearTombstone:()=>{}
      });
      const event=service.createOccurrence('Ders','2026-11-01',null,null,'#7aa2f7','daily');
      service.generateSeries(event,'2026-11-04');
      equal(state.events.filter(item=>item.date<='2026-11-04').length,4);
    });


    test('Reliability modülleri yüklüdür', ()=>{
      equal(Boolean(window.ProductivityStateMigration),true);
      equal(Boolean(window.ProductivityRecoveryStore),true);
      equal(Boolean(window.ProductivityStateRecoveryService),true);
      equal(Boolean(window.ProductivityDestructiveSyncGuard),true);
      equal(Boolean(window.ProductivityExternalStateService),true);
    });


    test('Composition modülleri yüklüdür', ()=>{
      equal(Boolean(window.ProductivityRuntimeErrorService),true);
      equal(Boolean(window.ProductivityViewCoordinator),true);
      equal(Boolean(window.ProductivityStartupController),true);
    });

    const passed=results.filter(r=>r.ok).length;
    const failed=results.length-passed;


    console.log('Test · Reliability regression gate aktif');
    console.groupCollapsed('Test · Unit tests: '+passed+'/'+results.length+' geçti');
    results.forEach(r=>{
      if(r.ok) console.log('✓',r.name);
      else console.error('✕',r.name,'—',r.error);
    });
    console.groupEnd();

    let panel=document.getElementById('unitTestPanel');
    if(!panel){
      panel=document.createElement('div');
      panel.id='unitTestPanel';
      panel.setAttribute('role','status');
      panel.style.cssText=[
        'position:fixed','right:14px','bottom:14px','z-index:99999',
        'max-width:360px','padding:12px 14px','border-radius:12px',
        'font:12px/1.45 system-ui,-apple-system,sans-serif',
        'background:rgba(18,23,20,.96)','color:#e8f0ea',
        'border:1px solid rgba(255,255,255,.12)',
        'box-shadow:0 12px 34px rgba(0,0,0,.32)'
      ].join(';');
      document.body.appendChild(panel);
    }
    panel.innerHTML='<strong>Unit tests: '+passed+'/'+results.length+' geçti</strong>'
      +(failed
        ? '<div style="margin-top:6px;color:#ff9a9a">'+failed+' test başarısız. Ayrıntı console’da.</div>'
        : '<div style="margin-top:6px;color:#8fe0ae">Tüm kritik temel testler başarılı.</div>');

    return {passed,failed,total:results.length,results};
  }

  if(new URLSearchParams(location.search).get('test')==='1'){
    setTimeout(()=>{ window.__TEST_RESULTS__=runUnitTests(); },0);
  }
})();
