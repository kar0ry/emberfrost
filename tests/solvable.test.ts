import {
  GRAVITY,
  JUMP_SPEED,
  RUN_SPEED,
  TILE,
  TILE_ACID,
  TILE_LAVA,
  TILE_SOLID,
  TILE_WATER,
} from '../src/sim/constants';
import { moverRect } from '../src/sim/geometry';
import { parseLevel } from '../src/sim/level';
import { LEVELS } from '../src/sim/levels';
import type { ElementKind, ParsedLevel } from '../src/sim/types';
import { assert, check, suite, test } from './harness';

const JUMP_TILES = Math.floor(JUMP_SPEED ** 2 / (2 * GRAVITY) / TILE);
const REACH_TILES = Math.floor((RUN_SPEED * (2 * JUMP_SPEED / GRAVITY)) / TILE);
const MAX_DROP = 8;

interface Grid {
  solid: boolean[];
  hazard: number[];
  w: number;
  h: number;
  stand: boolean[];
}

function buildGrid(level: ParsedLevel): Grid {
  const w = level.w;
  const h = level.h;
  const solid = new Array<boolean>(w * h).fill(false);
  const hazard = new Array<number>(w * h).fill(0);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const tile = level.tiles[y * w + x];
      solid[y * w + x] = tile === TILE_SOLID;
      hazard[y * w + x] = tile === TILE_ACID || tile === TILE_LAVA || tile === TILE_WATER ? tile : 0;
    }
  }
  for (const def of level.movers) {
    if (def.kind === 'gate') continue;
    for (const t of [0, 1]) {
      const r = moverRect(def, t);
      for (let ty = Math.floor(r.y / TILE); ty < Math.ceil((r.y + r.h) / TILE); ty++) {
        for (let tx = Math.floor(r.x / TILE); tx < Math.ceil((r.x + r.w) / TILE); tx++) {
          if (tx < 0 || ty < 0 || tx >= w || ty >= h) continue;
          solid[ty * w + tx] = true;
        }
      }
    }
  }
  return { solid, hazard, w, h, stand: new Array<boolean>(w * h).fill(false) };
}

function cellFree(grid: Grid, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= grid.w || y >= grid.h) return false;
  return !grid.solid[y * grid.w + x];
}

function walkable(grid: Grid, x: number, y: number, element: ElementKind): boolean {
  if (!cellFree(grid, x, y)) return false;
  const tile = grid.hazard[y * grid.w + x];
  if (tile === TILE_ACID) return false;
  if (tile === TILE_LAVA) return element === 'fire';
  if (tile === TILE_WATER) return element === 'water';
  return true;
}

function floorAt(grid: Grid, x: number, y: number): boolean {
  if (y + 1 >= grid.h) return true;
  return grid.solid[(y + 1) * grid.w + x];
}

function standable(grid: Grid, x: number, y: number, element: ElementKind): boolean {
  if (!walkable(grid, x, y, element)) return false;
  return floorAt(grid, x, y) || cellFree(grid, x, y + 1);
}

export function reachable(grid: Grid, sx: number, sy: number, element: ElementKind): Set<number> {
  const seen = new Set<number>();
  const queue: Array<[number, number]> = [];
  const push = (x: number, y: number) => {
    if (!standable(grid, x, y, element)) return;
    const id = y * grid.w + x;
    if (seen.has(id)) return;
    seen.add(id);
    queue.push([x, y]);
  };
  push(sx, sy);
  while (queue.length > 0) {
    const [x, y] = queue.pop() as [number, number];
    for (let dx = -1; dx <= 1; dx += 2) push(x + dx, y);
    for (let dy = -JUMP_TILES; dy <= 0; dy++) {
      for (let dx = -REACH_TILES; dx <= REACH_TILES; dx++) {
        if (dx === 0 && dy === 0) continue;
        push(x + dx, y + dy);
      }
    }
    for (let drop = 1; drop <= MAX_DROP; drop++) {
      const ny = y + drop;
      if (ny >= grid.h) break;
      let blocked = false;
      for (let dx = -REACH_TILES; dx <= REACH_TILES; dx++) {
        if (grid.solid[ny * grid.w + x + dx]) {
          blocked = true;
          break;
        }
      }
      for (let dx = -REACH_TILES; dx <= REACH_TILES; dx++) push(x + dx, ny);
      if (blocked) break;
    }
  }
  return seen;
}

function hasCell(set: Set<number>, grid: Grid, x: number, y: number): boolean {
  return set.has(y * grid.w + x);
}

export function runSolvableTests(): void {
  suite('solvable');

  check(
    'a jump clears two tiles and spans three, so the reachability model is honest',
    JUMP_TILES === 2 && REACH_TILES === 3,
    `jump ${JUMP_TILES} tiles, reach ${REACH_TILES} tiles`,
  );

  for (const def of LEVELS) {
    const level = parseLevel(def);
    const grid = buildGrid(level);
    test(`level ${def.id} "${def.name}" can be finished with the real jump rules`, () => {
      const results = (['fire', 'water'] as const).map((element) => {
        const index = element === 'fire' ? 0 : 1;
        const spawn = level.spawns[index];
        const seen = reachable(grid, spawn.x, spawn.y, element);
        const door = level.doors[index];
        const doorOk = hasCell(seen, grid, door.x, door.y) || hasCell(seen, grid, door.x + 1, door.y);
        assert(doorOk, `the ${element} door at ${door.x},${door.y} is reachable from spawn ${spawn.x},${spawn.y}`);
        return { element, seen };
      });

      for (const gem of level.gems) {
        const set = results.find((r) => r.element === gem.element);
        assert(set, `gem ${gem.x},${gem.y} belongs to a live element`);
        let ok = false;
        for (let dx = -1; dx <= 1 && !ok; dx++) {
          for (let dy = 0; dy <= JUMP_TILES && !ok; dy++) {
            if (hasCell(set.seen, grid, gem.x + dx, gem.y + dy)) ok = true;
          }
        }
        assert(ok, `the ${gem.element} gem at ${gem.x},${gem.y} is reachable`);
      }

      for (const sw of level.switches) {
        let ok = false;
        for (const element of ['fire', 'water'] as const) {
          const set = results.find((r) => r.element === element);
          if (!set) continue;
          for (let dx = -1; dx <= 1 && !ok; dx++) {
            if (hasCell(set.seen, grid, sw.x + dx, sw.y)) ok = true;
          }
        }
        assert(ok, `${sw.kind} ${sw.signal} at ${sw.x},${sw.y} can be reached by someone`);
      }
    });
  }
}
