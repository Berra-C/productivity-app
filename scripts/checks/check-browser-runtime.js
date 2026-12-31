const fs=require('fs');
const path=require('path');
const os=require('os');
const {spawn}=require('child_process');

const root=path.resolve(__dirname,'..');

function chromiumBinary(){
  const candidates=[
    process.env.CHROMIUM_BIN,
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable'
  ].filter(Boolean);

  return candidates.find(file=>fs.existsSync(file)) || null;
}

function sleep(ms){
  return new Promise(resolve=>setTimeout(resolve,ms));
}

async function waitFor(fn,timeout=15000){
  const started=Date.now();
  let lastError=null;

  while(Date.now()-started<timeout){
    try{
      const value=await fn();
      if(value) return value;
    }catch(error){
      lastError=error;
    }
    await sleep(80);
  }

  throw lastError || new Error('browser wait timeout');
}

class CDP {
  constructor(url){
    this.ws=new WebSocket(url);
    this.nextId=0;
    this.pending=new Map();
    this.events=[];
    this.defaultSessionId=null;

    this.openPromise=new Promise((resolve,reject)=>{
      const cleanup=()=>{
        this.ws.removeEventListener('open',onOpen);
        this.ws.removeEventListener('error',onError);
      };

      const onOpen=()=>{
        cleanup();
        resolve();
      };

      const onError=event=>{
        cleanup();
        reject(event);
      };

      this.ws.addEventListener('open',onOpen);
      this.ws.addEventListener('error',onError);

      if(this.ws.readyState===WebSocket.OPEN){
        onOpen();
      }else if(
        this.ws.readyState===WebSocket.CLOSING ||
        this.ws.readyState===WebSocket.CLOSED
      ){
        onError(new Error('CDP WebSocket closed before open'));
      }
    });

    this.ws.onmessage=event=>{
      const message=JSON.parse(event.data);

      if(message.id){
        const pending=this.pending.get(message.id);
        if(!pending) return;

        this.pending.delete(message.id);

        if(message.error){
          pending.reject(
            new Error(JSON.stringify(message.error))
          );
        }else{
          pending.resolve(message.result);
        }
        return;
      }

      this.events.push(message);
    };
  }

  open(){
    if(this.ws.readyState===WebSocket.OPEN){
      return Promise.resolve();
    }

    return this.openPromise;
  }

  send(method,params={},sessionId=this.defaultSessionId){
    return new Promise((resolve,reject)=>{
      const id=++this.nextId;
      this.pending.set(id,{resolve,reject});

      const message={id,method,params};

      if(sessionId){
        message.sessionId=sessionId;
      }

      this.ws.send(JSON.stringify(message));
    });
  }

  async evaluate(expression,awaitPromise=true){
    const result=await this.send('Runtime.evaluate',{
      expression,
      awaitPromise,
      returnByValue:true,
      userGesture:true
    });

    if(result.exceptionDetails){
      throw new Error(
        result.exceptionDetails.exception?.description ||
        result.exceptionDetails.text ||
        'Runtime.evaluate failed'
      );
    }

    return result.result.value;
  }

  close(){
    this.ws.close();
  }
}

function stripExternalAssets(html){
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'')
    .replace(/<script\b[^>]*\/?>/gi,'')
    .replace(
      /<link\b[^>]*rel=["'](?:stylesheet|manifest)["'][^>]*>/gi,
      ''
    );
}

function browserStubs(){
  return `(()=>{
    const memory=new Map();

    const storage={
      getItem:key=>
        memory.has(String(key))
          ? memory.get(String(key))
          : null,
      setItem:(key,value)=>
        memory.set(String(key),String(value)),
      removeItem:key=>memory.delete(String(key)),
      clear:()=>memory.clear(),
      key:index=>Array.from(memory.keys())[index] || null,
      get length(){ return memory.size; }
    };

    Object.defineProperty(window,'localStorage',{
      configurable:true,
      value:storage
    });

    Object.defineProperty(window,'sessionStorage',{
      configurable:true,
      value:storage
    });

    window.Notification=function(){};
    Notification.permission='denied';
    Notification.requestPermission=async()=> 'denied';

    window.AudioContext=undefined;
    window.webkitAudioContext=undefined;

    return true;
  })()`;
}

(async()=>{
  const chromium=chromiumBinary();

  if(!chromium){
    throw new Error(
      'Chromium bulunamadı. CHROMIUM_BIN ile Chromium/Chrome yolunu belirt.'
    );
  }

  const profile=fs.mkdtempSync(
    path.join(os.tmpdir(),'productivity-browser-check-')
  );

  let browserStderr='';

  const browser=spawn(
    chromium,
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--disable-extensions',
      '--remote-allow-origins=*',
      '--remote-debugging-address=127.0.0.1',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      'about:blank'
    ],
    {stdio:['ignore','ignore','pipe']}
  );

  browser.stderr?.on('data',chunk=>{
    browserStderr+=String(chunk);
    if(browserStderr.length>12000){
      browserStderr=browserStderr.slice(-12000);
    }
  });

  let cdp=null;

  try{
    const activePortFile=path.join(
      profile,
      'DevToolsActivePort'
    );

    const activePort=await waitFor(async()=>{
      if(!fs.existsSync(activePortFile)){
        if(browser.exitCode!==null){
          throw new Error(
            'Chromium exited before DevTools startup. '+
            browserStderr
          );
        }
        return null;
      }

      const lines=fs
        .readFileSync(activePortFile,'utf8')
        .split(/\r?\n/)
        .filter(Boolean);

      const port=Number(lines[0]);
      const browserPath=lines[1];

      if(
        !Number.isInteger(port) ||
        port<=0 ||
        !browserPath
      ){
        return null;
      }

      return {port,browserPath};
    },20000);

    const browserWebSocketUrl=
      `ws://127.0.0.1:${activePort.port}${activePort.browserPath}`;

    cdp=await waitFor(async()=>{
      if(browser.exitCode!==null){
        throw new Error(
          'Chromium exited before CDP attachment. '+
          browserStderr
        );
      }

      const candidate=new CDP(browserWebSocketUrl);

      try{
        await candidate.open();
        return candidate;
      }catch(error){
        try{
          candidate.close();
        }catch(closeError){}
        return null;
      }
    },10000);

    let targets=await cdp.send(
      'Target.getTargets',
      {},
      null
    );

    let pageTarget=targets.targetInfos.find(
      item=>item.type==='page'
    );

    if(!pageTarget){
      const created=await cdp.send(
        'Target.createTarget',
        {url:'about:blank'},
        null
      );

      targets=await cdp.send(
        'Target.getTargets',
        {},
        null
      );

      pageTarget=targets.targetInfos.find(
        item=>item.targetId===created.targetId
      );
    }

    if(!pageTarget){
      throw new Error(
        'Chromium page target bulunamadı.'
      );
    }

    const attached=await cdp.send(
      'Target.attachToTarget',
      {
        targetId:pageTarget.targetId,
        flatten:true
      },
      null
    );

    cdp.defaultSessionId=attached.sessionId;

    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');

    const frameTree=await cdp.send('Page.getFrameTree');
    const frameId=frameTree.frameTree.frame.id;

    const html=stripExternalAssets(
      fs.readFileSync(
        path.join(root,'index.html'),
        'utf8'
      )
    );

    await cdp.send('Page.setDocumentContent',{
      frameId,
      html
    });

    await cdp.evaluate(browserStubs());
    await cdp.evaluate(`(${require('./test-indexeddb-fixture').installTestIndexedDB.toString()})(window)`);

    // Real Chromium DOM, deterministic stand-in for the OS-managed PiP window.
    // Native always-on-top and OS focus behavior require a headed desktop test.
    await cdp.evaluate(`(()=>{
      Object.defineProperty(window,'isSecureContext',{configurable:true,value:true});
      const api={window:null,opens:0,async requestWindow(options){
        this.opens++;
        const frame=document.createElement('iframe');frame.hidden=true;document.body.append(frame);
        const target=new EventTarget();const fake={document:frame.contentDocument,closed:false,options,
          addEventListener:target.addEventListener.bind(target),
          setInterval:window.setInterval.bind(window),clearInterval:window.clearInterval.bind(window),
          resizeTo(w,h){this.options={width:w,height:h};},
          close(){if(this.closed)return;this.closed=true;api.window=null;target.dispatchEvent(new Event('pagehide'));frame.remove();}
        };this.window=fake;return fake;
      }};
      Object.defineProperty(window,'documentPictureInPicture',{configurable:true,value:api});
      return true;
    })()`);

    const productionScripts=[
      'assets/js/app.js',
      'assets/js/cloud-config.js',
      'assets/js/cloud-sync.js'
    ];

    // Production uses defer scripts in this exact order. Execute them inside
    // one Chromium task so promise microtasks from app.js cannot overtake
    // cloud-sync.js listener registration.
    const productionCode=productionScripts
      .map(relativePath=>
        fs.readFileSync(
          path.join(root,relativePath),
          'utf8'
        )
      )
      .join('\n;\n');

    await cdp.evaluate(productionCode,false);

    await waitFor(()=>
      cdp.evaluate(
        'Boolean(window.__APP_CLOUD_BRIDGE__)'
      ),
      15000
    );

    // Fresh-user onboarding should be dismissible.
    await cdp.evaluate(`
      (()=>{
        document.getElementById('onboardSkip')?.click();
        return true;
      })()
    `);

    // TASK: real DOM input -> click -> application state.
    await cdp.evaluate(`
      (()=>{
        const input=document.getElementById('taskInput');
        const button=document.getElementById('taskAddBtn');
        if(!input || !button) throw new Error('task controls missing');
        input.value='Browser regression task';
        button.click();
        return true;
      })()
    `);

    await waitFor(()=>
      cdp.evaluate(`
        window.__APP_CLOUD_BRIDGE__
          .exportState()
          .tasks
          .some(task=>task.text==='Browser regression task')
      `)
    );

    // Task delegation must also toggle completion.
    await cdp.evaluate(`
      (()=>{
        const button=document.querySelector(
          '[data-action="toggle-task"]'
        );
        if(!button) throw new Error('task toggle missing');
        button.click();
        return true;
      })()
    `);

    await waitFor(()=>
      cdp.evaluate(`
        window.__APP_CLOUD_BRIDGE__
          .exportState()
          .tasks
          .some(task=>
            task.text==='Browser regression task' &&
            task.done===true
          )
      `)
    );

    // Browser integration must also persist the mutation through the real
    // StateWriter/StatePersistence path (Storage itself is in-memory here).
    const persistedAfterTask=await cdp.evaluate(`
      (async()=>{await window.__APP_CLOUD_BRIDGE__.flushLocal();return (await window.__TEST_STORAGE__.readIndexedDBSnapshot())?.payload;})()
    `);

    if(!persistedAfterTask){
      throw new Error('primary storage was not written after task mutation');
    }

    const persistedTaskState=JSON.parse(persistedAfterTask);

    if(
      !persistedTaskState.tasks?.some(task=>
        task.text==='Browser regression task' &&
        task.done===true
      )
    ){
      throw new Error('completed task missing from serialized primary state');
    }

    // Cloud UI is initialized from the separately loaded production script.
    const cloudUiReady=await cdp.evaluate(`
      Boolean(document.getElementById('cloudStatus'))
    `);

    if(!cloudUiReady){
      throw new Error('cloud account UI did not initialize');
    }

    // TIMER: idle -> goal modal -> working.
    await cdp.evaluate(`
      (()=>{
        const button=document.getElementById('workToggle');
        if(!button) throw new Error('workToggle missing');
        button.click();
        return true;
      })()
    `);

    await waitFor(()=>
      cdp.evaluate(`
        document
          .getElementById('goalBackdrop')
          ?.classList
          .contains('show')
      `)
    );

    await cdp.evaluate(`
      (()=>{
        const input=document.getElementById('goalMinutesDisplay');
        const start=document.getElementById('goalStart');

        if(!input || !start){
          throw new Error('goal controls missing');
        }

        input.value='1';
        input.dispatchEvent(
          new Event('input',{bubbles:true})
        );
        start.click();
        return true;
      })()
    `);

    await waitFor(()=>
      cdp.evaluate(`
        window.__APP_CLOUD_BRIDGE__
          .exportState()
          .isWorking===true
      `)
    );

    const activeSessionId=await cdp.evaluate(`
      window.__APP_CLOUD_BRIDGE__
        .exportState()
        .activeSessionId
    `);

    if(!activeSessionId){
      throw new Error('active session id missing');
    }

    // Floating Timer: auto start, live view, control the same session, return/close.
    await waitFor(()=>cdp.evaluate(`Boolean(documentPictureInPicture.window?.document.querySelector('.clock')?.dataset.value)`));
    await cdp.evaluate(`(()=>{
      const api=documentPictureInPicture, d=api.window.document;
      if(api.opens!==1||api.window.options.width!==240||!d.querySelector('.name').textContent||d.querySelector('.goal').hidden)throw Error('Floating Timer initial view');
      if(!/^\\d{2}:\\d{2}:\\d{2}$/.test(d.querySelector('.clock').dataset.value))throw Error('Floating Timer clock format');
      d.querySelector('[data-action="toggle"]').click();
      const st=window.__APP_CLOUD_BRIDGE__.exportState();
      if(st.isWorking||st.activeSessionId!==${JSON.stringify(activeSessionId)})throw Error('PiP pause changed session identity');
      d.querySelector('[data-action="toggle"]').click();
      if(!window.__APP_CLOUD_BRIDGE__.exportState().isWorking)throw Error('PiP resume failed');
      d.querySelector('[data-action="finish"]').click();
      if(d.querySelector('.confirm').hidden||!window.__APP_CLOUD_BRIDGE__.exportState().isWorking)throw Error('PiP finish must request confirmation');
      d.querySelector('[data-action="cancel"]').click();
      if(d.querySelector('.goal').textContent.includes('Günlük hedef'))throw Error('Visible goal title must be removed');
      if(d.querySelector('.track').nextElementSibling!==d.querySelector('.goal-value'))throw Error('Goal value must follow track');
      for(const key of ['settings','return','toggle','finish']){
        const btn=d.querySelector('[data-action="'+key+'"]');
        const css=d.defaultView.getComputedStyle(btn);
        if(css.borderTopWidth!=='0px'||css.backgroundColor!=='rgba(0, 0, 0, 0)'||!btn.querySelector('svg'))throw Error('PiP icon style '+key);
      }
      if(!d.querySelector('.header [data-action="settings"]')||!d.querySelector('.header [data-action="return"]'))throw Error('PiP corner icons');
      d.querySelector('[data-action="settings"]').click();
      const secs=d.querySelector('[data-mini-pref="seconds"]');secs.checked=false;secs.dispatchEvent(new Event('change'));
      if(d.querySelector('.clock').dataset.value.split(':').length!==2||document.querySelector('[data-floating-pref="seconds"]').checked)throw Error('PiP hide seconds');
      const goalValue=d.querySelector('[data-mini-pref="goalValue"]');goalValue.checked=false;goalValue.dispatchEvent(new Event('change'));
      if(!d.querySelector('.goal-value').hidden||d.querySelector('.goal').hidden||document.querySelector('[data-floating-pref="goalValue"]').checked)throw Error('PiP hide goal number only');
      const range=d.querySelector('input[type="range"]');range.value='65';range.dispatchEvent(new Event('input',{bubbles:true}));
      if(d.querySelector('#mini').style.getPropertyValue('--opacity')!=='0.65')throw Error('PiP opacity');
      d.querySelector('[data-action="done"]').click();
      const old=Object.getOwnPropertyDescriptor(document,'visibilityState');
      Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});document.dispatchEvent(new Event('visibilitychange'));
      if(!api.window)throw Error('PiP closed when leaving');
      Object.defineProperty(document,'visibilityState',{configurable:true,value:'visible'});document.dispatchEvent(new Event('visibilitychange'));
      if(old)Object.defineProperty(document,'visibilityState',old);else delete document.visibilityState;
      if(api.window||!window.__APP_CLOUD_BRIDGE__.exportState().isWorking)throw Error('PiP return must close view only');
      document.getElementById('floatingTimerBtn').click();return true;
    })()`);
    await waitFor(()=>cdp.evaluate(`Boolean(documentPictureInPicture.window?.document.querySelector('.clock'))`));
    await cdp.evaluate(`(()=>{
      const api=documentPictureInPicture;
      if(api.window.document.querySelector('#mini').style.getPropertyValue('--opacity')!=='0.65')throw Error('PiP opacity not retained');
      const d=api.window.document;
      if(d.querySelector('.clock').dataset.value.split(':').length!==2||!d.querySelector('.goal-value').hidden)throw Error('PiP display preferences not retained');
      for(const key of ['seconds','goalValue']){const pref=document.querySelector('[data-floating-pref="'+key+'"]');pref.checked=true;pref.dispatchEvent(new Event('change'));}
      if(d.querySelector('.clock').dataset.value.split(':').length!==3||d.querySelector('.goal-value').hidden)throw Error('Main settings did not update PiP');
      const closePref=document.querySelector('[data-floating-pref="closeOnReturn"]');closePref.checked=false;closePref.dispatchEvent(new Event('change'));
      d.querySelector('[data-action="return"]').click();
      if(api.window||!window.__APP_CLOUD_BRIDGE__.exportState().isWorking)throw Error('PiP arrow must close only mini window');
      closePref.checked=true;closePref.dispatchEvent(new Event('change'));
      document.getElementById('floatingTimerBtn').click();return true;
    })()`);
    await waitFor(()=>cdp.evaluate(`Boolean(documentPictureInPicture.window?.document.querySelector('.clock'))`));

    // working -> paused.
    await cdp.evaluate(
      `document.getElementById('workToggle').click()`
    );

    await waitFor(()=>
      cdp.evaluate(`
        (()=>{
          const state=window.__APP_CLOUD_BRIDGE__.exportState();
          return state.isWorking===false &&
            state.activeSessionId===${JSON.stringify(activeSessionId)};
        })()
      `)
    );

    // paused -> working.
    await cdp.evaluate(
      `document.getElementById('workResumeBtn').click()`
    );

    await waitFor(()=>
      cdp.evaluate(`
        window.__APP_CLOUD_BRIDGE__
          .exportState()
          .isWorking===true
      `)
    );

    // working -> paused -> finished -> break.
    await cdp.evaluate(
      `document.getElementById('workToggle').click()`
    );

    await waitFor(()=>
      cdp.evaluate(`
        window.__APP_CLOUD_BRIDGE__
          .exportState()
          .isWorking===false
      `)
    );

    await cdp.evaluate(`(()=>{
      const d=documentPictureInPicture.window.document;
      d.querySelector('[data-action="finish"]').click();
      if(!window.__APP_CLOUD_BRIDGE__.exportState().activeSessionId)throw Error('PiP finish without confirmation');
      d.querySelector('[data-action="yes"]').click();return true;
    })()`);

    await waitFor(()=>
      cdp.evaluate(`
        (()=>{
          const state=window.__APP_CLOUD_BRIDGE__.exportState();

          return (
            state.activeSessionId===null &&
            Boolean(state.breakState) &&
            Object.values(state.sessionLog||{})
              .flat()
              .some(session=>
                session.id===${JSON.stringify(activeSessionId)} &&
                Boolean(session.endedAt)
              )
          );
        })()
      `)
    );

    await cdp.evaluate(`(()=>{
      if(documentPictureInPicture.window)throw Error('PiP remained open after finish');
      const pref=document.querySelector('[data-floating-pref="auto"]');pref.checked=false;pref.dispatchEvent(new Event('change'));
      return true;
    })()`);
    console.log('Floating Timer Chromium DOM checks passed (mock window, real app state)');

    const persistedAfterSession=await cdp.evaluate(`
      (async()=>{await window.__APP_CLOUD_BRIDGE__.flushLocal();return (await window.__TEST_STORAGE__.readIndexedDBSnapshot())?.payload;})()
    `);

    if(!persistedAfterSession){
      throw new Error('primary storage missing after finished session');
    }

    const persistedSessionState=JSON.parse(persistedAfterSession);
    const persistedSession=Object.values(
      persistedSessionState.sessionLog||{}
    )
      .flat()
      .find(session=>session.id===activeSessionId);

    if(
      !persistedSession ||
      !persistedSession.endedAt ||
      persistedSessionState.activeSessionId!==null
    ){
      throw new Error('finished session was not serialized correctly');
    }

    // Task delete uses the real delegated click path and must persist too.
    await cdp.evaluate(`
      (()=>{
        const target=[
          ...document.querySelectorAll('[data-action="delete-task"]')
        ].find(button=>{
          const card=button.closest('[data-task-id]');
          return card?.textContent?.includes('Browser regression task');
        });

        if(!target){
          throw new Error('task delete control missing');
        }

        target.click();
        return true;
      })()
    `);

    await waitFor(()=>
      cdp.evaluate(`
        !window.__APP_CLOUD_BRIDGE__
          .exportState()
          .tasks
          .some(task=>task.text==='Browser regression task')
      `)
    );

    const persistedAfterDelete=JSON.parse(
      await cdp.evaluate(`
        (async()=>{await window.__APP_CLOUD_BRIDGE__.flushLocal();return (await window.__TEST_STORAGE__.readIndexedDBSnapshot())?.payload;})()
      `)
    );

    if(
      persistedAfterDelete.tasks?.some(
        task=>task.text==='Browser regression task'
      )
    ){
      throw new Error('deleted task remained in primary storage');
    }


    // TASK → FOCUS integration: create task, start its focus session through the
    // real task button, finish the session, then complete the linked task.
    await cdp.evaluate(`
      (()=>{
        const input=document.getElementById('taskInput');
        const button=document.getElementById('taskAddBtn');
        if(!input || !button) throw new Error('task controls missing for focus flow');
        input.value='Browser focus task';
        button.click();
        return true;
      })()
    `);

    await waitFor(()=>
      cdp.evaluate(`
        window.__APP_CLOUD_BRIDGE__
          .exportState()
          .tasks
          .some(task=>task.text==='Browser focus task')
      `)
    );

    const focusTaskId=await cdp.evaluate(`
      window.__APP_CLOUD_BRIDGE__
        .exportState()
        .tasks
        .find(task=>task.text==='Browser focus task')
        ?.id || null
    `);

    if(!focusTaskId){
      throw new Error('focus task id missing');
    }

    await cdp.evaluate(`
      (()=>{
        window.__browserTestRealDateNow=Date.now.bind(Date);
        window.__browserTestNow=Date.now();
        Date.now=()=>window.__browserTestNow;
        return true;
      })()
    `);

    await cdp.evaluate(`
      (()=>{
        const card=document.querySelector(
          '[data-task-id="${focusTaskId}"]'
        );
        const button=card?.querySelector('[data-action="focus-task"]');
        if(!button) throw new Error('task focus button missing');
        button.click();
        return true;
      })()
    `);

    await waitFor(()=>
      cdp.evaluate(`
        document
          .getElementById('goalBackdrop')
          ?.classList
          .contains('show')
      `)
    );

    await cdp.evaluate(`
      (()=>{
        const input=document.getElementById('goalMinutesDisplay');
        const start=document.getElementById('goalStart');
        input.value='1';
        input.dispatchEvent(new Event('input',{bubbles:true}));
        start.click();
        return true;
      })()
    `);

    const focusSessionId=await waitFor(async()=>{
      const state=await cdp.evaluate(`
        window.__APP_CLOUD_BRIDGE__.exportState()
      `);
      if(!state?.isWorking || !state.activeSessionId) return null;
      const session=Object.values(state.sessionLog||{})
        .flat()
        .find(item=>item.id===state.activeSessionId);
      return session?.linkedTaskId===focusTaskId
        ? state.activeSessionId
        : null;
    });

    const focusedCardState=await cdp.evaluate(`
      (()=>{
        const card=document.querySelector('[data-task-id="${focusTaskId}"]');
        return {
          focused:card?.classList.contains('task-focused') || false,
          live:card?.textContent?.includes('Odakta') || false,
          redundantButton:Boolean(card?.querySelector('[data-action="focus-task"]'))
        };
      })()
    `);

    if(
      !focusedCardState.focused ||
      !focusedCardState.live ||
      focusedCardState.redundantButton
    ){
      throw new Error('focused task card state is incorrect');
    }

    const linkedSessionVisible=await cdp.evaluate(`
      document.getElementById('sessionList')
        ?.textContent
        ?.includes('Browser focus task') || false
    `);

    if(!linkedSessionVisible){
      throw new Error('linked task is not visible on session card');
    }

    // Advance the browser clock by six minutes so the finished session is
    // eligible for the v94 1–5 productivity rating prompt. Record one timed
    // distraction through the real UI before pausing.
    await cdp.evaluate(`
      (()=>{
        window.__browserTestNow+=6*60*1000;
        document.getElementById('distractBtn')?.click();
        return true;
      })()
    `);

    await cdp.evaluate(`document.getElementById('workToggle').click()`);

    await waitFor(()=>
      cdp.evaluate(`
        window.__APP_CLOUD_BRIDGE__.exportState().isWorking===false
      `)
    );

    const pausedTaskCard=await cdp.evaluate(`
      document.querySelector('[data-task-id="${focusTaskId}"]')
        ?.textContent
        ?.includes('Oturum açık') || false
    `);

    if(!pausedTaskCard){
      throw new Error('paused task-focus state missing from task card');
    }

    await cdp.evaluate(`document.getElementById('workFinishBtn').click()`);

    await waitFor(()=>
      cdp.evaluate(`
        document
          .querySelector('.session-rating-backdrop')
          ?.classList
          .contains('show') || false
      `)
    );

    const ratingModalShape=await cdp.evaluate(`
      ({
        emojiCount:document.querySelectorAll('.session-rating-backdrop .session-rating-emoji').length,
        meterCount:document.querySelectorAll('.session-rating-backdrop .session-rating-meter').length
      })
    `);
    if(ratingModalShape.emojiCount!==0 || ratingModalShape.meterCount!==5){
      throw new Error('session productivity rating UI must use clean numeric meters without emoji');
    }

    await cdp.evaluate(`
      document
        .querySelector('.session-rating-backdrop [data-rating="4"]')
        ?.click()
    `);

    await waitFor(()=>
      cdp.evaluate(`
        document
          .getElementById('confirmBackdrop')
          ?.classList
          .contains('show') &&
        document.getElementById('confirmText')
          ?.textContent
          ?.includes('Browser focus task')
      `)
    );

    await cdp.evaluate(`document.getElementById('confirmOk').click()`);

    await waitFor(()=>
      cdp.evaluate(`
        (()=>{
          const state=window.__APP_CLOUD_BRIDGE__.exportState();
          const task=state.tasks.find(item=>item.id===${JSON.stringify(focusTaskId)});
          const session=Object.values(state.sessionLog||{})
            .flat()
            .find(item=>item.id===${JSON.stringify(focusSessionId)});
          return Boolean(
            task?.done &&
            session?.endedAt &&
            session?.linkedTaskId===${JSON.stringify(focusTaskId)} &&
            state.activeSessionId===null &&
            state.breakState
          );
        })()
      `)
    );

    const persistedFocusState=JSON.parse(
      await cdp.evaluate(`(async()=>{await window.__APP_CLOUD_BRIDGE__.flushLocal();return (await window.__TEST_STORAGE__.readIndexedDBSnapshot())?.payload;})()`)
    );
    const persistedFocusTask=persistedFocusState.tasks.find(
      task=>task.id===focusTaskId
    );
    const persistedFocusSession=Object.values(
      persistedFocusState.sessionLog||{}
    )
      .flat()
      .find(session=>session.id===focusSessionId);

    if(
      !persistedFocusTask?.done ||
      persistedFocusSession?.linkedTaskId!==focusTaskId ||
      persistedFocusSession?.productivityRating!==4 ||
      !Number.isFinite(Number(persistedFocusSession?.ratedAt)) ||
      persistedFocusSession?.distractionTrackingVersion!==1 ||
      !Array.isArray(persistedFocusSession?.distractionEvents) ||
      persistedFocusSession.distractionEvents.length!==1
    ){
      throw new Error('task-focus/rating analytics state was not persisted');
    }

    // Stats must expose the task-linked work relationship.
    await cdp.evaluate(`
      (()=>{
        document.querySelector('.tab-btn[data-tab="stats"]')?.click();
        return true;
      })()
    `);

    await waitFor(()=>
      cdp.evaluate(`
        document
          .getElementById('taskFocusBreakdownBody')
          ?.textContent
          ?.includes('Browser focus task') || false
      `)
    );

    await waitFor(()=>
      cdp.evaluate(`
        document
          .getElementById('periodRating')
          ?.textContent
          ?.includes('4.0/5') || false
      `)
    );

    const learningAnalyticsState=await cdp.evaluate(`
      (()=>({
        learningCardVisible:!document.getElementById('learningStateCard')?.hidden,
        hourlyCardHidden:Boolean(document.getElementById('hourlyAnalyticsCard')?.hidden),
        insightsCardHidden:Boolean(document.getElementById('analyticsInsightsCard')?.hidden),
        subjectProfilesRemoved:!document.getElementById('subjectProfileBody'),
        durationProfilesRemoved:!document.getElementById('durationProfileBody'),
        hasHourlyChart:Boolean(document.getElementById('hourlyChartSvg'))
      }))()
    `);

    if(
      !learningAnalyticsState.learningCardVisible ||
      !learningAnalyticsState.hourlyCardHidden ||
      !learningAnalyticsState.insightsCardHidden ||
      !learningAnalyticsState.subjectProfilesRemoved ||
      !learningAnalyticsState.durationProfilesRemoved ||
      !learningAnalyticsState.hasHourlyChart
    ){
      throw new Error('v96 sparse-data analytics UI is not simplified correctly');
    }


    // Browser runtime banner must remain hidden.
    const runtimeBannerVisible=await cdp.evaluate(`
      document
        .getElementById('runtimeErrorBanner')
        ?.classList
        .contains('show') || false
    `);

    if(runtimeBannerVisible){
      throw new Error('runtime error banner became visible');
    }

    const errors=cdp.events.filter(event=>
      event.method==='Runtime.exceptionThrown' ||
      (
        event.method==='Runtime.consoleAPICalled' &&
        event.params?.type==='error'
      )
    );

    if(errors.length){
      throw new Error(
        `Chromium runtime produced ${errors.length} error event(s)`
      );
    }

    console.log(
      'headless Chromium DOM regression checks passed'
    );
  }finally{
    try{ cdp?.close(); }catch(error){}
    browser.kill('SIGKILL');

    // Browser process may still hold profile files for a short moment.
    await sleep(250);

    try{
      fs.rmSync(profile,{
        recursive:true,
        force:true,
        maxRetries:5,
        retryDelay:100
      });
    }catch(error){}
  }
})().catch(error=>{
  console.error(error);
  process.exit(1);
});
