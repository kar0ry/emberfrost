import { INPUT_DOWN, INPUT_JUMP, INPUT_LEFT, INPUT_RIGHT, MAX_FALL, PLAYER_H, PLAYER_W, TILE } from '../src/sim/constants';
import { doorRect, gemRect } from '../src/sim/geometry';
import { parseLevel } from '../src/sim/level';
import { LEVELS } from '../src/sim/levels';
import { Sim, type SimState } from '../src/sim/sim';
import { assert, assertClose, assertEqual, suite, test } from './harness';

function makeSim(index: number): Sim {
  return new Sim(parseLevel(LEVELS[index]));
}

function hashState(state: SimState): string {
  return JSON.stringify(state);
}

function run(sim: Sim, steps: number, input: (step: number) => [number, number]): void {
  for (let i = 0; i < steps; i++) sim.step(input(i));
}

export function runSimTests(): void {
  suite('sim');

  test('players settle on the ground and do not fall through', () => {
    const sim = makeSim(0);
    run(sim, 90, () => [0, 0]);
    for (let i = 0; i < 2; i++) {
      const p = sim.players[i];
      assert(p.alive, `player ${i} survived the first level start`);
      const feet = p.y + PLAYER_H;
      assertEqual(Math.round(feet), 17 * TILE, `player ${i} stands on the level floor`);
      assert(p.onGround, `player ${i} is grounded`);
    }
  });

  test('movement inputs move the right player only', () => {
    const sim = makeSim(0);
    const startX = sim.players[0].x;
    const otherX = sim.players[1].x;
    run(sim, 30, () => [INPUT_RIGHT, 0]);
    assert(sim.players[0].x > startX + 20, 'holding right walks the fire player right');
    assertClose(sim.players[1].x, otherX, 0.01, 'the water player stays put');
  });

  test('jump clears two tiles and comes back down', () => {
    const sim = makeSim(0);
    run(sim, 30, () => [0, 0]);
    const groundY = sim.players[0].y;
    let peak = groundY;
    for (let i = 0; i < 70; i++) {
      sim.step([INPUT_JUMP, 0]);
      peak = Math.min(peak, sim.players[0].y);
    }
    const rise = groundY - peak;
    assert(rise > TILE * 1.6, `jump rises more than 1.6 tiles (rose ${rise.toFixed(1)}px)`);
    assert(rise < TILE * 3.2, `jump stays under 3.2 tiles (rose ${rise.toFixed(1)}px)`);
    run(sim, 60, () => [0, 0]);
    assertClose(sim.players[0].y, groundY, 1, 'player lands back on the ground');
  });

  test('fire player dies in water, water player survives it', () => {
    const sim = makeSim(0);
    run(sim, 20, () => [0, 0]);
    sim.players[0].x = 15 * TILE + 8;
    sim.players[0].y = 16 * TILE + 6;
    run(sim, 10, () => [0, 0]);
    assert(!sim.players[0].alive, 'ember dies in water');
    sim.reset();
    run(sim, 20, () => [0, 0]);
    sim.players[1].x = 15 * TILE + 8;
    sim.players[1].y = 16 * TILE + 6;
    run(sim, 20, () => [0, 0]);
    assert(sim.players[1].alive, 'frost can stand in water');
  });

  test('acid kills both elements', () => {
    const sim = makeSim(6);
    run(sim, 20, () => [0, 0]);
    sim.players[0].x = 12 * TILE + 8;
    sim.players[0].y = 16 * TILE + 6;
    run(sim, 6, () => [0, 0]);
    assert(!sim.players[0].alive, 'ember dies in acid');
  });

  test('a death ends the level and resets it after the delay', () => {
    const sim = makeSim(0);
    run(sim, 20, () => [0, 0]);
    sim.players[1].x = 9 * TILE + 8;
    sim.players[1].y = 16 * TILE + 6;
    run(sim, 4, () => [0, 0]);
    assertEqual(sim.status, 'failed', 'level fails when a player dies');
    run(sim, 90, () => [0, 0]);
    assertEqual(sim.status, 'playing', 'level restarts after the death delay');
    assert(sim.players[0].alive && sim.players[1].alive, 'both players respawn');
    assert(sim.deaths >= 1, 'death counter kept');
  });

  test('both players inside their doors completes the level', () => {
    const sim = makeSim(0);
    run(sim, 20, () => [0, 0]);
    sim.players[0].x = 28 * TILE + 28;
    sim.players[0].y = 16 * TILE;
    sim.players[1].x = 2 * TILE + 28;
    sim.players[1].y = 16 * TILE;
    run(sim, 40, () => [INPUT_DOWN, INPUT_DOWN]);
    assertEqual(sim.status, 'complete', 'pressing down in both doors completes the level');
  });

  test('levers latch and drive their mover', () => {
    const sim = makeSim(2);
    run(sim, 30, () => [0, 0]);
    const lever = sim.level.switches[0];
    sim.players[0].x = lever.x * TILE + 8;
    sim.players[0].y = (lever.y + 1) * TILE - PLAYER_H;
    sim.step([0, 0]);
    const signal = sim.level.signals.indexOf(lever.signal);
    assert(sim.latched[signal], 'lever latches on contact');
    run(sim, 200, () => [0, 0]);
    assertClose(sim.movers[0].t, 1, 0.001, 'lift reaches the top while the lever is on');
    sim.reset();
    assertClose(sim.movers[0].t, 0, 0.001, 'reset brings movers back');
  });

  test('buttons only hold while something is on them', () => {
    const sim = makeSim(1);
    run(sim, 30, () => [0, 0]);
    const button = sim.level.switches[0];
    sim.players[1].x = button.x * TILE + 8;
    sim.players[1].y = (button.y + 1) * TILE - PLAYER_H;
    sim.step([0, 0]);
    assert(sim.momentary[sim.level.signals.indexOf(button.signal)], 'button is pressed while stood on');
    sim.players[1].x = 20 * TILE;
    sim.step([0, 0]);
    assert(!sim.momentary[sim.level.signals.indexOf(button.signal)], 'button releases when the player leaves');
  });

  test('box pushed onto a button keeps a lift raised', () => {
    const sim = makeSim(3);
    run(sim, 30, () => [0, 0]);
    const box = sim.boxes[0];
    const button = sim.level.switches[0];
    box.x = button.x * TILE + TILE / 2;
    box.y = (button.y + 1) * TILE - 16;
    run(sim, 120, () => [0, 0]);
    assert(sim.momentary[sim.level.signals.indexOf(button.signal)], 'box weighs the button down');
    assert(sim.movers[0].t > 0.9, 'lift stays up with the box on the button');
  });

  test('laser kills and is blocked by a box', () => {
    const sim = makeSim(3);
    run(sim, 60, () => [0, 0]);
    assert(sim.beams.length > 0, 'inverted laser is on by default');
    sim.players[0].x = 27 * TILE + 8;
    sim.players[0].y = 16 * TILE;
    sim.step([0, 0]);
    assert(!sim.players[0].alive, 'laser kills a player standing in the beam');
    sim.reset();
    run(sim, 30, () => [0, 0]);
    sim.boxes[0].x = 26 * TILE + 16;
    sim.boxes[0].y = 16 * TILE + 16;
    run(sim, 4, () => [0, 0]);
    assertEqual(sim.beams.length, 0, 'a box in the beam blocks the laser');
  });

  test('portals teleport only the matching element and do not ping-pong', () => {
    const sim = makeSim(4);
    run(sim, 30, () => [0, 0]);
    const pairA = sim.level.portals.filter((p) => p.pair === 'a');
    sim.players[0].x = pairA[1].x * TILE + 8;
    sim.players[0].y = (pairA[1].y + 1) * TILE - PLAYER_H;
    run(sim, 10, () => [0, 0]);
    assertClose(sim.players[0].x, pairA[1].x * TILE + 8, 2, 'ember is not teleported by a water portal');
    sim.players[1].x = pairA[1].x * TILE + 8;
    sim.players[1].y = (pairA[1].y + 1) * TILE - PLAYER_H;
    run(sim, 10, () => [0, 0]);
    assertClose(sim.players[1].x, pairA[0].x * TILE + 8, 2, 'frost teleports to the partner portal');
    run(sim, 120, () => [0, 0]);
    assertClose(sim.players[1].x, pairA[0].x * TILE + 8, 40, 'frost does not bounce between portals');
  });

  test('oscillating platform sweeps back and forth', () => {
    const sim = makeSim(5);
    const tones = new Set<number>();
    for (let i = 0; i < 900; i++) {
      sim.step([0, 0]);
      tones.add(Math.round(sim.movers[0].t * 10));
    }
    assert(tones.size > 5, 'oscillator visited many positions');
    assert(sim.movers[0].t >= 0 && sim.movers[0].t <= 1, 'oscillator stays within its path');
  });

  test('state snapshot round-trips exactly', () => {
    const sim = makeSim(6);
    run(sim, 240, (i) => [i % 7 === 0 ? INPUT_RIGHT : 0, i % 11 === 0 ? INPUT_LEFT | INPUT_JUMP : 0]);
    const state = sim.state();
    const clone = new Sim(parseLevel(LEVELS[6]));
    clone.applyState(state);
    assertEqual(hashState(clone.state()), hashState(state), 'applying a snapshot reproduces it');
  });

  test('simulation is deterministic for identical inputs', () => {
    const a = makeSim(7);
    const b = makeSim(7);
    const input = (i: number): [number, number] => [
      (i % 40 < 20 ? INPUT_RIGHT : INPUT_LEFT) | (i % 13 === 0 ? INPUT_JUMP : 0),
      (i % 30 < 15 ? INPUT_LEFT : INPUT_RIGHT) | (i % 17 === 0 ? INPUT_JUMP : 0),
    ];
    for (let i = 0; i < 900; i++) {
      a.step(input(i));
      b.step(input(i));
    }
    assertEqual(hashState(a.state()), hashState(b.state()), 'two sims with the same inputs agree');
  });

  test('random input fuzz never produces NaN or escapes the map', () => {
    for (let levelIndex = 0; levelIndex < LEVELS.length; levelIndex++) {
      const sim = makeSim(levelIndex);
      let seed = 12345 + levelIndex * 977;
      const rnd = () => {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        return seed / 0x7fffffff;
      };
      for (let i = 0; i < 1500; i++) {
        const a = (rnd() < 0.5 ? INPUT_LEFT : INPUT_RIGHT) | (rnd() < 0.12 ? INPUT_JUMP : 0);
        const b = (rnd() < 0.5 ? INPUT_LEFT : INPUT_RIGHT) | (rnd() < 0.12 ? INPUT_JUMP : 0);
        sim.step([a, b]);
        for (const p of sim.players) {
          assert(Number.isFinite(p.x) && Number.isFinite(p.y), `level ${levelIndex + 1}: position is finite`);
          assert(p.x > -TILE * 2 && p.x < 34 * TILE, `level ${levelIndex + 1}: x stays in range`);
          assert(p.y > -TILE * 4 && p.y < 18 * TILE, `level ${levelIndex + 1}: y stays in range`);
        }
        assert(sim.events.length < 4000, 'event buffer stays bounded');
        sim.events.length = 0;
      }
    }
  });

  test('a door opens on approach and needs a down press to swallow you', () => {
    const sim = makeSim(0);
    run(sim, 30, () => [0, 0]);
    const door = sim.level.doors[0];
    const rect = doorRect(door);
    const p = sim.players[0];
    p.x = rect.x - PLAYER_W + 4;
    p.y = rect.y + rect.h - PLAYER_H;
    p.vy = 0;
    run(sim, 40, () => [0, 0]);
    assert(sim.doorOpen[0] >= 1, `the door opens while you stand at its edge (${sim.doorOpen[0].toFixed(2)})`);
    assert(!p.entered, 'standing at the door edge does not enter');
    run(sim, 10, () => [INPUT_DOWN, 0]);
    assert(!p.entered, 'pressing down outside the doorway does nothing');
    p.x = rect.x + (rect.w - PLAYER_W) / 2;
    run(sim, 4, () => [INPUT_DOWN, 0]);
    assert(p.entered, 'down inside a fully open door enters');
    assertEqual(sim.status, 'playing', 'one player inside does not finish the level');

    const far = doorRect(sim.level.doors[1]);
    const q = sim.players[1];
    q.x = far.x + (far.w - PLAYER_W) / 2;
    q.y = far.y + far.h - PLAYER_H;
    q.vy = 0;
    run(sim, 40, () => [0, 0]);
    assertEqual(sim.status, 'playing', 'both players standing inside their doors is still not a finish');
    run(sim, 4, () => [0, INPUT_DOWN]);
    assert(q.entered, 'the second player enters on its own down press');
    assertEqual(sim.status, 'complete', 'both players inside the doors completes the level');
  });

  test('a door closes again when you walk away', () => {
    const sim = makeSim(0);
    run(sim, 30, () => [0, 0]);
    const rect = doorRect(sim.level.doors[0]);
    const p = sim.players[0];
    p.x = rect.x + (rect.w - PLAYER_W) / 2;
    p.y = rect.y + rect.h - PLAYER_H;
    run(sim, 40, () => [0, 0]);
    assert(sim.doorOpen[0] >= 1, 'the door opened');
    p.x = rect.x - 200;
    run(sim, 60, () => [0, 0]);
    assertClose(sim.doorOpen[0], 0, 0.01, 'the door shuts after you leave');
    assert(!p.entered, 'walking away without pressing down never enters');
  });

  test('each gem can only be taken by its own element', () => {
    const sim = makeSim(0);
    const index = sim.level.gems.findIndex((gem) => gem.element === 'water');
    assert(index >= 0, 'level 1 places a frost gem');
    const gem = sim.level.gems[index];
    const rect = gemRect(gem);
    const standX = rect.x + rect.w / 2 - PLAYER_W / 2;
    const standY = (gem.y + 1) * TILE - PLAYER_H;

    sim.players[0].x = standX;
    sim.players[0].y = standY;
    sim.players[0].vy = 0;
    run(sim, 6, () => [0, 0]);
    assert(!sim.gems[index], 'ember cannot swallow a frost gem');
    assertEqual(sim.gemsCollected(), 0, 'nothing was collected through the wrong element');

    sim.players[1].x = standX;
    sim.players[1].y = standY;
    sim.players[1].vy = 0;
    run(sim, 6, () => [0, 0]);
    assert(sim.gems[index], 'frost takes its own gem');
    assertEqual(sim.gemsCollected(), 1, 'the frost gem counts once');
  });

  test('a long fall stays under the speed cap and takes its time', () => {
    const sim = makeSim(0);
    const p = sim.players[0];
    p.x = 5 * TILE + 8;
    p.y = 60;
    p.vy = 0;
    p.onGround = false;
    let steps = 0;
    let peak = 0;
    while (!p.onGround && steps < 240) {
      sim.step([0, 0]);
      peak = Math.max(peak, p.vy);
      steps++;
    }
    assert(p.onGround, 'the player lands');
    assert(peak <= MAX_FALL + 1, `fall speed is capped (peaked at ${peak.toFixed(1)})`);
    const seconds = steps / 60;
    assert(seconds > 0.9, `a 13 tile drop takes more than 0.9s (took ${seconds.toFixed(2)}s)`);
    assert(seconds < 1.4, `a 13 tile drop takes less than 1.4s (took ${seconds.toFixed(2)}s)`);
  });

  test('every level keeps its players standing on the ground at spawn', () => {
    for (let levelIndex = 0; levelIndex < LEVELS.length; levelIndex++) {
      const sim = makeSim(levelIndex);
      run(sim, 40, () => [0, 0]);
      for (let i = 0; i < 2; i++) {
        const p = sim.players[i];
        assert(p.alive, `level ${levelIndex + 1}: player ${i} is alive at spawn`);
        assert(p.onGround, `level ${levelIndex + 1}: player ${i} is standing on solid ground`);
      }
    }
  });
}
