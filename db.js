// Stockage local (IndexedDB). Chaque enregistrement a un id unique et une date
// de mise à jour, ce qui servira à la synchronisation PC / téléphone (étape 4).
const DB = (() => {
  const NAME = 'carnet-csm';
  const VERSION = 2;
  const STORES = ['catches', 'spots', 'species', 'photos', 'meta', 'outings'];
  let dbp;

  function open() {
    if (!dbp) {
      dbp = new Promise((resolve, reject) => {
        const req = indexedDB.open(NAME, VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          for (const s of STORES) {
            if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: 'id' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return dbp;
  }

  async function tx(store, mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction(store, mode);
      const s = t.objectStore(store);
      const out = fn(s);
      t.oncomplete = () => resolve(out && 'result' in out ? out.result : out);
      t.onerror = () => reject(t.error);
    });
  }

  const uid = () => (crypto.randomUUID ? crypto.randomUUID()
    : Date.now().toString(36) + Math.random().toString(36).slice(2));

  return {
    uid,
    async all(store, includeDeleted = false) {
      const rows = await tx(store, 'readonly', s => s.getAll());
      return includeDeleted ? rows : rows.filter(r => !r.deleted);
    },
    get: (store, id) => tx(store, 'readonly', s => s.get(id)),
    async put(store, obj) {
      obj.id = obj.id || uid();
      obj.updatedAt = new Date().toISOString();
      if (store !== 'meta') obj._dirty = true;   // à envoyer à la prochaine synchro
      await tx(store, 'readwrite', s => s.put(obj));
      if (store !== 'meta' && typeof Sync !== 'undefined') Sync.soon();
      return obj;
    },
    // Suppression "douce" : on garde une trace pour que la synchro la propage.
    async remove(store, id) {
      const obj = await this.get(store, id);
      if (obj) { obj.deleted = true; await this.put(store, obj); }
    },
    async bulkPut(store, rows) {
      await tx(store, 'readwrite', s => rows.forEach(r => s.put(r)));
    },
  };
})();
