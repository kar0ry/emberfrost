import { TILE, TILE_ACID, TILE_LAVA, TILE_SOLID, TILE_WATER } from '../src/sim/constants';
import { moverPathTiles, moverRect } from '../src/sim/geometry';
import { parseLevel, tileAt } from '../src/sim/level';
import { LEVELS } from '../src/sim/levels';
import type { ParsedLevel } from '../src/sim/types';
import { assert, assertEqual, suite, test } from './harness';

const CHARS: Record<number, string> = {
  [TILE_SOLID]: '#',
  [TILE_WATER]: '~',
  [TILE_LAVA]: '^',
  [TILE_ACID]: '%',
};

export function dumpLevel(level: ParsedLevel): string {
  const grid: string[][] = [];
  for (let y = 0; y < level.h; y++) {
    const row: string[] = [];
    for (let x = 0; x < level.w; x++) {
      row.push(CHARS[tileAt(level, x, y)] ?? '.');
    }
    grid.push(row);
  }
  const put = (x: number, y: number, ch: string) => {
    if (y < 0 || y >= level.h || x < 0 || x >= level.w) return;
    grid[y][x] = ch;
  };
  for (const m of level.movers) {
    const start = moverRect(m, 0);
    const end = moverRect(m, 1);
    for (const r of [start, end]) {
      for (let y = Math.floor(r.y / TILE); y < Math.ceil((r.y + r.h) / TILE); y++) {
        for (let x = Math.floor(r.x / TILE); x < Math.ceil((r.x + r.w) / TILE); x++) put(x, y, m.kind === 'gate' ? 'G' : 'M');
      }
    }
  }
  for (const s of level.switches) put(s.x, s.y, s.kind === 'lever' ? 'L' : 'B');
  for (const l of level.lasers) put(l.x, l.y, 'Z');
  for (const g of level.gems) put(g.x, g.y, g.element === 'fire' ? 'f' : 'w');
  for (const p of level.portals) put(p.x, p.y, 'P');
  for (const b of level.boxes) put(b.x, b.y, 'X');
  for (const d of level.doors) put(d.x, d.y, d.element === 'fire' ? 'E' : 'W');
  for (let i = 0; i < 2; i++) put(level.spawns[i].x, level.spawns[i].y, i === 0 ? 'e' : 's');
  return grid.map((row, index) => `${String(index).padStart(2, ' ')} ${row.join('')}`).join('\n');
}

const isSolid = (level: ParsedLevel, x: number, y: number) => tileAt(level, x, y) === TILE_SOLID;

function supportBelow(level: ParsedLevel, x: number, y: number, depth = 3): boolean {
  for (let i = 1; i <= depth; i++) {
    if (isSolid(level, x, y + i)) return true;
  }
  return false;
}

function hazardAt(level: ParsedLevel, x: number, y: number): boolean {
  const tile = tileAt(level, x, y);
  return tile === TILE_WATER || tile === TILE_LAVA || tile === TILE_ACID;
}

export function runLevelValidation(): void {
  suite('levels');
  assertEqual(LEVELS.length, 20, 'there are twenty levels');
  const ids = LEVELS.map((l) => l.id);
  assertEqual(new Set(ids).size, ids.length, 'level ids are unique');

  for (const def of LEVELS) {
    const level = parseLevel(def);
    test(`level ${def.id} "${def.name}" parses and is well formed`, () => {
      assert(level.spawns[0].element === 'fire', 'ember is the fire character');
      assert(level.spawns[1].element === 'water', 'frost is the water character');
      assert(level.doors[0].element === 'fire', 'fire door belongs to ember');
      assert(level.doors[1].element === 'water', 'water door belongs to frost');

      for (let i = 0; i < 2; i++) {
        const spawn = level.spawns[i];
        assert(!isSolid(level, spawn.x, spawn.y), `spawn ${i} is not inside a wall`);
        assert(supportBelow(level, spawn.x, spawn.y), `spawn ${i} has ground within 3 tiles`);
        assert(!hazardAt(level, spawn.x, spawn.y), `spawn ${i} does not start in a hazard`);
      }

      for (const door of level.doors) {
        assert(!isSolid(level, door.x, door.y), 'door base is not inside a wall');
        assert(supportBelow(level, door.x, door.y, 1), 'door has direct ground support');
        assert(isSolid(level, door.x, door.y + 1), `door at ${door.x},${door.y} stands on solid ground`);
        assert(!isSolid(level, door.x + 1, door.y), 'door is two tiles wide and clear');
      }

      for (const gem of level.gems) {
        assert(!isSolid(level, gem.x, gem.y), `gem at ${gem.x},${gem.y} is not inside a wall`);
        assert(!hazardAt(level, gem.x, gem.y), `gem at ${gem.x},${gem.y} is not inside a hazard`);
      }

      for (const box of level.boxes) {
        assert(!isSolid(level, box.x, box.y), `box at ${box.x},${box.y} is not inside a wall`);
        assert(supportBelow(level, box.x, box.y), `box at ${box.x},${box.y} has ground below`);
      }

      for (const sw of level.switches) {
        assert(!isSolid(level, sw.x, sw.y), `switch at ${sw.x},${sw.y} is not inside a wall`);
        assert(isSolid(level, sw.x, sw.y + 1), `switch at ${sw.x},${sw.y} sits on solid ground`);
        assert(!hazardAt(level, sw.x, sw.y + 1), `switch at ${sw.x},${sw.y} is not on a hazard`);
      }

      for (const portal of level.portals) {
        assert(!isSolid(level, portal.x, portal.y), `portal at ${portal.x},${portal.y} is not inside a wall`);
        assert(supportBelow(level, portal.x, portal.y), `portal at ${portal.x},${portal.y} has ground below`);
        const pair = level.portals.filter((p) => p.pair === portal.pair);
        assertEqual(pair.length, 2, `portal pair ${portal.pair} has exactly two ends`);
      }

      for (const laser of level.lasers) {
        assert(!isSolid(level, laser.x, laser.y), `laser emitter at ${laser.x},${laser.y} is in open space`);
      }

      for (const mover of level.movers) {
        const cells = moverPathTiles(mover);
        for (const cell of cells) {
          assert(
            !isSolid(level, cell.x, cell.y),
            `mover ${mover.kind ?? 'platform'} at ${mover.x},${mover.y} sweeps through solid tile ${cell.x},${cell.y}`,
          );
        }
        assert(mover.speed > 0, 'mover speed is positive');
      }
    });
  }

  for (const def of LEVELS) {
    const level = parseLevel(def);
    process.stdout.write(`\n--- level ${def.id}: ${def.name} ---\n${dumpLevel(level)}\n`);
  }
}
