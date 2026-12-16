import './styles.css';
import { Sfx } from './audio';
import { NetClient } from './net/client';
import { ERROR_TEXT, formatConnectionLabel, type Element, type TransportKind } from './net/protocol';
import { Renderer, type HudInfo } from './render/renderer';
import { INPUT_DOWN, INPUT_JUMP, INPUT_LEFT, INPUT_RIGHT, MAX_STEPS_PER_FRAME, SUBSTEP } from './sim/constants';
import { parseLevel } from './sim/level';
import { LEVELS } from './sim/levels';
import { Sim, type SimEvent } from './sim/sim';
import { mountChatBar, type ChatBarHandle } from './ui/chatbar';
import { mountDanmaku, type DanmakuHandle } from './ui/danmaku';
import { enterLandscape } from './ui/orientation';
import { mountTouch, prefersTouch, type PadId, type TouchControls } from './ui/touch';
import {
  bestFor,
  clearOverlay,
  renderHelp,
  renderLevels,
  renderMenu,
  renderMessage,
  renderOnline,
  renderPause,
  renderResult,
  starsFor,
  type Handlers,
  type Progress,
} from './ui/screens';

const PROGRESS_KEY = 'emberfrost.progress.v2';
const FIRE_KEYS = { left: 'KeyA', right: 'KeyD', jump: 'KeyW', down: 'KeyS' } as const;
const WATER_KEYS = { left: 'ArrowLeft', right: 'ArrowRight', jump: 'ArrowUp', down: 'ArrowDown' } as const;

type Scene = 'menu' | 'levels' | 'online' | 'help' | 'game' | 'paused' | 'result';
type Mode = 'local' | 'host' | 'guest' | 'spectate';

const canvas = document.getElementById('game') as HTMLCanvasElement;
const overlay = document.getElementById('overlay') as HTMLElement;
const stage = (document.getElementById('stage') ?? document.body) as HTMLElement;
const renderer = new Renderer(canvas);
const sfx = new Sfx();

function loadProgress(): Progress {
  try {
    const raw = localStorage.getItem(PROGRESS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Progress;
      if (parsed && typeof parsed === 'object' && parsed.best) return parsed;
    }
  } catch {
    return { best: {} };
  }
  return { best: {} };
}

class App {
  scene: Scene = 'menu';
  mode: Mode = 'local';
  localElement: Element = 'fire';
  sim: Sim | null = null;
  levelIndex = 0;
  net: NetClient | null = null;
  roomCode: string | null = null;
  waiting = false;
  onlineStatus = '';
  onlineError: string | null = null;
  remoteInput = 0;
  remotePeerJoined = false;
  progress: Progress = loadProgress();
  hintTimer = 0;
  touch: TouchControls | null = null;
  danmaku: DanmakuHandle | null = null;
  chatBar: ChatBarHandle | null = null;
  private wakeLock: { release: () => Promise<void> } | null = null;
  touchEnabled = prefersTouch();
  private touchKey = '';
  private handlers: Handlers;
  private keys = new Set<string>();
  private accumulator = 0;
  private lastFrame = 0;
  private stateTimer = 0;
  private inputTimer = 0;
  private lastSentInput = -1;
  private completeTimer = 0;
  private resultShown = false;

  constructor() {
    this.handlers = this.buildHandlers();
    window.addEventListener('resize', () => renderer.resize());
    window.addEventListener('keydown', (event) => this.onKeyDown(event));
    window.addEventListener('keyup', (event) => this.keys.delete(event.code));
    window.addEventListener('blur', () => this.keys.clear());
    window.addEventListener(
      'touchstart',
      () => {
        this.touchEnabled = true;
        sfx.unlock();
      },
      { passive: true } as AddEventListenerOptions,
    );
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.keys.clear();
        this.wakeLock = null;
      } else if (this.scene === 'game') {
        void this.acquireWakeLock();
        this.net?.onVisibilityReturn();
      }
      this.accumulator = 0;
    });
    this.danmaku = mountDanmaku(stage);
    this.chatBar = mountChatBar(stage, (text) => {
      if (this.net?.connected) this.net.sendChat(text);
    });
    this.showMenu();
    void renderer.preloadArt();
    this.lastFrame = performance.now();
    requestAnimationFrame((now) => this.frame(now));
  }

  private buildHandlers(): Handlers {
    return {
      startLocal: () => {
        sfx.unlock();
        sfx.click();
        this.leaveNet();
        this.mode = 'local';
        this.loadLevel(this.levelIndex);
      },
      openLevels: () => {
        sfx.click();
        this.scene = 'levels';
        renderLevels(overlay, this.progress, this.handlers);
      },
      openOnline: () => {
        sfx.click();
        this.leaveNet();
        this.scene = 'online';
        this.roomCode = null;
        this.waiting = false;
        this.onlineError = null;
        this.onlineStatus = '';
        this.renderOnlineScreen();
      },
      openHelp: () => {
        sfx.click();
        this.scene = 'help';
        renderHelp(overlay, this.handlers);
      },
      backToMenu: () => {
        sfx.click();
        this.leaveNet();
        this.showMenu();
      },
      selectLevel: (index: number) => {
        sfx.click();
        this.loadLevel(index);
      },
      createRoom: () => this.createRoom(),
      startHostGame: () => {
        if (this.mode === 'host') this.beginHostGame();
      },
      joinRoom: (code: string) => this.joinRoom(code),
      leaveRoom: () => {
        sfx.click();
        this.leaveNet();
        this.scene = 'online';
        this.onlineStatus = '';
        this.onlineError = null;
        this.renderOnlineScreen();
      },
      resume: () => {
        sfx.click();
        this.scene = 'game';
        clearOverlay(overlay);
      },
      restart: () => this.restartLevel(),
      nextLevel: () => this.advanceLevel(Math.min(this.levelIndex + 1, LEVELS.length - 1)),
      retry: () => this.restartLevel(),
      setElement: (element: Element) => {
        this.localElement = element;
        this.renderOnlineScreen();
      },
      watchRoom: (code: string) => this.watchRoom(code),
      copy: (text: string) => {
        const clipboard = navigator.clipboard;
        if (clipboard) void clipboard.writeText(text).catch(() => undefined);
        this.onlineStatus = '已复制到剪贴板';
        this.renderOnlineScreen();
      },
    };
  }

  private async acquireWakeLock(): Promise<void> {
    const api = (navigator as unknown as { wakeLock?: { request: (type: string) => Promise<{ release: () => Promise<void> }> } }).wakeLock;
    if (!api || this.wakeLock) return;
    try {
      this.wakeLock = await api.request('screen');
    } catch {
      this.wakeLock = null;
    }
  }

  private async releaseWakeLock(): Promise<void> {
    const lock = this.wakeLock;
    this.wakeLock = null;
    if (!lock) return;
    try {
      await lock.release();
    } catch {
      /* the browser may already have dropped it */
    }
  }

  private showMenu(): void {
    this.scene = 'menu';
    void this.releaseWakeLock();
    this.touch?.setVisible(false);
    renderMenu(overlay, this.progress, this.handlers);
  }

  private sysMessage(title: string, body: string): void {
    renderMessage(overlay, title, body, () => {
      if (this.sim && this.mode !== 'local') this.showMenu();
      else if (this.sim) clearOverlay(overlay);
      else this.showMenu();
    });
  }

  private onKeyDown(event: KeyboardEvent): void {
    const target = event.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
    if (event.code.startsWith('Arrow') || event.code === 'Space') event.preventDefault();
    this.keys.add(event.code);
    if (event.repeat) return;
    if (event.code === 'Escape') {
      if (this.scene === 'game') {
        this.scene = 'paused';
        renderPause(overlay, this.handlers, this.mode !== 'local');
      } else if (this.scene === 'paused') {
        this.scene = 'game';
        clearOverlay(overlay);
      }
      return;
    }
    if (event.code === 'KeyR' && (this.scene === 'game' || this.scene === 'paused')) this.restartLevel();
  }

  private readInput(keys: { left: string; right: string; jump: string; down: string }): number {
    let input = 0;
    if (this.keys.has(keys.left)) input |= INPUT_LEFT;
    if (this.keys.has(keys.right)) input |= INPUT_RIGHT;
    if (this.keys.has(keys.jump)) input |= INPUT_JUMP;
    if (this.keys.has(keys.down)) input |= INPUT_DOWN;
    return input;
  }

  private inputs(): [number, number] {
    const touchFire = this.touch?.bits('fire') ?? 0;
    const touchWater = this.touch?.bits('water') ?? 0;
    if (this.mode === 'local' || this.mode === 'spectate') {
      return [this.readInput(FIRE_KEYS) | touchFire, this.readInput(WATER_KEYS) | touchWater];
    }
    const localKeys = this.readInput(FIRE_KEYS) | this.readInput(WATER_KEYS);
    const solo = this.touch?.bits(this.localElement) ?? 0;
    const out: [number, number] = [0, 0];
    const index = this.localElement === 'fire' ? 0 : 1;
    out[index] = localKeys | solo;
    out[index === 0 ? 1 : 0] = this.remoteInput;
    return out;
  }

  private localIndex(): 0 | 1 {
    return this.localElement === 'fire' ? 0 : 1;
  }

  private syncTouch(): void {
    if (this.scene !== 'game' || !this.touchEnabled) {
      this.touch?.setVisible(false);
      return;
    }
    if (this.mode === 'spectate') {
      this.touch?.setVisible(false);
      return;
    }
    const solo = this.mode !== 'local';
    const pads: PadId[] = solo ? [this.localElement] : ['fire', 'water'];
    const key = `${pads.join(',')}|${solo}`;
    if (!this.touch || this.touchKey !== key) {
      this.touch?.destroy();
      this.touch = mountTouch(pads, { fire: '火人', water: '水人' }, solo);
      this.touchKey = key;
    }
    this.touch.setVisible(true);
  }

  private syncChat(): void {
    const online = this.mode === 'host' || this.mode === 'guest' || this.mode === 'spectate';
    this.danmaku?.setVisible(this.scene === 'game' && online);
    this.chatBar?.setVisible(this.scene === 'game' && this.mode === 'spectate');
  }

  loadLevel(index: number): void {
    const clamped = Math.max(0, Math.min(index, LEVELS.length - 1));
    this.levelIndex = clamped;
    const level = parseLevel(LEVELS[clamped]);
    this.sim = new Sim(level);
    renderer.setLevel(level);
    this.hintTimer = 9;
    this.accumulator = 0;
    this.completeTimer = 0;
    this.resultShown = false;
    this.waiting = this.mode === 'host' && !this.remotePeerJoined;
    this.scene = 'game';
    this.touch?.reset();
    enterLandscape(stage);
    void this.acquireWakeLock();
    clearOverlay(overlay);
  }

  private restartLevel(): void {
    if (!this.sim) return;
    this.sim.reset();
    this.hintTimer = 4;
    this.accumulator = 0;
    this.completeTimer = 0;
    this.resultShown = false;
    if (this.mode === 'host') this.net?.sendRestart();
    if (this.scene === 'paused') {
      this.scene = 'game';
      clearOverlay(overlay);
    }
  }

  private advanceLevel(index: number): void {
    this.loadLevel(index);
    if (this.mode === 'host') this.net?.sendLevel(index + 1);
  }

  private frame(now: number): void {
    const dt = Math.min(0.1, Math.max(0, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    this.syncTouch();
    this.syncChat();
    if (this.sim) {
      if (this.scene === 'game' && this.mode !== 'spectate' && !this.netPaused()) this.stepSim(dt);
      this.render(dt);
      if (this.hintTimer > 0) this.hintTimer = Math.max(0, this.hintTimer - dt);
      this.checkComplete(dt);
    }
    requestAnimationFrame((next) => this.frame(next));
  }

  private netPaused(): boolean {
    return (this.mode === 'host' || this.mode === 'guest') && !this.remotePeerJoined;
  }

  private localOnlineInput(): number {
    return this.readInput(FIRE_KEYS) | this.readInput(WATER_KEYS) | (this.touch?.bits(this.localElement) ?? 0);
  }

  private stepSim(dt: number): void {
    const sim = this.sim;
    if (!sim) return;
    this.accumulator = Math.min(this.accumulator + dt, SUBSTEP * MAX_STEPS_PER_FRAME);
    let steps = 0;
    const outbound: SimEvent[] = [];
    while (this.accumulator >= SUBSTEP && steps < MAX_STEPS_PER_FRAME) {
      const inputs = this.inputs();
      sim.step(inputs);
      if (this.mode === 'host' && sim.events.length > 0) outbound.push(...sim.events);
      this.accumulator -= SUBSTEP;
      steps++;
      if (sim.status !== 'playing') break;
    }
    if (steps > 0) {
      this.playSounds(sim.events);
      renderer.consume(sim.events, [sim.playerRectAt(0), sim.playerRectAt(1)]);
      sim.events.length = 0;
    }
    if (this.mode === 'host') {
      this.stateTimer += dt;
      if (this.stateTimer >= 0.05) {
        this.stateTimer = 0;
        this.net?.sendState(sim.state(), this.localOnlineInput(), outbound);
      }
    } else if (this.mode === 'guest') {
      const input = this.localOnlineInput();
      this.inputTimer += dt;
      if (input !== this.lastSentInput || this.inputTimer >= 1 / 30) {
        this.inputTimer = 0;
        this.lastSentInput = input;
        this.net?.sendInput(input);
      }
    }
  }

  private playSounds(events: SimEvent[]): void {
    for (const event of events) {
      switch (event.type) {
        case 'jump':
          sfx.jump(event.index === 0 ? 'fire' : 'water');
          break;
        case 'land':
          sfx.land();
          break;
        case 'gem':
          sfx.gem();
          break;
        case 'lever':
          sfx.lever(event.on);
          break;
        case 'portal':
          sfx.portal();
          break;
        case 'enter':
          sfx.complete();
          break;
        case 'death':
          sfx.death();
          break;
        case 'complete':
          sfx.complete();
          break;
        default:
          break;
      }
    }
  }

  private render(dt: number): void {
    const sim = this.sim;
    if (!sim) return;
    const connected = this.mode === 'spectate' || this.mode === 'guest' || this.remotePeerJoined;
    const transport: TransportKind = this.net?.transport ?? 'relay';
    const rtt = this.net?.rtt ?? null;
    const label =
      this.mode === 'spectate'
        ? rtt !== null && Number.isFinite(rtt)
          ? `观战中 · 中继 ${Math.round(rtt)}ms`
          : '观战中 · 中继'
        : connected
          ? formatConnectionLabel(transport, rtt)
          : this.waiting
            ? '等待同伴'
            : '未连接';
    const hud: HudInfo = {
      hint: sim.level.hint,
      mode: this.mode === 'spectate' ? 'guest' : this.mode,
      connection: this.mode === 'local' ? '' : label,
      connectionState: this.mode === 'local' ? 'off' : connected ? 'on' : 'wait',
      transport: connected ? (this.mode === 'spectate' ? 'relay' : transport) : undefined,
      waiting: this.mode === 'host' && !this.remotePeerJoined,
      hintTimer: this.hintTimer,
      starTimes: sim.level.times,
    };
    renderer.draw(sim, hud, dt);
  }

  private checkComplete(dt: number): void {
    if (this.mode === 'spectate') return;
    const sim = this.sim;
    if (!sim || this.scene !== 'game' || this.resultShown) return;
    if (sim.status !== 'complete') {
      this.completeTimer = 0;
      return;
    }
    this.completeTimer += dt;
    if (this.completeTimer < 0.7) return;
    this.resultShown = true;
    this.showResult(sim);
  }

  private showResult(sim: Sim): void {
    const level = LEVELS[this.levelIndex];
    const stars = starsFor(sim.time, level.times);
    const previous = bestFor(this.progress, level.id);
    const isBest = !previous || sim.time < previous.time;
    const bestStars = Math.max(stars, previous?.stars ?? 0);
    if (isBest || stars > (previous?.stars ?? 0)) {
      this.progress.best[String(level.id)] = { time: isBest ? sim.time : previous?.time ?? sim.time, stars: bestStars };
      this.persist();
    }
    this.scene = 'result';
    renderResult(
      overlay,
      {
        level: level.id,
        name: level.name,
        time: sim.time,
        gems: sim.gemsCollected(),
        totalGems: level.gems?.length ?? 0,
        deaths: sim.deaths,
        stars: bestStars,
        best: isBest,
        hasNext: this.levelIndex < LEVELS.length - 1,
        host: this.mode !== 'guest',
      },
      this.handlers,
    );
  }

  private persist(): void {
    try {
      localStorage.setItem(PROGRESS_KEY, JSON.stringify(this.progress));
    } catch {
      /* storage can be unavailable */
    }
  }

  private renderOnlineScreen(): void {
    renderOnline(
      overlay,
      this.handlers,
      this.roomCode,
      this.onlineStatus,
      this.waiting,
      this.onlineError,
      this.localElement,
    );
  }

  private makeNet(): NetClient {
    const net = new NetClient({
      onRoom: (code, level, element) => {
        this.roomCode = code;
        this.localElement = element;
        this.net?.setResume('host', code, this.net.token);
        this.waiting = true;
        this.onlineStatus = '房间已创建，等朋友输入这个码';
        this.levelIndex = Math.max(0, level - 1);
        this.renderOnlineScreen();
      },
      onJoined: (code, level, hostElement, element) => {
        this.remotePeerJoined = true;
        this.mode = 'guest';
        this.roomCode = code;
        this.localElement = element;
        void hostElement;
        this.net?.setResume('guest', code, this.net.token);
        if (this.scene === 'game' && this.levelIndex === Math.max(0, level - 1)) return;
        this.loadLevel(Math.max(0, level - 1));
      },
      onWatching: (code, level) => {
        this.mode = 'spectate';
        this.roomCode = code;
        this.remotePeerJoined = true;
        this.loadLevel(Math.max(0, level - 1));
      },
      onResumed: (role, level, hostElement, element) => {
        this.remotePeerJoined = true;
        this.waiting = false;
        if (role === 'guest') this.localElement = element;
        else this.localElement = hostElement;
        this.net?.setResume(role, this.roomCode ?? '', this.net.token);
        if (this.scene !== 'game') this.loadLevel(Math.max(0, level - 1));
      },
      onPeerPaused: () => {
        if (this.mode === 'guest') {
          this.remotePeerJoined = false;
          this.onlineStatus = '房主暂时断开，正在等他回来…';
        }
      },
      onPeer: (joined) => {
        this.remotePeerJoined = joined;
        if (this.mode !== 'host') return;
        if (joined) {
          if (this.scene === 'game') this.waiting = false;
          else this.beginHostGame();
        }
        else {
          this.waiting = true;
          this.onlineStatus = '同伴离开了，等待重新加入';
          if (this.scene === 'online') this.renderOnlineScreen();
        }
      },
      onPeerLeft: () => {
        this.remotePeerJoined = false;
        this.waiting = true;
        this.onlineStatus = '同伴离开了房间';
        if (this.scene === 'game') this.sysMessage('同伴断线', '联机中断了。回到菜单可以重新建房，或者改用本地双人。');
        else if (this.scene === 'online') this.renderOnlineScreen();
      },
      onState: (state, hostInput) => {
        const sim = this.sim;
        if (!sim) return;
        this.remoteInput = hostInput;
        const index = this.localIndex();
        const predicted = this.mode === 'spectate' ? null : { ...sim.players[index] };
        sim.applyState(state);
        const me = sim.players[index];
        if (predicted && predicted.alive && me.alive) {
          const dx = predicted.x - me.x;
          const dy = predicted.y - me.y;
          if (Math.abs(dx) < 46 && Math.abs(dy) < 70) {
            me.x += dx * 0.55;
            me.y += dy * 0.55;
            me.vx = predicted.vx;
            me.vy = predicted.vy;
          }
        }
        this.remotePeerJoined = true;
        this.waiting = false;
        if (this.scene === 'online') {
          this.scene = 'game';
          clearOverlay(overlay);
        }
      },
      onChat: (text, color) => {
        this.danmaku?.push(text, color);
      },
      onInput: (input) => {
        this.remoteInput = input;
      },
      onRestart: () => {
        if ((this.mode === 'guest' || this.mode === 'spectate') && this.sim) {
          this.sim.reset();
          this.hintTimer = 4;
          this.completeTimer = 0;
          this.resultShown = false;
        }
      },
      onLevel: (level) => {
        if (this.mode === 'guest' || this.mode === 'spectate') this.loadLevel(level - 1);
      },
      onError: (code) => {
        this.onlineError = ERROR_TEXT[code] ?? `出错了：${code}`;
        this.onlineStatus = '';
        if (this.scene === 'online') this.renderOnlineScreen();
      },
      onClose: () => {
        if (this.mode === 'local') return;
        this.remotePeerJoined = false;
        this.onlineStatus = '与服务器断开连接，正在重连…';
        if (this.scene === 'online') this.renderOnlineScreen();
      },
    });
    this.net = net;
    return net;
  }

  private createRoom(): void {
    sfx.unlock();
    sfx.click();
    this.leaveNet();
    this.mode = 'host';
    this.onlineError = null;
    this.onlineStatus = '正在创建房间…';
    this.renderOnlineScreen();
    const net = this.makeNet();
    net
      .connect()
      .then(() => net.host(this.levelIndex + 1, this.localElement))
      .catch((error: Error) => {
        this.onlineError = error.message;
        this.onlineStatus = '';
        this.mode = 'local';
        this.renderOnlineScreen();
      });
  }

  private joinRoom(code: string): void {
    sfx.unlock();
    sfx.click();
    this.leaveNet();
    this.onlineError = null;
    this.onlineStatus = '正在加入房间…';
    this.renderOnlineScreen();
    const net = this.makeNet();
    net
      .connect()
      .then(() => net.join(code, this.levelIndex + 1))
      .catch((error: Error) => {
        this.onlineError = error.message;
        this.onlineStatus = '';
        this.renderOnlineScreen();
      });
  }

  private watchRoom(code: string): void {
    sfx.unlock();
    sfx.click();
    this.leaveNet();
    this.onlineError = null;
    this.onlineStatus = '正在接入观战…';
    this.renderOnlineScreen();
    const net = this.makeNet();
    net
      .connect()
      .then(() => net.watch(code))
      .catch((error: Error) => {
        this.onlineError = error.message;
        this.onlineStatus = '';
        this.renderOnlineScreen();
      });
  }

  private beginHostGame(): void {
    this.waiting = false;
    this.loadLevel(this.levelIndex);
  }

  private leaveNet(): void {
    this.touch?.reset();
    this.net?.close();
    this.net = null;
    this.roomCode = null;
    this.remotePeerJoined = false;
    this.waiting = false;
    this.remoteInput = 0;
    this.mode = 'local';
  }
}

const app = new App();
(window as unknown as { __ember?: unknown }).__ember = { app, LEVELS, renderer, mountTouch, stage };
