import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalMockAdapter, PlaygamaBridgeAdapter, YouTubePlayablesAdapter } from '../../sdk/platform';

function installMockDom() {
  const listeners = new Map<string, Set<EventListener>>();
  const docState = { hidden: false };

  const mockDocument = {
    get hidden() {
      return docState.hidden;
    },
    addEventListener(type: string, cb: EventListener) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(cb);
    },
    removeEventListener(type: string, cb: EventListener) {
      listeners.get(type)?.delete(cb);
    },
    dispatch(type: string) {
      for (const cb of listeners.get(type) ?? []) cb({} as Event);
    },
    getListenerCount(type: string) {
      return listeners.get(type)?.size ?? 0;
    },
    setHidden(v: boolean) {
      docState.hidden = v;
      this.dispatch('visibilitychange');
    },
  };

  vi.stubGlobal('document', mockDocument);
  return mockDocument;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Platform SDK Adapters (YouTube Playables, Playgama, Local)', () => {
  it('LocalMockAdapter resumes audio properly when returning to tab (fixes permanent mute bug!)', () => {
    const doc = installMockDom();
    vi.stubGlobal('window', {});

    const sdk = new LocalMockAdapter();
    let paused = false;
    sdk.onPause(() => {
      paused = true;
    });
    sdk.onResume(() => {
      paused = false;
    });

    doc.setHidden(true);
    expect(paused).toBe(true);

    doc.setHidden(false);
    expect(paused).toBe(false);

    sdk.dispose();
    expect(doc.getListenerCount('visibilitychange')).toBe(0);
  });

  it('YouTubePlayablesAdapter reports supportsRewardedAds=false when ytgame.ads is absent and enforces strict rewardGranted', async () => {
    installMockDom();
    vi.stubGlobal('window', {
      ytgame: {
        IN_PLAYABLES_ENV: true,
        game: { firstFrameReady: vi.fn(), gameReady: vi.fn() },
        system: { isAudioEnabled: () => true },
      },
    });

    const sdkNoAds = new YouTubePlayablesAdapter();
    expect(sdkNoAds.supportsRewardedAds()).toBe(false);
    expect(sdkNoAds.supportsInterstitialAds()).toBe(false);
    expect(await sdkNoAds.showRewarded('revive')).toBe(false);

    // When ads API exists but resolves with empty/non-granted payload -> MUST return false!
    vi.stubGlobal('window', {
      ytgame: {
        IN_PLAYABLES_ENV: true,
        ads: {
          requestRewardedAd: vi.fn().mockResolvedValueOnce({}).mockResolvedValueOnce({ rewardGranted: true }),
          requestInterstitialAd: vi.fn().mockResolvedValue(undefined),
        },
      },
    });
    const sdkWithAds = new YouTubePlayablesAdapter();
    expect(sdkWithAds.supportsRewardedAds()).toBe(true);
    expect(await sdkWithAds.showRewarded('test')).toBe(false);
    expect(await sdkWithAds.showRewarded('test')).toBe(true);
    sdkWithAds.dispose();
  });

  it('PlaygamaBridgeAdapter binds rewarded_state_changed listener only ONCE across multiple ads', async () => {
    installMockDom();
    let boundCount = 0;
    let stateCallback: ((state: string) => void) | null = null;

    vi.stubGlobal('window', {
      bridge: {
        initialize: vi.fn().mockResolvedValue(undefined),
        advertisement: {
          on: vi.fn((event: string, cb: (s: string) => void) => {
            if (event === 'rewarded_state_changed') {
              boundCount++;
              stateCallback = cb;
            }
          }),
          showRewarded: vi.fn(() => {
            queueMicrotask(() => stateCallback?.('rewarded'));
          }),
        },
      },
    });

    const sdk = new PlaygamaBridgeAdapter();
    expect(sdk.supportsRewardedAds()).toBe(true);
    expect(await sdk.showRewarded('r1')).toBe(true);
    expect(await sdk.showRewarded('r2')).toBe(true);
    expect(await sdk.showRewarded('r3')).toBe(true);
    expect(boundCount).toBe(1);
    sdk.dispose();
  });
});
