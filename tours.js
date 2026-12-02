'use strict';

const tours = (() => {
  let records = [], current, viewer, objectURL = '', revision = 0;
  let releaseViewer;
  let preview = false, returnTo = 'panorama', editingBeforePreview = null, ready = false, busy = false;
  let libraryRun = 0, lastProject, mapSource = null;
  const status = text => { $('sceneStatus').textContent = text; };
  const errorText = e => e.name === 'QuotaExceededError' ? 'На устройстве недостаточно места.' : e.message;
  const ordered = rows => rows.slice().sort((a,b) => a.time.localeCompare(b.time) || a.importOrder - b.importOrder || a.id.localeCompare(b.id));
  const angles = () => ({yaw: signedYaw(viewer.getYaw()), pitch: viewer.getPitch()});
  const isScene = () => screen === 'scene' && current?.projectId === active;
  function row(title, detail, actions) {
    const d = document.createElement('div'), label = document.createElement('span'), small = document.createElement('small');
    d.className = 'entry';
    label.textContent = title;
    small.textContent = detail;
    label.append(small);
    d.append(label, ...actions);
    return d;
  }
  async function library() {
    const token = ++libraryRun, pid = active;
    if (lastProject !== pid) {
      $('panoResults').replaceChildren(); $('panoImportStatus').textContent = ''; lastProject = pid;
    }
    $('tourProject').textContent = project()?.name || 'Выберите проект';
    $('tourTools').hidden = true; $('panoList').replaceChildren();
    try {
      const scenes = ordered(await tourStore.list(pid));
      if (token !== libraryRun || screen !== 'panorama' || active !== pid) return;
      records = scenes;
      for (const s of scenes) {
        $('panoList').append(row(s.caption, s.gps ? 'Есть геопривязка' : 'Без координат', [
          button('Открыть', () => openScene(s.id)),
          button('На карте', () => { pendingPhotoId = s.id; go('map'); })
        ]));
      }
      if (!scenes.length) $('panoList').textContent = 'В проекте ещё нет панорам.';
      $('tourTools').hidden = !scenes.length;
      suggestions();
    } catch (e) { $('panoImportStatus').textContent = errorText(e); }
  }
  function suggestions() {
    const box = $('suggestions'); box.replaceChildren();
    const pairs = new Map(), route = $('routeMode').value === 'route';
    function offer(a,b) {
      if (!b || a.links.some(link => link.to === b.id)) return;
      const key = [a.id,b.id].sort().join('|');
      if (!pairs.has(key)) pairs.set(key, [a,b]);
    }
    records.forEach((s,i) => {
      if (route) { offer(s,records[i+1]); return; }
      if (!s.gps) return;
      const candidates = records.filter(b => b !== s && b.gps).map(b => ({b, distance:geoLeg(s,b).distance}));
      candidates.sort((a,b) => a.distance - b.distance);
      offer(s,candidates[0]?.b);
    });
    for (const [a,b] of pairs.values()) {
      const leg = geoLeg(a,b);
      const accept = button('Связать', async () => {
        accept.disabled = true;
        try { await linkScenes(a.projectId,a.id,b.id); await library(); }
        catch (e) { $('panoImportStatus').textContent = errorText(e); accept.disabled = false; }
      });
      box.append(row(a.caption + ' ↔ ' + b.caption, leg ? Math.round(leg.distance) + ' м' : 'По порядку маршрута', [accept]));
    }
    if (!pairs.size) box.textContent = route ? 'Нет новых пар по маршруту.' : 'Для новых пар нужны соседние панорамы с координатами.';
  }
  async function imageSize(file) {
    const bytes = async (p,n) => new DataView(await file.slice(p,p+n).arrayBuffer());
    const head = await bytes(0,32);
    if (head.byteLength < 12) throw Error('Пустой или повреждённый файл');
    if (head.getUint32(0) === 0x89504e47 && head.getUint32(4) === 0x0d0a1a0a && head.getUint32(12) === 0x49484452) {
      return [head.getUint32(16),head.getUint32(20)];
    }
    if (head.getUint16(0) === 0xffd8) {
      for (let p = 2; p+9 <= file.size;) {
        const d = await bytes(p,9), marker = d.getUint16(0), length = d.getUint16(2);
        if ((marker>>8) !== 255 || length<2 || marker === 0xffda) break;
        if (marker>=0xffc0 && marker<=0xffcf && ![0xffc4,0xffc8,0xffcc].includes(marker)) return [d.getUint16(7),d.getUint16(5)];
        p += length+2;
      }
    }
    if (head.getUint32(0) === 0x52494646 && head.getUint32(8) === 0x57454250) {
      for (let p = 12; p+8<=file.size;) {
        const d = await bytes(p,18), type = d.getUint32(0), length = d.getUint32(4,true);
        if (type === 0x56503858) {
          const uint24 = i => d.getUint16(i,true) + 65536*d.getUint8(i+2);
          return [1+uint24(12),1+uint24(15)];
        }
        if (type === 0x5650384c && d.getUint8(8)===0x2f) {
          const bits=d.getUint32(9,true);
          return [1+(bits&16383),1+((bits>>>14)&16383)];
        }
        if (type === 0x56503820 && d.getUint8(11)===0x9d && d.getUint16(12)===0x012a) {
          return [d.getUint16(14,true)&16383,d.getUint16(16,true)&16383];
        }
        p+=8+length+(length%2);
      }
    }
    throw Error('Нужен корректный JPEG, PNG или WebP');
  }
  async function fingerprint(file) {
    const blockSize = 4*1024*1024;
    if (file.size<=blockSize) return fileHash(file);
    const chunks = [];
    for (let p=0; p<file.size; p+=blockSize) chunks.push(await fileHash(file.slice(p,p+blockSize)));
    return 'blocks:' + await fileHash(new Blob(chunks));
  }
  async function displayImage(file,w,h) {
    if (w<=4096) {
      const im=await decode(file);
      if (im.naturalWidth!==2*im.naturalHeight) throw Error('Проверьте ориентацию сферы в Insta360 Studio');
      return null;
    }
    const canvas = document.createElement('canvas');
    canvas.width=4096; canvas.height=2048;
    let im;
    try {
      if (typeof createImageBitmap === 'function') {
        try { im=await createImageBitmap(file,{resizeWidth:4096,resizeQuality:'high'}); } catch {}
      }
      if (!im) {
        if (w*h>32e6) throw Error('Устройство не поддерживает уменьшение этой сферы. Экспортируйте копию 4096 × 2048.');
        im=await decode(file);
      }
      if ((im.naturalWidth || im.width)!==2*(im.naturalHeight || im.height)) throw Error('Проверьте ориентацию сферы в Insta360 Studio');
      canvas.getContext('2d').drawImage(im,0,0,4096,2048);
      return await canvasBlob(canvas,'image/jpeg',.91);
    } finally { im?.close?.(); canvas.width=canvas.height=1; }
  }
  async function importFile(file, pid, order) {
    const [w,h] = await imageSize(file);
    if (!w || !h || w!==2*h) throw Error('Требуется полная сфера 2:1, получено ' + w + ' × ' + h);
    const hash = await fingerprint(file);
    if (await tourStore.findImport(pid,hash)) return 'Уже в проекте';
    const display = await displayImage(file,w,h);
    const exif = await readExif(file);
    const scene = {id:id(),projectId:pid,kind:'panorama',hash,caption:file.name.replace(/\.[^.]+$/,'') || file.name,
      originalName:file.name,width:w,height:h,bytes:file.size+(display?.size || 0),
      gps:exif.gps || null,coordinateSource:exif.gps ? 'exif' : 'unassigned',
      north:exif.heading?.source === 'EXIF истинный' ? exif.heading.value : 0,northSource:exif.heading?.source === 'EXIF истинный' ? exif.heading.source : '',view:{yaw:0,pitch:0,hfov:90},
      time:exif.time || new Date(order).toISOString(),importOrder:order,links:[],info:[]};
    try { await tourStore.insert(scene,{original:file,display}); }
    catch (e) { if (e.name === 'ConstraintError') return 'Уже в проекте'; throw e; }
    return exif.gps ? 'Сохранена с GPS из EXIF' : 'Сохранена без координат';
  }
  $('panoFiles').onchange = async e => {
    const files = Array.from(e.target.files), pid = active;
    if (!files.length || !project() || busy) return;
    busy = true; e.target.disabled = true; $('panoResults').replaceChildren();
    const first = Date.now(); let successes = 0, skipped = 0, failed = 0;
    try {
      for (const [i,file] of files.entries()) {
        $('panoImportStatus').textContent = 'Импорт ' + (i+1) + ' из ' + files.length;
        const line = document.createElement('div');
        try {
          const message = await importFile(file,pid,first+i);
          line.textContent = file.name + ' · ' + message;
          if (message === 'Уже в проекте') skipped++; else successes++;
        } catch (error) { failed++; line.textContent = file.name + ' · ' + errorText(error); }
        $('panoResults').append(line);
      }
    } finally {
      busy = false; $('panoFiles').value = ''; $('panoFiles').disabled = false;
      await library();
      $('panoImportStatus').textContent = 'Сохранено: ' + successes + ' · Повторы: ' + skipped + ' · Ошибки: ' + failed;
    }
  };
  function close() {
    revision++; ready = false; current = null;
    if (releaseViewer) releaseViewer();
    releaseViewer = null; viewer = null;
    $('panoView').replaceChildren();
  }
  function hotspot(item, kind, title, action) {
    return {type:'info',cssClass:kind,yaw:item.yaw,pitch:item.pitch,
      createTooltipFunc(el) {
        el.classList.add('pnlm-hotspot'); el.setAttribute('role','button'); el.tabIndex = 0;
        el.title = title; el.setAttribute('aria-label',title);
        el.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); action(); } };
      }, clickHandlerFunc:action};
  }
  function hotSpots() {
    const spots = [];
    for (const link of current.links) {
      const target = records.find(r => r.id === link.to);
      if (!target) continue;
      const leg = link.placement === 'bearing' && current.northSource ? geoLeg(current,target) : null;
      const position = leg && leg.distance > 0.1 ? {...link,yaw:signedYaw(leg.bearing-current.north)} : link;
      spots.push(hotspot(position,'geo-arrow','Перейти: ' + target.caption, () => openScene(target.id,preview,returnTo)));
    }
    for (const item of current.info) spots.push(hotspot(item,'geo-info',item.text,() => status(item.text)));
    return spots;
  }
  function fillEditor() {
    $('sceneTitle').textContent = current.caption;
    $('sceneMode').textContent = preview ? 'Локальный предпросмотр тура' : 'Редактор тура · ' + (current.northSource ? 'Север: ' + current.northSource : 'Север не задан');
    $('sceneEditor').hidden = preview;
    $('sceneFrame').classList.toggle('preview',preview);
    $('sceneName').value = current.caption;
    $('sceneLat').value = current.gps?.lat ?? ''; $('sceneLon').value = current.gps?.lon ?? '';
    const options = records.filter(r => r.id !== current.id).map(r => new Option(r.caption,r.id));
    $('targetScene').replaceChildren(...options);
    $('hotspotList').replaceChildren();
    const scene = current;
    for (const link of scene.links) {
      const target = records.find(s => s.id === link.to);
      if (!target) continue;
      $('hotspotList').append(row(target.caption,'Двусторонний переход',[button('Убрать связь',() =>
        update(() => tourStore.change(scene.projectId,[scene.id,target.id],(a,b) => {
          a.links = a.links.filter(l => l.to !== b.id); b.links = b.links.filter(l => l.to !== a.id);
        }),'Связь удалена.'))]));
    }
    for (const item of scene.info) $('hotspotList').append(row(item.text,'Метка',[button('Убрать',() =>
      update(() => tourStore.change(scene.projectId,[scene.id],a => { a.info = a.info.filter(x => x.id !== item.id); }),'Метка удалена.'))]));
  }
  function enableAim(enabled) {
    for (const key of ['saveNorth','saveView','placeInfo']) $(key).disabled = !enabled;
    $('placeLink').disabled = !enabled || !$('targetScene').options.length;
  }
  async function openScene(key, readOnly=false, back='panorama', position=null, message='') {
    if (screen !== 'scene') go('scene');
    if (screen !== 'scene') return;
    close(); const token = revision, pid = active;
    preview = readOnly; returnTo = back;
    $('sceneTitle').textContent = 'Панорама'; $('sceneMode').textContent = '';
    $('sceneEditor').hidden = true; enableAim(false); status('Загрузка панорамы…');
    try {
      const [scenes, blobs] = await Promise.all([tourStore.list(pid),tourStore.image(key)]);
      if (token !== revision || screen !== 'scene') return;
      records = ordered(scenes); current = records.find(s => s.id === key);
      if (!current || !blobs) throw Error('Панорама недоступна в этом проекте');
      fillEditor(); enableAim(false);
      objectURL = URL.createObjectURL(blobs.display || blobs.original);
      const host = document.createElement('div'); host.className = 'sphere-canvas';
      $('panoView').replaceChildren(host);
      const url = objectURL;
      const instance = pannellum.viewer(host,{type:'equirectangular',panorama:objectURL,autoLoad:true,
        escapeHTML:true,ignoreGPanoXMP:true,compass:!!current.northSource,northOffset:current.north,
        showFullscreenCtrl:false,keyboardZoom:true,mouseZoom:true,hotSpotDebug:false,
        minHfov:30,maxHfov:115,...(position || current.view),hotSpots:hotSpots(),
        strings:{loadingLabel:'Загрузка…',loadButtonLabel:'Открыть',webGLError:'Устройству требуется поддержка WebGL.'}});
      viewer = instance;
      let settled = false, disposed = false;
      const dispose = () => {
        if (disposed) return;
        disposed = true; instance.stopOrientation(); instance.destroy(); URL.revokeObjectURL(url);
      };
      releaseViewer = () => { if (settled) dispose(); else host.remove(); };
      instance.on('load',() => {
        settled = true;
        if (token !== revision) { dispose(); return; }
        ready = true; enableAim(!preview); status(message || (preview ? 'Поворачивайте сферу. Стрелки открывают соседние точки.' : 'Поворот пальцем, масштаб двумя пальцами или кнопками.'));
      });
      instance.on('error',() => { settled = true; if (token !== revision) { dispose(); return; } if (token === revision) { ready = false; enableAim(false); status('Не удалось показать сферу. Проверьте поддержку WebGL. Оригинал сохранён.'); } });
    } catch (e) { if (token === revision) { if (objectURL && !releaseViewer) URL.revokeObjectURL(objectURL); status(errorText(e)); } }
  }
  async function update(operation, message) {
    if (!isScene() || preview) return;
    const token = revision, key = current.id;
    const position = ready ? {...angles(),hfov:viewer.getHfov()} : null;
    try {
      await operation();
      if (token === revision) await openScene(key,false,returnTo,position,message);
    } catch (e) { if (token === revision) status(errorText(e)); }
  }
  function editOne(edit, msg) { return update(() => tourStore.change(active,[current.id],edit),msg); }
  $('saveScene').onclick = () => {
    const name = $('sceneName').value.trim(), lat = $('sceneLat').value.trim(), lon = $('sceneLon').value.trim();
    const gps = parsePair(lat,lon);
    if (!name || ((lat || lon) && !gps)) { status('Введите название и допустимые широту и долготу либо оставьте обе координаты пустыми.'); return; }
    editOne(s => {
      s.caption = name;
      if (s.gps?.lat !== gps?.lat || s.gps?.lon !== gps?.lon) {
        s.gps = gps; s.coordinateSource = gps ? 'manual' : 'unassigned';
      }
    },'Изменения сохранены.');
  };
  $('saveNorth').onclick = () => {
    if (!ready) return;
    const north = (360 - viewer.getYaw()) % 360;
    editOne(s => { s.north = north; s.northSource = 'вручную'; },'Север задан по центру кадра.');
  };
  $('saveView').onclick = () => {
    if (!ready) return;
    const view = {...angles(),hfov:viewer.getHfov()};
    editOne(s => { s.view = view; },'Начальный взгляд сохранён.');
  };
  $('placeLink').onclick = () => { if (ready && $('targetScene').value) update(() => linkScenes(active,current.id,$('targetScene').value,angles()),'Стрелка и обратный переход сохранены.'); };
  $('placeInfo').onclick = () => {
    const value = $('infoText').value.trim();
    if (!value) { status('Введите текст метки.'); return; }
    if (!ready) return;
    const item = {id:id(),text:value,...angles()};
    editOne(s => { s.info.push(item); },'Метка сохранена.');
  };
  $('editSceneOnMap').onclick = () => { if (current) { pendingPhotoId = current.id; go('map'); } };
  $('routeMode').onchange = suggestions;
  async function previewTour(back) {
    try {
      const pid = active, screenAtStart = screen;
      const scenes = ordered(await tourStore.list(pid));
      if (pid !== active || screenAtStart !== screen) return;
      if (scenes.length) openScene(scenes[0].id,true,back);
      else $('linksStatus').textContent = 'В проекте ещё нет панорам.';
    } catch (e) { (screen === 'links' ? $('linksStatus') : $('panoImportStatus')).textContent = errorText(e); }
  }
  $('tourPreview').onclick = () => previewTour('panorama');
  $('previewScene').onclick = () => {
    editingBeforePreview = {id:current.id,back:returnTo};
    openScene(current.id,true,'editor');
  };
  $('closeScene').onclick = () => {
    if (returnTo === 'editor' && editingBeforePreview) openScene(editingBeforePreview.id,false,editingBeforePreview.back);
    else if (returnTo === 'map-preview') openMapPreview();
    else go(returnTo);
  };
  function mapSelect(s, readOnly) {
    $('mapSceneActions').hidden = false;
    $('mapViewScene').onclick = () => openScene(s.id,readOnly,readOnly ? 'map-preview' : 'map');
    const b = $('mapConnectScene'); b.hidden = readOnly;
    b.textContent = mapSource && mapSource.id !== s.id ? 'Создать переход сюда' : mapSource ? 'Отменить выбор' : 'Связать с другой точкой';
    b.onclick = async () => {
      if (mapSource && mapSource.id !== s.id) {
        const a = mapSource;
        b.disabled = true;
        try { await linkScenes(s.projectId,a.id,s.id); resetMapLink(); $('mapLinkHint').hidden=false; $('mapLinkHint').textContent = a.caption + ' ↔ ' + s.caption + ' · Переходы сохранены.'; }
        catch (e) { $('mapLinkHint').textContent = errorText(e); }
        finally { b.disabled=false; mapSelect(s,readOnly); }
      } else {
        const selecting = !mapSource;
        resetMapLink();
        if (selecting) {
          mapSource = s; $('mapLinkHint').hidden=false;
          $('mapLinkHint').textContent = 'Откуда: ' + s.caption + '. Выберите вторую панораму на карте или в списке.';
        }
        mapSelect(s,readOnly);
      }
    };
  }
  function resetMapLink() { mapSource = null; $('mapLinkHint').hidden = true; }
  return {library,openScene,close,mapSelect,resetMapLink,previewTour,get busy(){return busy;}};
})();
