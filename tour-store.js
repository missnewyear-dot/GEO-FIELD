'use strict';

// Tour metadata can be read on the map without decoding or loading any images.
// Separate stores keep the established photo and boundary databases at version 1.
const tourStore = (() => {
  let connection;
  const defaultId = pid => 'project/' + pid;
  function emptyTour(pid, name = 'Маршрут проекта', key = defaultId(pid)) {
    return {id:key,projectId:pid,name,start:null,members:[],nodes:{}};
  }
  function addMember(tour, scene, legacy = false) {
    if (tour.members.includes(scene.id)) return;
    if (scene.projectId !== tour.projectId) throw Error('Панорама из другого проекта');
    tour.members.push(scene.id);
    tour.nodes[scene.id] = {view:scene.view || {yaw:0,pitch:0,hfov:90},
      links:legacy ? scene.links || [] : [], info:legacy ? scene.info || [] : []};
    if (!tour.start) tour.start = scene.id;
  }
  function open() {
    if (!connection) {
      connection = new Promise((resolve, reject) => {
        const req = indexedDB.open('geo-field-tours', 2);let abandoned=false;GF.watchOpen(req,reject,()=>{abandoned=true},'tour-db');
        req.onblocked = () => {abandoned=true;window.dispatchEvent(new Event('tour-upgrade-blocked'));reject(Error('Закройте другие окна GEO FIELD и повторите.'));};
        req.onupgradeneeded = event => {
          if(abandoned){req.transaction.abort();return;}
          if (event.oldVersion === 0) {
            const scenes = req.result.createObjectStore('scenes', {keyPath: 'id'});
            scenes.createIndex('projectId', 'projectId');
            scenes.createIndex('importKey', ['projectId', 'hash'], {unique: true});
            req.result.createObjectStore('images');
          }
          const routes = req.result.createObjectStore('routes', {keyPath:'id'});
          routes.createIndex('projectId','projectId');
          if (event.oldVersion === 1) {
            const request = req.transaction.objectStore('scenes').getAll();
            request.onsuccess = () => {
              const groups = new Map();
              for (const scene of request.result.sort((a,b) => String(a.time).localeCompare(String(b.time)) || a.importOrder-b.importOrder || a.id.localeCompare(b.id))) {
                if (!groups.has(scene.projectId)) groups.set(scene.projectId,emptyTour(scene.projectId));
                addMember(groups.get(scene.projectId),scene,true);
              }
              for (const tour of groups.values()) routes.add(tour);
            };
          }
        };
        req.onsuccess = () => {
          if(abandoned){req.result.close();return;}
          req.result.onversionchange = () => { req.result.close(); connection = null; };
          resolve(req.result);
        };
        req.onerror = () => reject(req.error);
      }).catch(error => { connection = null; throw error; });
    }
    return connection;
  }
  async function read(store, method) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const req = method(GF.watchTx(db.transaction(store),'tour-read').objectStore(store));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  const list = project => typeof project==='string'&&project ? read('scenes',s=>s.index('projectId').getAll(project)).then(rows=>rows.filter(r=>r.projectId===project)) : Promise.resolve([]);
  const image = key => read('images', s => s.get(key));
  const findImport = (project, hash) => read('scenes', s => s.index('importKey').getKey([project, hash]));
  async function insert(scene, blobs, routeId = defaultId(scene.projectId)) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = GF.watchTx(db.transaction(['scenes', 'images','routes'], 'readwrite'),'tour-write');
      tx.oncomplete = () => resolve(scene);
      tx.onabort = () => reject(tx.error || Error('Импорт отменён'));
      tx.objectStore('scenes').add(scene);
      tx.objectStore('images').add(blobs, scene.id);
      const routes = tx.objectStore('routes');
      const request = routes.get(routeId);
      request.onsuccess = () => {
        const route = request.result || (routeId === defaultId(scene.projectId) && emptyTour(scene.projectId));
        if (!route || route.projectId !== scene.projectId) { tx.abort(); return; }
        addMember(route,scene);
        routes.put(route);
      };
    });
  }
  // Apply edits to the current records in one transaction, including both ends of a link.
  async function change(project, keys, edit) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = GF.watchTx(db.transaction('scenes', 'readwrite'),'tour-write');
      const s = tx.objectStore('scenes');
      const records = [];
      let remaining = keys.length, failure;
      tx.oncomplete = () => resolve(records);
      tx.onabort = () => reject(failure || tx.error || Error('Изменения не сохранены'));
      keys.forEach((key, index) => {
        const req = s.get(key);
        req.onsuccess = () => {
          try {
            if (req.result?.projectId !== project) throw Error('Панорама недоступна в этом проекте');
            records[index] = req.result;
            if (--remaining === 0) {
              edit(...records);
              for (const record of records) s.put(record);
            }
          } catch (error) { failure = error; tx.abort(); }
        };
      });
    });
  }
  function routeWrite(pid,key,edit) {
    if(typeof pid!=='string'||!pid||typeof key!=='string'||!key)return Promise.reject(Error('Выберите проект и тур.'));
    return open().then(db => new Promise((resolve,reject) => {
      const tx = GF.watchTx(db.transaction('routes','readwrite'),'tour-route-write'), store = tx.objectStore('routes');
      let route, failure;
      tx.oncomplete = () => resolve(route);
      tx.onabort = () => reject(failure || tx.error || Error('Тур не сохранён'));
      const req = store.get(key);
      req.onsuccess = () => {
        try {
          route = req.result || (key === defaultId(pid) && emptyTour(pid));
          if (!route || route.projectId !== pid) throw Error('Тур недоступен');
          edit(route);
          store.put(route);
        } catch (e) { failure = e; tx.abort(); }
      };
    }));
  }
  async function routes(pid) {
    if(typeof pid!=='string'||!pid)return [];
    const rows = (await read('routes',s => s.index('projectId').getAll(pid))).filter(t=>t.projectId===pid);
    if (rows.length) return rows;
    return [await routeWrite(pid,defaultId(pid),() => {})];
  }
  async function createRoute(pid,name) {
    if(typeof pid!=='string'||!pid||!String(name||'').trim())throw Error('Выберите проект и название тура.');
    const route = emptyTour(pid,name,id()), db = await open();
    return new Promise((resolve,reject) => {
      const tx = GF.watchTx(db.transaction('routes','readwrite'),'tour-create');
      tx.oncomplete = () => resolve(route);
      tx.onabort = () => reject(tx.error || Error('Тур не сохранён'));
      tx.objectStore('routes').add(route);
    });
  }
  // Independent tour catalog; legacy routes keep their existing storage owner and IDs.
  const allRoutes=()=>read('routes',s=>s.getAll());
  const allScenes=()=>read('scenes',s=>s.getAll());
  const routeById=key=>typeof key==='string'&&key?read('routes',s=>s.get(key)):Promise.resolve(null);
  function createIndependent(name){return createRoute('tour/'+id(),name);}
  // Validate every member against the actual scene store in one atomic transaction.
  function membershipBatch(pid,key,keys,include) {
    if(typeof pid!=='string'||!pid||typeof key!=='string'||!key) return Promise.reject(Error('Выберите проект и тур.'));
    const unique=[...new Set(keys)];
    if(!unique.length||unique.some(k=>typeof k!=='string'||!k))return Promise.reject(Error('Не выбраны панорамы.'));
    return open().then(db=>new Promise((resolve,reject)=>{
      const tx=GF.watchTx(db.transaction(['routes','scenes'],'readwrite'),'tour-membership-batch');
      const rs=tx.objectStore('routes'), ss=tx.objectStore('scenes');
      let route, failure, pending=unique.length+1; const records=new Map();
      tx.oncomplete=()=>resolve(route);
      tx.onabort=()=>reject(failure||tx.error||Error('Состав тура не изменён.'));
      function fail(e){failure=e;try{tx.abort();}catch{reject(e);}}
      function apply(){
        if(--pending)return;
        try{
          if(!route||route.projectId!==pid)throw Error('Тур принадлежит другому проекту.');
          for(const k of unique)if(records.get(k)?.projectId!==pid)throw Error('Панорама принадлежит другому проекту.');
          route.detached=Array.isArray(route.detached)?route.detached:[];
          if(include){for(const k of unique){if(route.members.includes(k)&&!Object.hasOwn(route.nodes,k))route.members=route.members.filter(id=>id!==k);addMember(route,records.get(k));}route.detached=route.detached.filter(k=>!unique.includes(k));}
          else{
            const remove=new Set(unique);
            route.detached=[...new Set([...route.detached,...route.members.filter(k=>remove.has(k))])];
            route.members=route.members.filter(k=>!remove.has(k));
            for(const k of unique)delete route.nodes[k];
            for(const node of Object.values(route.nodes))node.links=node.links.filter(l=>!remove.has(l.to));
            if(!route.members.includes(route.start))route.start=route.members[0]||null;
          }
          rs.put(route);
        }catch(e){fail(e);}
      }
      const request=rs.get(key);
      request.onsuccess=()=>{route=request.result||(key===defaultId(pid)?emptyTour(pid):null);apply();};
      for(const k of unique){const req=ss.get(k);req.onsuccess=()=>{records.set(k,req.result);apply();};}
    }));
  }
  function membership(pid,key,scene,include){return membershipBatch(pid,key,[scene?.id],include);}
  return {list, image, findImport, insert, change, routes, createRoute, routeWrite, membership, membershipBatch, defaultId, allRoutes, allScenes, routeById, createIndependent};
})();

async function originalSceneGps(scene) {
  if (Object.hasOwn(scene,'originalGps')) return scene.originalGps;
  if (scene.coordinateSource === 'exif') return scene.gps || null;
  const image = await tourStore.image(scene.id);
  if (!image?.original) return null;
  return (await readExif(image.original)).gps || null;
}

function signedYaw(angle) { return ((angle + 180) % 360 + 360) % 360 - 180; }

function geoLeg(a, b) {
  if (!a.gps || !b.gps) return null;
  const rad = Math.PI / 180;
  const lat1 = a.gps.lat * rad, lat2 = b.gps.lat * rad;
  const delta = signedYaw(b.gps.lon - a.gps.lon) * rad;
  const h = Math.sin((lat2 - lat1) / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(delta / 2) ** 2;
  const east = Math.sin(delta) * Math.cos(lat2);
  const north = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(delta);
  return {distance: 12742000 * Math.asin(Math.sqrt(Math.min(1, h))), bearing: Math.atan2(east, north) / rad};
}

function arrowPosition(link,source,target) {
  if (link.placement !== 'bearing') return link;
  const leg = geoLeg(source,target);
  const knownNorth = source.northSource && !/магнит|неизвест/.test(source.northSource);
  const yaw = knownNorth && leg && leg.distance > 0.1 ? signedYaw(leg.bearing - source.north) : (source.view?.yaw || 0);
  return {...link,yaw,pitch:0};
}

function linkScenes(pid,routeId,from,to,aim) {
  if (from === to) throw Error('Выберите другую панораму');
  return tourStore.routeWrite(pid,routeId,route => {
    const a = route.nodes[from], b = route.nodes[to];
    if (!a || !b) throw Error('Сначала включите обе панорамы в выбранный тур');
    function upsert(node,target,point) {
      const existing = node.links.find(link => link.to === target);
      if (existing && !point) return;
      const link = point ? {...point,placement:'manual'} : {pitch:0,yaw:0,placement:'bearing'};
      if (existing) Object.assign(existing,link);
      else node.links.push({to:target,...link});
    }
    upsert(a,to,aim);
    upsert(b,from);
  });
}
