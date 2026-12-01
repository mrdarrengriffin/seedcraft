// attach.js — optional: when this page runs as a claude.ai artifact with the `db` and `assets` capabilities, an editor can
// attach a game-data bundle (the files extracted from their own jar) so every viewer's explorer uses it. Everywhere else
// (localhost, a static host) window.claude doesn't exist and none of this shows.
const isId = v => typeof v === 'string' && /^[0-9a-f]{32}$/.test(v);
let dbP = null;
const getDb = () => dbP ??= (async () => { try { return await window.claude?.use?.('db') ?? null; } catch { return null; } })();

/** The asset id of the game data attached to this page, or null. */
export async function attachedDataId() {
    const db = await getDb(); if (!db) return null;
    try { const s = await db.doc('gamedata/current').get(); const d = s.exists ? s.data() : null; return isId(d?.id) ? d.id : null; } catch { return null; }
}

/** Wire the "Attach to this page" controls of the Game Data screen. els: {box, status, pick, file, remove}. */
export async function initAttach(els) {
    const db = await getDb(); if (!db) return;
    const ref = db.doc('gamedata/current');
    let cur = null, assets = null;
    const status = t => { els.status.textContent = t; };
    const show = () => {
        if (cur && isId(cur.id)) {
            const when = cur.uploadedAt ? new Date(cur.uploadedAt).toLocaleDateString() : '';
            status('Game data is attached to this page' + (cur.version ? ` (version ${String(cur.version).slice(0, 40)})` : '') + (when ? `, added ${when}` : '') + '. Every visitor\'s explorer uses it.');
        } else status(assets ? 'No game data attached yet. Attach your jar and every visitor\'s explorer will use its textures, structures and world generator.' : 'No game data is attached to this page.');
        els.remove.hidden = !(assets && cur && isId(cur.id));
        els.pick.hidden = !assets;
    };
    els.box.hidden = false;
    try { const snap = await ref.get(); cur = snap.exists ? snap.data() : null; } catch (e) { status(`Could not read the attached game data (${e?.code ?? 'error'}).`); return; }
    try { assets = await window.claude.use('assets'); } catch { assets = null; }
    show();
    els.pick.addEventListener('click', () => els.file.click());
    els.file.addEventListener('change', async () => {
        const file = els.file.files[0]; els.file.value = '';
        if (!file || !assets) return;
        els.pick.disabled = true;
        try {
            const {loadGameFiles, packBundle} = await import('./jar.js');
            const r = await loadGameFiles({file, onProgress: status});
            status(`Packing ${r.files.size} files…`);
            const blob = await packBundle(r.files, {version: r.version});
            status(`Uploading ${(blob.size / 1e6).toFixed(1)} MB to this page…`);
            const up = await assets.upload(blob, {type: 'application/json'});
            const prev = cur?.id;
            cur = {id: up.id, version: String(r.version).slice(0, 40), bytes: up.sizeBytes, files: r.files.size, uploadedAt: new Date().toISOString()};
            await ref.set(cur);
            if (isId(prev) && prev !== up.id) { try { await assets.delete(prev); } catch { /* an orphan; harmless */ } }
            show();
        } catch (e) {
            status('That didn\'t work: ' + (e?.code === 'too_large' ? 'the packed data is over the size limit' : e?.code === 'not_granted' ? 'only editors can attach files' : e?.message ?? e?.code ?? 'unknown error') + '.');
        } finally { els.pick.disabled = false; }
    });
    els.remove.addEventListener('click', async () => {
        if (!cur) return;
        const id = cur.id;
        try { await ref.delete(); cur = null; if (isId(id)) await assets.delete(id); show(); } catch (e) { status(`Could not remove it (${e?.code ?? 'error'}).`); }
    });
}
