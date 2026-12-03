// src/lib/noteblock-demos.ts — the note block music maker's example songs: public-domain melodies (Beethoven's Ode to Joy,
// the French folk tunes behind Twinkle, twinkle and Frère Jacques) and an original piece written for this page. One token per
// step (see parseLine in noteblock.ts): '-' is nothing new, '|' separates bars.
import {instrumentById, parseLine, type Song, tidy} from './noteblock.ts';

interface Part { inst: string; line: string; at?: number; vol?: number }
export interface Demo { id: string; name: string; ticks: number; length: number; parts: Part[] }

const rep = (s: string, n: number) => Array(n).fill(s).join(' | ');

const ODE_MELODY = 'E4 - E4 - F4 - G4 - | G4 - F4 - E4 - D4 - | C4 - C4 - D4 - E4 - | E4 - - D4 D4 - - - |'
    + ' E4 - E4 - F4 - G4 - | G4 - F4 - E4 - D4 - | C4 - C4 - D4 - E4 - | D4 - - C4 C4 - - -';
const ODE_BASS = 'C3 - - - G2 - - - | G2 - - - B2 - - - | C3 - - - E3 - - - | G2 - - - G2 - - - |'
    + ' C3 - - - G2 - - - | G2 - - - B2 - - - | C3 - - - E3 - - - | G2 - - - C3 - - -';

const TWINKLE = 'C4 C4 G4 G4 | A4 A4 G4 - | F4 F4 E4 E4 | D4 D4 C4 - | G4 G4 F4 F4 | E4 E4 D4 - |'
    + ' G4 G4 F4 F4 | E4 E4 D4 - | C4 C4 G4 G4 | A4 A4 G4 - | F4 F4 E4 E4 | D4 D4 C4 -';
const TWINKLE_BASS = 'C3 - E3 - | F3 - C3 - | G2 - C3 - | G2 - C3 - | C3 - G2 - | C3 - G2 - |'
    + ' C3 - G2 - | C3 - G2 - | C3 - E3 - | F3 - C3 - | G2 - C3 - | G2 - C3 -';
const TWINKLE_SPARKLE = '- - - - | - - - - | - - - - | - - - - | G6 - G6 - | G6 - G6 - | G6 - G6 - | G6 - G6 - | C6 - E6 - | F6 - E6 - | D6 - B5 - | G5 - C6 -';

// Frère Jacques as a round: the same tune in three voices, each two bars behind the last
const JACQUES = (o: number) => {
    const n = (x: string) => x.replace(/([A-G]#?)(\d)/g, (_, l, d) => l + (Number(d) + o));
    return n('C4 - D4 - E4 - C4 - | C4 - D4 - E4 - C4 - | E4 - F4 - G4 - - - | E4 - F4 - G4 - - - |'
        + ' G4 A4 G4 F4 E4 - C4 - | G4 A4 G4 F4 E4 - C4 - | C4 - G3 - C4 - - - | C4 - G3 - C4 - - -');
};

// "Redstone sunrise": an original loop (C, A minor, F, G), written for Seedcraft
const SUN_ARP = 'C4 E4 G4 E4 C5 G4 E4 G4 | A3 C4 E4 C4 A4 E4 C4 E4 | A3 C4 F4 C4 A4 F4 C4 F4 | G3 B3 D4 B3 G4 D4 B3 D4';
const SUN_BASS = 'C3 - - - C3 - G2 - | A2 - - - A2 - C3 - | F3 - - - F3 - C3 - | G2 - - - G2 - D3 -';
const SUN_KICK = 'F#3 - - F#3 F#3 - - - ';
const SUN_SNARE = '- - F#4 - - - F#4 - ';
const SUN_HAT = '- F#5 - F#5 - F#5 - F#5 ';
const SUN_TUNE = '- - - - - - - - | - - - - - - - - | - - - - - - - - | - - - - - - - - |'
    + ' G5 - E5 - G5 - C6 - | A5 - - - G5 - E5 - | F5 - A5 - C6 - A5 - | G5 - - - D5 - B4 -';

export const DEMOS: Demo[] = [
    {id: 'sunrise', name: 'Redstone sunrise (an original loop)', ticks: 2, length: 64, parts: [
        {inst: 'harp', line: rep(SUN_ARP, 2)},
        {inst: 'bass', line: rep(SUN_BASS, 2)},
        {inst: 'basedrum', line: SUN_KICK.repeat(8)},
        {inst: 'snare', line: SUN_SNARE.repeat(8), vol: 70},
        {inst: 'hat', line: SUN_HAT.repeat(8), vol: 50},
        {inst: 'flute', line: SUN_TUNE},
    ]},
    {id: 'ode', name: 'Ode to Joy (Beethoven)', ticks: 2, length: 64, parts: [
        {inst: 'harp', line: ODE_MELODY},
        {inst: 'bass', line: ODE_BASS},
        {inst: 'bell', line: ODE_MELODY.replace(/(\d)/g, d => String(Number(d) + 2)), vol: 35},
    ]},
    {id: 'twinkle', name: 'Twinkle, twinkle, little star', ticks: 3, length: 48, parts: [
        {inst: 'harp', line: TWINKLE},
        {inst: 'guitar', line: TWINKLE_BASS},
        {inst: 'chime', line: TWINKLE_SPARKLE, vol: 45},
    ]},
    {id: 'jacques', name: 'Frère Jacques (a round)', ticks: 2, length: 96, parts: [
        {inst: 'harp', line: JACQUES(0)},
        {inst: 'flute', line: JACQUES(1), at: 16},
        {inst: 'guitar', line: JACQUES(-1), at: 32},
    ]},
];

export function demoSong(id: string): Song | null {
    const d = DEMOS.find(x => x.id === id);
    if (!d) return null;
    return tidy({name: d.name.replace(/ \(an original loop\)$/, ''), ticks: d.ticks, length: d.length, layers: d.parts.map(p => {
        const inst = instrumentById(p.inst);
        return {inst, vol: p.vol ?? 100, mute: false, notes: parseLine(p.line, inst, p.at ?? 0)};
    })});
}
