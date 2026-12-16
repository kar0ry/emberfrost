import type { SimEvent, SimState } from '../sim/sim';
import { socketUrl, type ServerMessage } from './protocol';

export type NetRole = 'host' | 'guest';

export interface NetHandlers {
  onOpen?: () => void;
  onRoom?: (code: string) => void;
  onJoined?: (code: string, level: number) => void;
  onPeer?: (joined: boolean) => void;
  onPeerLeft?: () => void;
  onState?: (state: SimState, hostInput: number, events: SimEvent[]) => void;
  onInput?: (input: number) => void;
  onRestart?: () => void;
  onLevel?: (level: number) => void;
  onError?: (code: string) => void;
  onClose?: () => void;
}

export class NetClient {
  private ws: WebSocket | null = null;
  private handlers: NetHandlers = {};
  private queue: string[] = [];
  role: NetRole | null = null;
  code: string | null = null;
  connected = false;

  constructor(handlers: NetHandlers) {
    this.handlers = handlers;
  }

  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      let settled = false;
      let ws: WebSocket;
      try {
        ws = new WebSocket(socketUrl());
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
        this.handlers.onClose?.();
      };
      ws.onmessage = (event) => {
        this.dispatch(event.data as string);
      };
    });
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
        this.handlers.onRoom?.(msg.code);
        break;
      case 'joined':
        this.role = 'guest';
        this.code = msg.code;
        this.handlers.onJoined?.(msg.code, msg.level);
        break;
      case 'peer':
        this.handlers.onPeer?.(msg.joined);
        break;
      case 'peerLeft':
        this.handlers.onPeerLeft?.();
        break;
      case 'state':
        this.handlers.onState?.(msg.s, msg.i, msg.e ?? []);
        break;
      case 'input':
        this.handlers.onInput?.(msg.i);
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
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(text);
    else if (this.queue.length < 20) this.queue.push(text);
  }

  host(level: number): void {
    this.send({ t: 'host', level });
  }

  join(code: string, level: number): void {
    this.send({ t: 'join', code, level });
  }

  sendInput(input: number): void {
    this.send({ t: 'input', i: input });
  }

  sendState(state: SimState, hostInput: number, events: SimEvent[]): void {
    this.send({ t: 'state', s: state, i: hostInput, e: events });
  }

  sendRestart(): void {
    this.send({ t: 'restart' });
  }

  sendLevel(level: number): void {
    this.send({ t: 'level', n: level });
  }

  close(): void {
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
