// Each tool's search-engine text and help (src/data/help.ts): lengths, the brand rule, and links that go somewhere. Run: npm test
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {HELP} from '../src/data/help.ts';
import {TOOLS} from '../src/data/tools.ts';

const live = TOOLS.filter(t => t.live);

test('every live tool has help, and every entry is a live tool', () => {
    for (const t of live) assert.ok(HELP[t.slug], `no help for ${t.slug}`);
    for (const slug of Object.keys(HELP)) assert.ok(live.some(t => t.slug === slug), `help for ${slug}, which isn't a live tool`);
});

test('titles and descriptions fit in search results', () => {
    for (const [slug, h] of Object.entries(HELP)) {
        assert.ok(h.title.length <= 60, `${slug}: title is ${h.title.length} characters`);
        assert.ok(h.description.length <= 155, `${slug}: description is ${h.description.length} characters`);
        assert.ok(h.description.length >= 70, `${slug}: description is short (${h.description.length})`);
        assert.ok(h.title.endsWith(' · Seedcraft'), `${slug}: title should end with the site name`);
    }
});

test('"Minecraft" never leads a title and is never in a tool\'s name', () => {
    for (const [slug, h] of Object.entries(HELP)) {
        assert.ok(!/^minecraft/i.test(h.title), `${slug}: title starts with Minecraft`);
        if (h.appName) assert.ok(!/minecraft/i.test(h.appName), `${slug}: app name has Minecraft in it`);
    }
    for (const t of TOOLS) assert.ok(!/minecraft/i.test(t.name), `${t.slug}: name has Minecraft in it`);
});

test('help sections: steps, questions and related tools', () => {
    for (const [slug, h] of Object.entries(HELP)) {
        for (const r of h.related) {
            assert.notEqual(r, slug, `${slug} lists itself as related`);
            assert.ok(live.some(t => t.slug === r), `${slug}: related tool ${r} isn't live`);
        }
        assert.ok(h.related.length >= 3, `${slug}: fewer than 3 related tools`);
        if (slug === 'explorer') continue;   // an app shell: no help section
        assert.ok(h.howTo.length >= 2, `${slug}: fewer than 2 steps`);
        assert.ok(h.faq.length >= 3 && h.faq.length <= 6, `${slug}: ${h.faq.length} questions`);
        for (const [q, a] of h.faq) assert.ok(q.endsWith('?') && a.length > 20, `${slug}: odd question "${q}"`);
    }
});
