import {
  ACCEL_AIR,
  ACCEL_GROUND,
  BOX_GRAVITY,
  BOX_MAX_FALL,
  BOX_PUSH_SPEED,
  COYOTE_TIME,
  DEATH_DELAY,
  DOOR_INNER,
  DOOR_OPEN_TIME,
  DOOR_REACH,
  ELEMENT_GRAVITY,
  ELEMENT_MAX_FALL,
  ELEMENT_WALK,
  GRAVITY,
  INPUT_DOWN,
  INPUT_JUMP,
  INPUT_LEFT,
  INPUT_RIGHT,
  JUMP_CUT,
  JUMP_SPEED,
  MAX_FALL,
  PLAYER_H,
  PLAYER_W,
  PORTAL_COOLDOWN,
  RUN_SPEED,
  TILE,
  TILE_ACID,
  TILE_LAVA,
  TILE_SOLID,
  TILE_WATER,
} from './constants';
import {
  boxRect,
  doorRect,
  gemRect,
  itemRect,
  moverRect,
  rectsOverlap,
  switchRect,
  type Rect,
} from './geometry';
import { tileAt } from './level';
import type { ParsedLevel } from './types';

export type PlayerIndex = 0 | 1;

export interface PlayerState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  onGround: boolean;
  facing: number;
  alive: boolean;
  swimming: boolean;
  atDoor: boolean;
  entered: boolean;
  jumping: boolean;
  coyote: number;
  anim: number;
  portalLock: boolean;
  portalCd: number;
  deathTimer: number;
  pushing: number;
}

export interface BoxState {
  x: number;
  y: number;
  vy: number;
}

export interface MoverState {
  t: number;
  dir: number;
  x: number;
  y: number;
}

export interface LaserBeam {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type SimEvent =
  | { type: 'gem'; index: number; element: 'fire' | 'water' }
  | { type: 'enter'; index: number }
  | { type: 'death'; index: number; element: 'fire' | 'water' }
  | { type: 'lever'; signal: number; on: boolean }
  | { type: 'jump'; index: number }
  | { type: 'portal'; index: number }
  | { type: 'land'; index: number }
  | { type: 'complete' }
  | { type: 'reset' };

export type LevelStatus = 'playing' | 'failed' | 'complete';

export interface PlayerSnapshot {
  x: number;
  y: number;
  vx: number;
  vy: number;
  flags: number;
  anim: number;
}

export interface SimState {
  players: [PlayerSnapshot, PlayerSnapshot];
  gems: number;
  latched: number;
  movers: number[];
  boxes: number[];
  time: number;
  status: LevelStatus;
  deaths: number;
  beams: LaserBeam[];
}

const FLAG_ALIVE = 1;
const FLAG_GROUND = 2;
const FLAG_SWIM = 4;
const FLAG_FACE = 8;
const FLAG_DOOR = 16;
const FLAG_JUMP = 32;
const FLAG_ENTERED = 64;

function boxCenterRect(box: { x: number; y: number }): Rect {
  return boxRect({ x: box.x / TILE - 0.5, y: box.y / TILE - 0.5 });
}

function playerRect(p: { x: number; y: number }): Rect {
  return { x: p.x, y: p.y, w: PLAYER_W, h: PLAYER_H };
}

function inset(r: Rect, amount: number): Rect {
  return { x: r.x + amount, y: r.y + amount, w: r.w - amount * 2, h: r.h - amount * 2 };
}

function r1(v: number): number {
  return Math.round(v * 10) / 10;
}

export class Sim {
  readonly level: ParsedLevel;
  players: [PlayerState, PlayerState];
  boxes: BoxState[];
  gems: boolean[];
  doorOpen: number[];
  movers: MoverState[];
  latched: boolean[];
  beams: LaserBeam[];
  time = 0;
  status: LevelStatus = 'playing';
  deaths = 0;
  events: SimEvent[] = [];
  private prevInput: [number, number] = [0, 0];
  private switchContact: boolean[] = [];
  momentary: boolean[] = [];

  constructor(level: ParsedLevel) {
    this.level = level;
    this.players = [this.makePlayer(0), this.makePlayer(1)];
    this.boxes = level.boxes.map((b) => ({ x: b.x * TILE + TILE / 2, y: b.y * TILE + TILE / 2, vy: 0 }));
    this.gems = level.gems.map(() => false);
    this.doorOpen = level.doors.map(() => 0);
    this.movers = level.movers.map((m) => ({ t: 0, dir: 1, x: m.x, y: m.y }));
    this.latched = level.signals.map(() => false);
    this.momentary = level.signals.map(() => false);
    this.switchContact = level.switches.map(() => false);
    this.beams = [];
    this.refreshMovers(0);
  }

  private makePlayer(index: PlayerIndex): PlayerState {
    const spawn = this.level.spawns[index];
    return {
      x: spawn.x * TILE + (TILE - PLAYER_W) / 2,
      y: (spawn.y + 1) * TILE - PLAYER_H,
      vx: 0,
      vy: 0,
      onGround: false,
      facing: 1,
      alive: true,
      swimming: false,
      atDoor: false,
      entered: false,
      jumping: false,
      coyote: 0,
      anim: 0,
      portalLock: false,
      portalCd: 0,
      deathTimer: 0,
      pushing: 0,
    };
  }

  reset(): void {
    this.players = [this.makePlayer(0), this.makePlayer(1)];
    this.boxes = this.level.boxes.map((b) => ({ x: b.x * TILE + TILE / 2, y: b.y * TILE + TILE / 2, vy: 0 }));
    this.gems = this.level.gems.map(() => false);
    this.doorOpen = this.level.doors.map(() => 0);
    this.movers = this.level.movers.map((m) => ({ t: 0, dir: 1, x: m.x, y: m.y }));
    this.latched = this.level.signals.map(() => false);
    this.momentary = this.level.signals.map(() => false);
    this.switchContact = this.level.switches.map(() => false);
    this.beams = [];
    this.time = 0;
    this.status = 'playing';
    this.events = [];
    this.prevInput = [0, 0];
    this.refreshMovers(0);
  }

  isSignalActive(signalIndex: number): boolean {
    return this.latched[signalIndex] === true || this.momentary[signalIndex] === true;
  }

  private signalIndex(name: string): number {
    return this.level.signals.indexOf(name);
  }

  private isMoverActive(moverIndex: number): boolean {
    const def = this.level.movers[moverIndex];
    let ok = true;
    for (const name of def.requires) {
      const idx = this.signalIndex(name);
      if (idx < 0 || !this.isSignalActive(idx)) {
        ok = false;
        break;
      }
    }
    return def.inverted ? !ok : ok;
  }

  private isLaserActive(laserIndex: number): boolean {
    const def = this.level.lasers[laserIndex];
    const idx = this.signalIndex(def.signal);
    const on = idx >= 0 && this.isSignalActive(idx);
    return def.inverted ? !on : on;
  }

  private tileSolid(tx: number, ty: number): boolean {
    return tileAt(this.level, tx, ty) === TILE_SOLID;
  }

  moverRects(): Rect[] {
    const out: Rect[] = [];
    for (let i = 0; i < this.level.movers.length; i++) {
      out.push(moverRect(this.level.movers[i], this.movers[i].t));
    }
    return out;
  }

  private solidRects(skipBox: number): Rect[] {
    const out = this.moverRects();
    for (let i = 0; i < this.boxes.length; i++) {
      if (i === skipBox) continue;
      out.push(boxCenterRect(this.boxes[i]));
    }
    return out;
  }

  private refreshMovers(dt: number): void {
    for (let i = 0; i < this.level.movers.length; i++) {
      const def = this.level.movers[i];
      const state = this.movers[i];
      const before = state.t;
      const speed = def.speed <= 0 ? 1 : def.speed;
      if (def.oscillate) {
        state.t += state.dir * speed * dt;
        if (state.t >= 1) {
          state.t = 1;
          state.dir = -1;
        } else if (state.t <= 0) {
          state.t = 0;
          state.dir = 1;
        }
      } else if (this.isMoverActive(i)) {
        state.t = Math.min(1, state.t + speed * dt);
      } else {
        state.t = Math.max(0, state.t - speed * dt);
      }
      state.x = def.x + def.dx * state.t;
      state.y = def.y + def.dy * state.t;
      if (before !== state.t) {
        const prevRect = moverRect(def, before);
        const nextRect = moverRect(def, state.t);
        this.carryRiders(prevRect, nextRect.x - prevRect.x, nextRect.y - prevRect.y);
      }
    }
  }

  private carryRiders(prevRect: Rect, dx: number, dy: number): void {
    for (const p of this.players) {
      if (!p.alive) continue;
      const bottom = p.y + PLAYER_H;
      const horizontal = p.x + PLAYER_W > prevRect.x - 1 && p.x < prevRect.x + prevRect.w + 1;
      const onTop = bottom >= prevRect.y - 3 && bottom <= prevRect.y + 10;
      if (horizontal && onTop && p.vy >= -20) {
        p.x += dx;
        p.y += dy;
      }
    }
    for (const box of this.boxes) {
      const r = boxCenterRect(box);
      const horizontal = r.x + r.w > prevRect.x - 1 && r.x < prevRect.x + prevRect.w + 1;
      const onTop = r.y + r.h >= prevRect.y - 3 && r.y + r.h <= prevRect.y + 10;
      if (horizontal && onTop) {
        box.x += dx;
        box.y += dy;
      }
    }
  }

  private moveX(body: { x: number; y: number }, w: number, h: number, dx: number, rects: Rect[]): boolean {
    body.x += dx;
    let hit = false;
    const ty0 = Math.floor(body.y / TILE);
    const ty1 = Math.floor((body.y + h - 0.001) / TILE);
    if (dx > 0) {
      const tx = Math.floor((body.x + w - 0.001) / TILE);
      for (let ty = ty0; ty <= ty1; ty++) {
        if (this.tileSolid(tx, ty)) {
          body.x = tx * TILE - w;
          hit = true;
          break;
        }
      }
    } else if (dx < 0) {
      const tx = Math.floor(body.x / TILE);
      for (let ty = ty0; ty <= ty1; ty++) {
        if (this.tileSolid(tx, ty)) {
          body.x = (tx + 1) * TILE;
          hit = true;
          break;
        }
      }
    }
    const rect = { x: body.x, y: body.y, w, h };
    for (const r of rects) {
      if (!rectsOverlap(rect, r)) continue;
      if (dx > 0) body.x = r.x - w;
      else if (dx < 0) body.x = r.x + r.w;
      else continue;
      rect.x = body.x;
      hit = true;
    }
    return hit;
  }

  private moveY(
    body: { x: number; y: number },
    w: number,
    h: number,
    dy: number,
    rects: Rect[],
  ): { hitDown: boolean; hitUp: boolean } {
    body.y += dy;
    let hitDown = false;
    let hitUp = false;
    const tx0 = Math.floor(body.x / TILE);
    const tx1 = Math.floor((body.x + w - 0.001) / TILE);
    if (dy > 0) {
      const ty = Math.floor((body.y + h - 0.001) / TILE);
      for (let tx = tx0; tx <= tx1; tx++) {
        if (this.tileSolid(tx, ty)) {
          body.y = ty * TILE - h;
          hitDown = true;
          break;
        }
      }
    } else if (dy < 0) {
      const ty = Math.floor(body.y / TILE);
      for (let tx = tx0; tx <= tx1; tx++) {
        if (this.tileSolid(tx, ty)) {
          body.y = (ty + 1) * TILE;
          hitUp = true;
          break;
        }
      }
    }
    const rect = { x: body.x, y: body.y, w, h };
    for (const r of rects) {
      if (!rectsOverlap(rect, r)) continue;
      if (dy > 0) {
        body.y = r.y - h;
        hitDown = true;
      } else if (dy < 0) {
        body.y = r.y + r.h;
        hitUp = true;
      } else {
        continue;
      }
      rect.y = body.y;
    }
    return { hitDown, hitUp };
  }

  private updateSwitches(): void {
    for (let i = 0; i < this.momentary.length; i++) this.momentary[i] = false;
    for (let i = 0; i < this.level.switches.length; i++) {
      const def = this.level.switches[i];
      const rect = switchRect(def);
      const sigIdx = this.signalIndex(def.signal);
      let touching = false;
      for (const p of this.players) {
        if (p.alive && rectsOverlap(inset(playerRect(p), 2), rect)) touching = true;
      }
      if (def.kind === 'button') {
        for (const box of this.boxes) {
          if (rectsOverlap(inset(boxCenterRect(box), 2), rect)) touching = true;
        }
        if (sigIdx >= 0 && touching) this.momentary[sigIdx] = true;
      } else if (touching && !this.switchContact[i] && sigIdx >= 0) {
        this.latched[sigIdx] = !this.latched[sigIdx];
        this.events.push({ type: 'lever', signal: sigIdx, on: this.latched[sigIdx] });
      }
      this.switchContact[i] = touching;
    }
  }

  private updateLasers(): void {
    this.beams = [];
    const movers = this.moverRects();
    for (let i = 0; i < this.level.lasers.length; i++) {
      const def = this.level.lasers[i];
      if (!this.isLaserActive(i)) continue;
      const stepX = def.dir === 'left' ? -1 : def.dir === 'right' ? 1 : 0;
      const stepY = def.dir === 'up' ? -1 : def.dir === 'down' ? 1 : 0;
      let tx = def.x;
      let ty = def.y;
      let length = 0;
      for (let guard = 0; guard < 48; guard++) {
        const nx = tx + stepX;
        const ny = ty + stepY;
        if (this.tileSolid(nx, ny)) break;
        const cell = itemRect(nx, ny, 1);
        let blocked = false;
        for (const box of this.boxes) {
          if (rectsOverlap(boxCenterRect(box), cell)) blocked = true;
        }
        for (const m of movers) {
          if (rectsOverlap(m, cell)) blocked = true;
        }
        if (blocked) break;
        tx = nx;
        ty = ny;
        length++;
      }
      if (length <= 0) continue;
      const thickness = 7;
      if (stepX !== 0) {
        const startX = stepX > 0 ? (def.x + 1) * TILE : def.x * TILE - length * TILE;
        this.beams.push({ x: startX, y: def.y * TILE + TILE / 2 - thickness / 2, w: length * TILE, h: thickness });
      } else {
        const startY = stepY > 0 ? (def.y + 1) * TILE : def.y * TILE - length * TILE;
        this.beams.push({ x: def.x * TILE + TILE / 2 - thickness / 2, y: startY, w: thickness, h: length * TILE });
      }
    }
  }

  private killPlayer(index: PlayerIndex, p: PlayerState): void {
    if (!p.alive) return;
    p.alive = false;
    p.deathTimer = DEATH_DELAY;
    p.vx = 0;
    p.vy = 0;
    p.pushing = 0;
    this.deaths++;
    this.events.push({ type: 'death', index, element: index === 0 ? 'fire' : 'water' });
  }

  step(inputs: [number, number]): void {
    if (this.status === 'failed') {
      for (const p of this.players) p.deathTimer -= 1 / 60;
      if (this.players.every((p) => p.deathTimer <= 0)) {
        this.reset();
        this.events.push({ type: 'reset' });
      }
      return;
    }
    if (this.status === 'complete') return;

    this.time += 1 / 60;
    this.updateSwitches();
    this.refreshMovers(1 / 60);

    const rects = this.solidRects(-1);
    for (let i = 0; i < 2; i++) {
      if (this.status !== 'playing') break;
      this.updatePlayer(i as PlayerIndex, inputs[i], rects);
    }
    if (this.status === 'playing') {
      for (let i = 0; i < this.boxes.length; i++) this.updateBox(i);
      this.updateLasers();
      this.collectGems();
      this.checkHazards();
      this.updateDoors(inputs);
    }

    this.prevInput = [inputs[0], inputs[1]];

    if (this.status === 'playing') {
      if (this.players.some((p) => !p.alive)) this.status = 'failed';
      else if (this.players.every((p) => p.entered)) {
        this.status = 'complete';
        this.events.push({ type: 'complete' });
      }
    }
  }

  private updateDoors(inputs: [number, number]): void {
    for (let i = 0; i < this.level.doors.length; i++) {
      const door = this.level.doors[i];
      const p = this.players[door.element === 'water' ? 1 : 0];
      const rect = doorRect(door);
      const near =
        p.alive &&
        !p.entered &&
        rectsOverlap(
          { x: playerRect(p).x - DOOR_REACH, y: playerRect(p).y - DOOR_REACH, w: PLAYER_W + DOOR_REACH * 2, h: PLAYER_H + DOOR_REACH * 2 },
          rect,
        );
      const current = this.doorOpen[i];
      const next = near
        ? Math.min(1, current + 1 / 60 / DOOR_OPEN_TIME)
        : Math.max(0, current - 1 / 60 / (DOOR_OPEN_TIME * 1.6));
      this.doorOpen[i] = next;
      if (p.entered || !p.alive) continue;
      const inside = rectsOverlap(inset(playerRect(p), 2), inset(rect, DOOR_INNER));
      if (inside && next >= 1 && (inputs[door.element === 'water' ? 1 : 0] & INPUT_DOWN) !== 0) {
        p.entered = true;
        p.atDoor = true;
        p.vx = 0;
        p.vy = 0;
        p.jumping = false;
        p.x = rect.x + (rect.w - PLAYER_W) / 2;
        p.y = rect.y + rect.h - PLAYER_H;
        this.events.push({ type: 'enter', index: door.element === 'water' ? 1 : 0 });
      }
    }
  }

  private updatePlayer(index: PlayerIndex, input: number, rects: Rect[]): void {
    const p = this.players[index];
    if (!p.alive || p.entered) return;

    const left = (input & INPUT_LEFT) !== 0;
    const right = (input & INPUT_RIGHT) !== 0;
    const jump = (input & INPUT_JUMP) !== 0;
    const jumpEdge = jump && (this.prevInput[index] & INPUT_JUMP) === 0;

    const ownTile = index === 0 ? TILE_LAVA : TILE_WATER;
    const centerTile = tileAt(
      this.level,
      Math.floor((p.x + PLAYER_W / 2) / TILE),
      Math.floor((p.y + PLAYER_H / 2) / TILE),
    );
    p.swimming = centerTile === ownTile;

    const dir = (right ? 1 : 0) - (left ? 1 : 0);
    const speed = p.swimming ? RUN_SPEED * (ELEMENT_WALK + 0.2) : RUN_SPEED;
    const accel = p.onGround ? ACCEL_GROUND : ACCEL_AIR;
    if (dir !== 0) {
      p.vx = Math.abs(p.vx) > speed && Math.sign(p.vx) === dir ? p.vx : approachTo(p.vx, dir * speed, accel / 60);
      p.facing = dir;
    } else {
      p.vx = approachTo(p.vx, 0, accel / 60);
    }

    if (p.swimming) {
      p.vy = Math.min(p.vy + (GRAVITY * ELEMENT_GRAVITY) / 60, ELEMENT_MAX_FALL);
      if (jump) p.vy = Math.min(p.vy, -175);
    } else {
      p.vy = Math.min(p.vy + GRAVITY / 60, MAX_FALL);
    }

    if (p.onGround) p.coyote = COYOTE_TIME;
    else p.coyote = Math.max(0, p.coyote - 1 / 60);

    if (jumpEdge && p.coyote > 0 && !p.swimming) {
      p.vy = -JUMP_SPEED;
      p.coyote = 0;
      p.jumping = true;
      p.onGround = false;
      this.events.push({ type: 'jump', index });
    } else if (jumpEdge && p.swimming) {
      p.vy = -JUMP_SPEED * 0.72;
      p.jumping = true;
      this.events.push({ type: 'jump', index });
    }
    if (!jump && p.jumping && p.vy < 0) {
      p.vy *= JUMP_CUT;
      p.jumping = false;
    }
    if (p.vy > 160) p.jumping = false;

    let dx = p.vx / 60;
    p.pushing = 0;
    if (dir !== 0) {
      const probe: Rect = {
        x: p.x + (dir > 0 ? dx + 3 : dx - 3),
        y: p.y,
        w: PLAYER_W,
        h: PLAYER_H,
      };
      for (let i = 0; i < this.boxes.length; i++) {
        const box = this.boxes[i];
        const r = boxCenterRect(box);
        if (!rectsOverlap(probe, r)) continue;
        const step = (dir * BOX_PUSH_SPEED) / 60;
        if (!this.boxBlockedAt(r.x + step, r.y, r.w, r.h, i)) {
          box.x += step;
          p.pushing = dir;
          const gap = dir > 0 ? r.x + step - (p.x + PLAYER_W) : p.x - (r.x + step + r.w);
          dx = Math.max(0, Math.min(Math.abs(dx), Math.abs(gap) + 1.6)) * dir;
        }
      }
    }

    const wasOnGround = p.onGround;
    if (this.moveX(p, PLAYER_W, PLAYER_H, dx, rects)) p.vx = 0;

    const yRes = this.moveY(p, PLAYER_W, PLAYER_H, p.vy / 60, rects);
    if (yRes.hitDown) {
      if (!wasOnGround && p.vy > 240) this.events.push({ type: 'land', index });
      p.vy = 0;
      p.onGround = true;
    } else {
      p.onGround = false;
      if (yRes.hitUp) p.vy = Math.max(0, p.vy);
    }
    p.anim += Math.abs(p.vx) * 0.012 + 0.006;

    if (p.portalCd > 0) p.portalCd = Math.max(0, p.portalCd - 1 / 60);
    if (this.level.portals.length > 0) this.handlePortals(index, p);

    p.atDoor = rectsOverlap(inset(playerRect(p), 2), doorRect(this.level.doors[index]));
  }

  private handlePortals(index: PlayerIndex, p: PlayerState): void {
    const rect = playerRect(p);
    const myElement = index === 0 ? 'fire' : 'water';
    let current: (typeof this.level.portals)[number] | null = null;
    for (const portal of this.level.portals) {
      if (portal.element && portal.element !== myElement) continue;
      if (rectsOverlap(inset(rect, 4), itemRect(portal.x, portal.y, 0.92))) {
        current = portal;
        break;
      }
    }
    if (!current) {
      p.portalLock = false;
      return;
    }
    if (p.portalLock || p.portalCd > 0) return;
    const partner = this.level.portals.find(
      (o) =>
        o.pair === current!.pair &&
        (o.x !== current!.x || o.y !== current!.y) &&
        (!o.element || o.element === myElement),
    );
    if (!partner) return;
    p.x = partner.x * TILE + (TILE - PLAYER_W) / 2;
    p.y = (partner.y + 1) * TILE - PLAYER_H;
    p.vy = 0;
    p.vx = 0;
    p.portalLock = true;
    p.portalCd = PORTAL_COOLDOWN;
    this.events.push({ type: 'portal', index });
  }

  private updateBox(index: number): void {
    const box = this.boxes[index];
    const r = boxCenterRect(box);
    const others = this.solidRects(index);
    const body = { x: r.x, y: r.y };
    box.vy = Math.min(box.vy + BOX_GRAVITY / 60, BOX_MAX_FALL);
    const res = this.moveY(body, r.w, r.h, box.vy / 60, others);
    if (res.hitDown || res.hitUp) box.vy = 0;
    box.x = body.x + r.w / 2;
    box.y = body.y + r.h / 2;
  }

  private boxBlockedAt(x: number, y: number, w: number, h: number, skip: number): boolean {
    const ty0 = Math.floor(y / TILE);
    const ty1 = Math.floor((y + h - 0.001) / TILE);
    const tx0 = Math.floor(x / TILE);
    const tx1 = Math.floor((x + w - 0.001) / TILE);
    for (let ty = ty0; ty <= ty1; ty++) {
      for (let tx = tx0; tx <= tx1; tx++) {
        if (this.tileSolid(tx, ty)) return true;
      }
    }
    for (let i = 0; i < this.boxes.length; i++) {
      if (i === skip) continue;
      if (rectsOverlap({ x, y, w, h }, boxCenterRect(this.boxes[i]))) return true;
    }
    for (const m of this.moverRects()) {
      if (rectsOverlap({ x, y, w, h }, m)) return true;
    }
    return false;
  }

  private collectGems(): void {
    for (let i = 0; i < this.level.gems.length; i++) {
      if (this.gems[i]) continue;
      const gem = this.level.gems[i];
      const p = this.players[gem.element === 'water' ? 1 : 0];
      if (!p.alive) continue;
      if (rectsOverlap(inset(playerRect(p), 4), gemRect(gem))) {
        this.gems[i] = true;
        this.events.push({ type: 'gem', index: i, element: gem.element });
      }
    }
  }

  private checkHazards(): void {
    for (let pi = 0; pi < 2; pi++) {
      const p = this.players[pi];
      if (!p.alive || p.entered) continue;
      const r = inset(playerRect(p), 3);
      const ty0 = Math.floor(r.y / TILE);
      const ty1 = Math.floor((r.y + r.h - 0.001) / TILE);
      const tx0 = Math.floor(r.x / TILE);
      const tx1 = Math.floor((r.x + r.w - 0.001) / TILE);
      let dead = false;
      for (let ty = ty0; ty <= ty1 && !dead; ty++) {
        for (let tx = tx0; tx <= tx1 && !dead; tx++) {
          const tile = tileAt(this.level, tx, ty);
          if (tile === TILE_ACID) dead = true;
          else if (tile === TILE_WATER && pi === 0) dead = true;
          else if (tile === TILE_LAVA && pi === 1) dead = true;
        }
      }
      if (dead) this.killPlayer(pi as PlayerIndex, p);
      for (const beam of this.beams) {
        if (!p.alive) break;
        if (rectsOverlap(inset(playerRect(p), 6), beam)) this.killPlayer(pi as PlayerIndex, p);
      }
    }
    for (let i = 0; i < this.boxes.length; i++) {
      const r = inset(boxCenterRect(this.boxes[i]), 2);
      const ty = Math.floor((r.y + r.h / 2) / TILE);
      const tx = Math.floor((r.x + r.w / 2) / TILE);
      const tile = tileAt(this.level, tx, ty);
      if (tile === TILE_ACID || tile === TILE_LAVA || tile === TILE_WATER) {
        const st = this.level.boxes[i];
        this.boxes[i].x = st.x * TILE + TILE / 2;
        this.boxes[i].y = st.y * TILE + TILE / 2;
        this.boxes[i].vy = 0;
      }
    }
  }

  playerRectAt(index: PlayerIndex): Rect {
    return playerRect(this.players[index]);
  }

  aliveCount(): number {
    return this.players.filter((p) => p.alive).length;
  }

  gemsCollected(): number {
    return this.gems.filter(Boolean).length;
  }

  state(): SimState {
    return {
      players: this.players.map((p) => ({
        x: r1(p.x),
        y: r1(p.y),
        vx: r1(p.vx),
        vy: r1(p.vy),
        flags:
          (p.alive ? FLAG_ALIVE : 0) |
          (p.onGround ? FLAG_GROUND : 0) |
          (p.swimming ? FLAG_SWIM : 0) |
          (p.facing > 0 ? FLAG_FACE : 0) |
          (p.atDoor ? FLAG_DOOR : 0) |
          (p.entered ? FLAG_ENTERED : 0) |
          (p.jumping ? FLAG_JUMP : 0),
        anim: r1(p.anim),
      })) as SimState['players'],
      gems: this.gems.reduce((acc, on, i) => (on ? acc | (1 << i) : acc), 0),
      latched: this.latched.reduce((acc, on, i) => (on ? acc | (1 << i) : acc), 0),
      movers: this.movers.map((m) => Math.round(m.t * 1000)),
      boxes: this.boxes.flatMap((b) => [r1(b.x), r1(b.y)]),
      time: Math.round(this.time * 100),
      status: this.status,
      deaths: this.deaths,
      beams: this.beams.map((b) => ({ x: r1(b.x), y: r1(b.y), w: r1(b.w), h: r1(b.h) })),
    };
  }

  applyState(state: SimState): void {
    for (let i = 0; i < 2; i++) {
      const p = this.players[i];
      const s = state.players[i];
      p.x = s.x;
      p.y = s.y;
      p.vx = s.vx;
      p.vy = s.vy;
      p.alive = (s.flags & FLAG_ALIVE) !== 0;
      p.onGround = (s.flags & FLAG_GROUND) !== 0;
      p.swimming = (s.flags & FLAG_SWIM) !== 0;
      p.facing = (s.flags & FLAG_FACE) !== 0 ? 1 : -1;
      p.atDoor = (s.flags & FLAG_DOOR) !== 0;
      p.entered = (s.flags & FLAG_ENTERED) !== 0;
      p.jumping = (s.flags & FLAG_JUMP) !== 0;
      p.anim = s.anim;
    }
    for (let i = 0; i < this.gems.length; i++) this.gems[i] = (state.gems & (1 << i)) !== 0;
    for (let i = 0; i < this.latched.length; i++) this.latched[i] = (state.latched & (1 << i)) !== 0;
    for (let i = 0; i < this.movers.length; i++) this.movers[i].t = state.movers[i] / 1000;
    for (let i = 0; i < this.boxes.length; i++) {
      this.boxes[i].x = state.boxes[i * 2];
      this.boxes[i].y = state.boxes[i * 2 + 1];
    }
    this.time = state.time / 100;
    this.status = state.status;
    this.deaths = state.deaths;
    this.beams = state.beams;
  }
}

function approachTo(current: number, target: number, maxDelta: number): number {
  if (current < target) return Math.min(current + maxDelta, target);
  if (current > target) return Math.max(current - maxDelta, target);
  return target;
}
