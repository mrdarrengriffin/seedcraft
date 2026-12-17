// src/lib/accordion.ts — the behaviour of a choice accordion (src/components/Accordion.astro with `choices`): its folded
// line names the current choice (", changed" once the visitor has edited what it set up), the chosen card is marked
// (aria-current), and picking a card calls the page back. The page keeps which choice is current; this only shows it.

export interface ChoiceAccordion {
    /** Shows the current choice: `key` and its `label` (null: none, and the line says `otherwise`); `edited` adds ", changed"
     *  and unmarks the card. */
    show(key: string | null, label: string | null, edited: boolean, otherwise: string): void;
    /** Folds it to its one line. */
    fold(): void;
}

/** Wires the cards ([data-choice] buttons) of one accordion: a click calls `onPick` with the card's key. */
export function choiceAccordion(box: HTMLDetailsElement, onPick: (key: string) => void): ChoiceAccordion {
    const cards = () => box.querySelectorAll<HTMLButtonElement>('[data-choice]');
    for (const b of cards()) b.addEventListener('click', () => onPick(b.dataset.choice!));
    return {
        show(key, label, edited, otherwise) {
            for (const b of cards()) b.setAttribute('aria-current', String(b.dataset.choice === key && !edited));
            const now = box.querySelector<HTMLElement>('.acc-now');
            if (now) now.textContent = label ? `${label}${edited ? ', changed' : ''}` : otherwise;
        },
        fold() { box.open = false; },
    };
}
