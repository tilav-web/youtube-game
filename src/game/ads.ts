import type { IPlatformSDK } from '../sdk/types';

export interface AdLifecycleHooks {
  onBeforeAd(): void;
  onAfterAd(stillSameSession: boolean): void;
}

/**
 * Centralizes Rewarded & Interstitial ad execution with:
 * - Re-entrancy lock (`isInFlight`) preventing double-click infinite credit exploits
 * - Session token guard so navigating to Menu/Restart mid-ad never corrupts the new state
 * - Mandatory pause, audio mute, and pointer-lock release before showing any ad
 * - Capability detection so unsupported platforms (e.g. YouTube Playables) hide dead [AD] buttons
 */
export class AdManager {
  private inFlight = false;
  private sessionToken = 0;

  constructor(private sdk: IPlatformSDK) {}

  get isInFlight(): boolean {
    return this.inFlight;
  }

  get supportsRewarded(): boolean {
    return this.sdk.supportsRewardedAds();
  }

  get supportsInterstitial(): boolean {
    return this.sdk.supportsInterstitialAds();
  }

  invalidateSession(): void {
    this.sessionToken += 1;
  }

  async runRewarded(
    rewardId: string,
    hooks: AdLifecycleHooks
  ): Promise<{ granted: boolean; stillSameSession: boolean }> {
    if (this.inFlight || !this.supportsRewarded) {
      return { granted: false, stillSameSession: true };
    }

    const token = this.sessionToken;
    this.inFlight = true;
    hooks.onBeforeAd();

    let granted = false;
    try {
      granted = await this.sdk.showRewarded(rewardId);
    } catch {
      granted = false;
    } finally {
      this.inFlight = false;
      const stillSameSession = token === this.sessionToken;
      hooks.onAfterAd(stillSameSession);
    }

    const stillSameSession = token === this.sessionToken;
    return { granted: stillSameSession && granted, stillSameSession };
  }

  async runInterstitial(hooks: AdLifecycleHooks): Promise<boolean> {
    if (this.inFlight || !this.supportsInterstitial) {
      return false;
    }

    const token = this.sessionToken;
    this.inFlight = true;
    hooks.onBeforeAd();

    try {
      await this.sdk.showInterstitial();
    } catch {
      // Continue smoothly on failure
    } finally {
      this.inFlight = false;
      hooks.onAfterAd(token === this.sessionToken);
    }

    return token === this.sessionToken;
  }
}
