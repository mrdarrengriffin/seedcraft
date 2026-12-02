// src/lib/mctext.ts — the game's formatted text, with no DOM, so the Worker, the pages and the unit tests can share it.
//
// Two inputs, as a server's MOTD can be either:
//   - legacy text with § codes (0-9 a-f colours, k obfuscated, l bold, m strikethrough, n underline, o italic, r reset);
//   - a JSON text component ("text", "extra", "color", "bold", …), which may itself contain § codes in its strings.
// Both become a list of runs: {text, color, bold, italic, underlined, strikethrough, obfuscated}.
// Then: plain text, a JSON component, the server.properties line, and line splitting by width (src/lib/mctext-render.ts draws).

export interface Style { color: string; bold: boolean; italic: boolean; underlined: boolean; strikethrough: boolean; obfuscated: boolean }
export interface Run extends Style { text: string }

/** The 16 named colours, in § code order (0-f). */
export const COLORS: [code: string, name: string, hex: string][] = [
    ['0', 'black', '#000000'], ['1', 'dark_blue', '#0000AA'], ['2', 'dark_green', '#00AA00'], ['3', 'dark_aqua', '#00AAAA'],
    ['4', 'dark_red', '#AA0000'], ['5', 'dark_purple', '#AA00AA'], ['6', 'gold', '#FFAA00'], ['7', 'gray', '#AAAAAA'],
    ['8', 'dark_gray', '#555555'], ['9', 'blue', '#5555FF'], ['a', 'green', '#55FF55'], ['b', 'aqua', '#55FFFF'],
    ['c', 'red', '#FF5555'], ['d', 'light_purple', '#FF55FF'], ['e', 'yellow', '#FFFF55'], ['f', 'white', '#FFFFFF'],
];
/** Formatting codes and the style flag each sets. */
export const FORMATS: [code: string, key: keyof Omit<Style, 'color'>, label: string][] = [
    ['k', 'obfuscated', 'Obfuscated'], ['l', 'bold', 'Bold'], ['m', 'strikethrough', 'Strikethrough'], ['n', 'underlined', 'Underline'], ['o', 'italic', 'Italic'],
];
const BY_CODE = new Map(COLORS.map(([c, n, h]) => [c, {name: n, hex: h}]));
const BY_NAME = new Map(COLORS.map(([c, n, h]) => [n, {code: c, hex: h}]));
const NAME_OF_HEX = new Map(COLORS.map(([, n, h]) => [h, n]));

/** The MOTD's colour in the multiplayer screen when nothing sets one (0x808080). */
export const MOTD_GREY = '#808080';
export const plainStyle = (color = MOTD_GREY): Style => ({color, bold: false, italic: false, underlined: false, strikethrough: false, obfuscated: false});
const same = (a: Style, b: Style) => a.color === b.color && a.bold === b.bold && a.italic === b.italic && a.underlined === b.underlined && a.strikethrough === b.strikethrough && a.obfuscated === b.obfuscated;

function push(out: Run[], text: string, s: Style) {
    if (!text) return;
    const last = out[out.length - 1];
    if (last && same(last, s)) last.text += text; else out.push({...s, text});
}

/** Legacy § text → runs. `base` is the style a reset (§r) returns to, as the game's StringDecomposer does: a colour code also
 *  clears bold, italic and the rest. `alt` also accepts & as the section sign (as many plugins do). */
export function parseLegacy(text: string, base: Style = plainStyle(), out: Run[] = [], alt = false): Run[] {
    let s = {...base}, buf = '';
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if ((ch === '§' || (alt && ch === '&')) && i + 1 < text.length) {
            const code = text[i + 1].toLowerCase(), col = BY_CODE.get(code), fmt = FORMATS.find(f => f[0] === code);
            if (col || fmt || code === 'r') {
                push(out, buf, s); buf = '';
                if (code === 'r') s = {...base};
                else if (col) s = {...plainStyle(col.hex)};
                else s = {...s, [fmt![1]]: true};
                i++; continue;
            }
            if (ch === '§') { i++; continue; }   // the game drops an unknown § code
        }
        buf += ch;
    }
    push(out, buf, s);
    return out;
}

/** A colour from a component: a name ("gold") or #RRGGBB. */
export function colorOf(c: unknown): string | null {
    if (typeof c !== 'string') return null;
    if (/^#[0-9a-f]{6}$/i.test(c)) return c.toUpperCase();
    return BY_NAME.get(c)?.hex ?? null;
}

/** A JSON text component (string, object or array) → runs, inheriting styles from parents as the game does. */
export function parseComponent(c: unknown, base: Style = plainStyle(), out: Run[] = [], depth = 0): Run[] {
    if (depth > 32 || c == null) return out;
    if (typeof c === 'string' || typeof c === 'number' || typeof c === 'boolean') return parseLegacy(String(c), base, out);
    if (Array.isArray(c)) {   // the first element is the parent of the rest
        if (!c.length) return out;
        const first = c[0], st = styleOf(first, base);
        parseComponent(first, base, out, depth + 1);
        for (const x of c.slice(1)) parseComponent(x, st, out, depth + 1);
        return out;
    }
    if (typeof c !== 'object') return out;
    const o = c as Record<string, unknown>, st = styleOf(o, base);
    let own = '';
    if (typeof o.text === 'string' || typeof o.text === 'number') own = String(o.text);
    else if (typeof o[''] === 'string') own = o[''] as string;   // NBT form
    else if (typeof o.translate === 'string') own = typeof o.fallback === 'string' ? o.fallback : o.translate;
    else if (typeof o.keybind === 'string') own = o.keybind;
    else if (typeof o.selector === 'string') own = o.selector;
    else if (o.score && typeof o.score === 'object') own = String((o.score as Record<string, unknown>).value ?? '');
    parseLegacy(own, st, out);
    if (Array.isArray(o.with) && typeof o.translate === 'string' && !own.includes('%')) for (const w of o.with) parseComponent(w, st, out, depth + 1);
    if (Array.isArray(o.extra)) for (const x of o.extra) parseComponent(x, st, out, depth + 1);
    return out;
}

function styleOf(c: unknown, base: Style): Style {
    if (!c || typeof c !== 'object' || Array.isArray(c)) return base;
    const o = c as Record<string, unknown>, s = {...base};
    const col = colorOf(o.color); if (col) s.color = col;
    for (const [, k] of FORMATS) if (typeof o[k] === 'boolean') s[k] = o[k] as boolean;
    return s;
}

/** Plain text, codes removed. */
export const plainText = (runs: Run[]) => runs.map(r => r.text).join('');
/** The MOTD as plain text, whatever form it came in. */
export const componentToPlain = (c: unknown) => plainText(parseComponent(c));

/** Runs → legacy § text. Each run restates its colour (which resets formatting) and then its formats. */
export function toLegacy(runs: Run[], base: Style = plainStyle()): string {
    let out = '', cur: Style = base;
    for (const r of runs) {
        if (!same(cur, r)) {
            const code = COLORS.find(c => c[2] === r.color)?.[0];
            const lost = FORMATS.some(([, k]) => cur[k] && !r[k]);
            if (r.color !== cur.color || lost) out += code ? '§' + code : '§r';
            const from = r.color !== cur.color || lost ? plainStyle(r.color) : cur;
            for (const [c, k] of FORMATS) if (r[k] && !from[k]) out += '§' + c;
            cur = r;
        }
        out += r.text;
    }
    return out;
}

/** Runs → a JSON text component: {"text":"","extra":[…]} with only the fields each run needs. */
export function toComponent(runs: Run[], base: Style = plainStyle()): unknown {
    const extra = runs.map(r => {
        const o: Record<string, unknown> = {text: r.text};
        if (r.color !== base.color) o.color = NAME_OF_HEX.get(r.color) ?? r.color;
        for (const [, k] of FORMATS) if (r[k]) o[k] = true;
        return o;
    });
    if (extra.length === 1 && Object.keys(extra[0]).length === 1) return extra[0];
    return {text: '', extra};
}

/** A value for server.properties (motd=…): Java properties escaping, everything outside printable ASCII as \uXXXX. */
export function propertiesEscape(value: string): string {
    let out = '';
    for (let i = 0; i < value.length; i++) {
        const ch = value[i], c = value.charCodeAt(i);
        if (ch === '\\') out += '\\\\';
        else if (ch === '\n') out += '\\n';
        else if (ch === '\r') out += '\\r';
        else if (ch === '\t') out += '\\t';
        else if (ch === ' ' && i === 0) out += '\\ ';   // a leading space would be dropped
        else if (c < 0x20 || c > 0x7e) out += '\\u' + c.toString(16).toUpperCase().padStart(4, '0');
        else out += ch;
    }
    return out;
}

/** Read a server.properties motd value back (\uXXXX, \n, \\ …). */
export function propertiesUnescape(value: string): string {
    return value.replace(/\\(u[0-9a-fA-F]{4}|.)/g, (_, e: string) => e[0] === 'u' && e.length === 5 ? String.fromCharCode(parseInt(e.slice(1), 16))
        : ({n: '\n', r: '\r', t: '\t', f: '\f'} as Record<string, string>)[e] ?? e);
}

// ---- line splitting (the game's StringSplitter: break at the last space that fits, else mid-word; \n always breaks) ----
/** One laid-out character. */
export interface Glyph extends Style { ch: string; w: number }

/** Split runs into lines of at most `max` px. width(ch, bold) is the advance in font pixels. */
export function splitLines(runs: Run[], max: number, width: (ch: string, bold: boolean) => number): Glyph[][] {
    const lines: Glyph[][] = [];
    let line: Glyph[] = [], w = 0, lastSpace = -1;
    const flush = () => { lines.push(line); line = []; w = 0; lastSpace = -1; };
    for (const r of runs) for (const ch of r.text) {
        if (ch === '\n') { flush(); continue; }
        const g: Glyph = {...r, ch, w: width(ch, r.bold)};
        if (ch === ' ') lastSpace = line.length;
        if (w + g.w > max && line.length) {
            if (ch === ' ') { flush(); continue; }   // a space at the break is dropped
            if (lastSpace >= 0) {
                const rest = line.slice(lastSpace + 1);
                line = line.slice(0, lastSpace); flush();
                line = rest; w = rest.reduce((a, x) => a + x.w, 0);
                for (let i = line.length - 1; i >= 0; i--) if (line[i].ch === ' ') { lastSpace = i; break; }
            } else flush();
        }
        line.push(g); w += g.w;
    }
    lines.push(line);
    return lines;
}
