import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SPRITES } from '../src/render/atlas-catalog';
import { assert, assertEqual, suite, test } from './harness';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const artDir = join(root, 'public/art');

function pngSize(path: string): { w: number; h: number } {
  const head = readFileSync(path).subarray(0, 33);
  assertEqual(head.toString('latin1', 0, 8), '\x89PNG\r\n\x1a\n', `${path} is a png`);
  return { w: head.readUInt32BE(16), h: head.readUInt32BE(20) };
}

export function runAtlasTests(): void {
  suite('atlas');

  const keys = Object.keys(SPRITES);
  test('catalog is populated', () => {
    assert(keys.length >= 100, `catalog has ${keys.length} keys`);
    assertEqual(new Set(keys).size, keys.length, 'catalog keys are unique');
  });

  test('every catalog file exists with the declared size', () => {
    for (const key of keys) {
      const entry = SPRITES[key];
      assert(entry.paths.length > 0, `${key} has at least one file`);
      for (const path of entry.paths) {
        const size = pngSize(join(artDir, path));
        if (entry.paths.length > 1) {
          assertEqual(size.w, entry.w, `${key} frame ${path} width`);
          assertEqual(size.h, entry.h, `${key} frame ${path} height`);
        } else {
          assertEqual(size.h, entry.h, `${key} sheet height`);
          assertEqual(size.w, entry.w * entry.frames, `${key} sheet width fits ${entry.frames} frames`);
        }
      }
    }
  });

  test('multi-frame entries declare a frame count that matches their files', () => {
    for (const key of keys) {
      const entry = SPRITES[key];
      if (entry.paths.length > 1) assertEqual(entry.frames, entry.paths.length, `${key} frame count`);
      if (entry.frames > 1) assert(entry.fps > 0, `${key} with ${entry.frames} frames needs an fps`);
      assert(entry.frames >= 1, `${key} has at least one frame`);
    }
  });

  test('the critical gameplay sprites are present', () => {
    const required = [
      'char.fire.idle',
      'char.fire.run',
      'char.fire.jump_up',
      'char.fire.fall',
      'char.fire.death',
      'char.fire.win',
      'char.water.idle',
      'char.water.run',
      'char.water.death',
      'char.water.win',
      'tile.brick_solid',
      'tile.brick_top',
      'liquid.fire.top',
      'liquid.fire.body',
      'liquid.water.top',
      'liquid.acid.top',
      'gem.fire',
      'gem.water',
      'gem.fx',
      'portal.a',
      'portal.b',
      'door.fire',
      'door.water',
      'lever.on',
      'lever.off',
      'button.gold.up',
      'button.gold.down',
      'crate.wood',
      'laser.beam.h',
      'laser.beam.v',
      'platform.mid',
      'bg.temple',
      'icon.hud_star_full',
    ];
    for (const key of required) assert(SPRITES[key] !== undefined, `catalog has ${key}`);
  });

  test('character sprites match the 24x34 hitbox with a 4,6 offset', () => {
    for (const element of ['fire', 'water']) {
      const idle = SPRITES[`char.${element}.idle`];
      assertEqual(idle.w, 32, `${element} sprite canvas width`);
      assertEqual(idle.h, 40, `${element} sprite canvas height`);
      assertEqual(4, (idle.w - 24) / 2, `${element} hitbox is horizontally centered`);
      assertEqual(6, idle.h - 34, `${element} hitbox sits 6px above the canvas bottom`);
    }
  });

  test('tiles and liquids are exactly one 40px tile', () => {
    for (const key of keys) {
      if (!key.startsWith('tile.') && !key.startsWith('liquid.')) continue;
      assertEqual(SPRITES[key].w, 40, `${key} width`);
      assertEqual(SPRITES[key].h, 40, `${key} height`);
    }
  });

  test('palette semantics survive: fire, water and acid use distinct files', () => {
    assert(SPRITES['liquid.fire.top'].paths[0].includes('fire'), 'fire liquid file');
    assert(SPRITES['liquid.water.top'].paths[0].includes('water'), 'water liquid file');
    assert(SPRITES['liquid.acid.top'].paths[0].includes('acid'), 'acid liquid file');
    assert(SPRITES['liquid.fire.top'].paths[0] !== SPRITES['liquid.water.top'].paths[0], 'fire and water differ');
  });
}
