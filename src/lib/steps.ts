// src/lib/steps.ts — the cards of a step chain (src/components/Steps.astro): each step a numbered node on the line and a
// card headed by a plain sentence ("A village within 1,500 blocks of the start") that opens to edit it. The page keeps the
// steps and draws them again after each change with drawSteps(), which keeps the focus on the same control (give controls
// ids made from the step's index and the field, with a prefix of their own).

export interface StepCard {
    /** The step's number on the line, from 1. */
    n: number;
    /** The card's heading: what the step looks for, as a sentence. */
    words: string;
    open: boolean;
    /** The editor: fields (each a .field label, or a `full`-width block), laid out two to a row on wider screens. */
    fields: (Node | null | false)[];
    /** More in the heading, after the "Change" hint (a note that spans the card's width, say). */
    extra?: (Node | null | false)[];
    /** A "Remove" button under the fields, with this label ("Remove step 2"); left out without it. */
    remove?: {label: string; onClick: () => void};
    onToggle?: (open: boolean) => void;
}

/** One step: the <li> for the list, and a setter for its heading (for changes that don't redraw the steps). */
export function stepCard(s: StepCard): {item: HTMLLIElement; say: (words: string) => void} {
    const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string) => {
        const e = document.createElement(tag);
        if (cls) e.className = cls;
        if (text !== undefined) e.textContent = text;
        return e;
    };
    const what = el('span', 'step-what', s.words);
    const sr = el('span', 'sr-only', `Step ${s.n}: `);
    const edit = el('span', 'step-edit', 'Change'); edit.setAttribute('aria-hidden', 'true');
    const summary = el('summary', ''); summary.append(sr, what, edit, ...s.extra?.filter((x): x is Node => !!x) ?? []);
    const body = el('div', 'step-body'); body.append(...s.fields.filter((x): x is Node => !!x));
    if (s.remove) {
        const tools = el('div', 'step-tools full'), btn = el('button', 'btn ghost', s.remove.label);
        btn.type = 'button'; btn.addEventListener('click', s.remove.onClick);
        tools.append(btn); body.append(tools);
    }
    const card = el('details', 'step-card'); card.open = s.open; card.append(summary, body);
    if (s.onToggle) card.addEventListener('toggle', () => s.onToggle!(card.open));
    const node = el('span', 'chain-node', String(s.n)); node.setAttribute('aria-hidden', 'true');
    const item = el('li', ''); item.append(node, card);
    return {item, say: words => { what.textContent = words; }};
}

/** Puts the steps in the list in place of the old ones; the control that had focus (an id starting with `keep`) gets it back. */
export function drawSteps(list: HTMLElement, items: HTMLElement[], keep: string) {
    const focusId = document.activeElement?.id;
    list.replaceChildren(...items);
    if (focusId && focusId.startsWith(keep)) document.getElementById(focusId)?.focus();
}
