// Custom Plausible events on the tool pages (src/components/Analytics.astro loads Plausible; demo/track.js does the
// Explorer's). Props describe what was used, never what was typed: no seeds, player names, server addresses or file names.
//
//   "Tool used"    {tool}           the first click or edit inside <main> on a page load: which tools people actually use
//   "Tool action"  {tool, action}   a click on a tool's main button or a Copy / Save / Open… button, by its label

type Props = Record<string, string>;
declare global { interface Window { plausible?: (name: string, options?: {props?: Props}) => void } }

export function track(name: string, props?: Props) {
  try { window.plausible?.(name, props ? {props} : undefined); } catch { /* blocked or not loaded: fine */ }
}

/** Buttons worth counting by name: a tool's primary button, and those that copy, save, open or share something. */
const ACTION = /^(copy|download|save|open|share|export|play|search|find|show|check|look up|crack|new practice)/i;

/** Wires the two events on a tool page (Site.astro, for pages with a `tool`). */
export function trackToolUse(tool: string) {
  const main = document.querySelector('main');
  if (!main) return;
  let used = false;
  const use = () => { if (!used) { used = true; track('Tool used', {tool}); } };
  main.addEventListener('input', use, {passive: true});
  main.addEventListener('change', use, {passive: true});
  main.addEventListener('click', e => {
    const el = (e.target as Element | null)?.closest?.('button, a.btn');
    if (!el) return;
    use();
    const label = (el.getAttribute('aria-label') || el.textContent || '').replace(/\s+/g, ' ').trim();
    if (label && (el.classList.contains('primary') || ACTION.test(label))) track('Tool action', {tool, action: label.slice(0, 40)});
  }, {passive: true});
}
