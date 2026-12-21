// pack-ids.js — the data packs a link names: #packs=<id>,<id> (pack-store.js ids, in load order, the last on top). On its own
// so the Explorer's start can read the link without loading the pack store.
export const packIdsOf = params => (params.get('packs') ?? '').split(',').filter(s => /^[0-9a-f]{16}$/.test(s));
