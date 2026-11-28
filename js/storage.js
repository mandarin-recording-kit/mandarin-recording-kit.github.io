// IndexedDB: takes (record mode), labels (label mode). Browser only.
// Safari may clear this after about 7 days without a visit: export at the end of every session.

const DB_NAME = "mpm-kit";
const STORES = ["takes", "labels"];
let dbPromise = null;

function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        for (const s of STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s, { keyPath: "id" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(new Error(`IndexedDB could not be opened: ${req.error && req.error.message}`));
      req.onblocked = () => reject(new Error("IndexedDB is blocked by another tab of this page. Close the other tab."));
    });
  }
  return dbPromise;
}

function run(store, mode, fn) {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(store, mode);
        const req = fn(tx.objectStore(store));
        tx.oncomplete = () => resolve(req ? req.result : undefined);
        tx.onerror = () => reject(new Error(`IndexedDB ${store} ${mode} failed: ${tx.error && tx.error.message}`));
        tx.onabort = () => reject(new Error(`IndexedDB ${store} ${mode} was aborted: ${tx.error && tx.error.message}`));
      }),
  );
}

export const dbPut = (store, record) => run(store, "readwrite", (s) => s.put(record));
export const dbDelete = (store, id) => run(store, "readwrite", (s) => s.delete(id));
export const dbListPrefix = (store, prefix) => run(store, "readonly", (s) => s.getAll(IDBKeyRange.bound(prefix, `${prefix}￿`)));

export async function dbDeletePrefix(store, prefix) {
  for (const r of await dbListPrefix(store, prefix)) await dbDelete(store, r.id);
}
