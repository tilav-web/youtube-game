import type { Camera } from './camera';
import type { AimStyle, FighterId, GameMode } from './types';

export interface InputCallbacks {
  getMode(): GameMode;
  getAimStyle(): AimStyle;
  isPlaying(): boolean;
  onUnlockAudio(): void;
  onLookUpdate(fighterId: FighterId, lookYaw: number, lookPitch: number): void;
  onMoveInput(fighterId: FighterId, forward: number, right: number): void;
  onThrow(fighterId: FighterId, power: number): void;
  onDodgeChange(fighterId: FighterId, active: boolean): void;
  onJump(fighterId: FighterId): void;
  onCrouchChange(fighterId: FighterId, active: boolean): void;
  onSelectWeaponIndex(index: number): void;
  onCycleWeapon(delta: 1 | -1): void;
  onTogglePause(): void;
  onPointerLockLost(): void;
}

const MAX_LOOK_YAW = 0.82;
const MIN_LOOK_PITCH = -0.34;
const MAX_LOOK_PITCH = 0.42;
const MOUSE_SENS = 0.0022;
const TOUCH_SENS = 0.0038;

/**
 * True CS2 First-Person Pointer-Lock Mouselook + Matrix Dodge + CS2 Jump/Crouch Controller:
 * - Desktop Endless: Requests Pointer Lock (hides OS cursor completely!). Crosshair stays locked
 *   dead-center; moving the mouse rotates the 3D FPS camera via raw `movementX/movementY`!
 *   Left-Click fires straight down the center crosshair; Right-Click holds Matrix Backbend;
 *   Middle-Click / Space jumps; Ctrl / C crouches; Scroll switches ammo; ESC pauses & unlocks cursor.
 * - Fallback (if Pointer Lock unavailable/blocked in sandbox): Still hides OS cursor over canvas
 *   and steers the 3D FPS camera smoothly from mouse movement!
 * - Mobile Touch: Drag anywhere on screen to rotate 3D camera around center crosshair; tap/release shoots!
 * - Keyboard-Only: W/A/S/D or Arrows rotate 3D camera, F/Enter shoots, Space jumps, Ctrl/C crouches, Shift Matrix!
 */
export class InputController {
  private canvas: HTMLCanvasElement;
  private cb: InputCallbacks;

  private keys = new Set<string>();
  private look: Record<FighterId, { yaw: number; pitch: number }> = {
    p1: { yaw: 0, pitch: -0.02 },
    p2: { yaw: 0, pitch: -0.02 },
  };

  private touchSessions = new Map<number, { fighterId: FighterId; lastX: number; lastY: number; moved: number }>();
  private btnDodge: Record<FighterId, boolean> = { p1: false, p2: false };
  private mouseDodge: Record<FighterId, boolean> = { p1: false, p2: false };
  private keyDodge: Record<FighterId, boolean> = { p1: false, p2: false };
  private btnCrouch: Record<FighterId, boolean> = { p1: false, p2: false };
  private keyCrouch: Record<FighterId, boolean> = { p1: false, p2: false };
  private touchMove = { up: false, down: false, left: false, right: false };

  private rmbPointerId: number | null = null;
  private rmbFighter: FighterId = 'p1';
  private lmbHeld: Record<FighterId, boolean> = { p1: false, p2: false };
  private lastWheelTime = 0;
  private wasPointerLocked = false;

  constructor(canvas: HTMLCanvasElement, _camera: Camera, cb: InputCallbacks) {
    this.canvas = canvas;
    this.cb = cb;

    this.bindPointerLock();
    this.bindCanvasEvents();
    this.bindKeyboardEvents();
    this.bindActionButtons();
  }

  requestPointerLock(): void {
    if (this.cb.getMode() !== 'endless') return;
    if (typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches) return;
    if (document.pointerLockElement === this.canvas) return;
    try {
      const req = this.canvas.requestPointerLock?.() as unknown as Promise<void> | undefined;
      if (req && typeof req.catch === 'function') {
        req.catch(() => {});
      }
    } catch {
      // Safe fallback when pointer lock is unavailable in a sandboxed iframe
    }
  }

  releasePointerLock(): void {
    this.wasPointerLocked = false;
    if (document.pointerLockElement === this.canvas) {
      try {
        document.exitPointerLock?.();
      } catch {
        // Ignore
      }
    }
  }

  resetLook(id?: FighterId): void {
    const ids: FighterId[] = id ? [id] : ['p1', 'p2'];
    for (const fid of ids) {
      this.look[fid] = { yaw: 0, pitch: -0.02 };
      this.cb.onLookUpdate(fid, 0, -0.02);
    }
  }

  private clampAndEmitLook(id: FighterId): void {
    const l = this.look[id];
    l.yaw = Math.max(-MAX_LOOK_YAW, Math.min(MAX_LOOK_YAW, l.yaw));
    l.pitch = Math.max(MIN_LOOK_PITCH, Math.min(MAX_LOOK_PITCH, l.pitch));
    this.cb.onLookUpdate(id, l.yaw, l.pitch);
  }

  private bindPointerLock(): void {
    document.addEventListener('pointerlockchange', () => {
      const locked = document.pointerLockElement === this.canvas;
      if (locked) {
        this.wasPointerLocked = true;
        this.lockGameKeysIfFullscreen();
      } else if (this.wasPointerLocked) {
        this.wasPointerLocked = false;
        this.unlockGameKeys();
        // Just like CS2: pressing ESC exits Pointer Lock and automatically pauses the game!
        if (this.cb.isPlaying()) {
          this.cb.onPointerLockLost();
        }
      }
    });

    // Lock WASD + Ctrl when in Fullscreen so Chrome NEVER closes the tab on Ctrl+W!
    document.addEventListener('fullscreenchange', () => {
      if (document.fullscreenElement) {
        this.lockGameKeysIfFullscreen();
      } else {
        this.unlockGameKeys();
      }
    });

    // Safety guard outside Fullscreen: prevent accidental Ctrl+W from silently closing the active match!
    window.addEventListener('beforeunload', (e) => {
      if (this.cb.isPlaying()) {
        e.preventDefault();
        e.returnValue = '';
      }
    });

    // Wire HUD Fullscreen toggle button
    document.getElementById('btn-fullscreen')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleFullscreen();
    });
  }

  private lockGameKeysIfFullscreen(): void {
    const nav = navigator as Navigator & {
      keyboard?: { lock?: (keys?: string[]) => Promise<void>; unlock?: () => void };
    };
    if (document.fullscreenElement && nav.keyboard?.lock) {
      nav.keyboard.lock(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ControlLeft', 'ControlRight']).catch(() => {});
    }
  }

  private unlockGameKeys(): void {
    const nav = navigator as Navigator & {
      keyboard?: { unlock?: () => void };
    };
    try {
      nav.keyboard?.unlock?.();
    } catch {
      // Ignore
    }
  }

  toggleFullscreen(): void {
    try {
      if (!document.fullscreenElement) {
        const req = document.documentElement.requestFullscreen?.();
        if (req && typeof req.then === 'function') {
          req.then(() => this.lockGameKeysIfFullscreen()).catch(() => {});
        }
      } else {
        document.exitFullscreen?.().catch(() => {});
      }
    } catch {
      // Safe fallback in sandboxed iframes
    }
  }

  private emitDodge(id: FighterId): void {
    const active = this.btnDodge[id] || this.mouseDodge[id] || this.keyDodge[id];
    this.cb.onDodgeChange(id, active);
    const btn = document.getElementById(id === 'p1' ? 'btn-dodge-p1' : 'btn-dodge-p2');
    btn?.classList.toggle('active', active);
  }

  private emitCrouch(id: FighterId): void {
    const active = this.btnCrouch[id] || this.keyCrouch[id];
    this.cb.onCrouchChange(id, active);
    const btn = document.getElementById(id === 'p1' ? 'btn-crouch-p1' : 'btn-crouch-p2');
    btn?.classList.toggle('active', active);
  }

  private bindActionButtons(): void {
    const wireHold = (
      elId: string,
      fighterId: FighterId,
      map: Record<FighterId, boolean>,
      emit: (id: FighterId) => void
    ) => {
      const btn = document.getElementById(elId);
      if (!btn) return;
      const start = (e: Event) => {
        e.preventDefault();
        e.stopPropagation();
        this.cb.onUnlockAudio();
        map[fighterId] = true;
        emit(fighterId);
      };
      const end = (e: Event) => {
        e.preventDefault();
        e.stopPropagation();
        map[fighterId] = false;
        emit(fighterId);
      };
      btn.addEventListener('pointerdown', start);
      btn.addEventListener('pointerup', end);
      btn.addEventListener('pointercancel', end);
      btn.addEventListener('pointerleave', end);
    };

    const wireJump = (elId: string, fighterId: FighterId) => {
      const btn = document.getElementById(elId);
      if (!btn) return;
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.cb.onUnlockAudio();
        if (this.cb.isPlaying()) {
          btn.classList.add('active');
          this.cb.onJump(fighterId);
          setTimeout(() => btn.classList.remove('active'), 140);
        }
      });
    };

    wireHold('btn-dodge-p1', 'p1', this.btnDodge, (id) => this.emitDodge(id));
    wireHold('btn-dodge-p2', 'p2', this.btnDodge, (id) => this.emitDodge(id));
    wireHold('btn-crouch-p1', 'p1', this.btnCrouch, (id) => this.emitCrouch(id));
    wireHold('btn-crouch-p2', 'p2', this.btnCrouch, (id) => this.emitCrouch(id));
    wireJump('btn-jump-p1', 'p1');
    wireJump('btn-jump-p2', 'p2');

    // Touch-only virtual D-Pad buttons for mobile WASD movement
    const wireMove = (elId: string, dir: keyof typeof this.touchMove) => {
      const btn = document.getElementById(elId);
      if (!btn) return;
      const set = (active: boolean) => (e: Event) => {
        e.preventDefault();
        e.stopPropagation();
        if (active) this.cb.onUnlockAudio();
        this.touchMove[dir] = active;
        btn.classList.toggle('active', active);
      };
      btn.addEventListener('pointerdown', set(true));
      btn.addEventListener('pointerup', set(false));
      btn.addEventListener('pointercancel', set(false));
      btn.addEventListener('pointerleave', set(false));
    };
    wireMove('btn-move-up', 'up');
    wireMove('btn-move-down', 'down');
    wireMove('btn-move-left', 'left');
    wireMove('btn-move-right', 'right');
  }

  private bindCanvasEvents(): void {
    const appEl = document.getElementById('app') ?? this.canvas;
    appEl.addEventListener('contextmenu', (e) => e.preventDefault());

    this.canvas.addEventListener(
      'wheel',
      (e) => {
        if (!this.cb.isPlaying() || this.cb.getMode() !== 'endless') return;
        e.preventDefault();
        const now = performance.now();
        if (now - this.lastWheelTime < 150) return;
        this.lastWheelTime = now;
        this.cb.onCycleWeapon(e.deltaY > 0 ? 1 : -1);
      },
      { passive: false }
    );

    // CS2 Mouselook (Pointer-Lock raw deltas OR smooth fallback when unlocked)
    window.addEventListener('mousemove', (e) => {
      if (!this.cb.isPlaying()) return;
      if (document.pointerLockElement === this.canvas) {
        this.look.p1.yaw += e.movementX * MOUSE_SENS;
        this.look.p1.pitch -= e.movementY * MOUSE_SENS;
        this.clampAndEmitLook('p1');
        return;
      }

      // Smooth cursor-less fallback if browser hasn't locked pointer yet
      if (this.cb.getMode() === 'endless') {
        const rect = this.canvas.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          const nx = Math.max(-1, Math.min(1, ((e.clientX - rect.left) / rect.width) * 2 - 1));
          const ny = Math.max(-1, Math.min(1, ((e.clientY - rect.top) / rect.height) * 2 - 1));
          this.look.p1.yaw = nx * 0.68;
          this.look.p1.pitch = -ny * 0.34;
          this.clampAndEmitLook('p1');
        }
      }
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.cb.isPlaying()) return;
      const touch = this.touchSessions.get(e.pointerId);
      if (!touch) return;

      const dx = e.clientX - touch.lastX;
      const dy = e.clientY - touch.lastY;
      touch.lastX = e.clientX;
      touch.lastY = e.clientY;
      touch.moved += Math.hypot(dx, dy);

      this.look[touch.fighterId].yaw += dx * TOUCH_SENS;
      this.look[touch.fighterId].pitch -= dy * TOUCH_SENS;
      this.clampAndEmitLook(touch.fighterId);
    });

    this.canvas.addEventListener('pointerdown', (e) => {
      if (!this.cb.isPlaying()) return;
      this.cb.onUnlockAudio();

      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const mode = this.cb.getMode();
      const fighterId: FighterId = mode === 'local2p' && sx >= rect.width * 0.5 ? 'p2' : 'p1';

      // Right Mouse Button -> Instant Matrix Backbend Dodge!
      if (e.button === 2) {
        e.preventDefault();
        this.rmbPointerId = e.pointerId;
        this.rmbFighter = fighterId;
        this.mouseDodge[fighterId] = true;
        this.emitDodge(fighterId);
        return;
      }

      // Middle Mouse Button -> CS2 Jump!
      if (e.button === 1) {
        e.preventDefault();
        this.cb.onJump(fighterId);
        return;
      }

      if (e.button !== 0) return;

      if (e.pointerType === 'mouse') {
        // Engage CS2 Pointer Lock automatically on first click if not locked yet!
        if (mode === 'endless' && document.pointerLockElement !== this.canvas) {
          this.requestPointerLock();
        }
        // Instant crisp pistol shot straight down the center crosshair (hold LMB for rapid fire!)
        this.lmbHeld[fighterId] = true;
        this.cb.onThrow(fighterId, 0.9);
      } else {
        // Mobile Touch: drag rotates camera around center crosshair, tap/release fires!
        this.canvas.setPointerCapture(e.pointerId);
        this.touchSessions.set(e.pointerId, {
          fighterId,
          lastX: e.clientX,
          lastY: e.clientY,
          moved: 0,
        });
      }
    });

    const releasePointer = (e: PointerEvent) => {
      if (e.button === 0) {
        this.lmbHeld.p1 = false;
        this.lmbHeld.p2 = false;
      }
      if (e.button === 2 || e.pointerId === this.rmbPointerId) {
        if (this.mouseDodge[this.rmbFighter]) {
          this.mouseDodge[this.rmbFighter] = false;
          this.emitDodge(this.rmbFighter);
        }
        if (e.pointerId === this.rmbPointerId) this.rmbPointerId = null;
        if (e.button === 2) return;
      }

      const touch = this.touchSessions.get(e.pointerId);
      if (!touch) return;
      this.touchSessions.delete(e.pointerId);
      if (this.cb.isPlaying()) {
        this.cb.onThrow(touch.fighterId, 0.9);
      }
    };

    this.canvas.addEventListener('pointerup', releasePointer);
    this.canvas.addEventListener('pointercancel', releasePointer);
    window.addEventListener('pointerup', (e) => {
      if (e.button === 0) {
        this.lmbHeld.p1 = false;
        this.lmbHeld.p2 = false;
      }
      if (e.button === 2 && (this.mouseDodge.p1 || this.mouseDodge.p2)) {
        this.mouseDodge.p1 = false;
        this.mouseDodge.p2 = false;
        this.rmbPointerId = null;
        this.emitDodge('p1');
        this.emitDodge('p2');
      }
    });
  }

  private isP1DodgeKey(code: string, mode: GameMode): boolean {
    return code === 'ShiftLeft' || (mode === 'endless' && code === 'ShiftRight');
  }
  private isP1CrouchKey(code: string, mode: GameMode): boolean {
    return (
      code === 'KeyC' ||
      code === 'ControlLeft' ||
      code === 'AltLeft' ||
      (mode === 'endless' && code === 'ControlRight')
    );
  }
  private isP1FireKey(code: string, mode: GameMode): boolean {
    return code === 'KeyF' || (mode === 'endless' && (code === 'Enter' || code === 'KeyJ'));
  }

  private isP2DodgeKey(code: string, mode: GameMode): boolean {
    return mode === 'local2p' && code === 'ShiftRight';
  }
  private isP2CrouchKey(code: string, mode: GameMode): boolean {
    return mode === 'local2p' && (code === 'ControlRight' || code === 'Period');
  }
  private isP2FireKey(code: string, mode: GameMode): boolean {
    return mode === 'local2p' && (code === 'Enter' || code === 'NumpadEnter');
  }

  private bindKeyboardEvents(): void {
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape' || e.code === 'KeyP') {
        if (this.cb.isPlaying()) {
          e.preventDefault();
          this.cb.onTogglePause();
        }
        return;
      }

      if (!this.cb.isPlaying()) return;
      this.cb.onUnlockAudio();

      const mode = this.cb.getMode();
      // Block browser shortcuts (Ctrl+D bookmark star, Ctrl+S save, Ctrl+A select-all, Ctrl+F find, Alt/Tab/Space/Arrows)
      // so crouching with Ctrl while moving with WASD never triggers browser popups!
      if (
        e.ctrlKey ||
        e.altKey ||
        e.code === 'Space' ||
        e.code === 'Tab' ||
        e.code === 'ControlLeft' ||
        e.code === 'ControlRight' ||
        e.code === 'ArrowUp' ||
        e.code === 'ArrowDown' ||
        e.code === 'ArrowLeft' ||
        e.code === 'ArrowRight'
      ) {
        e.preventDefault();
      }

      const isRepeat = e.repeat;
      this.keys.add(e.code);

      if (e.code === 'Digit1') this.cb.onSelectWeaponIndex(0);
      if (e.code === 'Digit2') this.cb.onSelectWeaponIndex(1);
      if (e.code === 'Digit3') this.cb.onSelectWeaponIndex(2);
      if (e.code === 'Digit4') this.cb.onSelectWeaponIndex(3);
      if (e.code === 'KeyQ' && mode === 'endless') this.cb.onCycleWeapon(1);

      if (!isRepeat && e.code === 'Space') this.cb.onJump('p1');
      if (!isRepeat && mode === 'local2p' && (e.code === 'Slash' || e.code === 'Numpad0')) this.cb.onJump('p2');

      if (this.isP1CrouchKey(e.code, mode)) {
        this.keyCrouch.p1 = true;
        this.emitCrouch('p1');
      }
      if (this.isP2CrouchKey(e.code, mode)) {
        this.keyCrouch.p2 = true;
        this.emitCrouch('p2');
      }

      if (this.isP1DodgeKey(e.code, mode)) {
        this.keyDodge.p1 = true;
        this.emitDodge('p1');
      }
      if (this.isP2DodgeKey(e.code, mode)) {
        this.keyDodge.p2 = true;
        this.emitDodge('p2');
      }

      if (!isRepeat && this.isP1FireKey(e.code, mode)) {
        this.cb.onThrow('p1', 0.9);
      }
      if (!isRepeat && this.isP2FireKey(e.code, mode)) {
        this.cb.onThrow('p2', 0.9);
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      const mode = this.cb.getMode();

      const p1DodgeHeld = Array.from(this.keys).some((k) => this.isP1DodgeKey(k, mode));
      if (this.keyDodge.p1 !== p1DodgeHeld) {
        this.keyDodge.p1 = p1DodgeHeld;
        this.emitDodge('p1');
      }
      const p2DodgeHeld = Array.from(this.keys).some((k) => this.isP2DodgeKey(k, mode));
      if (this.keyDodge.p2 !== p2DodgeHeld) {
        this.keyDodge.p2 = p2DodgeHeld;
        this.emitDodge('p2');
      }

      const p1CrouchHeld = Array.from(this.keys).some((k) => this.isP1CrouchKey(k, mode));
      if (this.keyCrouch.p1 !== p1CrouchHeld) {
        this.keyCrouch.p1 = p1CrouchHeld;
        this.emitCrouch('p1');
      }
      const p2CrouchHeld = Array.from(this.keys).some((k) => this.isP2CrouchKey(k, mode));
      if (this.keyCrouch.p2 !== p2CrouchHeld) {
        this.keyCrouch.p2 = p2CrouchHeld;
        this.emitCrouch('p2');
      }
    });

    window.addEventListener('blur', () => this.resetAll());
  }

  update(dt: number): void {
    if (!this.cb.isPlaying()) return;
    const mode = this.cb.getMode();
    const turnRate = 0.78;

    // 1. CS2 WASD Movement for P1 (plus Mobile Touch D-Pad)
    const p1Fwd =
      (this.keys.has('KeyW') || this.touchMove.up ? 1 : 0) -
      (this.keys.has('KeyS') || this.touchMove.down ? 1 : 0);
    const p1Right =
      (this.keys.has('KeyD') || this.touchMove.right ? 1 : 0) -
      (this.keys.has('KeyA') || this.touchMove.left ? 1 : 0);
    this.cb.onMoveInput('p1', p1Fwd, p1Right);

    if (mode === 'endless') {
      // Keyboard-only fallback: Arrow keys rotate CS2 camera while WASD walks!
      let yawDelta = 0;
      let pitchDelta = 0;
      if (this.keys.has('ArrowLeft')) yawDelta -= 1;
      if (this.keys.has('ArrowRight')) yawDelta += 1;
      if (this.keys.has('ArrowUp')) pitchDelta += 1;
      if (this.keys.has('ArrowDown')) pitchDelta -= 1;
      if (yawDelta !== 0 || pitchDelta !== 0) {
        this.look.p1.yaw += yawDelta * turnRate * dt;
        this.look.p1.pitch += pitchDelta * turnRate * dt;
        this.clampAndEmitLook('p1');
      }
    } else {
      // 1v1 Local Split-Screen: Arrows move P2 (WASD moves P1)
      const p2Fwd = (this.keys.has('ArrowUp') ? 1 : 0) - (this.keys.has('ArrowDown') ? 1 : 0);
      const p2Right = (this.keys.has('ArrowRight') ? 1 : 0) - (this.keys.has('ArrowLeft') ? 1 : 0);
      this.cb.onMoveInput('p2', p2Fwd, p2Right);
    }

    // Hold-to-fire rapid pistol cadence (LMB or Fire key held)
    if (this.lmbHeld.p1 || Array.from(this.keys).some((k) => this.isP1FireKey(k, mode))) {
      this.cb.onThrow('p1', 0.9);
    }
    if (mode === 'local2p' && (this.lmbHeld.p2 || Array.from(this.keys).some((k) => this.isP2FireKey(k, mode)))) {
      this.cb.onThrow('p2', 0.9);
    }
  }

  resetAll(): void {
    this.touchSessions.clear();
    this.keys.clear();
    this.lmbHeld.p1 = false;
    this.lmbHeld.p2 = false;
    this.touchMove = { up: false, down: false, left: false, right: false };
    this.cb.onMoveInput('p1', 0, 0);
    this.cb.onMoveInput('p2', 0, 0);
    this.btnDodge.p1 = false;
    this.btnDodge.p2 = false;
    this.mouseDodge.p1 = false;
    this.mouseDodge.p2 = false;
    this.keyDodge.p1 = false;
    this.keyDodge.p2 = false;
    this.btnCrouch.p1 = false;
    this.btnCrouch.p2 = false;
    this.keyCrouch.p1 = false;
    this.keyCrouch.p2 = false;
    this.rmbPointerId = null;
    this.emitDodge('p1');
    this.emitDodge('p2');
    this.emitCrouch('p1');
    this.emitCrouch('p2');
  }
}
