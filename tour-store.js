'use strict';

// Tour metadata can be read on the map without decoding or loading any images.
// Separate stores keep the established photo and boundary databases at version 1.
const tourStore = (() => {
  let connection;
  function open() {
    if (!connection) {
      connection = new Promise((resolve, reject) => {
        const req = indexedDB.open('geo-field-tours', 1);
        req.onupgradeneeded = () => {
          const scenes = req.result.createObjectStore('scenes', {keyPath: 'id'});
          scenes.createIndex('projectId', 'projectId');
          scenes.createIndex('importKey', ['projectId', 'hash'], {unique: true});
          req.result.createObjectStore('images');
        };
        req.onsuccess = () => {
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
      const req = method(db.transaction(store).objectStore(store));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  const list = project => read('scenes', s => s.index('projectId').getAll(project));
  const image = key => read('images', s => s.get(key));
  const findImport = (project, hash) => read('scenes', s => s.index('importKey').getKey([project, hash]));
  async function insert(scene, blobs) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['scenes', 'images'], 'readwrite');
      tx.oncomplete = () => resolve(scene);
      tx.onabort = () => reject(tx.error || Error('Импорт отменён'));
      tx.objectStore('scenes').add(scene);
      tx.objectStore('images').add(blobs, scene.id);
    });
  }
  // Apply edits to the current records in one transaction, including both ends of a link.
  async function change(project, keys, edit) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('scenes', 'readwrite');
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
  return {list, image, findImport, insert, change};
})();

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

// Store each arrow in image coordinates. Recalibrating north does not move hand-placed arrows.
function linkScenes(project, from, to, aim) {
  if (from === to) throw Error('Выберите другую панораму');
  return tourStore.change(project, [from, to], (a, b) => {
    function upsert(source, target, point) {
      let arrow = source.links.find(link => link.to === target.id);
      if (arrow && !point) return;
      const leg = geoLeg(source, target);
      const yaw = leg && leg.distance > 0.1 ? signedYaw(leg.bearing - source.north) : source.view.yaw;
      const position = point ? {...point, placement: 'manual'} : {pitch: 0, yaw, placement: 'bearing'};
      if (arrow) Object.assign(arrow, position);
      else source.links.push({to: target.id, ...position});
    }
    upsert(a, b, aim);
    upsert(b, a);
  });
}
