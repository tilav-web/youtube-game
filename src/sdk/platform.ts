import type { IPlatformSDK, PlatformName } from './types';

export const STORAGE_KEY = 'matrix_spear_save_v1';

export class YouTubePlayablesAdapter implements IPlatformSDK {
  readonly name: PlatformName = 'youtube';
  private firstFrameSent = false;
  private readySent = false;
  private cleanups: (() => void)[] = [];
  private pauseCbs: (() => void)[] = [];
  private resumeCbs: (() => void)[] = [];
  private lifecyclePaused = false;
  private visibilityBound = false;

  async init(): Promise<void> {
    // ytgame is loaded synchronously via <script src="https://www.youtube.com/game_api/v1">
  }

  private bindVisibilityOnce(): void {
    if (this.visibilityBound || typeof document === 'undefined') return;
    this.visibilityBound = true;
    const onVis = () => {
      if (document.hidden) this.emitPause();
      else this.emitResume();
    };
    document.addEventListener('visibilitychange', onVis);
    this.cleanups.push(() => document.removeEventListener('visibilitychange', onVis));
  }

  private emitPause(): void {
    if (this.lifecyclePaused) return;
    this.lifecyclePaused = true;
    for (const cb of this.pauseCbs) cb();
  }

  private emitResume(): void {
    if (!this.lifecyclePaused) return;
    this.lifecyclePaused = false;
    for (const cb of this.resumeCbs) cb();
  }

  firstFrameReady(): void {
    if (this.firstFrameSent) return;
    this.firstFrameSent = true;
    try {
      window.ytgame?.game?.firstFrameReady();
    } catch {
      // Safe no-op outside Playables sandbox
    }
  }

  gameReady(): void {
    if (this.readySent) return;
    this.readySent = true;
    try {
      window.ytgame?.game?.gameReady();
    } catch {
      // Safe no-op outside Playables sandbox
    }
  }

  isAudioEnabled(): boolean {
    try {
      return window.ytgame?.system?.isAudioEnabled() ?? true;
    } catch {
      return true;
    }
  }

  onAudioChange(cb: (enabled: boolean) => void): void {
    try {
      const unsub = window.ytgame?.system?.onAudioEnabledChange(cb);
      if (typeof unsub === 'function') this.cleanups.push(unsub);
    } catch {
      // Ignore in local test
    }
  }

  onPause(cb: () => void): void {
    this.pauseCbs.push(cb);
    this.bindVisibilityOnce();
    try {
      const unsub = window.ytgame?.system?.onPause(() => this.emitPause());
      if (typeof unsub === 'function') this.cleanups.push(unsub);
    } catch {
      // Ignore
    }
  }

  onResume(cb: () => void): void {
    this.resumeCbs.push(cb);
    this.bindVisibilityOnce();
    try {
      const unsub = window.ytgame?.system?.onResume(() => this.emitResume());
      if (typeof unsub === 'function') this.cleanups.push(unsub);
    } catch {
      // Ignore
    }
  }

  async sendScore(score: number): Promise<void> {
    try {
      await window.ytgame?.engagement?.sendScore({ value: Math.max(0, Math.floor(score)) });
    } catch {
      // Non-fatal
    }
  }

  async saveData(serialized: string): Promise<void> {
    try {
      localStorage.setItem(STORAGE_KEY, serialized);
    } catch {
      // Storage may be blocked in sandboxed iframe
    }
    try {
      await window.ytgame?.game?.saveData(serialized);
    } catch {
      // Non-fatal
    }
  }

  async loadData(): Promise<string | null> {
    try {
      const cloud = await window.ytgame?.game?.loadData();
      if (cloud && cloud.length > 0) return cloud;
    } catch {
      // Fallback to localStorage
    }
    try {
      return localStorage.getItem(STORAGE_KEY);
    } catch {
      return null;
    }
  }

  supportsInterstitialAds(): boolean {
    return typeof window !== 'undefined' && typeof window.ytgame?.ads?.requestInterstitialAd === 'function';
  }

  supportsRewardedAds(): boolean {
    return typeof window !== 'undefined' && typeof window.ytgame?.ads?.requestRewardedAd === 'function';
  }

  async showInterstitial(): Promise<void> {
    if (!this.supportsInterstitialAds()) return;
    try {
      await window.ytgame?.ads?.requestInterstitialAd();
    } catch {
      // Ad unavailable — continue smoothly
    }
  }

  async showRewarded(rewardId: string): Promise<boolean> {
    if (!this.supportsRewardedAds()) return false;
    try {
      const result = await window.ytgame!.ads!.requestRewardedAd(rewardId);
      if (result && typeof result === 'object' && 'rewardGranted' in result) {
        return (result as { rewardGranted?: unknown }).rewardGranted === true;
      }
      return false;
    } catch {
      return false;
    }
  }

  dispose(): void {
    for (const fn of this.cleanups) {
      try {
        fn();
      } catch {
        // Ignore cleanup errors
      }
    }
    this.cleanups = [];
    this.pauseCbs = [];
    this.resumeCbs = [];
    this.visibilityBound = false;
  }
}

export class PlaygamaBridgeAdapter implements IPlatformSDK {
  readonly name: PlatformName = 'playgama';
  private audioEnabled = true;
  private cleanups: (() => void)[] = [];
  private pauseCbs: (() => void)[] = [];
  private resumeCbs: (() => void)[] = [];
  private lifecyclePaused = false;
  private visibilityBound = false;
  private rewardedListenerBound = false;
  private interstitialListenerBound = false;
  private activeRewardedHandler: ((state: string) => void) | null = null;
  private activeInterstitialHandler: ((state: string) => void) | null = null;

  async init(): Promise<void> {
    try {
      await window.bridge?.initialize();
    } catch {
      // Continue safely
    }
  }

  private bindVisibilityOnce(): void {
    if (this.visibilityBound) return;
    this.visibilityBound = true;
    window.bridge?.game?.on?.('visibility_state_changed', (state) => {
      if (state === 'hidden') this.emitPause();
      else if (state === 'visible') this.emitResume();
    });
    if (typeof document !== 'undefined') {
      const onVis = () => {
        if (document.hidden) this.emitPause();
        else this.emitResume();
      };
      document.addEventListener('visibilitychange', onVis);
      this.cleanups.push(() => document.removeEventListener('visibilitychange', onVis));
    }
  }

  private emitPause(): void {
    if (this.lifecyclePaused) return;
    this.lifecyclePaused = true;
    for (const cb of this.pauseCbs) cb();
  }

  private emitResume(): void {
    if (!this.lifecyclePaused) return;
    this.lifecyclePaused = false;
    for (const cb of this.resumeCbs) cb();
  }

  firstFrameReady(): void {
    try {
      window.ytgame?.game?.firstFrameReady();
    } catch {
      // Ignore
    }
  }

  gameReady(): void {
    try {
      window.bridge?.platform?.sendMessage?.('game_ready');
      window.ytgame?.game?.gameReady();
    } catch {
      // Ignore
    }
  }

  isAudioEnabled(): boolean {
    return this.audioEnabled;
  }

  onAudioChange(cb: (enabled: boolean) => void): void {
    try {
      const unsub = window.ytgame?.system?.onAudioEnabledChange((en) => {
        this.audioEnabled = en;
        cb(en);
      });
      if (typeof unsub === 'function') this.cleanups.push(unsub);
    } catch {
      // Ignore
    }
  }

  onPause(cb: () => void): void {
    this.pauseCbs.push(cb);
    this.bindVisibilityOnce();
  }

  onResume(cb: () => void): void {
    this.resumeCbs.push(cb);
    this.bindVisibilityOnce();
  }

  async sendScore(score: number): Promise<void> {
    try {
      await window.ytgame?.engagement?.sendScore({ value: Math.max(0, Math.floor(score)) });
    } catch {
      // Ignore
    }
  }

  async saveData(serialized: string): Promise<void> {
    try {
      await window.bridge?.storage?.set?.(STORAGE_KEY, serialized);
    } catch {
      try {
        localStorage.setItem(STORAGE_KEY, serialized);
      } catch {
        // Ignore
      }
    }
  }

  async loadData(): Promise<string | null> {
    try {
      const val = await window.bridge?.storage?.get?.(STORAGE_KEY);
      if (val) return val;
    } catch {
      // Fallback
    }
    try {
      return localStorage.getItem(STORAGE_KEY);
    } catch {
      return null;
    }
  }

  supportsInterstitialAds(): boolean {
    return typeof window !== 'undefined' && typeof window.bridge?.advertisement?.showInterstitial === 'function';
  }

  supportsRewardedAds(): boolean {
    return typeof window !== 'undefined' && typeof window.bridge?.advertisement?.showRewarded === 'function';
  }

  async showInterstitial(): Promise<void> {
    if (!this.supportsInterstitialAds()) return;
    return new Promise((resolve) => {
      try {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          this.activeInterstitialHandler = null;
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(finish, 15000);

        if (window.bridge?.advertisement?.on) {
          if (!this.interstitialListenerBound) {
            this.interstitialListenerBound = true;
            window.bridge.advertisement.on('interstitial_state_changed', (state) => {
              this.activeInterstitialHandler?.(state);
            });
          }
          this.activeInterstitialHandler = (state) => {
            if (state === 'closed' || state === 'failed') finish();
          };
          window.bridge.advertisement.showInterstitial!();
        } else {
          window.bridge?.advertisement?.showInterstitial?.();
          finish();
        }
      } catch {
        resolve();
      }
    });
  }

  async showRewarded(_rewardId: string): Promise<boolean> {
    if (!this.supportsRewardedAds()) return false;
    return new Promise((resolve) => {
      try {
        let settled = false;
        const finish = (ok: boolean) => {
          if (settled) return;
          settled = true;
          this.activeRewardedHandler = null;
          clearTimeout(timer);
          resolve(ok);
        };
        // 45s timeout so standard 30s rewarded video ads never prematurely fail
        const timer = setTimeout(() => finish(false), 45000);

        if (!this.rewardedListenerBound) {
          this.rewardedListenerBound = true;
          window.bridge?.advertisement?.on?.('rewarded_state_changed', (state) => {
            this.activeRewardedHandler?.(state);
          });
        }
        this.activeRewardedHandler = (state) => {
          if (state === 'rewarded') finish(true);
          else if (state === 'closed' || state === 'failed') finish(false);
        };
        window.bridge!.advertisement!.showRewarded!();
      } catch {
        resolve(false);
      }
    });
  }

  dispose(): void {
    this.activeRewardedHandler = null;
    this.activeInterstitialHandler = null;
    for (const fn of this.cleanups) {
      try {
        fn();
      } catch {
        // Ignore
      }
    }
    this.cleanups = [];
    this.pauseCbs = [];
    this.resumeCbs = [];
    this.visibilityBound = false;
  }
}

export class LocalMockAdapter implements IPlatformSDK {
  readonly name: PlatformName = 'local';
  private firstFrameSent = false;
  private readySent = false;
  private cleanups: (() => void)[] = [];
  private pauseCbs: (() => void)[] = [];
  private resumeCbs: (() => void)[] = [];
  private lifecyclePaused = false;
  private visibilityBound = false;

  async init(): Promise<void> {
    // No external initialization required
  }

  private bindVisibilityOnce(): void {
    if (this.visibilityBound || typeof document === 'undefined') return;
    this.visibilityBound = true;
    const onVis = () => {
      if (document.hidden) this.emitPause();
      else this.emitResume();
    };
    document.addEventListener('visibilitychange', onVis);
    this.cleanups.push(() => document.removeEventListener('visibilitychange', onVis));
  }

  private emitPause(): void {
    if (this.lifecyclePaused) return;
    this.lifecyclePaused = true;
    for (const cb of this.pauseCbs) cb();
  }

  private emitResume(): void {
    if (!this.lifecyclePaused) return;
    this.lifecyclePaused = false;
    for (const cb of this.resumeCbs) cb();
  }

  firstFrameReady(): void {
    if (this.firstFrameSent) return;
    this.firstFrameSent = true;
    try {
      window.ytgame?.game?.firstFrameReady();
    } catch {
      // No-op
    }
  }

  gameReady(): void {
    if (this.readySent) return;
    this.readySent = true;
    try {
      window.ytgame?.game?.gameReady();
    } catch {
      // No-op
    }
  }

  isAudioEnabled(): boolean {
    try {
      return window.ytgame?.system?.isAudioEnabled() ?? true;
    } catch {
      return true;
    }
  }

  onAudioChange(cb: (enabled: boolean) => void): void {
    try {
      const unsub = window.ytgame?.system?.onAudioEnabledChange(cb);
      if (typeof unsub === 'function') this.cleanups.push(unsub);
    } catch {
      // Ignore
    }
  }

  onPause(cb: () => void): void {
    this.pauseCbs.push(cb);
    this.bindVisibilityOnce();
    try {
      const unsub = window.ytgame?.system?.onPause(() => this.emitPause());
      if (typeof unsub === 'function') this.cleanups.push(unsub);
    } catch {
      // Ignore
    }
  }

  onResume(cb: () => void): void {
    this.resumeCbs.push(cb);
    this.bindVisibilityOnce();
    try {
      const unsub = window.ytgame?.system?.onResume(() => this.emitResume());
      if (typeof unsub === 'function') this.cleanups.push(unsub);
    } catch {
      // Ignore
    }
  }

  async sendScore(_score: number): Promise<void> {
    // Local no-op
  }

  async saveData(serialized: string): Promise<void> {
    try {
      localStorage.setItem(STORAGE_KEY, serialized);
    } catch {
      // Ignore
    }
  }

  async loadData(): Promise<string | null> {
    try {
      return localStorage.getItem(STORAGE_KEY);
    } catch {
      return null;
    }
  }

  supportsInterstitialAds(): boolean {
    return false;
  }

  supportsRewardedAds(): boolean {
    return true;
  }

  async showInterstitial(): Promise<void> {
    // Non-blocking locally
  }

  async showRewarded(rewardId: string): Promise<boolean> {
    if (typeof document === 'undefined') return true;
    const overlay = document.getElementById('mock-ad-overlay');
    const bar = document.getElementById('mock-ad-progress');
    const desc = document.getElementById('mock-ad-desc');
    if (!overlay || !bar) return true;

    if (desc) {
      desc.textContent = `Simulated Rewarded Ad (${rewardId}) — granting reward...`;
    }
    overlay.classList.remove('hidden');
    bar.style.width = '0%';

    return new Promise((resolve) => {
      const duration = 1200;
      const start = performance.now();
      const tick = (now: number) => {
        const pct = Math.min(100, ((now - start) / duration) * 100);
        bar.style.width = `${pct.toFixed(0)}%`;
        if (pct < 100) {
          requestAnimationFrame(tick);
        } else {
          overlay.classList.add('hidden');
          resolve(true);
        }
      };
      requestAnimationFrame(tick);
    });
  }

  dispose(): void {
    for (const fn of this.cleanups) {
      try {
        fn();
      } catch {
        // Ignore
      }
    }
    this.cleanups = [];
    this.pauseCbs = [];
    this.resumeCbs = [];
    this.visibilityBound = false;
  }
}

export function createPlatformSDK(): IPlatformSDK {
  if (typeof window !== 'undefined') {
    if (window.ytgame?.IN_PLAYABLES_ENV) {
      return new YouTubePlayablesAdapter();
    }
    if (window.bridge) {
      return new PlaygamaBridgeAdapter();
    }
  }
  return new LocalMockAdapter();
}
