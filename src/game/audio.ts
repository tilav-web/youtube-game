export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private userEnabled = true;
  private platformEnabled = true;
  private paused = false;
  private masterVolume = 0.85;

  get isAudible(): boolean {
    return this.userEnabled && this.platformEnabled && !this.paused && this.masterVolume > 0.001;
  }

  get isUserEnabled(): boolean {
    return this.userEnabled;
  }

  getMasterVolume(): number {
    return this.masterVolume;
  }

  setMasterVolume(vol: number): void {
    this.masterVolume = Math.max(0, Math.min(1, vol));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setValueAtTime(this.masterVolume, this.ctx.currentTime);
    }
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
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
      this.ensureMasterChain(this.ctx);
    }
    if (this.ctx.state === 'suspended' && this.isAudible) {
      this.ctx.resume().catch(() => {});
    }
  }

  private ensureMasterChain(ctx: AudioContext): AudioNode {
    if (!this.masterGain || !this.compressor) {
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(this.masterVolume, ctx.currentTime);

      const comp = ctx.createDynamicsCompressor();
      comp.threshold.setValueAtTime(-12, ctx.currentTime);
      comp.knee.setValueAtTime(18, ctx.currentTime);
      comp.ratio.setValueAtTime(8, ctx.currentTime);
      comp.attack.setValueAtTime(0.003, ctx.currentTime);
      comp.release.setValueAtTime(0.15, ctx.currentTime);

      gain.connect(comp).connect(ctx.destination);
      this.masterGain = gain;
      this.compressor = comp;
    }
    return this.masterGain;
  }

  private syncContextState(): void {
    if (!this.ctx) return;
    if (!this.isAudible && this.ctx.state === 'running') {
      this.ctx.suspend().catch(() => {});
    } else if (this.isAudible && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  private withContext(fn: (ctx: AudioContext, dest: AudioNode, now: number) => void): void {
    if (!this.isAudible) return;
    if (!this.ctx) this.unlock();
    if (!this.ctx) return;

    const ctx = this.ctx;
    const dest = this.ensureMasterChain(ctx);
    if (ctx.state === 'running') {
      fn(ctx, dest, ctx.currentTime);
      return;
    }
    if (ctx.state === 'suspended') {
      ctx
        .resume()
        .then(() => {
          if (this.ctx === ctx && ctx.state === 'running' && this.isAudible) {
            fn(ctx, dest, ctx.currentTime);
          }
        })
        .catch(() => {});
    }
  }

  private getNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (this.noiseBuf && this.noiseBuf.sampleRate === ctx.sampleRate) return this.noiseBuf;
    const len = Math.floor(ctx.sampleRate * 1.1);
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
    dest: AudioNode,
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
    src.connect(filter).connect(gain).connect(dest);
    src.start(now);
    src.stop(now + duration + 0.01);
  }

  playThrow(heavy = false, isEnemy = false): void {
    this.withContext((ctx, dest, now) => {
      if (isEnemy) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(heavy ? 240 : 340, now);
        osc.frequency.exponentialRampToValueAtTime(heavy ? 65 : 115, now + (heavy ? 0.12 : 0.075));
        gain.gain.setValueAtTime(heavy ? 0.09 : 0.055, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + (heavy ? 0.13 : 0.085));
        osc.connect(gain).connect(dest);
        osc.start(now);
        osc.stop(now + (heavy ? 0.14 : 0.09));
        this.playNoiseBurst(ctx, dest, now, 0.04, 0.03, 'bandpass', 950, 1.4);
        return;
      }

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = heavy ? 'sawtooth' : 'triangle';
      osc.frequency.setValueAtTime(heavy ? 290 : 480, now);
      osc.frequency.exponentialRampToValueAtTime(heavy ? 48 : 88, now + (heavy ? 0.15 : 0.08));
      gain.gain.setValueAtTime(heavy ? 0.2 : 0.13, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + (heavy ? 0.17 : 0.09));
      osc.connect(gain).connect(dest);
      osc.start(now);
      osc.stop(now + (heavy ? 0.18 : 0.1));

      this.playNoiseBurst(ctx, dest, now, heavy ? 0.09 : 0.045, heavy ? 0.14 : 0.08, 'highpass', heavy ? 700 : 1400, 1.0);
    });
  }

  /**
   * Punchy kinetic steel/plasma bullet clash (replaces shrill 4kHz cartoon whistle):
   * Low-mid physical thock + authentic inharmonic steel clink + warm spark burst.
   */
  playClash(perfect: boolean): void {
    this.withContext((ctx, dest, now) => {
      // 1. Heavy kinetic impact punch ("THOCK")
      const body = ctx.createOscillator();
      const gBody = ctx.createGain();
      body.type = 'triangle';
      body.frequency.setValueAtTime(perfect ? 260 : 220, now);
      body.frequency.exponentialRampToValueAtTime(64, now + 0.085);
      gBody.gain.setValueAtTime(perfect ? 0.22 : 0.17, now);
      gBody.gain.exponentialRampToValueAtTime(0.001, now + 0.095);
      body.connect(gBody).connect(dest);
      body.start(now);
      body.stop(now + 0.1);

      // 2. Clean inharmonic steel clink (comfortable 900–2300 Hz band, zero piercing screech)
      const partials = perfect ? [920, 1495, 2320] : [880, 1430];
      const dur = perfect ? 0.26 : 0.16;
      partials.forEach((f, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = idx === 0 ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(f, now);
        osc.frequency.exponentialRampToValueAtTime(f * 0.94, now + dur);
        gain.gain.setValueAtTime((perfect ? 0.11 : 0.085) / (idx + 1), now);
        gain.gain.exponentialRampToValueAtTime(0.0008, now + dur + 0.02);
        osc.connect(gain).connect(dest);
        osc.start(now);
        osc.stop(now + dur + 0.03);
      });

      // 3. Controlled metallic spark crackle
      this.playNoiseBurst(ctx, dest, now, 0.055, perfect ? 0.11 : 0.08, 'bandpass', 2100, 2.2);

      // 4. Warm plasma power-through swell on Perfect Parry
      if (perfect) {
        const swell = ctx.createOscillator();
        const gSwell = ctx.createGain();
        swell.type = 'sine';
        swell.frequency.setValueAtTime(330, now + 0.02);
        swell.frequency.exponentialRampToValueAtTime(520, now + 0.22);
        gSwell.gain.setValueAtTime(0.001, now + 0.02);
        gSwell.gain.linearRampToValueAtTime(0.09, now + 0.07);
        gSwell.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
        swell.connect(gSwell).connect(dest);
        swell.start(now + 0.02);
        swell.stop(now + 0.29);
      }
    });
  }

  /**
   * Crisp CS2 bullet-hits-concrete/steel cover sound (distinct from energy shield ping).
   */
  playCoverHit(wallbang = false): void {
    this.withContext((ctx, dest, now) => {
      const thud = ctx.createOscillator();
      const gThud = ctx.createGain();
      thud.type = 'triangle';
      thud.frequency.setValueAtTime(wallbang ? 210 : 175, now);
      thud.frequency.exponentialRampToValueAtTime(52, now + 0.07);
      gThud.gain.setValueAtTime(wallbang ? 0.14 : 0.11, now);
      gThud.gain.exponentialRampToValueAtTime(0.001, now + 0.078);
      thud.connect(gThud).connect(dest);
      thud.start(now);
      thud.stop(now + 0.085);

      // Gritty concrete/metal ricochet crack
      this.playNoiseBurst(ctx, dest, now, wallbang ? 0.075 : 0.045, wallbang ? 0.1 : 0.07, 'bandpass', wallbang ? 1400 : 1850, 1.8);
    });
  }

  /**
   * Cinematic Matrix Bullet-Time sound:
   * - Entry (Shift/RMB): deep time-warp sub-drop + downward air-vacuum filter whoosh + dark sci-fi hum
   * - Near-Miss Dodge: crisp bullet air-whiz + subtle harmonic Overcharge chime
   */
  playMatrixDodge(nearMiss = false): void {
    this.withContext((ctx, dest, now) => {
      if (nearMiss) {
        // Smooth bullet air-whiz sweep
        const src = ctx.createBufferSource();
        src.buffer = this.getNoiseBuffer(ctx);
        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.Q.setValueAtTime(2.8, now);
        filter.frequency.setValueAtTime(1150, now);
        filter.frequency.exponentialRampToValueAtTime(240, now + 0.28);
        const ng = ctx.createGain();
        ng.gain.setValueAtTime(0.001, now);
        ng.gain.linearRampToValueAtTime(0.11, now + 0.055);
        ng.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
        src.connect(filter).connect(ng).connect(dest);
        src.start(now);
        src.stop(now + 0.32);

        // Subtle warm Overcharge confirm interval (D5 -> A5)
        [587, 880].forEach((freq, i) => {
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = 'sine';
          const t0 = now + 0.04 + i * 0.075;
          osc.frequency.setValueAtTime(freq, t0);
          g.gain.setValueAtTime(0.065, t0);
          g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.26);
          osc.connect(g).connect(dest);
          osc.start(t0);
          osc.stop(t0 + 0.28);
        });
        return;
      }

      // 1. Deep drawn-out cinematic time-slow sub-drop ("BWOOOOOOM")
      const sub = ctx.createOscillator();
      const subFilter = ctx.createBiquadFilter();
      const subGain = ctx.createGain();
      sub.type = 'triangle';
      sub.frequency.setValueAtTime(106, now);
      sub.frequency.exponentialRampToValueAtTime(32, now + 0.86);
      subFilter.type = 'lowpass';
      subFilter.frequency.setValueAtTime(230, now);
      subFilter.frequency.exponentialRampToValueAtTime(78, now + 0.86);
      subGain.gain.setValueAtTime(0.001, now);
      subGain.gain.linearRampToValueAtTime(0.24, now + 0.065);
      subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.94);
      sub.connect(subFilter).connect(subGain).connect(dest);
      sub.start(now);
      sub.stop(now + 0.96);

      // 2. Slow, lush downward air-vacuum time-warp whoosh (full 0.8s sweep, never clipped at 0.25s!)
      const noise = ctx.createBufferSource();
      noise.buffer = this.getNoiseBuffer(ctx);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.setValueAtTime(2.2, now);
      bp.frequency.setValueAtTime(1500, now);
      bp.frequency.exponentialRampToValueAtTime(155, now + 0.78);
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.001, now);
      nGain.gain.linearRampToValueAtTime(0.095, now + 0.09);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.82);
      noise.connect(bp).connect(nGain).connect(dest);
      noise.start(now);
      noise.stop(now + 0.85);

      // 3. Long dark sci-fi detuned pulse hum
      [176, 178.5].forEach((freq) => {
        const pad = ctx.createOscillator();
        const pGain = ctx.createGain();
        pad.type = 'sine';
        pad.frequency.setValueAtTime(freq, now + 0.06);
        pad.frequency.exponentialRampToValueAtTime(freq * 0.64, now + 0.88);
        pGain.gain.setValueAtTime(0.001, now + 0.06);
        pGain.gain.linearRampToValueAtTime(0.042, now + 0.18);
        pGain.gain.exponentialRampToValueAtTime(0.001, now + 0.92);
        pad.connect(pGain).connect(dest);
        pad.start(now + 0.06);
        pad.stop(now + 0.95);
      });
    });
  }

  playBotHit(zone: 'head' | 'torso' | 'arms' | 'legs' | 'shield'): void {
    this.withContext((ctx, dest, now) => {
      if (zone === 'shield') {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(1320, now);
        osc.frequency.exponentialRampToValueAtTime(840, now + 0.14);
        g.gain.setValueAtTime(0.13, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
        osc.connect(g).connect(dest);
        osc.start(now);
        osc.stop(now + 0.17);
        return;
      }

      if (zone === 'head') {
        [2350, 3540].forEach((freq, i) => {
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = i === 0 ? 'triangle' : 'sine';
          osc.frequency.setValueAtTime(freq, now);
          osc.frequency.exponentialRampToValueAtTime(freq * 0.96, now + 0.19);
          g.gain.setValueAtTime(i === 0 ? 0.19 : 0.12, now);
          g.gain.exponentialRampToValueAtTime(0.001, now + 0.21);
          osc.connect(g).connect(dest);
          osc.start(now);
          osc.stop(now + 0.22);
        });
        this.playNoiseBurst(ctx, dest, now, 0.03, 0.11, 'bandpass', 3200, 2.5);
        return;
      }

      const tick = ctx.createOscillator();
      const gTick = ctx.createGain();
      tick.type = 'triangle';
      tick.frequency.setValueAtTime(zone === 'legs' || zone === 'arms' ? 1480 : 1850, now);
      tick.frequency.exponentialRampToValueAtTime(zone === 'legs' || zone === 'arms' ? 760 : 980, now + 0.045);
      gTick.gain.setValueAtTime(0.15, now);
      gTick.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
      tick.connect(gTick).connect(dest);
      tick.start(now);
      tick.stop(now + 0.06);

      this.playNoiseBurst(ctx, dest, now, 0.025, 0.07, 'bandpass', 2400, 2.0);
    });
  }

  playBotKill(): void {
    this.withContext((ctx, dest, now) => {
      [880, 1320].forEach((f, i) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(f, now + i * 0.055);
        g.gain.setValueAtTime(0.13, now + i * 0.055);
        g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.055 + 0.14);
        osc.connect(g).connect(dest);
        osc.start(now + i * 0.055);
        osc.stop(now + i * 0.055 + 0.15);
      });
    });
  }

  playPlayerHit(zone: 'head' | 'torso' | 'arms' | 'legs' | 'shield'): void {
    this.withContext((ctx, dest, now) => {
      if (zone === 'shield') {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(340, now);
        osc.frequency.exponentialRampToValueAtTime(560, now + 0.14);
        g.gain.setValueAtTime(0.16, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
        osc.connect(g).connect(dest);
        osc.start(now);
        osc.stop(now + 0.17);
        return;
      }

      const thud = ctx.createOscillator();
      const gThud = ctx.createGain();
      thud.type = 'sine';
      thud.frequency.setValueAtTime(zone === 'head' ? 145 : 118, now);
      thud.frequency.exponentialRampToValueAtTime(36, now + 0.18);
      gThud.gain.setValueAtTime(zone === 'head' ? 0.3 : 0.25, now);
      gThud.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
      thud.connect(gThud).connect(dest);
      thud.start(now);
      thud.stop(now + 0.21);

      const buzz = ctx.createOscillator();
      const gBuzz = ctx.createGain();
      buzz.type = 'sawtooth';
      buzz.frequency.setValueAtTime(zone === 'head' ? 240 : 175, now);
      buzz.frequency.exponentialRampToValueAtTime(zone === 'head' ? 115 : 85, now + 0.15);
      gBuzz.gain.setValueAtTime(0.14, now);
      gBuzz.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
      buzz.connect(gBuzz).connect(dest);
      buzz.start(now);
      buzz.stop(now + 0.18);

      this.playNoiseBurst(ctx, dest, now, 0.08, 0.14, 'lowpass', 620, 1.0);
    });
  }

  playHit(zone: 'head' | 'torso' | 'arms' | 'legs' | 'shield' | 'barrel'): void {
    if (zone === 'barrel') {
      this.withContext((ctx, dest, now) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(140, now);
        osc.frequency.exponentialRampToValueAtTime(28, now + 0.38);
        gain.gain.setValueAtTime(0.28, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
        osc.connect(gain).connect(dest);
        osc.start(now);
        osc.stop(now + 0.42);
        this.playNoiseBurst(ctx, dest, now, 0.22, 0.2, 'lowpass', 480, 0.8);
      });
      return;
    }

    this.playBotHit(zone);
  }

  playWaveClear(): void {
    this.withContext((ctx, dest, now) => {
      [440, 554, 659, 880].forEach((f, i) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(f, now + i * 0.07);
        g.gain.setValueAtTime(0.12, now + i * 0.07);
        g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.07 + 0.22);
        osc.connect(g).connect(dest);
        osc.start(now + i * 0.07);
        osc.stop(now + i * 0.07 + 0.23);
      });
    });
  }

  playFootstep(crouching = false): void {
    this.withContext((ctx, dest, now) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      const baseFreq = crouching ? 95 : 135 + Math.random() * 25;
      osc.frequency.setValueAtTime(baseFreq, now);
      osc.frequency.exponentialRampToValueAtTime(42, now + 0.055);
      gain.gain.setValueAtTime(crouching ? 0.025 : 0.065, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
      osc.connect(gain).connect(dest);
      osc.start(now);
      osc.stop(now + 0.065);
    });
  }

  playJump(): void {
    this.withContext((ctx, dest, now) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(190, now);
      osc.frequency.exponentialRampToValueAtTime(460, now + 0.11);
      gain.gain.setValueAtTime(0.11, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
      osc.connect(gain).connect(dest);
      osc.start(now);
      osc.stop(now + 0.14);
    });
  }

  playFatalImpact(): void {
    this.withContext((ctx, dest, now) => {
      const thud = ctx.createOscillator();
      const gThud = ctx.createGain();
      thud.type = 'sawtooth';
      thud.frequency.setValueAtTime(165, now);
      thud.frequency.exponentialRampToValueAtTime(32, now + 0.36);
      gThud.gain.setValueAtTime(0.28, now);
      gThud.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
      thud.connect(gThud).connect(dest);
      thud.start(now);
      thud.stop(now + 0.4);

      const down = ctx.createOscillator();
      const gDown = ctx.createGain();
      down.type = 'triangle';
      down.frequency.setValueAtTime(540, now + 0.04);
      down.frequency.exponentialRampToValueAtTime(58, now + 0.92);
      gDown.gain.setValueAtTime(0.16, now + 0.04);
      gDown.gain.exponentialRampToValueAtTime(0.001, now + 0.95);
      down.connect(gDown).connect(dest);
      down.start(now + 0.04);
      down.stop(now + 0.98);
    });
  }

  playUiClick(): void {
    this.withContext((ctx, dest, now) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(720, now);
      osc.frequency.exponentialRampToValueAtTime(980, now + 0.045);
      g.gain.setValueAtTime(0.06, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
      osc.connect(g).connect(dest);
      osc.start(now);
      osc.stop(now + 0.055);
    });
  }

  playUiError(): void {
    this.withContext((ctx, dest, now) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(210, now);
      osc.frequency.exponentialRampToValueAtTime(140, now + 0.09);
      g.gain.setValueAtTime(0.06, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
      osc.connect(g).connect(dest);
      osc.start(now);
      osc.stop(now + 0.11);
    });
  }

  /**
   * Tight, crisp rapid-fire Minigun / SMG pulse (punchy yet easy on the ears at 13 rounds/sec!)
   */
  playMinigunShot(): void {
    this.withContext((ctx, dest, now) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      const jitter = 0.94 + Math.random() * 0.12;
      osc.frequency.setValueAtTime(340 * jitter, now);
      osc.frequency.exponentialRampToValueAtTime(78, now + 0.055);
      gain.gain.setValueAtTime(0.095, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.062);
      osc.connect(gain).connect(dest);
      osc.start(now);
      osc.stop(now + 0.068);
      this.playNoiseBurst(ctx, dest, now, 0.028, 0.055, 'bandpass', 1750, 1.3);
    });
  }

  /**
   * CS2 tactical pistol magazine eject sound (clean mechanical click + slide release).
   */
  playReloadStart(): void {
    this.withContext((ctx, dest, now) => {
      const click = ctx.createOscillator();
      const g = ctx.createGain();
      click.type = 'triangle';
      click.frequency.setValueAtTime(520, now);
      click.frequency.exponentialRampToValueAtTime(190, now + 0.065);
      g.gain.setValueAtTime(0.11, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
      click.connect(g).connect(dest);
      click.start(now);
      click.stop(now + 0.08);
      this.playNoiseBurst(ctx, dest, now + 0.02, 0.055, 0.06, 'bandpass', 1650, 2.0);
    });
  }

  /**
   * Crisp two-stage CS2 pistol magazine lock + slide rack ("clack-chik!").
   */
  playReloadComplete(): void {
    this.withContext((ctx, dest, now) => {
      // Stage 1: Mag snap in
      const mag = ctx.createOscillator();
      const gMag = ctx.createGain();
      mag.type = 'triangle';
      mag.frequency.setValueAtTime(240, now);
      mag.frequency.exponentialRampToValueAtTime(420, now + 0.055);
      gMag.gain.setValueAtTime(0.13, now);
      gMag.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
      mag.connect(gMag).connect(dest);
      mag.start(now);
      mag.stop(now + 0.07);

      // Stage 2: Metallic slide rack forward
      const rack = ctx.createOscillator();
      const gRack = ctx.createGain();
      rack.type = 'sine';
      rack.frequency.setValueAtTime(680, now + 0.09);
      rack.frequency.exponentialRampToValueAtTime(1120, now + 0.145);
      gRack.gain.setValueAtTime(0.1, now + 0.09);
      gRack.gain.exponentialRampToValueAtTime(0.001, now + 0.165);
      rack.connect(gRack).connect(dest);
      rack.start(now + 0.09);
      rack.stop(now + 0.175);
      this.playNoiseBurst(ctx, dest, now + 0.085, 0.06, 0.075, 'highpass', 1900, 1.4);
    });
  }

  /**
   * Subtle crystalline chime when a floating supply gift materializes in enemy territory.
   */
  playPowerupSpawn(): void {
    this.withContext((ctx, dest, now) => {
      [523, 784].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        const t0 = now + i * 0.07;
        osc.frequency.setValueAtTime(freq, t0);
        g.gain.setValueAtTime(0.055, t0);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.22);
        osc.connect(g).connect(dest);
        osc.start(t0);
        osc.stop(t0 + 0.24);
      });
    });
  }

  /**
   * CS2 3-second round-start Freezetime countdown ticks (3, 2, 1) and energetic LIVE! start tone (0).
   */
  playFreezeTick(secondsLeft: number): void {
    this.withContext((ctx, dest, now) => {
      if (secondsLeft > 0) {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'triangle';
        const freq = secondsLeft === 1 ? 820 : 660;
        osc.frequency.setValueAtTime(freq, now);
        osc.frequency.exponentialRampToValueAtTime(freq * 0.96, now + 0.085);
        g.gain.setValueAtTime(0.085, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.095);
        osc.connect(g).connect(dest);
        osc.start(now);
        osc.stop(now + 0.105);
        return;
      }

      // Round LIVE! crisp rising tactical chord
      [523, 784, 1046].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = i === 0 ? 'triangle' : 'sine';
        const t0 = now + i * 0.035;
        osc.frequency.setValueAtTime(freq, t0);
        g.gain.setValueAtTime(0.11 / (i * 0.4 + 1), t0);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.24);
        osc.connect(g).connect(dest);
        osc.start(t0);
        osc.stop(t0 + 0.26);
      });
    });
  }

  /**
   * Authentic CS2 weapon deploy / draw sounds on 1, 2, 3, Q:
   * - Knife: iconic metallic sheath shing + high ring flick
   * - AK-47 Rifle: heavy two-stage charging handle bolt rack ("chhk-CLACK!")
   * - Pistol: crisp tactical holster draw + light metallic snap
   */
  playWeaponEquip(weapon: 'rifle' | 'neon' | 'knife' | 'grenade' | 'triple' | 'heavy' | 'emp'): void {
    this.withContext((ctx, dest, now) => {
      if (weapon === 'grenade') {
        // Metallic HE grenade pin-ring clink ready to pull!
        const pin = ctx.createOscillator();
        const gPin = ctx.createGain();
        pin.type = 'sine';
        pin.frequency.setValueAtTime(1650, now + 0.03);
        pin.frequency.exponentialRampToValueAtTime(2200, now + 0.12);
        gPin.gain.setValueAtTime(0.065, now + 0.03);
        gPin.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
        pin.connect(gPin).connect(dest);
        pin.start(now + 0.03);
        pin.stop(now + 0.16);
        this.playNoiseBurst(ctx, dest, now, 0.05, 0.055, 'bandpass', 1800, 2.1);
        return;
      }
      if (weapon === 'knife') {
        // Metallic sheath draw sweep + bright Karambit ring glint
        const shing = ctx.createOscillator();
        const gShing = ctx.createGain();
        shing.type = 'triangle';
        shing.frequency.setValueAtTime(1450, now);
        shing.frequency.exponentialRampToValueAtTime(2850, now + 0.14);
        gShing.gain.setValueAtTime(0.001, now);
        gShing.gain.linearRampToValueAtTime(0.075, now + 0.03);
        gShing.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
        shing.connect(gShing).connect(dest);
        shing.start(now);
        shing.stop(now + 0.22);

        const ring = ctx.createOscillator();
        const gRing = ctx.createGain();
        ring.type = 'sine';
        ring.frequency.setValueAtTime(3420, now + 0.05);
        ring.frequency.exponentialRampToValueAtTime(2980, now + 0.24);
        gRing.gain.setValueAtTime(0.038, now + 0.05);
        gRing.gain.exponentialRampToValueAtTime(0.0008, now + 0.25);
        ring.connect(gRing).connect(dest);
        ring.start(now + 0.05);
        ring.stop(now + 0.27);
        this.playNoiseBurst(ctx, dest, now, 0.11, 0.08, 'highpass', 2600, 2.4);
        return;
      }

      if (weapon === 'rifle') {
        // Heavy CS2 AK-47 draw + 2-stage bolt rack ("chhk-CLACK")
        this.playNoiseBurst(ctx, dest, now, 0.07, 0.055, 'bandpass', 650, 1.2);
        const pull = ctx.createOscillator();
        const gPull = ctx.createGain();
        pull.type = 'sawtooth';
        pull.frequency.setValueAtTime(340, now + 0.16);
        pull.frequency.exponentialRampToValueAtTime(560, now + 0.23);
        gPull.gain.setValueAtTime(0.07, now + 0.16);
        gPull.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
        pull.connect(gPull).connect(dest);
        pull.start(now + 0.16);
        pull.stop(now + 0.25);
        this.playNoiseBurst(ctx, dest, now + 0.16, 0.055, 0.065, 'bandpass', 1750, 1.9);

        const clack = ctx.createOscillator();
        const gClack = ctx.createGain();
        clack.type = 'triangle';
        clack.frequency.setValueAtTime(760, now + 0.27);
        clack.frequency.exponentialRampToValueAtTime(220, now + 0.34);
        gClack.gain.setValueAtTime(0.11, now + 0.27);
        gClack.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
        clack.connect(gClack).connect(dest);
        clack.start(now + 0.27);
        clack.stop(now + 0.36);
        this.playNoiseBurst(ctx, dest, now + 0.27, 0.045, 0.075, 'highpass', 2100, 1.6);
        return;
      }

      // Crisp tactical Pistol draw click
      const draw = ctx.createOscillator();
      const gDraw = ctx.createGain();
      draw.type = 'triangle';
      draw.frequency.setValueAtTime(420, now + 0.04);
      draw.frequency.exponentialRampToValueAtTime(840, now + 0.11);
      gDraw.gain.setValueAtTime(0.075, now + 0.04);
      gDraw.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
      draw.connect(gDraw).connect(dest);
      draw.start(now + 0.04);
      draw.stop(now + 0.14);
      this.playNoiseBurst(ctx, dest, now, 0.055, 0.055, 'bandpass', 1500, 1.7);
    });
  }

  /**
   * Deep, punchy CS2 AK-47 7.62mm rifle report (heavier low punch + crisp mechanical bolt snap!).
   */
  playRifleShot(): void {
    this.withContext((ctx, dest, now) => {
      const punch = ctx.createOscillator();
      const gPunch = ctx.createGain();
      punch.type = 'sawtooth';
      const jitter = 0.96 + Math.random() * 0.08;
      punch.frequency.setValueAtTime(220 * jitter, now);
      punch.frequency.exponentialRampToValueAtTime(46, now + 0.085);
      gPunch.gain.setValueAtTime(0.18, now);
      gPunch.gain.exponentialRampToValueAtTime(0.001, now + 0.095);
      punch.connect(gPunch).connect(dest);
      punch.start(now);
      punch.stop(now + 0.1);

      this.playNoiseBurst(ctx, dest, now, 0.055, 0.13, 'bandpass', 1280, 1.1);
      this.playNoiseBurst(ctx, dest, now + 0.008, 0.035, 0.075, 'highpass', 2400, 1.4);
    });
  }

  /**
   * Sharp CS2 knife air-slash whoosh (fast high swish on LMB, deeper heavy lunge on RMB stab).
   */
  playKnifeSwing(heavy = false): void {
    this.withContext((ctx, dest, now) => {
      const src = ctx.createBufferSource();
      src.buffer = this.getNoiseBuffer(ctx);
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.setValueAtTime(heavy ? 2.1 : 2.6, now);
      filter.frequency.setValueAtTime(heavy ? 1380 : 1950, now);
      filter.frequency.exponentialRampToValueAtTime(heavy ? 290 : 480, now + (heavy ? 0.2 : 0.14));
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(heavy ? 0.18 : 0.13, now + 0.035);
      gain.gain.exponentialRampToValueAtTime(0.001, now + (heavy ? 0.22 : 0.15));
      src.connect(filter).connect(gain).connect(dest);
      src.start(now);
      src.stop(now + (heavy ? 0.24 : 0.17));
    });
  }

  /**
   * Visceral CS2 cyber-blade hit & lethal backstab impact!
   */
  playKnifeHit(backstab = false): void {
    this.withContext((ctx, dest, now) => {
      const body = ctx.createOscillator();
      const gBody = ctx.createGain();
      body.type = 'sawtooth';
      body.frequency.setValueAtTime(backstab ? 190 : 250, now);
      body.frequency.exponentialRampToValueAtTime(backstab ? 38 : 65, now + (backstab ? 0.18 : 0.1));
      gBody.gain.setValueAtTime(backstab ? 0.26 : 0.19, now);
      gBody.gain.exponentialRampToValueAtTime(0.001, now + (backstab ? 0.2 : 0.11));
      body.connect(gBody).connect(dest);
      body.start(now);
      body.stop(now + 0.22);

      const blade = ctx.createOscillator();
      const gBlade = ctx.createGain();
      blade.type = 'triangle';
      blade.frequency.setValueAtTime(backstab ? 1320 : 980, now);
      blade.frequency.exponentialRampToValueAtTime(backstab ? 640 : 520, now + 0.14);
      gBlade.gain.setValueAtTime(0.11, now);
      gBlade.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
      blade.connect(gBlade).connect(dest);
      blade.start(now);
      blade.stop(now + 0.16);
      this.playNoiseBurst(ctx, dest, now, 0.075, 0.14, 'highpass', 1500, 1.2);
    });
  }

  /**
   * CS2 HE Grenade metallic safety-pin pull ("chhk-TINK!") while holding mouse button before throwing!
   */
  playGrenadePinPull(): void {
    this.withContext((ctx, dest, now) => {
      // Pin sliding out of striker hole
      this.playNoiseBurst(ctx, dest, now, 0.045, 0.085, 'highpass', 2400, 1.8);
      // Crisp metallic brass ring pop!
      const ring = ctx.createOscillator();
      const gRing = ctx.createGain();
      ring.type = 'triangle';
      ring.frequency.setValueAtTime(1750, now + 0.03);
      ring.frequency.exponentialRampToValueAtTime(3100, now + 0.095);
      gRing.gain.setValueAtTime(0.095, now + 0.03);
      gRing.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
      ring.connect(gRing).connect(dest);
      ring.start(now + 0.03);
      ring.stop(now + 0.13);
    });
  }

  /**
   * CS2 HE Grenade release whoosh + safety spoon fly-off ping!
   */
  playGrenadeThrow(): void {
    this.withContext((ctx, dest, now) => {
      // Safety spoon flying off on release
      const spoon = ctx.createOscillator();
      const gSpoon = ctx.createGain();
      spoon.type = 'sine';
      spoon.frequency.setValueAtTime(2200, now);
      spoon.frequency.exponentialRampToValueAtTime(1480, now + 0.055);
      gSpoon.gain.setValueAtTime(0.06, now);
      gSpoon.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
      spoon.connect(gSpoon).connect(dest);
      spoon.start(now);
      spoon.stop(now + 0.07);

      const src = ctx.createBufferSource();
      src.buffer = this.getNoiseBuffer(ctx);
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(980, now + 0.015);
      filter.frequency.exponentialRampToValueAtTime(320, now + 0.17);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now + 0.015);
      gain.gain.linearRampToValueAtTime(0.14, now + 0.045);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.19);
      src.connect(filter).connect(gain).connect(dest);
      src.start(now + 0.015);
      src.stop(now + 0.21);
    });
  }

  playGrenadeBounce(): void {
    this.withContext((ctx, dest, now) => {
      const clink = ctx.createOscillator();
      const g = ctx.createGain();
      clink.type = 'triangle';
      clink.frequency.setValueAtTime(760, now);
      clink.frequency.exponentialRampToValueAtTime(320, now + 0.06);
      g.gain.setValueAtTime(0.09, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
      clink.connect(g).connect(dest);
      clink.start(now);
      clink.stop(now + 0.08);
      this.playNoiseBurst(ctx, dest, now, 0.035, 0.055, 'bandpass', 2100, 2.4);
    });
  }

  playGrenadeExplode(): void {
    this.withContext((ctx, dest, now) => {
      // Deep CS2 HE sub-bass shockwave boom
      const sub = ctx.createOscillator();
      const gSub = ctx.createGain();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(125, now);
      sub.frequency.exponentialRampToValueAtTime(28, now + 0.48);
      gSub.gain.setValueAtTime(0.32, now);
      gSub.gain.exponentialRampToValueAtTime(0.001, now + 0.54);
      sub.connect(gSub).connect(dest);
      sub.start(now);
      sub.stop(now + 0.56);

      // Gritty shrapnel & concussion roar
      this.playNoiseBurst(ctx, dest, now, 0.44, 0.26, 'lowpass', 780, 0.9);
      this.playNoiseBurst(ctx, dest, now, 0.14, 0.16, 'bandpass', 1800, 1.3);
    });
  }

  /**
   * Gratifying reward SFX when shooting down a floating cyber-gift!
   */
  playPowerupCollect(kind: 'rifle_ammo' | 'grenade' | 'minigun' | 'medkit' | 'shield' | 'freeze'): void {
    this.withContext((ctx, dest, now) => {
      const chords: Record<typeof kind, number[]> = {
        rifle_ammo: [330, 440, 659, 880],
        grenade: [294, 440, 587, 880],
        minigun: [330, 440, 659, 880],
        medkit: [523, 659, 784, 1046],
        shield: [392, 587, 784],
        freeze: [622, 466, 311, 932],
      };
      const notes = chords[kind];
      notes.forEach((f, i) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = kind === 'rifle_ammo' || kind === 'minigun' ? 'sawtooth' : 'triangle';
        const t0 = now + i * 0.045;
        osc.frequency.setValueAtTime(f, t0);
        g.gain.setValueAtTime(kind === 'rifle_ammo' || kind === 'minigun' ? 0.08 : 0.1, t0);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.2);
        osc.connect(g).connect(dest);
        osc.start(t0);
        osc.stop(t0 + 0.22);
      });
      if (kind === 'freeze') {
        this.playNoiseBurst(ctx, dest, now, 0.16, 0.1, 'bandpass', 1400, 2.2);
      }
    });
  }
}
