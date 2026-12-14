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
