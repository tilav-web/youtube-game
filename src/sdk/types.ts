export type PlatformName = 'youtube' | 'playgama' | 'local';

export interface IPlatformSDK {
  readonly name: PlatformName;
  init(): Promise<void>;
  firstFrameReady(): void;
  gameReady(): void;
  isAudioEnabled(): boolean;
  onAudioChange(cb: (enabled: boolean) => void): void;
  onPause(cb: () => void): void;
  onResume(cb: () => void): void;
  sendScore(score: number): Promise<void>;
  saveData(serialized: string): Promise<void>;
  loadData(): Promise<string | null>;
  supportsInterstitialAds(): boolean;
  supportsRewardedAds(): boolean;
  showInterstitial(): Promise<void>;
  showRewarded(rewardId: string): Promise<boolean>;
  dispose(): void;
}

export interface YTGameGlobal {
  IN_PLAYABLES_ENV?: boolean;
  game?: {
    firstFrameReady(): void;
    gameReady(): void;
    saveData(data: string): Promise<void>;
    loadData(): Promise<string>;
  };
  system?: {
    isAudioEnabled(): boolean;
    onAudioEnabledChange(cb: (isEnabled: boolean) => void): () => void;
    onPause(cb: () => void): () => void;
    onResume(cb: () => void): () => void;
  };
  engagement?: {
    sendScore(score: { value: number }): Promise<void>;
  };
  ads?: {
    requestInterstitialAd(): Promise<unknown>;
    requestRewardedAd(rewardId: string): Promise<{ rewardGranted?: boolean } | unknown>;
  };
}

export interface PlaygamaBridgeGlobal {
  initialize(): Promise<void>;
  platform?: {
    sendMessage?(message: string): void;
  };
  game?: {
    on?(event: string, cb: (state: string) => void): void;
  };
  advertisement?: {
    showInterstitial?(): void;
    showRewarded?(): void;
    on?(event: string, cb: (state: string) => void): void;
  };
  storage?: {
    get?(key: string): Promise<string | null>;
    set?(key: string, value: string): Promise<void>;
  };
}

declare global {
  interface Window {
    ytgame?: YTGameGlobal;
    bridge?: PlaygamaBridgeGlobal;
  }
}
