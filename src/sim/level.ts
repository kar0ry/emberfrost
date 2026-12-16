import { DOOR_H, DOOR_W, TILE_ACID, TILE_EMPTY, TILE_LAVA, TILE_SOLID, TILE_WATER } from './constants';
import type { LevelDef, ParsedLevel } from './types';

export const GRID_W = 32;
export const GRID_H = 18;
const INTERIOR_W = GRID_W - 2;
const INTERIOR_H = GRID_H - 2;

const CHAR_TO_TILE: Record<string, number> = {
  '.': TILE_EMPTY,
  '#': TILE_SOLID,
  '~': TILE_WATER,
  '^': TILE_LAVA,
  '%': TILE_ACID,
};

export { DOOR_W, DOOR_H };

export function parseLevel(def: LevelDef): ParsedLevel {
  if (def.rows.length > INTERIOR_H) {
    throw new Error(`level ${def.id}: ${def.rows.length} interior rows exceeds ${INTERIOR_H}`);
  }
  if (def.spawns[0]?.element !== 'fire' || def.spawns[1]?.element !== 'water') {
    throw new Error(`level ${def.id}: spawns must list fire first and water second`);
  }
  if (def.doors[0]?.element !== 'fire' || def.doors[1]?.element !== 'water') {
    throw new Error(`level ${def.id}: doors must list fire first and water second`);
  }
  const tiles = new Uint8Array(GRID_W * GRID_H);
  for (let y = 0; y < GRID_H; y++) {
    for (let x = 0; x < GRID_W; x++) {
      const border = y === 0 || y === GRID_H - 1 || x === 0 || x === GRID_W - 1;
      tiles[y * GRID_W + x] = border ? TILE_SOLID : TILE_EMPTY;
    }
  }
  def.rows.forEach((row, index) => {
    if (row.length > INTERIOR_W) {
      throw new Error(`level ${def.id}: row ${index} is ${row.length} chars, max ${INTERIOR_W}`);
    }
    const y = index + 1;
    for (let i = 0; i < row.length; i++) {
      const tile = CHAR_TO_TILE[row[i]];
      if (tile === undefined) {
        throw new Error(`level ${def.id}: unknown tile char "${row[i]}" at row ${index}`);
      }
      tiles[y * GRID_W + i + 1] = tile;
    }
  });

  const signals = [...new Set([
    ...(def.switches ?? []).map((s) => s.signal),
    ...(def.lasers ?? []).map((l) => l.signal),
    ...(def.movers ?? []).flatMap((m) => m.requires),
  ])].sort();

  const signalsUsed = new Set(signals);
  for (const source of (def.switches ?? [])) {
    if (!signalsUsed.has(source.signal)) {
      throw new Error(`level ${def.id}: switch signal "${source.signal}" is never consumed`);
    }
  }

  return {
    id: def.id,
    name: def.name,
    hint: def.hint,
    w: GRID_W,
    h: GRID_H,
    tiles,
    spawns: def.spawns,
    doors: def.doors,
    gems: def.gems ?? [],
    switches: def.switches ?? [],
    movers: def.movers ?? [],
    lasers: def.lasers ?? [],
    portals: def.portals ?? [],
    boxes: def.boxes ?? [],
    signals,
    times: def.times,
  };
}

export function tileAt(level: ParsedLevel, tx: number, ty: number): number {
  if (tx < 0 || ty < 0 || tx >= level.w || ty >= level.h) {
    return TILE_SOLID;
  }
  return level.tiles[ty * level.w + tx];
}
