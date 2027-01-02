'use strict';

let mapPreview = false, enteringMapPreview = false, cameraDevices = [], deviceKey = '', cameraFacing = 'environment';
let photoURL = '', previewPhotos = [], pendingLive = null;
const message = text => { $('photoStatus').textContent = text; };

const navigation = [];
let navigationProject = active, navigationToken = 0;
function capturePage() {
  const section = $(screen);
  return {screen,project:active,scroll:window.scrollY,preview:mapPreview,
    map:screen==='map'?mapUI.snapshotView():null,
    scrollAreas:[...section.querySelectorAll('[id]')].filter(el=>el.scrollTop).map(el=>[el.id,el.scrollTop]),
    focus:section.contains(document.activeElement)?document.activeElement?.id:null};
}
function syncBackButton() {
  $('appBack').hidden=screen==='home' || screen==='photo';
  const back=tg?.BackButton;
  if (tg?.isVersionAtLeast?.('6.1') && (tg.initData || tg.platform!=='unknown')) {
    try { if(screen==='home')back?.hide();else back?.show(); } catch {}
  }
}
function backToTour(){
  if(screen!=='map'||!mapUI.isTour())return;
  if(GF.busy()||draft){alert('Завершите текущую операцию перед возвращением к туру.');return;}
  let i=navigation.length-1;while(i>=0&&navigation[i].screen!=='panorama')i--;
  if(i>=0){const entry=navigation[i];navigation.splice(i+1);go('panorama',{back:true,restore:entry});}
  else go('panorama',{back:true});
}
function navBack() {
  if(GF.closeTop())return;
  if(screen==='map'&&mapUI.isTour()){backToTour();return;}
  if(screen==='map'&&mapUI.back())return;
  const entry=navigation.at(-1);
  go(entry?.screen||'home',{back:true,restore:entry});
}
$('appBack').onclick=navBack;
$('leaveCamera').onclick=navBack;
$('closeMapPreview').onclick=navBack;
function go(destination,options={}) {
  if(!$(destination)?.matches('main>section'))return false;
  if(destination===screen&&!options.newView&&!options.back&&!options.recover&&navigationProject===active&&!(destination==='map'&&mapUI.snapshotView()?.previewTourId))return true;
  if(screen==='photo'&&draft&&destination!=='photo'){GF.rememberDraft();GF.log('draft-kept');}
  if(destination!==screen||options.recover)GF.closeAll();
  let next=destination;
  if(['photo','archive'].includes(next) && !project())next='projects';
  const projectChanged=navigationProject!==active;
  if(projectChanged){navigation.length=0;navigationProject=active;}
  const restore=options.restore?.project===active?options.restore:null;
  if(options.back){if(navigation.length)navigation.pop()}
  else if(!projectChanged && (next!==screen || options.newView)){
    navigation.push(capturePage());if(navigation.length>100)navigation.shift();
  }
  if(next==='home' && !options.back)navigation.length=0;
  if(screen==='photo' && next!=='photo')leaveCameraSession();
  if(screen==='scene' && next!=='scene')tours.close();
  if(screen==='map')mapUI.close();
  if(screen==='gallery' && next!=='gallery')clearGallery();
  if(screen==='links')previewPhotos=[];
  mapPreview=next==='map' && !!(restore?.preview || options.preview || enteringMapPreview);
  enteringMapPreview=false;
  screen=next;const token=++navigationToken;GF.log('navigate-'+next);
  document.documentElement.classList.toggle('camera-mode',next==='photo');
  $('map').classList.toggle('map-preview',mapPreview);
  $('mapPreviewLabel').hidden=!mapPreview;$('closeMapPreview').hidden=!mapPreview;
  document.querySelectorAll('main>section').forEach(el=>{el.hidden=el.id!==next});
  document.querySelectorAll('nav button').forEach(b=>b.classList.toggle('active',b.dataset.go===next));
  renderProjects();syncBackButton();window.scrollTo(0,0);
  let work;
  switch(next){
    case 'home': work=refreshHome();break;
    case 'gallery': work=renderGallery();break;
    case 'archive': showArchive();break;
    case 'map': work=mapUI.open(restore?.map,options.tourId||null);break;
    case 'panorama': work=tours.library();break;
    case 'storage': work=showStorage();break;
    case 'links': work=showLinks();break;
    case 'photo': enterCameraSession();break;
  }
  Promise.resolve(work).then(()=>{if(!restore)return;requestAnimationFrame(()=>{
    if(token!==navigationToken)return;
    for(const [key,y] of restore.scrollAreas||[])if($(key))$(key).scrollTop=y;
    if(restore.focus)$(restore.focus)?.focus({preventScroll:true});
    window.scrollTo(0,restore.scroll);
  });}).catch(e=>{GF.log('navigation-load-error',e);if(token===navigationToken){const p=$(next).querySelector('.status');if(p)p.textContent='Не удалось загрузить раздел. Вернитесь назад и повторите.';}});
  return true;
}
window.openTourWorkspace=(key,{readOnly=false,tourId=null}={})=>{
  pendingPhotoId=key;
  if(!go('map',{newView:screen==='map',preview:readOnly,tourId})){pendingPhotoId=null;return false}
  return true;
};
function openMapPreview() { enteringMapPreview = true; go('map'); }
$('previewMap').onclick = openMapPreview;
$('previewTour').onclick = () => tours.previewTour('links');
async function refreshHome(){
  const pid=active;
  try{
    const [photos,all]=await Promise.all([project()?countPhotos(pid):Promise.resolve(0),tourStore.allRoutes()]);
    if(active===pid&&screen==='home')$('homeStatus').textContent=(project()?photos+' фото в проекте':'Выберите проект для фотосъёмки')+' · '+all.length+' самостоятельных фототуров · На устройстве';
  }catch(e){if(active===pid)$('homeStatus').textContent='Ошибка чтения хранилища: '+e.message;}
}
async function showStorage(){
  const pid=active,el=$('storageSummary');el.textContent='Подсчёт материалов…';
  try{
    const [photos,scenes]=await Promise.all([project()?getPhotos(pid,{includeTrash:true}):Promise.resolve([]),tourStore.allScenes()]);
    if(pid!==active||screen!=='storage')return;
    const pbytes=photos.reduce((n,r)=>n+photoBytes(r),0),sbytes=scenes.reduce((n,s)=>n+(s.bytes||0),0),trash=photos.filter(r=>r.trashedAt).length;
    el.textContent=(project()?.name||'Нет рабочего проекта')+' · '+(photos.length-trash)+' фото · '+trash+' в корзине · '+(pbytes/1048576).toFixed(1)+' МБ. Независимые фототуры: '+scenes.length+' сохранённых панорам · '+(sbytes/1048576).toFixed(1)+' МБ.';
  }catch(e){if(pid===active&&screen==='storage')el.textContent='Ошибка чтения: '+e.message;}
}
async function showLinks(){
  const pid=active;previewPhotos=[];$('previewPhotoSelect').replaceChildren();$('linksStatus').textContent='';
  $('previewMap').disabled=$('previewTour').disabled=$('previewPhotoBtn').disabled=true;
  $('previewMap').disabled=!project();
  const [photos,all]=await Promise.allSettled([project()?getPhotos(pid):Promise.resolve([]),tourStore.allRoutes()]);
  if(active!==pid||screen!=='links')return;
  if(all.status==='fulfilled')$('previewTour').disabled=!all.value.some(t=>t.members?.length);
  if(photos.status==='fulfilled'){
    previewPhotos=photos.value.sort((a,b)=>String(b.time).localeCompare(String(a.time)));
    $('previewPhotoSelect').replaceChildren(...previewPhotos.map(r=>new Option(photoDisplayName(r),r.id)));
    $('previewPhotoBtn').disabled=!previewPhotos.length;
    if(!previewPhotos.length)$('previewPhotoSelect').add(new Option('Нет снимков',''));
  }
  if(photos.status==='rejected'||all.status==='rejected')$('linksStatus').textContent='Часть локальных материалов не удалось прочитать.';
}
function lightbox(record) {
  if (!record || record.projectId !== active) return;
  photoURL = URL.createObjectURL(record.marked || record.original);
  $('lightboxImage').src = photoURL;
  $('lightboxTitle').textContent = photoDisplayName(record);
  $('copyPhotoNameStatus').hidden=true; $('copyPhotoNameStatus').textContent='';
  $('lightboxMeta').textContent = [record.notes,record.addressEnabled===false?'':record.address,...metaLines(record)].filter(Boolean).join(' · ');
  $('photoLightbox').showModal();
}
$('copyPhotoName').onclick=async()=>{
  const dialog=$('photoLightbox'), title=$('lightboxTitle'), out=$('copyPhotoNameStatus');
  const name=title.textContent; if(!dialog.open || !name)return;
  // Clipboard API first; older iOS WebViews may reject it even on HTTPS.
  let copied=false;
  try { if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(name);copied=true;} } catch {}
  if(!dialog.open || title.textContent!==name)return;
  if(!copied){
    const input=document.createElement('textarea');input.value=name;input.readOnly=true;
    input.setAttribute('aria-label','Имя фотографии');input.style.cssText='position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;font-size:16px';
    dialog.append(input);try{input.focus({preventScroll:true});input.select();input.setSelectionRange(0,name.length);copied=!!document.execCommand?.('copy');}catch{}finally{input.remove();}
  }
  out.hidden=false;out.textContent=copied?'Имя скопировано.':'Не удалось скопировать автоматически. Выделите имя вверху и нажмите «Копировать».';
  if(!copied){try{const range=document.createRange();range.selectNodeContents(title);const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);}catch{}}
};
$('previewPhotoBtn').onclick = () => lightbox(previewPhotos.find(r => r.id === $('previewPhotoSelect').value));
$('photoLightbox').onclose = () => { $('lightboxImage').removeAttribute('src'); URL.revokeObjectURL(photoURL); photoURL = ''; };
document.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => $(b.dataset.close).close(); });
$('cameraOptions').onclick = () => {if(draft){reviewDraft();return}$('cameraSettings').showModal();};
$('addressEnabled').onchange=()=>{ $('address').disabled=!$('addressEnabled').checked; };
$('reviewAddressEnabled').onchange=()=>{ $('reviewAddress').disabled=!$('reviewAddressEnabled').checked; clearStamp(); };
$('levelBtn').onclick=()=>startOrientation(true);

function setupTelegram() {
  if (!tg?.initData && (!tg?.platform || tg.platform === 'unknown')) return;
  $('exitApp').hidden = false;
  if(tg.isVersionAtLeast?.('6.1')){try{tg.BackButton?.onClick(navBack)}catch{}}
  if (tg.isVersionAtLeast?.('7.7')) { try { tg.disableVerticalSwipes?.(); } catch {} }
  if (tg.isVersionAtLeast?.('8.0')) { try { tg.requestFullscreen?.(); } catch {} }
  $('exitApp').onclick = () => {
    if (GF.busy()||draft) { alert('Завершите сохранение или несохранённый кадр перед выходом.'); return; }
    tg.close();
  };
}

let activeCameraSession = false, cameraPicker = false, readingCameraFile = false, appSuspended = false, mutedTimer, pickingEpoch = 0;
let cameraShelfVersion = 0, thumbURL = '', lastPhoto = null;
const canRunCamera = () => activeCameraSession && screen === 'photo' && !document.hidden && !appSuspended && !cameraPicker && !draft;
function enterCameraSession() {
  activeCameraSession=true; appSuspended=false; cameraPicker=false; deviceKey=''; cameraFacing='environment';
  $('address').disabled=!$('addressEnabled').checked; message('');
  refreshCameraShelf(); if(draft&&draft.meta.projectId===active)reviewDraft();else if(!saving)resumeCameraSession();
}
function leaveCameraSession() {
  activeCameraSession=false; cameraPicker=false; appSuspended=false; pickingEpoch++; cameraShelfVersion++; fileMeta=null;
  stopCamera(); stopGPS(); stopOrientation(); releaseThumbnail();
  for (const key of ['caption','notes','address']) $(key).value='';
  $('addressEnabled').checked=true; $('address').disabled=false;
}
function suspendCameraSession() {
  if(!activeCameraSession)return;
  stopCamera(); stopGPS(); stopOrientation();
}
function resumeCameraSession() {
  if(!canRunCamera())return;
  if(stream && (!stream.active || stream.getVideoTracks()[0]?.readyState==='ended'))stopCamera();
  if(!stream && !opening)startCamera();
  if(!gpsMode)startGPS();
  if(!orientationStarted)startOrientation(false);
  framePreview();
}
document.addEventListener('visibilitychange',()=>{ if(document.hidden)suspendCameraSession(); else resumeCameraSession(); });
window.addEventListener('pagehide',suspendCameraSession);
window.addEventListener('pageshow',resumeCameraSession);
try {
  tg?.onEvent?.('deactivated',()=>{appSuspended=true;suspendCameraSession()});
  tg?.onEvent?.('activated',()=>{appSuspended=false;resumeCameraSession()});
} catch {}
function releaseThumbnail() {
  lastPhoto=null;
  $('lastFrameImage').removeAttribute('src'); $('lastFrameImage').hidden=true; $('lastFrame').disabled=true;
  if(thumbURL)URL.revokeObjectURL(thumbURL); thumbURL='';
}
async function refreshCameraShelf() {
  const pid=active, version=++cameraShelfVersion;
  try {
    const database=await db();
    const [count,latest]=await new Promise((ok,no)=>{
      const tx=GF.watchTx(database.transaction('photos'),'camera-shelf'), index=tx.objectStore('photos').index('projectId');
      let count=0, newest=null, date='';
      const scan=index.openCursor(IDBKeyRange.only(pid));
      scan.onsuccess=()=>{
        const cursor=scan.result;if(!cursor)return;
        const item=cursor.value;
        if(!item.trashedAt) {
          count++;
          const key=String(item.addedAt||item.time||'');
          if(!newest||date<=key){newest=item;date=key}
        }
        cursor.continue();
      };
      tx.oncomplete=()=>ok([count,newest]); tx.onabort=()=>no(tx.error||Error('Не удалось прочитать фотографии'));
    });
    if(version!==cameraShelfVersion||screen!=='photo'||pid!==active)return;
    releaseThumbnail(); $('projectPhotoCount').textContent=count; $('lastFrame').setAttribute('aria-label','Последняя фотография. Снимков в проекте: '+count);
    if(latest && (latest.marked||latest.original)) {
      lastPhoto=latest; thumbURL=URL.createObjectURL(latest.marked||latest.original);
      $('lastFrameImage').src=thumbURL; $('lastFrameImage').hidden=false; $('lastFrame').disabled=false;
    }
  } catch(e) { if(version===cameraShelfVersion&&screen==='photo'){$('projectPhotoCount').textContent='—';message('Архив не прочитан. '+e.message)} }
}
$('lastFrame').onclick=()=>{if(lastPhoto)lightbox(lastPhoto)};
function stopCamera() {
  cameraEpoch++; opening=false; clearTimeout(mutedTimer);
  const old=stream; stream=null;
  old?.getTracks().forEach(t=>{ t.onended=t.onmute=t.onunmute=null; t.stop(); });
  $('video').srcObject=null; $('video').hidden=true; $('shutter').hidden=true;
  cameraZoomUI.detach(); $('flipCamera').hidden=true;
  $('cameraBtn').hidden=false; $('cameraBtn').disabled=false;
}
async function startCamera(switchFacing=false) {
  if(opening||stream||!canRunCamera())return;
  if(!navigator.mediaDevices?.getUserMedia){message('Используйте системную камеру или выберите файл в настройках.');return}
  const epoch=++cameraEpoch; opening=true; $('cameraBtn').disabled=true; message('Открывается камера…');
  const current=()=>epoch===cameraEpoch&&canRunCamera();
  const acquire=target=>GF.wait(navigator.mediaDevices.getUserMedia({video:{...target,width:{ideal:1920},height:{ideal:1440}},audio:false}),25000,'camera-permission',s=>s?.getTracks().forEach(t=>t.stop()));
  try {
    let source;
    if(switchFacing) {
      try { source=await acquire({facingMode:{exact:cameraFacing}}); }
      catch(e) { if(!['NotFoundError','OverconstrainedError','TypeError'].includes(e.name))throw e; }
    }
    if(!source && current()) {
      try { source=await acquire(deviceKey ? {deviceId:{exact:deviceKey}} : {facingMode:{ideal:cameraFacing}}); }
      catch(e) {
        if(!deviceKey||!current()||!['NotFoundError','OverconstrainedError'].includes(e.name))throw e;
        deviceKey=''; source=await acquire({facingMode:{ideal:cameraFacing}});
      }
    }
    if(!current()){source?.getTracks().forEach(t=>t.stop());return}
    stream=source; const video=$('video');video.srcObject=source;video.hidden=false;await GF.wait(video.play(),12000,'camera-play');
    if(!current())return;
    const track=source.getVideoTracks()[0], settings=track.getSettings?.()||{};
    deviceKey=settings.deviceId||deviceKey; cameraFacing=settings.facingMode||cameraFacing;
    track.onended=()=>{if(current()){stopCamera();resumeCameraSession()}};
    track.onmute=()=>{clearTimeout(mutedTimer);mutedTimer=setTimeout(()=>{if(current()&&track.muted){stopCamera();message('Камера приостановлена. Перезапустите её.')}},3500)};
    track.onunmute=()=>{clearTimeout(mutedTimer);if(current())video.play().catch(()=>{stopCamera();message('Перезапустите камеру.')})};
    $('shutter').hidden=false; $('cameraBtn').hidden=true;message('');framePreview();
    cameraZoomUI.attach(track,settings);
    try{
      const devices=await navigator.mediaDevices.enumerateDevices();if(!current())return;
      cameraDevices=devices.filter(d=>d.kind==='videoinput'&&d.deviceId);
      $('flipCamera').hidden=cameraDevices.length<2;
    }catch{}
  }catch(e){if(epoch===cameraEpoch){stopCamera();message('Камера недоступна. Проверьте разрешение или откройте системную камеру в настройках. '+e.message)}}
  finally{if(epoch===cameraEpoch){opening=false;$('cameraBtn').disabled=false}}
}
$('cameraBtn').onclick=()=>{if(draft){reviewDraft();return}if(!readingCameraFile){cameraPicker=false;stopCamera();resumeCameraSession()}};
$('flipCamera').onclick=()=>{
  if(saving||cameraDevices.length<2)return;
  const prev=deviceKey, other=cameraFacing==='user'?'environment':'user';
  const pattern=other==='user'?/front|face|user|передн|фронт/i:/back|rear|environment|задн|основн/i;
  const target=cameraDevices.find(d=>d.deviceId!==prev&&pattern.test(d.label))||cameraDevices[(cameraDevices.findIndex(d=>d.deviceId===prev)+1)%cameraDevices.length];
  const known=['user','environment'].includes(stream?.getVideoTracks()[0]?.getSettings?.().facingMode);
  deviceKey=target.deviceId;cameraFacing=other;
  stopCamera();startCamera(known);
};

function framePreview(){
  if(screen!=='photo')return;
  const frame=$('viewfinder'), v=$('video'), app=$('photo');
  const display=normalAngle(screenAngle());
  const held=matchMedia('(pointer:coarse)').matches && Math.abs(display)===90 && innerWidth>innerHeight;
  const width=app.clientWidth, height=app.clientHeight;
  app.style.setProperty('--controls-width',(held?height:width)+'px');
  app.style.setProperty('--controls-height',(held?width:height)+'px');
  app.style.setProperty('--controls-angle',(held?-display:0)+'deg');
  const pose=cameraAttitude&&Date.now()-cameraAttitude.timestamp<15000?cameraAttitude:null;
  const roll=pose?normalAngle(pose.angle-lastRoll):0;
  $('levelGauge').hidden=!pose;
  $('levelGauge').classList.toggle('aligned',!!pose&&Math.abs(roll)<=2);
  app.style.setProperty('--horizon-angle',(-roll)+'deg');
  app.style.setProperty('--camera-icon-angle',(pose?-lastRoll:held?display:0)+'deg');
  $('levelBtn').textContent=pose?'Горизонт '+Math.round(roll)+'°':'Горизонт';
  if(!v.videoWidth)return;
  const angle=videoDisplayRotation(v.videoWidth,v.videoHeight);
  const swapped=Math.abs(angle)%180===90;
  v.style.width=(swapped?frame.clientHeight:frame.clientWidth)+'px';
  v.style.height=(swapped?frame.clientWidth:frame.clientHeight)+'px';
  v.style.transform='translate(-50%,-50%) rotate('+angle+'deg) scale(var(--gf-digital-zoom,1))';
}
if(window.ResizeObserver)new ResizeObserver(framePreview).observe($('viewfinder'));
window.addEventListener('resize',framePreview);window.addEventListener('orientationchange',framePreview);$('video').addEventListener('resize',framePreview);
function setSaving(value) {
  saving = value;
  for (const k of ['shutter','flipCamera','fileBtn','importPhoto','cameraOptions','discardDraft']) $(k).disabled = value;
  $('saveBtn').disabled = value || !draft;
  if(!value&&screen==='photo'&&!draft)resumeCameraSession();
}
async function saveFrame(d,original,labels) {
  const meta={...d.meta,...labels};
  const marked=await stamp({...d,meta},labels.caption,labels.notes,labels.address);
  const record={...meta,stampVersion:10,rotation:d.rotation||0,original,originalName:d.name,marked};
  const result=await putPhoto(record);
  refreshCameraShelf();
  return result;
}
function photoSavedMessage(result,projectName) {
  if(result?.duplicate)return result.trashedAt?'Этот снимок в корзине фотоархива. Его можно восстановить.':'Этот снимок уже есть в проекте.';
  return 'Снимок сохранён в «'+projectName+'».';
}
const labelsNow=()=>({caption:$('caption').value.trim(),notes:$('notes').value.trim(),address:$('address').value.trim(),addressEnabled:$('addressEnabled').checked});
$('shutter').onclick=async()=>{
  const v=$('video');
  if(saving||draft||!stream||!v.videoWidth||!v.videoHeight||!project())return;
  if(cameraZoomUI.adjusting){message('Приближение настраивается. Повторите снимок.');return;}
  cameraZoomUI.hideDial();
  setSaving(true);
  try{
    const meta=snapshot('camera'),labels=labelsNow(),track=stream.getVideoTracks()[0];
    if(track.getSettings?.().facingMode==='user'&&meta.heading?.kind==='axis')meta.heading.value=(meta.heading.value+180)%360;
    meta.coordinateSource=meta.gps?'camera_snapshot':'unassigned';
    const frame=document.createElement('canvas');frame.width=v.videoWidth;frame.height=v.videoHeight;
    cameraZoomUI.capture(v,frame);
    const rotation=autoVideoRotation(frame.width,frame.height);
    const blob=await canvasBlob(frame);frame.width=frame.height=1;
    const d={meta,blob,rotation,name:'GEO_'+meta.id+'.jpg'};
    try{const result=await saveFrame(d,blob,labels);message(photoSavedMessage(result,meta.projectName))}
    catch(e){
      meta.autoRotation=rotation;pendingLive={original:blob,labels};setDraft(blob,meta,d.name);
      reviewDraft('Кадр ещё не сохранён. '+e.message);message('Ошибка сохранения кадра.');
    }
  }catch(e){message('Не удалось получить кадр: '+e.message)}
  finally{setSaving(false)}
};
function openCameraPicker(input){
  if(saving||draft)return;
  cameraPicker=true;pickingEpoch++;stopCamera();
  if($('cameraSettings').open)$('cameraSettings').close();
  if(input===$('file'))fileMeta=snapshot('system');
  input.click();
}
function finishCameraPicker(){readingCameraFile=false;cameraPicker=false;resumeCameraSession()}
for(const input of [$('file'),$('importFile')])input.addEventListener('cancel',finishCameraPicker);
function recoverCancelledPicker(){
  const epoch=pickingEpoch;
  if(cameraPicker)setTimeout(()=>{if(epoch===pickingEpoch&&cameraPicker&&!readingCameraFile&&!$('file').files.length&&!$('importFile').files.length)finishCameraPicker()},700);
}
window.addEventListener('focus',recoverCancelledPicker);
window.addEventListener('pageshow',recoverCancelledPicker);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)recoverCancelledPicker()});
$('fileBtn').onclick=()=>openCameraPicker($('file'));$('importPhoto').onclick=()=>openCameraPicker($('importFile'));
function reviewDraft(text='') {
  if (!draft||screen!=='photo') return;
  if(stream)stopCamera();
  $('draftStatus').textContent = text || 'Проверьте поворот и подпись перед сохранением.';
  if (!$('draftReview').open) {
    const labels = pendingLive?.labels || labelsNow();
    $('reviewAddressEnabled').checked=labels.addressEnabled!==false; $('reviewAddress').disabled=!$('reviewAddressEnabled').checked;
    $('reviewCaption').value = labels.caption; $('reviewAddress').value = labels.address; $('reviewNotes').value = labels.notes;
    $('draftReview').showModal();
  }
}
function clearDraft() {
  draft = null; pendingLive = null; $('cameraBtn').textContent='Перезапустить камеру';clearStamp();
  if (previewURL) URL.revokeObjectURL(previewURL); previewURL = '';
  $('preview').removeAttribute('src'); $('preview').hidden = true;
  $('draftReview').close(); if(screen==='photo')resumeCameraSession();
}
for (const k of ['reviewCaption','reviewAddress','reviewNotes']) $(k).oninput = clearStamp;
$('draftReview').oncancel = e => { e.preventDefault();GF.closeTop(); };
$('discardDraft').onclick = () => { if (!saving && confirm('Отменить несохранённый снимок?')) clearDraft(); };
$('saveBtn').onclick = async () => {
  if (!draft || saving) return;
  const d = draft; setSaving(true);
  try {
    const labels = {caption:$('reviewCaption').value.trim(),notes:$('reviewNotes').value.trim(),address:$('reviewAddress').value.trim(),addressEnabled:$('reviewAddressEnabled').checked};
    const result=await saveFrame(d,pendingLive?.original || d.blob,labels);
    clearDraft(); message(photoSavedMessage(result,d.meta.projectName));
  } catch (e) { $('draftStatus').textContent = 'Не удалось сохранить снимок: ' + e.message; }
  finally { setSaving(false); }
};
function prepareOffline() {
  const output=$('offlineStatus'), installed=GF.version||'0.10.7.3';
  const info=document.createElement('p');info.className='sub';info.textContent='Установлена: v'+installed+' · Доступная: не проверена';
  const check=document.createElement('button');check.type='button';check.className='secondary wide';check.textContent='Проверить обновления';
  const apply=document.createElement('button');apply.type='button';apply.className='wide';apply.textContent='Применить обновление';apply.hidden=true;
  output.after(info,check,apply);
  let registration=null, remote='', checking=false, requested=false, reloadOnly=false;
  const setInfo=()=>{info.textContent='Установлена: v'+installed+' · Доступная: '+(remote?'v'+remote:'не проверена');};
  function sync(){const waiting=registration?.waiting;apply.hidden=!(waiting||reloadOnly);apply.textContent=waiting?'Применить обновление':'Перезагрузить приложение';check.disabled=checking;}
  function watch(worker){if(!worker)return;worker.addEventListener('statechange',()=>{sync();if(worker.state==='installed'&&registration?.waiting)output.textContent='Новая автономная версия готова к применению.';if(worker.state==='redundant'&&!registration?.waiting)output.textContent='Не удалось подготовить новую автономную копию. Повторите проверку.';});}
  const supported='serviceWorker' in navigator;
  const regPromise=supported?navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'}).then(reg=>{
    registration=reg;watch(reg.installing);reg.addEventListener('updatefound',()=>watch(reg.installing));
    navigator.serviceWorker.addEventListener('controllerchange',()=>{if(!requested)return;requested=false;if(!GF.busy()&&!draft)location.reload();else{reloadOnly=true;output.textContent='Обновление готово. Завершите операции и перезагрузите приложение.';sync();}});
    output.textContent=reg.waiting?'Новая версия готова к применению.':reg.active?'Автономная копия приложения доступна.':'Подготовка автономной копии…';sync();
    if(!reg.active)navigator.serviceWorker.ready.then(()=>{if(!checking&&!reg.waiting)output.textContent='Автономная копия приложения доступна.';sync();});
    reg.update().catch(()=>{});return reg;
  }).catch(()=>{output.textContent='Автономное обновление недоступно в этом браузере. Ручная проверка доступна.';return null;}):Promise.resolve(null);
  if(!supported)output.textContent='Автономное обновление недоступно. Ручная проверка доступна.';
  check.onclick=async()=>{
    if(checking)return;checking=true;remote='';reloadOnly=false;setInfo();sync();output.textContent='Проверка опубликованной версии…';
    try{
      const url=new URL('./sw.js',location.href);url.searchParams.set('gf_check',String(Date.now()));
      const response=await GF.wait(fetch(url,{cache:'no-store'}),12000,'release-check');if(!response.ok)throw Error('HTTP '+response.status);
      const source=await GF.wait(response.text(),12000,'release-text');const m=source.match(/const\s+releaseVersion\s*=\s*['"](\d+(?:\.\d+){2,3})['"]/);if(!m)throw Error('Не удалось определить опубликованную версию.');
      remote=m[1];setInfo();
      const reg=await GF.wait(regPromise,12000,'service-worker-register');
      if(reg){
        if(!reg.waiting)await GF.wait(reg.update(),15000,'service-worker-update');
        if(reg.installing&&!reg.waiting){const worker=reg.installing;await GF.wait(new Promise(resolve=>{const done=()=>{if(['installed','activated','redundant'].includes(worker.state)){worker.removeEventListener('statechange',done);resolve();}};worker.addEventListener('statechange',done);done();}),20000,'service-worker-install');}
        if(reg.waiting)output.textContent='Обновление загружено. Нажмите «Применить обновление».';
        else if(remote===installed)output.textContent='Установлена актуальная версия.';
        else{reloadOnly=true;output.textContent='На сервере другая версия. Перезагрузите приложение и повторите проверку, если версия не изменилась.';}
      }else if(remote!==installed){reloadOnly=true;output.textContent='Новая версия доступна. Перезагрузите приложение.';}
      else output.textContent='Установлена актуальная версия.';
    }catch(e){output.textContent='Проверка не завершена: '+(e.message||'нет соединения')+'. Данные приложения сохранены.';}
    finally{checking=false;sync();}
  };
  apply.onclick=()=>{
    if(GF.busy()||draft){alert('Завершите сохранение или несохранённый кадр перед обновлением.');return;}
    if(registration?.waiting){requested=true;output.textContent='Применение новой автономной версии…';registration.waiting.postMessage('GEO_ACTIVATE_UPDATE');return;}
    if(reloadOnly){const url=new URL(location.href);url.searchParams.set('gf_reload',String(Date.now()));location.replace(url.href);}
  };
  sync();
}
GF.init();
// Synchronize the visible version even when the browser has retained an older HTML shell.
{const badge=document.querySelector('header .version');if(badge)badge.textContent='v'+GF.version;}
setupTelegram();
go('home',{recover:true});
prepareOffline();
