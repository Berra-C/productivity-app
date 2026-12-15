// Deterministic in-memory IndexedDB fixture for about:blank Chromium / Node tests.
// NOT a browser IndexedDB integration test. Serializes transactions and supports
// abort without committing writes, including requests enqueued in onsuccess.
function installTestIndexedDB(target){
  const databases=new Map();
  const clone=x=>x===undefined?undefined:JSON.parse(JSON.stringify(x));
  const later=fn=>queueMicrotask(fn);
  const control={abortNextWrite:false,holdNextWrite:null};
  function createDatabase(){
    const stores=new Map(); let queue=Promise.resolve();
    return {
      objectStoreNames:{contains:key=>stores.has(key)},
      createObjectStore:key=>{stores.set(key,new Map());},
      transaction(name,mode){
        const requests=[]; let active=true,working,aborted=false;
        let tx={error:null,oncomplete:null,onabort:null,onerror:null,abort(){aborted=true;}};
        const add=fn=>{if(!active)throw Error('inactive transaction');const req={};requests.push(()=>{req.result=clone(fn());req.onsuccess?.();});return req;};
        const store={get:key=>add(()=>working.get(key)),getAll:()=>add(()=>[...working.values()]),put:value=>add(()=>{working.set(value.key,clone(value));return value.key;}),delete:key=>add(()=>working.delete(key))};
        tx.objectStore=()=>store;
        queue=queue.then(async()=>{
          working=new Map(stores.get(name)||[]);
          try{
            if(mode==='readwrite' && control.holdNextWrite){const hold=control.holdNextWrite;control.holdNextWrite=null;await hold;}
            for(let i=0;i<requests.length&&!aborted;i++)requests[i]();
            if(mode==='readwrite'&&control.abortNextWrite){control.abortNextWrite=false;aborted=true;}
            active=false;
            if(aborted){tx.onabort?.();return;}
            if(mode==='readwrite') stores.set(name,working);
            tx.oncomplete?.();
          }catch(error){active=false;tx.error=error;tx.onerror?.();tx.onabort?.();}
        });
        return tx;
      },close(){}
    };
  }
  Object.defineProperty(target,'indexedDB',{configurable:true,value:{open(name){
    const req={};later(()=>{let db=databases.get(name);if(!db){db=createDatabase();databases.set(name,db);req.result=db;req.onupgradeneeded?.();}req.result=db;req.onsuccess?.();});return req;
  }}});
  return control;
}
module.exports={installTestIndexedDB};
