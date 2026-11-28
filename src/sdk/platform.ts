import type { IPlatformSDK, PlatformName } from './types';

const STORAGE_KEY = 'matrix_spear_save_v1';

class YouTubePlayablesAdapter implements IPlatformSDK {
  readonly name: PlatformName = 'youtube';
  private firstFrameSent = false;
  private readySent = false;

  async init(): Promise<void> {
    // ytgame is loaded synchronously via <script src="https://www.youtube.com/game_api/v1">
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
      window.ytgame?.system?.onAudioEnabledChange(cb);
    } catch {
      // Ignore in local test
    }
  }

  onPause(cb: () => void): void {
    try {
      window.ytgame?.system?.onPause(cb);
    } catch {
      // Ignore
    }
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) cb();
    });
  }

  onResume(cb: () => void): void {
    try {
      window.ytgame?.system?.onResume(cb);
    } catch {
      // Ignore
    }
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) cb();
    });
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

  async showInterstitial(): Promise<void> {
    try {
      await window.ytgame?.ads?.requestInterstitialAd();
    } catch {
      // Ad unavailable or not enrolled in pilot yet — continue smoothly
    }
  }

  async showRewarded(rewardId: string): Promise<boolean> {
    try {
      if (!window.ytgame?.ads?.requestRewardedAd) return false;
      const result = await window.ytgame.ads.requestRewardedAd(rewardId);
      if (result && typeof result === 'object' && 'rewardGranted' in result) {
        return Boolean((result as { rewardGranted?: boolean }).rewardGranted);
      }
      return true;
    } catch {
      return false;
    }
  }
}

class PlaygamaBridgeAdapter implements IPlatformSDK {
  readonly name: PlatformName = 'playgama';
  private audioEnabled = true;

  async init(): Promise<void> {
    try {
      await window.bridge?.initialize();
    } catch {
      // Continue safely
    }
  }

  firstFrameReady(): void {
    // Also notify ytgame if Playgama runs inside YouTube Playables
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
      window.ytgame?.system?.onAudioEnabledChange((en) => {
        this.audioEnabled = en;
        cb(en);
      });
    } catch {
      // Ignore
    }
  }

  onPause(cb: () => void): void {
    window.bridge?.game?.on?.('visibility_state_changed', (state) => {
      if (state === 'hidden') cb();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) cb();
    });
  }

  onResume(cb: () => void): void {
    window.bridge?.game?.on?.('visibility_state_changed', (state) => {
      if (state === 'visible') cb();
    });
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

  async showInterstitial(): Promise<void> {
    try {
      window.bridge?.advertisement?.showInterstitial?.();
    } catch {
      // Ignore
    }
  }

  async showRewarded(_rewardId: string): Promise<boolean> {
    return new Promise((resolve) => {
      try {
        if (!window.bridge?.advertisement?.showRewarded) {
          resolve(false);
          return;
        }
        let settled = false;
        const finish = (ok: boolean) => {
          if (!settled) {
            settled = true;
            resolve(ok);
          }
        };
        window.bridge.advertisement.on?.('rewarded_state_changed', (state) => {
          if (state === 'rewarded') finish(true);
          else if (state === 'closed' || state === 'failed') finish(false);
        });
        window.bridge.advertisement.showRewarded();
        setTimeout(() => finish(false), 15000);
      } catch {
        resolve(false);
      }
    });
  }
}

class LocalMockAdapter implements IPlatformSDK {
  readonly name: PlatformName = 'local';
  private firstFrameSent = false;
  private readySent = false;

  async init(): Promise<void> {
    // No external initialization required
  }

  firstFrameReady(): void {
    if (this.firstFrameSent) return;
    this.firstFrameSent = true;
    // Still forward to ytgame so YouTube Playables Test Suite detects lifecycle hooks locally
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
      window.ytgame?.system?.onAudioEnabledChange(cb);
    } catch {
      // Ignore
    }
  }

  onPause(cb: () => void): void {
    try {
      window.ytgame?.system?.onPause(cb);
    } catch {
      // Ignore
    }
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) cb();
    });
  }

  onResume(cb: () => void): void {
    try {
      window.ytgame?.system?.onResume(cb);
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

  async showInterstitial(): Promise<void> {
    // Non-blocking locally
  }

  async showRewarded(rewardId: string): Promise<boolean> {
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
