'use strict';

/* GEO FIELD: локальная карта, импорт границ и экспорт фототочек. */
const mapUI=(()=>{
 const canvas=$('fieldMap'),ctx=canvas.getContext('2d');
 const R=6378137, MAX_LAT=85.05112878, clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
 let center=[128,128],zoom=2,photos=[],shapes=[],mapURL='',selected=null,run=0,base=false,drawPending=false,dbp,positions=[],tileCache=new Map(),requestSeq=0,loc=null;
 let W=300,H=300,ratio=1,drag=null,gesture=null,pointers=new Map(),mapProject='';
 let viewSector=null, placing=false, changingPoint=false, ignoredClick=0, previewTourId=null, mapTourName='';
 const undoScope=()=>previewTourId?'tour:'+previewTourId:mapProject;
 const inMapScope=p=>!!p&&p.projectId===mapProject&&(previewTourId?p.kind==='panorama':mapProject===active&&p.kind!=='panorama');
 const undoByProject=new Map();
 const workspace=$('mapWorkspace'), divider=$('mapDivider');
 const tourBack=document.createElement('button');tourBack.type='button';tourBack.id='tourBack';tourBack.textContent='‹ К туру';tourBack.hidden=true;workspace.append(tourBack);
 tourBack.onclick=()=>backToTour();
 const modeToggle=document.createElement('button');modeToggle.type='button';modeToggle.id='tourModeToggle';modeToggle.className='secondary';modeToggle.hidden=true;$('mediaFocus').before(modeToggle);
 modeToggle.onclick=()=>{if(!isTour()||!selected||tours.busy)return;const p=photos.find(x=>x.id===selected);if(!p)return;const view=tours.workspaceState();mapPreview=!mapPreview;$('map').classList.toggle('map-preview',mapPreview);if(mapPreview)delete workspace.dataset.mini;select(p,false,view);syncTourButtons();};
 const settingsToggle=document.createElement('button');settingsToggle.type='button';settingsToggle.id='tourSettingsToggle';settingsToggle.className='secondary';settingsToggle.textContent='Параметры';settingsToggle.hidden=true;modeToggle.after(settingsToggle);
 settingsToggle.onclick=()=>{if(!isTour()||mapPreview||!selected)return;if(workspace.dataset.focus)focusPane();dock.open=true;dock.scrollIntoView({block:'nearest'});dockHeading.focus({preventScroll:true});};
 const miniToggle=document.createElement('button');miniToggle.type='button';miniToggle.id='tourMiniToggle';miniToggle.className='secondary';miniToggle.textContent='Скрыть карту';miniToggle.hidden=true;$('mediaFocus').after(miniToggle);
 const dock=document.createElement('details');dock.id='tourEditorDock';dock.hidden=true;const dockHeading=document.createElement('summary');dockHeading.textContent='Редактирование панорамы';dock.append(dockHeading);workspace.after(dock);
 const movedControls=[];
 const isTour=()=>!!previewTourId;
 function restoreTourControls(){for(const {el,marker} of movedControls.splice(0))if(marker.parentNode)marker.replaceWith(el);dock.hidden=true;}
 function moveControl(el){if(!el||!el.parentNode)return;const marker=document.createComment('tour-control');el.before(marker);movedControls.push({el,marker});dock.append(el);}
 function dockTourControls(){
   const controls=$('mapSphere').querySelector('.tour-workspace');if(!controls)return;
   for(const el of [...controls.children])if(!['sceneFrame','sceneStatus','tourCancelPlacement'].includes(el.id))moveControl(el);
   for(const el of [$('mapSceneActions'),$('pointEditor'),$('mapPane').querySelector('.map-placement')])moveControl(el);
   dock.hidden=mapPreview;
 }
 function syncTourHeight(){
   if(!isTour()||workspace.dataset.focus||screen!=='map')return;
   const nav=document.querySelector('main>nav'),top=workspace.getBoundingClientRect().top+window.scrollY;
   const available=Math.max(310,Math.floor(window.innerHeight-top-(nav?.getBoundingClientRect().height||56)-12));
   const value=available+'px';if(workspace.style.getPropertyValue('--tour-fit')!==value)workspace.style.setProperty('--tour-fit',value);
 }
 window.addEventListener('resize',()=>requestAnimationFrame(syncTourHeight));
 if(window.ResizeObserver)new ResizeObserver(()=>requestAnimationFrame(syncTourHeight)).observe($('map').querySelector('.map-heading'));
 function syncTourButtons(){
   const tour=isTour(),focused=workspace.dataset.focus==='media',miniHidden=workspace.dataset.mini==='hidden';
   tourBack.hidden=!tour;modeToggle.hidden=!(tour&&workspace.classList.contains('tour-pano'));settingsToggle.hidden=modeToggle.hidden||mapPreview;modeToggle.textContent=mapPreview?'Редактировать':'Предпросмотр';modeToggle.setAttribute('aria-pressed',String(mapPreview));if(mapPreview)delete workspace.dataset.mini;miniToggle.hidden=!(tour&&focused&&!mapPreview&&workspace.classList.contains('tour-pano'));
   miniToggle.textContent=miniHidden?'Показать карту':'Скрыть карту';miniToggle.setAttribute('aria-pressed',String(!miniHidden));
 }
 miniToggle.onclick=()=>{if(!isTour()||workspace.dataset.focus!=='media')return;if(workspace.dataset.mini==='hidden')delete workspace.dataset.mini;else workspace.dataset.mini='hidden';syncTourButtons();resize();};
 function setTourMode(on){
   workspace.classList.toggle('tour-mode',on);$('map').classList.toggle('tour-map-mode',on);$('map').querySelector('.map-heading h2').textContent=on?'Фототур':'Карта объекта';
   $('mapFit').textContent=on?'Все точки':'Весь объект';$('mapClosePhoto').textContent=on?'Закрыть список':'Закрыть';
   const listTitle=$('mapPhotoList').previousElementSibling?.previousElementSibling;if(listTitle?.tagName==='H3')listTitle.textContent=on?'Панорамы тура':'Точки проекта';
   if(screen==='map')$('appBack').hidden=on;
   if(!on){delete workspace.dataset.mini;workspace.classList.remove('tour-pano');dock.hidden=true;dock.open=false;}
   syncTourButtons();
 }

 const providers={
   osm:{kind:'ordinary',url:(z,x,y)=>'https://tile.openstreetmap.org/'+z+'/'+x+'/'+y+'.png',
     credit:'OpenStreetMap',license:'https://www.openstreetmap.org/copyright'}
 };
 function selectLayer(key){
   const source=providers[key];
   base=source ? key : ''; tileCache.clear();
   $('baseStyle').value=base; $('mapAttribution').hidden=!source;
   if(source){const a=$('mapAttribution').querySelector('a');a.textContent=source.credit;a.href=source.license}
   draw();
 }
 const valid=(lon,lat)=>Number.isFinite(lon)&&Number.isFinite(lat)&&Math.abs(lon)<=180&&Math.abs(lat)<=90;
 const gpsOK=p=>p.gps&&valid(p.gps.lon,p.gps.lat);
 function normalizePhoto(p){const g=p.gps;if(g&&g.lat!=null&&g.lon!=null&&String(g.lat).trim()&&String(g.lon).trim()){const lat=Number(g.lat),lon=Number(g.lon);if(valid(lon,lat))return {...p,gps:{...g,lat,lon}}}return {...p,gps:null}}
 const approx=p=>p.kind!=='panorama'&&p.source!=='camera'&&p.coordinateSource!=='exif'&&p.gps?.source!=='EXIF';
 function projectXY(lon,lat){const s=Math.sin(clamp(lat,-MAX_LAT,MAX_LAT)*Math.PI/180);return [(lon+180)/360*256,(.5-Math.log((1+s)/(1-s))/(4*Math.PI))*256]}
 function lonlat(x,y){return [((x/256*360)%360+360)%360-180,Math.atan(Math.sinh(Math.PI*(1-2*y/256)))*180/Math.PI]}
 function screenXY(lon,lat){const [x,y]=projectXY(lon,lat),scale=2**zoom;let dx=x-center[0];dx-=Math.round(dx/256)*256;return [W/2+dx*scale,H/2+(y-center[1])*scale]}
 function setCenter(x,y){center=[((x%256)+256)%256,clamp(y,0,256)]}
 function resize(){const r=canvas.getBoundingClientRect();if(!r.width||!r.height)return;W=r.width;H=r.height;ratio=Math.min(devicePixelRatio||1,2);const w=Math.round(W*ratio),h=Math.round(H*ratio);if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}draw()}
 function draw(){if(drawPending||screen!=='map')return;drawPending=true;requestAnimationFrame(()=>{drawPending=false;if(screen==='map')paint()})}
 function tile(z,x,y){const n=2**z,k=`${z}/${((x%n)+n)%n}/${y}`;let t=tileCache.get(k);if(!t){if(tileCache.size>=160){const first=tileCache.keys().next().value;tileCache.delete(first)}t=new Image();t.onload=()=>draw();t.onerror=()=>draw();tileCache.set(k,t);t.src=providers[base].url(z,((x%n)+n)%n,y)}return t}
 function paint(){ctx.setTransform(ratio,0,0,ratio,0,0);ctx.clearRect(0,0,W,H);ctx.fillStyle='#19241e';ctx.fillRect(0,0,W,H);const scale=2**zoom;
  if(base){const tx=center[0]*scale-W/2,ty=center[1]*scale-H/2,n=2**zoom;for(let x=Math.floor(tx/256);x<=Math.floor((tx+W)/256);x++)for(let y=Math.max(0,Math.floor(ty/256));y<=Math.min(n-1,Math.floor((ty+H)/256));y++){let im=tile(zoom,x,y);if(im.complete&&im.naturalWidth)ctx.drawImage(im,x*256-tx,y*256-ty,256,256)}}
  else{ctx.strokeStyle='#314039';ctx.lineWidth=1;const step=64;let ox=((W/2-center[0]*scale)%step+step)%step,oy=((H/2-center[1]*scale)%step+step)%step;ctx.beginPath();for(let x=ox;x<W;x+=step){ctx.moveTo(x,0);ctx.lineTo(x,H)}for(let y=oy;y<H;y+=step){ctx.moveTo(0,y);ctx.lineTo(W,y)}ctx.stroke()}
  function path(coords){coords.forEach((v,i)=>{const [x,y]=screenXY(v[0],v[1]);if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y)})}
  if($('showBounds').checked)for(const f of shapes){ctx.lineWidth=2;ctx.strokeStyle='#f3bb64';ctx.fillStyle='rgba(243,187,100,.16)';ctx.beginPath();if(f.type==='Polygon'){for(const ring of f.coords){path(ring);ctx.closePath()}ctx.fill('evenodd');ctx.stroke()}else if(f.type==='LineString'){path(f.coords);ctx.stroke()}else if(f.type==='Point'){const [x,y]=screenXY(...f.coords);ctx.arc(x,y,5,0,2*Math.PI);ctx.fillStyle='#f3bb64';ctx.fill()}}
  positions=[];
  for(const p of photos.filter(gpsOK)){if(!$(p.kind==='panorama'?'showPanoPoints':'showPhotoPoints').checked)continue;const [x,y]=screenXY(p.gps.lon,p.gps.lat);if(x<-30||y<-30||x>W+30||y>H+30)continue;const color=p.kind==='panorama'?'#6dcfc3':approx(p)?'#e7b66c':'#e17a4c';if(p.heading&&finite(p.heading.value)&&$('showDirections').checked){const a=p.heading.value*Math.PI/180-Math.PI/2;ctx.beginPath();ctx.moveTo(x,y);ctx.arc(x,y,34,a-.32,a+.32);ctx.closePath();ctx.fillStyle='rgba(225,122,76,.32)';ctx.fill()}
   ctx.beginPath();ctx.arc(x,y,p.id===selected?11:8,0,Math.PI*2);ctx.fillStyle=color;ctx.fill();ctx.strokeStyle=p.id===selected?'#fff':'#201911';ctx.lineWidth=p.id===selected?3:1.5;ctx.stroke();ctx.fillStyle='#201911';ctx.fillRect(x-4,y-2.5,8,6);ctx.fillStyle=color;ctx.beginPath();ctx.arc(x,y+.5,1.7,0,Math.PI*2);ctx.fill();positions.push({x,y,p})}
  if(viewSector?.gps && selected===viewSector.id && $('showDirections').checked && $('showPanoPoints').checked){
   const [x,y]=screenXY(viewSector.gps.lon,viewSector.gps.lat);
   if(viewSector.calibrated && finite(viewSector.bearing)){
    const axis=(viewSector.bearing-90)*Math.PI/180, half=viewSector.hfov*Math.PI/360;
    ctx.beginPath();ctx.moveTo(x,y);ctx.arc(x,y,55,axis-half,axis+half);ctx.closePath();
    ctx.fillStyle='rgba(104,228,210,.32)';ctx.fill();ctx.strokeStyle='#7edccc';ctx.lineWidth=1;ctx.stroke();
   }
  }
  if(loc){const [x,y]=screenXY(loc.lon,loc.lat),metresPerPixel=2*Math.PI*R*Math.cos(clamp(loc.lat,-MAX_LAT,MAX_LAT)*Math.PI/180)/(256*scale);if(finite(loc.accuracy)){ctx.beginPath();ctx.arc(x,y,Math.min(Math.max(0,loc.accuracy/metresPerPixel),Math.max(W,H)*2),0,2*Math.PI);ctx.fillStyle='rgba(85,170,255,.15)';ctx.fill()}ctx.beginPath();ctx.arc(x,y,6,0,Math.PI*2);ctx.fillStyle='#60b4ff';ctx.fill();ctx.lineWidth=2;ctx.strokeStyle='#fff';ctx.stroke()}
  renderMarkers();
   const ll=lonlat(...center),mpp=2*Math.PI*R*Math.cos(ll[1]*Math.PI/180)/(256*scale);const target=mpp*90;const exp=10**Math.floor(Math.log10(target));const m=[1,2,5,10].map(v=>v*exp).find(v=>v>=target*.6)||exp;const len=m/mpp;ctx.fillStyle='rgba(0,0,0,.72)';ctx.fillRect(7,H-37,len+20,30);ctx.fillStyle='#fff';ctx.font='11px system-ui';ctx.textBaseline='top';ctx.fillText(m>=1000?`${m/1000} км`:`${Math.round(m)} м`,14,H-32);ctx.strokeStyle='#fff';ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(14,H-12);ctx.lineTo(14+len,H-12);ctx.stroke();$('mapCenter').textContent=`Центр: ${ll[1].toFixed(5)}, ${ll[0].toFixed(5)} · WGS 84`;
 }
 function pick(p,pan=false){if(isTour()&&tours.chooseMapTarget(p,previewTourId)){$('tourClusterPicker')?.remove();return;}select(p,pan);}
 function beginTourPick(){if(!isTour())return;setPlacement(false);if(workspace.dataset.focus==='map')focusPane();if(workspace.dataset.focus==='media'&&workspace.dataset.mini==='hidden'){delete workspace.dataset.mini;syncTourButtons();} $('showPanoPoints').checked=true;resize();draw();}
 function showCluster(items){
   if(isTour()&&tours.isMapPicking()){
     $('tourClusterPicker')?.remove();const box=document.createElement('div');box.id='tourClusterPicker';box.className='tour-cluster-picker';
     const title=document.createElement('strong');title.textContent='Выберите цель';box.append(title);
     for(const p of items)box.append(button(p.caption||p.originalName||'Панорама',()=>{box.remove();pick(p);}));
     box.append(button('Закрыть',()=>box.remove()));$('mapPane').append(box);return;
   }
   clearSelection();showSplit(true);
   $('mapDetailTitle').textContent=items.length+' точек в одной области';
   $('mapDetailText').textContent='Выберите точку';$('mapSavePhoto').hidden=true;
   const box=document.createElement('div');box.id='clusterList';
   for(const p of items){
     const x=button(p.kind==='panorama'?'360° · '+(p.caption||p.originalName||'Панорама'):photoPointLabel(p),()=>select(p));
     if(p.kind!=='panorama')x.title=photoDisplayName(p);
     x.classList.add('wide');box.append(x);
   }
   $('mapDetail').append(box);
 }
 function renderMarkers(){
   const root=$('mapMarkers'), existing=new Map([...root.children].map(b=>[b.dataset.key,b])),groups=[];
   for(const point of positions){
     if(point.x<0||point.y<0||point.x>W||point.y>H)continue;
     let group=groups.find(g=>Math.hypot(g.x-point.x,g.y-point.y)<28);
     if(!group){group={x:point.x,y:point.y,items:[]};groups.push(group)}
     group.items.push(point.p);
   }
   for(const group of groups){
     const {items}=group,key=items.map(p=>p.id).sort().join('|');
     const b=existing.get(key)||document.createElement('button'); existing.delete(key);
     const panoramas=items.filter(p=>p.kind==='panorama').length;
     b.dataset.key=key;b.type='button';
     b.className='map-marker';
     b.classList.toggle('selected',items.some(p=>p.id===selected));
     b.classList.toggle('approx',items.every(approx));
     b.classList.toggle('pano',panoramas===items.length);
     b.classList.toggle('mixed',!!panoramas && panoramas<items.length);
     b.style.left=group.x+'px';b.style.top=group.y+'px';
     b.textContent=items.length>1?String(items.length):panoramas?'360°':'Фото';
     b.setAttribute('aria-label',items.length>1?'Открыть точки: '+items.length:panoramas?'Открыть панораму':'Открыть фото');
     b.onclick=()=>{
       if(Date.now()<ignoredClick)return;
       if(placing){placeAt(group.x,group.y);return}
       if(items.length===1)pick(items[0]);else showCluster(items);
     };
     b.onpointerdown=e=>{
       const item=items.length===1?items[0]:items.find(p=>p.id===selected);
       if(item && !mapPreview && !placing && !changingPoint && !tours.isMapPicking())startMarkerDrag(e,b,item);
     };
     if(!b.isConnected)root.append(b);
   }
   for(const b of existing.values())b.remove();
 }
 function allCoords(){const a=photos.filter(gpsOK).map(p=>[p.gps.lon,p.gps.lat]);for(const f of shapes){if(f.type==='Polygon')for(const ring of f.coords)a.push(...ring);else if(f.type==='LineString')a.push(...f.coords);else a.push(f.coords)}return a}
 function fit(){const a=allCoords();if(!a.length){setCenter(128,128);zoom=2;draw();return}const first=projectXY(...a[0]);let xmin=first[0],xmax=xmin,ymin=first[1],ymax=ymin;for(const c of a){let [x,y]=projectXY(...c);x-=Math.round((x-first[0])/256)*256;xmin=Math.min(xmin,x);xmax=Math.max(xmax,x);ymin=Math.min(ymin,y);ymax=Math.max(ymax,y)}setCenter((xmin+xmax)/2,(ymin+ymax)/2);zoom=clamp(Math.floor(Math.log2(Math.min(Math.max(W-70,30)/Math.max(xmax-xmin,1e-8),Math.max(H-70,30)/Math.max(ymax-ymin,1e-8)))),1,18);draw()}
 function zoomAt(z,x=W/2,y=H/2){z=clamp(z,1,19);const wx=center[0]+(x-W/2)/2**zoom,wy=center[1]+(y-H/2)/2**zoom;zoom=z;setCenter(wx-(x-W/2)/2**zoom,wy-(y-H/2)/2**zoom);draw()}
 function xy(e){const r=canvas.getBoundingClientRect();return [e.clientX-r.left,e.clientY-r.top]}
 canvas.addEventListener('pointerdown',e=>{canvas.setPointerCapture(e.pointerId);pointers.set(e.pointerId,xy(e));if(pointers.size===1){const [x,y]=xy(e);drag={x,y,ox:x,oy:y,moved:false}}else if(pointers.size===2){const [a,b]=[...pointers.values()];gesture={dist:Math.hypot(a[0]-b[0],a[1]-b[1]),z:zoom,mid:[(a[0]+b[0])/2,(a[1]+b[1])/2]};drag=null}});
 canvas.addEventListener('pointermove',e=>{if(!pointers.has(e.pointerId))return;const p=xy(e);pointers.set(e.pointerId,p);if(pointers.size===2&&gesture){const [a,b]=[...pointers.values()];const dist=Math.hypot(a[0]-b[0],a[1]-b[1]),mx=(a[0]+b[0])/2,my=(a[1]+b[1])/2;setCenter(center[0]-(mx-gesture.mid[0])/2**zoom,center[1]-(my-gesture.mid[1])/2**zoom);gesture.mid=[mx,my];if(gesture.dist>5&&dist>5)zoomAt(Math.round(gesture.z+Math.log2(dist/gesture.dist)),mx,my);else draw()}else if(drag&&pointers.size===1){const [x,y]=p;if(Math.hypot(x-drag.ox,y-drag.oy)>6)drag.moved=true;if(drag.moved){setCenter(center[0]-(x-drag.x)/2**zoom,center[1]-(y-drag.y)/2**zoom);draw()}drag.x=x;drag.y=y}});
 function endPointer(e){const p=xy(e);if(e.type==='pointerup'&&pointers.size===1&&drag&&!drag.moved){const nearest=positions.map(q=>({...q,d:Math.hypot(q.x-p[0],q.y-p[1])})).sort((a,b)=>a.d-b.d)[0];if(placing)placeAt(p[0],p[1]);else if(nearest&&nearest.d<=23)pick(nearest.p)}pointers.delete(e.pointerId);drag=null;gesture=null}
 canvas.addEventListener('pointerup',endPointer);canvas.addEventListener('pointercancel',endPointer);canvas.addEventListener('wheel',e=>{e.preventDefault();zoomAt(zoom+(e.deltaY<0?1:-1),...xy(e))},{passive:false});
 function focusPane(which=''){
   if(which==='media'&&!workspace.classList.contains('split'))return;
   if(which==='media'&&workspace.dataset.focus!=='media')delete workspace.dataset.mini;
   if(which){workspace.dataset.focus=which}else delete workspace.dataset.focus;
   if(which!=='media')delete workspace.dataset.mini;
   document.body.classList.toggle('pane-focused',!!which);
   for(const [key,name,label] of [['mapFocus','map','Развернуть карту'],['mediaFocus','media','Развернуть материал']]){
     $(key).textContent=which===name?(isTour()?'Две области':'Вернуть обе области'):(isTour()&&name==='media'?'На весь экран':label);
     $(key).setAttribute('aria-pressed',String(which===name));
   }
   syncTourButtons();syncTourHeight();resize();tours.resize?.();
 }
 function showSplit(on){
   workspace.classList.toggle('split',on);divider.hidden=!on;$('mapDetail').hidden=!on;
   // A selected point or cluster must reveal the detail pane when the
   // map was expanded. Keep the panorama's fullscreen mini-map behavior.
   if((on && workspace.dataset.focus==='map')||(!on && workspace.dataset.focus==='media'))focusPane();
   syncTourButtons();requestAnimationFrame(syncTourHeight);resize();
 }
 function setPlacement(enabled){
   placing=enabled;$('fieldMap').classList.toggle('placing',enabled);
   $('mapPlace').textContent=enabled?'Отменить выбор места':'Указать на карте';
   $('mapPlace').setAttribute('aria-pressed',String(enabled));
 }
 function clearSelection(keepLayout=false){
   setPlacement(false);viewSector=null;restoreTourControls();tours.unmountMap();$('mapSphere').hidden=true;workspace.classList.remove('tour-pano');syncTourButtons();
   $('mapSceneActions').hidden=true;$('clusterList')?.remove();$('tourClusterPicker')?.remove();
   $('mapSavePhoto').hidden=false;$('pointEditor').hidden=true;$('pointEditor').open=false;
   $('pointCross').hidden=true;$('mapPlace').hidden=true;
   if(mapURL)URL.revokeObjectURL(mapURL);mapURL='';selected=null;
   $('mapDetailImg').removeAttribute('src');$('mapDetailImg').hidden=true;
   if(!keepLayout)showSplit(false);
 }
 function select(p,pan=false,state=null){
   if(!inMapScope(p))return;
   if(previewTourId&&p.kind!=='panorama')return;
   if(previewTourId)state={...(state||{}),tourId:previewTourId};
   clearSelection(true);selected=p.id;showSplit(true);
   const isPano=p.kind==='panorama';
   workspace.classList.toggle('tour-pano',isTour()&&isPano);syncTourButtons();
   if(!isPano && (p.marked||p.original)){
     mapURL=URL.createObjectURL(p.marked||p.original);$('mapDetailImg').src=mapURL;$('mapDetailImg').hidden=false;
   }
   $('mapDetail').scrollTop=0;
   $('mapDetailTitle').textContent=isPano?(p.caption||p.originalName||'Панорама'):photoDisplayName(p);
   $('mapDetailText').textContent=isPano?'':Array.from(new Set([p.notes,p.addressEnabled===false?'':p.address,...metaLines(p)].filter(Boolean))).join(' · ');
   $('mapSavePhoto').hidden=isPano;$('mapSavePhoto').textContent=mapPreview?'Открыть снимок':'Сохранить на устройство';
   $('mapSavePhoto').onclick=()=>mapPreview?lightbox(p):sharePhoto(p);
   if(isPano){
     $('mapSphere').hidden=false;tours.mapSelect(p,mapPreview,previewTourId);
     tours.mountMap($('mapSphere'),p.id,{readOnly:mapPreview,state,onNavigate:key=>selectById(key,true),onView:value=>{
       if(selected===p.id){viewSector=value;draw()}
     }});
     if(isTour())dockTourControls();
   }
   if(!mapPreview){editPoint(p);$('mapPlace').hidden=false}
   if(pan&&gpsOK(p)){setCenter(...projectXY(p.gps.lon,p.gps.lat));zoom=Math.max(zoom,16)}
   draw();
 }
 function selectById(key,pan=false){const p=photos.find(r=>r.id===key);if(p)select(p,pan)}
 function geographicAt(x,y){
   const [lon,lat]=lonlat(center[0]+(x-W/2)/2**zoom,center[1]+(y-H/2)/2**zoom);
   return {lat,lon,source:'manual',accuracy:null,altitude:null};
 }
 function startMarkerDrag(event,marker,p){
   if(event.button!==0)return;
   const start=xy(event), pointer=event.pointerId;let moved=false,ghost;
   marker.setPointerCapture(pointer);
   const move=e=>{
     if(e.pointerId!==pointer)return;
     const [x,y]=xy(e);
     if(!moved && Math.hypot(x-start[0],y-start[1])<6)return;
     if(!moved){ghost=document.createElement('span');ghost.id='dragGhost';canvas.parentElement.append(ghost);moved=true}
     ghost.style.left=x+'px';ghost.style.top=y+'px';
   };
   const end=e=>{
     if(e.pointerId!==pointer)return;
     marker.removeEventListener('pointermove',move);marker.removeEventListener('pointerup',end);
     marker.removeEventListener('pointercancel',end);marker.removeEventListener('lostpointercapture',end);
     ghost?.remove();
     if(!moved)return;ignoredClick=Date.now()+450;
     const [x,y]=xy(e);
     if(e.type==='pointerup' && x>=0 && x<=W && y>=0 && y<=H)movePoint(p,geographicAt(x,y),'manual');
   };
   marker.addEventListener('pointermove',move);marker.addEventListener('pointerup',end);
   marker.addEventListener('pointercancel',end);marker.addEventListener('lostpointercapture',end);
 }
 function placeAt(x,y){
   if(!placing)return;
   const p=photos.find(r=>r.id===selected);setPlacement(false);
   if(p)movePoint(p,geographicAt(x,y),'manual');
 }
 function sameGps(a,b){return a?.lat===b?.lat && a?.lon===b?.lon}
 async function movePoint(p,gps,source,reversing=false){
   if(changingPoint||mapPreview||!inMapScope(p))return;
   const epoch=run,undoKey=undoScope();changingPoint=true;$('moveStatus').textContent='Сохранение…';
   try{
     let result;
     if(p.kind==='panorama'){
       const originalGps=await originalSceneGps(p);
       [result]=await tourStore.change(p.projectId,[p.id],s=>{
         if(!sameGps(s.gps,p.gps))throw Error('Координаты изменились. Откройте карту снова.');
         if(!('originalGps' in s))s.originalGps=originalGps;
         s.gps=gps;s.coordinateSource=source;
       });
     } else result=await updatePhotoGPS(p.id,p.projectId,gps,source,p.revision);
     if(reversing)undoByProject.delete(undoKey);
     else undoByProject.set(undoKey,{id:p.id,previous:p.gps,source:p.coordinateSource||p.gps?.source||'unassigned',after:result.gps,revision:result.revision});
     if(epoch!==run)return;
     photos=photos.map(r=>r.id===p.id?result:r);list();updateExport();
     if(selected===p.id)select(result,false,tours.workspaceState());else draw();
     $('moveStatus').textContent=reversing?'Перемещение отменено.':'Положение сохранено.';
   }catch(e){if(epoch===run)$('moveStatus').textContent='Ошибка сохранения. '+e.message}
   finally{changingPoint=false;$('undoMove').disabled=!undoByProject.has(undoScope())}
 }
 $('mapPlace').onclick=()=>{
   setPlacement(!placing);
   $('moveStatus').textContent=placing?'Нажмите место съёмки на карте.':'';if(placing&&isTour())workspace.scrollIntoView({block:'start'});
 };
 $('undoMove').onclick=()=>{
   const last=undoByProject.get(undoScope()),p=photos.find(r=>r.id===last?.id);
   if(!p||!sameGps(last.after,p.gps)||last.revision!==p.revision){$('moveStatus').textContent='Точка изменилась. Отмена недоступна.';return}
   movePoint(p,last.previous,last.source,true);
 };
 function editPoint(p){
  $('pointEditor').hidden=false;$('pointOCR').hidden=p.kind==='panorama';$('pointCross').hidden=!$('pointEditor').open;$('pointStatus').textContent='';
  const suggestion=!gpsOK(p)?p.coordinateSuggestion:null;let origin=suggestion?.source||null;const g=gpsOK(p)?p.gps:suggestion;
  $('pointLat').value=g?g.lat:'';$('pointLon').value=g?g.lon:'';
  $('pointSource').textContent=gpsOK(p)?'Положение точки сохранено.':suggestion?'Найдены координаты в имени файла. Сверь их со снимком.':'Координат нет. Введи их вручную или выбери центр карты.';
  $('pointLat').oninput=$('pointLon').oninput=()=>{origin=null};
  $('pointCenter').onclick=()=>{const [lon,lat]=lonlat(...center);$('pointLat').value=lat.toFixed(7);$('pointLon').value=lon.toFixed(7);origin=null;$('pointStatus').textContent='Позиция центра подставлена. Подтверди сохранение.'};
  $('pointOCR').onclick=async()=>{const key=p.id;$('pointOCR').disabled=true;$('pointStatus').textContent='Распознавание…';try{const candidate=await localOCR(p.original||p.marked);if(selected!==key)return;if(!candidate)throw Error('Координаты не распознаны. Введи вручную.');$('pointLat').value=candidate.lat;$('pointLon').value=candidate.lon;origin='ocr';$('pointStatus').textContent='Сверь распознанные координаты с фото и подтверди.'}catch(e){if(selected===key)$('pointStatus').textContent=e.message}finally{$('pointOCR').disabled=false}};
  async function commit(remove=false){if(selected!==p.id||!inMapScope(p))return;let gps=null,src='unassigned';if(!remove){const pair=parsePair($('pointLat').value,$('pointLon').value);if(!pair){$('pointStatus').textContent='Введи широту от −90 до 90 и долготу от −180 до 180.';return}src=origin==='filename'?'filename_confirmed':origin==='ocr'?'ocr_confirmed':'manual';gps={...pair,accuracy:null,altitude:null,source:src};if(gpsOK(p)&&pair.lat===p.gps.lat&&pair.lon===p.gps.lon){$('pointStatus').textContent='Координаты не изменились.';return}}
   $('pointSave').disabled=true;$('pointClear').disabled=true;
   try{await movePoint(p,gps,src)}finally{$('pointSave').disabled=false;$('pointClear').disabled=false}}
  $('pointSave').onclick=()=>commit();$('pointClear').onclick=()=>{if(confirm('Удалить координаты из карты? Сам снимок останется.'))commit(true)};
 }
 function mapDB(){if(!dbp)dbp=new Promise((ok,no)=>{const r=indexedDB.open('geo-field-map',1);let abandoned=false;GF.watchOpen(r,no,()=>{abandoned=true},'map-db');r.onupgradeneeded=()=>{if(abandoned){r.transaction.abort();return;}r.result.createObjectStore('boundaries',{keyPath:'projectId'})};r.onsuccess=()=>{if(abandoned){r.result.close();return;}r.result.onversionchange=()=>{r.result.close();dbp=null};ok(r.result)};r.onerror=()=>no(r.error);r.onblocked=()=>{abandoned=true;no(Error('Хранилище границ заблокировано. Закройте другие окна.'))}});dbp.catch(()=>{dbp=null});return dbp}
 async function boundaryRead(p){const d=await mapDB();return new Promise((ok,no)=>{const r=GF.watchTx(d.transaction('boundaries'),'boundary-read').objectStore('boundaries').get(p);r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)})}
 async function changeBoundary(pid,next,restoreIndex=null){
   const d=await mapDB();
   return new Promise((ok,no)=>{
     const tx=GF.watchTx(d.transaction('boundaries','readwrite'),'boundary-write'), store=tx.objectStore('boundaries');
     let result,failure;
     tx.oncomplete=()=>ok(result);tx.onabort=()=>no(failure||tx.error||Error('Сохранение отменено'));
     const read=store.get(pid);
     read.onsuccess=()=>{
       try{
         const old=read.result,versions=[...(old?.versions||[])];
         if(restoreIndex!==null){
           if(!Number.isInteger(restoreIndex)||!versions[restoreIndex])throw Error('Версия границы недоступна');
           next=versions.splice(restoreIndex,1)[0];
         }
         if(old?.shapes?.length)versions.push({name:old.name,shapes:old.shapes,date:old.date||null});
         result={projectId:pid,name:next.name,shapes:next.shapes,versions,date:new Date().toISOString()};
         store.put(result);
       }catch(e){failure=e;tx.abort()}
     };
   });
 }
 function renderBoundaryHistory(record){
   const versions=record?.versions||[];
   $('boundaryVersions').replaceChildren(...versions.map((v,i)=>new Option(v.name+(v.date?' · '+formatTime(v.date):''),String(i))));
   $('boundaryHistory').hidden=!versions.length;
 }
 $('restoreBoundary').onclick=async()=>{
   const p=active,epoch=run,index=$('boundaryVersions').selectedIndex;
   if(index<0||!p||mapPreview||previewTourId)return;
   try{const r=await changeBoundary(p,null,index);if(epoch!==run)return;shapes=r.shapes;renderBoundaryHistory(r);boundaryStatus(r.name);fit();updateExport()}
   catch(e){$('mapStatus').textContent=e.message}
 };
 function list(){const root=$('mapPhotoList');root.replaceChildren();let n=0;for(const p of photos){const b=document.createElement('button');b.className='secondary wide map-photo-row';const title=document.createElement('strong');title.textContent=p.kind==='panorama'?'360° · '+(p.caption||p.originalName||`Панорама ${++n}`):photoPointLabel(p);if(p.kind!=='panorama')b.title=photoDisplayName(p);const info=document.createElement('small');info.textContent=gpsOK(p)?`${p.gps.lat.toFixed(5)}, ${p.gps.lon.toFixed(5)}`:'Без координат';b.append(title,info);b.onclick=()=>pick(p,true);root.append(b)}if(!photos.length)root.textContent=previewTourId?'В этом фототуре ещё нет панорам.':'В проекте ещё нет сохранённых снимков.';$('mapStats').textContent=`${photos.filter(p=>p.kind!=='panorama').length} фото · ${photos.filter(p=>p.kind==='panorama').length} панорам · ${photos.filter(gpsOK).length} с координатами · ${photos.filter(p=>!gpsOK(p)).length} без координат`}
 function boundaryStatus(name=''){ $('boundaryStatus').textContent=shapes.length?`${name} · ${shapes.length} геометрий · локально`:'Границы не загружены';$('clearBoundary').disabled=true }
 async function open(state=null,requestedTour=null){
   const token=++run,pid=active;clearSelection();previewTourId=requestedTour||state?.previewTourId||null;const tourKey=previewTourId;mapProject=tourKey?'':pid;mapTourName='';setTourMode(!!tourKey);
   loc=recentGPS&&Date.now()-recentGPS.timestamp<30000?{...recentGPS}:null;selectLayer(state?.base||'');$('exportPanel').hidden=true;
   $('moveStatus').textContent='';$('undoMove').disabled=!undoByProject.has(undoScope());
   if(state?.layers)for(const [key,on] of Object.entries(state.layers))$(key).checked=on;
   // Tour maps never display project photos or boundaries. Keep the ordinary map unchanged.
   setSplit(tourKey?(state?.percent||38):(state?.percent||50));$('mapSettings').open=!!state?.settings;
   if(tourKey&&!state?.layers)$('showPanoPoints').checked=true;
   $('mapName').textContent=tourKey?'Фототур':project()?.name||'Нет проекта';$('mapStatus').textContent='Загрузка локальных данных…';
   photos=[];shapes=[];list();boundaryStatus();renderBoundaryHistory(null);$('boundaryInput').disabled=!!tourKey||!pid;$('exportGeoJSON').disabled=true;$('exportKML').disabled=true;resize();
   if(!tourKey&&!pid){$('mapStatus').textContent='Сначала создай проект.';fit();return;}
   const still=()=>token===run&&screen==='map'&&previewTourId===tourKey&&(tourKey||pid===active);
   let errors=[];
   if(tourKey){
     try{
       const selectedTour=await tourStore.routeById(tourKey);if(!still())return;
       if(!selectedTour)throw Error('Выбранный фототур недоступен.');
       const rows=await tourStore.list(selectedTour.projectId);if(!still())return;
       mapProject=selectedTour.projectId;mapTourName=selectedTour.name;$('mapName').textContent=mapTourName;
       const allowed=new Set((selectedTour.members||[]).filter(k=>Object.hasOwn(selectedTour.nodes||{},k)));
       photos=rows.filter(x=>x.projectId===mapProject&&allowed.has(x.id)).map(normalizePhoto);
     }catch(e){if(!still())return;errors.push(e.message);}
   }else{
     const [p,b]=await Promise.allSettled([getPhotos(pid),boundaryRead(pid)]);if(!still())return;
     if(p.status==='fulfilled')photos=p.value.filter(x=>x.projectId===pid).map(normalizePhoto).sort((a,b)=>String(b.time).localeCompare(String(a.time)));else errors.push('Не удалось прочитать снимки');
     if(b.status==='fulfilled'&&b.value){shapes=b.value.shapes||[];boundaryStatus(b.value.name);renderBoundaryHistory(b.value);}else if(b.status==='rejected')errors.push('Не удалось прочитать границы');
   }
   list();resize();fit();if(!allCoords().length&&loc){setCenter(...projectXY(loc.lon,loc.lat));zoom=17;draw()}
   $('mapStatus').textContent=errors.join('. ')||'Выберите точку на карте или в списке. Точку можно перетащить в новое место.';updateExport();const request=pendingPhotoId;pendingPhotoId=null;
   if(state?.center){setCenter(...state.center);zoom=state.zoom}
   const target=photos.find(r=>r.id===(request||state?.selected));
   if(target)select(target,!state?.center,state?.viewer);
   if(state?.focus && (target||state.focus==='map')){focusPane(state.focus);if(state.focus==='media'&&state.miniHidden&&!mapPreview){workspace.dataset.mini='hidden';syncTourButtons();resize();}}
   if(state?.detailScroll)$('mapDetail').scrollTop=state.detailScroll;draw();}
 function close(){focusPane();tours.resetMapLink();previewTourId=null;mapTourName='';run++;requestSeq++;clearSelection();setTourMode(false);$('mapMarkers').replaceChildren();$('mapPhotoList').replaceChildren();$('exportPanel').hidden=true;$('exportText').value='';pendingExport=null;base=false;for(const image of tileCache.values()){image.onload=image.onerror=null;}tileCache.clear();photos=[];shapes=[];positions=[];pointers.clear();drag=null;gesture=null;$('dragGhost')?.remove();for(const key of ['mapSavePhoto','pointOCR','pointSave','pointClear','pointCenter','mapConnectScene'])$(key).onclick=null;}
 function back(){if(workspace.dataset.focus){focusPane();return true}if(placing){setPlacement(false);return true}if($('pointEditor').open){$('pointEditor').open=false;return true}if($('mapSettings').open){$('mapSettings').open=false;return true}if(selected||!$('mapDetail').hidden){clearSelection();draw();return true}return false;}
 function updateExport(){const noData=!photos.some(gpsOK)&&!shapes.length;$('exportGeoJSON').disabled=noData;$('exportKML').disabled=noData}
 function elements(n,name){return Array.from(n.getElementsByTagNameNS('*',name))}
 function direct(n,name){return [...n.children].find(x=>x.localName===name)}
 function parseKML(text){if(/<!DOCTYPE|<!ENTITY/i.test(text))throw Error('DTD и XML-сущности не поддерживаются');const doc=new DOMParser().parseFromString(text,'application/xml');if(doc.querySelector('parsererror')||doc.documentElement.localName!=='kml')throw Error('Некорректный KML');let count=0;const out=[];function coords(n){if(!n)return [];const str=n.textContent.trim();if(!str)return [];const pairs=str.split(/\s+/).map(s=>{const parts=s.split(',');if(parts.length<2||!parts[0].trim()||!parts[1].trim())throw Error('Некорректная координата KML');const lon=Number(parts[0]),lat=Number(parts[1]);if(!valid(lon,lat))throw Error('Координаты KML должны быть в WGS 84');if(++count>50000)throw Error('Слишком много вершин (максимум 50 000)');return [lon,lat]});return pairs}function walk(n,name){if(out.length>=3000)throw Error('Слишком много геометрий (максимум 3000)');switch(n.localName){case 'Point':{const a=coords(direct(n,'coordinates'));if(a.length)out.push({type:'Point',coords:a[0],name});break}case 'LineString':case 'LinearRing':{const a=coords(direct(n,'coordinates'));if(a.length>=2)out.push({type:'LineString',coords:a,name});break}case 'Polygon':{const ringOf=b=>{const a=coords(b&&elements(b,'coordinates')[0]);if(a.length<3)return null;const p=a[0],q=a[a.length-1];if(p[0]!==q[0]||p[1]!==q[1])a.push([...p]);return a.length>=4?a:null};const outer=ringOf(direct(n,'outerBoundaryIs'));if(outer){const holes=[...n.children].filter(x=>x.localName==='innerBoundaryIs').map(ringOf).filter(Boolean);out.push({type:'Polygon',coords:[outer,...holes],name})}break}case 'MultiGeometry':for(const c of n.children)walk(c,name);break}}
  for(const p of elements(doc,'Placemark')){const name=(direct(p,'name')?.textContent||'Граница').trim().slice(0,200);for(const n of p.children)walk(n,name)}if(!out.length)throw Error('В KML не найдено точек, линий или полигонов');return out}
 // Проверяем размер записей ZIP до распаковки: обычный KMZ, без ZIP64/многотомных архивов.
 function checkZip(buf){const v=new DataView(buf);let end=-1;for(let i=buf.byteLength-22;i>=Math.max(0,buf.byteLength-65557);i--)if(v.getUint32(i,true)===0x06054b50&&i+22+v.getUint16(i+20,true)===buf.byteLength){end=i;break}if(end<0||v.getUint16(end+4,true)||v.getUint16(end+6,true))throw Error('Некорректный KMZ');const count=v.getUint16(end+10,true);let offset=v.getUint32(end+16,true),total=0;if(count>500||count===65535)throw Error('Слишком большой архив');for(let i=0;i<count;i++){if(offset+46>end||v.getUint32(offset,true)!==0x02014b50)throw Error('Некорректный каталог KMZ');const size=v.getUint32(offset+24,true);total+=size;if(size>20000000||total>50000000)throw Error('Слишком большой распакованный архив');offset+=46+v.getUint16(offset+28,true)+v.getUint16(offset+30,true)+v.getUint16(offset+32,true)}}
 async function readBoundary(file){if(file.size>20000000)throw Error('Максимальный размер файла — 20 МБ');let text;if(/\.kmz$/i.test(file.name)){const buf=await file.arrayBuffer();checkZip(buf);const zip=await JSZip.loadAsync(buf);const files=Object.values(zip.files).filter(f=>!f.dir&&/\.kml$/i.test(f.name));const entry=files.find(f=>f.name.toLowerCase()==='doc.kml')||files[0];if(!entry)throw Error('В KMZ нет файла KML');const bytes=await entry.async('uint8array');if(bytes.length>8000000)throw Error('KML слишком большой');text=new TextDecoder('utf-8').decode(bytes)}else{if(!/\.kml$/i.test(file.name))throw Error('Выбери KML или KMZ');if(file.size>8000000)throw Error('KML слишком большой');text=await file.text()}return parseKML(text)}
 $('boundaryInput').onchange=async e=>{const f=e.target.files[0],p=active,token=run;e.target.value='';if(!f||!p||previewTourId)return;if(shapes.length&&!confirm('Загрузить новые границы? Текущая версия останется в истории проекта.'))return;$('boundaryInput').disabled=true;$('mapStatus').textContent='Импорт границ…';try{const next=await readBoundary(f);if(run!==token||active!==p)return;const saved=await changeBoundary(p,{name:f.name,shapes:next});if(run!==token||active!==p)return;renderBoundaryHistory(saved);shapes=next;boundaryStatus(f.name);$('showBounds').checked=true;fit();updateExport();$('mapStatus').textContent='Границы сохранены локально. Исходный KML/KMZ не отправлен на сервер.'}catch(e){if(run===token)$('mapStatus').textContent='Ошибка импорта: '+e.message}finally{if(run===token)$('boundaryInput').disabled=false}};
 function features(){return [...shapes.map(f=>({type:'Feature',geometry:{type:f.type,coordinates:f.coords},properties:{name:f.name,kind:'boundary'}})),...photos.filter(gpsOK).map(p=>({type:'Feature',geometry:{type:'Point',coordinates:[p.gps.lon,p.gps.lat]},properties:{kind:p.kind||'photo',id:p.id,name:p.caption||p.projectName||'Фототочка',project:p.projectName,time:p.timeSource==='imported_unknown'?null:p.time,timeSource:p.timeSource||null,originalName:p.originalName||'',coordinateSource:p.coordinateSource||(p.source==='camera'?'camera_snapshot':'before_picker_unverified'),accuracy_m:p.gps.accuracy??null,heading_deg:p.heading?.value??null,heading_kind:p.heading?.kind??null,notes:p.notes||'',address:p.address||''}}))]}
 function filename(ext){return `GEO_${(mapTourName||project()?.name||'project').replace(/[^\p{L}\p{N}_.-]+/gu,'_').slice(0,65)}.${ext}`}
 let pendingExport=null;
function prepareExport(text,name,type){const blob=new Blob([text],{type});pendingExport={blob,name,text};$('exportPanel').hidden=false;$('exportText').value=text;$('exportStatus').textContent=`${name} · ${features().length} объектов. Можно сохранить в «Файлы» или скопировать текст.`;try{const file=new File([blob],name,{type});if(navigator.canShare?.({files:[file]})){navigator.share({files:[file]}).catch(e=>{if(e.name!=='AbortError')$('exportStatus').textContent='Системное меню недоступно. Нажми «Скачать файл» или скопируй текст.'});return}}catch(e){}exportBlob(blob,name)}
$('exportDownload').onclick=()=>{if(pendingExport)exportBlob(pendingExport.blob,pendingExport.name)};
$('exportCopy').onclick=async()=>{if(!pendingExport)return;try{await navigator.clipboard.writeText(pendingExport.text);$('exportStatus').textContent='Текст скопирован.'}catch(e){$('exportText').focus();$('exportText').select();$('exportStatus').textContent='Выделен текст файла. Скопируй его вручную.'}};
$('exportGeoJSON').onclick=()=>prepareExport(JSON.stringify({type:'FeatureCollection',features:features()},null,2),filename('geojson'),'application/geo+json');
 const xml=s=>String(s??'').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g,'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;');
 function kcoords(arr){return arr.map(p=>p.join(',')).join(' ')}function kgeometry(g){if(g.type==='Point')return `<Point><coordinates>${g.coordinates.join(',')}</coordinates></Point>`;if(g.type==='LineString')return `<LineString><coordinates>${kcoords(g.coordinates)}</coordinates></LineString>`;if(g.type==='Polygon'){const [outer,...holes]=g.coordinates;const ring=(r,k)=>`<${k}><LinearRing><coordinates>${kcoords(r)}</coordinates></LinearRing></${k}>`;return `<Polygon>${ring(outer,'outerBoundaryIs')}${holes.map(r=>ring(r,'innerBoundaryIs')).join('')}</Polygon>`}return ''}
 $('exportKML').onclick=()=>{const text='<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>'+xml(project()?.name)+'</name>'+features().map(f=>`<Placemark><name>${xml(f.properties.name)}</name><ExtendedData>${Object.entries(f.properties).map(([k,v])=>`<Data name="${xml(k)}"><value>${xml(v)}</value></Data>`).join('')}</ExtendedData>${kgeometry(f.geometry)}</Placemark>`).join('')+'</Document></kml>';prepareExport(text,filename('kml'),'application/vnd.google-earth.kml+xml')};
 $('mapZoomIn').onclick=()=>zoomAt(zoom+1);$('mapZoomOut').onclick=()=>zoomAt(zoom-1);$('mapFit').onclick=fit;$('mapClosePhoto').onclick=()=>{clearSelection();draw()};for(const k of ['showBounds','showPhotoPoints','showPanoPoints','showDirections'])$(k).onchange=draw;
 $('baseStyle').onchange=e=>{
   const key=e.target.value;
   if(key && !confirm('Подложка запрашивает тайлы в OpenStreetMap. Это раскрывает просматриваемый район. Подключить для этого просмотра?')){e.target.value=base||'';return}
   selectLayer(key);
 };
 $('mapLocate').onclick=()=>{const token=++requestSeq;const current=()=>token===requestSeq&&screen==='map';let finished=false,browserStarted=false;const cached=recentGPS&&Date.now()-recentGPS.timestamp<30000?recentGPS:null;
 function display(lat,lon,accuracy){loc={lat,lon,accuracy};setCenter(...projectXY(lon,lat));zoom=17;draw()}
 if(cached){display(cached.lat,cached.lon,cached.accuracy);$('mapStatus').textContent='Показана последняя позиция. Обновляем GPS…'}else $('mapStatus').textContent='Запрашиваем местоположение…';
 function ok(lat,lon,accuracy,source){if(finished||!current())return;if(!valid(lon,lat)){fallback();return}finished=true;recentGPS={lat,lon,accuracy:finite(accuracy)&&accuracy>=0?accuracy:null,timestamp:Date.now(),source};display(lat,lon,recentGPS.accuracy);$('mapStatus').textContent='GPS: '+source+(finite(accuracy)?' · ±'+Math.round(accuracy)+' м':'')+'. Местоположение телефона.'}
 function fallback(){if(finished||browserStarted||!current())return;browserStarted=true;if(!navigator.geolocation){$('mapStatus').textContent='GPS недоступен. Проверь разрешения Telegram.';return}try{navigator.geolocation.getCurrentPosition(p=>ok(p.coords.latitude,p.coords.longitude,p.coords.accuracy,'браузер'),e=>{if(!finished&&current())$('mapStatus').textContent='GPS: '+e.message+(cached?' · оставлена последняя позиция':'')+'. Проверь разрешения.'},{enableHighAccuracy:true,maximumAge:10000,timeout:15000})}catch(e){$('mapStatus').textContent='GPS: '+e.message}}
 const lm=tg?.LocationManager;if(telegramSensors()&&lm?.init&&lm?.getLocation){setTimeout(fallback,10000);try{const ask=()=>{if(!current()||finished)return;if(!lm.isLocationAvailable){fallback();return}lm.getLocation(p=>p?ok(p.latitude,p.longitude,p.horizontal_accuracy,'Telegram'):fallback())};if(lm.isInited)ask();else lm.init(ask)}catch(e){fallback()}}else fallback()};
 window.addEventListener('resize',()=>{if(screen==='map')resize()});if(window.ResizeObserver)new ResizeObserver(()=>{if(screen==='map')resize()}).observe(canvas);
 $('mapFocus').onclick=()=>focusPane(workspace.dataset.focus==='map'?'':'map');
 $('mediaFocus').onclick=()=>focusPane(workspace.dataset.focus==='media'?'':'media');
 function setSplit(value){
   const pct=isTour()?Math.max(28,Math.min(65,value)):Math.max(15,Math.min(85,value));
   workspace.style.setProperty('--split',pct+'%');divider.setAttribute('aria-valuenow',String(Math.round(pct)));
   divider.setAttribute('aria-orientation',stacked()?'horizontal':'vertical');
 }
 const stacked=()=>matchMedia('(orientation:portrait) and (max-width:900px)').matches;
 divider.onpointerdown=e=>{divider.setPointerCapture(e.pointerId);e.preventDefault()};
 divider.onpointermove=e=>{
   if(!divider.hasPointerCapture(e.pointerId))return;const r=workspace.getBoundingClientRect();
   setSplit(stacked()?100*(e.clientY-r.top)/r.height:100*(e.clientX-r.left)/r.width);
 };
 divider.onkeydown=e=>{
   if(!['ArrowLeft','ArrowUp','ArrowDown','ArrowRight','Home','End'].includes(e.key))return;
   e.preventDefault();const delta=['ArrowLeft','ArrowUp'].includes(e.key)?-5:5;
   setSplit(e.key==='Home'?15:e.key==='End'?85:Number(divider.getAttribute('aria-valuenow'))+delta);
 };
 $('pointEditor').ontoggle=()=>{
   $('pointCross').hidden=!$('pointEditor').open || $('pointEditor').hidden || mapPreview;
 };
 $('openMapSettings').onclick=()=>{const settings=$('mapSettings');settings.open=!settings.open;if(settings.open)settings.scrollIntoView({block:'start'});};
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&workspace.dataset.focus)focusPane()});
 const resizeMedia=()=>{
   const pane=$('mapDetail');if(screen!=='map'||pane.hidden)return;
   const h=pane.clientHeight-pane.querySelector('.detail-bar').offsetHeight-24;
   pane.style.setProperty('--tour-view-height',Math.max(120,h)+'px');
   tours.resize?.();
 };
 if(window.ResizeObserver)new ResizeObserver(resizeMedia).observe($('mapDetail'));
 window.addEventListener('resize',resizeMedia);
 window.addEventListener('geo-photo-updated',e=>{
   const item=e.detail;
   if(screen!=='map'||item.projectId!==mapProject)return;
   photos=photos.map(r=>r.id===item.id?item:r);
   if(selected===item.id)select(item);
 });
 window.addEventListener('geo-scene-updated',e=>{
   const item=e.detail;
   if(screen!=='map'||item?.projectId!==mapProject)return;
   photos=photos.map(r=>r.id===item.id?{...r,...item}:r);list();
   if(selected===item.id){$('mapDetailTitle').textContent=item.caption;if(!mapPreview)editPoint(item)}
   draw();
 });
 function snapshotView(){
   const layers={};for(const key of ['showBounds','showPhotoPoints','showPanoPoints','showDirections'])layers[key]=$(key).checked;
   return {center:center.slice(),zoom,selected,base,layers,previewTourId,percent:Number(divider.getAttribute('aria-valuenow')),settings:$('mapSettings').open,
     viewer:tours.workspaceState?.(),focus:workspace.dataset.focus,miniHidden:workspace.dataset.mini==='hidden',detailScroll:$('mapDetail').scrollTop};
 }
 return {open,close,back,snapshotView,selectById,resize,isTour,beginTourPick,get busy(){return changingPoint}};

})();
