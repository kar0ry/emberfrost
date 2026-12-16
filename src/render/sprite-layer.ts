import { PLAYER_H, PLAYER_W, TILE, TILE_ACID, TILE_LAVA, TILE_SOLID, TILE_WATER } from '../sim/constants';
import { boxRect, doorRect, gemRect, itemRect, moverRect, switchRect } from '../sim/geometry';
import { tileAt } from '../sim/level';
import type { PlayerState, Sim } from '../sim/sim';
import type { ParsedLevel } from '../sim/types';
import type { SpriteAtlas } from './atlas';

export interface HudLayout {
  starTimes: [number, number, number];
}

interface AnimState {
  name: string;
  time: number;
}

const CHAR_OFFSET_X = -4;
const CHAR_OFFSET_Y = -6;
const CHAR_W = 32;
const CHAR_H = 40;

export class SpriteLayer {
  private ctx: CanvasRenderingContext2D;
  private atlas: SpriteAtlas;
  private clock = 0;
  private anims: AnimState[] = [
    { name: 'idle', time: 0 },
    { name: 'idle', time: 0 },
  ];

  constructor(ctx: CanvasRenderingContext2D, atlas: SpriteAtlas) {
    this.ctx = ctx;
    this.atlas = atlas;
  }

  get ready(): boolean {
    return this.atlas.ready;
  }

  tick(dt: number): void {
    this.clock += dt;
  }

  backdrop(level: ParsedLevel, averageX: number): boolean {
    if (!this.atlas.has('bg.temple')) return false;
    const shift = Math.max(-26, Math.min(26, (averageX - 640) * 0.04));
    this.atlas.draw(this.ctx, 'bg.temple', 0, 0, { w: 1280, h: 720, alpha: 0.92 });
    if (this.atlas.has('bg.mid')) {
      this.ctx.save();
      this.ctx.globalAlpha = 0.18;
      this.atlas.draw(this.ctx, 'bg.mid', -shift, 0, { w: 1280, h: 720 });
      this.ctx.restore();
    }
    const shade = this.ctx.createLinearGradient(0, 0, 0, 720);
    shade.addColorStop(0, 'rgba(6,8,18,0.55)');
    shade.addColorStop(0.45, 'rgba(6,8,18,0.28)');
    shade.addColorStop(1, 'rgba(6,8,18,0.62)');
    this.ctx.fillStyle = shade;
    this.ctx.fillRect(0, 0, 1280, 720);
    void level;
    return true;
  }

  private tileKey(level: ParsedLevel, x: number, y: number): string {
    const solid = (dx: number, dy: number) => tileAt(level, x + dx, y + dy) === TILE_SOLID;
    const up = solid(0, -1);
    const down = solid(0, 1);
    const left = solid(-1, 0);
    const right = solid(1, 0);
    if (!up && !down) return 'tile.brick_pillar';
    if (!up) {
      if (!left && !right) return 'tile.brick_pillar';
      if (!left) return 'tile.brick_top_left';
      if (!right) return 'tile.brick_top_right';
      return 'tile.brick_top';
    }
    if (!down) return 'tile.brick_bottom';
    if (!left && !right) return 'tile.brick_pillar';
    if ((x * 31 + y * 17) % 23 === 0) return 'tile.brick_cracked';
    return 'tile.brick_inner';
  }

  private liquidKey(level: ParsedLevel, x: number, y: number, tile: number): string {
    const element = tile === TILE_LAVA ? 'fire' : tile === TILE_WATER ? 'water' : 'acid';
    const above = tileAt(level, x, y - 1);
    const isTop = above !== tile;
    return `liquid.${element}.${isTop ? 'top' : 'body'}`;
  }

  tiles(level: ParsedLevel): boolean {
    if (!this.atlas.has('tile.brick_solid')) return false;
    for (let y = 0; y < level.h; y++) {
      for (let x = 0; x < level.w; x++) {
        const tile = tileAt(level, x, y);
        if (tile === 0) continue;
        if (tile === TILE_SOLID) {
          const key = this.tileKey(level, x, y);
          this.atlas.draw(this.ctx, key, x * TILE, y * TILE, { w: TILE, h: TILE });
          continue;
        }
        if (tile === TILE_WATER || tile === TILE_LAVA || tile === TILE_ACID) {
          const key = this.liquidKey(level, x, y, tile);
          const frame = this.atlas.frameAt(key, this.clock + x * 0.13);
          this.atlas.draw(this.ctx, key, x * TILE, y * TILE, { frame, w: TILE, h: TILE });
        }
      }
    }
    return true;
  }

  movers(sim: Sim): boolean {
    if (!this.atlas.has('platform.mid')) return false;
    sim.level.movers.forEach((def, index) => {
      const rect = moverRect(def, sim.movers[index].t);
      const frame = this.atlas.frameAt('platform.single', this.clock * 0.5 + index);
      if (def.kind === 'gate') {
        for (let ty = rect.y; ty < rect.y + rect.h; ty += TILE) {
          this.atlas.draw(this.ctx, 'tile.brick_pillar', rect.x, ty, { w: TILE, h: Math.min(TILE, rect.y + rect.h - ty) });
        }
        return;
      }
      const segments = Math.max(1, Math.round(rect.w / 40));
      const segW = rect.w / segments;
      for (let i = 0; i < segments; i++) {
        const key = segments === 1 ? 'platform.single' : i === 0 ? 'platform.left' : i === segments - 1 ? 'platform.right' : 'platform.mid';
        this.atlas.draw(this.ctx, key, rect.x + i * segW, rect.y, { frame, w: segW, h: rect.h });
      }
    });
    return true;
  }

  portals(level: ParsedLevel): boolean {
    if (!this.atlas.has('portal.a')) return false;
    level.portals.forEach((portal) => {
      const key = portal.element === 'fire' ? 'portal.a' : portal.element === 'water' ? 'portal.b' : 'portal.c';
      const rect = itemRect(portal.x, portal.y, 1);
      const frame = this.atlas.frameAt(key, this.clock + portal.x * 0.2);
      this.atlas.draw(this.ctx, key, rect.x + rect.w / 2, (portal.y + 1) * TILE, {
        frame,
        w: 40,
        h: 60,
        anchorX: 0.5,
        anchorY: 1,
      });
    });
    return true;
  }

  doors(sim: Sim): boolean {
    if (!this.atlas.has('door.fire')) return false;
    sim.level.doors.forEach((door, index) => {
      const rect = doorRect(door);
      const element = door.element === 'fire' ? 'fire' : 'water';
      const player = sim.players[index];
      const open = player.alive && player.atDoor;
      const x = rect.x + (rect.w - 48) / 2;
      const y = rect.y + rect.h - 64;
      if (open) {
        const key = `door.${element}`;
        const frame = this.atlas.frameAt(key, this.clock, false);
        this.atlas.draw(this.ctx, key, x, y, { frame, w: 48, h: 64 });
      } else {
        this.atlas.draw(this.ctx, `door.${element}.closed`, x, y, { w: 48, h: 64 });
      }
    });
    return true;
  }

  gems(sim: Sim): boolean {
    if (!this.atlas.has('gem.fire')) return false;
    sim.level.gems.forEach((gem, index) => {
      if (sim.gems[index]) return;
      const rect = gemRect(gem);
      const key = gem.element === 'fire' ? 'gem.fire' : 'gem.water';
      const frame = this.atlas.frameAt(key, this.clock + index * 0.17);
      const bob = Math.sin(this.clock * 2 + index) * 2;
      this.atlas.draw(this.ctx, key, rect.x + rect.w / 2, rect.y + rect.h / 2 + bob, {
        frame,
        w: 32,
        h: 32,
        anchorX: 0.5,
        anchorY: 0.5,
      });
    });
    return true;
  }

  switches(sim: Sim): boolean {
    if (!this.atlas.has('lever.on')) return false;
    sim.level.switches.forEach((def) => {
      const rect = switchRect(def);
      const signal = sim.level.signals.indexOf(def.signal);
      const on = signal >= 0 && sim.isSignalActive(signal);
      if (def.kind === 'lever') {
        this.atlas.draw(this.ctx, on ? 'lever.on' : 'lever.off', rect.x + rect.w / 2, (def.y + 1) * TILE, {
          w: 40,
          h: 40,
          anchorX: 0.5,
          anchorY: 1,
        });
        return;
      }
      const key = on ? 'button.gold.down' : 'button.gold.up';
      this.atlas.draw(this.ctx, key, def.x * TILE, (def.y + 1) * TILE, { w: 40, h: 20, anchorY: 1 });
    });
    return true;
  }

  lasers(sim: Sim): boolean {
    if (!this.atlas.has('laser.beam.h')) return false;
    sim.level.lasers.forEach((def) => {
      const signal = sim.level.signals.indexOf(def.signal);
      const active = signal >= 0 ? sim.isSignalActive(signal) : false;
      const on = def.inverted ? !active : active;
      this.atlas.draw(this.ctx, `laser.emitter.${def.dir}.${on ? 'on' : 'off'}`, def.x * TILE, def.y * TILE, {
        w: 40,
        h: 40,
      });
    });
    for (const beam of sim.beams) {
      const horizontal = beam.w > beam.h;
      const key = horizontal ? 'laser.beam.h' : 'laser.beam.v';
      const frame = this.atlas.frameAt(key, this.clock * 2);
      this.atlas.drawTiled(this.ctx, key, { x: beam.x, y: beam.y, w: beam.w, h: beam.h }, { frame, w: horizontal ? 40 : beam.w, h: horizontal ? beam.h : 40 });
      const impactFrame = this.atlas.frameAt('laser.impact', this.clock * 3);
      this.atlas.draw(
        this.ctx,
        'laser.impact',
        horizontal ? beam.x + beam.w : beam.x + beam.w / 2,
        horizontal ? beam.y + beam.h / 2 : beam.y + beam.h,
        { frame: impactFrame, w: 32, h: 32, anchorX: horizontal ? 0 : 0.5, anchorY: horizontal ? 0.5 : 0 },
      );
    }
    return true;
  }

  boxes(sim: Sim): boolean {
    if (!this.atlas.has('crate.wood')) return false;
    for (const box of sim.boxes) {
      const rect = boxRect({ x: box.x / TILE - 0.5, y: box.y / TILE - 0.5 });
      this.atlas.draw(this.ctx, 'crate.wood', rect.x + rect.w / 2, rect.y + rect.h / 2, {
        w: 40,
        h: 40,
        anchorX: 0.5,
        anchorY: 0.5,
      });
    }
    return true;
  }

  private pickAnim(player: PlayerState, index: number): string {
    if (!player.alive) return 'death';
    if (player.atDoor) return 'win';
    if (player.pushing !== 0) return 'push';
    if (!player.onGround) {
      if (player.vy < -120) return 'jump_up';
      if (player.vy > 120) return 'fall';
      return 'apex';
    }
    if (Math.abs(player.vx) > 24) return 'run';
    void index;
    return 'idle';
  }

  players(sim: Sim, dt: number): boolean {
    if (!this.atlas.has('char.fire.idle')) return false;
    for (let i = 0; i < 2; i++) {
      const player = sim.players[i];
      if (!player.alive && player.deathTimer <= 0) continue;
      const element = i === 0 ? 'fire' : 'water';
      const name = this.pickAnim(player, i);
      const state = this.anims[i];
      if (state.name !== name) {
        state.name = name;
        state.time = 0;
      } else {
        state.time += dt;
      }
      const key = `char.${element}.${name}`;
      const frame = this.atlas.frameAt(key, state.time, name !== 'death');
      const alpha = player.alive ? 1 : Math.max(0, player.deathTimer / 0.85);
      this.atlas.draw(this.ctx, key, player.x + CHAR_OFFSET_X, player.y + CHAR_OFFSET_Y, {
        frame,
        w: CHAR_W,
        h: CHAR_H,
        alpha,
        flipX: player.facing < 0,
      });
    }
    void PLAYER_W;
    void PLAYER_H;
    return true;
  }

  particle(x: number, y: number, size: number, alpha: number, ref: string | undefined, fallbackColor: string, gravity: number): boolean {
    if (!ref || !this.atlas.has(ref)) return false;
    const frame = this.atlas.frameAt(ref, this.clock + x * 0.01);
    const spriteSize = Math.max(8, size * 4);
    this.atlas.draw(this.ctx, ref, x, y, {
      frame,
      w: spriteSize,
      h: spriteSize,
      alpha,
      anchorX: 0.5,
      anchorY: 0.5,
    });
    void fallbackColor;
    void gravity;
    return true;
  }

  hudIcons(sim: Sim, starTimes: [number, number, number]): boolean {
    if (!this.atlas.has('icon.hud_star_full')) return false;
    const ctx = this.ctx;
    for (let i = 0; i < 3; i++) {
      const earned = sim.time <= [starTimes[0], starTimes[1], starTimes[2]][i];
      this.atlas.draw(ctx, earned ? 'icon.hud_star_full' : 'icon.hud_star_empty', 1280 / 2 - 26 + i * 26, 34, {
        w: 22,
        h: 22,
        anchorX: 0.5,
        anchorY: 0.5,
      });
    }
    const gemCount = sim.level.gems.length;
    const fireTotal = sim.level.gems.filter((gem) => gem.element === 'fire').length;
    const waterTotal = gemCount - fireTotal;
    const fireGot = sim.level.gems.filter((gem, index) => gem.element === 'fire' && sim.gems[index]).length;
    const waterGot = sim.level.gems.filter((gem, index) => gem.element === 'water' && sim.gems[index]).length;
    this.atlas.draw(ctx, 'icon.hud_gem_fire', 292, 34, { w: 20, h: 20, anchorX: 0.5, anchorY: 0.5 });
    ctx.save();
    ctx.font = 'bold 13px ui-monospace, monospace';
    ctx.fillStyle = 'rgba(232,238,252,0.95)';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${fireGot}/${fireTotal}`, 304, 35);
    this.atlas.draw(ctx, 'icon.hud_gem_water', 352, 34, { w: 20, h: 20, anchorX: 0.5, anchorY: 0.5 });
    ctx.fillText(`${waterGot}/${waterTotal}`, 364, 35);
    ctx.restore();
    return true;
  }
}
