// Garde le son de chaque motif sur l'appareil, pour le réentendre sans réseau ni serveur.
const STORE = 'sons';
const open = () => new Promise((ok, no) => {
  const r = indexedDB.open('sable', 1);
  r.onupgradeneeded = () => r.result.createObjectStore(STORE);
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
async function run(mode, act) {
  const db = await open();
  try {
    return await new Promise((ok, no) => {
      const t = db.transaction(STORE, mode), q = act(t.objectStore(STORE));
      t.oncomplete = () => ok(q.result); t.onerror = t.onabort = () => no(t.error);
    });
  } finally { db.close(); }
}

/** Les octets plutôt que le Blob : Safari perd parfois les Blob enregistrés. */
export async function put(id, blob) {
  const buf = await blob.arrayBuffer();
  await run('readwrite', (s) => s.put({ buf, type: blob.type }, id));
  navigator.storage?.persist?.(); // demande au navigateur de ne pas faire le ménage tout seul
}
export const get = async (id) => { const r = await run('readonly', (s) => s.get(id)); return r ? new Blob([r.buf], { type: r.type }) : null; };
/** Efface les sons des motifs supprimés. */
export const prune = (ids) => run('readwrite', (s) => { const q = s.getAllKeys(); q.onsuccess = () => q.result.forEach((k) => { if (!ids.includes(k)) s.delete(k); }); return q; });
