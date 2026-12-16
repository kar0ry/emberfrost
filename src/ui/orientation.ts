export function coarsePointer(): boolean {
  try {
    return window.matchMedia?.('(pointer: coarse)').matches ?? false;
  } catch {
    return false;
  }
}

export function portrait(): boolean {
  try {
    return window.matchMedia?.('(orientation: portrait)').matches ?? false;
  } catch {
    return false;
  }
}

interface LockableScreen {
  orientation?: { lock?: (orientation: string) => Promise<void> };
}

export function lockLandscape(): Promise<boolean> {
  const api = (globalThis as unknown as { screen?: LockableScreen }).screen;
  const lock = api?.orientation?.lock;
  if (typeof lock !== 'function') return Promise.resolve(false);
  try {
    return Promise.resolve(lock('landscape')).then(
      () => true,
      () => false,
    );
  } catch {
    return Promise.resolve(false);
  }
}

export function enterLandscape(stage: HTMLElement | null): void {
  if (!coarsePointer()) return;
  const element = stage as (HTMLElement & { requestFullscreen?: () => Promise<void> }) | null;
  const fullscreen = element?.requestFullscreen;
  if (typeof fullscreen === 'function' && !document.fullscreenElement) {
    void Promise.resolve(fullscreen.call(element))
      .catch(() => undefined)
      .then(() => lockLandscape());
    return;
  }
  void lockLandscape();
}
