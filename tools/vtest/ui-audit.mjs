// ui-audit.mjs — checks the rendered interface against the design system in demo/ui.css.
//
//   node tools/vtest/ui-audit.mjs [--base http://localhost:8766/demo/] [--profile <chrome profile dir>] [--verbose]
//                                 [--only 1400x850@1,390x844@1.5,...] [--json out.json] [--inject '<css>' (self-test: should fail)]
//
// For each configuration (viewport × deviceScaleFactor × pointer × game data not yet loaded / loaded) it loads the app in
// headless Chrome, opens every panel section (the sheet fully open on narrow screens), and lists every visible interactive
// element with its height, font size and font family. It fails when
//   - a control's height isn't the control height (28 px; 40 px on coarse pointers), or 32 px (44 coarse) for map zoom,
//   - any visible text's font size isn't 12, 13 or 15 px, or its family isn't the UI font (the F3 overlay is exempt — it is the
//     game's font by design — and so is the site's top bar on /explorer/, which follows src/styles/site.css),
//   - any computed colour (text, background, border, outline) isn't one of the :root colour tokens (or transparent).
// Exit code 1 on any failure. Needs a server for the app (python serve.py 8766) and Chrome.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const BASE = arg('--base', process.env.BASE ?? 'http://localhost:8766/demo/');
const PROFILE = arg('--profile', process.env.PROFILE ?? path.join(process.env.TEMP ?? os.tmpdir(), 'seedcraft-cdp-steps'));
const VERBOSE = process.argv.includes('--verbose');
const PORT = Number(arg('--port', 9351));
const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const ALL = [];
for (const [w, h] of [[1400, 850], [390, 844]]) for (const dsf of [1, 1.5]) for (const coarse of w < 700 ? [false, true] : [false]) for (const data of ['not loaded', 'loaded']) ALL.push({w, h, dsf, coarse, data});
const only = arg('--only', '')?.split(',').filter(Boolean);
const CONFIGS = only?.length ? ALL.filter(c => only.includes(`${c.w}x${c.h}@${c.dsf}`) || only.includes(`${c.w}x${c.h}@${c.dsf}${c.coarse ? 'c' : ''}`)) : ALL;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist',
    '--window-size=1400,850', `--user-data-dir=${PROFILE}`, 'about:blank']);
let ws;
for (let i = 0; i < 60 && !ws; i++) { await sleep(250); try { const t = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); const p = t.find(x => x.type === 'page'); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); } catch { /* not up yet */ } }
await new Promise(r => ws.onopen = r);
let id = 0; const pending = new Map(), errors = [];
ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
    if (m.method === 'Runtime.exceptionThrown') errors.push('exception: ' + (m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text).slice(0, 300));
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push('console.error: ' + m.params.args.map(a => a.value ?? a.description).join(' ').slice(0, 300));
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errors.push('log: ' + m.params.entry.text.slice(0, 300));
};
const send = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({id: i, method, params})); });
const ev = async expr => { const r = await send('Runtime.evaluate', {expression: expr, awaitPromise: true, returnByValue: true}); if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 500)); return r.result?.result?.value; };
await send('Runtime.enable'); await send('Page.enable'); await send('Log.enable');

// ---- the check, run in the page ----------------------------------------------------------------------------------------------
const AUDIT = String(() => {
    const root = document.documentElement, cs = getComputedStyle(root);
    // colour tokens: every :root custom property that resolves to a colour
    const probe = document.createElement('i'); document.body.append(probe);
    const tokens = new Map([['rgba(0, 0, 0, 0)', 'transparent']]);
    for (const sheet of document.styleSheets) for (const rule of sheet.cssRules) if (rule.selectorText === ':root') for (const prop of rule.style) {
        if (!prop.startsWith('--')) continue;
        probe.style.color = ''; probe.style.color = `var(${prop})`;
        const v = getComputedStyle(probe).color;
        if (probe.style.color && v && CSS.supports('color', cs.getPropertyValue(prop).trim())) tokens.set(v, prop);
    }
    probe.remove();
    const coarse = matchMedia('(pointer: coarse)').matches, H = coarse ? 40 : 28, HZ = coarse ? 44 : 32;
    const uiFont = getComputedStyle(document.body).fontFamily;
    // (the site's top bar, src/components/SiteBar.astro, and its tools menu follow the site's type scale: 14 px from 720 px)
    const exempt = el => el.closest('#view, #f3, .site-bar, #tools-menu, script, style, #hover, #seedHelp');
    const visible = el => el.checkVisibility?.({checkOpacity: false, checkVisibilityCSS: true}) !== false && el.getClientRects().length > 0;
    const name = el => {
        const c = el.closest('.field, .check');
        const t = (el.getAttribute('aria-label') || el.id || el.textContent || el.placeholder || el.type || '').trim().replace(/\s+/g, ' ').slice(0, 34);
        return `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${c && c !== el ? ' in .' + c.className.split(' ')[0] : ''} "${t}"`;
    };
    const fails = [], controls = [];
    const fs = new Map(), fams = new Map(), colours = new Map();
    // interactive elements
    for (const el of document.querySelectorAll('button, input:not([type=hidden]), select, summary, a[href], textarea, [tabindex]:not([tabindex="-1"])')) {
        if (exempt(el)) continue;
        const box = el.closest('.field, .check') ?? el;
        if (!visible(box)) continue;
        if (el.matches('a') && el.closest('.prose, .note')) { controls.push({name: name(el), h: '(inline link)', fs: getComputedStyle(el).fontSize, fam: 'ui'}); continue; }
        const r = box.getBoundingClientRect(), s = getComputedStyle(el);
        const want = el.closest('#mapctl, #panelBtn') ? HZ : H, ok = Math.abs(r.height - want) < 0.5;
        controls.push({name: name(el), h: +r.height.toFixed(2), w: +r.width.toFixed(2), fs: s.fontSize, fam: s.fontFamily === uiFont ? 'ui' : s.fontFamily, ok});
        if (!ok) fails.push(`height ${r.height.toFixed(2)} (want ${want}): ${name(el)}`);
    }
    // every visible element: text size and family, colours
    const SIZES = ['12px', '13px', '15px'];
    for (const el of document.body.querySelectorAll('*')) {
        if (exempt(el) || !visible(el)) continue;
        const s = getComputedStyle(el);
        const hasText = [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) || (el.matches('input:not([type=checkbox]):not([type=range]):not([type=file]), select') && (el.value || el.placeholder));
        if (hasText) {
            fs.set(s.fontSize, (fs.get(s.fontSize) ?? 0) + 1); fams.set(s.fontFamily, (fams.get(s.fontFamily) ?? 0) + 1);
            if (!SIZES.includes(s.fontSize)) fails.push(`font-size ${s.fontSize}: ${name(el)}`);
            if (s.fontFamily !== uiFont) fails.push(`font-family ${s.fontFamily}: ${name(el)}`);
        }
        const check = (what, v) => {
            // map data colours: structure legend dots (fill, or ring for underground ones) and biome swatches (finder.js)
            const legend = (el.matches('.list .dot') && /background-color|border-/.test(what)) || (el.matches('.fl-sw') && what === 'background-color');
            colours.set(v, tokens.get(v) ?? (legend ? '(+ legend dots and biome swatches: map data colours, exempt)' : '(not a token)'));
            if (!tokens.has(v) && !legend) fails.push(`${what} ${v}: ${name(el)}`);
        };
        if (hasText || el.matches('input, select, button')) check('color', s.color);
        check('background-color', s.backgroundColor);
        for (const side of ['Top', 'Right', 'Bottom', 'Left']) if (parseFloat(s[`border${side}Width`]) > 0 && s[`border${side}Style`] !== 'none') check(`border-${side.toLowerCase()}-color`, s[`border${side}Color`]);
        if (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) check('outline-color', s.outlineColor);
    }
    const wm = document.querySelector('.site-bar .wordmark canvas'), wr = wm?.getBoundingClientRect();
    const icons = [...document.querySelectorAll('img.icon')].filter(visible).map(i => i.getBoundingClientRect().width * devicePixelRatio);
    return {coarse, dpr: devicePixelRatio, uiFont, controls, fails, fontSizes: Object.fromEntries(fs), families: Object.fromEntries(fams),
        colours: Object.fromEntries(colours), tokens: tokens.size,
        wordmark: wm && visible(wm) ? {devPxPerFontPx: wm.height / 8, drawnAtDevicePixels: wm.width === Math.round(wr.width * devicePixelRatio)} : null,
        iconDevicePx: [...new Set(icons.map(v => +v.toFixed(1)))], ready: !!globalThis.__app?.ready, narrow: root.classList.contains('narrow')};
});

let failed = 0;
const report = [];
for (const c of CONFIGS) {
    errors.length = 0;
    await send('Emulation.setDeviceMetricsOverride', {width: c.w, height: c.h, deviceScaleFactor: c.dsf, mobile: c.coarse});
    await send('Emulation.setTouchEmulationEnabled', {enabled: c.coarse, maxTouchPoints: c.coarse ? 5 : 1});
    await send('Emulation.setEmulatedMedia', {features: [{name: 'pointer', value: c.coarse ? 'coarse' : 'fine'}, {name: 'hover', value: c.coarse ? 'none' : 'hover'}]}).catch(() => {});
    await send('Page.navigate', {url: 'about:blank'}); await sleep(200);
    await send('Page.navigate', {url: BASE + '#seed=1'});
    if (c.data === 'not loaded') { for (let i = 0; i < 40 && !(await ev('!!document.getElementById("panel")').catch(() => false)); i++) await sleep(50); await sleep(150); }
    else { for (let i = 0; i < 90 && !(await ev('!!globalThis.__app?.ready && document.getElementById("structList").children.length > 0').catch(() => false)); i++) await sleep(500); await sleep(800); }
    // open everything: the panel (or, on narrow screens, the sheet: closed first, so the map overlays are checked, then fully
    // open), every section; the results of the passes are merged
    const passes = (await ev(`document.documentElement.classList.contains('narrow')`)) ? ['peek', 'full'] : ['side'];
    let r = null;
    for (const pass of passes) {
        await ev(`(() => { const narrow = ${pass !== 'side'}; if (narrow) { document.body.dataset.sheet = '${pass}'; document.body.classList.toggle('panel-open', ${pass === 'full'}); } else globalThis.__ui?.setPanel(true);
            for (const d of document.querySelectorAll('details.sec')) d.open = true; return 1; })()`);
        await sleep(400);
        if (arg('--inject')) await ev(`(() => { const st = document.createElement('style'); st.textContent = ${JSON.stringify(arg('--inject', ''))}; document.head.append(st); return 1; })()`);
        const p = await ev(`(${AUDIT})()`);
        if (!r) r = p;
        else { r.controls.push(...p.controls); r.fails.push(...p.fails); for (const k of ['fontSizes', 'families']) for (const [f, n] of Object.entries(p[k])) r[k][f] = (r[k][f] ?? 0) + n;
            Object.assign(r.colours, p.colours); r.iconDevicePx = [...new Set([...r.iconDevicePx, ...p.iconDevicePx])]; }
    }
    const label = `${c.w}×${c.h} DSF ${c.dsf}${c.coarse ? ' coarse pointer' : ''} · data ${c.data}${r.ready !== (c.data === 'loaded') ? ` (ready=${r.ready})` : ''}`;
    const fails = [...r.fails, ...errors.filter(e => !/favicon/.test(e)).map(e => 'console: ' + e)];
    if (c.data === 'not loaded' && r.ready) fails.push('expected the game data not to be loaded yet');
    failed += fails.length;
    const heights = {}; for (const k of r.controls) if (typeof k.h === 'number') heights[k.h] = (heights[k.h] ?? 0) + 1;
    console.log(`\n== ${label}: ${fails.length ? 'FAIL (' + fails.length + ')' : 'PASS'}`);
    console.log(`   pointer ${r.coarse ? 'coarse' : 'fine'} · ${r.narrow ? 'narrow (sheet)' : 'wide (side panel)'} · ${r.controls.length} controls · heights ${JSON.stringify(heights)}`);
    console.log(`   font sizes ${JSON.stringify(r.fontSizes)} · families ${Object.keys(r.families).map(f => f === r.uiFont ? 'UI font' : f).join(', ')}`);
    console.log(`   ${Object.keys(r.colours).length} distinct computed colours → ${[...new Set(Object.values(r.colours))].join(' ')} (${r.tokens} tokens defined)`);
    console.log(`   wordmark ${r.wordmark ? `${r.wordmark.devPxPerFontPx} device px per font px, canvas drawn 1:1: ${r.wordmark.drawnAtDevicePixels}` : 'hidden (narrow)'} · item icons ${r.iconDevicePx.join(', ')} device px${passes.length > 1 ? ' · passes: sheet closed + sheet open' : ''}`);
    if (VERBOSE) for (const k of r.controls) console.log(`     ${k.ok === false ? 'X' : ' '} ${String(k.h).padStart(6)}  ${k.fs.padEnd(5)} ${k.fam.padEnd(3)} ${k.name}`);
    for (const f of fails.slice(0, 40)) console.log('   ✗ ' + f);
    if (fails.length > 40) console.log(`   … ${fails.length - 40} more`);
    report.push({config: label, ...r, fails});
}
if (arg('--json')) fs.writeFileSync(arg('--json'), JSON.stringify(report, null, 1));
console.log(`\n${failed ? 'FAILED: ' + failed + ' problem(s)' : 'ALL PASS'} across ${CONFIGS.length} configurations`);
chrome.kill(); await new Promise(r => { chrome.once("exit", r); setTimeout(r, 5000); }); process.exit(failed ? 1 : 0);
