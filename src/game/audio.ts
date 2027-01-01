import { hasLineOfSight } from './maze';
import type { SimState, SoundName } from './types';

/** Efek suara, langkah kaki, dan detak jantung prosedural dengan WebAudio (tanpa file aset). */
export class GameAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private volume = 1;
  private muted = false;
  private reduceEffects = false;
  private noiseBuffer: AudioBuffer | null = null;
  private active = new Set<AudioScheduledSourceNode>();
  private footstepTimer = 0;
  private heartbeatTimer = 0;
  private stepFlip = false;
  private out: AudioNode | null = null;
  private droneOn = false;
  private tension: GainNode | null = null;
  private dripTimer = 3;
  private cues = new WeakSet<object>();
  private cued = new Set<string>();
  private ghostCued = new WeakSet<object>();
  private vocalTimers = new Map<number, number>();

  public setVolume(volume: number): void {
    this.volume = volume;
    this.applyMasterGain();
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyMasterGain();
  }

  public setReduceEffects(reduce: boolean): void {
    this.reduceEffects = reduce;
  }

  private applyMasterGain(): void {
    if (this.master) this.master.gain.value = this.muted ? 0 : this.volume;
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
      this.master.gain.value = this.muted ? 0 : this.volume;
      this.master.connect(this.ctx.destination);
      // Gema ruang bawah tanah: impuls derau yang meluruh.
      const rate = this.ctx.sampleRate;
      const impulse = this.ctx.createBuffer(2, Math.floor(rate * 1.8), rate);
      for (let c = 0; c < 2; c++) {
        const d = impulse.getChannelData(c);
        for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 3);
      }
      const reverb = this.ctx.createConvolver();
      reverb.buffer = impulse;
      const wet = this.ctx.createGain();
      wet.gain.value = 0.25;
      this.master.connect(reverb).connect(wet).connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  /** Hentikan semua node aktif (dipakai saat newGame agar tidak ada bunyi sisa). */
  public stopAll(): void {
    for (const node of this.active) {
      try {
        node.stop();
      } catch {
        /* node mungkin belum mulai */
      }
      node.disconnect();
    }
    this.active.clear();
    this.droneOn = false;
    this.tension = null;
    this.vocalTimers.clear();
    this.cued.clear();
    this.footstepTimer = 0;
    this.heartbeatTimer = 0;
  }

  public dispose(): void {
    this.stopAll();
    if (this.ctx) {
      void this.ctx.close().catch(() => undefined);
      this.ctx = null;
      this.master = null;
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

  private track(node: AudioScheduledSourceNode): void {
    this.active.add(node);
    node.addEventListener('ended', () => {
      this.active.delete(node);
      node.disconnect();
    });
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
    osc.connect(gain).connect(this.out ?? this.master ?? ctx.destination);
    osc.start(t0);
    osc.stop(t0 + duration + 0.02);
    this.track(osc);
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
    source.connect(filter).connect(gain).connect(this.out ?? this.master ?? ctx.destination);
    source.start(t0);
    source.stop(t0 + duration + 0.02);
    this.track(source);
  }

  /** Stinger disonan singkat untuk momen bahaya. */
  private stinger(ctx: AudioContext): void {
    // Mode tenang: tanpa stinger kejutan.
    if (this.reduceEffects) return;
    const scale = this.reduceEffects ? 0.55 : 1;
    const t0 = ctx.currentTime;
    for (const [freq, detune] of [
      [220, 0],
      [233.1, 12],
      [349.2, -10],
    ] as const) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const filter = ctx.createBiquadFilter();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, t0);
      osc.detune.setValueAtTime(detune, t0);
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1400, t0);
      filter.frequency.exponentialRampToValueAtTime(300, t0 + 0.55);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(0.11 * scale, t0 + 0.08);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.6);
      osc.connect(filter).connect(gain).connect(this.master ?? ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.62);
      this.track(osc);
    }
  }

  private footstep(ctx: AudioContext, alternate: boolean): void {
    const scale = this.reduceEffects ? 0.75 : 1;
    const base = alternate ? 0.92 : 1.08;
    // "Tap" sepatu di batu: noise mid-band + thud rendah.
    this.noise(ctx, 0, 0.075, 0.17 * scale, 'bandpass', 850 * base);
    this.tone(ctx, 'sine', 190 * base, 85 * base, 0, 0.08, 0.15 * scale);
    this.tone(ctx, 'triangle', 320 * base, 150 * base, 0, 0.05, 0.05 * scale);
  }

  /** Detak jantung "lub-dub"; dipanggil saat HP pemain menurun. */
  private heartbeat(ctx: AudioContext): void {
    const scale = this.reduceEffects ? 0.7 : 1;
    this.tone(ctx, 'sine', 145, 62, 0, 0.14, 0.5 * scale);
    this.tone(ctx, 'triangle', 150, 70, 0, 0.1, 0.16 * scale);
    this.tone(ctx, 'sine', 125, 52, 0.16, 0.16, 0.38 * scale);
  }

  /** Suara khas tiap jenis zombie. */
  private voice(ctx: AudioContext, type: string): void {
    const p = 0.9 + Math.random() * 0.2;
    if (type === 'brute') {
      // Geraman berat dan napas basah.
      this.tone(ctx, 'sawtooth', 70 * p, 38 * p, 0, 1.2, 0.45);
      this.noise(ctx, 0.1, 0.9, 0.22, 'lowpass', 300);
    } else if (type === 'runner') {
      // Jeritan pendek beruntun.
      for (let i = 0; i < 3; i++) this.tone(ctx, 'sawtooth', 520 * p, 310 * p, i * 0.16, 0.12, 0.16);
    } else if (type === 'crawler') {
      // Klik dan desis seperti serangga.
      for (let i = 0; i < 7; i++) this.noise(ctx, i * 0.07, 0.025, 0.3, 'bandpass', 2400 * p);
      this.noise(ctx, 0.5, 0.4, 0.14, 'highpass', 4000);
    } else if (type === 'spitter') {
      // Rintihan perempuan dan gumaman basah.
      this.tone(ctx, 'sine', 620 * p, 430 * p, 0, 0.7, 0.2);
      this.tone(ctx, 'triangle', 650 * p, 380 * p, 0.55, 0.8, 0.14);
      this.noise(ctx, 1.1, 0.2, 0.14, 'bandpass', 800);
    } else {
      this.tone(ctx, 'sawtooth', 118 * p, 68 * p, 0, 0.8, 0.28);
      this.tone(ctx, 'sawtooth', 109 * p, 74 * p, 0.07, 0.7, 0.2);
      this.noise(ctx, 0, 0.55, 0.14, 'bandpass', 500 * p);
    }
  }

  /** Redam musik ketegangan saat jeda atau permainan selesai. */
  public calm(): void {
    if (this.ctx && this.tension) this.tension.gain.setTargetAtTime(0, this.ctx.currentTime, 0.2);
  }

  /** Dengung lorong, tetesan air, dan erangan 3D dari posisi zombie. */
  public updateWorld(dt: number, state: SimState): void {
    const ctx = this.ctx;
    if (!ctx || this.muted || ctx.state !== 'running' || !this.master) return;

    if (!this.droneOn) {
      this.droneOn = true;
      for (const freq of [55, 58.3]) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.value = freq;
        gain.gain.value = this.reduceEffects ? 0.02 : 0.05;
        osc.connect(gain).connect(this.master);
        osc.start();
        this.track(osc);
      }
    }

    if (!this.tension) {
      this.tension = ctx.createGain();
      this.tension.gain.value = 0;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 700;
      filter.connect(this.tension).connect(this.master);
      for (const freq of [110, 116.5, 164.8]) {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.value = freq;
        osc.connect(filter);
        osc.start();
        this.track(osc);
      }
    }
    // Makin dekat zombie yang mengejar, makin keras.
    let nearest = Infinity;
    for (const z of state.zombies) {
      if (z.alive && z.alert) nearest = Math.min(nearest, Math.hypot(z.x - state.playerX, z.z - state.playerZ));
    }
    const level = this.reduceEffects || state.ghost?.type === 'kunti' ? 0 : Math.max(0, 1 - nearest / 12) * 0.06;
    this.tension.gain.setTargetAtTime(level, ctx.currentTime, 0.8);

    this.dripTimer -= dt;
    if (this.dripTimer <= 0) {
      this.dripTimer = 2 + Math.random() * 6;
      const f = 900 + Math.random() * 700;
      this.tone(ctx, 'sine', f, f * 1.8, 0, 0.07, 0.05);
      this.tone(ctx, 'sine', f, f * 1.8, 0.19, 0.07, 0.015);
    }

    const l = ctx.listener;
    const fx = -Math.sin(state.playerYaw);
    const fz = -Math.cos(state.playerYaw);
    if (l.positionX) {
      l.positionX.value = state.playerX;
      l.positionZ.value = state.playerZ;
      l.forwardX.value = fx;
      l.forwardZ.value = fz;
    } else {
      l.setPosition(state.playerX, 0, state.playerZ);
      l.setOrientation(fx, 0, fz, 0, 1, 0);
    }

    state.ghostsOff = this.reduceEffects;
    const g = state.ghost;
    if (g && !this.reduceEffects) {
      if (g.type === 'kunti' && !this.ghostCued.has(g)) {
        // Desir angin; tawa menyusul setelah ia hilang.
        this.ghostCued.add(g);
        this.noise(ctx, 0, 0.4, 0.3, 'bandpass', 1200);
        for (let i = 0; i < 7; i++) this.tone(ctx, 'sine', 980 - i * 55, 760 - i * 55, 0.9 + i * 0.17, 0.13, 0.12 - i * 0.012);
      } else if (g.type === 'pocong' && g.alertAt && !this.ghostCued.has(g)) {
        // Pocong diam tanpa suara sampai menyadari pemain.
        this.ghostCued.add(g);
        this.tone(ctx, 'sine', 85, 35, 0.3, 0.3, 0.7);
        this.noise(ctx, 0.3, 0.35, 0.18, 'bandpass', 600);
      }
    }

    for (const f of state.flares) {
      if (this.cues.has(f)) continue;
      this.cues.add(f);
      this.noise(ctx, 0, 1.4, 0.45, 'highpass', 2500);
      this.tone(ctx, 'sawtooth', 200, 60, 0, 0.2, 0.4);
    }

    // Ledakan brute.
    for (const pool of state.acidPools) {
      if (this.cues.has(pool)) continue;
      this.cues.add(pool);
      this.noise(ctx, 0, 0.9, 0.8, 'lowpass', 600);
      this.tone(ctx, 'sine', 90, 28, 0, 0.8, 0.7);
      this.noise(ctx, 0.08, 0.6, 0.3, 'bandpass', 2600);
    }
    // Aba-aba serangan: brute membengkak, crawler mendesis, spitter menarik napas.
    for (const z of state.zombies) {
      const cue = z.swell ? 'swell' : z.leap ? 'leap' : z.windup && z.windup > 0 ? 'spit' : '';
      for (const name of ['swell', 'leap', 'spit']) if (name !== cue) this.cued.delete(z.id + name);
      if (!cue || !z.alive || this.cued.has(z.id + cue)) continue;
      this.cued.add(z.id + cue);
      if (cue === 'swell') {
        for (let i = 0; i < 7; i++) this.tone(ctx, 'sawtooth', 55 + i * 12, 80 + i * 16, i * (0.42 - i * 0.03), 0.2, 0.3);
      } else if (cue === 'leap') this.noise(ctx, 0, 0.45, 0.35, 'highpass', 3500);
      else this.noise(ctx, 0, 0.55, 0.3, 'bandpass', 900);
    }

    for (const z of state.zombies) {
      if (!z.alive) continue;
      const wait = (this.vocalTimers.get(z.id) ?? Math.random() * 3) - dt;
      if (wait > 0) {
        this.vocalTimers.set(z.id, wait);
        continue;
      }
      this.vocalTimers.set(z.id, (z.alert ? 2 : 5) + Math.random() * 3);
      const panner = ctx.createPanner();
      panner.panningModel = 'HRTF';
      panner.refDistance = 2;
      panner.rolloffFactor = 1.3;
      if (panner.positionX) {
        panner.positionX.value = z.x;
        panner.positionZ.value = z.z;
      } else {
        panner.setPosition(z.x, 0, z.z);
      }
      // Terhalang dinding = suara teredam.
      const muffle = ctx.createBiquadFilter();
      muffle.type = 'lowpass';
      const clear = hasLineOfSight(state.maze, z.x, z.z, state.playerX, state.playerZ);
      muffle.frequency.value = clear ? 3000 : 350;
      muffle.connect(panner).connect(this.master);
      this.out = muffle;
      this.voice(ctx, z.type);
      this.out = null;
      window.setTimeout(() => panner.disconnect(), 1500);
    }
  }

  /**
   * Dipanggil tiap frame dari main.ts. Mengatur langkah kaki saat bergerak
   * dan detak jantung yang makin cepat saat HP menurun.
   */
  public update(dt: number, moving: boolean, hpRatio: number): void {
    const ctx = this.ctx;
    if (!ctx || this.muted) return;
    if (ctx.state === 'suspended') {
      // Chrome bisa menangguhkan context setelah reload; coba lanjutkan lagi.
      void ctx.resume();
      return;
    }
    if (ctx.state !== 'running') return;

    if (moving) {
      this.footstepTimer -= dt;
      if (this.footstepTimer <= 0) {
        this.footstep(ctx, this.stepFlip);
        this.stepFlip = !this.stepFlip;
        this.footstepTimer = 0.42;
      }
    } else {
      this.footstepTimer = 0;
    }

    if (hpRatio < 0.6) {
      this.heartbeatTimer -= dt;
      if (this.heartbeatTimer <= 0) {
        this.heartbeat(ctx);
        const clamped = Math.max(0, hpRatio) / 0.6;
        this.heartbeatTimer = 0.22 + clamped * 0.85;
      }
    } else {
      this.heartbeatTimer = 0;
    }
  }

  public play(name: SoundName): void {
    const ctx = this.ctx;
    if (!ctx || this.muted) return;
    if (ctx.state === 'suspended') {
      void ctx.resume();
      return;
    }
    if (ctx.state !== 'running') return;

    switch (name) {
      case 'shoot':
        this.noise(ctx, 0, 0.35, 0.55, 'lowpass', 1100);
        this.tone(ctx, 'sine', 150, 55, 0, 0.13, 0.45);
        this.tone(ctx, 'square', 320, 90, 0, 0.06, 0.08);
        break;
      case 'reload':
        // Buka laras, masukkan 2 selongsong, tutup.
        this.noise(ctx, 0, 0.06, 0.2, 'bandpass', 1500);
        this.tone(ctx, 'square', 520, 300, 0.45, 0.05, 0.09);
        this.tone(ctx, 'square', 540, 310, 0.65, 0.05, 0.09);
        this.noise(ctx, 1.05, 0.09, 0.3, 'lowpass', 2200);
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
        this.stinger(ctx);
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
        this.stinger(ctx);
        break;
      case 'groan':
        // Diganti erangan 3D di updateWorld().
        break;
      case 'zombieAttack':
        // Geraman karakter zombie saat mulai menyerang.
        this.tone(ctx, 'sawtooth', 270, 115, 0, 0.42, 0.32);
        this.tone(ctx, 'sawtooth', 185, 86, 0.03, 0.38, 0.26);
        this.noise(ctx, 0, 0.22, 0.34, 'bandpass', 900);
        this.noise(ctx, 0.02, 0.3, 0.18, 'lowpass', 480);
        this.stinger(ctx);
        break;
      case 'zombieDeath':
        this.tone(ctx, 'sawtooth', 165, 48, 0, 0.6, 0.18);
        this.noise(ctx, 0, 0.4, 0.16, 'lowpass', 480);
        break;
      case 'spit':
        this.noise(ctx, 0, 0.2, 0.16, 'bandpass', 950);
        this.tone(ctx, 'triangle', 460, 210, 0, 0.18, 0.12);
        this.stinger(ctx);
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
