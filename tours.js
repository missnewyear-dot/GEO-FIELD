'use strict';

const tours = (() => {
  let records = [], routes = [], route, current, viewer, releaseViewer;
  let revision = 0, libraryRun = 0, ready = false, busy = false, lastProject, mapSource;
  let panel, preview = false, returnTo = 'panorama', raf = 0, placement;
  let sceneSaving=false, navTarget=null, navThumbRun=0;
  let candidateRun=0,candidatePage=0,thumbJobs=[],thumbBusy=false;
  const thumbCache=new Map();
  let preferredTour = null;
  const owner=()=>route?.projectId||'';
  const editor = $('sceneEditor'), scene = $('scene');
  const status = text => { $('sceneStatus').textContent = text; };
  const errorText = e => e.name === 'QuotaExceededError' ? 'На устройстве недостаточно места.' : e.message;
  const ordered = rows => rows.slice().sort((a,b) => a.time.localeCompare(b.time) || a.importOrder - b.importOrder || a.id.localeCompare(b.id));
  const angles = () => ({yaw:signedYaw(viewer.getYaw()),pitch:viewer.getPitch()});
  const position = () => ready && viewer ? {...angles(),hfov:viewer.getHfov()} : null;
  const isScene = () => current?.projectId === owner() && (panel ? screen === 'map' : screen === 'scene');
  window.addEventListener('tour-upgrade-blocked', () => {
    const message = 'Для обновления хранилища туров закройте другие вкладки GEO FIELD.';
    $('panoImportStatus').textContent = message; status(message);
  });
  const choiceKey='geo-field:selected-tour:global';
  function choose(pid,key){
    if(!key)return;preferredTour=key;
    try{localStorage.setItem(choiceKey,key)}catch{}
  }
  function selected(pid,rows,key){
    let choice=key||preferredTour;
    if(!choice)try{choice=localStorage.getItem(choiceKey)||localStorage.getItem('geo-field:selected-tour:'+active)}catch{}
    return rows.find(t=>t.id===choice)||rows[0];
  }
  function scopeRoutes(pid,rows,scenes){
    const ids=new Set(scenes.filter(s=>s.projectId===pid).map(s=>s.id));
    return rows.filter(t=>t.projectId===pid).map(t=>{
      const members=[...new Set((t.members||[]).filter(key=>ids.has(key)&&Object.hasOwn(t.nodes||{},key)))];
      const valid=new Set(members),nodes=Object.create(null);
      for(const key of members){const node=t.nodes[key];nodes[key]={...node,links:(node.links||[]).filter(l=>valid.has(l.to)),info:node.info||[]};}
      const detached=[...new Set((Array.isArray(t.detached)?t.detached:[]).filter(k=>ids.has(k)&&!valid.has(k)))];
      return {...t,members,nodes,detached,start:valid.has(t.start)?t.start:(members[0]||null)};
    });
  }
  function scopeRecords(t,scenes){const keys=new Set([...t.members,...(t.detached||[])]);return scenes.filter(s=>s.projectId===t.projectId&&keys.has(s.id));}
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
  $('tourProject').after(routeBar);routeBar.after($('tourTools'));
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
  $('placeLink').textContent = 'Посмотреть цель и поставить стрелку';
  $('placeInfo').textContent = 'Указать метку на сфере';
  editor.querySelector('p.sub').textContent = 'Для калибровки севера и начального взгляда наведите центр кадра. Для стрелки или метки выберите место на сфере.';
  const cancelPlace = button('Отменить размещение',() => { setPlacement(null); cancelNavigation(); status('Размещение отменено.'); });
  cancelPlace.id='tourCancelPlacement';cancelPlace.hidden = true; $('sceneStatus').after(cancelPlace);
  // The navigation overlay stays with the sphere, even when the editor is docked.
  const navBox=element('div','tour-nav-box');navBox.id='tourNavBox';navBox.hidden=true;
  const navToggle=button('Переходы',()=>{navBody.hidden=!navBody.hidden;navToggle.setAttribute('aria-expanded',String(!navBody.hidden));if(navBody.hidden)cancelNavigation();else refreshNav();});
  const addTransition=button('+ Добавить переход',()=>{if(preview||!ready||sceneSaving||!current)return;cancelNavigation();navBody.hidden=false;navToggle.setAttribute('aria-expanded','true');if(panel)beginMapPick();else refreshNav();});
  addTransition.id='tourAddTransition';addTransition.classList.add('tour-primary');addTransition.hidden=true;
  const cancelNav=button('Отмена',()=>{cancelNavigation();navBody.hidden=true;navToggle.setAttribute('aria-expanded','false');refreshNav();});cancelNav.id='tourCancelNav';
  function cancelNavigation(){resetMapLink();navTarget=null;clearThumb();clearCandidates(true);}
  navToggle.id='tourNavToggle';navToggle.setAttribute('aria-expanded','false');
  const navBody=element('div','tour-nav-body');navBody.id='tourNavBody';navBody.hidden=true;
  const navLinks=element('div','tour-nav-links'),navEdit=element('div','tour-nav-edit'),navCandidates=element('div','tour-nav-candidates'),navPreview=element('div','tour-nav-preview');
  const pickButton=button('Выбрать на карте',()=>beginMapPick());
  const navHint=element('p','sub');navHint.setAttribute('role','status');
  const navPages=element('div','tour-nav-pages');
  navEdit.append(pickButton,navHint,navCandidates,navPages,navPreview);navEdit.append(cancelNav);navBody.append(navEdit,navLinks);navBox.append(addTransition,navToggle,navBody);$('sceneFrame').append(navBox);
  function clearThumb(){navThumbRun++;navPreview.replaceChildren();}
  function clearCandidates(reset=false){
    candidateRun++;thumbJobs=thumbJobs.filter(job=>job.priority&&job.valid());navCandidates.replaceChildren();navPages.replaceChildren();
    if(reset){candidatePage=0;thumbCache.clear();}
  }
  function resetNav(){navTarget=null;clearThumb();clearCandidates(true);navLinks.replaceChildren();navHint.textContent='';navBody.hidden=true;navBox.hidden=true;navToggle.setAttribute('aria-expanded','false');}
  // One decode at a time, and only while the same tour/scene still owns the job.
  // Cache only small derivatives; never keep full panorama blobs or object URLs.
  async function thumbnail(blob){
    let bitmap, url, img;
    try{
      if(typeof createImageBitmap==='function'){
        try{bitmap=await createImageBitmap(blob,{resizeWidth:288,resizeHeight:144,resizeQuality:'medium'});}catch{}
      }
      if(!bitmap){
        url=URL.createObjectURL(blob);img=new Image();img.src=url;
        await img.decode();bitmap=img;
      }
      const c=document.createElement('canvas');c.width=288;c.height=144;
      const ctx=c.getContext('2d');if(!ctx)throw Error('Canvas unavailable');
      ctx.drawImage(bitmap,0,0,288,144);
      return c.toDataURL('image/jpeg',.72);
    }finally{if(bitmap&&bitmap!==img)bitmap.close?.();if(url)URL.revokeObjectURL(url);if(img)img.removeAttribute('src');}
  }
  async function pumpThumbs(){
    if(thumbBusy)return;thumbBusy=true;
    try{while(thumbJobs.length){
      const job=thumbJobs.shift();if(!job.valid())continue;
      try{
        let data=thumbCache.get(job.key);
        if(!data){
          const blobs=await tourStore.image(job.id);if(!job.valid())continue;
          const preferred=blobs?.display||blobs?.original;if(!preferred)throw Error('No image');
          try{data=await thumbnail(preferred);}catch(e){if(!job.valid()||!blobs.original||blobs.original===preferred)throw e;data=await thumbnail(blobs.original);}
          if(!job.valid())continue;
          thumbCache.set(job.key,data);if(thumbCache.size>16)thumbCache.delete(thumbCache.keys().next().value);
        }
        if(job.valid()){job.img.src=data;job.img.hidden=false;job.msg.hidden=true;}
      }catch{if(job.valid())job.msg.textContent='Нет фото';}
    }}finally{thumbBusy=false;}
  }
  function queueThumb(s,img,msg,valid,priority=false){
    const job={id:s.id,key:JSON.stringify([owner(),route.id,s.id]),img,msg,valid,priority};
    if(priority)thumbJobs.unshift(job);else thumbJobs.push(job);
    void pumpThumbs();
  }
  function distanceTo(s){const leg=current&&geoLeg(current,s);return leg&&Number.isFinite(leg.distance)?leg.distance:Infinity;}
  function distanceLabel(s){const d=distanceTo(s);return Number.isFinite(d)?(d<10?d.toFixed(1):Math.round(d))+' м':'Без координат';}
  function nearby(){return records.filter(s=>current&&s.id!==current.id&&nodeFor(s.id)).sort((a,b)=>{const x=distanceTo(a),y=distanceTo(b);return x===y?String(a.caption).localeCompare(String(b.caption),'ru'):x-y;});}
  function refreshNav(){
    if(!current||!nodeFor(current.id)){navBox.hidden=true;return;}
    navBox.hidden=false;const links=nodeFor(current.id).links||[];navToggle.textContent='Переходы · '+links.length;addTransition.hidden=preview;addTransition.disabled=!ready||sceneSaving||nearby().length===0;
    navLinks.replaceChildren(element('strong',null,'Готовые переходы'));
    for(const l of links){const s=records.find(r=>r.id===l.to&&nodeFor(r.id));if(!s)continue;
      const line=element('div','tour-nav-line');const open=button(s.caption+' · '+distanceLabel(s),()=>follow(s.id));open.disabled=!ready||sceneSaving;
      const aim=button('↗',()=>{if(!ready||!viewer)return;const p=arrowPosition(l,{...current,view:nodeFor(current.id).view},s);viewer.lookAt(Number.isFinite(p.pitch)?p.pitch:0,Number.isFinite(p.yaw)?p.yaw:0,viewer.getHfov(),400);navBody.hidden=true;cancelNavigation();navToggle.setAttribute('aria-expanded','false');});aim.setAttribute('aria-label','Показать стрелку к '+s.caption);aim.disabled=!ready;
      line.append(open,aim);navLinks.append(line);
    }
    if(!links.length)navLinks.append(element('p','sub','Переходы ещё не созданы.'));
    navEdit.hidden=preview;pickButton.hidden=!panel;pickButton.disabled=!ready||sceneSaving;
    if(preview)return;
    const picking=!!mapSource;pickButton.textContent=picking?'Отменить выбор на карте':'Выбрать на карте';
    navHint.textContent=picking?'Шаг 1 / 2 · Выберите точку на карте или в списке. Исходная панорама останется открытой.':navTarget?'Шаг 2 / 2 · Проверьте цель и поставьте стрелку.':'Выберите одну из ближайших панорам';
    clearCandidates();
    if(navBody.hidden||!ready||sceneSaving)return;
    const rows=nearby(),pages=Math.ceil(rows.length/5);
    candidatePage=Math.min(candidatePage,Math.max(0,pages-1));
    const token=revision,run=candidateRun,rid=route.id,pid=owner(),source=current.id;
    const valid=()=>token===revision&&run===candidateRun&&route?.id===rid&&owner()===pid&&current?.id===source&&!navBody.hidden&&!preview;
    for(const s of rows.slice(candidatePage*5,candidatePage*5+5)){
      const linked=links.some(l=>l.to===s.id),label=s.caption+' · '+distanceLabel(s)+(linked?' · есть связь':'');
      const b=button('',()=>{if(!valid())return;resetMapLink();selectNavTarget(s.id);});
      b.classList.add('tour-candidate');b.setAttribute('aria-label',label);
      const frame=element('span','tour-candidate-frame'),img=element('img','tour-candidate-img'),msg=element('span','tour-thumb-placeholder','…');
      img.alt='';img.hidden=true;frame.append(img,msg);b.append(frame,element('span','tour-candidate-label',label));
      b.setAttribute('aria-pressed',String(navTarget===s.id));navCandidates.append(b);
      queueThumb(s,img,msg,()=>valid()&&b.isConnected);
    }
    if(!rows.length)navCandidates.append(element('p','sub','В туре нет других панорам.'));
    if(pages>1){
      const back=button('‹',()=>{candidatePage--;refreshNav();});back.disabled=candidatePage===0;back.setAttribute('aria-label','Предыдущие панорамы');
      const next=button('Другие ›',()=>{candidatePage++;refreshNav();});next.disabled=candidatePage>=pages-1;next.setAttribute('aria-label','Другие панорамы');
      navPages.append(back,element('span',null,(candidatePage+1)+' / '+pages),next);
    }
  }
  async function selectNavTarget(key){
    if(preview||!ready||!current||sceneSaving||key===current.id||!nodeFor(key))return;
    resetMapLink();
    const target=records.find(s=>s.id===key&&s.projectId===owner());if(!target)return;
    clearThumb();navTarget=key;const token=revision,thumb=navThumbRun;
    $('targetScene').value=key;navBox.hidden=false;navBody.hidden=false;navToggle.setAttribute('aria-expanded','true');refreshNav();
    const title=element('strong',null,target.caption+' · '+distanceLabel(target));
    const img=element('img','tour-target-image');img.alt='Миниатюра '+target.caption;img.hidden=true;
    const msg=element('p','sub','Загрузка миниатюры…');
    const create=button('Указать стрелку на сфере',()=>{if(!ready||sceneSaving||revision!==token||!nodeFor(key))return;navBody.hidden=true;clearCandidates(true);clearThumb();navToggle.setAttribute('aria-expanded','false');setPlacement({type:'arrow',to:key});});
    create.disabled=!ready||sceneSaving;
    navPreview.append(title,img,msg,create);
    const rid=route.id,pid=owner();
    queueThumb(target,img,msg,()=>token===revision&&thumb===navThumbRun&&navTarget===key&&route?.id===rid&&owner()===pid&&!navBody.hidden&&!preview,true);
  }
  function beginMapPick(){
    if(preview||!panel||!ready||sceneSaving||!current||!nodeFor(current.id))return;
    if(mapSource){resetMapLink();refreshNav();return;}
    setPlacement(null);mapSource={id:current.id,tourId:route.id,projectId:owner()};
    navBox.hidden=false;navBody.hidden=false;navToggle.setAttribute('aria-expanded','true');refreshNav();
    mapUI.beginTourPick();
  }
  function chooseMapTarget(s,tourId){
    if(!mapSource)return false;
    if(preview||!ready||sceneSaving||!current||mapSource.id!==current.id||mapSource.tourId!==tourId||route?.id!==tourId||s?.projectId!==owner()||!nodeFor(s.id))return true;
    if(s.id===current.id){navHint.textContent='Выберите другую панораму.';return true;}
    resetMapLink();selectNavTarget(s.id);return true;
  }
  function options(el,rows,key) {
    el.replaceChildren(...rows.map(r => new Option(r.name || r.caption,r.id)));
    el.value = key || '';
  }
  function nodeFor(key) { return route?.projectId===owner()?route.nodes[key]:undefined; }
  function ensureNode(t,key) {
    if (!t.nodes[key]) throw Error('Включите панораму в этот тур.');
    return t.nodes[key];
  }
  function navigation(key,readOnly=false,tourId=null) {
    if(!route||!nodeFor(key))return;
    if (window.openTourWorkspace) return window.openTourWorkspace(key,{readOnly,tourId:tourId||route.id});
    return openScene(key,readOnly,screen === 'map' ? 'map' : 'panorama');
  }
  function follow(key) {
    if(!ready||sceneSaving||!current||current.projectId!==owner()||!records.some(r=>r.id===key&&r.projectId===owner())||!nodeFor(key)||key===current.id)return;
    resetMapLink();
    if (panel) panel.onNavigate(key);
    else openScene(key,preview,returnTo);
  }
  // Project/tour-scoped library: keyed rows are retained when membership changes.
  const checkedPanos = new Set(), panoRows = new Map(), filters = new Map();
  let libraryReady = false, selectionScope = '';
  const bulk = element('div','tour-bulk');
  bulk.innerHTML = '<div class="tour-filter-row"><label for="panoFilter">Панорамы выбранного тура</label><select id="panoFilter"><option value="inside">В туре</option><option value="outside">Исключённые из этого тура</option><option value="all">Все панорамы этого тура</option></select></div><label class="tour-search-label" for="panoSearch">Найти панораму</label><input id="panoSearch" type="search" placeholder="По названию панорамы" autocomplete="off"><div class="tour-select-row"><label><input id="panoSelectAll" type="checkbox"> Выбрать все показанные</label><strong id="panoSelectedCount" aria-live="polite"></strong></div><div class="tour-bulk-actions"><button type="button" class="secondary" id="panoInclude">Включить выбранные</button><button type="button" class="secondary" id="panoExclude">Исключить выбранные</button></div><p class="sub" id="panoScopeCount" aria-live="polite"></p>';
  $('panoList').before(bulk);
  const emptyList = element('p','sub');
  const contextKey = (pid,rid) => JSON.stringify([pid,rid]);
  const inLibrary = () => libraryReady && screen==='panorama' && !!route && selectionScope===contextKey(owner(),route.id);
  const shown = () => {const term=$('panoSearch').value.trim().toLocaleLowerCase('ru'); return records.filter(s => s.projectId===owner() && ($('panoFilter').value==='all' || ($('panoFilter').value==='inside')===!!nodeFor(s.id)) && (!term||String(s.caption||s.originalName||'').toLocaleLowerCase('ru').includes(term)));};
  $('panoSearch').oninput=()=>{if(inLibrary()&&!busy)renderLibraryRows(false);};
  function syncBulk(){
    const valid=inLibrary(), visible=valid?shown():[], ids=new Set(visible.map(s=>s.id));
    for(const key of checkedPanos)if(!ids.has(key))checkedPanos.delete(key);
    const picked=visible.filter(s=>checkedPanos.has(s.id));
    const canEdit=valid&&!busy,canCreate=libraryReady&&screen==='panorama'&&!busy;
    $('panoSelectAll').checked=!!visible.length&&picked.length===visible.length;
    $('panoSelectAll').indeterminate=picked.length>0&&picked.length<visible.length;
    $('panoSelectAll').disabled=!canEdit||!visible.length;
    $('panoFilter').disabled=!canEdit;$('panoSearch').disabled=!canEdit;
    $('panoInclude').disabled=!canEdit||!picked.some(s=>!nodeFor(s.id));
    $('panoExclude').disabled=!canEdit||!picked.some(s=>nodeFor(s.id));
    $('tourChoice').disabled=!canCreate||!routes.length;
    $('tourPreview').disabled=!canEdit||!route?.start;$('tourOpenEditor').disabled=!canEdit||!route?.start;
    $('panoFiles').disabled=!canEdit;
    const submit=$('createTourForm').querySelector('button');submit.disabled=!canCreate;
    $('newTourName').disabled=!canCreate;
    $('panoSelectedCount').textContent='Выбрано: '+picked.length;
    $('panoScopeCount').textContent=valid?'В туре: '+route.members.length+' · Исключено: '+(route.detached||[]).length+' · Показано: '+visible.length:'';
    for(const [key,ui] of panoRows){ui.check.checked=checkedPanos.has(key);ui.check.disabled=!canEdit;ui.open.disabled=!canEdit||!nodeFor(key);ui.member.disabled=!canEdit;}
  }
  function resetLibraryRows(){
    libraryReady=false; selectionScope=''; checkedPanos.clear(); panoRows.clear();
    $('panoList').replaceChildren(); $('tourChoice').replaceChildren(); $('tourTools').hidden=true;
    $('panoSearch').value=''; $('panoFilter').value='inside'; syncBulk();
  }
  function captureListAnchor(){
    const y=window.scrollY, viewport=window.innerHeight;
    const anchors=[...$('panoList').children].filter(el=>el.dataset.panoKey).map(el=>({key:el.dataset.panoKey,top:el.getBoundingClientRect().top,bottom:el.getBoundingClientRect().bottom}));
    return {y,anchors:anchors.filter(a=>a.bottom>0&&a.top<viewport)};
  }
  function restoreListAnchor(saved){
    if(!saved||screen!=='panorama')return;
    for(const a of saved.anchors){const el=panoRows.get(a.key)?.row;if(el?.isConnected){const delta=el.getBoundingClientRect().top-a.top;if(Math.abs(delta)>.5)window.scrollBy(0,delta);return;}}
    window.scrollTo(0,saved.y);
  }
  function makePanoRow(s){
    const check=document.createElement('input');check.type='checkbox';check.className='pano-check';
    const checkLabel=element('label','pano-select');checkLabel.append(check);
    const open=button('Открыть',()=>{if(inLibrary()&&!busy)navigation(s.id);});
    const member=button('',()=>{const item=records.find(r=>r.id===s.id&&r.projectId===owner());if(item&&inLibrary()&&!busy)changeMembership(item,!nodeFor(item.id));});
    const d=row('', '', [open,member]);d.classList.add('pano-library-row');d.dataset.panoKey=s.id;
    const title=d.querySelector('span'), small=title.querySelector('small'), name=document.createTextNode('');title.replaceChildren(name,small);d.prepend(checkLabel);
    check.onchange=()=>{if(!inLibrary()||busy)return;if(check.checked)checkedPanos.add(s.id);else checkedPanos.delete(s.id);syncBulk();};
    return {row:d,name,small,check,open,member};
  }
  function renderLibraryRows(preserve=true){
    if(!inLibrary())return;
    const saved=preserve?captureListAnchor():null, root=$('panoList'), visible=shown(), ids=new Set(visible.map(s=>s.id));
    for(const [key,ui] of panoRows){if(!ids.has(key)){ui.row.remove();panoRows.delete(key);}}
    emptyList.remove();
    let cursor=root.firstElementChild;
    for(const s of visible){
      let ui=panoRows.get(s.id);if(!ui){ui=makePanoRow(s);panoRows.set(s.id,ui);}
      const member=!!nodeFor(s.id);ui.name.nodeValue=s.caption||'Панорама';ui.check.setAttribute('aria-label','Выбрать '+(s.caption||'панораму'));
      ui.small.textContent=[member?(s.id===route.start?'Старт тура':'В этом туре'):'Исключена из этого тура',s.gps?'на карте':'без координат'].join(' · ');
      ui.member.textContent=member?'Исключить из тура':'Включить в тур';
      if(ui.row!==cursor)root.insertBefore(ui.row,cursor);cursor=ui.row.nextElementSibling;
    }
    if(!visible.length){emptyList.textContent=records.length?'В этом фильтре нет панорам.':'Этот тур пока пуст. Загрузите панорамы.';root.append(emptyList);}
    $('tourTools').hidden=!route.members.length;
    syncBulk();restoreListAnchor(saved);
  }
  function exclusionWarning(keys,question){
    const consequence='Оригиналы останутся в исключённых панорамах этого тура. Переходы к этим панорамам и от них, их метки и сохранённые в туре ракурсы будут удалены. Повторное включение не восстановит эти правки.';
    const start=keys.includes(route.start)?' Стартовая панорама исключается: старт сменится на первую оставшуюся панораму, а если тур станет пустым, старт будет сброшен.':'';
    return question+'\n\n'+consequence+start;
  }
  async function runMembership(keys,include){
    if(!inLibrary()||busy)return;
    const pid=owner(), rid=route.id, scopeKey=selectionScope, names=route.name;
    const validKeys=[...new Set(keys)].filter(key=>records.some(s=>s.id===key&&s.projectId===pid)&&!!nodeFor(key)!==include);
    if(!validKeys.length)return;
    if(!include&&!confirm(exclusionWarning(validKeys,'Исключить из тура «'+names+'» выбранные панорамы ('+validKeys.length+')?')))return;
    busy=true;syncBulk();
    try{
      const updated=await tourStore.membershipBatch(pid,rid,validKeys,include);
      if(owner()!==pid||screen!=='panorama'||selectionScope!==scopeKey||route?.id!==rid)return;
      const anchor=captureListAnchor();
      route=scopeRoutes(pid,[updated],records)[0];routes=routes.map(t=>t.id===rid?route:t);
      for(const key of validKeys)checkedPanos.delete(key);
      $('panoImportStatus').textContent=(include?'Включено в тур: ':'Исключено из тура: ')+validKeys.length;
      renderLibraryRows(false);restoreListAnchor(anchor);
    }catch(e){if(owner()===pid&&screen==='panorama')$('panoImportStatus').textContent=errorText(e);}
    finally{busy=false;if(screen==='panorama'&&owner()===pid){if(libraryReady&&selectionScope===scopeKey)syncBulk();else await library();}}
  }
  async function changeMembership(s,include,inScene=false){
    if(!s||s.projectId!==owner()||route?.projectId!==owner()||(inScene&&preview))return;
    if(!inScene)return runMembership([s.id],include);
    if(!include&&!confirm(exclusionWarning([s.id],'Исключить панораму из этого тура?')))return;
    const pid=owner(),rid=route.id,key=s.id;
    return update(()=>tourStore.membershipBatch(pid,rid,[key],include),'Состав тура сохранён.');
  }
  $('panoFilter').onchange=()=>{if(!inLibrary()||busy)return;filters.set(selectionScope,$('panoFilter').value);checkedPanos.clear();renderLibraryRows();};
  $('panoSelectAll').onchange=()=>{if(!inLibrary()||busy)return;for(const s of shown())if($('panoSelectAll').checked)checkedPanos.add(s.id);else checkedPanos.delete(s.id);syncBulk();};
  $('panoInclude').onclick=()=>runMembership([...checkedPanos],true);
  $('panoExclude').onclick=()=>runMembership([...checkedPanos],false);
  async function library(){
    const token=++libraryRun;
    $('tourProject').textContent='Самостоятельные фототуры · не зависят от рабочего проекта';
    libraryReady=false;syncBulk();
    try{
      const available=await tourStore.allRoutes();
      if(token!==libraryRun||screen!=='panorama')return;
      const chosen=selected(null,available);
      if(!chosen){
        route=null;records=[];routes=[];resetLibraryRows();libraryReady=true;
        emptyList.textContent='Создайте первый фототур.';$('panoList').append(emptyList);syncBulk();return;
      }
      const pid=chosen.projectId, scenes=await tourStore.list(pid);
      if(token!==libraryRun||screen!=='panorama')return;
      const scoped=scopeRoutes(pid,[chosen],scenes)[0];
      if(!scoped)throw Error('Не удалось открыть выбранный фототур.');
      const key=contextKey(pid,scoped.id);
      if(selectionScope!==key){
        resetLibraryRows();$('panoResults').replaceChildren();$('panoImportStatus').textContent='';
        selectionScope=key;$('panoFilter').value='inside';
      }
      route=scoped;records=ordered(scopeRecords(route,scenes));routes=available;
      choose(pid,route.id);options($('tourChoice'),routes,route.id);
      libraryReady=true;renderLibraryRows();
    }catch(e){if(token===libraryRun&&screen==='panorama'){resetLibraryRows();$('panoImportStatus').textContent=errorText(e);}}
  }
  $('createTourForm').onsubmit=async e=>{
    e.preventDefault();const name=$('newTourName').value.trim();
    if(!name||!libraryReady||screen!=='panorama'||busy)return;
    busy=true;syncBulk();
    try{const created=await tourStore.createIndependent(name);choose(created.projectId,created.id);if(screen==='panorama'){$('newTourName').value='';await library();}}
    catch(e){if(screen==='panorama')$('panoImportStatus').textContent=errorText(e);}
    finally{busy=false;if(screen==='panorama')syncBulk();}
  };
  $('tourChoice').onchange=e=>{if(!libraryReady||busy)return;choose(null,e.target.value);resetMapLink();library();};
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
    const existing=await tourStore.findImport(pid,hash);
    if(existing){
      const t=await tourStore.routeById(routeId);
      if(!t||t.projectId!==pid)throw Error('Тур недоступен.');
      if(t.members.includes(existing)&&Object.hasOwn(t.nodes||{},existing))return 'Уже в этом туре';
      await tourStore.membershipBatch(pid,routeId,[existing],true);return 'Добавлена в выбранный тур';
    }
    const display = await displayImage(file,w,h);
    const exif = await readExif(file);
    const scene = {id:id(),projectId:pid,kind:'panorama',hash,caption:file.name.replace(/\.[^.]+$/,'') || file.name,
      originalName:file.name,width:w,height:h,bytes:file.size+(display?.size || 0),
      gps:exif.gps || null,originalGps:exif.gps || null,coordinateSource:exif.gps ? 'exif' : 'unassigned',
      north:exif.heading?.source === 'EXIF истинный' ? exif.heading.value : 0,northSource:exif.heading?.source === 'EXIF истинный' ? exif.heading.source : '',view:{yaw:0,pitch:0,hfov:90},
      time:exif.time || new Date(order).toISOString(),importOrder:order,links:[],info:[]};
    try { await tourStore.insert(scene,{original:file,display},routeId); }
    catch (e) { if(e.name==='ConstraintError'){const existing=await tourStore.findImport(pid,hash);if(existing){const t=await tourStore.routeById(routeId);if(t?.projectId===pid&&t.members.includes(existing))return 'Уже в этом туре';await tourStore.membershipBatch(pid,routeId,[existing],true);return 'Добавлена в выбранный тур';}}throw e; }
    return exif.gps ? 'Сохранена с координатами' : 'Сохранена без координат';
  }
  $('panoFiles').onchange = async e => {
    const files = Array.from(e.target.files), pid = owner(), importRoute=route?.id;
    if (!files.length || !inLibrary() || busy || !importRoute) return;
    busy = true; e.target.disabled = true; $('panoResults').replaceChildren();syncBulk();
    const first = Date.now(),epoch=GF.epoch; let successes = 0, skipped = 0, failed = 0;
    try {
      for (const [i,file] of files.entries()) {
         if(epoch!==GF.epoch||owner()!==pid||route?.id!==importRoute)break;
        $('panoImportStatus').textContent = 'Импорт ' + (i+1) + ' из ' + files.length;
        const line = document.createElement('div');
        try {
          const message = await importFile(file,pid,first+i,importRoute);
          line.textContent = file.name + ' · ' + message;
          if (message === 'Уже в этом туре') skipped++; else successes++;
        } catch (error) { failed++; line.textContent = file.name + ' · ' + errorText(error); }
        $('panoResults').append(line);
      }
    } catch (error) { failed += files.length - successes - skipped - failed; $('panoResults').append(errorText(error)); }
    finally {
      busy = false; $('panoFiles').value = ''; $('panoFiles').disabled = false;
      if(owner()!==pid||route?.id!==importRoute||screen!=='panorama')return;
      await library();
      $('panoImportStatus').textContent = 'Сохранено: ' + successes + ' · Повторы: ' + skipped + ' · Ошибки: ' + failed+(epoch!==GF.epoch?' · Очередь остановлена.':'');
    }
  };
  function setPlacement(value) {
    placement = value; cancelPlace.hidden = !value;
    if(value&&panel&&!$('mapWorkspace').dataset.focus)$('mapWorkspace').scrollIntoView({block:'nearest'});
    $('sceneFrame').classList.toggle('placing',!!value);
    if (value) status('Нажмите на нужное место внутри сферы. Сферу можно повернуть перед выбором.');
  }
  function close() {
    revision++; ready = false; current = null; setPlacement(null); resetMapLink(); resetNav();
    cancelAnimationFrame(raf); panel?.onView?.(null);
    if(releaseViewer){try{releaseViewer()}catch(e){GF.log('viewer-release-error',e)}}
    releaseViewer = viewer = null;
    $('panoView').replaceChildren();
  }
  function workspaceState() {
    return current?.projectId===owner() && route?.projectId===owner() ? {tourId:route.id,position:position()} : null;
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
    return update(() => tourStore.routeWrite(owner(),route.id,t => edit(t,key)),msg);
  }
  function placeAt(point,key=placement) {
    if (!ready || !key || preview) return;
    setPlacement(null);
    if (key.type === 'arrow') {
      return update(() => linkScenes(owner(),route.id,current.id,key.to,point),'Положение стрелки сохранено.');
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
    const token=revision;
    const yaw=Number.isFinite(item.yaw)?signedYaw(item.yaw):0,pitch=Number.isFinite(item.pitch)?Math.max(-89.5,Math.min(89.5,item.pitch)):0;
    return {type:'info',cssClass:kind,yaw,pitch,
      createTooltipFunc(el) {
        el.classList.add('pnlm-hotspot','pnlm-pointer');el.setAttribute('role','button');el.tabIndex=0;
        el.title=label;el.setAttribute('aria-label',label);
        if(kind==='geo-arrow'){
          const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 32 32');svg.setAttribute('aria-hidden','true');
          const path=document.createElementNS(svg.namespaceURI,'path');path.setAttribute('d','M5 19 L16 8 L27 19 M16 9 V27');path.setAttribute('fill','none');path.setAttribute('stroke','white');path.setAttribute('stroke-width','4');path.setAttribute('stroke-linecap','round');path.setAttribute('stroke-linejoin','round');svg.append(path);el.append(svg);
        }
        const tag=element('span','tour-pin-label',label);el.append(tag);
        let start=null,lastPointer=0;
        const active=()=>token===revision&&ready&&!sceneSaving&&!placement;
        const activate=()=>{if(active())action();};
        const stop=e=>{if(!placement)e.stopPropagation();};
        for(const name of ['mousedown','mouseup','touchstart','touchmove','touchend','dblclick'])el.addEventListener(name,stop);
        el.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();e.stopPropagation();activate();}};
        el.onpointerdown=e=>{
          if(placement||e.button!==0||!e.isPrimary||!active())return;
          e.preventDefault();e.stopPropagation();start={x:e.clientX,y:e.clientY,id:e.pointerId,dragged:false};
          try{el.setPointerCapture(e.pointerId);}catch{}
        };
        el.onpointermove=e=>{
          if(!start||start.id!==e.pointerId)return;e.stopPropagation();
          if(Math.hypot(e.clientX-start.x,e.clientY-start.y)>7)start.dragged=true;
          if(start.dragged&&!preview){el.classList.add('dragging');el.style.translate=(e.clientX-start.x)+'px '+(e.clientY-start.y)+'px';}
        };
        el.onpointerup=e=>{
          if(!start||start.id!==e.pointerId)return;
          e.preventDefault();e.stopPropagation();lastPointer=Date.now();const dragged=start.dragged||Math.hypot(e.clientX-start.x,e.clientY-start.y)>7;
          start=null;el.classList.remove('dragging');el.style.translate='';
          if(!active())return;
          if(dragged){if(!preview&&viewer){const [p,y]=viewer.mouseEventToCoords(e);if(Number.isFinite(p)&&Number.isFinite(y))placeAt({yaw:y,pitch:p},key);}}
          else activate();
        };
        el.onpointercancel=()=>{start=null;lastPointer=Date.now();el.style.translate='';el.classList.remove('dragging');};
        el.onclick=e=>{e.preventDefault();e.stopPropagation();if(Date.now()-lastPointer>700)activate();};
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
    options($('sceneTourChoice'),[route],route.id);
    options($('scenePointChoice'),records.filter(r => nodeFor(r.id) || r.id === s.id),s.id);
    $('sceneTourChoice').disabled = true;
    membershipButton.hidden = preview || !!node;
    startButton.hidden = preview || !node;
    startButton.disabled = route.start === s.id;
    startButton.textContent = route.start === s.id ? 'Стартовая панорама' : 'Начать тур здесь';
    editor.hidden = preview; $('sceneFrame').classList.toggle('preview',preview);
    $('sceneName').value = s.caption; $('sceneLat').value = s.gps?.lat ?? ''; $('sceneLon').value = s.gps?.lon ?? '';
    $('editSceneOnMap').hidden = !!panel;
    $('targetScene').replaceChildren(...nearby().map(r => new Option(r.caption+' · '+distanceLabel(r),r.id)));
    refreshNav();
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
    if(current)refreshNav();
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
    close(); const token = revision;
    preview = readOnly;
    $('sceneTitle').textContent = 'Панорама'; $('sceneMode').textContent = '';
    editor.hidden = startButton.hidden = membershipButton.hidden = true;
    enableAim(false); status('Загрузка панорамы…');
    let url;
    try {
      const available=await tourStore.allRoutes();
      if(token!==revision)return;
      const chosen=tourId?available.find(t=>t.id===tourId):selected(null,available);
      if(!chosen)throw Error('Фототур недоступен.');
      const pid=chosen.projectId, scenes=await tourStore.list(pid);
      if(token!==revision)return;
      const scoped=scopeRoutes(pid,[chosen],scenes)[0];
      const candidate=scenes.find(s=>s.id===key&&s.projectId===pid);
      if(!scoped||!candidate||!scoped.members.includes(key))throw Error('Панорама недоступна в выбранном туре.');
      const blobs=await tourStore.image(key);
      if(token!==revision)return;
      if(!blobs)throw Error('Изображение панорамы не найдено.');
      route=scoped;routes=available;records=ordered(scopeRecords(route,scenes));current=candidate;choose(pid,route.id);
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
        status(message || (preview ? 'Нажмите стрелку или откройте список переходов.' : 'Добавить переход: выберите цель и поставьте стрелку на сфере.'));
        refreshNav();
      });
      instance.on('error',() => {
        clearTimeout(loadTimer); if (token !== revision||disposed) { dispose(); return; }
        ready = false; enableAim(false); status('Не удалось показать сферу. Проверьте поддержку WebGL. Оригинал сохранён.');
      });
    } catch (e) { if (token === revision) { if (url && !releaseViewer) URL.revokeObjectURL(url); status(errorText(e)); } }
  }
  async function update(operation,message) {
    if (!isScene() || preview || sceneSaving || route?.projectId!==owner()) return;
    const token=revision,key=current.id,tourId=route.id,view=position();sceneSaving=true;
    try { await operation(); if(token===revision)await render(key,false,view,message,tourId); }
    catch(e){if(token===revision)status(errorText(e));}
    finally{sceneSaving=false;if(current&&ready)refreshNav();}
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
  $('placeLink').onclick = () => { if(ready&&$('targetScene').value)selectNavTarget($('targetScene').value); };
  $('placeInfo').onclick = () => {
    const text = $('infoText').value.trim();
    if (!text) { status('Введите текст метки.'); return; }
    if (ready) setPlacement({type:'info',id:id(),text});
  };
  $('sceneTourChoice').onchange = e => {
    const tourId = e.target.value;
    if (!current || preview) return;
    choose(owner(),tourId); resetMapLink(); render(current.id,false,position(),'',tourId);
  };
  $('scenePointChoice').onchange = e => { if (e.target.value) follow(e.target.value); };
  $('editSceneOnMap').onclick = () => { if(current&&route)navigation(current.id,false,route.id); };
  $('tourOpenEditor').onclick=()=>{if(inLibrary()&&!busy&&route?.start)navigation(route.start,false,route.id);};
  async function previewTour(back){
    const dest=screen;
    try{
      const available=await tourStore.allRoutes();const chosen=selected(null,available);
      if(dest!==screen)return;
      if(chosen){
        const scenes=await tourStore.list(chosen.projectId);
        if(dest!==screen)return;
        const scoped=scopeRoutes(chosen.projectId,[chosen],scenes)[0];
        if(scoped?.start){route=scoped;records=ordered(scopeRecords(route,scenes));choose(route.projectId,route.id);navigation(route.start,true,route.id);return;}
      }
      (back==='links'?$('linksStatus'):$('panoImportStatus')).textContent='Добавьте панораму в выбранный фототур.';
    }catch(e){if(dest===screen)(back==='links'?$('linksStatus'):$('panoImportStatus')).textContent=errorText(e);}
  }
  $('tourPreview').onclick = () => previewTour('panorama');
  $('previewScene').onclick = () => { if(current&&nodeFor(current.id))navigation(current.id,true,route.id);else status('Сначала включите панораму в выбранный тур.'); };
  $('closeScene').onclick = () => go(returnTo);
  function mapSelect(s,readOnly,tourId){
    if(!tourId||s.kind!=='panorama')return;
    if(mapSource&&mapSource.tourId!==tourId)resetMapLink();
    $('mapSceneActions').hidden=false;$('mapViewScene').hidden=true;
    const b=$('mapConnectScene');b.hidden=true;b.textContent='Выбрать цель на карте';
    b.onclick=()=>beginMapPick();
  }
  function resetMapLink(){mapSource=null;$('mapLinkHint').hidden=true;$('tourClusterPicker')?.remove();}
  // Work project switches do not alter the independent tour catalog or chosen tour.
  return {library,openScene,close,mapSelect,mountMap,unmountMap,resize,workspaceState,resetMapLink,previewTour,chooseMapTarget,isMapPicking:()=>!!mapSource,get busy(){return busy||sceneSaving;}};
})();
