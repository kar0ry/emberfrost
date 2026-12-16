type Wave = OscillatorType;

export class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  enabled = true;

  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    this.ctx = new Ctor();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.35;
    this.master.connect(this.ctx.destination);
  }

  private tone(freq: number, duration: number, wave: Wave, gain: number, slideTo?: number, delay = 0): void {
    if (!this.enabled) return;
    this.unlock();
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;
    const start = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = wave;
    osc.frequency.setValueAtTime(freq, start);
    if (slideTo !== undefined) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), start + duration);
    env.gain.setValueAtTime(0.0001, start);
    env.gain.exponentialRampToValueAtTime(gain, start + Math.min(0.02, duration * 0.3));
    env.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(env);
    env.connect(master);
    osc.start(start);
    osc.stop(start + duration + 0.02);
  }

  private noise(duration: number, gain: number, delay = 0): void {
    if (!this.enabled) return;
    this.unlock();
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;
    const frames = Math.floor(ctx.sampleRate * duration);
    const buffer = ctx.createBuffer(1, frames, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < frames; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / frames) ** 2;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const env = ctx.createGain();
    env.gain.value = gain;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 1400;
    src.connect(filter);
    filter.connect(env);
    env.connect(master);
    src.start(ctx.currentTime + delay);
  }

  jump(element: 'fire' | 'water'): void {
    if (element === 'fire') this.tone(420, 0.16, 'triangle', 0.25, 720);
    else this.tone(520, 0.16, 'sine', 0.22, 860);
  }

  land(): void {
    this.noise(0.08, 0.12);
    this.tone(150, 0.07, 'sine', 0.12);
  }

  gem(): void {
    this.tone(880, 0.1, 'triangle', 0.2);
    this.tone(1320, 0.14, 'triangle', 0.16, undefined, 0.06);
  }

  lever(on: boolean): void {
    this.tone(on ? 300 : 240, 0.08, 'square', 0.16, on ? 420 : 180);
  }

  button(pressed: boolean): void {
    this.tone(pressed ? 520 : 400, 0.05, 'square', 0.08);
  }

  portal(): void {
    this.tone(300, 0.28, 'sine', 0.2, 900);
    this.tone(600, 0.22, 'triangle', 0.12, 1500, 0.04);
  }

  death(): void {
    this.noise(0.34, 0.28);
    this.tone(320, 0.4, 'sawtooth', 0.16, 60);
  }

  complete(): void {
    const notes = [523, 659, 784, 1046];
    notes.forEach((n, i) => this.tone(n, 0.22, 'triangle', 0.2, undefined, i * 0.11));
  }

  click(): void {
    this.tone(660, 0.05, 'square', 0.1);
  }

  denied(): void {
    this.tone(180, 0.12, 'square', 0.14, 120);
  }
}
