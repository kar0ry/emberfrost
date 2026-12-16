const LANE_COUNT = 4;
const LANE_HEIGHT = 30;
const LANE_TOP = 10;
const TRAVEL_MS = 10000;
const LANE_COOLDOWN_MS = 2200;
const MAX_ACTIVE = 24;
export const CHAT_MAX_LEN = 60;
export const CHAT_COLORS = 5;

export function sanitizeChat(text: unknown, maxLen = CHAT_MAX_LEN): string {
  if (typeof text !== 'string') return '';
  const flat = text.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!flat) return '';
  return flat.length > maxLen ? `${flat.slice(0, maxLen - 1)}\u2026` : flat;
}

export interface DanmakuHandle {
  root: HTMLDivElement;
  push: (text: unknown, color?: number) => boolean;
  setVisible: (visible: boolean) => void;
  count: () => number;
  clear: () => void;
  destroy: () => void;
}

interface Entry {
  el: HTMLDivElement;
  timer: ReturnType<typeof setTimeout>;
}

const LAYER_CLASS = 'danmaku-layer';

export function mountDanmaku(container: HTMLElement): DanmakuHandle {
  const layer = document.createElement('div');
  layer.className = `${LAYER_CLASS} hidden`;
  container.appendChild(layer);

  const active: Entry[] = [];
  const busyUntil: number[] = new Array<number>(LANE_COUNT).fill(0);

  const drop = (entry: Entry): void => {
    clearTimeout(entry.timer);
    entry.el.remove();
    const index = active.indexOf(entry);
    if (index >= 0) active.splice(index, 1);
  };

  const push = (text: unknown, color = 0): boolean => {
    const clean = sanitizeChat(text);
    if (!clean) return false;
    const now = Date.now();
    let lane = 0;
    for (let i = 1; i < LANE_COUNT; i++) {
      if (busyUntil[i] < busyUntil[lane]) lane = i;
    }
    busyUntil[lane] = now + LANE_COOLDOWN_MS;

    const el = document.createElement('div');
    el.className = `danmaku dm-c${Math.abs(Math.trunc(color)) % CHAT_COLORS}`;
    el.textContent = clean;
    el.style.top = `${LANE_TOP + lane * LANE_HEIGHT}px`;
    el.style.animationDuration = `${TRAVEL_MS}ms`;
    layer.appendChild(el);

    const entry: Entry = { el, timer: setTimeout(() => drop(entry), TRAVEL_MS + 240) };
    active.push(entry);
    while (active.length > MAX_ACTIVE) drop(active[0]);
    return true;
  };

  const clear = (): void => {
    for (const entry of [...active]) drop(entry);
    layer.replaceChildren();
  };

  const setVisible = (visible: boolean): void => {
    layer.className = visible ? LAYER_CLASS : `${LAYER_CLASS} hidden`;
  };

  return {
    root: layer,
    push,
    setVisible,
    count: () => active.length,
    clear,
    destroy: () => {
      clear();
      layer.remove();
    },
  };
}
