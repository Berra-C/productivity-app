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
