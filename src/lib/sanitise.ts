// src/lib/sanitise.ts — turn HTML from elsewhere (Mojang's patch notes) into safe DOM: an allowlist of tags, no scripts,
// styles, ids, classes or event handlers, https-only links and images. The text is parsed in an inert document
// (DOMParser runs no scripts and loads nothing) and rebuilt node by node in this one, so nothing unlisted can come through.

const KEEP = new Set(['p', 'ul', 'ol', 'li', 'code', 'pre', 'strong', 'b', 'em', 'i', 'blockquote', 'br', 'hr', 'a', 'img',
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'sub', 'sup', 'kbd']);
const DROP = new Set(['script', 'style', 'iframe', 'object', 'embed', 'template', 'noscript', 'svg', 'math', 'form', 'input', 'button', 'textarea', 'select', 'video', 'audio', 'link', 'meta', 'base', 'title', 'head']);

export interface SanitiseOptions {
    /** The page the HTML came from: relative links and images resolve against it. */
    base: string;
    /** Headings move down this many levels (the notes' h1 under the page's own h1). */
    shiftHeadings?: number;
    /** Hosts whose images are embedded (they must send CORS headers: the page is cross-origin isolated); others become links. */
    imageHosts?: string[];
}

const httpsUrl = (raw: string | null, base: string) => {
    if (!raw) return null;
    try { const u = new URL(raw.trim(), base); return u.protocol === 'https:' ? u : null; } catch { return null; }
};

/** A "View image" link in place of an image that can't be embedded. */
export function imageLink(href: string, alt: string) {
    const a = document.createElement('a');
    a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.className = 'img-link';
    a.textContent = alt ? `View image: ${alt}` : 'View image';
    return a;
}

export function sanitise(html: string, opts: SanitiseOptions): DocumentFragment {
    const src = new DOMParser().parseFromString(`<!doctype html><body>${html}`, 'text/html').body;
    const out = document.createDocumentFragment(), shift = opts.shiftHeadings ?? 0, hosts = new Set(opts.imageHosts ?? []);
    const copy = (from: Node, to: Node) => {
        for (const n of Array.from(from.childNodes)) {
            if (n.nodeType === Node.TEXT_NODE) { to.appendChild(document.createTextNode(n.textContent ?? '')); continue; }
            if (n.nodeType !== Node.ELEMENT_NODE) continue;   // comments, processing instructions…
            const el = n as Element, tag = el.tagName.toLowerCase();
            if (DROP.has(tag)) continue;
            if (!KEEP.has(tag)) { copy(el, to); continue; }   // unknown wrapper (span, div, font…): its contents only
            let name = tag;
            if (/^h[1-6]$/.test(tag)) name = 'h' + Math.min(6, Number(tag[1]) + shift);
            if (tag === 'img') {
                const u = httpsUrl(el.getAttribute('src'), opts.base), alt = (el.getAttribute('alt') ?? '').slice(0, 300);
                if (!u) continue;
                if (!hosts.has(u.host)) { to.appendChild(imageLink(u.href, alt)); continue; }
                const img = document.createElement('img');
                img.crossOrigin = 'anonymous'; img.referrerPolicy = 'no-referrer'; img.loading = 'lazy'; img.decoding = 'async';
                img.alt = alt; img.src = u.href;
                img.addEventListener('error', () => img.replaceWith(imageLink(u.href, alt)), {once: true});
                to.appendChild(img);
                continue;
            }
            const e = document.createElement(name);
            if (tag === 'a') {
                const u = httpsUrl(el.getAttribute('href'), opts.base);
                if (u) { (e as HTMLAnchorElement).href = u.href; (e as HTMLAnchorElement).target = '_blank'; (e as HTMLAnchorElement).rel = 'noopener noreferrer'; }
            }
            if ((tag === 'td' || tag === 'th') && /^\d{1,2}$/.test(el.getAttribute('colspan') ?? '')) e.setAttribute('colspan', el.getAttribute('colspan')!);
            copy(el, e);
            to.appendChild(e);
        }
    };
    copy(src, out);
    return out;
}
