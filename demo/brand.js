// brand.js — the Explorer's name in one place. It must not contain "Minecraft" (an unofficial tool can't use Mojang's
// brand in its name). NAME is the Explorer tool's own name, not the project's (the site and the README heading are "Seedcraft").
// Rename here; also update the <title> in src/pages/explorer/index.astro and demo/index.html.
export const NAME = 'Seedcraft Explorer';
export const LOGO = 'SEEDCRAFT';           // the big title-screen word
export const EDITION = 'EXPLORER';         // the small banner under it
export const VERSION = '0.1.0';
export const REPO = 'https://github.com/mrdarrengriffin/seedcraft';   // linked from the top bar and the About screen
export const COFFEE = 'https://buymeacoffee.com/mrdarrengriffin';   // the top bar's and About screen's tip jar link
export const COFFEE_ICON = '/support-tankard.png';   // original pixel art (brand/support-icons.json); '/support-mug.png' is the alcohol-free one
export const SPLASHES = ['Open source!', 'Seed-perfect terrain!', 'Now in 3D!', 'Reads your own jar!', 'Nothing to install!', 'Fly into caves!',
    'Find the nearest village!', 'Made with WebGL 2!', 'Zero dependencies!', 'Try seed 0!', 'Press F3!', 'Also try the 2D map!'];
