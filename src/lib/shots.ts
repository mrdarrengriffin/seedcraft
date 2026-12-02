// src/lib/shots.ts — frames for pictures in HTML that came from elsewhere (the versions page's patch notes), after
// src/lib/sanitise.ts has rebuilt it: each <img> goes in a dark inset frame (the game's screenshot look) sized to the column,
// with its width and height reserved before it loads, an optional caption, and a button that opens it large in a lightbox
// (a <dialog>: Esc or the close button shuts it, focus goes back). "View image" links get the same frame. Nothing here adds
// markup from the source: captions are set as text.

/** A size from the file name ("concrete1280x720.jpg"), else 16:9, until the image says. */
const sizeFromName = (src: string): [number, number] => {
    const m = /(\d{3,4})x(\d{3,4})(?=\D*$)/.exec(src.split('/').pop() ?? '');
    return m ? [Number(m[1]), Number(m[2])] : [1280, 720];
};

let dialog: HTMLDialogElement | null = null, opener: HTMLElement | null = null;
function lightbox() {
    if (dialog) return dialog;
    dialog = document.createElement('dialog');
    dialog.className = 'lightbox';
    dialog.setAttribute('aria-label', 'Picture');
    dialog.innerHTML = '<form method="dialog" class="lb-bar"><span class="lb-cap"></span><button class="btn" value="close" aria-label="Close">Close</button></form><img alt="" class="lb-img">';
    dialog.addEventListener('click', e => { if (e.target === dialog) dialog!.close(); });   // the backdrop
    dialog.addEventListener('close', () => { opener?.focus(); opener = null; });
    document.body.append(dialog);
    return dialog;
}
function open(img: HTMLImageElement, caption: string, from: HTMLElement) {
    const d = lightbox(), big = d.querySelector<HTMLImageElement>('.lb-img')!;
    big.crossOrigin = 'anonymous'; big.referrerPolicy = 'no-referrer';
    big.src = img.currentSrc || img.src; big.alt = img.alt;
    d.querySelector('.lb-cap')!.textContent = caption || img.alt;
    opener = from;
    d.showModal();
    d.querySelector<HTMLButtonElement>('button')!.focus();
}

/** Frame every image (and "View image" link) under root. `source`: the HTML before sanitising, read (inert) for titles. */
export function frameImages(root: HTMLElement, source = '') {
    const titles = new Map<string, string>();
    if (source) for (const el of new DOMParser().parseFromString(source, 'text/html').querySelectorAll('img[title]')) {
        const t = el.getAttribute('title')?.trim(); const s = el.getAttribute('src');
        if (t && s) { try { titles.set(new URL(s, 'https://launchercontent.mojang.com/v2/').href, t.slice(0, 300)); } catch { /* bad URL */ } }
    }
    for (const img of root.querySelectorAll<HTMLImageElement>('img:not(.framed)')) {
        img.classList.add('framed');
        const [w, h] = sizeFromName(img.src);
        img.width = w; img.height = h; img.loading = 'lazy'; img.decoding = 'async';
        img.addEventListener('load', () => { if (img.naturalWidth) { img.width = img.naturalWidth; img.height = img.naturalHeight; } }, {once: true});
        const caption = titles.get(img.src) ?? '';
        const fig = document.createElement('figure'), btn = document.createElement('button');
        fig.className = 'shot' + (img.classList.contains('hero') ? ' hero' : '');
        img.classList.remove('hero');
        btn.type = 'button'; btn.className = 'shot-btn';
        btn.setAttribute('aria-label', `View larger${img.alt ? `: ${img.alt}` : ''}`);
        img.replaceWith(fig);
        btn.append(img); fig.append(btn);
        if (caption) { const fc = document.createElement('figcaption'); fc.textContent = caption; fig.append(fc); }
        btn.addEventListener('click', () => open(img, caption, btn));
        // the sanitiser swaps a broken image for a "View image" link: keep the frame around it
        img.addEventListener('error', () => queueMicrotask(() => { const a = btn.querySelector('a.img-link'); if (a) { btn.replaceWith(a); a.classList.add('framed'); } }), {once: true});
    }
    for (const a of root.querySelectorAll('a.img-link')) a.classList.add('framed');
}
