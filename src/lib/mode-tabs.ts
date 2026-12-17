// src/lib/mode-tabs.ts — the behaviour of the mode tabs (src/components/ModeTabs.astro): a click selects a tab (aria-selected,
// only the selected tab in the Tab order, its panel shown and the others hidden); the arrow keys, Home and End move between
// the tabs and select the one they land on. ModeTabs.astro wires every tab list on the page; pages listen for clicks on the
// tabs (the keyboard clicks them too) and call selectTab() to change the mode themselves (from the link, say).

/** Selects one tab of its tab list: aria-selected, the roving tabindex, and each tab's panel (aria-controls) shown or hidden. */
export function selectTab(tab: HTMLElement) {
    const list = tab.closest('[role="tablist"]');
    if (!list) return;
    for (const t of list.querySelectorAll<HTMLElement>('[role="tab"]')) {
        const on = t === tab;
        t.setAttribute('aria-selected', String(on));
        t.tabIndex = on ? 0 : -1;
        const panel = document.getElementById(t.getAttribute('aria-controls') ?? '');
        if (panel) panel.hidden = !on;
    }
}

/** Clicks and keys for one tab list (role="tablist" with role="tab" buttons). Safe to call once per list. */
export function wireModeTabs(list: HTMLElement) {
    if (list.dataset.wired) return;
    list.dataset.wired = '1';
    const tabs = () => [...list.querySelectorAll<HTMLElement>('[role="tab"]')];
    for (const t of tabs()) t.addEventListener('click', () => selectTab(t));
    list.addEventListener('keydown', (e: KeyboardEvent) => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
        e.preventDefault();
        const all = tabs(), at = Math.max(0, all.findIndex(t => t.getAttribute('aria-selected') === 'true'));
        const to = all[e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1
            : (at + (e.key === 'ArrowRight' ? 1 : all.length - 1)) % all.length];
        to.focus(); to.click();
    });
}
