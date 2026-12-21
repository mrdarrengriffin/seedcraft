// pack-store.js — the visitor's data packs, kept in this browser (IndexedDB "seedcraft-datapacks") so a link can name them
// (#packs=<id>,<id>: in load order, the last on top) and they're still there next visit. Nothing is uploaded: a pack comes
// from the visitor's own file, folder or world, and stays here until they remove it.
//
//   const id = await putPack(pack)     // datapack.js readPack(): {name, meta, files}; → its id (a hash of its files)
//   const packs = await getPacks(ids)  // the packs, in the order asked (a missing one: null)
//   await listPacks() / deletePack(id)
const DB = 'seedcraft-datapacks', STORE = 'packs';
let dbP = null;
function db() {
    return dbP ??= new Promise((res, rej) => {
        const r = indexedDB.open(DB, 1);
        r.onupgradeneeded = () => r.result.createObjectStore(STORE, {keyPath: 'id'});
        r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
}
const tx = async (mode, fn) => { const d = await db(); return new Promise((res, rej) => { const t = d.transaction(STORE, mode), q = fn(t.objectStore(STORE)); t.oncomplete = () => res(q?.result); t.onerror = () => rej(t.error); }); };

/** A pack's id: the first 16 hex digits of a SHA-256 over its files (sorted names, each name then its bytes). The same pack
 *  from a zip or a folder gets the same id, so a link names the pack, not how it arrived. */
export async function packId(pack) {
    const enc = new TextEncoder(), names = [...pack.files.keys()].sort(), parts = [];
    for (const n of names) { parts.push(enc.encode(n + '\0')); parts.push(pack.files.get(n)); }
    const all = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
    let o = 0; for (const p of parts) { all.set(p, o); o += p.length; }
    return [...new Uint8Array(await crypto.subtle.digest('SHA-256', all))].slice(0, 8).map(b => b.toString(16).padStart(2, '0')).join('');
}
/** Keep a pack; → its id. */
export async function putPack(pack) {
    const id = await packId(pack);
    await tx('readwrite', s => s.put({id, name: pack.name, meta: pack.meta, files: pack.files, added: Date.now()}));
    return id;
}
/** The packs of these ids, in that order ({id, name, meta, files} or null where this browser hasn't got it). */
export async function getPacks(ids) {
    if (!ids.length) return [];
    return Promise.all(ids.map(id => tx('readonly', s => s.get(id)).then(p => p ?? null, () => null)));
}
/** Every pack kept here: [{id, name, meta, added}] (without their files), newest first. */
export async function listPacks() {
    const all = await tx('readonly', s => s.getAll()).catch(() => []);
    return (all ?? []).map(({id, name, meta, added}) => ({id, name, meta, added})).sort((a, b) => b.added - a.added);
}
export const deletePack = id => tx('readwrite', s => s.delete(id));
export {packIdsOf} from './pack-ids.js';
