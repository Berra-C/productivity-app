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
