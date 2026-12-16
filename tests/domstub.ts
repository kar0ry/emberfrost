interface StubEvent {
  type: string;
  code?: string;
  key?: string;
  repeat?: boolean;
  preventDefault?: () => void;
}

type Listener = (event: StubEvent) => void;

export class StubElement {
  tagName: string;
  className = '';
  private text = '';
  private html = '';
  children: StubElement[] = [];
  listeners: Record<string, Listener[]> = {};
  attributes: Record<string, string> = {};
  value = '';
  maxLength = 0;
  placeholder = '';
  autocapitalize = '';
  spellcheck = true;
  disabled = false;
  width = 1280;
  height = 720;
  type = '';
  style: Record<string, string> = {};
  private classes = new Set<string>();
  parent: StubElement | null = null;
  classList = {
    add: (name: string): void => {
      this.classes.add(name);
    },
    remove: (name: string): void => {
      this.classes.delete(name);
    },
    contains: (name: string): boolean => this.classes.has(name),
    toggle: (name: string): boolean => {
      if (this.classes.has(name)) {
        this.classes.delete(name);
        return false;
      }
      this.classes.add(name);
      return true;
    },
    toString: (): string => [...this.classes].join(' '),
  };

  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
  }

  get textContent(): string {
    return this.text;
  }

  set textContent(value: string) {
    this.text = value;
    this.children = [];
  }

  get innerHTML(): string {
    return this.html;
  }

  set innerHTML(value: string) {
    this.html = value;
  }

  appendChild(child: StubElement): StubElement {
    child.parent = this;
    this.children.push(child);
    return child;
  }

  replaceChildren(...nodes: StubElement[]): void {
    for (const child of this.children) child.parent = null;
    this.children = nodes;
    for (const child of nodes) child.parent = this;
    this.text = '';
  }

  remove(): void {
    if (!this.parent) return;
    this.parent.children = this.parent.children.filter((child) => child !== this);
    this.parent = null;
  }

  addEventListener(type: string, listener: Listener): void {
    (this.listeners[type] ??= []).push(listener);
  }

  removeEventListener(type: string, listener: Listener): void {
    this.listeners[type] = (this.listeners[type] ?? []).filter((l) => l !== listener);
  }

  dispatchEvent(event: StubEvent): boolean {
    const full = { preventDefault: () => undefined, ...event };
    for (const listener of this.listeners[event.type] ?? []) listener(full);
    return true;
  }

  click(): void {
    this.dispatchEvent({ type: 'click' });
  }

  getBoundingClientRect(): { x: number; y: number; width: number; height: number; top: number; left: number } {
    return { x: 0, y: 0, width: 1280, height: 720, top: 0, left: 0 };
  }

  private cachedCtx: CanvasStub | null = null;

  getContext(): CanvasStub {
    this.cachedCtx ??= new CanvasStub();
    return this.cachedCtx;
  }

  setAttribute(name: string, value: string): void {
    this.attributes[name] = value;
  }

  allText(): string {
    const parts = [this.text, this.html];
    for (const child of this.children) parts.push(child.allText());
    return parts.join(' ');
  }
}

export class CanvasStub {
  calls: Record<string, number> = {};
  fillStyle: unknown = '';
  strokeStyle: unknown = '';
  shadowColor = '';
  shadowBlur = 0;
  lineWidth = 1;
  lineCap = '';
  font = '';
  textAlign = '';
  textBaseline = '';
  globalAlpha = 1;
  globalCompositeOperation = '';

  private record(name: string): void {
    this.calls[name] = (this.calls[name] ?? 0) + 1;
  }

  save(): void {}
  restore(): void {}
  translate(): void {}
  scale(): void {}
  rotate(): void {}
  setTransform(): void {}
  clearRect(): void {
    this.record('clearRect');
  }
  fillRect(): void {
    this.record('fillRect');
  }
  strokeRect(): void {
    this.record('strokeRect');
  }
  beginPath(): void {
    this.record('beginPath');
  }
  closePath(): void {}
  moveTo(): void {}
  lineTo(): void {
    this.record('lineTo');
  }
  quadraticCurveTo(): void {}
  bezierCurveTo(): void {}
  arc(): void {
    this.record('arc');
  }
  ellipse(): void {
    this.record('ellipse');
  }
  fill(): void {
    this.record('fill');
  }
  stroke(): void {
    this.record('stroke');
  }
  fillText(): void {
    this.record('fillText');
  }
  measureText(text: string): { width: number } {
    return { width: text.length * 8 };
  }
  createLinearGradient(): { addColorStop: () => void } {
    this.record('createLinearGradient');
    return { addColorStop: () => undefined };
  }
  createRadialGradient(): { addColorStop: () => void } {
    this.record('createRadialGradient');
    return { addColorStop: () => undefined };
  }
  drawImage(): void {
    this.record('drawImage');
  }
  clip(): void {
    this.record('clip');
  }
  rect(): void {
    this.record('rect');
  }
  totalCalls(): number {
    return Object.values(this.calls).reduce((a, b) => a + b, 0);
  }
}

const registry = new Map<string, StubElement>();
const frames: Array<(now: number) => void> = [];
let frameTime = 0;

export function installImageStub(mode: 'ok' | 'fail' = 'ok'): void {
  class StubImage {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    width = 32;
    height = 40;
    private source = '';
    set src(value: string) {
      this.source = value;
      setTimeout(() => {
        if (mode === 'ok') this.onload?.();
        else this.onerror?.();
      }, 0);
    }
    get src(): string {
      return this.source;
    }
  }
  defineGlobal('Image', StubImage);
}

function defineGlobal(name: string, value: unknown): void {
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true, enumerable: true });
}

export function installDom(): void {
  const game = new StubElement('canvas');
  game.setAttribute('id', 'game');
  const overlay = new StubElement('div');
  overlay.setAttribute('id', 'overlay');
  const stage = new StubElement('div');
  stage.setAttribute('id', 'stage');
  registry.set('game', game);
  registry.set('overlay', overlay);
  registry.set('stage', stage);

  const body = new StubElement('body');
  const app = new StubElement('div');
  app.setAttribute('id', 'app');
  app.appendChild(stage);
  stage.appendChild(game);
  stage.appendChild(overlay);
  body.appendChild(app);

  const documentStub = {
    body,
    hidden: false,
    createElement: (tag: string) => new StubElement(tag),
    getElementById: (id: string) => registry.get(id) ?? null,
    querySelector: () => null,
    addEventListener: (type: string, listener: Listener) => {
      (docListeners[type] ??= []).push(listener);
    },
  };

  const docListeners: Record<string, Listener[]> = {};
  const winListeners: Record<string, Listener[]> = {};

  const storage = new Map<string, string>();

  const windowStub = {
    devicePixelRatio: 1,
    addEventListener: (type: string, listener: Listener) => {
      (winListeners[type] ??= []).push(listener);
    },
    removeEventListener: () => undefined,
    requestAnimationFrame: (cb: (now: number) => void) => {
      frames.push(cb);
      return frames.length;
    },
    cancelAnimationFrame: () => undefined,
    location: { protocol: 'http:', host: 'localhost:8080', search: '' },
    navigator: { clipboard: undefined },
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => void storage.set(key, value),
      removeItem: (key: string) => void storage.delete(key),
    },
  };

  defineGlobal('document', documentStub);
  defineGlobal('window', windowStub);
  defineGlobal('requestAnimationFrame', windowStub.requestAnimationFrame);
  defineGlobal('cancelAnimationFrame', windowStub.cancelAnimationFrame);
  defineGlobal('performance', { now: () => frameTime });
  defineGlobal('localStorage', windowStub.localStorage);
  defineGlobal('navigator', windowStub.navigator);
  defineGlobal('HTMLCanvasElement', StubElement);
  defineGlobal('location', windowStub.location);

  domApi.overlay = overlay;
  domApi.game = game;
  domApi.body = body;
  domApi.fireWindow = (type: string, event: StubEvent) => {
    const full = { preventDefault: () => undefined, ...event };
    for (const listener of winListeners[type] ?? []) listener(full);
  };
  domApi.fireDocument = (type: string) => {
    for (const listener of docListeners[type] ?? []) listener({ type });
  };
}

export const domApi: {
  overlay: StubElement;
  game: StubElement;
  body: StubElement;
  fireWindow: (type: string, event: StubEvent) => void;
  fireDocument: (type: string) => void;
} = {
  overlay: new StubElement('div'),
  game: new StubElement('canvas'),
  body: new StubElement('body'),
  fireWindow: () => undefined,
  fireDocument: () => undefined,
};

export function stepFrames(count: number, deltaMs = 16): void {
  for (let i = 0; i < count; i++) {
    const pending = frames.splice(0, frames.length);
    if (pending.length === 0) break;
    frameTime += deltaMs;
    for (const cb of pending) cb(frameTime);
  }
}

export function findByClass(root: StubElement, className: string): StubElement[] {
  const out: StubElement[] = [];
  const walk = (node: StubElement) => {
    if (node.classList.contains(className) || node.className.split(' ').includes(className)) out.push(node);
    node.children.forEach(walk);
  };
  walk(root);
  return out;
}

export function findButtons(root: StubElement): StubElement[] {
  const out: StubElement[] = [];
  const walk = (el: StubElement) => {
    if (el.tagName === 'BUTTON') out.push(el);
    el.children.forEach(walk);
  };
  walk(root);
  return out;
}

export function findButtonByText(root: StubElement, needle: string): StubElement | null {
  for (const button of findButtons(root)) {
    if (button.allText().includes(needle)) return button;
  }
  return null;
}
