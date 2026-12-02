'use strict';

let mapPreview = false, enteringMapPreview = false, cameraDevices = [], deviceKey = '', cameraFacing = 'environment';
let savedFrames = 0, photoURL = '', previewPhotos = [], pendingLive = null;
const message = text => { $('photoStatus').textContent = text; };

function go(destination) {
  if (archiveBusy || tours.busy || saving) {
    if (screen !== destination) alert('Дождитесь сохранения текущих материалов.');
    return;
  }
  if (screen === 'photo' && draft && destination !== 'photo') { reviewDraft(); return; }
  let next = destination;
  if (['photo','archive','panorama','scene'].includes(next) && !project()) next = 'projects';
  if (screen === 'photo' && next !== 'photo') {
    stopCamera(); stopGPS(); stopOrientation();
    for (const key of ['caption','notes','address']) $(key).value = '';
  }
  if (screen === 'scene' && next !== 'scene') tours.close();
  if (screen === 'map') mapUI.close();
  if (screen === 'gallery') clearGallery();
  if (screen === 'links') previewPhotos = [];
  mapPreview = next === 'map' && enteringMapPreview;
  enteringMapPreview = false;
  screen = next;
  document.documentElement.classList.toggle('camera-mode',next === 'photo');
  $('map').classList.toggle('map-preview',mapPreview);
  $('mapPreviewLabel').hidden = !mapPreview;
  $('closeMapPreview').hidden = !mapPreview;
  document.querySelectorAll('main>section').forEach(el => { el.hidden = el.id !== next; });
  document.querySelectorAll('nav button').forEach(b => b.classList.toggle('active', b.dataset.go === next));
  renderProjects(); window.scrollTo(0,0);
  switch (next) {
    case 'home': refreshHome(); break;
    case 'gallery': renderGallery(); break;
    case 'archive': showArchive(); break;
    case 'map': mapUI.open(); break;
    case 'panorama': tours.library(); break;
    case 'storage': showStorage(); break;
    case 'links': showLinks(); break;
    case 'photo':
      savedFrames = 0; deviceKey = ''; cameraFacing = 'environment';
      startCamera(); startGPS();
      break;
  }
}

function openMapPreview() { enteringMapPreview = true; go('map'); }
$('previewMap').onclick = openMapPreview;
$('previewTour').onclick = () => tours.previewTour('links');
async function refreshHome() {
  const pid = active;
  if (!project()) { $('homeStatus').textContent = 'Создайте проект для съёмки и импорта.'; return; }
  try {
    const d = await db();
    const [photos, scenes] = await Promise.all([
      new Promise((ok,no) => { const r = d.transaction('photos').objectStore('photos').index('projectId').count(pid); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }),
      tourStore.list(pid)
    ]);
    if (active === pid && screen === 'home') $('homeStatus').textContent = photos + ' фото · ' + scenes.length + ' панорам · На устройстве';
  } catch (e) { if (active === pid) $('homeStatus').textContent = 'Ошибка чтения хранилища: ' + e.message; }
}
async function showStorage() {
  const pid = active, el = $('storageSummary');
  el.textContent = project() ? 'Подсчёт материалов…' : 'Выберите проект';
  if (!project()) return;
  try {
    const [photos, scenes] = await Promise.all([getPhotos(pid),tourStore.list(pid)]);
    if (pid !== active || screen !== 'storage') return;
    const bytes = photos.reduce((n,r) => n + (r.original?.size||0) + (r.archive ? 0 : r.marked?.size||0),0) + scenes.reduce((n,s) => n+s.bytes,0);
    el.textContent = project().name + ' · ' + photos.length + ' фото · ' + scenes.length + ' панорам · Объём изображений около ' + (bytes/1048576).toFixed(1) + ' МБ.';
  } catch (e) { el.textContent = 'Ошибка чтения: ' + e.message; }
}
async function showLinks() {
  const pid = active; previewPhotos = [];
  $('previewPhotoSelect').replaceChildren(); $('linksStatus').textContent = '';
  $('previewMap').disabled = $('previewTour').disabled = $('previewPhotoBtn').disabled = true;
  if (!project()) { $('linksStatus').textContent = 'Выберите проект.'; return; }
  $('previewMap').disabled = false;
  const [photos, scenes] = await Promise.allSettled([getPhotos(pid),tourStore.list(pid)]);
  if (active !== pid || screen !== 'links') return;
  if (scenes.status === 'fulfilled') $('previewTour').disabled = !scenes.value.length;
  if (photos.status === 'fulfilled') {
    previewPhotos = photos.value.sort((a,b) => String(b.time).localeCompare(String(a.time)));
    $('previewPhotoSelect').replaceChildren(...previewPhotos.map(r => new Option(r.caption || r.originalName || formatTime(r.time),r.id)));
    $('previewPhotoBtn').disabled = !previewPhotos.length;
    if (!previewPhotos.length) $('previewPhotoSelect').add(new Option('Нет снимков',''));
  }
  if (photos.status === 'rejected' || scenes.status === 'rejected') $('linksStatus').textContent = 'Часть локальных материалов не удалось прочитать.';
}
function lightbox(record) {
  if (!record || record.projectId !== active) return;
  photoURL = URL.createObjectURL(record.marked || record.original);
  $('lightboxImage').src = photoURL;
  $('lightboxTitle').textContent = record.caption || record.originalName || 'Снимок';
  $('lightboxMeta').textContent = [record.notes,record.address,...metaLines(record)].filter(Boolean).join(' · ');
  $('photoLightbox').showModal();
}
$('previewPhotoBtn').onclick = () => lightbox(previewPhotos.find(r => r.id === $('previewPhotoSelect').value));
$('photoLightbox').onclose = () => { $('lightboxImage').removeAttribute('src'); URL.revokeObjectURL(photoURL); photoURL = ''; };
document.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => $(b.dataset.close).close(); });
$('cameraOptions').onclick = () => $('cameraSettings').showModal();

function setupTelegram() {
  if (!tg?.initData && (!tg?.platform || tg.platform === 'unknown')) return;
  $('exitApp').hidden = false;
  if (tg.isVersionAtLeast?.('7.7')) { try { tg.disableVerticalSwipes?.(); } catch {} }
  if (tg.isVersionAtLeast?.('8.0')) { try { tg.requestFullscreen?.(); } catch {} }
  $('exitApp').onclick = () => {
    if (saving || tours.busy || archiveBusy) { alert('Дождитесь сохранения материалов.'); return; }
    tg.close();
  };
}

function stopCamera() {
  cameraEpoch++; opening = false;
  stream?.getTracks().forEach(t => t.stop()); stream = null;
  $('video').srcObject = null; $('video').hidden = true; $('shutter').hidden = true;
  $('zoomWrap').hidden = $('flipCamera').hidden = true;
  $('cameraBtn').hidden = false; $('cameraBtn').disabled = false;
}
async function startCamera() {
  if (opening || stream || screen !== 'photo') return;
  if (!navigator.mediaDevices?.getUserMedia) { message('Используйте системную камеру или выберите файл.'); return; }
  const epoch = ++cameraEpoch; opening = true; $('cameraBtn').disabled = true;
  message('Открывается камера…');
  const target = deviceKey ? {deviceId:{exact:deviceKey}} : {facingMode:{ideal:cameraFacing}};
  try {
    const s = await navigator.mediaDevices.getUserMedia({video:{...target,width:{ideal:1920},height:{ideal:1080}},audio:false});
    if (epoch !== cameraEpoch || screen !== 'photo') { s.getTracks().forEach(t => t.stop()); return; }
    stream = s; $('video').srcObject = s; $('video').hidden = false; await $('video').play();
    if (epoch !== cameraEpoch) return;
    const track = s.getVideoTracks()[0], settings = track.getSettings?.() || {};
    deviceKey = settings.deviceId || deviceKey;
    cameraFacing = settings.facingMode || cameraFacing;
    $('shutter').hidden = false; $('cameraBtn').hidden = true;
    framePreview();
    message('Кадры сохраняются в проект. Компас можно включить в настройках.');
    const limits = track.getCapabilities?.().zoom;
    if (limits && finite(limits.min) && limits.max > limits.min) {
      const input = $('cameraZoom');
      input.min = limits.min; input.max = limits.max; input.step = limits.step || .1;
      input.value = settings.zoom ?? limits.min; $('zoomValue').value = input.value + '×'; $('zoomWrap').hidden = false;
    }
    try { const devices = await navigator.mediaDevices.enumerateDevices(); if (epoch === cameraEpoch) {
      cameraDevices = devices.filter(d => d.kind === 'videoinput' && d.deviceId);
      $('flipCamera').hidden = cameraDevices.length < 2;
    } } catch {}
  } catch (e) {
    if (epoch === cameraEpoch) { stopCamera(); deviceKey = ''; message('Камера недоступна. Можно повторить, открыть системную камеру или выбрать файл. ' + e.message); }
  } finally { if (epoch === cameraEpoch) { opening = false; $('cameraBtn').disabled = false; } }
}
$('cameraBtn').onclick = startCamera;
$('flipCamera').onclick = () => {
  if (saving || cameraDevices.length < 2) return;
  const i = cameraDevices.findIndex(d => d.deviceId === deviceKey);
  deviceKey = cameraDevices[(i+1)%cameraDevices.length].deviceId;
  stopCamera(); startCamera();
};
$('cameraZoom').onchange = async e => {
  const track = stream?.getVideoTracks()[0]; if (!track?.applyConstraints) return;
  const value = Number(e.target.value);
  try { await track.applyConstraints({advanced:[{zoom:value}]}); }
  catch { message('Этот уровень зума недоступен.'); }
  if (stream?.getVideoTracks()[0] === track) {
    $('cameraZoom').value = track.getSettings().zoom ?? value;
    $('zoomValue').value = $('cameraZoom').value + '×';
  }
};
function framePreview() {
  const v = $('video'), frame = $('viewfinder');
  if (!v.videoWidth) return;
  const angle = autoVideoRotation(v.videoWidth,v.videoHeight);
  const swap = Math.abs(angle)%180 === 90;
  v.style.width = (swap ? frame.clientHeight : frame.clientWidth) + 'px';
  v.style.height = (swap ? frame.clientWidth : frame.clientHeight) + 'px';
  v.style.transform = 'translate(-50%, -50%) rotate(' + angle + 'deg)';
}
if (window.ResizeObserver) new ResizeObserver(framePreview).observe($('viewfinder'));
window.addEventListener('resize',framePreview);
$('video').addEventListener('resize',framePreview);
function makeFrame(v, angle) {
  const w = v.videoWidth, h = v.videoHeight;
  const whole = document.createElement('canvas'); whole.width=w; whole.height=h;
  whole.getContext('2d').drawImage(v,0,0,w,h);
  const swap = Math.abs(angle)%180 === 90, rw = swap?h:w, rh = swap?w:h;
  const cropped = document.createElement('canvas');
  cropped.width = Math.max(1,Math.floor(Math.min(rw,rh*16/9)));
  cropped.height = Math.max(1,Math.round(cropped.width*9/16));
  const ctx = cropped.getContext('2d');
  ctx.translate(cropped.width/2,cropped.height/2); ctx.rotate(angle*Math.PI/180);
  ctx.drawImage(whole,-w/2,-h/2);
  return {whole,cropped};
}
function setSaving(value) {
  saving = value;
  for (const k of ['shutter','flipCamera','fileBtn','importPhoto','cameraOptions','leaveCamera','discardDraft']) $(k).disabled = value;
  $('saveBtn').disabled = value || !draft;
}
async function saveFrame(d, original, labels) {
  const marked = await stamp(d,labels.caption,labels.notes,labels.address);
  await putPhoto({...d.meta,...labels,stampVersion:9,rotation:d.rotation||0,original,originalName:d.name,marked});
}
const labelsNow = () => ({caption:$('caption').value.trim(),notes:$('notes').value.trim(),address:$('address').value.trim()});
$('shutter').onclick = async () => {
  const v = $('video');
  if (saving || !stream || !v.videoWidth || !v.videoHeight || !project()) return;
  setSaving(true);
  try {
    const meta = snapshot('camera'), labels = labelsNow();
    const track = stream.getVideoTracks()[0], facing = track.getSettings?.().facingMode || cameraFacing;
    if (facing === 'user' && meta.heading?.kind === 'axis') meta.heading.value = (meta.heading.value+180)%360;
    meta.coordinateSource = meta.gps ? 'camera_snapshot' : 'unassigned';
    const angle = autoVideoRotation(v.videoWidth,v.videoHeight);
    const {whole,cropped} = makeFrame(v,angle);
    const [original,blob] = await Promise.all([canvasBlob(whole),canvasBlob(cropped)]);
    const d = {meta,blob,rotation:0,name:'GEO_' + meta.id + '.jpg'};
    try { await saveFrame(d,original,labels); savedFrames++; message('Сохранено в «' + meta.projectName + '» · ' + savedFrames + (meta.gps?' · На карте':' · Без координат')); }
    catch (e) {
      pendingLive = {original,labels}; setDraft(blob,meta,d.name);
      reviewDraft('Кадр ещё не сохранён. ' + e.message); message('Ошибка сохранения кадра.');
    }
  } catch (e) { message('Не удалось получить кадр: ' + e.message); }
  finally { setSaving(false); }
};
$('fileBtn').onclick = () => { if (!saving) { stopCamera(); fileMeta = snapshot('system'); $('file').click(); } };
$('importPhoto').onclick = () => { if (!saving) { stopCamera(); $('importFile').click(); } };
function reviewDraft(text='') {
  if (!draft) return;
  $('draftStatus').textContent = text || 'Проверьте поворот и подпись перед сохранением.';
  if (!$('draftReview').open) {
    const labels = pendingLive?.labels || labelsNow();
    $('reviewCaption').value = labels.caption; $('reviewAddress').value = labels.address; $('reviewNotes').value = labels.notes;
    $('draftReview').showModal();
  }
}
function clearDraft() {
  draft = null; pendingLive = null; clearStamp();
  if (previewURL) URL.revokeObjectURL(previewURL); previewURL = '';
  $('preview').removeAttribute('src'); $('preview').hidden = true;
  $('draftReview').close();
}
for (const k of ['reviewCaption','reviewAddress','reviewNotes']) $(k).oninput = clearStamp;
$('draftReview').oncancel = e => { e.preventDefault(); };
$('discardDraft').onclick = () => { if (!saving && confirm('Отменить несохранённый снимок?')) clearDraft(); };
$('saveBtn').onclick = async () => {
  if (!draft || saving) return;
  const d = draft; setSaving(true);
  try {
    const labels = {caption:$('reviewCaption').value.trim(),notes:$('reviewNotes').value.trim(),address:$('reviewAddress').value.trim()};
    await saveFrame(d,pendingLive?.original || d.blob,labels);
    clearDraft(); message('Снимок сохранён в «' + d.meta.projectName + '».');
  } catch (e) { $('draftStatus').textContent = 'Не удалось сохранить снимок: ' + e.message; }
  finally { setSaving(false); }
};
setupTelegram();
go('home');
