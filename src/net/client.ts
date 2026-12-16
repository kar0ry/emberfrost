import type { SimEvent, SimState } from '../sim/sim';
import {
  CHAT_MAX,
  socketUrl,
  type Element,
  type IceServerConfig,
  type ServerMessage,
  type TransportKind,
} from './protocol';
import { RtcLink, type RtcPeerConstructor, type RtcTimings } from './rtc';

export type NetRole = 'host' | 'guest';

export interface NetClientOptions {
  rtcTimings?: Partial<RtcTimings>;
  peerConnectionCtor?: RtcPeerConstructor | null;
  webSocketCtor?: typeof WebSocket;
  url?: string;
}

export interface NetHandlers {
  onOpen?: () => void;
  onRoom?: (code: string, level: number, element: Element) => void;
  onJoined?: (code: string, level: number, hostElement: Element, element: Element) => void;
  onWatching?: (code: string, level: number) => void;
  onResumed?: (role: 'host' | 'guest', level: number, hostElement: Element, element: Element) => void;
  onPeer?: (joined: boolean) => void;
  onPeerPaused?: () => void;
  onPeerLeft?: () => void;
  onState?: (state: SimState, hostInput: number, events: SimEvent[]) => void;
  onInput?: (input: number) => void;
  onChat?: (text: string, color: number) => void;
  onRestart?: () => void;
  onLevel?: (level: number) => void;
  onTransport?: (transport: TransportKind) => void;
  onError?: (code: string) => void;
  onClose?: () => void;
}

export class NetClient {
  private ws: WebSocket | null = null;
  private handlers: NetHandlers = {};
  private options: NetClientOptions;
  private queue: string[] = [];
  role: NetRole | null = null;
  code: string | null = null;
  connected = false;
  private resume: { role: NetRole; code: string; token: string } | null = null;
  token: string | null = null;
  private wsRtt: number | null = null;
  private rtcRtt: number | null = null;
  transport: TransportKind = 'relay';
  watching = false;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempts = 0;
  private closedByUser = false;

  private rtc: RtcLink | null = null;
  private serverSupportsRtc = false;
  private iceServers: IceServerConfig[] = [];
  private watcherCount = 0;
  private txStateSeq = 0;
  private rxStateSeq = 0;
  private txInputSeq = 0;
  private rxInputSeq = 0;

  constructor(handlers: NetHandlers, options: NetClientOptions = {}) {
    this.handlers = handlers;
    this.options = options;
  }

  get rtt(): number | null {
    return this.transport === 'relay' ? this.wsRtt : (this.rtcRtt ?? this.wsRtt);
  }

  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      let settled = false;
      let ws: WebSocket;
      const WsCtor = this.options.webSocketCtor ?? WebSocket;
      try {
        ws = new WsCtor(this.options.url ?? socketUrl());
      } catch {
        reject(new Error('无法建立连接'));
        return;
      }
      this.ws = ws;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          try {
            ws.close();
          } catch {
            /* ignore */
          }
          reject(new Error('连接超时，检查服务器是否在线'));
        }
      }, 8000);

      ws.onopen = () => {
        settled = true;
        clearTimeout(timer);
        this.connected = true;
        for (const message of this.queue) ws.send(message);
        this.queue = [];
        this.handlers.onOpen?.();
        this.startPing();
        resolve();
      };
      ws.onerror = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(new Error('连接失败'));
        }
      };
      ws.onclose = () => {
        this.connected = false;
        this.ws = null;
        this.teardownRtc();
        this.handlers.onClose?.();
        this.scheduleReconnect();
      };
      ws.onmessage = (event) => {
        this.dispatch(event.data as string);
      };
    });
  }

  setResume(role: NetRole, code: string, token: string | null): void {
    if (!token) return;
    this.resume = { role, code, token };
    this.reconnectAttempts = 0;
  }

  private startPing(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    const tick = () => {
      if (this.ws && this.ws.readyState === 1) this.send({ t: 'ping', ts: Date.now() });
    };
    this.pingTimer = setInterval(tick, 3000);
    tick();
  }

  private scheduleReconnect(): void {
    if (this.closedByUser || !this.resume) return;
    if (this.reconnectAttempts >= 5) return;
    const delay = Math.min(8000, 600 * 2 ** this.reconnectAttempts);
    this.reconnectAttempts += 1;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      const config = this.resume;
      if (!config || this.closedByUser) return;
      this.connect()
        .then(() => this.send({ t: 'resume', code: config.code, token: config.token, rtc: true }))
        .catch(() => this.scheduleReconnect());
    }, delay);
  }

  private dispatch(raw: string): void {
    let msg: ServerMessage;
    try {
      msg = JSON.parse(raw) as ServerMessage;
    } catch {
      return;
    }
    switch (msg.t) {
      case 'room':
        this.role = 'host';
        this.code = msg.code;
        this.token = msg.token;
        this.watcherCount = 0;
        if (Array.isArray(msg.iceServers)) {
          this.serverSupportsRtc = true;
          this.iceServers = msg.iceServers;
        }
        this.handlers.onRoom?.(msg.code, msg.level, msg.hostElement);
        break;
      case 'joined':
        this.role = 'guest';
        this.code = msg.code;
        this.token = msg.token;
        this.reconnectAttempts = 0;
        this.resetSeqCounters();
        if (Array.isArray(msg.iceServers)) {
          this.serverSupportsRtc = true;
          this.iceServers = msg.iceServers;
        }
        this.handlers.onJoined?.(msg.code, msg.level, msg.hostElement, msg.element);
        if (this.serverSupportsRtc) this.prepareRtcForGuest();
        break;
      case 'watching':
        this.code = msg.code;
        this.watching = true;
        this.handlers.onWatching?.(msg.code, msg.level);
        break;
      case 'resumed':
        this.role = msg.role;
        this.code = msg.code;
        this.reconnectAttempts = 0;
        this.resetSeqCounters();
        if (typeof msg.watchers === 'number') this.watcherCount = msg.watchers;
        if (Array.isArray(msg.iceServers)) {
          this.serverSupportsRtc = true;
          this.iceServers = msg.iceServers;
        }
        this.teardownRtc();
        this.handlers.onResumed?.(msg.role, msg.level, msg.hostElement, msg.element ?? msg.hostElement);
        if (this.serverSupportsRtc) {
          if (msg.role === 'host' && msg.hasPeer) this.startRtcAsHost();
          else if (msg.role === 'guest') this.prepareRtcForGuest();
        }
        break;
      case 'peerPaused':
        this.teardownRtc();
        this.handlers.onPeerPaused?.();
        break;
      case 'pong':
        if (typeof msg.ts === 'number' && msg.ts > 0) this.wsRtt = Math.max(0, Date.now() - msg.ts);
        break;
      case 'peer':
        if (msg.joined) {
          this.resetSeqCounters();
          if (this.serverSupportsRtc) {
            if (this.role === 'host') this.startRtcAsHost();
            else if (this.role === 'guest') this.prepareRtcForGuest();
          }
        } else {
          this.teardownRtc();
        }
        this.handlers.onPeer?.(msg.joined);
        break;
      case 'peerLeft':
        this.teardownRtc();
        this.handlers.onPeerLeft?.();
        break;
      case 'watchers':
        this.watcherCount = Math.max(0, Number(msg.count) || 0);
        break;
      case 'ice':
        if (Array.isArray(msg.iceServers)) {
          this.iceServers = msg.iceServers;
          this.rtc?.updateIceServers(msg.iceServers);
        }
        break;
      case 'rtc':
        if (this.watching || !this.serverSupportsRtc) break;
        if (!this.rtc && this.role === 'guest') this.prepareRtcForGuest();
        this.rtc?.handleSignal(msg.sig);
        break;
      case 'state':
        this.handlers.onState?.(msg.s, msg.i, msg.e ?? []);
        break;
      case 'input':
        this.handlers.onInput?.(msg.i);
        break;
      case 'chat':
        this.handlers.onChat?.(String(msg.m ?? ''), Number(msg.c ?? 0) || 0);
        break;
      case 'restart':
        this.handlers.onRestart?.();
        break;
      case 'level':
        this.handlers.onLevel?.(msg.n);
        break;
      case 'error':
        this.handlers.onError?.(msg.code);
        break;
      default:
        break;
    }
  }

  private send(payload: unknown): void {
    const text = JSON.stringify(payload);
    if (this.ws && this.ws.readyState === 1) this.ws.send(text);
    else if (this.queue.length < 20) this.queue.push(text);
  }

  private resetSeqCounters(): void {
    this.txStateSeq = 0;
    this.rxStateSeq = 0;
    this.txInputSeq = 0;
    this.rxInputSeq = 0;
  }

  private createRtcLink(role: NetRole): RtcLink {
    this.teardownRtc();
    const link = new RtcLink(
      role,
      {
        sendSignal: (sig) => this.send({ t: 'rtc', sig }),
        requestIceServers: () => this.send({ t: 'iceReq' }),
        onMessage: (raw, channel) => this.handleRtcMessage(raw, channel),
        onTransportChange: (kind) => {
          this.transport = kind;
          if (kind === 'relay') this.rtcRtt = null;
          this.handlers.onTransport?.(kind);
        },
        onRtt: (rttMs) => {
          this.rtcRtt = rttMs;
        },
      },
      this.options.rtcTimings,
      this.options.peerConnectionCtor,
    );
    this.rtc = link;
    return link;
  }

  private startRtcAsHost(): void {
    if (this.watching || !this.serverSupportsRtc) return;
    const link = this.createRtcLink('host');
    link.startAsHost(this.iceServers);
  }

  private prepareRtcForGuest(): void {
    if (this.watching || !this.serverSupportsRtc) return;
    const link = this.createRtcLink('guest');
    link.prepareAsGuest(this.iceServers);
  }

  private teardownRtc(): void {
    if (this.rtc) {
      const link = this.rtc;
      this.rtc = null;
      link.destroy();
    }
    this.rtcRtt = null;
    if (this.transport !== 'relay') {
      this.transport = 'relay';
      this.handlers.onTransport?.('relay');
    }
  }

  private handleRtcMessage(raw: string, channel: 'fast' | 'ctrl'): void {
    let msg: ServerMessage;
    try {
      msg = JSON.parse(raw) as ServerMessage;
    } catch {
      return;
    }
    if (msg.t === 'state') {
      if (channel === 'fast' && typeof msg.seq === 'number') {
        if (msg.seq <= this.rxStateSeq) return;
        this.rxStateSeq = msg.seq;
      }
      this.handlers.onState?.(msg.s, msg.i, msg.e ?? []);
      return;
    }
    if (msg.t === 'input') {
      if (channel === 'fast' && typeof msg.seq === 'number') {
        if (msg.seq <= this.rxInputSeq) return;
        this.rxInputSeq = msg.seq;
      }
      this.handlers.onInput?.(msg.i);
      return;
    }
    if (msg.t === 'restart') {
      this.handlers.onRestart?.();
      return;
    }
    if (msg.t === 'level') {
      this.handlers.onLevel?.(msg.n);
    }
  }

  onVisibilityReturn(): void {
    this.rtc?.checkAfterResumeVisibility();
  }

  host(level: number, element: Element = 'fire'): void {
    this.send({ t: 'host', level, element, rtc: true });
  }

  watch(code: string): void {
    this.send({ t: 'watch', code });
  }

  join(code: string, level: number): void {
    this.send({ t: 'join', code, level, rtc: true });
  }

  sendInput(input: number): void {
    this.txInputSeq += 1;
    if (this.rtc?.fastOpen && this.rtc.sendFast(JSON.stringify({ t: 'input', i: input, seq: this.txInputSeq }))) {
      return;
    }
    this.send({ t: 'input', i: input });
  }

  sendState(state: SimState, hostInput: number, events: SimEvent[]): void {
    this.txStateSeq += 1;
    if (
      this.rtc?.fastOpen &&
      this.rtc.sendFast(JSON.stringify({ t: 'state', s: state, i: hostInput, e: events, seq: this.txStateSeq }))
    ) {
      if (this.watcherCount > 0) {
        this.send({ t: 'state', s: state, i: hostInput, e: events, watchersOnly: true });
      }
      return;
    }
    this.send({ t: 'state', s: state, i: hostInput, e: events });
  }

  sendChat(text: string): void {
    const body = text.trim().slice(0, CHAT_MAX);
    if (!body) return;
    this.send({ t: 'chat', m: body });
  }

  sendRestart(): void {
    if (this.rtc?.ctrlOpen && this.rtc.sendCtrl(JSON.stringify({ t: 'restart' }))) {
      return;
    }
    this.send({ t: 'restart' });
  }

  sendLevel(level: number): void {
    if (this.rtc?.ctrlOpen && this.rtc.sendCtrl(JSON.stringify({ t: 'level', n: level }))) {
      this.send({ t: 'level', n: level, watchersOnly: true });
      return;
    }
    this.send({ t: 'level', n: level });
  }

  close(): void {
    this.closedByUser = true;
    this.teardownRtc();
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    this.resume = null;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.send({ t: 'leave' });
        this.ws.close();
      } catch {
        /* ignore */
      }
    }
    this.ws = null;
    this.connected = false;
    this.role = null;
    this.code = null;
  }
}
