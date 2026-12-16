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
import { assert, assertEqual, suite, test } from './harness';

type Index = 0 | 1;

export type Step =
  | { kind: 'walk'; x: number }
  | { kind: 'mount'; x: number }
  | { kind: 'jump'; x: number }
  | { kind: 'idle'; sec: number }
  | { kind: 'until'; test: (sim: Sim, index: Index) => boolean; maxSec?: number }
  | { kind: 'push'; dir: number; sec: number }
  | { kind: 'pushUntil'; dir: number; test: (sim: Sim, index: Index) => boolean; maxSec?: number }
  | { kind: 'enter' };

export type Plans = [Step[], Step[]];

const MAX_SECONDS = 90;
const STALL_FRAMES = 16;

interface Runner {
  step: number;
  frames: number;
  hold: number;
  cooldown: number;
  stall: number;
  idle: number;
  wait: number;
  dir: number;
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
    while (left > 1 && solidAt(left - 1, ty)) left -= 1;
    while (right < 30 && solidAt(right + 1, ty)) right += 1;
    return { x: left * TILE, y: ty * TILE, w: (right - left + 1) * TILE, lift };
  }
  return null;
}

export function makeRunner(): Runner {
  return { step: 0, frames: 0, hold: 0, cooldown: 0, stall: 0, idle: 0, wait: 0, dir: 1, done: false, mounting: false, attempts: 0 };
}

export function drive(sim: Sim, index: Index, plan: Step[], state: Runner): number {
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

  if (current.kind === 'push') {
    state.idle += 1 / 60;
    if (state.idle >= current.sec) {
      state.step += 1;
      state.idle = 0;
    }
    return current.dir > 0 ? INPUT_RIGHT : INPUT_LEFT;
  }

  if (current.kind === 'pushUntil') {
    state.wait += 1 / 60;
    if (current.test(sim, index) || state.wait >= (current.maxSec ?? 20)) {
      state.step += 1;
      state.wait = 0;
    }
    return current.dir > 0 ? INPUT_RIGHT : INPUT_LEFT;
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
      if (!p.onGround) {
        const steer = p.x + PLAYER_W / 2 < centre ? 1 : -1;
        state.dir = steer;
        let input = steer > 0 ? INPUT_RIGHT : INPUT_LEFT;
        if (holdJump()) input |= INPUT_JUMP;
        return input;
      }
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
    if (!bench) {
      if (!p.onGround) {
        let input = state.dir > 0 ? INPUT_RIGHT : INPUT_LEFT;
        if (holdJump()) input |= INPUT_JUMP;
        return input;
      }
      state.step += 1;
      return 0;
    }
    if (p.onGround && feet <= bench.y + 6) {
      state.step += 1;
      state.attempts = 0;
      return 0;
    }
    const approach = centre > p.x + PLAYER_W / 2 ? 1 : -1;
    const front = p.x + (approach > 0 ? PLAYER_W : 0);
    const distanceToEdge = approach > 0 ? bench.x - front : front - (bench.x + bench.w);
    const travel = bench.lift === 1 ? 127 : 104;
    const want = travel - 45;
    state.dir = approach;
    let input = approach > 0 ? INPUT_RIGHT : INPUT_LEFT;
    if (holdJump()) return input | INPUT_JUMP;
    if (p.onGround && distanceToEdge > want + 12 && aheadIsDanger(sim, index, approach) && !dangerUnderfoot(sim, index)) {
      if (jumpNow()) {
        state.mounting = true;
        state.attempts += 1;
        return input | INPUT_JUMP;
      }
    }
    const fast = Math.abs(p.vx) > 150;
    if (p.onGround && distanceToEdge < want - 20) {
      return bench.x > p.x + PLAYER_W / 2 ? INPUT_LEFT : INPUT_RIGHT;
    }
    if (p.onGround && fast && distanceToEdge < want + 10 && distanceToEdge > 4) {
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
    if (p.onGround) {
      state.step += 1;
      state.stall = 0;
      return 0;
    }
    const held = state.dir > 0 ? INPUT_RIGHT : INPUT_LEFT;
    return holdJump() ? held | INPUT_JUMP : held;
  }
  state.dir = delta > 0 ? 1 : -1;
  const dir = state.dir;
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

export function runPlan(levelIndex: number, plans: Plans): { ok: boolean; message: string } {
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
  return {
    ok: sim.status === 'complete',
    message: `level ${levelIndex + 1} not finished in ${(frames / 60).toFixed(1)}s (status ${sim.status}): ${describe(0)} | ${describe(1)}`,
  };
}

export function playLevel(levelIndex: number, plans: Plans): void {
  const result = runPlan(levelIndex, plans);
  assert(result.ok, result.message);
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
const push = (dir: number, sec: number): Step => ({ kind: 'push', dir, sec });
const pushUntil = (dir: number, test: (sim: Sim, index: Index) => boolean, maxSec = 20): Step => ({
  kind: 'pushUntil',
  dir,
  test,
  maxSec,
});
const rideUp = (targetY: number) => until((sim, i) => sim.players[i].y < targetY, 20);
const doorX = (levelIndex: number, index: Index): number => {
  const level = parseLevel(LEVELS[levelIndex]);
  return (level.doors[index].x * TILE + TILE) / TILE;
};
const finish = (levelIndex: number): Plans => [
  [walk(doorX(levelIndex, 0)), enter()],
  [walk(doorX(levelIndex, 1)), enter()],
];

const onLift = (index: Index, x0: number, x1: number): Step =>
  until((sim) => {
    const p = sim.players[index];
    return p.alive && p.onGround && p.y < 620 && p.x > x0 * TILE && p.x < x1 * TILE;
  }, 45);

const bridgeAt = (mover: number, test: (x: number, dir: number) => boolean, maxSec = 25): Step =>
  until((sim) => test(sim.movers[mover].x, sim.movers[mover].dir), maxSec);

const sig = (name: string) => (sim: Sim): boolean => {
  const index = sim.level.signals.indexOf(name);
  return index >= 0 && sim.isSignalActive(index);
};

export const PLANS: Record<number, Plans> = {
  1: finish(0),
  2: [
    [mount(16.9), rideUp(372), walk(27), enter()],
    [until((sim) => sim.players[0].y < 600, 15), walk(6.5), until((sim) => sim.players[0].y < 372, 25), walk(3), enter()],
  ],
  3: [
    [until((sim) => sim.players[1].y < 600, 15), walk(5), until((sim) => sim.movers[1].t > 0.9, 25), walk(29), enter()],
    [mount(8.9), rideUp(452), walk(16), walk(18), enter()],
  ],
  4: [
    [mount(8.9), rideUp(400), walk(14.5), walk(19), until((sim) => sim.players[0].y > 620, 25), walk(27), enter()],
    [idle(1.6), walk(22.5), until(sig('L'), 60), walk(29), enter()],
  ],
  5: [
    [until((sim) => sim.movers[0].t > 0.9, 40), walk(27), enter()],
    [walk(13.2), push(1, 0.8), until((sim) => sim.players[1].x < 9 * TILE, 20), idle(0.5), walk(6.5), until(sig('G'), 10), walk(7.5), enter()],
  ],
  6: [
    [bridgeAt(0, (x, d) => x < 13.6 && d < 0), mount(15), until((sim) => sim.movers[0].x > 19.5, 30), until((sim) => sim.players[1].y < 620, 60), walk(24), until((sim) => sim.players[1].entered, 90), walk(28), enter()],
    [bridgeAt(0, (x, d) => x < 13.6 && d < 0), mount(15), until((sim) => sim.movers[0].x > 19.5, 30), walk(26), mount(26.5), until((sim) => sim.movers[1].t > 0.95, 60), walk(27), enter()],
  ],
  7: [
    [until((sim) => sim.movers[0].t > 0.995, 30), mount(9.5), walk(15.5), walk(26), enter()],
    [walk(6.5), until((sim) => sim.movers[1].t > 0.995, 40), mount(9.5), walk(28), enter()],
  ],
  8: [
    [idle(2.5), walk(3.5), until((sim) => sim.players[1].onGround && sim.players[1].y < 375, 60), walk(22.5), mount(25), until((sim) => sim.movers[1].t > 0.9, 45), walk(28.5), walk(26), until((sim) => sim.players[0].y > 620, 30), walk(27), enter()],
    [mount(10.9), until((sim) => sim.movers[0].t > 0.95, 40), walk(13.3), until((sim) => sim.players[0].onGround && sim.players[0].y < 620 && sim.players[0].x > 24 * TILE, 120), walk(14.5), until((sim) => sim.movers[1].t > 0.92, 60), walk(11.4), walk(29), enter()],
  ],
  9: [
    [mount(6.5), mount(11.5), walk(11), enter()],
    [mount(23.5), mount(20.5), walk(20), enter()],
  ],
  10: [
    [mount(14.9), rideUp(372), walk(25), enter()],
    [until((sim) => sim.players[0].y < 600, 15), walk(20.5), until((sim) => sim.players[0].y < 372, 25), walk(3), enter()],
  ],
  11: [
    [mount(7.9), until((sim) => sim.movers[0].t > 0.95, 30), walk(16.5), walk(13), enter()],
    [onLift(0, 6.8, 9.5), walk(10.5), until((sim) => sim.movers[0].t > 0.95, 30), until((sim) => sim.movers[1].t > 0.9, 35), walk(28), enter()],
  ],
  12: [
    [idle(2.5), walk(25.5), until((sim) => sim.players[1].entered, 80), walk(2), enter()],
    [mount(15.9), until((sim) => sim.movers[0].t > 0.9, 40), walk(11), enter()],
  ],
  13: finish(12),
  14: [
    [onLift(1, 17.5, 20.5), walk(2.5), until((sim) => sim.players[1].entered, 80), walk(4), enter()],
    [mount(18.9), until((sim) => sim.movers[0].t > 0.9, 40), walk(24), enter()],
  ],
  15: [
    [mount(11.5), until((sim) => sim.movers[0].t > 0.95, 60), walk(7), enter()],
    [idle(2.5), walk(17.5), until(sig('G'), 20), until((sim) => sim.movers[1].t > 0.9, 30), walk(28), enter()],
  ],
  16: [
    [idle(3), walk(16.5), walk(28), enter()],
    [mount(14.9), until((sim) => sim.movers[0].t > 0.9, 40), walk(11), enter()],
  ],
  17: [
    [mount(10.5), mount(15.5), mount(20.5), walk(21), enter()],
    [mount(10.5), mount(15.5), walk(15), enter()],
  ],
  18: [
    [mount(15.9), until((sim) => sim.movers[0].t > 0.95, 30), walk(11), onLift(1, 17.5, 21), walk(12.5), until((sim) => sim.players[1].entered, 90), walk(9), enter()],
    [onLift(0, 14.5, 17.5), walk(2.5), until((sim) => sim.movers[0].t > 0.95, 35), walk(21), mount(18.9), until((sim) => sim.movers[1].t > 0.9, 45), walk(24), enter()],
  ],
  19: [
    [walk(14), mount(10.9), until((sim) => sim.movers[0].t > 0.95, 25), walk(6.5), enter()],
    [onLift(0, 9.5, 12.5), walk(9.5), until((sim) => sim.movers[1].t > 0.9, 30), walk(28), enter()],
  ],
  20: [
    [walk(10), mount(14.5), mount(19.5), mount(24.5), mount(29), walk(29), enter()],
    [walk(10.5), mount(14.5), mount(19.5), mount(24.5), walk(24), enter()],
  ],
  21: [
    [walk(23), mount(19.9), until((sim) => sim.movers[0].t > 0.95, 30), walk(23), enter()],
    [onLift(0, 18.5, 21.5), walk(2.5), until((sim) => sim.players[0].entered, 75), walk(28), enter()],
  ],
  22: [
    [walk(3.5), walk(7), mount(14.9), until((sim) => sim.movers[0].t > 0.95, 30), walk(11), enter()],
    [idle(5), walk(18.5), until((sim) => sim.players[0].entered, 75), walk(25), enter()],
  ],
  23: [
    [mount(8.9), rideUp(400), walk(15), enter()],
    [until((sim) => sim.players[0].y < 600, 20), walk(3), until((sim) => sim.movers[1].t > 0.9, 30), walk(29), enter()],
  ],
  24: [
    [until(sig('G'), 25), walk(28), enter()],
    [walk(8.5), until(sig('G'), 15), walk(17), enter()],
  ],
  25: [
    [walk(9.5), mount(9.5), mount(15.5), mount(21.5), mount(27), walk(25), enter()],
    [walk(9.5), mount(9.5), mount(15.5), walk(15), enter()],
  ],
  26: [
    [bridgeAt(0, (x, d) => x < 13.6 && d < 0), mount(15), until((sim) => sim.movers[0].x > 19.5, 30), walk(24), walk(27), enter()],
    [bridgeAt(0, (x, d) => x > 19.2 && d > 0), mount(21), until((sim) => sim.movers[0].x < 13.5, 30), walk(10), walk(2), enter()],
  ],
  27: [
    [walk(2.5), walk(25), enter()],
    [walk(29.5), walk(4), enter()],
  ],
  28: [
    [walk(27), enter()],
    [idle(0.4), pushUntil(-1, (sim) => sim.boxes[0].x < 690, 12), idle(0.5), jump(15), walk(3), enter()],
  ],
  29: [
    [walk(10), mount(14.5), mount(19.5), mount(25.5), walk(25), enter()],
    [walk(10.5), mount(14.5), mount(19.5), walk(19), enter()],
  ],
  30: [
    [mount(10), until((sim) => sim.movers[0].t > 0.95, 45), walk(12), until((sim) => sim.players[1].onGround && sim.players[1].y < 620 && sim.players[1].x > 18.5 * TILE, 90), walk(13.5), until((sim) => sim.players[1].entered, 150), walk(12), enter()],
    [idle(4.5), walk(16.5), until((sim) => sim.movers[0].t > 0.95, 60), walk(19.5), mount(20), until((sim) => sim.movers[1].t > 0.9, 60), walk(24.5), enter()],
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

export const VERIFIED_REPLAY = [
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
  16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30,
];

export function runPlaythroughTests(): void {
  suite('playthrough');
  for (const key of VERIFIED_REPLAY) {
    const levelIndex = key - 1;
    test(`level ${key} "${LEVELS[levelIndex].name}" is finished by a scripted run`, () => {
      playLevel(levelIndex, PLANS[key]);
    });
  }
  test('every scripted replay belongs to the level list', () => {
    for (const key of VERIFIED_REPLAY) {
      assert(PLANS[key], `level ${key} has a plan`);
      assert(key >= 1 && key <= LEVELS.length, `level ${key} exists`);
    }
    assertEqual(new Set(VERIFIED_REPLAY).size, VERIFIED_REPLAY.length, 'no duplicate replays');
    process.stdout.write(
      `\n  scripted physics replays: ${VERIFIED_REPLAY.length}/${LEVELS.length} levels ` +
        `(the rest are covered by the reachability model in solvable.test.ts)\n`,
    );
  });
  for (const key of VERIFIED_REPLAY) {
    const levelIndex = key - 1;
    test(`level ${key} keeps its finishing script in sync with the door rule`, () => {
      const plans = PLANS[key];
      const usesEnter = plans[0].some((s) => s.kind === 'enter') || plans[1].some((s) => s.kind === 'enter');
      assert(usesEnter, `level ${levelIndex + 1} scripts a deliberate door entry`);
    });
  }
  void finish;
  void idle;
}
