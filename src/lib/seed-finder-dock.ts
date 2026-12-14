// src/lib/seed-finder-dock.ts — the Seed finder on a phone (#43): a bar at the bottom of the screen with Search (Stop while
// one runs) and how many matches or places there are, which jumps to them, so the editor, Search and the results are never a
// long scroll apart. It drives the page's own buttons; it hides while the Search panel itself is on screen, and on wide
// screens (CSS), where Search sits beside the editor.
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export function startDock() {
    const dock = $('dock'), go = $<HTMLButtonElement>('dockGo'), jump = $<HTMLButtonElement>('dockJump'), label = $('dockCount');
    const my = () => !$('mySeed').hidden;
    let panelInView = false;
    function update() {
        const m = my();
        const start = $<HTMLButtonElement>(m ? 'myGo' : 'go'), stop = $<HTMLButtonElement>(m ? 'myStop' : 'stop');
        const running = start.disabled && !stop.disabled;
        go.textContent = running ? 'Stop' : 'Search';
        go.classList.toggle('primary', !running);
        if (m) {
            const n = $('myResults').children.length;
            label.textContent = n ? `${n} place${n === 1 ? '' : 's'} found` : running ? $('myEstimateText').textContent ?? 'Searching…' : 'No places yet';
        } else {
            const n = $('results').children.length;
            label.textContent = n ? `${n} match${n === 1 ? '' : 'es'}${running ? ' so far' : ''}` : running ? 'Searching…' : 'No matches yet';
        }
        jump.disabled = !(m ? $('myResults') : $('results')).children.length;
        dock.hidden = panelInView;
    }
    go.addEventListener('click', () => {
        const m = my();
        const start = $<HTMLButtonElement>(m ? 'myGo' : 'go'), stop = $<HTMLButtonElement>(m ? 'myStop' : 'stop');
        if (start.disabled && !stop.disabled) { stop.click(); return; }
        start.click();
        $(m ? 'myResultsPanel' : 'resultsPanel').scrollIntoView({block: 'start', behavior: 'smooth'});
    });
    // a button, not a link: the page's link (#…) holds the whole search
    jump.addEventListener('click', () => $(my() ? 'myResultsPanel' : 'resultsPanel').scrollIntoView({block: 'start', behavior: 'smooth'}));

    // shown only while neither Search panel is on screen
    const seen = new Map<Element, boolean>();
    const io = new IntersectionObserver(es => {
        for (const e of es) seen.set(e.target, e.isIntersecting);
        panelInView = [...seen.entries()].some(([el, v]) => v && !(el.closest('.layout') as HTMLElement).hidden);
        update();
    });
    document.querySelectorAll('.search-panel').forEach(p => io.observe(p));
    const mo = new MutationObserver(update);
    for (const id of ['go', 'stop', 'myGo', 'myStop', 'mySeed', 'manySeeds']) mo.observe($(id), {attributes: true, attributeFilter: ['disabled', 'hidden']});
    for (const id of ['results', 'myResults']) mo.observe($(id), {childList: true});
    mo.observe($('myEstimateText'), {childList: true, characterData: true, subtree: true});
    document.body.classList.add('has-dock');
    update();
}
