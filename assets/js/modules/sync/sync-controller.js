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
