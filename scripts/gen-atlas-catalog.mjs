import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const artDir = join(root, 'public/art');
const outFile = join(root, 'src/render/atlas-catalog.ts');

function pngSize(path) {
  const head = readFileSync(path).subarray(0, 33);
  if (head.toString('latin1', 0, 8) !== '\x89PNG\r\n\x1a\n') throw new Error(`not a png: ${path}`);
  return { w: head.readUInt32BE(16), h: head.readUInt32BE(20) };
}

function list(dir) {
  try {
    return readdirSync(join(artDir, dir)).filter((f) => f.endsWith('.png'));
  } catch {
    return [];
  }
}

const entries = new Map();
const problems = [];

function add(key, paths, frameWidth, fps) {
  const resolved = paths.map((p) => (Array.isArray(p) ? p : [p]));
  const flat = resolved.map(([file]) => file);
  let totalFrames = 0;
  for (const file of flat) {
    const full = join(artDir, file);
    let size;
    try {
      size = pngSize(full);
    } catch (error) {
      problems.push(`${key}: ${error.message}`);
      continue;
    }
    if (flat.length > 1) {
      if (size.w !== frameWidth || size.h === 0) problems.push(`${key}: ${file} is ${size.w}x${size.h}, expected ${frameWidth} wide`);
      totalFrames += 1;
    } else if (frameWidth === 0) {
      totalFrames = 1;
    } else if (size.w > frameWidth) {
      if (size.w % frameWidth !== 0) problems.push(`${key}: ${file} width ${size.w} is not a multiple of ${frameWidth}`);
      totalFrames = Math.round(size.w / frameWidth);
    } else {
      totalFrames = 1;
    }
  }
  const first = pngSize(join(artDir, flat[0]));
  const h = first.h;
  const w = frameWidth === 0 ? first.w : frameWidth;
  entries.set(key, { paths: flat, w, h, frames: totalFrames, fps: totalFrames > 1 ? fps : 0 });
}

const CHARS = [
  ['idle', 6, 8],
  ['run', 8, 14],
  ['jump_up', 2, 10],
  ['fall', 2, 10],
  ['land', 2, 12],
  ['push', 4, 8],
  ['death', 6, 12],
  ['win', 4, 10],
];

for (const element of ['fire', 'water']) {
  for (const [anim, , fps] of CHARS) {
    add(`char.${element}.${anim}`, [`characters/${element}/${element}_${anim}_sheet.png`], 32, fps);
  }
  add(`char.${element}.apex`, [`characters/${element}/${element}_jump_apex.png`], 32, 8);
}

for (const file of list('tiles')) {
  const name = file.replace('.png', '');
  add(`tile.${name}`, [`tiles/${file}`], 40, 0);
}

for (const element of ['fire', 'water', 'acid']) {
  add(`liquid.${element}.top`, [`liquids/liquid_${element}_top_sheet.png`], 40, 10);
  add(`liquid.${element}.body`, [`liquids/liquid_${element}_body_sheet.png`], 40, 6);
}

for (const gem of ['fire', 'water', 'bonus']) {
  add(`gem.${gem}`, [`gems/gem_${gem}_sheet.png`], 32, 10);
}
add('gem.fx', ['gems/gem_collect_fx_sheet.png'], 32, 16);

for (const portal of ['a', 'b', 'c']) {
  add(`portal.${portal}`, [`portals/portal_${portal}_sheet.png`], 40, 10);
}

for (const element of ['fire', 'water']) {
  add(`door.${element}`, [`doors/door_${element}_sheet.png`], 48, 12);
  add(`door.${element}.closed`, [`doors/door_${element}_closed.png`], 48, 0);
  add(`door.${element}.open`, [`doors/door_${element}_open.png`], 48, 0);
}

add('lever.sheet', ['mechanisms/lever_sheet.png'], 40, 12);
add('lever.off', ['mechanisms/lever_off.png'], 40, 0);
add('lever.on', ['mechanisms/lever_on.png'], 40, 0);

for (const color of ['fire', 'water', 'gold', 'purple']) {
  for (const state of ['up', 'mid', 'down']) {
    add(`button.${color}.${state}`, [`mechanisms/button_${color}_${state}.png`], 40, 0);
  }
}

for (const crate of ['wood', 'stone', 'iron']) {
  add(`crate.${crate}`, [`mechanisms/crate_${crate}.png`], 40, 0);
}

for (const dir of ['up', 'down', 'left', 'right']) {
  for (const state of ['on', 'off']) {
    add(`laser.emitter.${dir}.${state}`, [`mechanisms/laser_emitter_${dir}_${state}.png`], 40, 0);
  }
}

add('laser.beam.h', ['mechanisms/laser_beam_h_sheet.png'], 40, 14);
add('laser.beam.v', ['mechanisms/laser_beam_v_sheet.png'], 40, 14);
add('laser.impact', ['mechanisms/laser_impact_sheet.png'], 32, 16);

for (const part of ['single', 'left', 'mid', 'right']) {
  add(`platform.${part}`, [
    `mechanisms/platform_${part}_0.png`,
    `mechanisms/platform_${part}_1.png`,
  ], 40, 4);
}

for (const kind of ['fire', 'water', 'acid', 'dust']) {
  const frames = [0, 1, 2].map((i) => `particles/particle_${kind}_${i}.png`).filter((p) => {
    try {
      return statSync(join(artDir, p)).isFile();
    } catch {
      return false;
    }
  });
  add(`particle.${kind}`, frames, 16, 12);
}
add('particle.star', ['particles/particle_star.png'], 16, 0);

for (const file of list('hud')) {
  const name = file.replace('.png', '');
  add(`icon.${name}`, [`hud/${file}`], 0, 0);
}

add('bg.temple', ['backgrounds/bg_temple_1280x720.png'], 0, 0);
add('bg.far', ['backgrounds/bg_parallax_far.png'], 0, 0);
add('bg.mid', ['backgrounds/bg_parallax_mid.png'], 0, 0);

const sorted = [...entries.entries()].sort(([a], [b]) => a.localeCompare(b));
const lines = [];
lines.push('export interface SpriteEntry {');
lines.push('  paths: string[];');
lines.push('  w: number;');
lines.push('  h: number;');
lines.push('  frames: number;');
lines.push('  fps: number;');
lines.push('}');
lines.push('');
lines.push('export const SPRITES: Record<string, SpriteEntry> = {');
for (const [key, value] of sorted) {
  const paths = value.paths.map((p) => `'${p}'`).join(', ');
  lines.push(`  '${key}': { paths: [${paths}], w: ${value.w}, h: ${value.h}, frames: ${value.frames}, fps: ${value.fps} },`);
}
lines.push('};');
lines.push('');
lines.push(`export const SPRITE_COUNT = ${sorted.length};`);
lines.push('');

writeFileSync(outFile, lines.join('\n'));
console.log(`catalog: ${sorted.length} keys -> ${outFile}`);
if (problems.length) {
  console.log(`\n${problems.length} problems:`);
  for (const p of problems) console.log(`  - ${p}`);
  process.exitCode = 1;
}
