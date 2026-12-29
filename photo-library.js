'use strict';

const photoOrganization = 'ООО Гектар Групп Инжиниринг';
const noteOf = r => r.notes || r.caption || '';

function photoBytes(r) {
  const original = r.original?.size || 0;
  const sameArchiveImage = r.archive && !r.stampVersion;
  return original + (r.stampBase?.size || 0) + (sameArchiveImage ? 0 : r.marked?.size || 0);
}

function photoName(r) {
  const clean = v => String(v ?? '').normalize('NFC').replace(/[<>:"/\\|?*\u0000-\u001f]/g,' ')
    .replace(/\s+/g,' ').trim().replace(/[. ]+$/g,'');
  const d = captureDate(r), pad = n => String(n).padStart(2,'0');
  const date = d ? String(d.getFullYear())+pad(d.getMonth()+1)+pad(d.getDate())+'_'+pad(d.getHours())+pad(d.getMinutes())+pad(d.getSeconds()) : '';
  const g = r.gps;
  let where = '';
  if (g && finite(g.lat) && finite(g.lon)) {
    where = g.lat.toFixed(5)+', '+g.lon.toFixed(5);
    if (finite(g.accuracy) && g.accuracy>=0) where += ' (±'+Math.round(g.accuracy)+'m)';
  }
  const heading = r.heading;
  const az = finite(heading?.value) ? '(AZ='+((Math.round(heading.value)%360+360)%360)+')' : '';
  const parts = [r.projectName,photoOrganization,r.number,noteOf(r),where,date,az].map(clean);
  const name = () => parts.filter(Boolean).join('_')+'.jpg';
  const size = s => new TextEncoder().encode(s).length;
  // The number and geospatial suffix survive the Windows / UTF-8 filesystem limits.
  while (size(name())>250) {
    const i = size(parts[0])>size(parts[3]) ? 0 : 3;
    parts[i] = Array.from(parts[i]).slice(0,-1).join('').trimEnd();
  }
  const filename=name();
  return /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])\./i.test(filename) ? '_'+filename : filename;
}

// The public name is independent of the internal ID and imported source name.
function photoDisplayName(record) {
  return record.exportName || photoName(record);
}
function photoPointLabel(record) {
  const note = noteOf(record);
  return (record.number != null ? 'Фото № '+record.number : 'Фото') + (note ? ' · '+note : '');
}
function originalFields(record) {
  const hasManualPosition = /manual|confirmed/.test(record.coordinateSource || '');
  const gps = hasManualPosition ? null : record.gps || null;
  return {
    originalGps:gps,
    originalMetadata:{time:record.time ?? null,timeSource:record.timeSource || '',gps,
      heading:record.heading || null,coordinateSource:hasManualPosition ? '' : record.coordinateSource || '',
      source:record.source || '',name:record.originalName || '',projectId:record.projectId,
      projectName:record.projectName || '',caption:record.caption || '',notes:record.notes || '',
      address:record.address || '',rotation:record.rotation || 0}
  };
}

function db() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((ok,no) => {
    const request = indexedDB.open('geo-field-local',2);
    let abandoned = false;GF.watchOpen(request,no,()=>{abandoned=true},'photo-db');
    request.onblocked = () => {
      abandoned = true;
      no(Error('Закройте другие вкладки GEO FIELD, затем повторите открытие архива.'));
    };
    request.onerror = () => no(request.error);
    request.onupgradeneeded = () => {
      if(abandoned){request.transaction.abort();return;}
      const database = request.result, tx = request.transaction;
      let photos;
      if (!database.objectStoreNames.contains('photos')) {
        photos = database.createObjectStore('photos',{keyPath:'id'});
        photos.createIndex('projectId','projectId');
      } else photos = tx.objectStore('photos');
      photos.createIndex('projectHash',['projectId','originalHash']);
      photos.createIndex('projectSize',['projectId','originalSize']);
      const counters = database.createObjectStore('photoCounters');
      const old = photos.getAll();
      old.onsuccess = () => {
        const watermarks = new Map();
        old.result.sort((a,b) => String(a.time || '').localeCompare(String(b.time || '')) || String(a.id).localeCompare(String(b.id)));
        for (const r of old.result) {
          const number = (watermarks.get(r.projectId)||0)+1;
          watermarks.set(r.projectId,number);
          // In the old batch importer this timestamp was generated on insertion.
          // A camera shutter timestamp can precede a manual save or a failed-write retry.
          const addedAt=r.addedAt || r.savedAt || (r.archive && r.timeSource==='imported_unknown' ? r.time : null);
          Object.assign(r,originalFields(r),{number,revision:0,originalSize:r.original?.size||0,addedAt,trashedAt:null});
          if (r.original && /manual|confirmed/.test(r.coordinateSource || '')) r.readOriginalPosition=true;
          r.exportName = photoName(r);
          photos.put(r);
        }
        for (const [projectId,last] of watermarks) counters.put(last,projectId);
      };
    };
    request.onsuccess = () => {
      const database = request.result;
      if (abandoned) { database.close(); return; }
      database.onversionchange = () => { database.close(); dbPromise=null; };
      ok(database);
    };
  }).catch(error => { dbPromise=null; throw error; });
  return dbPromise;
}

async function photoRead(read) {
  const database = await db();
  return new Promise((ok,no) => {
    const request = read(GF.watchTx(database.transaction('photos'),'photo-read').objectStore('photos'));
    request.onsuccess = () => ok(request.result);
    request.onerror = () => no(request.error);
  });
}
async function getPhotos(pid,{includeTrash=false}={}) {
  const records=await photoRead(s=>s.index('projectId').getAll(pid));
  const rows=includeTrash ? records : records.filter(r=>!r.trashedAt);
  for (let i=0;i<rows.length;i++) if (rows[i].readOriginalPosition) rows[i]=await recoverSourcePosition(rows[i]);
  return rows.filter(r=>r && r.projectId===pid && (includeTrash || !r.trashedAt));
}
const readPhoto = key => photoRead(s=>s.get(key));
async function countPhotos(pid){const database=await db();return new Promise((ok,no)=>{const tx=GF.watchTx(database.transaction('photos'),'photo-count'),req=tx.objectStore('photos').index('projectId').openCursor(IDBKeyRange.only(pid));let n=0;req.onsuccess=()=>{const c=req.result;if(c){if(!c.value.trashedAt)n++;c.continue();}};tx.oncomplete=()=>ok(n);tx.onabort=()=>no(tx.error||Error('Подсчёт прерван'));});}

// Older map edits replaced the working GPS field. Read embedded coordinates from
// the unchanged original where possible, without treating a manual point as original.
async function recoverSourcePosition(record) {
  const exif=await readExif(record.original);
  return writePhotos((store,counters,read,result)=>read(store.get(record.id),current=>{
    if (current?.readOriginalPosition) {
      if (exif.gps) {
        current.originalGps=exif.gps;
        current.originalMetadata={...current.originalMetadata,gps:exif.gps,coordinateSource:'exif'};
      }
      delete current.readOriginalPosition;
      store.put(current);
    }
    result(current);
  }));
}

// Keep every IDB request inside a live transaction. Transforming images and hashing
// happen beforehand; revisions detect changes made while those operations were pending.
async function writePhotos(operation) {
  const database = await db();
  return new Promise((ok,no) => {
    const tx = GF.watchTx(database.transaction(['photos','photoCounters'],'readwrite'),'photo-write');
    let value, cause;
    tx.oncomplete = () => ok(value);
    tx.onabort = () => no(cause || tx.error || Error('Сохранение отменено'));
    function check(fn) {
      try { fn(); } catch (e) { cause=e; tx.abort(); }
    }
    const read = (request,callback) => {
      request.onsuccess = () => check(()=>callback(request.result));
    };
    check(()=>operation(tx.objectStore('photos'),tx.objectStore('photoCounters'),read,v=>{value=v;}));
  });
}

async function indexLegacyMatches(projectId,size) {
  const candidates = await photoRead(s=>s.index('projectSize').getAll([projectId,size]));
  for (const candidate of candidates) {
    if (candidate.originalHash || !candidate.original) continue;
    const hash = await fileHash(candidate.original);
    await writePhotos((store,counters,read) => read(store.get(candidate.id),current => {
      if (current && !current.originalHash) { current.originalHash=hash; store.put(current); }
    }));
  }
}

function commitPhoto(record, previous, renumber) {
  return writePhotos((store,counters,read,result) => {
    read(store.get(record.id),current => {
      if (previous && (!current || current.projectId!==previous.projectId || current.revision!==previous.revision))
        throw Error('Снимок изменён в другой вкладке. Откройте его заново.');
      if (!previous && current) { result({...current,duplicate:true}); return; }
      const save = number => {
        record.number=number; record.revision=(current?.revision || 0)+1;
        record.exportName=photoName(record);
        store.put(record); result(record);
      };
      if (!renumber) { save(current.number); return; }
      // Checking the hash and incrementing the project's watermark share a write lock.
      read(store.index('projectHash').get([record.projectId,record.originalHash]),duplicate => {
        if (duplicate) { result({...duplicate,duplicate:true}); return; }
        read(counters.get(record.projectId),last => {
          const next=(last || 0)+1;
          if (!Number.isSafeInteger(next)) throw Error('Достигнут предел нумерации');
          counters.put(next,record.projectId); save(next);
        });
      });
    });
  });
}

async function putPhoto(r) {
  if (!r.original || !r.projectId) throw Error('Не хватает оригинала или проекта');
  const originalHash = r.originalHash || await fileHash(r.original);
  await indexLegacyMatches(r.projectId,r.original.size);
  const record={...r,...originalFields(r),originalHash,originalSize:r.original.size,addedAt:new Date().toISOString(),trashedAt:null};
  return commitPhoto(record,null,true);
}

async function sourcePhoto(key,projectId,expectedRevision) {
  let p = await readPhoto(key);
  if (p?.readOriginalPosition) p=await recoverSourcePosition(p);
  if (!p || p.projectId!==projectId) throw Error('Снимок недоступен в этом проекте');
  if (p.trashedAt) throw Error('Снимок в корзине. Восстановите его в фотоархиве.');
  if (expectedRevision!==undefined && p.revision!==expectedRevision)
    throw Error('Снимок уже изменён. Откройте его заново.');
  return p;
}

async function restamp(p,patch) {
  const next = {...p,...patch};
  if (!next.original) throw Error('Недоступен исходный файл снимка');
  const d={meta:next,rotation:next.rotation || 0,blob:next.stampBase || next.original};
  next.marked=await stamp(d,next.caption || '',next.notes || '',next.address || '');
  next.stampVersion=10;
  next.originalHash ||= await fileHash(next.original);
  return next;
}

async function updatePhotoGPS(photoId,projectId,gps,coordinateSource='manual',expectedRevision) {
  if (gps && (!finite(gps.lat)||!finite(gps.lon)||Math.abs(gps.lat)>90||Math.abs(gps.lon)>180))
    throw Error('Координаты вне допустимого диапазона');
  const p=await sourcePhoto(photoId,projectId,expectedRevision);
  return commitPhoto(await restamp(p,{gps,coordinateSource,coordinateSuggestion:null}),p,false);
}

async function editPhoto(p,patch) {
  const current=await sourcePhoto(p.id,p.projectId,p.revision);
  return commitPhoto(await restamp(current,patch),current,false);
}

async function movePhoto(key,from,to) {
  const current=await sourcePhoto(key,from);
  await indexLegacyMatches(to.id,current.originalSize);
  const next=await restamp(current,{projectId:to.id,projectName:to.name});
  return commitPhoto(next,current,true);
}

const libraryState = {projectId:'',selected:new Set(),visible:[],generation:0,editing:null,moving:false,trash:false,page:0};
const galleryPageSize=24;const galleryPager=document.createElement('div');galleryPager.className='row';galleryPager.hidden=true;galleryPager.innerHTML='<button id="galleryPrev" class="secondary">Назад по архиву</button><span id="galleryPage"></span><button id="galleryNext" class="secondary">Далее</button>';$('galleryList').before(galleryPager);
$('galleryPrev').onclick=()=>{libraryState.page=Math.max(0,libraryState.page-1);renderGallery()};$('galleryNext').onclick=()=>{libraryState.page++;renderGallery()};
let exportFile=null, exportURL='', exportRun=0, exportState=null;
const libraryError = error => error?.name==='QuotaExceededError' ? 'На устройстве недостаточно места.' : error?.message || String(error);

function clearExportOutput() {
  exportFile=null; $('photoExportImg').removeAttribute('src'); $('photoDownload').removeAttribute('href');
  $('photoShare').hidden=true; $('photoDownload').hidden=true;
  if(exportURL)URL.revokeObjectURL(exportURL);exportURL='';
}
function closeExport() {
  exportRun++;exportState=null;clearExportOutput();$('photoWatermark').disabled=true;
}
async function renderPhotoExport() {
  const state=exportState,dialog=$('photoExportDialog');if(!state||!dialog.open)return;
  const token=++exportRun,withWatermark=$('photoWatermark').checked;clearExportOutput();$('photoWatermark').disabled=true;
  $('photoExportStatus').textContent=withWatermark?'Наношу водяной знак…':'Подготовка оформленной фотографии…';
  try {
    const blob=await Branding.exportCopy(state.marked,{...state.settings,enabled:withWatermark});
    if(token!==exportRun||!dialog.open)return;
    exportFile=new File([blob],state.name,{type:'image/jpeg'});exportURL=URL.createObjectURL(exportFile);
    $('photoExportImg').src=exportURL;$('photoDownload').href=exportURL;$('photoDownload').download=state.name;
    $('photoDownload').hidden=false;$('photoShare').hidden=!navigator.canShare?.({files:[exportFile]});
    $('photoExportStatus').textContent=state.name;
  }catch(e){if(token===exportRun)$('photoExportStatus').textContent=libraryError(e)+' Можно отключить водяной знак и повторить.';}
  finally{if(token===exportRun&&dialog.open)$('photoWatermark').disabled=false;}
}
async function sharePhoto(photo) {
  const dialog=$('photoExportDialog');if(dialog.open)return;closeExport();const token=exportRun;
  $('photoExportStatus').textContent='Подготовка оформленной фотографии…';dialog.showModal();
  try{
    let r=await sourcePhoto(photo.id,photo.projectId);
    // Legacy marked photos need an export copy, not a persistent archive rewrite.
    if(r.stampVersion!==10||r.marked?.type!=='image/jpeg')r=await restamp(r,{});
    const settings=await Branding.getSettings();if(token!==exportRun||!dialog.open)return;
    exportState={marked:r.marked,name:photoDisplayName(r),settings};$('photoWatermark').checked=settings.enabled;await renderPhotoExport();
  }catch(e){if(token===exportRun)$('photoExportStatus').textContent=libraryError(e);}
}
$('photoWatermark').onchange=renderPhotoExport;
$('photoExportDialog').addEventListener('close',closeExport);
document.body.append($('photoExportDialog'));
$('photoShare').onclick = async () => {
  if (!exportFile) return;
  try { await navigator.share({files:[exportFile]}); }
  catch (e) { if (e.name!=='AbortError') $('photoExportStatus').textContent='Системное меню недоступно. Можно скачать JPEG.'; }
};

function refreshSelection() {
  const {visible,selected,moving} = libraryState;
  $('selectionCount').textContent='Выбрано: '+selected.size;
  $('selectAllPhotos').checked=visible.length>0 && visible.every(key=>selected.has(key));
  $('selectAllPhotos').indeterminate=visible.some(key=>selected.has(key)) && !$('selectAllPhotos').checked;
  $('movePhotos').disabled=moving || libraryState.trash || !selected.size || !$('photoDestination').value;
  $('trashPhotos').disabled=moving || !selected.size;
}

function sortValue(p,order) {
  if (order==='shot') return captureDate(p)?.getTime() ?? -Infinity;
  if (order==='added') return p.addedAt ? new Date(p.addedAt).getTime() : -Infinity;
  return p.number;
}
function localDateTime(date) {
  if (!date) return '';
  const shifted=new Date(date.getTime()-date.getTimezoneOffset()*60000);
  return shifted.toISOString().slice(0,19);
}
function showEditor(p) {
  libraryState.editing=p;
  $('editPhotoNumber').textContent='Фотография № '+p.number;
  $('editPhotoTime').value=localDateTime(captureDate(p));
  $('editPhotoNote').value=noteOf(p); $('editPhotoAddress').value=p.address || '';
  $('editPhotoAddressEnabled').checked=p.addressEnabled!==false;
  $('photoEditMessage').textContent=''; $('photoEditDialog').showModal();
}
$('photoEditDialog').onclose=()=>{ libraryState.editing=null; };
$('photoEditForm').onsubmit = async e => {
  e.preventDefault();
  const p=libraryState.editing;
  if (!p || p.projectId!==active || $('photoEditSave').disabled) return;
  const value=$('editPhotoTime').value, d=value && new Date(value);
  if (d && !Number.isFinite(d.getTime())) { $('photoEditMessage').textContent='Проверьте дату и время.'; return; }
  const patch={address:$('editPhotoAddress').value.trim(),addressEnabled:$('editPhotoAddressEnabled').checked};
  if ($('editPhotoNote').value.trim()!==noteOf(p)) { patch.notes=$('editPhotoNote').value.trim(); patch.caption=''; }
  if (localDateTime(captureDate(p)).slice(0,16)!==value.slice(0,16) ||
      value && new Date(value).getSeconds()!==captureDate(p)?.getSeconds()) {
    patch.time=d ? d.toISOString() : null; patch.timeSource=d ? 'manual' : 'unknown';
  }
  $('photoEditSave').disabled=true;
  try {
    await editPhoto(p,patch); $('photoEditDialog').close(); await renderGallery();
  } catch (error) { $('photoEditMessage').textContent=libraryError(error); }
  finally { $('photoEditSave').disabled=false; }
};

function galleryCard(p) {
  const card=document.createElement('article'); card.className='card photo-card';
  const header=document.createElement('label'), box=document.createElement('input');
  box.type='checkbox'; box.checked=libraryState.selected.has(p.id); box.dataset.key=p.id;
  header.append(box,document.createTextNode('Фотография № '+p.number));
  box.onchange=()=>{ if (box.checked) libraryState.selected.add(p.id); else libraryState.selected.delete(p.id); refreshSelection(); };
  const img=document.createElement('img'); img.loading='lazy';img.decoding='async'; img.alt='Фотография № '+p.number;
  const url=URL.createObjectURL(p.marked || p.original); galleryURLs.push(url); img.src=url;
  const desc=document.createElement('p'); desc.className='status';
  desc.textContent=[noteOf(p),captureDate(p)?.toLocaleString('ru-RU'),p.addressEnabled!==false && p.address].filter(Boolean).join(' · ');
  const actions=document.createElement('div'); actions.className='photo-actions';
  if (p.trashedAt) {
    actions.append(button('Восстановить',()=>trashAction([p.id],true)));
  } else {
    actions.append(button('Изменить',()=>showEditor(p)),button('Сохранить на устройство',()=>sharePhoto(p)),
      button('Предпросмотр',()=>lightbox(p)),button('На карте',()=>{ pendingPhotoId=p.id; go('map'); }));
  }
  if (p.original) actions.append(button('Скачать оригинал',()=>exportBlob(p.original,p.originalName || 'original')));
  const name=document.createElement('p'); name.className='sub';
  name.style.cssText='font-size:12px;overflow-wrap:anywhere;user-select:text;-webkit-user-select:text';
  name.textContent=photoDisplayName(p);
  card.append(header,img,desc,name,actions);
  return card;
}

async function renderGallery() {
  const token=++libraryState.generation, pid=active;
  clearGallery();
  if (libraryState.projectId!==pid) {
    libraryState.projectId=pid; libraryState.page=0; libraryState.selected.clear(); libraryState.visible=[]; $('transferStatus').textContent='';
  }
  const select=$('photoDestination'), previous=select.value;
  select.replaceChildren(new Option('Выберите проект',''),...projects.filter(p=>p.id!==pid).map(p=>new Option(p.name,p.id)));
  if ([...select.options].some(o=>o.value===previous)) select.value=previous;
  refreshSelection(); $('galleryStatus').textContent=pid ? 'Загрузка…' : 'Выберите проект';
  if (!pid) return;
  try {
    const stored=await getPhotos(pid,{includeTrash:true});
    if (token!==libraryState.generation || screen!=='gallery' || active!==pid) return;
    const all=stored.filter(p=>!!p.trashedAt===libraryState.trash);
    $('libraryTrash').textContent='Корзина ('+stored.filter(p=>p.trashedAt).length+')';
    $('libraryActive').textContent='Фотографии ('+stored.filter(p=>!p.trashedAt).length+')';
    const ids=new Set(all.map(p=>p.id)); for (const k of libraryState.selected) if (!ids.has(k)) libraryState.selected.delete(k);
    const from=$('dateFrom').value,to=$('dateTo').value, sort=$('photoSort').value;
    const visible=all.filter(p=>{
      if (!from && !to) return true;
      const date=captureDate(p),day=date && localDay(date);
      return day && (!from || day>=from) && (!to || day<=to);
    }).sort((a,b)=>sortValue(b,sort)-sortValue(a,sort) || b.number-a.number);
    const pageCount=Math.max(1,Math.ceil(visible.length/galleryPageSize));libraryState.page=Math.min(libraryState.page,pageCount-1);const page=visible.slice(libraryState.page*galleryPageSize,(libraryState.page+1)*galleryPageSize);libraryState.visible=page.map(p=>p.id);galleryPager.hidden=pageCount<2;$('galleryPage').textContent=(libraryState.page+1)+' / '+pageCount;$('galleryPrev').disabled=libraryState.page===0;$('galleryNext').disabled=libraryState.page>=pageCount-1;
    $('galleryStatus').textContent=project().name+' · '+visible.length+' из '+all.length+' фото · '+(all.reduce((total,p)=>total+photoBytes(p),0)/1048576).toFixed(1)+' МБ';
    const fragment=document.createDocumentFragment();
    for (const p of page) fragment.append(galleryCard(p));
    $('galleryList').append(fragment); refreshSelection();
  } catch (error) { if (token===libraryState.generation) $('galleryStatus').textContent=libraryError(error); }
}
$('photoSort').onchange=()=>{libraryState.page=0;renderGallery()};
$('photoDestination').onchange=refreshSelection;
function switchPhotoView(trash) {
  if (libraryState.moving) return;
  libraryState.trash=trash;libraryState.page=0; libraryState.selected.clear(); libraryState.visible=[];
  $('transferStatus').textContent=''; $('trashNotice').hidden=!trash;
  $('libraryActive').setAttribute('aria-pressed',String(!trash)); $('libraryTrash').setAttribute('aria-pressed',String(trash));
  $('trashPhotos').textContent=trash ? 'Восстановить выбранные' : 'В корзину';
  $('photoDestination').closest('label').hidden=trash; $('movePhotos').hidden=trash;
  renderGallery();
}
$('libraryActive').onclick=()=>switchPhotoView(false);
$('libraryTrash').onclick=()=>switchPhotoView(true);

async function trashAction(keys,restore) {
  const pid=active;
  if (!keys.length || libraryState.moving || (restore!==libraryState.trash)) return;
  if (!restore && !confirm('Переместить выбранные фотографии ('+keys.length+') в корзину? Они исчезнут с карты. Оригиналы останутся на устройстве.')) return;
  libraryState.moving=true; refreshSelection();
  try {
    const when=restore ? null : new Date().toISOString();
    const changed=await writePhotos((store,counters,read,result)=>{
      let n=0;
      for (const key of keys) read(store.get(key),p=>{
        if (p?.projectId!==pid || !!p.trashedAt!==restore) return;
        p.trashedAt=when; p.revision=(p.revision || 0)+1;
        store.put(p); result(++n);
      });
    });
    if (active===pid) {
      keys.forEach(k=>libraryState.selected.delete(k));
      $('transferStatus').textContent=(restore?'Восстановлено: ':'Перемещено в корзину: ')+(changed || 0);
    }
  } catch (e) { $('transferStatus').textContent=libraryError(e); }
  finally { libraryState.moving=false; if (screen==='gallery') await renderGallery(); }
}
$('trashPhotos').onclick=()=>trashAction([...libraryState.selected],libraryState.trash);
$('selectAllPhotos').onchange=e=>{
  for (const key of libraryState.visible) {
    if (e.target.checked) libraryState.selected.add(key); else libraryState.selected.delete(key);
  }
  for (const b of $('galleryList').querySelectorAll('input[type=checkbox]')) b.checked=libraryState.selected.has(b.dataset.key);
  refreshSelection();
};
$('movePhotos').onclick=async()=>{
  const from=active,to=projects.find(p=>p.id===$('photoDestination').value),keys=[...libraryState.selected];
  if (!to || to.id===from || !keys.length || libraryState.moving) return;
  if (!confirm('Перенести выбранные фотографии ('+keys.length+') в «'+to.name+'»? В этом проекте они получат новые номера.')) return;
  libraryState.moving=true; refreshSelection(); let done=0,dupes=0,trashed=0,failed=0,lastError='';
  try {
    const epoch=GF.epoch;
    for (const key of keys) {
      if(epoch!==GF.epoch){lastError='Очередь остановлена.';break;}
      try {
        const r=await movePhoto(key,from,to);
        if (r.duplicate) { dupes++; if (r.trashedAt) trashed++; } else done++;
        if (libraryState.projectId===from) libraryState.selected.delete(key);
      } catch (e) { failed++; lastError=libraryError(e); }
    }
    if (active===from) $('transferStatus').textContent='Перенесено: '+done+'. Совпадений в целевом проекте: '+dupes+(trashed?' (в корзине: '+trashed+')':'')+'. Ошибок: '+failed+'. '+lastError;
  } finally { libraryState.moving=false; if (screen==='gallery') await renderGallery(); }
};

async function importArchive() {
  if (archiveBusy || !project() || archiveOwner!==active) return;
  if (archiveFiles.length>100) { $('archiveStatus').textContent='Выберите до 100 фотографий.'; return; }
  const files=archiveFiles.slice(),pid=active,pname=project().name,bar=$('archiveProgress');
  archiveBusy=true; $('archiveStart').disabled=true; $('archiveFile').disabled=true;
  $('archiveResults').replaceChildren(); bar.hidden=false; bar.max=files.length; bar.value=0;
  let saved=0,placed=0,dupes=0,failed=0;const epoch=GF.epoch;
  try {
    for (const f of files) {
      if(epoch!==GF.epoch)break;
      try {
        if (!f.size || f.size>40*1024*1024) throw Error('Размер файла должен быть от 1 байта до 40 МБ.');
        if (!f.type.startsWith('image/') && !/\.(jpe?g|png|heic|heif|webp)$/i.test(f.name)) throw Error('Нужен файл изображения.');
        const hash=await fileHash(f);
        const existing=await photoRead(s=>s.index('projectHash').get([pid,hash]));
        if (existing) { dupes++; archiveLog(f.name,existing.trashedAt?'Снимок в корзине фотоархива. Его можно восстановить.':'Уже в проекте'); continue; }
        const exif=await readExif(f), ft=filenameTime(f.name), gps=exif.gps || null;
        const candidate=!gps && findCoordinateText(f.name);
        const r={id:id(),projectId:pid,projectName:pname,time:exif.time || ft || null,
          timeSource:exif.timeSource || (ft?'filename_local_assumed':'imported_unknown'),source:'import',
          gps,heading:exif.heading || null,coordinateSource:gps?'exif':'unassigned',
          coordinateSuggestion:candidate?{...candidate,source:'filename'}:null,caption:'',notes:'',address:'',
          archive:true,originalHash:hash,original:f,originalName:f.name,rotation:0,stampVersion:10};
        r.marked=await stamp({meta:r,blob:f,rotation:0},'','','');
        const stored=await putPhoto(r);
        if (stored.duplicate) { dupes++; archiveLog(f.name,stored.trashedAt?'Снимок в корзине фотоархива. Его можно восстановить.':'Уже в проекте'); continue; }
        saved++; if (gps) placed++;
        archiveLog(f.name,gps?'Добавлено на карту':candidate?'Проверьте предложенные координаты':'Сохранено без координат',r.id);
      } catch (e) { failed++; archiveLog(f.name,libraryError(e)); }
      finally { bar.value++; $('archiveStatus').textContent='Обработано '+bar.value+'/'+files.length; }
    }
  } finally {
    archiveBusy=false; $('archiveFile').disabled=false; $('archiveFile').value=''; archiveFiles=[]; $('archiveStart').disabled=true;
  }
  $('archiveStatus').textContent='Сохранено: '+saved+' · На карте: '+placed+' · Повторы: '+dupes+' · Ошибки: '+failed+(epoch!==GF.epoch?' · Очередь остановлена.':'');
}
$('archiveStart').onclick=importArchive;
