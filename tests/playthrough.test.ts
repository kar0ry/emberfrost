import {
  INPUT_DOWN,
  INPUT_JUMP,
  INPUT_LEFT,
  INPUT_RIGHT,
  PLAYER_H,
  PLAYER_W,
  TILE,
  TILE_ACID,
  TILE_LAVA,
  TILE_SOLID,
  TILE_WATER,
} from '../src/sim/constants';
import { parseLevel, tileAt } from '../src/sim/level';
import { LEVELS } from '../src/sim/levels';
import { Sim } from '../src/sim/sim';
import { assert, suite, test } from './harness';

type Index = 0 | 1;

export type Step =
  | { kind: 'walk'; x: number }
  | { kind: 'mount'; x: number }
  | { kind: 'jump'; x: number }
  | { kind: 'idle'; sec: number }
  | { kind: 'until'; test: (sim: Sim, index: Index) => boolean; maxSec?: number }
  | { kind: 'enter' };

export type Plans = [Step[], Step[]];

const MAX_SECONDS = 45;
const STALL_FRAMES = 16;

interface Runner {
  step: number;
  frames: number;
  hold: number;
  cooldown: number;
  stall: number;
  idle: number;
  wait: number;
  done: boolean;
  mounting: boolean;
  attempts: number;
}

function lethalFor(tile: number, index: Index): boolean {
  if (tile === TILE_ACID) return true;
  if (tile === TILE_LAVA) return index !== 0;
  if (tile === TILE_WATER) return index !== 1;
  return false;
}

function aheadIsDanger(sim: Sim, index: Index, dir: number): boolean {
  const p = sim.players[index];
  const feetY = p.y + PLAYER_H - 4;
  const edge = p.x + (dir > 0 ? PLAYER_W : 0);
  const ty = Math.floor(feetY / TILE);
  for (let d = 2; d <= 30; d += 4) {
    const tx = Math.floor((edge + dir * d) / TILE);
    if (lethalFor(tileAt(sim.level, tx, ty), index)) return true;
  }
  return false;
}

function dangerUnderfoot(sim: Sim, index: Index): boolean {
  const p = sim.players[index];
  const feetY = p.y + PLAYER_H - 4;
  const ty = Math.floor(feetY / TILE);
  for (const dx of [0, PLAYER_W]) {
    const tx = Math.floor((p.x + dx) / TILE);
    if (lethalFor(tileAt(sim.level, tx, ty), index)) return true;
  }
  return false;
}

function aheadIsWall(sim: Sim, index: Index, dir: number): boolean {
  const p = sim.players[index];
  const tx = Math.floor((p.x + PLAYER_W / 2 + dir * 17) / TILE);
  const ty = Math.floor((p.y + PLAYER_H - 4) / TILE);
  return tileAt(sim.level, tx, ty) === TILE_SOLID;
}

function gapAhead(sim: Sim, index: Index, dir: number): boolean {
  const p = sim.players[index];
  const front = p.x + (dir > 0 ? PLAYER_W : 0);
  const tx = Math.floor((front + dir * 10) / TILE);
  const ty = Math.floor((p.y + PLAYER_H - 4) / TILE);
  if (tileAt(sim.level, tx, ty) === TILE_SOLID) return false;
  return tileAt(sim.level, tx, ty + 1) !== TILE_SOLID;
}

function benchAt(sim: Sim, index: Index, x: number): { x: number; y: number; w: number; lift: number } | null {
  const p = sim.players[index];
  const px = x * TILE;
  const feetRow = Math.floor((p.y + PLAYER_H) / TILE);
  const solidAt = (tx: number, ty: number): boolean => {
    if (tileAt(sim.level, tx, ty) === TILE_SOLID) return true;
    const cx = tx * TILE + TILE / 2;
    const cy = ty * TILE + TILE / 2;
    return sim.moverRects().some((r) => cx > r.x && cx < r.x + r.w && cy > r.y && cy < r.y + r.h);
  };
  for (const lift of [1, 2]) {
    const ty = feetRow - lift;
    const tx = Math.floor(px / TILE);
    if (!solidAt(tx, ty)) continue;
    let left = tx;
    let right = tx;
    while (solidAt(left - 1, ty)) left -= 1;
    while (solidAt(right + 1, ty)) right += 1;
    return { x: left * TILE, y: ty * TILE, w: (right - left + 1) * TILE, lift };
  }
  return null;
}

function makeRunner(): Runner {
  return { step: 0, frames: 0, hold: 0, cooldown: 0, stall: 0, idle: 0, wait: 0, done: false, mounting: false, attempts: 0 };
}

function drive(sim: Sim, index: Index, plan: Step[], state: Runner): number {
  if (state.done) return 0;
  const p = sim.players[index];
  const current = plan[state.step];
  if (!current) {
    state.done = true;
    return 0;
  }
  state.frames += 1;
  if (state.cooldown > 0) state.cooldown -= 1;

  const holdJump = (): boolean => {
    if (state.hold <= 0) return false;
    state.hold -= 1;
    return true;
  };

  const jumpNow = (): boolean => {
    if (state.cooldown > 0) return false;
    if (!p.onGround) return false;
    state.hold = 21;
    state.cooldown = 25;
    return true;
  };

  if (current.kind === 'idle') {
    state.idle += 1 / 60;
    if (state.idle >= current.sec) {
      state.step += 1;
      state.idle = 0;
    }
    return 0;
  }

  if (current.kind === 'until') {
    state.wait += 1 / 60;
    const limit = current.maxSec ?? 30;
    if (current.test(sim, index) || state.wait >= limit) {
      state.step += 1;
      state.wait = 0;
    }
    return 0;
  }

  if (current.kind === 'enter') {
    const door = sim.level.doors[index];
    const doorX = door.x * TILE + TILE;
    const target = doorX;
    const delta = target - (p.x + PLAYER_W / 2);
    if (p.entered) {
      state.step += 1;
      return 0;
    }
    if (Math.abs(delta) > 8) {
      return delta > 0 ? INPUT_RIGHT : INPUT_LEFT;
    }
    return INPUT_DOWN;
  }

  if (current.kind === 'mount') {
    const bench = benchAt(sim, index, current.x);
    const feet = p.y + PLAYER_H;
    const centre = bench ? bench.x + bench.w / 2 : current.x * TILE;
    if (state.mounting) {
      if (p.onGround) {
        state.mounting = false;
        if (bench && feet <= bench.y + 8) {
          state.step += 1;
          state.attempts = 0;
        } else if (state.attempts >= 4) {
          state.step += 1;
          state.attempts = 0;
        }
        return 0;
      }
      let input = p.x + PLAYER_W / 2 < centre ? INPUT_RIGHT : INPUT_LEFT;
      if (holdJump()) input |= INPUT_JUMP;
      return input;
    }
    if (!bench) {
      state.step += 1;
      return 0;
    }
    if (p.onGround && feet <= bench.y + 6) {
      state.step += 1;
      state.attempts = 0;
      return 0;
    }
    let input = centre > p.x + PLAYER_W / 2 ? INPUT_RIGHT : INPUT_LEFT;
    if (holdJump()) return input | INPUT_JUMP;
    const dir = centre > p.x + PLAYER_W / 2 ? 1 : -1;
    const front = p.x + (dir > 0 ? PLAYER_W : 0);
    const distanceToEdge = dir > 0 ? bench.x - front : front - (bench.x + bench.w);
    const travel = bench.lift === 1 ? 127 : 104;
    const want = travel - 45;
    const fast = Math.abs(p.vx) > 150;
    if (p.onGround && distanceToEdge < want - 12) {
      return bench.x > p.x + PLAYER_W / 2 ? INPUT_LEFT : INPUT_RIGHT;
    }
    if (p.onGround && fast && distanceToEdge > want - 10 && distanceToEdge < want + 10) {
      if (jumpNow()) {
        input |= INPUT_JUMP;
        state.mounting = true;
        state.attempts += 1;
      }
    }
    return input;
  }

  const target = current.x * TILE;
  const delta = target - (p.x + PLAYER_W / 2);
  if (Math.abs(delta) < 7) {
    state.step += 1;
    state.stall = 0;
    return 0;
  }
  const dir = delta > 0 ? 1 : -1;
  let input = dir > 0 ? INPUT_RIGHT : INPUT_LEFT;
  if (holdJump()) return input | INPUT_JUMP;
  const forcedJump = current.kind === 'jump';
  const wall = aheadIsWall(sim, index, dir);
  const danger = aheadIsDanger(sim, index, dir);
  if (Math.abs(p.vx) < 12) state.stall += 1;
  else state.stall = 0;
  const earlyJump = danger && !dangerUnderfoot(sim, index);
  const gap = p.onGround && gapAhead(sim, index, dir);
  if (forcedJump || wall || earlyJump || gap || state.stall > STALL_FRAMES) {
    state.stall = 0;
    if (jumpNow()) input |= INPUT_JUMP;
  }
  return input;
}

export function playLevel(levelIndex: number, plans: Plans): void {
  const level = parseLevel(LEVELS[levelIndex]);
  const sim = new Sim(level);
  const runners: [Runner, Runner] = [makeRunner(), makeRunner()];
  const maxFrames = 60 * MAX_SECONDS;
  let frames = 0;
  while (frames < maxFrames && sim.status === 'playing') {
    const inputs: [number, number] = [
      drive(sim, 0, plans[0], runners[0]),
      drive(sim, 1, plans[1], runners[1]),
    ];
    sim.step(inputs);
    frames += 1;
  }
  const describe = (index: Index): string => {
    const p = sim.players[index];
    return `p${index} step ${runners[index].step} at ${(p.x / TILE).toFixed(2)},${(p.y / TILE).toFixed(2)} alive=${p.alive} entered=${p.entered}`;
  };
  assert(
    sim.status === 'complete',
    `level ${levelIndex + 1} not finished in ${(frames / 60).toFixed(1)}s (status ${sim.status}): ${describe(0)} | ${describe(1)}`,
  );
}

const walk = (x: number): Step => ({ kind: 'walk', x });
export const jump = (x: number): Step => ({ kind: 'jump', x });
const mount = (x: number): Step => ({ kind: 'mount', x });
const idle = (sec: number): Step => ({ kind: 'idle', sec });
const until = (test: (sim: Sim, index: Index) => boolean, maxSec = 30): Step => ({
  kind: 'until',
  test,
  maxSec,
});
const enter = (): Step => ({ kind: 'enter' });
const rideUp = (targetY: number) => until((sim, i) => sim.players[i].y < targetY, 20);
const doorX = (levelIndex: number, index: Index): number => {
  const level = parseLevel(LEVELS[levelIndex]);
  return (level.doors[index].x * TILE + TILE) / TILE;
};
const finish = (levelIndex: number): Plans => [
  [walk(doorX(levelIndex, 0)), enter()],
  [walk(doorX(levelIndex, 1)), enter()],
];

const PLANS: Record<number, Plans> = {
  1: finish(0),
  2: [
    [mount(16.9), rideUp(372), walk(27), enter()],
    [until((sim) => sim.players[0].y < 600, 15), walk(6.5), until((sim) => sim.players[0].y < 372, 25), walk(3), enter()],
  ],
  3: [
    [until((sim) => sim.players[1].y < 600, 15), walk(4.5), until((sim) => sim.movers[1].t > 0.9, 25), walk(29), enter()],
    [mount(8.9), rideUp(452), walk(15.5), walk(18), enter()],
  ],
  9: [
    [mount(6.5), mount(11.5), walk(11), enter()],
    [mount(23.5), mount(20.5), walk(20), enter()],
  ],
  10: [
    [mount(14.9), rideUp(372), walk(25), enter()],
    [until((sim) => sim.players[0].y < 600, 15), walk(20.5), until((sim) => sim.players[0].y < 372, 25), walk(3), enter()],
  ],
  13: finish(12),
  17: [
    [mount(10.5), mount(15.5), mount(20.5), walk(21), enter()],
    [mount(10.5), mount(15.5), walk(15), enter()],
  ],
  27: [
    [walk(2.5), walk(25), enter()],
    [walk(29.5), walk(4), enter()],
  ],
};

export function traceLevel(levelIndex: number, plans: Plans, limitSec = 6): void {
  const level = parseLevel(LEVELS[levelIndex]);
  const sim = new Sim(level);
  const runners: [Runner, Runner] = [makeRunner(), makeRunner()];
  const last = [0, 0];
  for (let f = 0; f < 60 * limitSec && sim.status === 'playing'; f++) {
    const inputs: [number, number] = [
      drive(sim, 0, plans[0], runners[0]),
      drive(sim, 1, plans[1], runners[1]),
    ];
    sim.step(inputs);
    for (let i = 0; i < 2; i++) {
      const p = sim.players[i as Index];
      const gap = p.y - last[i];
      if (f % 4 === 0 || Math.abs(gap) > 90) {
        process.stdout.write(
          `${f} p${i} st${runners[i as Index].step} x${(p.x / TILE).toFixed(2)} y${(p.y / TILE).toFixed(2)} vy${p.vy.toFixed(0)} g${p.onGround ? 1 : 0} j${inputs[i as Index] & INPUT_JUMP ? 1 : 0} alive${p.alive ? 1 : 0}\n`,
        );
      }
      last[i] = p.y;
    }
  }
  process.stdout.write(`status ${sim.status}\n`);
}

export function runPlaythroughTests(): void {
  suite('playthrough');
  for (const key of Object.keys(PLANS)) {
    const levelIndex = Number(key) - 1;
    test(`level ${key} "${LEVELS[levelIndex].name}" is finished by a scripted run`, () => {
      playLevel(levelIndex, PLANS[Number(key)]);
    });
  }
  for (const key of Object.keys(PLANS)) {
    const levelIndex = Number(key) - 1;
    test(`level ${key} keeps its finishing script in sync with the door rule`, () => {
      const plans = PLANS[Number(key)];
      const usesEnter = plans[0].some((s) => s.kind === 'enter') || plans[1].some((s) => s.kind === 'enter');
      assert(usesEnter, `level ${levelIndex + 1} scripts a deliberate door entry`);
    });
  }
  void finish;
  void idle;
}
