export class SoundEngine {
  private ctx: AudioContext | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private userEnabled = true;
  private platformEnabled = true;
  private paused = false;

  get isAudible(): boolean {
    return this.userEnabled && this.platformEnabled && !this.paused;
  }

  get isUserEnabled(): boolean {
    return this.userEnabled;
  }

  setUserEnabled(enabled: boolean): void {
    this.userEnabled = enabled;
    this.syncContextState();
  }

  setPlatformEnabled(enabled: boolean): void {
    this.platformEnabled = enabled;
    this.syncContextState();
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    this.syncContextState();
  }

  unlock(): void {
    if (typeof window === 'undefined') return;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended' && this.isAudible) {
      this.ctx.resume().catch(() => {});
    }
  }

  private syncContextState(): void {
    if (!this.ctx) return;
    if (!this.isAudible && this.ctx.state === 'running') {
      this.ctx.suspend().catch(() => {});
    } else if (this.isAudible && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  private ready(): AudioContext | null {
    if (!this.isAudible) return null;
    if (!this.ctx) this.unlock();
    if (!this.ctx || this.ctx.state !== 'running') return null;
    return this.ctx;
  }

  private getNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (this.noiseBuf && this.noiseBuf.sampleRate === ctx.sampleRate) return this.noiseBuf;
    const len = Math.floor(ctx.sampleRate * 0.25);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuf = buf;
    return buf;
  }

  private playNoiseBurst(
    ctx: AudioContext,
    now: number,
    duration: number,
    volume: number,
    filterType: BiquadFilterType,
    freq: number,
    q = 1.2
  ): void {
    const src = ctx.createBufferSource();
    src.buffer = this.getNoiseBuffer(ctx);
    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(freq, now);
    filter.Q.setValueAtTime(q, now);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    src.connect(filter).connect(gain).connect(ctx.destination);
    src.start(now);
    src.stop(now + duration + 0.01);
  }

  playThrow(heavy = false, isEnemy = false): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;

    if (isEnemy) {
      // Distant muted enemy pistol pop so bot gunfire never masks player hits or clashes!
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(heavy ? 240 : 340, now);
      osc.frequency.exponentialRampToValueAtTime(heavy ? 65 : 115, now + (heavy ? 0.12 : 0.075));
      gain.gain.setValueAtTime(heavy ? 0.09 : 0.055, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + (heavy ? 0.13 : 0.085));
      osc.connect(gain).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + (heavy ? 0.14 : 0.09));
      this.playNoiseBurst(ctx, now, 0.04, 0.03, 'bandpass', 950, 1.4);
      return;
    }

    // Close-up crisp CS2 cyber-pistol snap (or deep Magnum cannon boom)
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = heavy ? 'sawtooth' : 'triangle';
    osc.frequency.setValueAtTime(heavy ? 290 : 480, now);
    osc.frequency.exponentialRampToValueAtTime(heavy ? 48 : 88, now + (heavy ? 0.15 : 0.08));
    gain.gain.setValueAtTime(heavy ? 0.2 : 0.13, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + (heavy ? 0.17 : 0.09));
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + (heavy ? 0.18 : 0.1));

    this.playNoiseBurst(ctx, now, heavy ? 0.09 : 0.045, heavy ? 0.14 : 0.08, 'highpass', heavy ? 700 : 1400, 1.0);
  }

  /**
   * Unmistakable Bullet-vs-Bullet Mid-Air Ricochet ("ZING-PING!" / Heroic Parry "CLANG-SHING!")
   * Sits cleanly in the ultra-bright 1.8–4.8 kHz metallic ricochet band!
   */
  playClash(perfect: boolean): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;

    // 1. Iconic ricochet pitch-bend whistle (bullets glancing off each other mid-air!)
    const zing = ctx.createOscillator();
    const gZing = ctx.createGain();
    zing.type = 'sine';
    zing.frequency.setValueAtTime(perfect ? 1650 : 1900, now);
    zing.frequency.exponentialRampToValueAtTime(perfect ? 4100 : 3550, now + 0.055);
    zing.frequency.exponentialRampToValueAtTime(perfect ? 2150 : 1420, now + (perfect ? 0.34 : 0.22));
    gZing.gain.setValueAtTime(perfect ? 0.16 : 0.13, now);
    gZing.gain.exponentialRampToValueAtTime(0.001, now + (perfect ? 0.36 : 0.24));
    zing.connect(gZing).connect(ctx.destination);
    zing.start(now);
    zing.stop(now + (perfect ? 0.38 : 0.25));

    // 2. High metallic steel-spark overtone ring
    const harmonics = perfect ? [2420, 3680, 4920] : [2780, 4120];
    harmonics.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, now);
      osc.frequency.exponentialRampToValueAtTime(f * 0.92, now + (perfect ? 0.36 : 0.2));
      gain.gain.setValueAtTime((perfect ? 0.1 : 0.075) / (idx + 1), now);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + (perfect ? 0.38 : 0.22));
      osc.connect(gain).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + (perfect ? 0.4 : 0.23));
    });

    // 3. Sharp steel spark crack
    this.playNoiseBurst(ctx, now, 0.045, 0.1, 'bandpass', 4200, 3.0);
  }

  playMatrixDodge(): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Iconic deep slow-mo bass drop + neon shimmer
    const bass = ctx.createOscillator();
    const bassGain = ctx.createGain();
    bass.type = 'sine';
    bass.frequency.setValueAtTime(165, now);
    bass.frequency.exponentialRampToValueAtTime(42, now + 0.42);
    bassGain.gain.setValueAtTime(0.24, now);
    bassGain.gain.exponentialRampToValueAtTime(0.001, now + 0.44);
    bass.connect(bassGain).connect(ctx.destination);
    bass.start(now);
    bass.stop(now + 0.45);

    const chime = ctx.createOscillator();
    const chimeGain = ctx.createGain();
    chime.type = 'triangle';
    chime.frequency.setValueAtTime(520, now + 0.05);
    chime.frequency.exponentialRampToValueAtTime(1040, now + 0.28);
    chimeGain.gain.setValueAtTime(0.09, now + 0.05);
    chimeGain.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
    chime.connect(chimeGain).connect(ctx.destination);
    chime.start(now + 0.05);
    chime.stop(now + 0.33);
  }

  /**
   * Crisp CS2-style BOT HITMARKER: instantly tells you YOUR bullet landed on a bot!
   * - Body/Leg: clean crisp high-tech "tik" hitmarker
   * - Head: iconic bright metallic "DINK!" helmet ding
   * - Shield: bright glassy deflect ping
   */
  playBotHit(zone: 'head' | 'torso' | 'arms' | 'legs' | 'shield'): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;

    if (zone === 'shield') {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1320, now);
      osc.frequency.exponentialRampToValueAtTime(840, now + 0.14);
      g.gain.setValueAtTime(0.13, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      osc.connect(g).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.17);
      return;
    }

    if (zone === 'head') {
      // Iconic CS2 "DINK!" metallic headshot ding (bright dual-tone bell!)
      [2350, 3540].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = i === 0 ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(freq, now);
        osc.frequency.exponentialRampToValueAtTime(freq * 0.96, now + 0.19);
        g.gain.setValueAtTime(i === 0 ? 0.19 : 0.12, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.21);
        osc.connect(g).connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 0.22);
      });
      this.playNoiseBurst(ctx, now, 0.03, 0.11, 'bandpass', 3200, 2.5);
      return;
    }

    // Crisp CS2 body/leg hitmarker "tik" (bright, ultra-short, unmistakable!)
    const tick = ctx.createOscillator();
    const gTick = ctx.createGain();
    tick.type = 'triangle';
    tick.frequency.setValueAtTime(zone === 'legs' || zone === 'arms' ? 1480 : 1850, now);
    tick.frequency.exponentialRampToValueAtTime(zone === 'legs' || zone === 'arms' ? 760 : 980, now + 0.045);
    gTick.gain.setValueAtTime(0.15, now);
    gTick.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    tick.connect(gTick).connect(ctx.destination);
    tick.start(now);
    tick.stop(now + 0.06);

    this.playNoiseBurst(ctx, now, 0.025, 0.07, 'bandpass', 2400, 2.0);
  }

  /**
   * Satisfying rising cyber-confirm chime when a bot is eliminated!
   */
  playBotKill(): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;
    [880, 1320].forEach((f, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, now + i * 0.055);
      g.gain.setValueAtTime(0.13, now + i * 0.055);
      g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.055 + 0.14);
      osc.connect(g).connect(ctx.destination);
      osc.start(now + i * 0.055);
      osc.stop(now + i * 0.055 + 0.15);
    });
  }

  /**
   * Heavy visceral PLAYER DAMAGE thud: deep low-end chest punch + low red-alert crunch!
   * Zero bright hitmarker chime -> 100% distinct from hitting a bot!
   */
  playPlayerHit(zone: 'head' | 'torso' | 'arms' | 'legs' | 'shield'): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;

    if (zone === 'shield') {
      // Warm protective energy shield absorb hum
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(340, now);
      osc.frequency.exponentialRampToValueAtTime(560, now + 0.14);
      g.gain.setValueAtTime(0.16, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      osc.connect(g).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.17);
      return;
    }

    // 1. Deep sub-bass physical impact thud ("OUCH!")
    const thud = ctx.createOscillator();
    const gThud = ctx.createGain();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(zone === 'head' ? 145 : 118, now);
    thud.frequency.exponentialRampToValueAtTime(36, now + 0.18);
    gThud.gain.setValueAtTime(zone === 'head' ? 0.3 : 0.25, now);
    gThud.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    thud.connect(gThud).connect(ctx.destination);
    thud.start(now);
    thud.stop(now + 0.21);

    // 2. Gritty low-mid damage crunch (dissonant double-tone on player headshot!)
    const buzz = ctx.createOscillator();
    const gBuzz = ctx.createGain();
    buzz.type = 'sawtooth';
    buzz.frequency.setValueAtTime(zone === 'head' ? 240 : 175, now);
    buzz.frequency.exponentialRampToValueAtTime(zone === 'head' ? 115 : 85, now + 0.15);
    gBuzz.gain.setValueAtTime(0.14, now);
    gBuzz.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
    buzz.connect(gBuzz).connect(ctx.destination);
    buzz.start(now);
    buzz.stop(now + 0.18);

    // 3. Muffled flesh/armor impact noise
    this.playNoiseBurst(ctx, now, 0.08, 0.14, 'lowpass', 620, 1.0);
  }

  playHit(zone: 'head' | 'torso' | 'arms' | 'legs' | 'shield' | 'barrel'): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;

    if (zone === 'barrel') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(140, now);
      osc.frequency.exponentialRampToValueAtTime(28, now + 0.38);
      gain.gain.setValueAtTime(0.28, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.42);
      this.playNoiseBurst(ctx, now, 0.22, 0.2, 'lowpass', 480, 0.8);
      return;
    }

    this.playBotHit(zone);
  }

  playSplit(): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;
    [640, 860, 1120].forEach((f, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now + i * 0.025);
      gain.gain.setValueAtTime(0.08, now + i * 0.025);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.025 + 0.1);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now + i * 0.025);
      osc.stop(now + i * 0.025 + 0.11);
    });
  }

  playWaveClear(): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;
    [440, 554, 659, 880].forEach((f, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, now + i * 0.07);
      g.gain.setValueAtTime(0.12, now + i * 0.07);
      g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.07 + 0.22);
      osc.connect(g).connect(ctx.destination);
      osc.start(now + i * 0.07);
      osc.stop(now + i * 0.07 + 0.23);
    });
  }

  playFootstep(crouching = false): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    const baseFreq = crouching ? 95 : 135 + Math.random() * 25;
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.055);
    gain.gain.setValueAtTime(crouching ? 0.025 : 0.065, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.065);
  }

  playJump(): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(190, now);
    osc.frequency.exponentialRampToValueAtTime(460, now + 0.11);
    gain.gain.setValueAtTime(0.11, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.14);
  }

  playFatalImpact(): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;

    // 1. Heavy metallic chest-impact thump
    const thud = ctx.createOscillator();
    const gThud = ctx.createGain();
    thud.type = 'sawtooth';
    thud.frequency.setValueAtTime(165, now);
    thud.frequency.exponentialRampToValueAtTime(32, now + 0.36);
    gThud.gain.setValueAtTime(0.28, now);
    gThud.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
    thud.connect(gThud).connect(ctx.destination);
    thud.start(now);
    thud.stop(now + 0.4);

    // 2. Descending cyberpunk system-failure power-down whine (distinct from Matrix bass drop!)
    const down = ctx.createOscillator();
    const gDown = ctx.createGain();
    down.type = 'triangle';
    down.frequency.setValueAtTime(540, now + 0.04);
    down.frequency.exponentialRampToValueAtTime(58, now + 0.92);
    gDown.gain.setValueAtTime(0.16, now + 0.04);
    gDown.gain.exponentialRampToValueAtTime(0.001, now + 0.95);
    down.connect(gDown).connect(ctx.destination);
    down.start(now + 0.04);
    down.stop(now + 0.98);
  }

  playUiClick(): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(720, now);
    osc.frequency.exponentialRampToValueAtTime(980, now + 0.045);
    g.gain.setValueAtTime(0.06, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    osc.connect(g).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.055);
  }
}
