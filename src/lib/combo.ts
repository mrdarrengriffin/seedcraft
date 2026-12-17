// src/lib/combo.ts — a searchable dropdown (a WAI-ARIA 1.2 combobox with a listbox popup), for picking one of many options
// in a .field: the field shows the choice (and its icon); focusing or clicking it opens the list, typing narrows it, and the
// list is grouped. The same pattern as the top bar's search (src/components/HeaderSearch.astro), made at run time for forms
// a script builds (the Seed finder's chest step, the Explorer's x-ray filter). CSS: src/styles/combo.css (site.css imports
// it; the Explorer's page imports it on its own).
//
//   const field = combo({id: 'st-1-item', label: 'Item', value: 'diamond_axe', options: () => [{value, label, group?, detail?}…],
//       onPick: value => …, icons?: values => Promise<{[value]: url}>, placeholder: 'Type to narrow'});
//   form.append(field);   // a div.combo: the .field and its list
//
// Several at once (multi: true): the choices are chips above the field, each with a remove button; picking an option adds it
// (or takes it off again) and the list stays open; Backspace in the empty box removes the last chip; onChange(values) after
// every change. pattern(typed) can offer what was typed as an option of its own, first in the list (a wildcard, say).
//
//   combo({id: 'xr', label: 'Show', multi: true, values: ['diamond_ore'], options, onChange: values => …,
//       pattern: q => q.includes('*') ? {value: q, label: `Blocks matching ${q}`} : null});
//
// The element's refresh() reads the options again (they arrived later, say) and redraws the choice with their labels.
//
// Keys: ↓/↑ open the list and move through it, Home/End jump to its first/last option while it's open, Enter picks, Escape
// closes it (and puts the choice back in the box). A click or tap opens it, as does typing; a tap on an option picks it.
export interface ComboOption { value: string; label: string; group?: string; detail?: string }
export interface ComboSpec {
    id: string; label: string; value?: string; options: () => ComboOption[]; onPick?: (value: string) => void;
    /** Icons for some options: their values → image URLs (drawn when they arrive; options without one get none). A long list
     *  can hand over what it has so far with some(got), drawn at once; it should also retry what fails and give a stand-in
     *  for what has no icon (src/lib/item-icons.ts itemIcons, standInIcon), as the list asks once per value. */
    icons?: (values: string[], some?: (got: Record<string, string>) => void) => Promise<Record<string, string>>;
    placeholder?: string;
    /** Several choices: values, shown as removable chips; onChange after each change. */
    multi?: boolean; values?: string[]; onChange?: (values: string[]) => void;
    /** An option made from what was typed (first in the list), or null. */
    pattern?: (typed: string) => ComboOption | null;
}
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, text?: string) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (text !== undefined) e.textContent = text;
    return e;
};

export function combo(spec: ComboSpec): HTMLElement & {refresh: () => void} {
    const {id} = spec, listId = id + '-list', multi = !!spec.multi;
    spec.value ??= ''; spec.values ??= [];
    const wrap = el('div', {class: 'combo' + (multi ? ' multi' : '')}), field = el('label', {class: 'field', for: id});
    const icon = el('img', {class: 'combo-icon', width: '20', height: '20', alt: ''}) as HTMLImageElement;
    icon.hidden = true;
    const input = el('input', {id, type: 'text', role: 'combobox', autocomplete: 'off', spellcheck: 'false', 'aria-autocomplete': 'list',
        'aria-expanded': 'false', 'aria-controls': listId, placeholder: spec.placeholder ?? 'Type to narrow the list'}) as HTMLInputElement;
    const chevron = el('span', {class: 'combo-chevron', 'aria-hidden': 'true'});
    const list = el('ul', {class: 'combo-list', id: listId, role: 'listbox', 'aria-label': spec.label, ...(multi ? {'aria-multiselectable': 'true'} : {})});
    list.hidden = true;
    const chips = el('ul', {class: 'combo-chips', 'aria-label': spec.label + ': chosen'});
    field.append(icon, el('span', {class: 'label'}, spec.label), input, chevron);
    if (multi) wrap.append(chips);
    wrap.append(field, list);

    let all: ComboOption[] = [], shown: ComboOption[] = [], active = -1, typed = false;
    const iconOf = new Map<string, string>();
    const labelOf = (v: string) => all.find(o => o.value === v)?.label ?? spec.pattern?.(v)?.label ?? v;
    const chosen = (v: string) => multi ? spec.values!.includes(v) : v === spec.value;
    const showChoice = () => {
        if (multi) { input.value = ''; drawChips(); return; }
        input.value = labelOf(spec.value!);
        const u = iconOf.get(spec.value!);
        icon.hidden = !u; if (u) icon.src = u;
    };
    function drawChips() {
        chips.replaceChildren();
        for (const v of spec.values!) {
            const li = el('li', {class: 'combo-chip'}), u = iconOf.get(v);
            if (u) li.append(el('img', {src: u, width: '16', height: '16', alt: ''}));
            const name = labelOf(v), x = el('button', {type: 'button', 'aria-label': `Remove ${name}`, 'data-v': v}, '×');
            li.append(el('span', {}, name), x);
            chips.append(li);
        }
        chips.hidden = !spec.values!.length;
    }
    const wantIcons = (values: string[]) => {
        const need = values.filter(v => !iconOf.has(v));
        if (!need.length || !spec.icons) return;
        for (const v of need) iconOf.set(v, '');   // asked once
        const got = (g: Record<string, string>) => {
            for (const [v, u] of Object.entries(g)) if (u) iconOf.set(v, u);
            for (const img of list.querySelectorAll<HTMLImageElement>('img[data-v]')) { const u = iconOf.get(img.dataset.v!); if (u && !img.src) { img.src = u; img.hidden = false; } }
            if (multi) { if (spec.values!.some(v => g[v])) drawChips(); }   // (never the box: the visitor may be typing)
            else if (g[spec.value!]) showChoice();
        };
        // (if the whole call fails, the ones it didn't bring are asked for again when the list is next drawn)
        spec.icons(need, got).then(got).catch(() => { for (const v of need) if (iconOf.get(v) === '') iconOf.delete(v); });
    };
    function render() {
        const q = typed ? input.value.trim().toLowerCase() : '';
        shown = all.filter(o => !q || o.label.toLowerCase().includes(q) || o.value.toLowerCase().includes(q.replace(/ /g, '_')));
        const extra = q && spec.pattern?.(q);
        if (extra && !shown.some(o => o.value === extra.value)) shown.unshift(extra);
        active = Math.max(0, multi ? (q ? 0 : active) : shown.findIndex(o => o.value === spec.value));
        if (active >= shown.length) active = shown.length - 1;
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
            if (multi) li.append(el('span', {class: 'combo-check', 'aria-hidden': 'true'}));
            list.append(li);
        });
        if (!shown.length) list.append(el('li', {class: 'combo-none', role: 'presentation'}, 'Nothing matches'));
        wantIcons(shown.map(o => o.value));
        mark();
    }
    function mark() {
        // one choice: aria-selected is the option the keys are on; several: the chosen ones, the keys' one a class
        for (const li of list.querySelectorAll<HTMLElement>('[role="option"]')) {
            const i = Number(li.dataset.i), on = i === active;
            if (multi) { li.setAttribute('aria-selected', String(chosen(shown[i].value))); li.classList.toggle('active', on); }
            else li.setAttribute('aria-selected', String(on));
        }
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
    const setValues = (values: string[]) => { spec.values = values; drawChips(); spec.onChange?.(values); };
    function pick(i: number) {
        const o = shown[i]; if (!o) return;
        if (multi) {
            setValues(chosen(o.value) ? spec.values!.filter(v => v !== o.value) : [...spec.values!, o.value]);
            if (typed) { input.value = ''; typed = false; active = 0; }
            render(); return;
        }
        spec.value = o.value; close(); spec.onPick?.(o.value);
    }

    all = spec.options(); showChoice(); wantIcons(multi ? spec.values : [spec.value]);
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
        } else if (e.key === 'Backspace' && multi && !input.value && spec.values!.length) {
            setValues(spec.values!.slice(0, -1)); if (!list.hidden) render();
        } else if (e.key === 'Tab' && !list.hidden) close();
    });
    list.addEventListener('pointerdown', e => e.preventDefault());   // keep the focus in the box
    list.addEventListener('click', e => { const li = (e.target as Element).closest<HTMLElement>('[role="option"]'); if (li) pick(Number(li.dataset.i)); });
    chips.addEventListener('click', e => { const b = (e.target as Element).closest<HTMLElement>('button[data-v]'); if (b) { setValues(spec.values!.filter(v => v !== b.dataset.v)); input.focus(); } });
    chevron.addEventListener('pointerdown', e => { e.preventDefault(); if (list.hidden) { input.focus(); open(); } else close(); });
    return Object.assign(wrap, {refresh: () => {
        all = spec.options();
        for (const [v, u] of iconOf) if (!u) iconOf.delete(v);   // icons that weren't there before may be now
        if (multi) { wantIcons(spec.values!); drawChips(); } else if (list.hidden) showChoice();
        if (!list.hidden) render();
    }});
}
