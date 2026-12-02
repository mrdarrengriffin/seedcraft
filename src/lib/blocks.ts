// src/lib/blocks.ts — blocks a builder can preview a plan in (the circles page's "block texture" mode and its 3D view). Each
// texture is read at run time in the visitor's browser (demo/game-icons.js), never shipped; `item: '…'` lets
// tools/icon-index.mjs index them. `color` is the flat colour used until (or instead of) the texture.
export interface BlockChoice { id: string; name: string; item: string; color: string }
export const BLOCKS: BlockChoice[] = [
    {id: 'stone_bricks', name: 'Stone bricks', item: 'block/stone_bricks', color: '#7a7a7a'},
    {id: 'cobblestone', name: 'Cobblestone', item: 'block/cobblestone', color: '#777777'},
    {id: 'smooth_stone', name: 'Smooth stone', item: 'block/smooth_stone', color: '#9e9e9e'},
    {id: 'deepslate_bricks', name: 'Deepslate bricks', item: 'block/deepslate_bricks', color: '#4a4a4f'},
    {id: 'oak_planks', name: 'Oak planks', item: 'block/oak_planks', color: '#a2834f'},
    {id: 'bricks', name: 'Bricks', item: 'block/bricks', color: '#966253'},
    {id: 'sandstone', name: 'Sandstone', item: 'block/sandstone', color: '#d8cb9b'},
    {id: 'quartz', name: 'Quartz', item: 'block/quartz_block_side', color: '#ebe5de'},
    {id: 'white_concrete', name: 'White concrete', item: 'block/white_concrete', color: '#cfd5d6'},
    {id: 'red_concrete', name: 'Red concrete', item: 'block/red_concrete', color: '#8e2121'},
    {id: 'terracotta', name: 'Terracotta', item: 'block/terracotta', color: '#985e43'},
    {id: 'prismarine_bricks', name: 'Prismarine bricks', item: 'block/prismarine_bricks', color: '#63ab9e'},
    {id: 'gold_block', name: 'Gold', item: 'block/gold_block', color: '#f6d03d'},
    {id: 'amethyst_block', name: 'Amethyst', item: 'block/amethyst_block', color: '#8662bf'},
    {id: 'glass', name: 'Glass', item: 'block/glass', color: '#c0dbe0'},
];
export const blockById = (id: string) => BLOCKS.find(b => b.id === id);
