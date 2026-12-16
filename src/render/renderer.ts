import { PLAYER_H, PLAYER_W, TILE, VIEW_H, VIEW_W, TILE_ACID, TILE_LAVA, TILE_SOLID, TILE_WATER } from '../sim/constants';
import { SpriteAtlas } from './atlas';
import { SpriteLayer } from './sprite-layer';
import { boxRect, doorRect, gemRect, itemRect, moverRect, switchRect, type Rect } from '../sim/geometry';
import { tileAt } from '../sim/level';
import type { TransportKind } from '../net/protocol';
import type { PlayerState, Sim, SimEvent } from '../sim/sim';
import type { ParsedLevel } from '../sim/types';

const FIRE = '#ff7a2f';
const FIRE_LIGHT = '#ffc773';
const WATER = '#46b7ff';
const WATER_LIGHT = '#b6e6ff';
const ACID = '#9dff4d';
const ROCK = '#222a45';
const ROCK_EDGE = '#3a4870';
const ROCK_FACE = '#1a2138';

export interface HudInfo {
  hint: string;
  mode: 'local' | 'host' | 'guest';
  connection: string;
  connectionState: 'off' | 'on' | 'wait';
  transport?: TransportKind;
  waiting: boolean;
  hintTimer: number;
  starTimes: [number, number, number];
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
  color: string;
  gravity: number;
  additive: boolean;
  ref?: string;
}

function rgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const value = parseInt(clean, 16);
  const r = (value >> 16) & 255;
  const g = (value >> 8) & 255;
  const b = value & 255;
  return `rgba(${r},${g},${b},${alpha})`;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

export class Renderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private scale = 1;
  private offsetX = 0;
  private offsetY = 0;
  private particles: Particle[] = [];
  private hazardTiles: { x: number; y: number; kind: number }[] = [];
  private shake = 0;
  private flash = 0;
  private flashColor = '#ffffff';
  private level: ParsedLevel | null = null;
  private clock = 0;
  private atlas = new SpriteAtlas('art/');
  private artDisabled = typeof location !== 'undefined' && new URLSearchParams(location.search).get('art') === 'code';
  private sprites: SpriteLayer;
  private atlasRequested = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('canvas 2d context unavailable');
    this.ctx = ctx;
    this.ctx.imageSmoothingEnabled = false;
    this.sprites = new SpriteLayer(ctx, this.atlas);
    this.resize();
  }

  preloadArt(): Promise<boolean> {
    this.atlasRequested = true;
    if (this.artDisabled) return Promise.resolve(false);
    return this.atlas.preload();
  }

  get artReady(): boolean {
    return this.atlas.ready;
  }

  setLevel(level: ParsedLevel): void {
    this.level = level;
    this.particles = [];
    this.hazardTiles = [];
    for (let y = 0; y < level.h; y++) {
      for (let x = 0; x < level.w; x++) {
        const tile = tileAt(level, x, y);
        if (tile === TILE_WATER || tile === TILE_LAVA || tile === TILE_ACID) {
          this.hazardTiles.push({ x, y, kind: tile });
        }
      }
    }
  }

  resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    const width = Math.max(1, Math.round(rect.width));
    const height = Math.max(1, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.scale = Math.min(this.canvas.width / VIEW_W, this.canvas.height / VIEW_H);
    this.offsetX = (this.canvas.width - VIEW_W * this.scale) / 2;
    this.offsetY = (this.canvas.height - VIEW_H * this.scale) / 2;
    this.ctx.imageSmoothingEnabled = false;
  }

  consume(events: SimEvent[], playerRects: Rect[]): void {
    for (const event of events) {
      const index = 'index' in event ? event.index : 0;
      const target = [playerRects[index] ?? playerRects[0]];
      switch (event.type) {
        case 'gem':
          this.burst(event.element === 'fire' ? FIRE : WATER, 14, 1, target, 900, true, 'gem.fx');
          break;
        case 'death':
          this.shake = Math.max(this.shake, 10);
          this.flash = 0.35;
          this.flashColor = '#ff4d4d';
          this.burst('#ff6b6b', 26, 1.4, target, 900, true, 'particle.dust');
          break;
        case 'jump':
          this.burst('#ffffff', 5, 0.6, target, 0.5, true, 'particle.dust');
          break;
        case 'land':
          this.burst('#c9d6ff', 6, 0.5, target, 0.4, true, 'particle.dust');
          break;
        case 'portal':
          this.burst('#c08bff', 18, 1, target, 900, true, 'particle.star');
          break;
        case 'lever':
          this.burst(event.on ? FIRE_LIGHT : WATER_LIGHT, 8, 0.8, [playerRects[0]], 0.6);
          break;
        case 'complete':
          this.flash = 0.4;
          this.flashColor = '#ffd35c';
          break;
        default:
          break;
      }
    }
  }

  private burst(color: string, count: number, power: number, source: Rect[], gravity = 900, additive = true, ref?: string): void {
    const origin = source[0] ?? { x: VIEW_W / 2, y: VIEW_H / 2, w: 0, h: 0 };
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = (60 + Math.random() * 220) * power;
      this.particles.push({
        x: origin.x + origin.w / 2,
        y: origin.y + origin.h / 2,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 60,
        life: 0.4 + Math.random() * 0.6,
        max: 1,
        size: 2 + Math.random() * 4,
        color,
        gravity,
        additive,
        ref,
      });
    }
  }

  private ambient(dt: number): void {
    if (!this.level || this.hazardTiles.length === 0) return;
    if (Math.random() > dt * 9) return;
    const tile = this.hazardTiles[Math.floor(Math.random() * this.hazardTiles.length)];
    const color = tile.kind === TILE_LAVA ? FIRE : tile.kind === TILE_WATER ? WATER : ACID;
    const ref = tile.kind === TILE_LAVA ? 'particle.fire' : tile.kind === TILE_WATER ? 'particle.water' : 'particle.acid';
    this.particles.push({
      x: tile.x * TILE + Math.random() * TILE,
      y: tile.y * TILE + TILE,
      vx: (Math.random() - 0.5) * 18,
      vy: -20 - Math.random() * 45,
      life: 0.7 + Math.random() * 0.7,
      max: 1.4,
      size: 1.5 + Math.random() * 2.5,
      color,
      gravity: -40,
      additive: true,
      ref,
    });
  }

  draw(sim: Sim, hud: HudInfo, dt: number): void {
    const ctx = this.ctx;
    this.clock += dt;
    this.shake = Math.max(0, this.shake - dt * 26);
    this.flash = Math.max(0, this.flash - dt * 1.6);
    this.ambient(dt);

    const shakeX = this.shake > 0 ? (Math.random() - 0.5) * this.shake : 0;
    const shakeY = this.shake > 0 ? (Math.random() - 0.5) * this.shake : 0;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#05060c';
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.setTransform(this.scale, 0, 0, this.scale, this.offsetX + shakeX, this.offsetY + shakeY);

    if (!this.atlasRequested && !this.artDisabled) void this.preloadArt();
    this.sprites.tick(dt);
    const averageX = (sim.players[0].x + sim.players[1].x) / 2;
    if (!this.sprites.backdrop(sim.level, averageX)) this.drawBackdrop(sim.level);
    if (!this.sprites.tiles(sim.level)) this.drawTiles(sim.level);
    if (!this.sprites.movers(sim)) this.drawMovers(sim);
    if (!this.sprites.portals(sim.level)) this.drawPortals(sim.level);
    if (!this.sprites.doors(sim)) this.drawDoors(sim);
    if (!this.sprites.gems(sim)) this.drawGems(sim);
    if (!this.sprites.switches(sim)) this.drawSwitches(sim);
    if (!this.sprites.lasers(sim)) this.drawLasers(sim);
    if (!this.sprites.boxes(sim)) this.drawBoxes(sim);
    if (!this.sprites.players(sim, dt)) this.drawPlayers(sim);
    this.drawParticles(dt);

    ctx.setTransform(this.scale, 0, 0, this.scale, this.offsetX, this.offsetY);
    this.drawHud(sim, hud);
    if (this.flash > 0) {
      ctx.fillStyle = rgba(this.flashColor, this.flash * 0.5);
      ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    }
  }

  private drawBackdrop(level: ParsedLevel): void {
    const ctx = this.ctx;
    const sky = ctx.createLinearGradient(0, 0, 0, VIEW_H);
    const tint = level.id % 2 === 0 ? 'rgba(38,64,110,0.55)' : 'rgba(52,34,74,0.55)';
    sky.addColorStop(0, '#0b1226');
    sky.addColorStop(0.55, tint);
    sky.addColorStop(1, '#0a0d18');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);

    ctx.save();
    for (let i = 0; i < 46; i++) {
      const x = ((i * 197 + level.id * 61) % VIEW_W) + Math.sin(this.clock * 0.4 + i) * 4;
      const y = ((i * 83 + level.id * 37) % (VIEW_H * 0.6)) + 12;
      const alpha = 0.12 + ((i * 37) % 50) / 220;
      ctx.fillStyle = `rgba(200,220,255,${alpha})`;
      ctx.fillRect(x, y, 2, 2);
    }
    ctx.restore();

    ctx.save();
    ctx.globalAlpha = 0.5;
    for (let layer = 0; layer < 2; layer++) {
      const baseY = VIEW_H - 90 - layer * 46;
      const offset = this.clock * (6 + layer * 5);
      ctx.beginPath();
      ctx.moveTo(-50, VIEW_H);
      for (let x = -50; x <= VIEW_W + 50; x += 40) {
        const wave = Math.sin((x + offset) * 0.006 + layer * 2) * (44 - layer * 14);
        const wave2 = Math.sin((x + offset) * 0.013 + layer) * (16 - layer * 6);
        ctx.lineTo(x, baseY + wave + wave2);
      }
      ctx.lineTo(VIEW_W + 50, VIEW_H);
      ctx.closePath();
      ctx.fillStyle = layer === 0 ? 'rgba(30,44,80,0.55)' : 'rgba(20,30,58,0.7)';
      ctx.fill();
    }
    ctx.restore();
  }

  private drawTiles(level: ParsedLevel): void {
    const ctx = this.ctx;
    const wave = this.clock * 3;
    for (let y = 0; y < level.h; y++) {
      for (let x = 0; x < level.w; x++) {
        const tile = tileAt(level, x, y);
        if (tile === 0) continue;
        const px = x * TILE;
        const py = y * TILE;
        if (tile === TILE_SOLID) {
          ctx.fillStyle = ROCK_FACE;
          ctx.fillRect(px, py, TILE, TILE);
          const above = tileAt(level, x, y - 1);
          if (above !== TILE_SOLID) {
            ctx.fillStyle = ROCK;
            ctx.fillRect(px, py, TILE, TILE - 6);
            ctx.fillStyle = ROCK_EDGE;
            ctx.fillRect(px, py, TILE, 5);
          } else {
            ctx.fillStyle = ROCK;
            ctx.fillRect(px, py + 3, TILE, TILE - 3);
          }
          ctx.fillStyle = 'rgba(0,0,0,0.22)';
          ctx.fillRect(px + TILE - 3, py + 3, 3, TILE - 3);
          ctx.fillStyle = 'rgba(255,255,255,0.045)';
          ctx.fillRect(px + 3, py + 4, TILE - 8, 2);
          continue;
        }
        const color = tile === TILE_LAVA ? FIRE : tile === TILE_WATER ? WATER : ACID;
        const light = tile === TILE_LAVA ? FIRE_LIGHT : tile === TILE_WATER ? WATER_LIGHT : '#d9ffb0';
        const grad = ctx.createLinearGradient(0, py, 0, py + TILE);
        grad.addColorStop(0, rgba(light, 0.95));
        grad.addColorStop(0.25, rgba(color, 0.9));
        grad.addColorStop(1, rgba(color, 0.55));
        ctx.fillStyle = grad;
        ctx.fillRect(px, py + 4, TILE, TILE - 4);
        ctx.fillStyle = rgba(color, 0.9);
        ctx.beginPath();
        ctx.moveTo(px, py + 6);
        for (let i = 0; i <= 4; i++) {
          const t = i / 4;
          ctx.lineTo(px + t * TILE, py + 5 + Math.sin(wave + x * 0.9 + t * 4 + y) * 2.6);
        }
        ctx.lineTo(px + TILE, py + 12);
        ctx.lineTo(px, py + 12);
        ctx.closePath();
        ctx.fill();
        ctx.save();
        ctx.shadowColor = rgba(color, 0.85);
        ctx.shadowBlur = 16;
        ctx.fillStyle = rgba(light, 0.5);
        ctx.fillRect(px + 2, py + 6, TILE - 4, 3);
        ctx.restore();
      }
    }
  }

  private drawMovers(sim: Sim): void {
    const ctx = this.ctx;
    sim.level.movers.forEach((def, index) => {
      const rect = moverRect(def, sim.movers[index].t);
      const active = sim.latched.some((on, i) => on && def.requires.includes(sim.level.signals[i]));
      ctx.save();
      if (def.kind === 'gate') {
        ctx.fillStyle = '#2c3450';
        roundRect(ctx, rect.x, rect.y, rect.w, rect.h, 5);
        ctx.fill();
        ctx.strokeStyle = rgba(WATER, 0.5);
        ctx.lineWidth = 2;
        for (let y = rect.y + 8; y < rect.y + rect.h; y += 16) {
          ctx.beginPath();
          ctx.moveTo(rect.x + 3, y);
          ctx.lineTo(rect.x + rect.w - 3, y);
          ctx.stroke();
        }
      } else if (def.kind === 'bridge') {
        ctx.fillStyle = '#39456b';
        roundRect(ctx, rect.x, rect.y, rect.w, rect.h, 4);
        ctx.fill();
        ctx.fillStyle = 'rgba(0,0,0,0.25)';
        for (let x = rect.x + 10; x < rect.x + rect.w - 4; x += 18) ctx.fillRect(x, rect.y + 4, 2, rect.h - 8);
        ctx.fillStyle = rgba(FIRE_LIGHT, 0.5);
        ctx.fillRect(rect.x, rect.y, rect.w, 2);
      } else {
        const grad = ctx.createLinearGradient(0, rect.y, 0, rect.y + rect.h);
        grad.addColorStop(0, '#4a5680');
        grad.addColorStop(1, '#28304c');
        ctx.fillStyle = grad;
        roundRect(ctx, rect.x, rect.y, rect.w, rect.h, 5);
        ctx.fill();
        ctx.fillStyle = rgba(active ? FIRE_LIGHT : WATER_LIGHT, 0.55);
        ctx.fillRect(rect.x + 3, rect.y, rect.w - 6, def.oscillate ? 3 : 2);
      }
      ctx.restore();
    });
  }

  private drawDoors(sim: Sim): void {
    const ctx = this.ctx;
    sim.level.doors.forEach((door, index) => {
      const rect = doorRect(door);
      const color = door.element === 'fire' ? FIRE : WATER;
      const light = door.element === 'fire' ? FIRE_LIGHT : WATER_LIGHT;
      const open = sim.doorOpen[index] ?? 0;
      const player = sim.players[index];
      const ready = open >= 1;
      ctx.save();
      const grad = ctx.createLinearGradient(rect.x, rect.y, rect.x, rect.y + rect.h);
      grad.addColorStop(0, rgba(color, 0.42 + open * 0.53));
      grad.addColorStop(1, rgba(color, 0.14 + open * 0.31));
      ctx.fillStyle = 'rgba(8,10,20,0.85)';
      roundRect(ctx, rect.x - 4, rect.y - 4, rect.w + 8, rect.h + 8, 12);
      ctx.fill();
      ctx.fillStyle = grad;
      roundRect(ctx, rect.x, rect.y, rect.w, rect.h, 10);
      ctx.fill();
      ctx.strokeStyle = rgba(light, 0.5 + open * 0.5);
      ctx.lineWidth = 2.5;
      roundRect(ctx, rect.x, rect.y, rect.w, rect.h, 10);
      ctx.stroke();
      const glow = 8 + Math.sin(this.clock * 3 + index) * 4 + open * 12;
      ctx.shadowColor = rgba(color, 0.9);
      ctx.shadowBlur = glow;
      ctx.fillStyle = rgba(light, 0.75);
      const iconY = rect.y + rect.h * 0.42;
      ctx.beginPath();
      ctx.arc(rect.x + rect.w / 2, iconY, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      if (ready && player.alive) {
        ctx.save();
        ctx.fillStyle = rgba('#ffffff', player.entered ? 0.45 : 0.9);
        ctx.font = 'bold 13px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(player.entered ? '\u2713' : '\u2193', rect.x + rect.w / 2, rect.y + rect.h - 12);
        ctx.restore();
      }
    });
  }

  private drawGems(sim: Sim): void {
    const ctx = this.ctx;
    sim.level.gems.forEach((gem, index) => {
      if (sim.gems[index]) return;
      const rect = gemRect(gem);
      const cx = rect.x + rect.w / 2;
      const cy = rect.y + rect.h / 2 + Math.sin(this.clock * 2 + index) * 3;
      const color = gem.element === 'fire' ? FIRE : WATER;
      const light = gem.element === 'fire' ? FIRE_LIGHT : WATER_LIGHT;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(Math.sin(this.clock * 1.6 + index) * 0.25);
      ctx.shadowColor = rgba(color, 0.95);
      ctx.shadowBlur = 16;
      const size = rect.w / 2;
      const grad = ctx.createLinearGradient(0, -size, 0, size);
      grad.addColorStop(0, light);
      grad.addColorStop(1, color);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(0, -size);
      ctx.lineTo(size * 0.78, 0);
      ctx.lineTo(0, size);
      ctx.lineTo(-size * 0.78, 0);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = rgba('#ffffff', 0.65);
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.restore();
    });
  }

  private drawSwitches(sim: Sim): void {
    const ctx = this.ctx;
    sim.level.switches.forEach((def) => {
      const rect = switchRect(def);
      const signal = sim.level.signals.indexOf(def.signal);
      const on = signal >= 0 && sim.isSignalActive(signal);
      ctx.save();
      if (def.kind === 'lever') {
        ctx.fillStyle = '#39456b';
        roundRect(ctx, rect.x, rect.y + rect.h - 12, rect.w, 12, 3);
        ctx.fill();
        const angle = (on ? -1 : 1) * 0.85;
        ctx.translate(rect.x + rect.w / 2, rect.y + rect.h - 10);
        ctx.rotate(angle);
        ctx.strokeStyle = '#c9d6ff';
        ctx.lineWidth = 4;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(0, -rect.h + 6);
        ctx.stroke();
        ctx.fillStyle = on ? FIRE_LIGHT : WATER_LIGHT;
        ctx.shadowColor = on ? FIRE : WATER;
        ctx.shadowBlur = 12;
        ctx.beginPath();
        ctx.arc(0, -rect.h + 4, 5.5, 0, Math.PI * 2);
        ctx.fill();
      } else {
        const press = on ? 4 : 0;
        ctx.fillStyle = '#2a3350';
        roundRect(ctx, rect.x - 3, rect.y + rect.h - 8, rect.w + 6, 8, 3);
        ctx.fill();
        ctx.fillStyle = on ? rgba(ACID, 0.95) : '#4b5a85';
        roundRect(ctx, rect.x, rect.y + rect.h - 10 + press, rect.w, 8 - press, 3);
        ctx.fill();
        if (on) {
          ctx.shadowColor = rgba(ACID, 0.9);
          ctx.shadowBlur = 14;
          ctx.fillStyle = rgba(ACID, 0.6);
          roundRect(ctx, rect.x + 2, rect.y + rect.h - 9, rect.w - 4, 3, 2);
          ctx.fill();
        }
      }
      ctx.restore();
    });
  }

  private drawLasers(sim: Sim): void {
    const ctx = this.ctx;
    sim.level.lasers.forEach((def) => {
      const cx = def.x * TILE + TILE / 2;
      const cy = def.y * TILE + TILE / 2;
      ctx.save();
      ctx.fillStyle = '#39456b';
      ctx.beginPath();
      ctx.arc(cx, cy, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ff5d5d';
      ctx.beginPath();
      ctx.arc(cx, cy, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    });
    for (const beam of sim.beams) {
      ctx.save();
      ctx.shadowColor = 'rgba(255,80,80,0.95)';
      ctx.shadowBlur = 20;
      ctx.fillStyle = 'rgba(255,80,80,0.85)';
      ctx.fillRect(beam.x, beam.y, beam.w, beam.h);
      ctx.fillStyle = 'rgba(255,220,220,0.95)';
      const pulse = 0.5 + Math.sin(this.clock * 18) * 0.25;
      if (beam.w > beam.h) ctx.fillRect(beam.x, beam.y + beam.h / 2 - 1, beam.w, 2 * pulse);
      else ctx.fillRect(beam.x + beam.w / 2 - 1, beam.y, 2 * pulse, beam.h);
      ctx.restore();
    }
  }

  private drawBoxes(sim: Sim): void {
    const ctx = this.ctx;
    for (const box of sim.boxes) {
      const r = boxRect({ x: box.x / TILE - 0.5, y: box.y / TILE - 0.5 });
      ctx.save();
      const grad = ctx.createLinearGradient(r.x, r.y, r.x, r.y + r.h);
      grad.addColorStop(0, '#6b5a3f');
      grad.addColorStop(1, '#43382a');
      ctx.fillStyle = grad;
      roundRect(ctx, r.x, r.y, r.w, r.h, 4);
      ctx.fill();
      ctx.strokeStyle = 'rgba(20,14,8,0.9)';
      ctx.lineWidth = 3;
      roundRect(ctx, r.x + 1.5, r.y + 1.5, r.w - 3, r.h - 3, 4);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(r.x + 4, r.y + 4);
      ctx.lineTo(r.x + r.w - 4, r.y + r.h - 4);
      ctx.moveTo(r.x + r.w - 4, r.y + 4);
      ctx.lineTo(r.x + 4, r.y + r.h - 4);
      ctx.strokeStyle = 'rgba(160,130,90,0.55)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawPortals(level: ParsedLevel): void {
    const ctx = this.ctx;
    level.portals.forEach((portal, index) => {
      const rect = itemRect(portal.x, portal.y, 0.95);
      const cx = rect.x + rect.w / 2;
      const cy = rect.y + rect.h / 2;
      const color = portal.element === 'water' ? WATER : FIRE;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(this.clock * 0.9 + index);
      ctx.shadowColor = rgba(color, 0.9);
      ctx.shadowBlur = 18;
      for (let i = 0; i < 3; i++) {
        ctx.beginPath();
        ctx.ellipse(0, 0, rect.w * (0.42 - i * 0.09), rect.h * (0.48 - i * 0.1), i * 1.1, 0.4, Math.PI * 1.7);
        ctx.strokeStyle = rgba(color, 0.85 - i * 0.2);
        ctx.lineWidth = 3 - i * 0.6;
        ctx.stroke();
      }
      ctx.restore();
      ctx.save();
      const grad = ctx.createRadialGradient(cx, cy, 1, cx, cy, rect.w * 0.5);
      grad.addColorStop(0, rgba('#ffffff', 0.85));
      grad.addColorStop(0.4, rgba(color, 0.45));
      grad.addColorStop(1, rgba(color, 0));
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, rect.w * 0.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    });
  }

  private drawPlayers(sim: Sim): void {
    for (let i = 0; i < 2; i++) {
      const p = sim.players[i];
      if (!p.alive && p.deathTimer <= 0) continue;
      const color = i === 0 ? FIRE : WATER;
      const light = i === 0 ? FIRE_LIGHT : WATER_LIGHT;
      this.drawCharacter(p, i === 0, color, light, p.alive);
    }
  }

  private drawCharacter(p: PlayerState, isFire: boolean, color: string, light: string, alive: boolean): void {
    const ctx = this.ctx;
    const cx = p.x + PLAYER_W / 2;
    const feet = p.y + PLAYER_H;
    const speedFactor = Math.min(1, Math.abs(p.vx) / 200);
    const bob = p.onGround ? Math.sin(p.anim * 3.2) * 1.6 * speedFactor : 0;
    const stretch = Math.max(-0.16, Math.min(0.2, p.vy / 2600));
    const sy = 1 + stretch;
    const sx = 1 / sy;
    const dead = !alive;

    ctx.save();
    ctx.globalAlpha = dead ? Math.max(0, p.deathTimer / 0.85) : 1;
    ctx.translate(cx, feet + bob);
    ctx.scale(sx, sy);
    if (p.facing < 0) ctx.scale(-1, 1);

    ctx.shadowColor = rgba(color, 0.9);
    ctx.shadowBlur = 18;
    const grad = ctx.createLinearGradient(0, -PLAYER_H, 0, 0);
    grad.addColorStop(0, light);
    grad.addColorStop(0.6, color);
    grad.addColorStop(1, rgba(color, 0.72));
    ctx.fillStyle = grad;

    if (isFire) {
      ctx.beginPath();
      ctx.moveTo(0, -PLAYER_H - 2);
      const flick = Math.sin(this.clock * 9) * 1.8;
      ctx.quadraticCurveTo(11 + flick, -PLAYER_H * 0.62, 10, -PLAYER_H * 0.42);
      ctx.quadraticCurveTo(12, -PLAYER_H * 0.18, 9, 0);
      ctx.lineTo(-9, 0);
      ctx.quadraticCurveTo(-12, -PLAYER_H * 0.2, -9.5, -PLAYER_H * 0.45);
      ctx.quadraticCurveTo(-10 - flick, -PLAYER_H * 0.66, 0, -PLAYER_H - 2);
      ctx.closePath();
    } else {
      ctx.beginPath();
      ctx.moveTo(0, -PLAYER_H - 3);
      ctx.bezierCurveTo(11, -PLAYER_H * 0.55, 11, -PLAYER_H * 0.18, 8.5, 0);
      ctx.lineTo(-8.5, 0);
      ctx.bezierCurveTo(-11, -PLAYER_H * 0.2, -11, -PLAYER_H * 0.56, 0, -PLAYER_H - 3);
      ctx.closePath();
    }
    ctx.fill();

    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.beginPath();
    ctx.ellipse(-2.5, -PLAYER_H * 0.62, 3.4, 6, -0.3, 0, Math.PI * 2);
    ctx.fill();

    const eyeY = -PLAYER_H * 0.58;
    const blink = Math.sin(this.clock * 1.7) > 0.985 ? 0.12 : 1;
    ctx.fillStyle = '#0c1020';
    ctx.beginPath();
    ctx.ellipse(2.4, eyeY, 2.2, 2.8 * blink, 0, 0, Math.PI * 2);
    ctx.ellipse(7.6, eyeY, 2.2, 2.8 * blink, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.beginPath();
    ctx.arc(3.2, eyeY - 1, 0.9, 0, Math.PI * 2);
    ctx.arc(8.4, eyeY - 1, 0.9, 0, Math.PI * 2);
    ctx.fill();

    if (p.swimming) {
      ctx.strokeStyle = rgba(light, 0.8);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(0, -4, 16, 5 + Math.sin(this.clock * 6) * 1.5, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawParticles(dt: number): void {
    const ctx = this.ctx;
    const alive: Particle[] = [];
    for (const particle of this.particles) {
      particle.life -= dt;
      if (particle.life <= 0) continue;
      particle.vy += particle.gravity * dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      const alpha = Math.max(0, Math.min(1, particle.life / 0.6));
      if (this.sprites.particle(particle.x, particle.y, particle.size, alpha, particle.ref, particle.color, particle.gravity)) {
        alive.push(particle);
        continue;
      }
      ctx.save();
      if (particle.additive) ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = rgba(particle.color, alpha);
      ctx.beginPath();
      ctx.arc(particle.x, particle.y, particle.size * (0.4 + alpha * 0.6), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      alive.push(particle);
    }
    this.particles = alive.length > 400 ? alive.slice(alive.length - 400) : alive;
  }

  private drawHud(sim: Sim, hud: HudInfo): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.fillStyle = 'rgba(10,14,26,0.62)';
    roundRect(ctx, 16, 14, 258, 40, 12);
    ctx.fill();
    ctx.fillStyle = 'rgba(232,238,252,0.95)';
    ctx.font = 'bold 16px system-ui, "PingFang SC", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${sim.level.id}. ${sim.level.name}`, 30, 35);

    const collected = sim.gemsCollected();
    const total = sim.level.gems.length;
    ctx.fillStyle = 'rgba(10,14,26,0.62)';
    roundRect(ctx, 284, 14, 132, 40, 12);
    ctx.fill();
    ctx.fillStyle = FIRE_LIGHT;
    ctx.beginPath();
    ctx.moveTo(304, 24);
    ctx.lineTo(310, 34);
    ctx.lineTo(304, 44);
    ctx.lineTo(298, 34);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(232,238,252,0.95)';
    ctx.font = 'bold 16px system-ui, sans-serif';
    ctx.fillText(`${collected}/${total}`, 320, 35);

    ctx.fillStyle = 'rgba(10,14,26,0.62)';
    roundRect(ctx, VIEW_W - 166, 14, 150, 40, 12);
    ctx.fill();
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(232,238,252,0.95)';
    ctx.font = 'bold 18px ui-monospace, "SF Mono", monospace';
    const seconds = sim.time;
    const mm = Math.floor(seconds / 60);
    const ss = Math.floor(seconds % 60);
    const cs = Math.floor((seconds * 100) % 100);
    ctx.fillText(`${mm}:${String(ss).padStart(2, '0')}.${String(cs).padStart(2, '0')}`, VIEW_W - 30, 35);

    const [gold, silver, bronze] = hud.starTimes;
    const starCount = sim.time <= gold ? 3 : sim.time <= silver ? 2 : sim.time <= bronze ? 1 : 0;
    if (!this.sprites.hudIcons(sim, hud.starTimes)) {
      ctx.textAlign = 'center';
      ctx.font = '16px system-ui, sans-serif';
      for (let i = 0; i < 3; i++) {
        ctx.fillStyle = i < starCount ? '#ffd35c' : 'rgba(255,255,255,0.16)';
        ctx.fillText('\u2605', VIEW_W / 2 - 26 + i * 26, 34);
      }
    }
    void starCount;

    if (hud.mode !== 'local') {
      ctx.font = '12px system-ui, "PingFang SC", sans-serif';
      const text = `\u25cf ${hud.connection}`;
      const textWidth = ctx.measureText(text).width;
      const pillW = textWidth + 20;
      const pillX = VIEW_W - 14 - pillW;
      const pillY = VIEW_H - 35;
      ctx.fillStyle = 'rgba(10,14,26,0.68)';
      roundRect(ctx, pillX, pillY, pillW, 24, 10);
      ctx.fill();
      ctx.textAlign = 'right';
      const state = hud.connectionState;
      ctx.fillStyle =
        state === 'on'
          ? hud.transport === 'turn'
            ? 'rgba(92,214,255,0.95)'
            : hud.transport === 'relay'
              ? 'rgba(255,211,92,0.95)'
              : 'rgba(78,240,138,0.95)'
          : state === 'wait'
            ? 'rgba(255,211,92,0.95)'
            : 'rgba(255,107,107,0.95)';
      ctx.fillText(text, VIEW_W - 24, VIEW_H - 22);
    }

    if (hud.waiting) {
      ctx.fillStyle = 'rgba(6,9,18,0.72)';
      roundRect(ctx, VIEW_W / 2 - 190, VIEW_H / 2 - 46, 380, 92, 16);
      ctx.fill();
      ctx.fillStyle = 'rgba(232,238,252,0.95)';
      ctx.textAlign = 'center';
      ctx.font = 'bold 18px system-ui, sans-serif';
      ctx.fillText('等待同伴加入…', VIEW_W / 2, VIEW_H / 2 - 12);
      ctx.font = '13px system-ui, sans-serif';
      ctx.fillStyle = 'rgba(139,151,184,0.95)';
      ctx.fillText('把房间码发给朋友，他输入后就开始', VIEW_W / 2, VIEW_H / 2 + 16);
    }

    if (hud.hintTimer > 0 && hud.hint) {
      const alpha = Math.min(1, hud.hintTimer / 0.8);
      ctx.globalAlpha = alpha;
      const boxW = Math.min(920, VIEW_W - 80);
      ctx.font = '14px system-ui, "PingFang SC", sans-serif';
      const lines = this.wrap(hud.hint, boxW - 48);
      const boxH = 24 + lines.length * 22;
      ctx.fillStyle = 'rgba(8,11,22,0.78)';
      roundRect(ctx, VIEW_W / 2 - boxW / 2, VIEW_H - 26 - boxH, boxW, boxH, 12);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,122,47,0.35)';
      ctx.lineWidth = 1;
      roundRect(ctx, VIEW_W / 2 - boxW / 2, VIEW_H - 26 - boxH, boxW, boxH, 12);
      ctx.stroke();
      ctx.fillStyle = 'rgba(226,234,250,0.96)';
      ctx.textAlign = 'left';
      lines.forEach((line, index) => {
        ctx.fillText(line, VIEW_W / 2 - boxW / 2 + 24, VIEW_H - 26 - boxH + 28 + index * 22);
      });
      ctx.globalAlpha = 1;
    }

    if (sim.status === 'failed') {
      ctx.fillStyle = 'rgba(140,20,20,0.18)';
      ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    }
    ctx.restore();
  }

  private wrap(text: string, maxWidth: number): string[] {
    const ctx = this.ctx;
    const lines: string[] = [];
    let line = '';
    for (const char of text) {
      const candidate = line + char;
      if (ctx.measureText(candidate).width > maxWidth && line.length > 0) {
        lines.push(line);
        line = char;
      } else {
        line = candidate;
      }
    }
    if (line) lines.push(line);
    return lines;
  }
}
