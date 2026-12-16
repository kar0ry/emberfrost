import { INPUT_DOWN, INPUT_JUMP, INPUT_LEFT, INPUT_RIGHT } from '../sim/constants';

export type PadId = 'fire' | 'water';

export function stickToBits(dx: number, dy: number): number {
  let bits = 0;
  if (dx <= -0.28) bits |= INPUT_LEFT;
  if (dx >= 0.28) bits |= INPUT_RIGHT;
  if (dy <= -0.42) bits |= INPUT_JUMP;
  if (dy >= 0.42) bits |= INPUT_DOWN;
  return bits;
}

export interface TouchControls {
  setVisible: (visible: boolean) => void;
  bits: (pad: PadId) => number;
  setStick: (pad: PadId, dx: number, dy: number) => void;
  setJump: (pad: PadId, down: boolean) => void;
  reset: () => void;
  destroy: () => void;
}

interface PadRuntime {
  container: HTMLDivElement;
  knob: HTMLDivElement;
  jumpButton: HTMLButtonElement;
  stick: number;
  jump: boolean;
  pointerId: number | null;
}

const STICK_RADIUS = 52;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  return node;
}

export function mountTouch(pads: PadId[], labels: Record<PadId, string>, solo = false): TouchControls {
  const layer = el('div', solo ? 'touch-layer touch-solo' : 'touch-layer');
  const runtimes = new Map<PadId, PadRuntime>();

  for (const pad of pads) {
    const container = el('div', `touch-pad touch-pad-${pad}`);
    const base = el('div', 'touch-stick');
    const knob = el('div', 'touch-knob');
    base.appendChild(knob);
    const jumpButton = el('button', 'touch-jump');
    jumpButton.type = 'button';
    jumpButton.textContent = '跳';
    const label = el('div', 'touch-label');
    label.textContent = labels[pad];
    container.appendChild(label);
    container.appendChild(base);
    container.appendChild(jumpButton);
    layer.appendChild(container);

    const runtime: PadRuntime = { container, knob, jumpButton, stick: 0, jump: false, pointerId: null };
    runtimes.set(pad, runtime);

    const moveStick = (clientX: number, clientY: number) => {
      const rect = base.getBoundingClientRect();
      const cx = rect.x + rect.width / 2;
      const cy = rect.y + rect.height / 2;
      let dx = (clientX - cx) / STICK_RADIUS;
      let dy = (clientY - cy) / STICK_RADIUS;
      const length = Math.hypot(dx, dy);
      if (length > 1) {
        dx /= length;
        dy /= length;
      }
      runtime.knob.style.transform = `translate(${(dx * STICK_RADIUS * 0.55).toFixed(1)}px, ${(dy * STICK_RADIUS * 0.55).toFixed(1)}px)`;
      runtime.stick = stickToBits(dx, dy);
      container.classList.add('active');
    };

    const releaseStick = () => {
      runtime.pointerId = null;
      runtime.stick = 0;
      runtime.knob.style.transform = 'translate(0px, 0px)';
      container.classList.remove('active');
    };

    base.addEventListener('pointerdown', (event: PointerEvent) => {
      event.preventDefault();
      runtime.pointerId = event.pointerId;
      moveStick(event.clientX, event.clientY);
    });
    base.addEventListener('pointermove', (event: PointerEvent) => {
      if (runtime.pointerId !== event.pointerId) return;
      event.preventDefault();
      moveStick(event.clientX, event.clientY);
    });
    const stop = (event: PointerEvent) => {
      if (runtime.pointerId !== null && runtime.pointerId !== event.pointerId) return;
      releaseStick();
    };
    base.addEventListener('pointerup', stop);
    base.addEventListener('pointercancel', stop);
    base.addEventListener('pointerleave', stop);

    jumpButton.addEventListener('pointerdown', (event: PointerEvent) => {
      event.preventDefault();
      event.stopPropagation();
      runtime.jump = true;
      jumpButton.classList.add('pressed');
    });
    const releaseJump = (event: PointerEvent) => {
      event.preventDefault();
      runtime.jump = false;
      jumpButton.classList.remove('pressed');
    };
    jumpButton.addEventListener('pointerup', releaseJump);
    jumpButton.addEventListener('pointercancel', releaseJump);
    jumpButton.addEventListener('pointerleave', releaseJump);
  }

  document.body.appendChild(layer);
  layer.classList.add('hidden');

  const resetAll = () => {
    for (const runtime of runtimes.values()) {
      runtime.stick = 0;
      runtime.jump = false;
      runtime.pointerId = null;
      runtime.knob.style.transform = 'translate(0px, 0px)';
      runtime.jumpButton.classList.remove('pressed');
      runtime.container.classList.remove('active');
    }
  };

  return {
    setVisible: (visible: boolean) => {
      if (visible) {
        layer.classList.remove('hidden');
      } else {
        layer.classList.add('hidden');
        resetAll();
      }
    },
    bits: (pad: PadId) => {
      const runtime = runtimes.get(pad);
      if (!runtime) return 0;
      return runtime.stick | (runtime.jump ? INPUT_JUMP : 0);
    },
    setStick: (pad: PadId, dx: number, dy: number) => {
      const runtime = runtimes.get(pad);
      if (runtime) runtime.stick = stickToBits(dx, dy);
    },
    setJump: (pad: PadId, down: boolean) => {
      const runtime = runtimes.get(pad);
      if (runtime) runtime.jump = down;
    },
    reset: resetAll,
    destroy: () => {
      layer.remove();
      runtimes.clear();
    },
  };
}

export function prefersTouch(): boolean {
  const search = typeof location !== 'undefined' ? location.search : '';
  const params = new URLSearchParams(search);
  if (params.get('touch') === '1') return true;
  if (params.get('touch') === '0') return false;
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    if (window.matchMedia('(pointer: coarse)').matches) return true;
  }
  if (typeof window === 'undefined') return false;
  return typeof navigator !== 'undefined' && (navigator.maxTouchPoints ?? 0) > 0 && 'ontouchstart' in window;
}
