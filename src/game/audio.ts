import type { SoundName } from './types';

/** Efek suara sederhana dengan WebAudio (tanpa file aset). */
export class GameAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private volume = 1;
  private noiseBuffer: AudioBuffer | null = null;

  public setVolume(volume: number): void {
    this.volume = volume;
    if (this.master) this.master.gain.value = volume;
  }

  public resume(): void {
    if (!this.ctx) {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      try {
        this.ctx = new Ctor();
      } catch {
        return;
      }
      this.master = this.ctx.createGain();
      this.master.gain.value = this.volume;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  private getNoise(ctx: AudioContext): AudioBuffer {
    if (!this.noiseBuffer) {
      const length = Math.floor(ctx.sampleRate * 0.6);
      const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
      this.noiseBuffer = buffer;
    }
    return this.noiseBuffer;
  }

  private tone(
    ctx: AudioContext,
    type: OscillatorType,
    startFreq: number,
    endFreq: number,
    startOffset: number,
    duration: number,
    volume: number,
  ): void {
    const t0 = ctx.currentTime + startOffset;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(startFreq, t0);
    if (endFreq !== startFreq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t0 + duration);
    }
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(volume, t0 + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    osc.connect(gain).connect(this.master ?? ctx.destination);
    osc.start(t0);
    osc.stop(t0 + duration + 0.02);
  }

  private noise(
    ctx: AudioContext,
    startOffset: number,
    duration: number,
    volume: number,
    filterType: BiquadFilterType,
    frequency: number,
  ): void {
    const t0 = ctx.currentTime + startOffset;
    const source = ctx.createBufferSource();
    source.buffer = this.getNoise(ctx);
    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(frequency, t0);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    source.connect(filter).connect(gain).connect(this.master ?? ctx.destination);
    source.start(t0);
    source.stop(t0 + duration + 0.02);
  }

  public play(name: SoundName): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;

    switch (name) {
      case 'shoot':
        this.noise(ctx, 0, 0.14, 0.35, 'lowpass', 1400);
        this.tone(ctx, 'sine', 150, 55, 0, 0.13, 0.45);
        this.tone(ctx, 'square', 320, 90, 0, 0.06, 0.08);
        break;
      case 'empty':
        this.tone(ctx, 'square', 1200, 900, 0, 0.035, 0.06);
        this.noise(ctx, 0, 0.03, 0.05, 'highpass', 2500);
        break;
      case 'pickupAmmo':
        this.tone(ctx, 'triangle', 660, 660, 0, 0.08, 0.16);
        this.tone(ctx, 'triangle', 990, 990, 0.07, 0.1, 0.16);
        break;
      case 'pickupMap':
        this.noise(ctx, 0, 0.2, 0.12, 'bandpass', 1800);
        this.tone(ctx, 'triangle', 784, 784, 0.03, 0.1, 0.14);
        this.tone(ctx, 'triangle', 1175, 1175, 0.12, 0.22, 0.14);
        break;
      case 'pickupKey':
        this.tone(ctx, 'triangle', 880, 880, 0, 0.1, 0.16);
        this.tone(ctx, 'triangle', 1108, 1108, 0.08, 0.1, 0.16);
        this.tone(ctx, 'triangle', 1318, 1318, 0.16, 0.18, 0.16);
        break;
      case 'doorLocked':
        this.tone(ctx, 'sawtooth', 95, 70, 0, 0.18, 0.22);
        this.noise(ctx, 0, 0.1, 0.18, 'lowpass', 400);
        break;
      case 'doorOpen':
        this.tone(ctx, 'sawtooth', 160, 520, 0, 0.5, 0.16);
        this.noise(ctx, 0.05, 0.45, 0.12, 'bandpass', 700);
        break;
      case 'win':
        this.tone(ctx, 'sine', 523, 523, 0.35, 0.22, 0.2);
        this.tone(ctx, 'sine', 659, 659, 0.55, 0.22, 0.2);
        this.tone(ctx, 'sine', 784, 784, 0.75, 0.22, 0.2);
        this.tone(ctx, 'sine', 1046, 1046, 0.95, 0.45, 0.22);
        break;
      case 'lose':
        this.tone(ctx, 'sawtooth', 330, 220, 0, 0.35, 0.16);
        this.tone(ctx, 'sawtooth', 220, 110, 0.3, 0.5, 0.16);
        this.tone(ctx, 'sine', 110, 55, 0.6, 0.7, 0.24);
        this.noise(ctx, 0.6, 0.6, 0.12, 'lowpass', 300);
        break;
      case 'hit':
        this.noise(ctx, 0, 0.05, 0.16, 'bandpass', 2600);
        this.tone(ctx, 'triangle', 1100, 820, 0, 0.06, 0.14);
        break;
      case 'kill':
        this.tone(ctx, 'triangle', 240, 90, 0, 0.16, 0.24);
        this.noise(ctx, 0, 0.14, 0.2, 'lowpass', 600);
        break;
      case 'hurt':
        this.tone(ctx, 'sawtooth', 190, 85, 0, 0.26, 0.3);
        this.noise(ctx, 0, 0.18, 0.3, 'lowpass', 500);
        this.tone(ctx, 'sine', 70, 45, 0, 0.3, 0.34);
        break;
      case 'groan':
        this.tone(ctx, 'sawtooth', 118, 72, 0, 0.62, 0.12);
        this.tone(ctx, 'sawtooth', 104, 63, 0.08, 0.56, 0.09);
        this.noise(ctx, 0, 0.55, 0.08, 'lowpass', 420);
        break;
      case 'zombieAttack':
        this.noise(ctx, 0, 0.16, 0.24, 'bandpass', 520);
        this.tone(ctx, 'sawtooth', 210, 90, 0, 0.18, 0.18);
        break;
      case 'zombieDeath':
        this.tone(ctx, 'sawtooth', 165, 48, 0, 0.6, 0.18);
        this.noise(ctx, 0, 0.4, 0.16, 'lowpass', 480);
        break;
      case 'spit':
        this.noise(ctx, 0, 0.2, 0.16, 'bandpass', 950);
        this.tone(ctx, 'triangle', 460, 210, 0, 0.18, 0.12);
        break;
      case 'acidHit':
        this.noise(ctx, 0, 0.2, 0.2, 'highpass', 1400);
        this.tone(ctx, 'triangle', 320, 120, 0, 0.16, 0.13);
        break;
      case 'knife':
        this.noise(ctx, 0, 0.09, 0.16, 'highpass', 3000);
        this.tone(ctx, 'triangle', 1500, 700, 0, 0.06, 0.08);
        break;
    }
  }
}
