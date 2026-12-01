import { afterEach, describe, expect, it, vi } from 'vitest';
import type { IPlatformSDK } from '../../sdk/types';
import { AdManager } from '../ads';
import { InputController } from '../input';
import { createDefaultSave, deserializeSave, serializeSave } from '../weapons';

function createMiniEventTarget() {
  const map = new Map<string, Set<EventListener>>();
  return {
    addEventListener(type: string, cb: EventListener) {
      if (!map.has(type)) map.set(type, new Set());
      map.get(type)!.add(cb);
    },
    removeEventListener(type: string, cb: EventListener) {
      map.get(type)?.delete(cb);
    },
    emit(type: string, ev: Record<string, unknown>) {
      const event = { preventDefault: vi.fn(), stopPropagation: vi.fn(), ...ev };
      for (const cb of map.get(type) ?? []) cb(event as unknown as Event);
      return event;
    },
    listenerCount(type: string) {
      return map.get(type)?.size ?? 0;
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('AdManager Re-entrancy Lock & Session Safety', () => {
  it('blocks double-click rewarded ad exploits and invalidates stale ads after menu/restart', async () => {
    let resolveAd!: (v: boolean) => void;
    const showRewarded = vi.fn(
      () =>
        new Promise<boolean>((res) => {
          resolveAd = res;
        })
    );
    const mockSdk = {
      supportsRewardedAds: () => true,
      supportsInterstitialAds: () => true,
      showRewarded,
      showInterstitial: vi.fn().mockResolvedValue(undefined),
    } as unknown as IPlatformSDK;

    const ads = new AdManager(mockSdk);
    let beforeCalls = 0;
    let afterCalls = 0;
    const hooks = {
      onBeforeAd: () => {
        beforeCalls++;
      },
      onAfterAd: () => {
        afterCalls++;
      },
    };

    // Double-click simultaneously!
    const p1 = ads.runRewarded('double_coins', hooks);
    const p2 = ads.runRewarded('double_coins', hooks);

    expect(ads.isInFlight).toBe(true);
    expect(showRewarded).toHaveBeenCalledTimes(1);
    expect(await p2).toEqual({ granted: false, stillSameSession: true });

    // Simulate user navigating to menu while ad is still pending
    ads.invalidateSession();
    resolveAd(true);

    const res1 = await p1;
    expect(res1.granted).toBe(false);
    expect(res1.stillSameSession).toBe(false);
    expect(ads.isInFlight).toBe(false);
    expect(beforeCalls).toBe(1);
    expect(afterCalls).toBe(1);
  });
});

describe('InputController Pause Toggle & Mobile Touch Firing', () => {
  it('toggles pause with ESC/KeyP from BOTH playing and paused states and cleans up on dispose()', () => {
    const winTarget = createMiniEventTarget();
    const docTarget = createMiniEventTarget();
    const canvasTarget = {
      ...createMiniEventTarget(),
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }),
      setPointerCapture: vi.fn(),
    };

    vi.stubGlobal('window', {
      ...winTarget,
      matchMedia: () => ({ matches: false }),
    });
    vi.stubGlobal('document', {
      ...docTarget,
      pointerLockElement: null,
      fullscreenElement: null,
      getElementById: () => null,
    });

    let state: 'playing' | 'paused' = 'playing';
    let toggleCount = 0;
    let throwCount = 0;
    let holdRepeatCount = 0;
    let secondaryCount = 0;
    let quickSwitchCount = 0;
    let dodgeActive = false;
    const holdTransitions: Array<[boolean, boolean]> = [];

    const input = new InputController(canvasTarget as unknown as HTMLCanvasElement, {
      isPlaying: () => state === 'playing',
      isPaused: () => state === 'paused',
      onUnlockAudio: vi.fn(),
      onLookUpdate: vi.fn(),
      onMoveInput: vi.fn(),
      onThrow: (_power, isHoldRepeat) => {
        throwCount++;
        if (isHoldRepeat) holdRepeatCount++;
      },
      onSecondaryAttack: () => {
        secondaryCount++;
      },
      onAttackHoldChange: (p, s) => {
        holdTransitions.push([p, s]);
      },
      onDodgeChange: (active) => {
        dodgeActive = active;
      },
      onJump: vi.fn(),
      onCrouchChange: vi.fn(),
      onSelectWeaponIndex: vi.fn(),
      onCycleWeapon: vi.fn(),
      onQuickSwitch: () => {
        quickSwitchCount++;
      },
      onRequestLaserAd: vi.fn(),
      onTogglePause: () => {
        toggleCount++;
        state = state === 'playing' ? 'paused' : 'playing';
      },
      onPointerLockLost: vi.fn(),
    });

    // ESC pauses when playing
    winTarget.emit('keydown', { code: 'Escape' });
    expect(state).toBe('paused');
    expect(toggleCount).toBe(1);

    // ESC unpauses when paused (regression test for old dead unpause branch!)
    winTarget.emit('keydown', { code: 'Escape' });
    expect(state).toBe('playing');
    expect(toggleCount).toBe(2);

    // KeyP also pauses & resumes
    winTarget.emit('keydown', { code: 'KeyP' });
    expect(state).toBe('paused');
    winTarget.emit('keydown', { code: 'KeyP' });
    expect(state).toBe('playing');

    // Mobile touch drag (>= 10px) MUST NOT fire weapon on release!
    canvasTarget.emit('pointerdown', { pointerType: 'touch', button: 0, pointerId: 1, clientX: 200, clientY: 200 });
    canvasTarget.emit('pointermove', { pointerType: 'touch', pointerId: 1, clientX: 250, clientY: 210 });
    canvasTarget.emit('pointerup', { pointerType: 'touch', button: 0, pointerId: 1, clientX: 250, clientY: 210 });
    expect(throwCount).toBe(0);

    // OS pointercancel MUST NOT fire weapon even if finger didn't move!
    canvasTarget.emit('pointerdown', { pointerType: 'touch', button: 0, pointerId: 2, clientX: 200, clientY: 200 });
    canvasTarget.emit('pointercancel', { pointerType: 'touch', button: 0, pointerId: 2, clientX: 200, clientY: 200 });
    expect(throwCount).toBe(0);

    // Deliberate short stationary tap (< 10px) fires once
    canvasTarget.emit('pointerdown', { pointerType: 'touch', button: 0, pointerId: 3, clientX: 200, clientY: 200 });
    canvasTarget.emit('pointerup', { pointerType: 'touch', button: 0, pointerId: 3, clientX: 202, clientY: 201 });
    expect(throwCount).toBe(1);

    // RMB triggers CS2 secondary attack (Knife Heavy Stab / Grenade Short Toss) and MUST NOT trigger Matrix dodge!
    holdTransitions.length = 0;
    canvasTarget.emit('pointerdown', { pointerType: 'mouse', button: 2, pointerId: 4, clientX: 400, clientY: 300 });
    expect(secondaryCount).toBe(1);
    expect(dodgeActive).toBe(false);
    // Holding LMB while RMB is held transitions cleanly to both-held (CS2 mid-throw) and releases once cleanly!
    canvasTarget.emit('pointerdown', { pointerType: 'mouse', button: 0, pointerId: 4, clientX: 400, clientY: 300 });
    canvasTarget.emit('pointerup', { pointerType: 'mouse', button: 0, pointerId: 4, clientX: 400, clientY: 300 });
    canvasTarget.emit('pointerup', { pointerType: 'mouse', button: 2, pointerId: 4, clientX: 400, clientY: 300 });
    winTarget.emit('pointerup', { pointerType: 'mouse', button: 2, pointerId: 4, clientX: 400, clientY: 300 });
    expect(holdTransitions).toEqual([
      [false, true],
      [true, true],
      [false, true],
      [false, false],
    ]);

    // Shift triggers Matrix Bullet-Time cleanly
    winTarget.emit('keydown', { code: 'ShiftLeft' });
    expect(dodgeActive).toBe(true);
    winTarget.emit('keyup', { code: 'ShiftLeft' });
    expect(dodgeActive).toBe(false);

    // KeyF MUST NOT fire (avoid accidental misfires next to WASD / CS2 inspect key!)
    const throwsBeforeF = throwCount;
    winTarget.emit('keydown', { code: 'KeyF', repeat: false });
    winTarget.emit('keyup', { code: 'KeyF' });
    expect(throwCount).toBe(throwsBeforeF);

    // CS2 Q key triggers Last-Weapon Quick-Switch (non-repeating)
    winTarget.emit('keydown', { code: 'KeyQ', repeat: false });
    winTarget.emit('keydown', { code: 'KeyQ', repeat: true });
    expect(quickSwitchCount).toBe(1);

    // Regression: sticky LMB must NEVER persist across mousemove(buttons=0), pointercancel(button=-1), or pointerlockchange!
    const beforeHoldRepeats = holdRepeatCount;
    canvasTarget.emit('pointerdown', { pointerType: 'mouse', button: 0, pointerId: 9, clientX: 500, clientY: 300 });
    input.update(0.016);
    expect(holdRepeatCount).toBe(beforeHoldRepeats + 1);

    // Case A: missed pointerup -> mousemove reports buttons === 0 -> immediately clears stuck LMB!
    winTarget.emit('mousemove', { clientX: 510, clientY: 300, movementX: 10, movementY: 0, buttons: 0 });
    input.update(0.016);
    expect(holdRepeatCount).toBe(beforeHoldRepeats + 1);

    // Case B: pointercancel with button === -1 clears mouse LMB hold cleanly!
    canvasTarget.emit('pointerdown', { pointerType: 'mouse', button: 0, pointerId: 10, clientX: 500, clientY: 300 });
    canvasTarget.emit('pointercancel', { pointerType: 'mouse', button: -1, pointerId: 10 });
    input.update(0.016);
    expect(holdRepeatCount).toBe(beforeHoldRepeats + 1);

    // Case C: Chrome pointerlockchange transition clears LMB hold cleanly!
    canvasTarget.emit('pointerdown', { pointerType: 'mouse', button: 0, pointerId: 11, clientX: 500, clientY: 300 });
    docTarget.emit('pointerlockchange', {});
    input.update(0.016);
    expect(holdRepeatCount).toBe(beforeHoldRepeats + 1);

    // dispose() removes all window & document listeners cleanly
    input.dispose();
    expect(winTarget.listenerCount('keydown')).toBe(0);
    expect(winTarget.listenerCount('mousemove')).toBe(0);
    expect(winTarget.listenerCount('mouseup')).toBe(0);
    expect(docTarget.listenerCount('pointerlockchange')).toBe(0);
  });

  it('scales CS2 pointer-lock mouselook by 0.10-8.00 sensitivity, supports [/] hotkeys, and persists SaveData', () => {
    const winTarget = createMiniEventTarget();
    const docTarget = createMiniEventTarget();
    const canvasTarget = {
      ...createMiniEventTarget(),
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }),
      setPointerCapture: vi.fn(),
    };

    vi.stubGlobal('window', {
      ...winTarget,
      matchMedia: () => ({ matches: false }),
    });
    vi.stubGlobal('document', {
      ...docTarget,
      pointerLockElement: canvasTarget,
      fullscreenElement: null,
      getElementById: () => null,
    });

    let lastYaw = 0;
    const sensDeltas: number[] = [];

    const input = new InputController(canvasTarget as unknown as HTMLCanvasElement, {
      isPlaying: () => true,
      isPaused: () => false,
      onUnlockAudio: vi.fn(),
      onLookUpdate: (yaw) => {
        lastYaw = yaw;
      },
      onMoveInput: vi.fn(),
      onThrow: vi.fn(),
      onDodgeChange: vi.fn(),
      onJump: vi.fn(),
      onCrouchChange: vi.fn(),
      onSelectWeaponIndex: vi.fn(),
      onCycleWeapon: vi.fn(),
      onAdjustSensitivity: (d) => sensDeltas.push(d),
      onRequestLaserAd: vi.fn(),
      onTogglePause: vi.fn(),
      onPointerLockLost: vi.fn(),
    });

    // Clamps CS2 range [0.10 .. 8.00]
    input.setSensitivity(0.01);
    expect(input.getSensitivity()).toBe(0.1);
    input.setSensitivity(15);
    expect(input.getSensitivity()).toBe(8.0);

    // Turning at 2.00 sens turns exactly 2x further than 1.00 sens for identical mouse delta
    input.resetLook();
    input.setSensitivity(1.0);
    winTarget.emit('mousemove', { movementX: 100, movementY: 0, buttons: 0 });
    const yawAt1 = lastYaw;

    input.resetLook();
    input.setSensitivity(2.0);
    winTarget.emit('mousemove', { movementX: 100, movementY: 0, buttons: 0 });
    expect(lastYaw).toBeCloseTo(yawAt1 * 2, 5);

    // Live CS2 sensitivity hotkeys ([ / ] and - / =)
    winTarget.emit('keydown', { code: 'BracketLeft' });
    winTarget.emit('keydown', { code: 'BracketRight' });
    expect(sensDeltas).toEqual([-0.1, 0.1]);

    // Persistence across SaveData serialization
    const save = createDefaultSave();
    save.mouseSensitivity = 3.45;
    expect(deserializeSave(serializeSave(save)).mouseSensitivity).toBe(3.45);

    input.dispose();
  });
});
