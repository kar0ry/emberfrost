import { SPRITES, type SpriteEntry } from './atlas-catalog';

export interface DrawOptions {
  frame?: number;
  w?: number;
  h?: number;
  alpha?: number;
  flipX?: boolean;
  anchorX?: number;
  anchorY?: number;
}

export class SpriteAtlas {
  private images = new Map<string, HTMLImageElement>();
  private base: string;
  private loading: Promise<boolean> | null = null;
  ready = false;
  failed = false;

  constructor(base = 'art/') {
    this.base = base;
  }

  entry(key: string): SpriteEntry | undefined {
    return SPRITES[key];
  }

  has(key: string): boolean {
    return this.ready && SPRITES[key] !== undefined;
  }

  preload(): Promise<boolean> {
    if (this.loading) return this.loading;
    this.loading = this.loadAll();
    return this.loading;
  }

  private async loadAll(): Promise<boolean> {
    if (typeof Image === 'undefined' || typeof document === 'undefined') {
      this.failed = true;
      return false;
    }
    const unique = new Set<string>();
    for (const entry of Object.values(SPRITES)) {
      for (const path of entry.paths ?? []) unique.add(path);
    }
    const tasks = [...unique].map(
      (path) =>
        new Promise<boolean>((resolve) => {
          const image = new Image();
          image.onload = () => {
            this.images.set(path, image);
            resolve(true);
          };
          image.onerror = () => resolve(false);
          image.src = this.base + path;
        }),
    );
    const results = await Promise.all(tasks);
    const ok = results.every(Boolean);
    if (!ok || this.images.size === 0) {
      this.failed = true;
      this.ready = false;
      return false;
    }
    this.ready = true;
    return true;
  }

  frameAt(key: string, seconds: number, loop = true): number {
    const entry = SPRITES[key];
    if (!entry || entry.frames <= 1 || entry.fps <= 0) return 0;
    const raw = Math.floor(seconds * entry.fps);
    if (!loop) return Math.min(entry.frames - 1, raw);
    return raw % entry.frames;
  }

  draw(ctx: CanvasRenderingContext2D, key: string, x: number, y: number, options: DrawOptions = {}): boolean {
    const entry = SPRITES[key];
    if (!entry) return false;
    const frame = options.frame ?? 0;
    const source = entry.paths.length > 1 ? entry.paths[frame] : entry.paths[0];
    const image = this.images.get(source);
    if (!image) return false;
    const w = options.w ?? entry.w;
    const h = options.h ?? entry.h;
    const ax = options.anchorX ?? 0;
    const ay = options.anchorY ?? 0;
    const px = Math.round(x - w * ax);
    const py = Math.round(y - h * ay);
    ctx.save();
    if (options.alpha !== undefined) ctx.globalAlpha *= options.alpha;
    if (options.flipX) {
      ctx.translate(px + w / 2, py);
      ctx.scale(-1, 1);
      if (entry.paths.length > 1) ctx.drawImage(image, -w / 2, 0, w, h);
      else ctx.drawImage(image, (frame % Math.max(1, entry.frames)) * entry.w, 0, entry.w, entry.h, -w / 2, 0, w, h);
    } else if (entry.paths.length > 1) {
      ctx.drawImage(image, px, py, w, h);
    } else {
      ctx.drawImage(image, (frame % Math.max(1, entry.frames)) * entry.w, 0, entry.w, entry.h, px, py, w, h);
    }
    ctx.restore();
    return true;
  }

  drawRect(ctx: CanvasRenderingContext2D, key: string, rect: { x: number; y: number; w: number; h: number }, options: DrawOptions = {}): boolean {
    const entry = SPRITES[key];
    if (!entry) return false;
    return this.draw(ctx, key, rect.x, rect.y, { ...options, w: rect.w, h: rect.h });
  }

  drawTiled(ctx: CanvasRenderingContext2D, key: string, rect: { x: number; y: number; w: number; h: number }, options: DrawOptions = {}): boolean {
    const entry = SPRITES[key];
    if (!entry) return false;
    const tileW = entry.w;
    const tileH = entry.h;
    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.x, rect.y, rect.w, rect.h);
    ctx.clip();
    for (let y = 0; y < rect.h; y += tileH) {
      for (let x = 0; x < rect.w; x += tileW) {
        this.draw(ctx, key, rect.x + x, rect.y + y, options);
      }
    }
    ctx.restore();
    return true;
  }
}
