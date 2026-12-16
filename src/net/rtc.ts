import type { IceServerConfig, RtcCandidateInit, RtcSignalPayload, TransportKind } from './protocol';

export const DEFAULT_CLIENT_STUN: IceServerConfig[] = [
  { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] },
];

export interface RtcTimings {
  connectTimeoutMs: number;
  disconnectGraceMs: number;
  restartTimeoutMs: number;
  statsPollMs: number;
  pingIntervalMs: number;
}

export const DEFAULT_RTC_TIMINGS: RtcTimings = {
  connectTimeoutMs: 5000,
  disconnectGraceMs: 1500,
  restartTimeoutMs: 4000,
  statsPollMs: 2500,
  pingIntervalMs: 2000,
};

export interface RtcDataChannelLike {
  label: string;
  readyState: string;
  bufferedAmount?: number;
  onopen: (() => void) | null;
  onclose: (() => void) | null;
  onerror: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  send(data: string): void;
  close(): void;
}

export interface RtcStatsEntryLike {
  type: string;
  state?: string;
  nominated?: boolean;
  selected?: boolean;
  localCandidateId?: string;
  remoteCandidateId?: string;
  selectedCandidatePairId?: string;
  candidateType?: string;
  currentRoundTripTime?: number;
}

export interface RtcStatsReportLike {
  get?(id: string): RtcStatsEntryLike | undefined;
  forEach(cb: (value: RtcStatsEntryLike, key: string) => void): void;
}

export interface RtcPeerLike {
  iceConnectionState: string;
  connectionState?: string;
  localDescription?: { type?: string; sdp?: string } | null;
  onicecandidate: ((event: { candidate: RtcCandidateInit | null }) => void) | null;
  ondatachannel: ((event: { channel: RtcDataChannelLike }) => void) | null;
  oniceconnectionstatechange: (() => void) | null;
  onconnectionstatechange?: (() => void) | null;
  createDataChannel(label: string, init?: { ordered?: boolean; maxRetransmits?: number }): RtcDataChannelLike;
  createOffer(options?: { iceRestart?: boolean }): Promise<{ type: string; sdp?: string }>;
  createAnswer(): Promise<{ type: string; sdp?: string }>;
  setLocalDescription(desc: { type: string; sdp?: string }): Promise<void>;
  setRemoteDescription(desc: { type: string; sdp?: string }): Promise<void>;
  addIceCandidate(candidate: RtcCandidateInit): Promise<void>;
  getStats(): Promise<RtcStatsReportLike>;
  close(): void;
}

export type RtcPeerConstructor = new (config: { iceServers: IceServerConfig[] }) => RtcPeerLike;

export interface RtcLinkCallbacks {
  sendSignal: (sig: RtcSignalPayload) => void;
  requestIceServers?: () => void;
  onMessage: (raw: string, channel: 'fast' | 'ctrl') => void;
  onTransportChange: (kind: TransportKind) => void;
  onRtt?: (rttMs: number) => void;
}

const FAST_BUFFER_LIMIT = 64 * 1024;

function defaultPeerCtor(): RtcPeerConstructor | null {
  const ctor = (globalThis as { RTCPeerConnection?: RtcPeerConstructor }).RTCPeerConnection;
  return typeof ctor === 'function' ? ctor : null;
}

function normalizeIceServers(servers: IceServerConfig[]): IceServerConfig[] {
  return servers.length > 0 ? servers : DEFAULT_CLIENT_STUN;
}

function serializeCandidate(c: RtcCandidateInit): RtcCandidateInit {
  return {
    candidate: c.candidate,
    sdpMid: c.sdpMid ?? null,
    sdpMLineIndex: c.sdpMLineIndex ?? null,
    usernameFragment: c.usernameFragment ?? null,
  };
}

export class RtcLink {
  private readonly role: 'host' | 'guest';
  private readonly cb: RtcLinkCallbacks;
  private readonly timings: RtcTimings;
  private readonly ctor: RtcPeerConstructor | null;

  private iceServers: IceServerConfig[] = DEFAULT_CLIENT_STUN;
  private pc: RtcPeerLike | null = null;
  private fastDc: RtcDataChannelLike | null = null;
  private ctrlDc: RtcDataChannelLike | null = null;
  private gen = 0;
  private remoteDescSet = false;
  private pendingCandidates: RtcCandidateInit[] = [];
  private active = false;
  private restarting = false;
  private restartAttempted = false;
  private fallbackLocked = false;
  private destroyed = false;
  private currentTransport: TransportKind = 'relay';
  private hasDcPingRtt = false;

  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private disconnectGraceTimer: ReturnType<typeof setTimeout> | null = null;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private upgradeProbeTimer: ReturnType<typeof setTimeout> | null = null;
  private statsTimer: ReturnType<typeof setInterval> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    role: 'host' | 'guest',
    cb: RtcLinkCallbacks,
    timings: Partial<RtcTimings> = {},
    peerCtor?: RtcPeerConstructor | null,
  ) {
    this.role = role;
    this.cb = cb;
    this.timings = { ...DEFAULT_RTC_TIMINGS, ...timings };
    this.ctor = peerCtor === undefined ? defaultPeerCtor() : peerCtor;
  }

  get fastOpen(): boolean {
    return this.active && this.fastDc?.readyState === 'open';
  }

  get ctrlOpen(): boolean {
    return this.active && this.ctrlDc?.readyState === 'open';
  }

  get transport(): TransportKind {
    return this.currentTransport;
  }

  startAsHost(iceServers: IceServerConfig[]): void {
    if (this.destroyed || this.role !== 'host') return;
    this.iceServers = normalizeIceServers(iceServers);
    this.fallbackLocked = false;
    this.restartAttempted = false;
    this.restarting = false;
    if (!this.ctor) {
      this.emitTransport('relay');
      return;
    }
    this.startHostOffer(false);
  }

  prepareAsGuest(iceServers: IceServerConfig[]): void {
    if (this.destroyed || this.role !== 'guest') return;
    this.iceServers = normalizeIceServers(iceServers);
    this.fallbackLocked = false;
    this.restartAttempted = false;
    this.restarting = false;
    if (!this.ctor) {
      this.emitTransport('relay');
      return;
    }
    this.armConnectTimeout();
  }

  updateIceServers(iceServers: IceServerConfig[]): void {
    if (iceServers.length > 0) this.iceServers = iceServers;
  }

  handleSignal(sig: RtcSignalPayload): void {
    if (this.destroyed || this.fallbackLocked || !this.ctor) return;
    if (!sig || typeof sig.gen !== 'number') return;

    if (sig.kind === 'offer') {
      if (this.role !== 'guest' || typeof sig.sdp !== 'string') return;
      if (sig.gen < this.gen) return;
      void this.applyGuestOffer(sig.sdp, sig.gen);
      return;
    }

    if (sig.kind === 'answer') {
      if (this.role !== 'host' || typeof sig.sdp !== 'string') return;
      if (sig.gen !== this.gen || !this.pc) return;
      void this.applyHostAnswer(sig.sdp, sig.gen);
      return;
    }

    if (sig.kind === 'candidate') {
      if (sig.gen !== this.gen || !sig.candidate?.candidate) return;
      if (!this.pc || !this.remoteDescSet) {
        this.pendingCandidates.push(sig.candidate);
        return;
      }
      void this.pc.addIceCandidate(sig.candidate).catch(() => undefined);
      return;
    }

    if (sig.kind === 'restart') {
      if (this.role !== 'host') return;
      if (sig.gen !== this.gen) return;
      this.initiateIceRestart();
      return;
    }

    if (sig.kind === 'hangup') {
      this.fallbackToRelay(false);
    }
  }

  sendFast(text: string): boolean {
    if (!this.fastOpen || !this.fastDc) return false;
    if ((this.fastDc.bufferedAmount ?? 0) > FAST_BUFFER_LIMIT) return false;
    try {
      this.fastDc.send(text);
      return true;
    } catch {
      return false;
    }
  }

  sendCtrl(text: string): boolean {
    if (!this.ctrlOpen || !this.ctrlDc) return false;
    try {
      this.ctrlDc.send(text);
      return true;
    } catch {
      return false;
    }
  }

  checkAfterResumeVisibility(): void {
    if (this.destroyed || this.fallbackLocked || !this.pc) return;
    const state = this.pc.iceConnectionState;
    if (state === 'disconnected' || state === 'failed') {
      this.initiateIceRestart();
    }
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.clearAllTimers();
    this.closePeer();
    this.active = false;
    this.restarting = false;
    this.emitTransport('relay');
  }

  private startHostOffer(isRestart: boolean): void {
    if (this.destroyed || !this.ctor) return;
    this.clearTimer('connect');
    this.clearTimer('disconnect');
    this.closePeer();

    this.gen += 1;
    const myGen = this.gen;
    let pc: RtcPeerLike;
    try {
      pc = new this.ctor({ iceServers: this.iceServers });
      this.pc = pc;
      this.bindPeerEvents(pc, myGen);
      const fast = pc.createDataChannel('fast', { ordered: false, maxRetransmits: 0 });
      const ctrl = pc.createDataChannel('ctrl', { ordered: true });
      this.attachChannel('fast', fast, myGen);
      this.attachChannel('ctrl', ctrl, myGen);
    } catch {
      this.fallbackToRelay();
      return;
    }

    if (!isRestart) this.armConnectTimeout();

    void pc
      .createOffer()
      .then((offer) => {
        if (this.destroyed || this.gen !== myGen || this.pc !== pc) return;
        return pc.setLocalDescription(offer).then(() => {
          if (this.destroyed || this.gen !== myGen || this.pc !== pc) return;
          this.cb.sendSignal({ kind: 'offer', sdp: offer.sdp ?? pc.localDescription?.sdp ?? '', gen: myGen });
        });
      })
      .catch(() => {
        if (this.gen === myGen) this.fallbackToRelay();
      });
  }

  private async applyGuestOffer(sdp: string, offerGen: number): Promise<void> {
    if (this.destroyed || !this.ctor || this.fallbackLocked) return;
    const isSameGenRestart = this.pc !== null && offerGen === this.gen;

    let pc = this.pc;
    if (!isSameGenRestart) {
      this.closePeer();
      this.gen = offerGen;
      try {
        pc = new this.ctor({ iceServers: this.iceServers });
      } catch {
        this.fallbackToRelay();
        return;
      }
      this.pc = pc;
      this.bindPeerEvents(pc, offerGen);
      pc.ondatachannel = (event) => {
        if (this.destroyed || this.gen !== offerGen || this.pc !== pc) return;
        const ch = event.channel;
        if (ch.label === 'fast' || ch.label === 'ctrl') {
          this.attachChannel(ch.label, ch, offerGen);
        }
      };
      this.armConnectTimeout();
    } else {
      this.remoteDescSet = false;
    }

    if (!pc) return;
    try {
      await pc.setRemoteDescription({ type: 'offer', sdp });
      if (this.destroyed || this.gen !== offerGen || this.pc !== pc) return;
      this.remoteDescSet = true;
      await this.flushCandidates(pc, offerGen);
      const answer = await pc.createAnswer();
      if (this.destroyed || this.gen !== offerGen || this.pc !== pc) return;
      await pc.setLocalDescription(answer);
      if (this.destroyed || this.gen !== offerGen || this.pc !== pc) return;
      this.cb.sendSignal({
        kind: 'answer',
        sdp: answer.sdp ?? pc.localDescription?.sdp ?? '',
        gen: offerGen,
      });
    } catch {
      if (this.gen === offerGen) this.fallbackToRelay();
    }
  }

  private async applyHostAnswer(sdp: string, answerGen: number): Promise<void> {
    const pc = this.pc;
    if (!pc || this.destroyed || this.gen !== answerGen) return;
    try {
      await pc.setRemoteDescription({ type: 'answer', sdp });
      if (this.destroyed || this.gen !== answerGen || this.pc !== pc) return;
      this.remoteDescSet = true;
      await this.flushCandidates(pc, answerGen);
    } catch {
      if (this.gen === answerGen) this.fallbackToRelay();
    }
  }

  private async flushCandidates(pc: RtcPeerLike, targetGen: number): Promise<void> {
    const queued = this.pendingCandidates.splice(0, this.pendingCandidates.length);
    for (const c of queued) {
      if (this.destroyed || this.gen !== targetGen || this.pc !== pc) return;
      try {
        await pc.addIceCandidate(c);
      } catch {
        /* ignore late or duplicate candidate errors */
      }
    }
  }

  private bindPeerEvents(pc: RtcPeerLike, peerGen: number): void {
    pc.onicecandidate = (event) => {
      if (this.destroyed || this.gen !== peerGen || this.pc !== pc) return;
      if (!event.candidate || !event.candidate.candidate) return;
      this.cb.sendSignal({
        kind: 'candidate',
        candidate: serializeCandidate(event.candidate),
        gen: peerGen,
      });
    };

    const handleState = () => {
      if (this.destroyed || this.gen !== peerGen || this.pc !== pc || this.fallbackLocked) return;
      const iceState = pc.iceConnectionState;
      const connState = pc.connectionState;
      if (iceState === 'connected' || iceState === 'completed' || connState === 'connected') {
        this.clearTimer('disconnect');
        if (this.restarting && this.fastDc?.readyState === 'open' && this.ctrlDc?.readyState === 'open') {
          this.onBothChannelsReady(peerGen);
        } else if (this.active) {
          void this.probeTransport(peerGen);
        }
        return;
      }
      if (iceState === 'disconnected') {
        if ((this.active || this.restarting) && !this.disconnectGraceTimer) {
          this.disconnectGraceTimer = setTimeout(() => {
            this.disconnectGraceTimer = null;
            if (!this.destroyed && this.gen === peerGen && this.pc === pc && pc.iceConnectionState === 'disconnected') {
              this.initiateIceRestart();
            }
          }, this.timings.disconnectGraceMs);
        }
        return;
      }
      if (iceState === 'failed' || connState === 'failed') {
        this.clearTimer('disconnect');
        this.initiateIceRestart();
      }
    };

    pc.oniceconnectionstatechange = handleState;
    pc.onconnectionstatechange = handleState;
  }

  private attachChannel(kind: 'fast' | 'ctrl', ch: RtcDataChannelLike, peerGen: number): void {
    if (kind === 'fast') this.fastDc = ch;
    else this.ctrlDc = ch;

    ch.onopen = () => {
      if (this.destroyed || this.gen !== peerGen || this.fallbackLocked) return;
      if (this.fastDc?.readyState === 'open' && this.ctrlDc?.readyState === 'open') {
        this.onBothChannelsReady(peerGen);
      }
    };

    ch.onmessage = (event) => {
      if (this.destroyed || this.gen !== peerGen) return;
      if (typeof event.data !== 'string') return;
      if (kind === 'fast') {
        try {
          const parsed = JSON.parse(event.data) as { t?: string; ts?: number };
          if (parsed.t === 'ping' && typeof parsed.ts === 'number') {
            this.sendFast(JSON.stringify({ t: 'pong', ts: parsed.ts }));
            return;
          }
          if (parsed.t === 'pong' && typeof parsed.ts === 'number') {
            this.hasDcPingRtt = true;
            this.cb.onRtt?.(Math.max(0, Date.now() - parsed.ts));
            return;
          }
        } catch {
          /* forward non-json or unexpected payloads normally */
        }
      }
      this.cb.onMessage(event.data, kind);
    };

    ch.onclose = () => {
      if (this.destroyed || this.gen !== peerGen || this.fallbackLocked) return;
      if (this.active) {
        this.active = false;
        this.stopActivePolling();
        this.emitTransport('relay');
        this.initiateIceRestart();
      }
    };

    ch.onerror = () => {
      /* handled via onclose / ICE state transitions */
    };

    if (ch.readyState === 'open' && this.fastDc?.readyState === 'open' && this.ctrlDc?.readyState === 'open') {
      this.onBothChannelsReady(peerGen);
    }
  }

  private onBothChannelsReady(peerGen: number): void {
    if (this.destroyed || this.gen !== peerGen || this.fallbackLocked) return;
    this.clearTimer('connect');
    this.clearTimer('disconnect');
    this.clearTimer('restart');
    this.active = true;
    this.restarting = false;
    this.restartAttempted = false;
    this.hasDcPingRtt = false;
    this.startActivePolling(peerGen);
    void this.probeTransport(peerGen);
  }

  private startActivePolling(peerGen: number): void {
    this.stopActivePolling();
    this.upgradeProbeTimer = setTimeout(() => {
      this.upgradeProbeTimer = null;
      if (!this.destroyed && this.active && this.gen === peerGen) {
        void this.probeTransport(peerGen);
      }
    }, 450);

    this.statsTimer = setInterval(() => {
      if (!this.destroyed && this.active && this.gen === peerGen) {
        void this.probeTransport(peerGen);
      }
    }, this.timings.statsPollMs);

    const sendPing = () => {
      if (!this.destroyed && this.fastOpen && this.gen === peerGen) {
        this.sendFast(JSON.stringify({ t: 'ping', ts: Date.now() }));
      }
    };
    this.pingTimer = setInterval(sendPing, this.timings.pingIntervalMs);
    sendPing();
  }

  private stopActivePolling(): void {
    this.clearTimer('upgrade');
    if (this.statsTimer) {
      clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private async probeTransport(peerGen: number): Promise<void> {
    const pc = this.pc;
    if (!pc || this.destroyed || !this.active || this.gen !== peerGen) return;
    try {
      const report = await pc.getStats();
      if (this.destroyed || !this.active || this.gen !== peerGen || this.pc !== pc) return;
      const entries = new Map<string, RtcStatsEntryLike>();
      report.forEach((value, key) => entries.set(key, value));

      let selectedPair: RtcStatsEntryLike | undefined;
      for (const entry of entries.values()) {
        if (entry.type === 'transport' && entry.selectedCandidatePairId) {
          selectedPair = entries.get(entry.selectedCandidatePairId);
          if (selectedPair) break;
        }
      }
      if (!selectedPair) {
        for (const entry of entries.values()) {
          if (entry.type === 'candidate-pair' && entry.state === 'succeeded' && (entry.nominated || entry.selected)) {
            selectedPair = entry;
            break;
          }
        }
      }
      if (!selectedPair) {
        for (const entry of entries.values()) {
          if (entry.type === 'candidate-pair' && entry.state === 'succeeded') {
            selectedPair = entry;
            break;
          }
        }
      }

      if (selectedPair) {
        const local = selectedPair.localCandidateId ? entries.get(selectedPair.localCandidateId) : undefined;
        const remote = selectedPair.remoteCandidateId ? entries.get(selectedPair.remoteCandidateId) : undefined;
        const isRelay = local?.candidateType === 'relay' || remote?.candidateType === 'relay';
        this.emitTransport(isRelay ? 'turn' : 'direct');
        if (
          !this.hasDcPingRtt &&
          typeof selectedPair.currentRoundTripTime === 'number' &&
          selectedPair.currentRoundTripTime >= 0
        ) {
          this.cb.onRtt?.(Math.round(selectedPair.currentRoundTripTime * 1000));
        }
      } else {
        this.emitTransport('direct');
      }
    } catch {
      if (this.active && this.gen === peerGen) this.emitTransport('direct');
    }
  }

  private initiateIceRestart(): void {
    if (this.destroyed || this.fallbackLocked) return;
    if (this.restarting) return;
    if (this.restartAttempted) {
      this.fallbackToRelay();
      return;
    }

    this.restartAttempted = true;
    this.restarting = true;
    this.active = false;
    this.stopActivePolling();
    this.emitTransport('relay');
    this.cb.requestIceServers?.();

    this.clearTimer('restart');
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      if (!this.destroyed && !this.active) {
        this.fallbackToRelay();
      }
    }, this.timings.restartTimeoutMs);

    if (this.role === 'guest') {
      this.cb.sendSignal({ kind: 'restart', gen: this.gen });
      return;
    }

    const pc = this.pc;
    const channelsAlive = this.fastDc?.readyState === 'open' && this.ctrlDc?.readyState === 'open';
    if (pc && channelsAlive) {
      const myGen = this.gen;
      this.remoteDescSet = false;
      void pc
        .createOffer({ iceRestart: true })
        .then((offer) => {
          if (this.destroyed || this.gen !== myGen || this.pc !== pc) return;
          return pc.setLocalDescription(offer).then(() => {
            if (this.destroyed || this.gen !== myGen || this.pc !== pc) return;
            this.cb.sendSignal({ kind: 'offer', sdp: offer.sdp ?? pc.localDescription?.sdp ?? '', gen: myGen });
          });
        })
        .catch(() => {
          if (this.gen === myGen) this.fallbackToRelay();
        });
    } else {
      this.startHostOffer(true);
    }
  }

  private fallbackToRelay(notifyPeer = true): void {
    if (this.fallbackLocked && !this.pc) {
      this.emitTransport('relay');
      return;
    }
    const prevGen = this.gen;
    this.clearAllTimers();
    this.closePeer();
    this.active = false;
    this.restarting = false;
    this.fallbackLocked = true;
    this.emitTransport('relay');
    if (notifyPeer && !this.destroyed && prevGen > 0) {
      this.cb.sendSignal({ kind: 'hangup', gen: prevGen });
    }
  }

  private armConnectTimeout(): void {
    this.clearTimer('connect');
    this.connectTimer = setTimeout(() => {
      this.connectTimer = null;
      if (!this.destroyed && !this.active) {
        this.fallbackToRelay();
      }
    }, this.timings.connectTimeoutMs);
  }

  private emitTransport(kind: TransportKind): void {
    if (this.currentTransport === kind) return;
    this.currentTransport = kind;
    this.cb.onTransportChange(kind);
  }

  private clearTimer(which: 'connect' | 'disconnect' | 'restart' | 'upgrade'): void {
    if (which === 'connect' && this.connectTimer) {
      clearTimeout(this.connectTimer);
      this.connectTimer = null;
    } else if (which === 'disconnect' && this.disconnectGraceTimer) {
      clearTimeout(this.disconnectGraceTimer);
      this.disconnectGraceTimer = null;
    } else if (which === 'restart' && this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    } else if (which === 'upgrade' && this.upgradeProbeTimer) {
      clearTimeout(this.upgradeProbeTimer);
      this.upgradeProbeTimer = null;
    }
  }

  private clearAllTimers(): void {
    this.clearTimer('connect');
    this.clearTimer('disconnect');
    this.clearTimer('restart');
    this.stopActivePolling();
  }

  private closePeer(): void {
    this.remoteDescSet = false;
    this.pendingCandidates = [];
    for (const ch of [this.fastDc, this.ctrlDc]) {
      if (!ch) continue;
      ch.onopen = null;
      ch.onclose = null;
      ch.onerror = null;
      ch.onmessage = null;
      try {
        ch.close();
      } catch {
        /* ignore */
      }
    }
    this.fastDc = null;
    this.ctrlDc = null;
    if (this.pc) {
      this.pc.onicecandidate = null;
      this.pc.ondatachannel = null;
      this.pc.oniceconnectionstatechange = null;
      this.pc.onconnectionstatechange = null;
      try {
        this.pc.close();
      } catch {
        /* ignore */
      }
      this.pc = null;
    }
  }
}
