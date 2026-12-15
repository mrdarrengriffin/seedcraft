// src/lib/combo.ts — a searchable dropdown (a WAI-ARIA 1.2 combobox with a listbox popup), for picking one of many options
// in a .field: the field shows the choice (and its icon); focusing or clicking it opens the list, typing narrows it, and the
// list is grouped. The same pattern as the top bar's search (src/components/HeaderSearch.astro), made at run time for forms
// a script builds (the Seed finder's chest step). CSS: .combo in src/styles/site.css.
//
//   const field = combo({id: 'st-1-item', label: 'Item', value: 'diamond_axe', options: () => [{value, label, group?, detail?}…],
//       onPick: value => …, icons?: values => Promise<{[value]: url}>, placeholder: 'Type to narrow'});
//   form.append(field);   // a div.combo: the .field and its list
//
// Keys: ↓/↑ open the list and move through it, Home/End jump to its first/last option while it's open, Enter picks, Escape
// closes it (and puts the choice back in the box). A click or tap opens it, as does typing; a tap on an option picks it.
export interface ComboOption { value: string; label: string; group?: string; detail?: string }
export interface ComboSpec {
    id: string; label: string; value: string; options: () => ComboOption[]; onPick: (value: string) => void;
    /** Icons for some options: their values → image URLs (drawn when they arrive; options without one get none). */
    icons?: (values: string[]) => Promise<Record<string, string>>;
    placeholder?: string;
}
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, text?: string) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (text !== undefined) e.textContent = text;
    return e;
};

export function combo(spec: ComboSpec): HTMLElement {
    const {id} = spec, listId = id + '-list';
    const wrap = el('div', {class: 'combo'}), field = el('label', {class: 'field', for: id});
    const icon = el('img', {class: 'combo-icon', width: '20', height: '20', alt: ''}) as HTMLImageElement;
    icon.hidden = true;
    const input = el('input', {id, type: 'text', role: 'combobox', autocomplete: 'off', spellcheck: 'false', 'aria-autocomplete': 'list',
        'aria-expanded': 'false', 'aria-controls': listId, placeholder: spec.placeholder ?? 'Type to narrow the list'}) as HTMLInputElement;
    const chevron = el('span', {class: 'combo-chevron', 'aria-hidden': 'true'});
    const list = el('ul', {class: 'combo-list', id: listId, role: 'listbox', 'aria-label': spec.label});
    list.hidden = true;
    field.append(icon, el('span', {class: 'label'}, spec.label), input, chevron);
    wrap.append(field, list);

    let all: ComboOption[] = [], shown: ComboOption[] = [], active = -1, typed = false;
    const iconOf = new Map<string, string>();
    const labelOf = (v: string) => all.find(o => o.value === v)?.label ?? v;
    const showChoice = () => {
        input.value = labelOf(spec.value);
        const u = iconOf.get(spec.value);
        icon.hidden = !u; if (u) icon.src = u;
    };
    const wantIcons = (values: string[]) => {
        const need = values.filter(v => !iconOf.has(v));
        if (!need.length || !spec.icons) return;
        for (const v of need) iconOf.set(v, '');   // asked once
        spec.icons(need).then(got => {
            for (const [v, u] of Object.entries(got)) if (u) iconOf.set(v, u);
            for (const img of list.querySelectorAll<HTMLImageElement>('img[data-v]')) { const u = iconOf.get(img.dataset.v!); if (u && !img.src) { img.src = u; img.hidden = false; } }
            if (iconOf.get(spec.value)) showChoice();
        }).catch(() => {});
    };
    function render() {
        const q = typed ? input.value.trim().toLowerCase() : '';
        shown = all.filter(o => !q || o.label.toLowerCase().includes(q) || o.value.toLowerCase().includes(q.replace(/ /g, '_')));
        active = Math.max(0, shown.findIndex(o => o.value === spec.value));
        if (!shown.length) active = -1;
        list.replaceChildren();
        let group: string | undefined;
        shown.forEach((o, i) => {
            if (o.group && o.group !== group) { group = o.group; list.append(el('li', {class: 'combo-group', role: 'presentation'}, group)); }
            const li = el('li', {role: 'option', id: `${id}-o${i}`, 'data-i': String(i), 'aria-selected': 'false'});
            const img = el('img', {width: '20', height: '20', alt: '', 'data-v': o.value}) as HTMLImageElement;
            const u = iconOf.get(o.value); if (u) img.src = u; else img.hidden = true;
            const text = el('span', {class: 'combo-text'});
            text.append(el('span', {class: 'combo-label'}, o.label), ...(o.detail ? [el('span', {class: 'combo-detail'}, o.detail)] : []));
            li.append(img, text);
            list.append(li);
        });
        if (!shown.length) list.append(el('li', {class: 'combo-none', role: 'presentation'}, 'Nothing matches'));
        wantIcons(shown.map(o => o.value));
        mark();
    }
    function mark() {
        for (const li of list.querySelectorAll<HTMLElement>('[role="option"]')) li.setAttribute('aria-selected', String(Number(li.dataset.i) === active));
        if (!list.hidden && active >= 0) { input.setAttribute('aria-activedescendant', `${id}-o${active}`); list.querySelector(`#${CSS.escape(`${id}-o${active}`)}`)?.scrollIntoView({block: 'nearest'}); }
        else input.removeAttribute('aria-activedescendant');
    }
    function open() {
        if (!list.hidden) return;
        all = spec.options(); typed = false;
        list.hidden = false; input.setAttribute('aria-expanded', 'true'); wrap.classList.add('open');
        render(); input.select();
    }
    function close(restore = true) {
        list.hidden = true; input.setAttribute('aria-expanded', 'false'); wrap.classList.remove('open'); input.removeAttribute('aria-activedescendant');
        if (restore) showChoice();
    }
    function pick(i: number) {
        const o = shown[i]; if (!o) return;
        spec.value = o.value; close(); spec.onPick(o.value);
    }

    all = spec.options(); showChoice(); wantIcons([spec.value]);
    // (not on focus: the step cards are drawn again after a pick and give the box its focus back)
    input.addEventListener('click', open);
    input.addEventListener('input', () => { if (list.hidden) open(); typed = true; render(); });
    input.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== input) close(); }, 150));
    input.addEventListener('keydown', e => {
        const n = shown.length;
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            if (list.hidden) { open(); return; }
            if (n) { active = (active + (e.key === 'ArrowDown' ? 1 : -1) + n) % n; mark(); }
        } else if ((e.key === 'Home' || e.key === 'End') && !list.hidden && n) {
            e.preventDefault(); active = e.key === 'Home' ? 0 : n - 1; mark();
        } else if (e.key === 'Enter') {
            if (!list.hidden) { e.preventDefault(); if (active >= 0) pick(active); }
        } else if (e.key === 'Escape') {
            if (!list.hidden) { e.preventDefault(); close(); input.select(); }
        } else if (e.key === 'Tab' && !list.hidden) close();
    });
    list.addEventListener('pointerdown', e => e.preventDefault());   // keep the focus in the box
    list.addEventListener('click', e => { const li = (e.target as Element).closest<HTMLElement>('[role="option"]'); if (li) pick(Number(li.dataset.i)); });
    chevron.addEventListener('pointerdown', e => { e.preventDefault(); if (list.hidden) { input.focus(); open(); } else close(); });
    return wrap;
}
