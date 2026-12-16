import { BOX_SIZE, DOOR_H, DOOR_W, TILE } from './constants';
import type { BoxDef, DoorDef, GemDef, MoverDef, SwitchDef } from './types';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

export function rectContainsPoint(r: Rect, px: number, py: number): boolean {
  return px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h;
}

export function itemRect(tileX: number, tileY: number, size = 0.72): Rect {
  const w = TILE * size;
  return { x: tileX * TILE + (TILE - w) / 2, y: tileY * TILE + (TILE - w) / 2, w, h: w };
}

export function gemRect(gem: GemDef): Rect {
  return itemRect(gem.x, gem.y, 0.76);
}

export function switchRect(def: SwitchDef): Rect {
  const h = def.kind === 'lever' ? 30 : 12;
  const w = def.kind === 'lever' ? 18 : 34;
  return { x: def.x * TILE + (TILE - w) / 2, y: (def.y + 1) * TILE - h, w, h };
}

export function doorRect(def: DoorDef): Rect {
  return { x: def.x * TILE, y: (def.y + 1 - DOOR_H) * TILE, w: DOOR_W * TILE, h: DOOR_H * TILE };
}

export function boxRect(box: BoxDef | { x: number; y: number }): Rect {
  const cx = box.x * TILE + TILE / 2;
  const cy = box.y * TILE + TILE / 2;
  return { x: cx - BOX_SIZE / 2, y: cy - BOX_SIZE / 2, w: BOX_SIZE, h: BOX_SIZE };
}

export function moverPathStart(def: MoverDef): Rect {
  return { x: def.x * TILE, y: def.y * TILE, w: def.w * TILE, h: def.h * TILE };
}

export function moverRect(def: MoverDef, t: number): Rect {
  return {
    x: def.x * TILE + def.dx * TILE * t,
    y: def.y * TILE + def.dy * TILE * t,
    w: def.w * TILE,
    h: def.h * TILE,
  };
}

export function moverEnd(def: MoverDef): Rect {
  return moverRect(def, 1);
}

export function moverPathTiles(def: MoverDef): Array<{ x: number; y: number }> {
  const cells: Array<{ x: number; y: number }> = [];
  const steps = Math.max(1, Math.ceil(Math.hypot(def.dx, def.dy) * 4));
  for (let i = 0; i <= steps; i++) {
    const r = moverRect(def, i / steps);
    const x0 = Math.floor(r.x / TILE);
    const x1 = Math.floor((r.x + r.w - 0.001) / TILE);
    const y0 = Math.floor(r.y / TILE);
    const y1 = Math.floor((r.y + r.h - 0.001) / TILE);
    for (let ty = y0; ty <= y1; ty++) {
      for (let tx = x0; tx <= x1; tx++) {
        cells.push({ x: tx, y: ty });
      }
    }
  }
  return cells;
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function approach(current: number, target: number, maxDelta: number): number {
  if (current < target) return Math.min(current + maxDelta, target);
  if (current > target) return Math.max(current - maxDelta, target);
  return target;
}
