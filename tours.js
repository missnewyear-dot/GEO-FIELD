'use strict';

const tours = (() => {
  let records = [], routes = [], route, current, viewer, releaseViewer;
  let revision = 0, libraryRun = 0, ready = false, busy = false, lastProject, mapSource;
  let panel, preview = false, returnTo = 'panorama', raf = 0, placement;
  const preferred = new Map(), editor = $('sceneEditor'), scene = $('scene');
  const status = text => { $('sceneStatus').textContent = text; };
  const errorText = e => e.name === 'QuotaExceededError' ? 'На устройстве недостаточно места.' : e.message;
  const ordered = rows => rows.slice().sort((a,b) => a.time.localeCompare(b.time) || a.importOrder - b.importOrder || a.id.localeCompare(b.id));
  const angles = () => ({yaw:signedYaw(viewer.getYaw()),pitch:viewer.getPitch()});
  const position = () => ready && viewer ? {...angles(),hfov:viewer.getHfov()} : null;
  const isScene = () => current?.projectId === active && (panel ? screen === 'map' : screen === 'scene');
  window.addEventListener('tour-upgrade-blocked', () => {
    const message = 'Для обновления хранилища туров закройте другие вкладки GEO FIELD.';
    $('panoImportStatus').textContent = message; status(message);
  });
  const choiceKey = pid => 'geo-field:selected-tour:' + pid;
  function choose(pid,key) {
    preferred.set(pid,key);
    try { localStorage.setItem(choiceKey(pid),key); } catch {}
  }
  function selected(pid,rows,key) {
    let choice = key || preferred.get(pid);
    if (!choice) try { choice = localStorage.getItem(choiceKey(pid)); } catch {}
    return rows.find(t => t.id === choice) || rows.find(t => t.id === tourStore.defaultId(pid)) || rows[0];
  }
  function row(title, detail, actions) {
    const d = document.createElement('div'), label = document.createElement('span'), small = document.createElement('small');
    d.className = 'entry'; label.textContent = title; small.textContent = detail;
    label.append(small); d.append(label,...actions);
    return d;
  }
  function element(tag,className,text) {
    const el = document.createElement(tag); if (className) el.className = className; if (text) el.textContent = text; return el;
  }
  const routeBar = element('div','tour-library-bar');
  routeBar.innerHTML = '<label for="tourChoice">Виртуальный тур</label><select id="tourChoice"></select><form id="createTourForm"><input id="newTourName" required maxlength="100" aria-label="Название нового тура" placeholder="Название нового тура"><button>Создать тур</button></form>';
  $('tourProject').after(routeBar);
  const scope = element('div','tour-workspace');
  const toolbar = element('div','tour-toolbar');
  toolbar.innerHTML = '<label>Тур<select id="sceneTourChoice"></select></label><label>Панорама<select id="scenePointChoice"></select></label>';
  scope.append(toolbar,$('sceneMode'),$('sceneFrame'),$('sceneStatus'),editor);
  scene.append(scope);
  const membershipButton = button('Включить панораму в тур', () => changeMembership(current,true,true));
  const startButton = button('Начать тур здесь', () => editRoute((t,key) => { ensureNode(t,key); t.start = key; },'Стартовая панорама сохранена.'));
  toolbar.after(membershipButton,startButton);
  const coordinates = element('details'), coordLabel = element('summary',null,'Координаты вручную');
  const inputs = $('sceneLat').closest('.row');
  inputs.before(coordinates); coordinates.append(coordLabel,inputs);
  $('placeLink').textContent = 'Указать стрелку на сфере';
  $('placeInfo').textContent = 'Указать метку на сфере';
  editor.querySelector('p.sub').textContent = 'Для калибровки севера и начального взгляда наведите центр кадра. Для стрелки или метки выберите место на сфере.';
  const cancelPlace = button('Отменить размещение',() => { setPlacement(null); status('Размещение отменено.'); });
  cancelPlace.hidden = true; $('sceneStatus').after(cancelPlace);
  function options(el,rows,key) {
    el.replaceChildren(...rows.map(r => new Option(r.name || r.caption,r.id)));
    el.value = key || '';
  }
  function nodeFor(key) { return route?.nodes[key]; }
  function ensureNode(t,key) {
    if (!t.nodes[key]) throw Error('Включите панораму в этот тур.');
    return t.nodes[key];
  }
  function navigation(key,readOnly=false) {
    if (window.openTourWorkspace) return window.openTourWorkspace(key,{readOnly});
    return openScene(key,readOnly,screen === 'map' ? 'map' : 'panorama');
  }
  function follow(key) {
    if (panel) panel.onNavigate(key);
    else openScene(key,preview,returnTo);
  }
  async function changeMembership(s,include,inScene=false) {
    if (!s || !route || (inScene && preview)) return;
    if (!include && !confirm('Исключить панораму и её переходы из тура «' + route.name + '»? Оригинал останется в проекте.')) return;
    const run = () => tourStore.membership(s.projectId,route.id,s,include);
    if (inScene) return update(run,'Состав тура сохранён.');
    try { await run(); await library(); } catch (e) { $('panoImportStatus').textContent = errorText(e); }
  }
  async function library() {
    const token = ++libraryRun, pid = active;
    if (lastProject !== pid) {
      $('panoResults').replaceChildren(); $('panoImportStatus').textContent = ''; lastProject = pid;
    }
    $('tourProject').textContent = project()?.name || 'Выберите проект';
    $('tourTools').hidden = true; $('panoList').replaceChildren();
    try {
      const [scenes,available] = await Promise.all([tourStore.list(pid),tourStore.routes(pid)]);
      if (token !== libraryRun || screen !== 'panorama' || active !== pid) return;
      records = ordered(scenes); routes = available; route = selected(pid,routes);
      options($('tourChoice'),routes,route.id);
      for (const s of records) {
        const member = !!nodeFor(s.id);
        const detail = [member ? (s.id === route.start ? 'Старт тура' : 'В этом туре') : 'В архиве проекта',s.gps ? 'на карте' : 'без координат'].join(' · ');
        $('panoList').append(row(s.caption,detail,[
          button('Открыть',() => navigation(s.id)),
          button(member ? 'Исключить из тура' : 'Включить в тур',() => changeMembership(s,!member))
        ]));
      }
      if (!records.length) $('panoList').textContent = 'В проекте ещё нет панорам.';
      $('tourTools').hidden = !route.members.length;
      suggestions();
    } catch (e) { $('panoImportStatus').textContent = errorText(e); }
  }
  $('createTourForm').onsubmit = async e => {
    e.preventDefault(); const pid = active, name = $('newTourName').value.trim(), submit = e.target.querySelector('button');
    if (!name || !pid) return;
    submit.disabled = true;
    try {
      const created = await tourStore.createRoute(pid,name); choose(pid,created.id);
      $('newTourName').value = ''; await library();
    } catch (err) { $('panoImportStatus').textContent = errorText(err); }
    finally { submit.disabled = false; }
  };
  $('tourChoice').onchange = e => { choose(active,e.target.value); resetMapLink(); library(); };
  function suggestions() {
    const box = $('suggestions'); box.replaceChildren();
    const pairs = new Map(), byRoute = $('routeMode').value === 'route';
    const members = records.filter(s => nodeFor(s.id));
    function offer(a,b) {
      if (!b || nodeFor(a.id).links.some(link => link.to === b.id)) return;
      const key = [a.id,b.id].sort().join('|'); if (!pairs.has(key)) pairs.set(key,[a,b]);
    }
    members.forEach((s,i) => {
      if (byRoute) { offer(s,members[i+1]); return; }
      if (!s.gps) return;
      const candidates = members.filter(b => b !== s && b.gps).map(b => ({b,distance:geoLeg(s,b).distance}));
      candidates.sort((a,b) => a.distance-b.distance); offer(s,candidates[0]?.b);
    });
    for (const [a,b] of pairs.values()) {
      const leg = geoLeg(a,b), key = route.id;
      const accept = button('Связать',async () => {
        accept.disabled = true;
        try { await linkScenes(a.projectId,key,a.id,b.id); await library(); }
        catch (e) { $('panoImportStatus').textContent = errorText(e); accept.disabled = false; }
      });
      box.append(row(a.caption + ' ↔ ' + b.caption,leg ? Math.round(leg.distance) + ' м' : 'По порядку маршрута',[accept]));
    }
    if (!pairs.size) box.textContent = 'Предложений для выбранного тура нет.';
  }
  async function imageSize(file) {
    const bytes = async (p,n) => new DataView(await GF.wait(file.slice(p,p+n).arrayBuffer(),15000,'panorama-header'));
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
        try { im=await GF.wait(createImageBitmap(file,{resizeWidth:4096,resizeQuality:'high'}),25000,'panorama-bitmap',bitmap=>bitmap?.close()); } catch {}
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
  async function importFile(file, pid, order, routeId) {
    const [w,h] = await imageSize(file);
    if (!w || !h || w!==2*h) throw Error('Требуется полная сфера 2:1, получено ' + w + ' × ' + h);
    const hash = await fingerprint(file);
    if (await tourStore.findImport(pid,hash)) return 'Уже в проекте';
    const display = await displayImage(file,w,h);
    const exif = await readExif(file);
    const scene = {id:id(),projectId:pid,kind:'panorama',hash,caption:file.name.replace(/\.[^.]+$/,'') || file.name,
      originalName:file.name,width:w,height:h,bytes:file.size+(display?.size || 0),
      gps:exif.gps || null,originalGps:exif.gps || null,coordinateSource:exif.gps ? 'exif' : 'unassigned',
      north:exif.heading?.source === 'EXIF истинный' ? exif.heading.value : 0,northSource:exif.heading?.source === 'EXIF истинный' ? exif.heading.source : '',view:{yaw:0,pitch:0,hfov:90},
      time:exif.time || new Date(order).toISOString(),importOrder:order,links:[],info:[]};
    try { await tourStore.insert(scene,{original:file,display},routeId); }
    catch (e) { if (e.name === 'ConstraintError') return 'Уже в проекте'; throw e; }
    return exif.gps ? 'Сохранена с координатами' : 'Сохранена без координат';
  }
  $('panoFiles').onchange = async e => {
    const files = Array.from(e.target.files), pid = active;
    if (!files.length || !project() || busy) return;
    busy = true; e.target.disabled = true; $('panoResults').replaceChildren();
    const first = Date.now(),epoch=GF.epoch; let successes = 0, skipped = 0, failed = 0;
    try {
      const importRoute = selected(pid,await tourStore.routes(pid)).id;
      for (const [i,file] of files.entries()) {
         if(epoch!==GF.epoch)break;
        $('panoImportStatus').textContent = 'Импорт ' + (i+1) + ' из ' + files.length;
        const line = document.createElement('div');
        try {
          const message = await importFile(file,pid,first+i,importRoute);
          line.textContent = file.name + ' · ' + message;
          if (message === 'Уже в проекте') skipped++; else successes++;
        } catch (error) { failed++; line.textContent = file.name + ' · ' + errorText(error); }
        $('panoResults').append(line);
      }
    } catch (error) { failed += files.length - successes - skipped - failed; $('panoResults').append(errorText(error)); }
    finally {
      busy = false; $('panoFiles').value = ''; $('panoFiles').disabled = false;
      await library();
      $('panoImportStatus').textContent = 'Сохранено: ' + successes + ' · Повторы: ' + skipped + ' · Ошибки: ' + failed+(epoch!==GF.epoch?' · Очередь остановлена.':'');
    }
  };
  function setPlacement(value) {
    placement = value; cancelPlace.hidden = !value;
    $('sceneFrame').classList.toggle('placing',!!value);
    if (value) status('Нажмите на нужное место внутри сферы. Сферу можно повернуть перед выбором.');
  }
  function close() {
    revision++; ready = false; current = null; setPlacement(null);
    cancelAnimationFrame(raf); panel?.onView?.(null);
    if(releaseViewer){try{releaseViewer()}catch(e){GF.log('viewer-release-error',e)}}
    releaseViewer = viewer = null;
    $('panoView').replaceChildren();
  }
  function workspaceState() {
    return current && route ? {tourId:route.id,position:position()} : null;
  }
  function unmountMap() {
    if (!panel) return;
    close(); scene.append(scope); panel = null;
  }
  function mountMap(host,key,opts={}) {
    unmountMap();
    panel = {...opts,host}; host.append(scope);
    return render(key,!!opts.readOnly,opts.state?.position,'',opts.state?.tourId);
  }
  function resize() { if (viewer && ready) viewer.resize(); }
  function openScene(key,readOnly=false,back='panorama',position=null) {
    unmountMap(); if (screen !== 'scene') go('scene');
    if (screen !== 'scene') return;
    returnTo = back;
    return render(key,readOnly,position);
  }
  function editRoute(edit,msg) {
    const key = current?.id;
    return update(() => tourStore.routeWrite(active,route.id,t => edit(t,key)),msg);
  }
  function placeAt(point,key=placement) {
    if (!ready || !key || preview) return;
    setPlacement(null);
    if (key.type === 'arrow') {
      return update(() => linkScenes(active,route.id,current.id,key.to,point),'Положение стрелки сохранено.');
    }
    const label = key.text;
    return editRoute((t,sceneId) => {
      const items = ensureNode(t,sceneId).info, item = items.find(v => v.id === key.id);
      if (item) Object.assign(item,point);
      else if (label) items.push({id:key.id,text:label,...point});
      else throw Error('Метка уже удалена.');
    },'Положение метки сохранено.');
  }
  function hotspot(item,kind,label,action,key) {
    return {type:'info',cssClass:kind,yaw:item.yaw,pitch:item.pitch,
      createTooltipFunc(el) {
        el.classList.add('pnlm-hotspot'); el.setAttribute('role','button'); el.tabIndex = 0;
        el.title = label; el.setAttribute('aria-label',label);
        const tag = element('span','tour-pin-label',label); el.append(tag);
        el.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); action(); } };
        if (preview) { el.onclick = action; return; }
        let start = null, dragged = false;
        el.onpointerdown = e => {
          if (e.button !== 0 || placement) return;
          start = {x:e.clientX,y:e.clientY}; dragged = false;
          el.setPointerCapture(e.pointerId);
        };
        el.onpointermove = e => {
          if (!start) return;
          if (Math.hypot(e.clientX-start.x,e.clientY-start.y)>6) {
            dragged = true; el.classList.add('dragging');
            el.style.translate = (e.clientX-start.x) + 'px ' + (e.clientY-start.y) + 'px';
          }
        };
        el.onpointerup = e => {
          if (!start) return;
          start = null; el.classList.remove('dragging'); el.style.translate = '';
          if (dragged) {
            const [pitch,yaw] = viewer.mouseEventToCoords(e); placeAt({yaw,pitch},key);
          }
        };
        el.onpointercancel = () => { start = null; dragged = false; el.style.translate = ''; el.classList.remove('dragging'); };
        el.onclick = e => { if (!dragged && !placement) action(); else e.preventDefault(); dragged = false; };
      }};
  }
  function hotSpots(node) {
    if (!node) return [];
    const spots = [];
    for (const link of node.links) {
      const target = records.find(r => r.id === link.to && nodeFor(r.id));
      if (!target) continue;
      const pos = arrowPosition(link,{...current,view:node.view},target);
      spots.push(hotspot(pos,'geo-arrow',target.caption,() => follow(target.id),{type:'arrow',to:target.id}));
    }
    for (const item of node.info) spots.push(hotspot(item,'geo-info',item.text,() => status(item.text),{type:'info',id:item.id}));
    return spots;
  }
  function fillEditor() {
    const node = nodeFor(current.id), s = current;
    $('sceneTitle').textContent = s.caption;
    $('sceneMode').textContent = [preview ? 'Просмотр' : 'Редактирование',route.name,s.caption,s.northSource ? 'Север задан' : 'Север не задан'].join(' · ');
    options($('sceneTourChoice'),routes,route.id);
    options($('scenePointChoice'),records.filter(r => nodeFor(r.id) || r.id === s.id),s.id);
    $('sceneTourChoice').disabled = preview;
    membershipButton.hidden = preview || !!node;
    startButton.hidden = preview || !node;
    startButton.disabled = route.start === s.id;
    startButton.textContent = route.start === s.id ? 'Стартовая панорама' : 'Начать тур здесь';
    editor.hidden = preview; $('sceneFrame').classList.toggle('preview',preview);
    $('sceneName').value = s.caption; $('sceneLat').value = s.gps?.lat ?? ''; $('sceneLon').value = s.gps?.lon ?? '';
    $('editSceneOnMap').hidden = !!panel;
    $('targetScene').replaceChildren(...records.filter(r => r.id !== s.id && nodeFor(r.id)).map(r => new Option(r.caption,r.id)));
    $('hotspotList').replaceChildren();
    for (const link of node?.links || []) {
      const target = records.find(r => r.id === link.to);
      if (!target) continue;
      const move = button('Переместить',() => setPlacement({type:'arrow',to:target.id}));
      const remove = button('Убрать связь',() => editRoute(t => {
        const a = ensureNode(t,s.id), b = ensureNode(t,target.id);
        a.links = a.links.filter(l => l.to !== target.id); b.links = b.links.filter(l => l.to !== s.id);
      },'Связь удалена в обе стороны.'));
      const actions = [move,remove];
      const alternatives = records.filter(r => nodeFor(r.id) && r.id !== s.id && !node.links.some(l => l.to === r.id));
      if (alternatives.length) {
        const change = document.createElement('select');
        change.setAttribute('aria-label','Изменить назначение стрелки в ' + target.caption);
        change.add(new Option('Сменить назначение…',''));
        for (const other of alternatives) change.add(new Option(other.caption,other.id));
        change.onchange = () => {
          const next = change.value; if (!next) return;
          editRoute(t => {
            const source = ensureNode(t,s.id), previous = ensureNode(t,target.id), destination = ensureNode(t,next);
            const edge = source.links.find(l => l.to === target.id);
            if (!edge || source.links.some(l => l.to === next)) throw Error('Связь уже изменилась.');
            edge.to = next;
            previous.links = previous.links.filter(l => l.to !== s.id);
            if (!destination.links.some(l => l.to === s.id)) destination.links.push({to:s.id,placement:'bearing',yaw:0,pitch:0});
          },'Назначение стрелки и обратная связь обновлены.');
        };
        actions.push(change);
      }
      $('hotspotList').append(row(target.caption,'Двусторонний переход',actions));
    }
    for (const item of node?.info || []) {
      const edit = button('Изменить текст',() => {
        const val = prompt('Текст метки',item.text)?.trim(); if (!val) return;
        editRoute(t => {
          const pin = ensureNode(t,s.id).info.find(p => p.id === item.id);
          if (!pin) throw Error('Метка уже удалена.');
          pin.text = val.slice(0,300);
        },'Текст метки сохранён.');
      });
      const move = button('Переместить',() => setPlacement({type:'info',id:item.id}));
      const remove = button('Убрать',() => editRoute(t => { const n = ensureNode(t,s.id); n.info = n.info.filter(p => p.id !== item.id); },'Метка удалена.'));
      $('hotspotList').append(row(item.text,'Метка',[edit,move,remove]));
    }
  }
  function enableAim(enabled) {
    $('saveNorth').disabled = !enabled;
    for (const k of ['placeInfo','saveView']) $(k).disabled = !enabled || !nodeFor(current?.id);
    $('placeLink').disabled = !enabled || !nodeFor(current?.id) || !$('targetScene').options.length;
  }
  function trackBearing(token) {
    if (token !== revision || !panel?.onView || !ready) return;
    const calibrated = !!current.northSource && !/магнит|неизвест/.test(current.northSource);
    let lastYaw, lastFov;
    const draw = () => {
      if (token !== revision||!viewer||document.hidden){if(token===revision&&viewer)raf=requestAnimationFrame(draw);return;}
      const yaw = viewer.getYaw(), hfov = viewer.getHfov();
      if (lastYaw !== yaw || lastFov !== hfov) {
        lastYaw = yaw; lastFov = hfov;
        panel.onView({id:current.id,gps:current.gps,bearing:(360+signedYaw(yaw+current.north))%360,hfov,calibrated});
      }
      raf = requestAnimationFrame(draw);
    };
    draw();
  }
  function listenForPlacement(host,instance) {
    let start;
    host.addEventListener('pointerdown',e => {
      if (!placement || e.button !== 0 || !e.isPrimary || e.target.closest('.pnlm-controls')) { start = null; return; }
      start = {x:e.clientX,y:e.clientY,id:e.pointerId};
    },true);
    host.addEventListener('pointerup',e => {
      if (start?.id !== e.pointerId || !placement) return;
      const tap = Math.hypot(e.clientX-start.x,e.clientY-start.y)<8; start = null;
      if (!tap) return;
      const [pitch,yaw] = instance.mouseEventToCoords(e);
      e.stopPropagation();
      // A synthesized click on an existing marker must not navigate after placement.
      host.addEventListener('click',event => event.stopPropagation(),{capture:true,once:true});
      placeAt({yaw,pitch});
    },true);
    host.addEventListener('pointercancel',() => { start = null; });
  }
  async function render(key,readOnly,view=null,message='',tourId=null) {
    close(); const token = revision, pid = active;
    preview = readOnly;
    $('sceneTitle').textContent = 'Панорама'; $('sceneMode').textContent = '';
    editor.hidden = startButton.hidden = membershipButton.hidden = true;
    enableAim(false); status('Загрузка панорамы…');
    let url;
    try {
      const [scenes,available,blobs] = await Promise.all([tourStore.list(pid),tourStore.routes(pid),tourStore.image(key)]);
      if (token !== revision || pid !== active) return;
      records = ordered(scenes); routes = available; route = selected(pid,routes,tourId);
      if (tourId) choose(pid,route.id);
      current = records.find(s => s.id === key);
      if (!current || !blobs) throw Error('Панорама недоступна в этом проекте');
      fillEditor(); enableAim(false);
      const node = nodeFor(key), host = element('div','sphere-canvas');
      $('panoView').replaceChildren(host); url = URL.createObjectURL(blobs.display || blobs.original);
      const instance = pannellum.viewer(host,{type:'equirectangular',panorama:url,autoLoad:true,
        escapeHTML:true,ignoreGPanoXMP:true,compass:!!current.northSource,northOffset:current.north,
        showFullscreenCtrl:false,keyboardZoom:true,mouseZoom:true,minHfov:30,maxHfov:115,
        ...(view || node?.view || current.view),hotSpots:hotSpots(node),
        strings:{loadingLabel:'Загрузка…',loadButtonLabel:'Открыть',webGLError:'Устройству требуется поддержка WebGL.'}});
      viewer = instance; listenForPlacement(host,instance);
      let disposed = false,loadTimer;
      const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => { if (ready && token === revision) instance.resize(); }) : null;
      observer?.observe(host);
      const dispose = () => {
        if (disposed) return;
        disposed=true;clearTimeout(loadTimer);observer?.disconnect();try{instance.stopOrientation();}catch{}try{instance.destroy();}finally{URL.revokeObjectURL(url);}
      };
      releaseViewer=dispose;
      loadTimer=setTimeout(()=>{if(token===revision&&!disposed){GF.log('panorama-timeout');dispose();viewer=null;ready=false;enableAim(false);status('Панорама не загрузилась. Выберите её снова.');}},30000);
      instance.on('load',() => {
        clearTimeout(loadTimer); if (token !== revision||disposed) { dispose(); return; }
        ready = true; enableAim(!preview); trackBearing(token);
        status(message || (preview ? 'Нажимайте на стрелки для перехода.' : 'Стрелки и метки можно перемещать прямо на сфере.'));
      });
      instance.on('error',() => {
        clearTimeout(loadTimer); if (token !== revision||disposed) { dispose(); return; }
        ready = false; enableAim(false); status('Не удалось показать сферу. Проверьте поддержку WebGL. Оригинал сохранён.');
      });
    } catch (e) { if (token === revision) { if (url && !releaseViewer) URL.revokeObjectURL(url); status(errorText(e)); } }
  }
  async function update(operation,message) {
    if (!isScene() || preview) return;
    const token = revision, key = current.id, tourId = route.id, view = position();
    try { await operation(); if (token === revision) await render(key,false,view,message,tourId); }
    catch (e) { if (token === revision) status(errorText(e)); }
  }
  function editSource(edit,msg,recoverGPS=false) {
    return update(async () => {
      const scene=current;
      const originalGps=recoverGPS ? await originalSceneGps(scene) : null;
      const [record]=await tourStore.change(scene.projectId,[scene.id],s=>edit(s,originalGps));
      window.dispatchEvent(new CustomEvent('geo-scene-updated',{detail:record}));
    },msg);
  }
  $('saveScene').onclick = () => {
    const name = $('sceneName').value.trim(), lat = $('sceneLat').value.trim(), lon = $('sceneLon').value.trim();
    const gps = parsePair(lat,lon);
    if (!name || ((lat || lon) && !gps)) { status('Введите название и допустимые координаты или оставьте обе координаты пустыми.'); return; }
    editSource((s,originalGps) => {
      s.caption = name;
      if (s.gps?.lat !== gps?.lat || s.gps?.lon !== gps?.lon) {
        if (!Object.hasOwn(s,'originalGps')) s.originalGps=originalGps;
        s.gps = gps; s.coordinateSource = gps ? 'manual' : 'unassigned';
      }
    },'Изменения сохранены.',true);
  };
  $('saveNorth').onclick = () => {
    if (!ready) return; const north = (360-viewer.getYaw())%360;
    editSource(s => { s.north = north; s.northSource = 'вручную'; },'Север задан по центру кадра.');
  };
  $('saveView').onclick = () => {
    const view = position(); if (view) editRoute((t,key) => { ensureNode(t,key).view = view; },'Начальный взгляд сохранён для этого тура.');
  };
  $('placeLink').onclick = () => { if (ready && $('targetScene').value) setPlacement({type:'arrow',to:$('targetScene').value}); };
  $('placeInfo').onclick = () => {
    const text = $('infoText').value.trim();
    if (!text) { status('Введите текст метки.'); return; }
    if (ready) setPlacement({type:'info',id:id(),text});
  };
  $('sceneTourChoice').onchange = e => {
    const tourId = e.target.value;
    if (!current || preview) return;
    choose(active,tourId); resetMapLink(); render(current.id,false,position(),'',tourId);
  };
  $('scenePointChoice').onchange = e => { if (e.target.value) follow(e.target.value); };
  $('editSceneOnMap').onclick = () => { if (current) { pendingPhotoId = current.id; go('map'); } };
  $('routeMode').onchange = suggestions;
  async function previewTour(back) {
    try {
      const pid = active, dest = screen;
      const available = await tourStore.routes(pid), chosen = selected(pid,available);
      if (pid !== active || dest !== screen) return;
      if (chosen.start) navigation(chosen.start,true);
      else (back === 'links' ? $('linksStatus') : $('panoImportStatus')).textContent = 'Добавьте панораму в выбранный тур.';
    } catch (e) { (screen === 'links' ? $('linksStatus') : $('panoImportStatus')).textContent = errorText(e); }
  }
  $('tourPreview').onclick = () => previewTour('panorama');
  $('previewScene').onclick = () => { if (current) navigation(current.id,true); };
  $('closeScene').onclick = () => go(returnTo);
  function mapSelect(s,readOnly) {
    $('mapSceneActions').hidden = false;
    $('mapViewScene').hidden = true;
    const b = $('mapConnectScene'); b.hidden = readOnly;
    b.textContent = mapSource && mapSource.id !== s.id ? 'Создать переход сюда' : mapSource ? 'Отменить выбор' : 'Связать с другой точкой';
    b.onclick = async () => {
      if (readOnly) return;
      const projectId = s.projectId;
      if (mapSource && mapSource.id !== s.id) {
        const a = mapSource; b.disabled = true;
        try {
          await linkScenes(projectId,a.tourId,a.id,s.id);
          resetMapLink(); $('mapLinkHint').hidden=false; $('mapLinkHint').textContent = a.caption + ' ↔ ' + s.caption + ' · Переходы сохранены.';
          if (current?.id === s.id && route.id === a.tourId) await render(s.id,false,position(),'',a.tourId);
        } catch (e) { $('mapLinkHint').hidden = false; $('mapLinkHint').textContent = errorText(e); }
        finally { b.disabled = false; if (screen === 'map' && current?.id === s.id) mapSelect(s,readOnly); }
      } else {
        const selecting = !mapSource; resetMapLink();
        if (selecting) {
          try {
            const available = await tourStore.routes(projectId);
            const chosen = selected(projectId,available,route?.projectId === projectId ? route.id : null);
            if (!chosen.nodes[s.id]) throw Error('Сначала включите панораму в выбранный тур.');
            mapSource = {id:s.id,caption:s.caption,tourId:chosen.id};
            $('mapLinkHint').hidden=false; $('mapLinkHint').textContent = 'Тур «' + chosen.name + '». Выберите вторую панораму на карте.';
          } catch (e) { $('mapLinkHint').hidden = false; $('mapLinkHint').textContent = errorText(e); }
        }
        if (screen === 'map' && current?.id === s.id) mapSelect(s,readOnly);
      }
    };
  }
  function resetMapLink() { mapSource = null; $('mapLinkHint').hidden = true; }
  return {library,openScene,close,mapSelect,mountMap,unmountMap,resize,workspaceState,resetMapLink,previewTour,get busy(){return busy;}};
})();
