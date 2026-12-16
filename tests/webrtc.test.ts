import { createHmac } from 'node:crypto';
import { buildIceServers, isTurnConfigured } from '../server/src/ice';
import { NetClient } from '../src/net/client';
import { DEFAULT_PROD_RELAY_URL, formatConnectionLabel, socketUrl, type IceServerConfig } from '../src/net/protocol';
import type { RtcDataChannelLike, RtcPeerLike, RtcStatsEntryLike, RtcStatsReportLike } from '../src/net/rtc';
import type { SimState } from '../src/sim/sim';
import { check, suite } from './harness';

function wait(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function makeSnapshot(time = 10): SimState {
  return {
    players: [
      { x: 40, y: 80, vx: 0, vy: 0, flags: 3, anim: 0 },
      { x: 120, y: 80, vx: 0, vy: 0, flags: 3, anim: 0 },
    ],
    gems: 0,
    latched: 0,
    movers: [0],
    boxes: [],
    time,
    status: 'playing',
    deaths: 0,
    beams: [],
  };
}

class MockDataChannel implements RtcDataChannelLike {
  label: string;
  init: { ordered?: boolean; maxRetransmits?: number } | undefined;
  readyState = 'connecting';
  bufferedAmount = 0;
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  peerChannel: MockDataChannel | null = null;

  constructor(label: string, init?: { ordered?: boolean; maxRetransmits?: number }) {
    this.label = label;
    this.init = init;
  }

  openPair(): void {
    this.readyState = 'open';
    this.onopen?.();
  }

  send(data: string): void {
    if (this.readyState !== 'open') throw new Error('channel not open');
    const remote = this.peerChannel;
    if (remote && remote.readyState === 'open') {
      queueMicrotask(() => remote.onmessage?.({ data }));
    }
  }

  close(): void {
    if (this.readyState === 'closed') return;
    this.readyState = 'closed';
    this.onclose?.();
  }
}

interface MockScenario {
  mode: 'direct' | 'turn' | 'timeout' | 'restart_fail';
  iceConfigsSeen: IceServerConfig[][];
  channelInits: Array<{ label: string; ordered?: boolean; maxRetransmits?: number }>;
  peersCreated: MockPeerConnection[];
}

class MockPeerConnection implements RtcPeerLike {
  static scenario: MockScenario | null = null;
  static activePeers: MockPeerConnection[] = [];

  iceConnectionState = 'new';
  connectionState = 'new';
  localDescription: { type?: string; sdp?: string } | null = null;
  onicecandidate: ((event: { candidate: { candidate: string; sdpMid?: string | null; sdpMLineIndex?: number | null } | null }) => void) | null = null;
  ondatachannel: ((event: { channel: RtcDataChannelLike }) => void) | null = null;
  oniceconnectionstatechange: (() => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;

  localChannels: MockDataChannel[] = [];
  remotePeer: MockPeerConnection | null = null;
  offerCounter = 0;
  closed = false;
  statsMode: 'direct' | 'turn' = 'direct';

  constructor(config: { iceServers: IceServerConfig[] }) {
    MockPeerConnection.scenario?.iceConfigsSeen.push(config.iceServers);
    MockPeerConnection.scenario?.peersCreated.push(this);
    MockPeerConnection.activePeers.push(this);
    this.statsMode = MockPeerConnection.scenario?.mode === 'turn' ? 'turn' : 'direct';
  }

  createDataChannel(label: string, init?: { ordered?: boolean; maxRetransmits?: number }): RtcDataChannelLike {
    MockPeerConnection.scenario?.channelInits.push({ label, ...init });
    const dc = new MockDataChannel(label, init);
    this.localChannels.push(dc);
    return dc;
  }

  async createOffer(options?: { iceRestart?: boolean }): Promise<{ type: string; sdp?: string }> {
    this.offerCounter += 1;
    return { type: 'offer', sdp: `mock-offer-${this.offerCounter}-${options?.iceRestart ? 'restart' : 'init'}` };
  }

  async createAnswer(): Promise<{ type: string; sdp?: string }> {
    return { type: 'answer', sdp: 'mock-answer' };
  }

  async setLocalDescription(desc: { type: string; sdp?: string }): Promise<void> {
    this.localDescription = desc;
    const scenario = MockPeerConnection.scenario;
    if (scenario && scenario.mode === 'timeout') return;
    if (scenario && scenario.mode === 'restart_fail' && String(desc.sdp).includes('restart')) return;

    queueMicrotask(() => {
      if (this.closed) return;
      this.onicecandidate?.({
        candidate: {
          candidate: 'candidate:1 1 UDP 2122252543 192.168.1.10 50000 typ host',
          sdpMid: '0',
          sdpMLineIndex: 0,
        },
      });
    });
  }

  async setRemoteDescription(desc: { type: string; sdp?: string }): Promise<void> {
    if (desc.type === 'answer') {
      const pair = MockPeerConnection.activePeers.filter((p) => !p.closed && p !== this);
      const guest = pair[pair.length - 1];
      if (!guest) return;
      this.remotePeer = guest;
      guest.remotePeer = this;
      if (MockPeerConnection.scenario?.mode === 'timeout') return;
      if (MockPeerConnection.scenario?.mode === 'restart_fail') return;

      queueMicrotask(() => {
        if (this.closed || guest.closed) return;
        this.iceConnectionState = 'connected';
        this.connectionState = 'connected';
        guest.iceConnectionState = 'connected';
        guest.connectionState = 'connected';
        this.oniceconnectionstatechange?.();
        guest.oniceconnectionstatechange?.();

        for (const hostDc of this.localChannels) {
          if (hostDc.readyState === 'open') continue;
          const guestDc = new MockDataChannel(hostDc.label, hostDc.init);
          hostDc.peerChannel = guestDc;
          guestDc.peerChannel = hostDc;
          guest.ondatachannel?.({ channel: guestDc });
          hostDc.openPair();
          guestDc.openPair();
        }
      });
    }
  }

  async addIceCandidate(_candidate: { candidate: string }): Promise<void> {
    /* accepted */
  }

  async getStats(): Promise<RtcStatsReportLike> {
    const entries = new Map<string, RtcStatsEntryLike>();
    const isTurn = this.statsMode === 'turn';
    entries.set('local-cand', {
      type: 'local-candidate',
      candidateType: isTurn ? 'relay' : 'srflx',
    });
    entries.set('remote-cand', {
      type: 'remote-candidate',
      candidateType: isTurn ? 'relay' : 'host',
    });
    entries.set('pair-1', {
      type: 'candidate-pair',
      state: 'succeeded',
      nominated: true,
      selected: true,
      localCandidateId: 'local-cand',
      remoteCandidateId: 'remote-cand',
      currentRoundTripTime: isTurn ? 0.042 : 0.018,
    });
    entries.set('transport-1', {
      type: 'transport',
      selectedCandidatePairId: 'pair-1',
    });
    return {
      get: (id: string) => entries.get(id),
      forEach: (cb) => entries.forEach(cb),
    };
  }

  triggerDisconnect(): void {
    this.iceConnectionState = 'disconnected';
    this.oniceconnectionstatechange?.();
  }

  triggerFailed(): void {
    this.iceConnectionState = 'failed';
    this.connectionState = 'failed';
    this.oniceconnectionstatechange?.();
  }

  close(): void {
    this.closed = true;
    this.iceConnectionState = 'closed';
    this.connectionState = 'closed';
  }
}

class MockSocketHub {
  hostSocket: InMemoryWebSocket | null = null;
  guestSocket: InMemoryWebSocket | null = null;
  watcherSocket: InMemoryWebSocket | null = null;
  supportsRtc = true;
  iceServers: IceServerConfig[] = [
    { urls: ['stun:stun.cloudflare.com:3478'] },
    { urls: ['turn:114.116.226.176:3478?transport=udp'], username: '9999999999:ROOM', credential: 'sig' },
  ];
  hostElement: 'fire' | 'water' = 'fire';
  hostWsSent: Array<Record<string, unknown>> = [];
  guestWsSent: Array<Record<string, unknown>> = [];

  makeCtor(roleTag: 'host' | 'guest' | 'watcher'): typeof WebSocket {
    const hub = this;
    return class extends InMemoryWebSocket {
      constructor(url: string) {
        super(url, hub, roleTag);
      }
    } as unknown as typeof WebSocket;
  }

  route(sender: InMemoryWebSocket, raw: string): void {
    const msg = JSON.parse(raw) as Record<string, unknown>;
    if (sender.roleTag === 'host') this.hostWsSent.push(msg);
    if (sender.roleTag === 'guest') this.guestWsSent.push(msg);

    if (msg.t === 'ping') {
      sender.deliver({ t: 'pong', ts: msg.ts });
      return;
    }
    if (msg.t === 'host') {
      this.hostSocket = sender;
      this.hostElement = msg.element === 'water' ? 'water' : 'fire';
      sender.deliver({
        t: 'room',
        code: 'ABCD',
        token: 'host-tok',
        level: msg.level ?? 1,
        hostElement: this.hostElement,
        ...(this.supportsRtc ? { iceServers: this.iceServers } : {}),
      });
      return;
    }
    if (msg.t === 'join') {
      this.guestSocket = sender;
      sender.deliver({
        t: 'joined',
        code: 'ABCD',
        token: 'guest-tok',
        level: 1,
        hostElement: this.hostElement,
        element: this.hostElement === 'fire' ? 'water' : 'fire',
        ...(this.supportsRtc ? { iceServers: this.iceServers } : {}),
      });
      this.hostSocket?.deliver({ t: 'peer', joined: true });
      return;
    }
    if (msg.t === 'watch') {
      this.watcherSocket = sender;
      sender.deliver({ t: 'watching', code: 'ABCD', level: 1, hostElement: this.hostElement });
      this.hostSocket?.deliver({ t: 'watchers', count: 1 });
      return;
    }
    if (msg.t === 'resume') {
      if (msg.token === 'host-tok') {
        this.hostSocket = sender;
        sender.deliver({
          t: 'resumed',
          role: 'host',
          code: 'ABCD',
          level: 1,
          hostElement: this.hostElement,
          hasPeer: Boolean(this.guestSocket),
          watchers: this.watcherSocket ? 1 : 0,
          ...(this.supportsRtc ? { iceServers: this.iceServers } : {}),
        });
        this.guestSocket?.deliver({ t: 'peer', joined: true });
      }
      return;
    }
    if (msg.t === 'rtc') {
      const target = sender === this.hostSocket ? this.guestSocket : this.hostSocket;
      target?.deliver({ t: 'rtc', sig: msg.sig });
      return;
    }
    if (msg.t === 'iceReq') {
      sender.deliver({ t: 'ice', iceServers: this.iceServers });
      return;
    }
    if (msg.t === 'state') {
      if (!msg.watchersOnly) this.guestSocket?.deliver({ t: 'state', s: msg.s, i: msg.i, e: msg.e });
      this.watcherSocket?.deliver({ t: 'state', s: msg.s, i: msg.i, e: msg.e });
      return;
    }
    if (msg.t === 'input') {
      this.hostSocket?.deliver({ t: 'input', i: msg.i });
      return;
    }
    if (msg.t === 'restart' || msg.t === 'level') {
      if (!msg.watchersOnly) this.guestSocket?.deliver(msg);
      if (msg.t === 'level') this.watcherSocket?.deliver({ t: 'level', n: msg.n });
    }
  }

  onClosed(sock: InMemoryWebSocket): void {
    if (sock === this.hostSocket) {
      this.hostSocket = null;
      this.guestSocket?.deliver({ t: 'peerPaused' });
    } else if (sock === this.guestSocket) {
      this.guestSocket = null;
      this.hostSocket?.deliver({ t: 'peer', joined: false });
    }
  }
}

class InMemoryWebSocket {
  readyState = 0;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  private hub: MockSocketHub;
  roleTag: 'host' | 'guest' | 'watcher';

  constructor(_url: string, hub: MockSocketHub, roleTag: 'host' | 'guest' | 'watcher') {
    this.hub = hub;
    this.roleTag = roleTag;
    queueMicrotask(() => {
      this.readyState = 1;
      this.onopen?.();
    });
  }

  send(data: string): void {
    queueMicrotask(() => this.hub.route(this, data));
  }

  deliver(payload: unknown): void {
    const data = JSON.stringify(payload);
    queueMicrotask(() => {
      if (this.readyState === 1) this.onmessage?.({ data });
    });
  }

  close(): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.hub.onClosed(this);
    this.onclose?.();
  }
}

export async function runWebRtcTests(): Promise<void> {
  suite('webrtc');

  // 1. socketUrl() behavior across origins
  const origLocation = (globalThis as { location?: unknown }).location;
  const setLoc = (loc: { protocol: string; host: string; hostname?: string; search: string }) => {
    Object.defineProperty(globalThis, 'location', { value: loc, configurable: true, writable: true });
  };
  try {
    setLoc({ protocol: 'https:', host: 'game.karory.xyz', hostname: 'game.karory.xyz', search: '' });
    check('socketUrl uses wss://relay.karory.xyz/ws on game.karory.xyz', socketUrl() === DEFAULT_PROD_RELAY_URL, socketUrl());

    setLoc({ protocol: 'https:', host: 'abc.emberfrost.pages.dev', hostname: 'abc.emberfrost.pages.dev', search: '' });
    check('socketUrl uses production relay on Cloudflare Pages previews', socketUrl() === DEFAULT_PROD_RELAY_URL, socketUrl());

    setLoc({ protocol: 'https:', host: 'game.karory.xyz', hostname: 'game.karory.xyz', search: '?ws=wss://custom.example/ws' });
    check('socketUrl honors ?ws= override', socketUrl() === 'wss://custom.example/ws', socketUrl());

    setLoc({ protocol: 'http:', host: 'localhost:8787', search: '' });
    check('socketUrl keeps same-origin /ws for local development', socketUrl() === 'ws://localhost:8787/ws', socketUrl());
  } finally {
    Object.defineProperty(globalThis, 'location', { value: origLocation, configurable: true, writable: true });
  }

  // 2. server/src/ice.ts HMAC-SHA1 credential generation
  {
    const stunOnly = buildIceServers('ABCD-host', {}, 1_700_000_000);
    check('buildIceServers returns STUN-only when TURN_SECRET is absent', stunOnly.length === 1 && !stunOnly[0].username);
    check('isTurnConfigured is false without TURN_SECRET', !isTurnConfigured({ TURN_HOST: '114.116.226.176' }));

    const env = { TURN_HOST: '114.116.226.176', TURN_SECRET: 'super-secret', TURN_TTL_SEC: '1200' };
    check('isTurnConfigured is true when TURN_HOST and TURN_SECRET exist', isTurnConfigured(env));
    const withTurn = buildIceServers('ABCD-guest', env, 1_700_000_000);
    const turnEntry = withTurn.find((s) => Boolean(s.username));
    const expectedUser = '1700001200:ABCD-guest';
    const expectedCred = createHmac('sha1', 'super-secret').update(expectedUser).digest('base64');
    check(
      'buildIceServers computes coturn HMAC-SHA1 short-term credentials',
      Boolean(turnEntry && turnEntry.username === expectedUser && turnEntry.credential === expectedCred),
      JSON.stringify(turnEntry),
    );
    check(
      'buildIceServers emits both UDP and TCP TURN URLs',
      Array.isArray(turnEntry?.urls) &&
        turnEntry.urls.includes('turn:114.116.226.176:3478?transport=udp') &&
        turnEntry.urls.includes('turn:114.116.226.176:3478?transport=tcp'),
      JSON.stringify(turnEntry?.urls),
    );
  }

  // 3. Direct P2P DataChannel setup, dual-channel config, seq drop, and watcher isolation
  {
    MockPeerConnection.activePeers = [];
    const scenario: MockScenario = { mode: 'direct', iceConfigsSeen: [], channelInits: [], peersCreated: [] };
    MockPeerConnection.scenario = scenario;
    const hub = new MockSocketHub();

    const hostStates: string[] = [];
    const guestInputs: number[] = [];
    const guestStates: number[] = [];
    const watcherStates: number[] = [];
    let guestRestarted = false;
    let guestLevel = 0;

    const host = new NetClient(
      {
        onInput: (i) => guestInputs.push(i),
        onTransport: (t) => hostStates.push(t),
      },
      {
        webSocketCtor: hub.makeCtor('host'),
        peerConnectionCtor: MockPeerConnection,
        url: 'ws://mock/ws',
        rtcTimings: { connectTimeoutMs: 500, disconnectGraceMs: 40, restartTimeoutMs: 120, pingIntervalMs: 50 },
      },
    );
    const guest = new NetClient(
      {
        onState: (s) => guestStates.push(s.time),
        onRestart: () => {
          guestRestarted = true;
        },
        onLevel: (n) => {
          guestLevel = n;
        },
      },
      {
        webSocketCtor: hub.makeCtor('guest'),
        peerConnectionCtor: MockPeerConnection,
        url: 'ws://mock/ws',
        rtcTimings: { connectTimeoutMs: 500, disconnectGraceMs: 40, restartTimeoutMs: 120, pingIntervalMs: 50 },
      },
    );

    await host.connect();
    host.host(1, 'fire');
    await wait(20);
    await guest.connect();
    guest.join('ABCD', 1);
    await wait(80);

    const fastInit = scenario.channelInits.find((c) => c.label === 'fast');
    const ctrlInit = scenario.channelInits.find((c) => c.label === 'ctrl');
    check(
      'fast DataChannel uses unordered with maxRetransmits=0',
      fastInit?.ordered === false && fastInit?.maxRetransmits === 0,
      JSON.stringify(fastInit),
    );
    check('ctrl DataChannel uses ordered reliable mode', ctrlInit?.ordered === true, JSON.stringify(ctrlInit));
    check(
      'direct candidate pair sets transport to direct for both peers',
      host.transport === 'direct' && guest.transport === 'direct' && hostStates.includes('direct'),
      `host=${host.transport}, guest=${guest.transport}`,
    );
    check('DataChannel ping updates direct RTT', host.rtt !== null && host.rtt >= 0, String(host.rtt));
    check('HUD label formats direct connection with ms', formatConnectionLabel('direct', 18) === '直连 18ms');

    hub.hostWsSent = [];
    hub.guestWsSent = [];
    host.sendState(makeSnapshot(11), 2, []);
    guest.sendInput(9);
    host.sendRestart();
    host.sendLevel(4);
    await wait(30);

    check(
      'state/input/restart/level travel over DataChannel without WS state/input traffic when no watchers exist',
      guestStates.includes(11) &&
        guestInputs.includes(9) &&
        guestRestarted &&
        guestLevel === 4 &&
        hub.hostWsSent.filter((m) => m.t === 'state').length === 0 &&
        hub.guestWsSent.filter((m) => m.t === 'input').length === 0,
    );

    // Attach spectator: must NEVER create RTCPeerConnection, must still get snapshots via WS watchersOnly
    const beforePeerCount = scenario.peersCreated.length;
    const watcher = new NetClient(
      { onState: (s) => watcherStates.push(s.time) },
      { webSocketCtor: hub.makeCtor('watcher'), peerConnectionCtor: MockPeerConnection, url: 'ws://mock/ws' },
    );
    await watcher.connect();
    watcher.watch('ABCD');
    await wait(30);
    check('spectator never initializes WebRTC', scenario.peersCreated.length === beforePeerCount);

    hub.hostWsSent = [];
    const guestCountBefore = guestStates.length;
    host.sendState(makeSnapshot(25), 0, []);
    await wait(30);
    const wsStateSent = hub.hostWsSent.filter((m) => m.t === 'state');
    check(
      'host sends watchersOnly WS state for spectators without duplicating to guest',
      watcherStates.includes(25) &&
        guestStates.length === guestCountBefore + 1 &&
        wsStateSent.length === 1 &&
        wsStateSent[0].watchersOnly === true,
    );

    watcher.close();
    guest.close();
    host.close();
  }

  // 4. TURN candidate pair detection
  {
    MockPeerConnection.activePeers = [];
    MockPeerConnection.scenario = { mode: 'turn', iceConfigsSeen: [], channelInits: [], peersCreated: [] };
    const hub = new MockSocketHub();
    const host = new NetClient({}, { webSocketCtor: hub.makeCtor('host'), peerConnectionCtor: MockPeerConnection, url: 'ws://mock/ws' });
    const guest = new NetClient({}, { webSocketCtor: hub.makeCtor('guest'), peerConnectionCtor: MockPeerConnection, url: 'ws://mock/ws' });
    await host.connect();
    host.host(1, 'fire');
    await wait(20);
    await guest.connect();
    guest.join('ABCD', 1);
    await wait(60);
    check('relay candidate pair classifies transport as turn', host.transport === 'turn' && guest.transport === 'turn');
    check('HUD label formats TURN connection', formatConnectionLabel('turn', 42) === 'TURN转发 42ms');
    guest.close();
    host.close();
  }

  // 5. Connect timeout fallback to WS relay
  {
    MockPeerConnection.activePeers = [];
    MockPeerConnection.scenario = { mode: 'timeout', iceConfigsSeen: [], channelInits: [], peersCreated: [] };
    const hub = new MockSocketHub();
    const hostStates: number[] = [];
    const host = new NetClient(
      {},
      {
        webSocketCtor: hub.makeCtor('host'),
        peerConnectionCtor: MockPeerConnection,
        url: 'ws://mock/ws',
        rtcTimings: { connectTimeoutMs: 40 },
      },
    );
    const guest = new NetClient(
      { onState: (s) => hostStates.push(s.time) },
      {
        webSocketCtor: hub.makeCtor('guest'),
        peerConnectionCtor: MockPeerConnection,
        url: 'ws://mock/ws',
        rtcTimings: { connectTimeoutMs: 40 },
      },
    );
    await host.connect();
    host.host(1, 'fire');
    await wait(15);
    await guest.connect();
    guest.join('ABCD', 1);
    await wait(70);
    host.sendState(makeSnapshot(33), 0, []);
    await wait(25);
    check(
      'WebRTC connect timeout falls back cleanly to WS relay without dropping gameplay',
      host.transport === 'relay' && guest.transport === 'relay' && hostStates.includes(33),
    );
    check('HUD label formats WS relay fallback', formatConnectionLabel('relay', 205) === '中继 205ms');
    guest.close();
    host.close();
  }

  // 6. Missing RTCPeerConnection + legacy relay compatibility
  {
    const hub = new MockSocketHub();
    hub.supportsRtc = false;
    const host = new NetClient({}, { webSocketCtor: hub.makeCtor('host'), peerConnectionCtor: null, url: 'ws://mock/ws' });
    const guest = new NetClient({}, { webSocketCtor: hub.makeCtor('guest'), peerConnectionCtor: null, url: 'ws://mock/ws' });
    await host.connect();
    host.host(1, 'fire');
    await wait(15);
    await guest.connect();
    guest.join('ABCD', 1);
    await wait(30);
    check(
      'missing RTCPeerConnection and legacy relay stay on relay without sending rtc signals',
      host.transport === 'relay' && hub.hostWsSent.every((m) => m.t !== 'rtc'),
    );
    guest.close();
    host.close();
  }

  // 7. Mid-game disconnect -> ICE restart succeeds (switches to turn) -> second failure -> permanent relay
  {
    MockPeerConnection.activePeers = [];
    const scenario: MockScenario = { mode: 'direct', iceConfigsSeen: [], channelInits: [], peersCreated: [] };
    MockPeerConnection.scenario = scenario;
    const hub = new MockSocketHub();
    const guestStates: number[] = [];

    const host = new NetClient(
      {},
      {
        webSocketCtor: hub.makeCtor('host'),
        peerConnectionCtor: MockPeerConnection,
        url: 'ws://mock/ws',
        rtcTimings: { connectTimeoutMs: 300, disconnectGraceMs: 25, restartTimeoutMs: 120, statsPollMs: 500 },
      },
    );
    const guest = new NetClient(
      { onState: (s) => guestStates.push(s.time) },
      {
        webSocketCtor: hub.makeCtor('guest'),
        peerConnectionCtor: MockPeerConnection,
        url: 'ws://mock/ws',
        rtcTimings: { connectTimeoutMs: 300, disconnectGraceMs: 25, restartTimeoutMs: 120, statsPollMs: 500 },
      },
    );

    await host.connect();
    host.host(1, 'fire');
    await wait(15);
    await guest.connect();
    guest.join('ABCD', 1);
    await wait(50);

    // Trigger ICE disconnect and recover over TURN
    const hostPeer = scenario.peersCreated[0];
    hostPeer.statsMode = 'turn';
    hostPeer.triggerDisconnect();
    await wait(70);
    check('ICE restart recovers mid-game connection onto TURN', host.transport === 'turn', host.transport);

    // Second failure should fall back to WS relay cleanly without dropping states
    scenario.mode = 'restart_fail';
    hostPeer.triggerFailed();
    await wait(160);
    host.sendState(makeSnapshot(88), 0, []);
    await wait(25);
    check(
      'failed ICE restart falls back to WS relay while keeping game stream alive',
      host.transport === 'relay' && guestStates.includes(88),
    );
    guest.close();
    host.close();
  }

  // 8. Host character swap + WS disconnect + resume preserves element and renegotiates WebRTC
  {
    MockPeerConnection.activePeers = [];
    MockPeerConnection.scenario = { mode: 'direct', iceConfigsSeen: [], channelInits: [], peersCreated: [] };
    const hub = new MockSocketHub();
    let resumedRole = '';
    let resumedHostEl = '';
    let guestPaused = false;

    const host = new NetClient(
      {
        onResumed: (role, _lvl, hostEl) => {
          resumedRole = role;
          resumedHostEl = hostEl;
        },
      },
      {
        webSocketCtor: hub.makeCtor('host'),
        peerConnectionCtor: MockPeerConnection,
        url: 'ws://mock/ws',
        rtcTimings: { connectTimeoutMs: 300, disconnectGraceMs: 30, restartTimeoutMs: 100 },
      },
    );
    const guest = new NetClient(
      {
        onPeerPaused: () => {
          guestPaused = true;
        },
      },
      {
        webSocketCtor: hub.makeCtor('guest'),
        peerConnectionCtor: MockPeerConnection,
        url: 'ws://mock/ws',
        rtcTimings: { connectTimeoutMs: 300, disconnectGraceMs: 30, restartTimeoutMs: 100 },
      },
    );

    await host.connect();
    host.host(2, 'water');
    await wait(15);
    host.setResume('host', 'ABCD', host.token);
    await guest.connect();
    guest.join('ABCD', 1);
    await wait(50);

    // Simulate host WS drop -> guest pauses -> host resumes via WS
    hub.hostSocket?.close();
    await wait(30);
    check('guest tears down RTC on host pause', guestPaused && guest.transport === 'relay');
    await wait(700);
    check(
      'host resume preserves swapped element and re-establishes WebRTC',
      resumedRole === 'host' && resumedHostEl === 'water' && host.transport === 'direct' && guest.transport === 'direct',
      `role=${resumedRole}, el=${resumedHostEl}, host=${host.transport}, guest=${guest.transport}`,
    );

    guest.close();
    host.close();
  }
}
