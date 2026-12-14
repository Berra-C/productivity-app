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
