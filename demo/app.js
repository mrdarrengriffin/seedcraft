// app.js — the entry point: build the interface (ui.js), then start the explorer (main.js), which looks its controls up by id.
import './ui.js';
import './finder.js';   // structure and biome finder (its sections in the panel, map overlays: main.js hooks)
import {attachedDataId} from './attach.js';

// Game data attached to this page (claude.ai artifact with db + assets): handed to main.js as #data=<asset id>, as a link would.
if (window.claude?.use && !new URLSearchParams(location.hash.slice(1)).has('data')) {
    const id = await Promise.race([attachedDataId(), new Promise(r => setTimeout(() => r(null), 2500))]);
    if (id) {
        const p = new URLSearchParams(location.hash.slice(1)); p.set('data', id);
        try { history.replaceState(null, '', '#' + p); } catch { location.hash = p.toString(); }
    }
}
await import('./main.js');
