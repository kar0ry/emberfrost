import { installDom, domApi, stepFrames, findButtonByText, findByClass, CanvasStub } from './domstub';
import { INPUT_DOWN, INPUT_JUMP, INPUT_LEFT, INPUT_RIGHT } from '../src/sim/constants';
import { stickToBits } from '../src/ui/touch';

installDom();

await import('../src/main');

interface AppLike {
  scene: string;
  mode: string;
  levelIndex: number;
  sim: {
    players: Array<{ x: number; y: number; alive: boolean; atDoor: boolean; entered: boolean }>;
    doorOpen: number[];
    status: string;
    time: number;
    gemsCollected: () => number;
    reset: () => void;
  } | null;
  handlers: Record<string, (...args: unknown[]) => void>;
  progress: { best: Record<string, { time: number; stars: number }> };
  touchEnabled: boolean;
  remotePeerJoined: boolean;
  localElement: 'fire' | 'water';
  touch: {
    bits: (pad: 'fire' | 'water') => number;
    setStick: (pad: 'fire' | 'water', dx: number, dy: number) => void;
    setJump: (pad: 'fire' | 'water', down: boolean) => void;
  } | null;
}

import { check, suite } from './harness';

function app(): AppLike {
  const win = (globalThis as unknown as { window: { __ember?: { app: AppLike } } }).window;
  const handle = win.__ember;
  if (!handle) throw new Error('client did not expose the app handle');
  return handle.app;
}

export function runClientTests(): void {
  suite('client');
  const a = app();
  const overlay = domApi.overlay;

  check('boots into the menu', a.scene === 'menu', a.scene);
  check('menu renders the local co-op button', findButtonByText(overlay, '本地双人') !== null);
  check('menu offers online play', findButtonByText(overlay, '联机协作') !== null);

  let rendered = false;
  try {
    stepFrames(3);
    rendered = true;
  } catch (error) {
    rendered = false;
    check('renderer runs a frame', false, error instanceof Error ? error.message : String(error));
  }
  check('renderer runs a frame without throwing', rendered);

  findButtonByText(overlay, '本地双人')?.click();
  check('local mode starts the first level', a.scene === 'game' && a.mode === 'local', `${a.scene}/${a.mode}`);
  check('level one is loaded', a.sim !== null && a.levelIndex === 0, String(a.levelIndex));
  check('overlay is cleared while playing', overlay.children.length === 0, String(overlay.children.length));

  const fireStart = a.sim?.players[0].x ?? 0;
  domApi.fireWindow('keydown', { type: 'keydown', code: 'KeyD' });
  stepFrames(30);
  const fireEnd = a.sim?.players[0].x ?? 0;
  check('KeyD walks the fire player right', fireEnd > fireStart + 20, `${fireStart.toFixed(1)} -> ${fireEnd.toFixed(1)}`);
  domApi.fireWindow('keyup', { type: 'keyup', code: 'KeyD' });

  const waterStart = a.sim?.players[1].x ?? 0;
  domApi.fireWindow('keydown', { type: 'keydown', code: 'ArrowLeft' });
  stepFrames(30);
  const waterEnd = a.sim?.players[1].x ?? 0;
  check('ArrowLeft walks the water player left', waterEnd < waterStart - 20, `${waterStart.toFixed(1)} -> ${waterEnd.toFixed(1)}`);
  domApi.fireWindow('keyup', { type: 'keyup', code: 'ArrowLeft' });

  const groundY = a.sim?.players[0].y ?? 0;
  domApi.fireWindow('keydown', { type: 'keydown', code: 'KeyW' });
  stepFrames(8);
  const peakY = a.sim?.players[0].y ?? 0;
  check('KeyW jumps the fire player', peakY < groundY - 20, `${groundY.toFixed(1)} -> ${peakY.toFixed(1)}`);
  domApi.fireWindow('keyup', { type: 'keyup', code: 'KeyW' });
  stepFrames(60);

  const canvas = domApi.game.getContext() as CanvasStub;
  check('canvas receives draw calls', canvas.totalCalls() > 100, `calls=${canvas.totalCalls()}`);

  check('stick right maps to run right', stickToBits(1, 0) === INPUT_RIGHT, String(stickToBits(1, 0)));
  check(
    'stick up-left maps to left plus jump',
    stickToBits(-0.9, -0.9) === (INPUT_LEFT | INPUT_JUMP),
    String(stickToBits(-0.9, -0.9)),
  );
  check('stick dead zone ignores wobble', stickToBits(0.15, 0.2) === 0, String(stickToBits(0.15, 0.2)));
  check('stick down maps to entering a door', stickToBits(0, 0.75) === INPUT_DOWN, String(stickToBits(0, 0.75)));

  a.touchEnabled = true;
  stepFrames(2);
  check('touch pads mount while playing', a.touch !== null);
  const touchStartX = a.sim?.players[0].x ?? 0;
  a.touch?.setStick('fire', 1, 0);
  stepFrames(30);
  const touchEndX = a.sim?.players[0].x ?? 0;
  check('touch stick drives the fire player', touchEndX > touchStartX + 20, `${touchStartX.toFixed(1)} -> ${touchEndX.toFixed(1)}`);
  a.touch?.setStick('fire', 0, 0);
  const touchGroundY = a.sim?.players[0].y ?? 0;
  a.touch?.setJump('fire', true);
  stepFrames(6);
  const touchPeakY = a.sim?.players[0].y ?? 0;
  check('touch jump button jumps', touchPeakY < touchGroundY - 20, `${touchGroundY.toFixed(1)} -> ${touchPeakY.toFixed(1)}`);
  a.touch?.setJump('fire', false);
  stepFrames(40);

  a.mode = 'host';
  a.remotePeerJoined = true;
  stepFrames(2);
  check('host only gets its own pad', (a.touch?.bits('water') ?? 0) === 0);

  const hostStartX = a.sim?.players[0].x ?? 0;
  domApi.fireWindow('keydown', { type: 'keydown', code: 'ArrowRight' });
  stepFrames(30);
  const hostEndX = a.sim?.players[0].x ?? 0;
  check('online host can drive with arrows as well as wasd', hostEndX > hostStartX + 20, `${hostStartX.toFixed(1)} -> ${hostEndX.toFixed(1)}`);
  domApi.fireWindow('keyup', { type: 'keyup', code: 'ArrowRight' });

  a.mode = 'guest';
  a.localElement = 'water';
  stepFrames(2);
  const guestStartX = a.sim?.players[1].x ?? 0;
  domApi.fireWindow('keydown', { type: 'keydown', code: 'KeyD' });
  stepFrames(30);
  const guestEndX = a.sim?.players[1].x ?? 0;
  check('online guest can drive with wasd as well as arrows', guestEndX > guestStartX + 20, `${guestStartX.toFixed(1)} -> ${guestEndX.toFixed(1)}`);
  domApi.fireWindow('keyup', { type: 'keyup', code: 'KeyD' });

  a.mode = 'guest';
  a.remotePeerJoined = false;
  const frozenTime = a.sim?.time ?? 0;
  stepFrames(30);
  check('a disconnected guest stops simulating', (a.sim?.time ?? 0) === frozenTime, `${frozenTime} -> ${String(a.sim?.time)}`);
  a.mode = 'local';
  a.remotePeerJoined = true;
  stepFrames(2);

  domApi.fireWindow('keydown', { type: 'keydown', code: 'Escape' });
  check('escape opens the pause screen', a.scene === 'paused', a.scene);
  findButtonByText(overlay, '继续游戏')?.click();
  check('resume returns to the game', a.scene === 'game', a.scene);

  const beforeRestart = a.sim?.time ?? 0;
  domApi.fireWindow('keydown', { type: 'keydown', code: 'KeyR' });
  check('R restarts the level', (a.sim?.time ?? 99) <= beforeRestart, `${beforeRestart.toFixed(2)} -> ${String(a.sim?.time)}`);

  const sim = a.sim;
  if (sim) {
    sim.players[0].x = 28 * 40 + 28;
    sim.players[0].y = 16 * 40;
    sim.players[1].x = 2 * 40 + 28;
    sim.players[1].y = 16 * 40;
  }
  stepFrames(40);
  check('standing in the doorway opens the door', (sim?.doorOpen[0] ?? 0) >= 1, String(sim?.doorOpen[0]));
  check('standing in a door is not the same as finishing', sim?.status === 'playing', sim?.status);
  domApi.fireWindow('keydown', { type: 'keydown', code: 'KeyS' });
  stepFrames(4);
  check('the fire player enters on a down press', sim?.players[0].entered === true, String(sim?.players[0].entered));
  check('one player inside is not enough', sim?.status === 'playing', sim?.status);
  domApi.fireWindow('keydown', { type: 'keydown', code: 'ArrowDown' });
  stepFrames(4);
  check('both players inside completes the level', sim?.status === 'complete', sim?.status);
  stepFrames(60);
  check('result screen appears', a.scene === 'result', a.scene);
  check('result screen offers a retry', findButtonByText(overlay, '再来一次') !== null);
  check('progress is persisted', Object.keys(a.progress.best).length > 0, JSON.stringify(a.progress.best));

  findButtonByText(overlay, '下一关')?.click();
  check('next level advances', a.levelIndex === 1, String(a.levelIndex));

  domApi.fireWindow('keydown', { type: 'keydown', code: 'Escape' });
  findButtonByText(overlay, '返回菜单')?.click();
  check('back to menu works', a.scene === 'menu', a.scene);

  findButtonByText(overlay, '关卡选择')?.click();
  check('level select opens', a.scene === 'levels', a.scene);
  findButtonByText(overlay, '返回')?.click();
  check('level select returns to the menu', a.scene === 'menu', a.scene);

  findButtonByText(overlay, '操作说明')?.click();
  check('help opens', a.scene === 'help', a.scene);
  findButtonByText(overlay, '返回')?.click();

  findButtonByText(overlay, '联机协作')?.click();
  check('online screen opens', a.scene === 'online', a.scene);
  check('online screen offers room creation', findButtonByText(overlay, '创建房间') !== null);
  check('online screen accepts a room code', findButtonByText(overlay, '加入房间') !== null);
  findButtonByText(overlay, '返回')?.click();
  check('online screen returns to the menu', a.scene === 'menu', a.scene);

  for (let i = 0; i < 40; i++) stepFrames(5);
  check('idle frames stay stable', a.scene === 'menu', a.scene);
  const danmaku = findByClass(domApi.body, 'danmaku-layer');
  check('the danmaku layer mounts inside the stage', danmaku.length === 1, String(danmaku.length));
  check(
    'the danmaku layer stays hidden outside online play',
    danmaku.every((layer) => layer.className.includes('hidden') || layer.classList.contains('hidden')),
  );
  const chatBar = findByClass(domApi.body, 'chatbar');
  check('the spectator chat bar exists', chatBar.length === 1, String(chatBar.length));
  check(
    'the chat bar stays hidden off the spectator view',
    chatBar.every((bar) => bar.className.includes('hidden') || bar.classList.contains('hidden')),
  );
  const layers = findByClass(domApi.body, 'touch-layer');
  check('touch layer exists', layers.length > 0, String(layers.length));
  check('touch layer hides outside the game', layers.every((layer) => layer.classList.contains('hidden')));
}
