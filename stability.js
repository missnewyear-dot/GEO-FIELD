'use strict';
/* GEO FIELD 0.10.1 — local stability utilities. No network, no project data in logs. */
const GF = (() => {
  const logKey='geo-field-diagnostics-v1'; let history=[]; let stopEpoch=0,activeWrites=0;
  try { const old=JSON.parse(sessionStorage.getItem(logKey)||'[]'); if(Array.isArray(old)) history=old.filter(x=>x&&typeof x.code==='string').slice(-80).map(x=>({time:String(x.time||'').replace(/[^0-9T:Z.\-]/g,'').slice(0,30),screen:String(x.screen||'').replace(/[^a-zA-Z0-9_.-]/g,'').slice(0,48),code:String(x.code).replace(/[^a-zA-Z0-9_.-]/g,'').slice(0,48),error:String(x.error||'').replace(/[^a-zA-Z0-9_.-]/g,'').slice(0,48)})); } catch {}
  const log=(code,error)=>{
    const safe=x=>String(x||'').replace(/[^a-zA-Z0-9_.-]/g,'').slice(0,48);
    history.push({time:new Date().toISOString(),screen:safe(typeof screen==='string'?screen:'startup'),code:safe(code),error:/^(Error|TypeError|RangeError|ReferenceError|SyntaxError|[A-Za-z]{1,28}Error)$/.test(error?.name||'')?safe(error.name):''});
    if(history.length>80)history.shift();try{sessionStorage.setItem(logKey,JSON.stringify(history))}catch{}
  };
  const busy=()=>!!(activeWrites||archiveBusy||libraryState.moving||tours.busy||saving||readingCameraFile||mapUI.busy||$('photoEditSave')?.disabled);
  function wait(promise,ms,label,late){
    return new Promise((resolve,reject)=>{let expired=false;const timer=setTimeout(()=>{expired=true;log(label+'-timeout');reject(new DOMException('Операция не завершилась. Повторите попытку.','TimeoutError'))},ms);
      Promise.resolve(promise).then(v=>{clearTimeout(timer);if(expired){try{late?.(v)}catch{}}else resolve(v)},e=>{clearTimeout(timer);if(!expired)reject(e)});
    });
  }
  function watchTx(tx,label,ms=30000){
    const writing=tx.mode==='readwrite'||tx.mode==='versionchange';if(writing)activeWrites++;let finished=false;
    const timer=setTimeout(()=>{try{tx.abort();log(label+'-aborted')}catch{}},ms);
    const done=()=>{if(finished)return;finished=true;clearTimeout(timer);if(writing)activeWrites=Math.max(0,activeWrites-1)};
    for(const ev of ['complete','abort'])tx.addEventListener(ev,done,{once:true});return tx;
  }
  function watchOpen(req,reject,abandon,label){
    let timer=setTimeout(()=>{abandon();log(label+'-open-timeout');reject(new DOMException('Хранилище не ответило. Закройте другие окна приложения и повторите.','TimeoutError'))},30000);
    const clear=()=>clearTimeout(timer);
    req.addEventListener('blocked',clear,{once:true});req.addEventListener('error',clear,{once:true});req.addEventListener('success',clear,{once:true});
    req.addEventListener('upgradeneeded',()=>{clear();if(req.transaction)watchTx(req.transaction,label+'-upgrade',120000)},{once:true});
    return req;
  }
  function rememberDraft(){
    if(!draft || !$('draftReview').open)return;
    pendingLive={original:pendingLive?.original||draft.blob,labels:{caption:$('reviewCaption').value.trim(),notes:$('reviewNotes').value.trim(),address:$('reviewAddress').value.trim(),addressEnabled:$('reviewAddressEnabled').checked}};
  }
  function closeTop(){
    const dialogs=[...document.querySelectorAll('dialog[open]')];
    const top=document.activeElement?.closest?.('dialog[open]')||dialogs.at(-1);
    if(!top)return false;
    if(top.id==='draftReview'){rememberDraft();top.close();if(screen==='photo'){stopCamera();$('cameraBtn').textContent='Продолжить сохранение';message('Несохранённый снимок. Нажмите кнопку камеры, чтобы вернуться к сохранению.');}log('draft-kept');return true;}
    if(top.id==='photoEditDialog'&&!$('photoEditSave').disabled&&!confirm('Закрыть редактирование без сохранения?'))return true;
    top.close();log('dialog-back');return true;
  }
  function closeAll(){rememberDraft();document.querySelectorAll('dialog[open]').forEach(d=>d.close());}
  function stopQueues(){stopEpoch++;log('cancel-queues');}
  const version='0.10.7.1';
  function report(){return JSON.stringify({version,section:screen,dialogs:document.querySelectorAll('dialog[open]').length,operations:{dbWrites:activeWrites,photoSave:!!saving,archive:!!archiveBusy,move:!!libraryState.moving,tour:!!tours.busy,point:!!mapUI.busy},camera:stream?'active':'stopped',draft:!!draft,events:history},null,2);}
  // Avoid accidental browser-wide trackpad pinch / Ctrl-wheel while preserving
  // ordinary scrolling, deliberate browser keyboard zoom, map and panorama handlers.
  function preventPageMagnification(event) {
    if (event.cancelable && (event.type !== 'wheel' || event.ctrlKey || event.metaKey)) event.preventDefault();
  }
  function init(){
    document.addEventListener('wheel',preventPageMagnification,{capture:true,passive:false});
    for (const kind of ['gesturestart','gesturechange','gestureend']) document.addEventListener(kind,preventPageMagnification,{capture:true,passive:false});
    const dialog=document.createElement('dialog');dialog.id='gfDiagnostics';dialog.innerHTML='<h2>Диагностика GEO FIELD</h2><p class="sub">Журнал не содержит координат, имён объектов или файлов.</p><textarea id="gfDiagnosticText" readonly rows="9" style="width:100%;font-size:12px"></textarea><div class="row"><button id="gfCopy" class="secondary">Копировать журнал</button><button id="gfStop" class="secondary">Остановить очереди</button></div><p class="sub" id="gfDiagnosticStatus"></p><button id="gfHome" class="wide">На главную</button><button id="gfReload" class="secondary wide">Перезагрузить интерфейс</button><button id="gfClose" class="secondary wide">Закрыть</button>';
    document.body.append(dialog);
    const show=()=>{if(!dialog.open){$('gfDiagnosticText').value=report();$('gfDiagnosticStatus').textContent='';dialog.showModal()}};
    const add=(host)=>{if(!host)return;const b=document.createElement('button');b.type='button';b.className='secondary';b.textContent='Диагностика';b.onclick=show;host.append(b)};
    add($('home'));add($('cameraSettings'));add($('mapSettings'));
    $('gfClose').onclick=()=>dialog.close();$('gfCopy').onclick=async()=>{const t=$('gfDiagnosticText');t.value=report();try{await navigator.clipboard.writeText(t.value);$('gfDiagnosticStatus').textContent='Скопировано.'}catch{t.focus();t.select();$('gfDiagnosticStatus').textContent='Скопируйте выделенный текст.'}};
    $('gfStop').onclick=()=>{stopQueues();$('gfDiagnosticStatus').textContent='Очереди остановятся после текущего файла. Незавершённое сохранение не прерывается принудительно.';};
    $('gfHome').onclick=()=>{stopQueues();closeAll();try{go('home',{recover:true})}catch(e){log('recovery-error',e);if(!busy()&&!draft)location.reload();else alert('Завершите сохранение перед перезапуском.');}};
    $('gfReload').onclick=()=>{if(busy()||draft){$('gfDiagnosticStatus').textContent='Сначала завершите сохранение или отмените несохранённый кадр. Данные не очищаются.';return;}location.reload();};
    window.addEventListener('error',e=>log('runtime-error',e.error));window.addEventListener('unhandledrejection',e=>log('promise-error',e.reason));
    log('startup');
  }
  return {log,busy,wait,watchTx,watchOpen,rememberDraft,closeTop,closeAll,stopQueues,init,version,get epoch(){return stopEpoch}};
})();
