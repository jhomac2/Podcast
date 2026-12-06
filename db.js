'use strict';
// Guardado local en el navegador (IndexedDB): episodios, imágenes/música y pedazos de audio.
window.PA = window.PA || {};
PA.DB = (() => {
  const NAME = 'podcast-animado';
  const VER = 1;
  let dbp = null;

  function open() {
    if (dbp) return dbp;
    dbp = new Promise((resolve, reject) => {
      const r = indexedDB.open(NAME, VER);
      r.onupgradeneeded = () => {
        const d = r.result;
        if (!d.objectStoreNames.contains('projects')) d.createObjectStore('projects', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('media')) d.createObjectStore('media');
        if (!d.objectStoreNames.contains('chunks')) d.createObjectStore('chunks');
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    return dbp;
  }

  function run(stores, mode, fn) {
    return open().then(d => new Promise((resolve, reject) => {
      const t = d.transaction(stores, mode);
      let out;
      const req = fn(t);
      if (req) req.onsuccess = () => { out = req.result; };
      t.oncomplete = () => resolve(out);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error || new Error('Guardado cancelado'));
    }));
  }

  const pad = n => String(n).padStart(7, '0');
  const takeRange = (pid, take) => IDBKeyRange.bound(`${pid}|${pad(take)}|`, `${pid}|${pad(take)}|￿`);
  const pidRange = pid => IDBKeyRange.bound(pid + '|', pid + '|￿');

  // Las imágenes y audios se guardan aparte, una sola vez, para que guardar el episodio sea rápido.
  const blobKeys = new WeakMap(); // blob -> {pid: key}
  function keyFor(blob, pid, toWrite) {
    let m = blobKeys.get(blob);
    if (!m) { m = {}; blobKeys.set(blob, m); }
    if (!m[pid]) {
      m[pid] = `${pid}|${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
      toWrite.push([m[pid], blob]);
    }
    return m[pid];
  }
  function pack(v, pid, toWrite, used) {
    if (v instanceof Blob) { const k = keyFor(v, pid, toWrite); used.add(k); return { __media: k }; }
    if (Array.isArray(v)) return v.map(x => pack(x, pid, toWrite, used));
    if (v && typeof v === 'object') { const o = {}; for (const k in v) if (v[k] !== undefined) o[k] = pack(v[k], pid, toWrite, used); return o; }
    return v;
  }
  function collect(v, out) {
    if (Array.isArray(v)) v.forEach(x => collect(x, out));
    else if (v && typeof v === 'object') { if (v.__media) out.push(v.__media); else for (const k in v) collect(v[k], out); }
    return out;
  }
  function unpack(v, map, pid) {
    if (Array.isArray(v)) return v.map(x => unpack(x, map, pid));
    if (v && typeof v === 'object') {
      if (v.__media) {
        const b = map.get(v.__media) || null;
        if (b) { let m = blobKeys.get(b); if (!m) { m = {}; blobKeys.set(b, m); } m[pid] = v.__media; }
        return b;
      }
      const o = {}; for (const k in v) o[k] = unpack(v[k], map, pid); return o;
    }
    return v;
  }

  return {
    async saveProject(p) {
      const toWrite = [], used = new Set();
      const rec = pack(p, p.id, toWrite, used);
      const existing = await run(['media'], 'readonly', t => t.objectStore('media').getAllKeys(pidRange(p.id)));
      await run(['projects', 'media'], 'readwrite', t => {
        const ms = t.objectStore('media');
        toWrite.forEach(([k, b]) => ms.put(b, k));
        (existing || []).forEach(k => { if (!used.has(k)) ms.delete(k); });
        return t.objectStore('projects').put(rec);
      });
    },
    async getProject(id) {
      const rec = await run(['projects'], 'readonly', t => t.objectStore('projects').get(id));
      if (!rec) return null;
      const keys = collect(rec, []);
      const map = new Map();
      await run(['media'], 'readonly', t => {
        const ms = t.objectStore('media');
        keys.forEach(k => { const r = ms.get(k); r.onsuccess = () => { if (r.result) map.set(k, r.result); }; });
      });
      return unpack(rec, map, id);
    },
    listProjects: () => run(['projects'], 'readonly', t => t.objectStore('projects').getAll()),
    async getMedia(key) { return key ? run(['media'], 'readonly', t => t.objectStore('media').get(key)) : null; },
    async deleteProject(id) {
      await run(['projects', 'media', 'chunks'], 'readwrite', t => {
        t.objectStore('projects').delete(id);
        t.objectStore('media').delete(pidRange(id));
        t.objectStore('chunks').delete(pidRange(id));
      });
    },
    putChunk: (pid, take, idx, buf) => run(['chunks'], 'readwrite', t => t.objectStore('chunks').put(buf, `${pid}|${pad(take)}|${pad(idx)}`)),
    getTakeChunks: (pid, take) => run(['chunks'], 'readonly', t => t.objectStore('chunks').getAll(takeRange(pid, take))),
    deleteTake: (pid, take) => run(['chunks'], 'readwrite', t => t.objectStore('chunks').delete(takeRange(pid, take))),
    async takesWithChunks(pid) {
      const keys = await run(['chunks'], 'readonly', t => t.objectStore('chunks').getAllKeys(pidRange(pid)));
      const set = new Set();
      (keys || []).forEach(k => set.add(parseInt(String(k).split('|')[1], 10)));
      return [...set].sort((a, b) => a - b);
    }
  };
})();
