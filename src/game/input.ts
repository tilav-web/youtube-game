import { MAX_MOUSE_SENSITIVITY, MIN_MOUSE_SENSITIVITY } from './weapons';

export interface InputCallbacks {
  isPlaying(): boolean;
  isPaused(): boolean;
  onUnlockAudio(): void;
  onLookUpdate(lookYaw: number, lookPitch: number): void;
  onMoveInput(forward: number, right: number): void;
  onThrow(power: number, isHoldRepeat?: boolean): void;
  onSecondaryAttack?(isHoldRepeat?: boolean): void;
  onAttackHoldChange?(primaryHeld: boolean, secondaryHeld: boolean): void;
  onDodgeChange(active: boolean): void;
  onJump(): void;
  onCrouchChange(active: boolean): void;
  onSelectWeaponIndex(index: number): void;
  onCycleWeapon(delta: 1 | -1): void;
  onQuickSwitch?(): void;
  onReload?(): void;
  onAdjustSensitivity?(delta: number): void;
  onRequestLaserAd(): void;
  onTogglePause(): void;
  onPointerLockLost(): void;
}

const MIN_LOOK_PITCH = -0.52;
const MAX_LOOK_PITCH = 0.55;
const BASE_MOUSE_SENS = 0.0022;
const BASE_TOUCH_SENS = 0.0042;
const TAP_MAX_MOVE_PX = 10;

function normalizeAngle(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export class InputController {
  private canvas: HTMLCanvasElement;
  private cb: InputCallbacks;
  private cleanups: (() => void)[] = [];

  private keys = new Set<string>();
  private look = { yaw: 0, pitch: -0.02 };
  private sensitivity = 1.0;

  private touchSessions = new Map<number, { lastX: number; lastY: number; moved: number }>();
  private btnDodge = false;
  private keyDodge = false;
  private btnCrouch = false;
  private keyCrouch = false;
  private btnFire = false;
  private keyFire = false;
  private lmbHeld = false;
  private rmbHeld = false;
  private lastPrimaryHeld = false;
  private lastSecondaryHeld = false;

  private joystickPointerId: number | null = null;
  private joystickVec = { forward: 0, right: 0 };

  private lastWheelTime = 0;
  private wasPointerLocked = false;

  constructor(canvas: HTMLCanvasElement, cb: InputCallbacks) {
    this.canvas = canvas;
    this.cb = cb;

    this.bindPointerLock();
    this.bindCanvasEvents();
    this.bindKeyboardEvents();
    this.bindTouchControls();
  }

  private listen<K extends keyof WindowEventMap>(
    target: Window,
    type: K,
    handler: (ev: WindowEventMap[K]) => void,
    options?: AddEventListenerOptions
  ): void;
  private listen<K extends keyof DocumentEventMap>(
    target: Document,
    type: K,
    handler: (ev: DocumentEventMap[K]) => void,
    options?: AddEventListenerOptions
  ): void;
  private listen<K extends keyof HTMLElementEventMap>(
    target: HTMLElement,
    type: K,
    handler: (ev: HTMLElementEventMap[K]) => void,
    options?: AddEventListenerOptions
  ): void;
  private listen(
    target: EventTarget,
    type: string,
    handler: EventListenerOrEventListenerObject,
    options?: AddEventListenerOptions
  ): void {
    target.addEventListener(type, handler, options);
    this.cleanups.push(() => target.removeEventListener(type, handler, options));
  }

  setSensitivity(mult: number): void {
    this.sensitivity = Math.max(MIN_MOUSE_SENSITIVITY, Math.min(MAX_MOUSE_SENSITIVITY, mult));
  }

  getSensitivity(): number {
    return this.sensitivity;
  }

  requestPointerLock(): void {
    if (typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches) return;
    if (typeof document === 'undefined' || document.pointerLockElement === this.canvas) return;
    try {
      // Request CS2-style Raw Input (unadjustedMovement: true) with automatic fallback
      const lockFn = this.canvas.requestPointerLock as unknown as
        | ((options?: { unadjustedMovement?: boolean }) => Promise<void> | void)
        | undefined;
      if (!lockFn) return;
      const req = lockFn.call(this.canvas, { unadjustedMovement: true });
      if (req && typeof (req as Promise<void>).catch === 'function') {
        (req as Promise<void>).catch(() => {
          try {
            const fallback = lockFn.call(this.canvas);
            if (fallback && typeof (fallback as Promise<void>).catch === 'function') {
              (fallback as Promise<void>).catch(() => {});
            }
          } catch {
            // Safe fallback when pointer lock is unavailable in a sandboxed iframe
          }
        });
      }
    } catch {
      try {
        this.canvas.requestPointerLock?.();
      } catch {
        // Ignore
      }
    }
  }

  releasePointerLock(): void {
    this.wasPointerLocked = false;
    if (typeof document !== 'undefined' && document.pointerLockElement === this.canvas) {
      try {
        document.exitPointerLock?.();
      } catch {
        // Ignore
      }
    }
  }

  resetLook(): void {
    this.look = { yaw: 0, pitch: -0.02 };
    this.cb.onLookUpdate(0, -0.02);
  }

  setLook(yaw: number, pitch = -0.02): void {
    this.look.yaw = normalizeAngle(yaw);
    this.look.pitch = Math.max(MIN_LOOK_PITCH, Math.min(MAX_LOOK_PITCH, pitch));
    this.cb.onLookUpdate(this.look.yaw, this.look.pitch);
  }

  private clampAndEmitLook(): void {
    this.look.yaw = normalizeAngle(this.look.yaw);
    this.look.pitch = Math.max(MIN_LOOK_PITCH, Math.min(MAX_LOOK_PITCH, this.look.pitch));
    this.cb.onLookUpdate(this.look.yaw, this.look.pitch);
  }

  private bindPointerLock(): void {
    if (typeof document === 'undefined') return;

    this.listen(document, 'pointerlockchange', () => {
      const locked = document.pointerLockElement === this.canvas;
      // Browser pointer-lock transitions can swallow pending pointerup events -> never leave LMB/RMB stuck held!
      if (this.lmbHeld || this.rmbHeld) {
        this.lmbHeld = false;
        this.rmbHeld = false;
        this.emitAttackHold();
      }
      if (locked) {
        this.wasPointerLocked = true;
        this.lockGameKeysIfFullscreen();
      } else if (this.wasPointerLocked) {
        this.wasPointerLocked = false;
        this.unlockGameKeys();
        if (this.cb.isPlaying()) {
          this.cb.onPointerLockLost();
        }
      }
    });

    this.listen(document, 'fullscreenchange', () => {
      if (document.fullscreenElement) {
        this.lockGameKeysIfFullscreen();
      } else {
        this.unlockGameKeys();
      }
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

  private emitDodge(): void {
    const active = this.btnDodge || this.keyDodge;
    this.cb.onDodgeChange(active);
    if (typeof document !== 'undefined') {
      document.getElementById('btn-dodge-p1')?.classList.toggle('active', active);
    }
  }

  private emitCrouch(): void {
    const active = this.btnCrouch || this.keyCrouch;
    this.cb.onCrouchChange(active);
    if (typeof document !== 'undefined') {
      document.getElementById('btn-crouch-p1')?.classList.toggle('active', active);
    }
  }

  private emitAttackHold(): void {
    const primary = this.lmbHeld || this.btnFire || this.keyFire;
    const secondary = this.rmbHeld;
    if (primary !== this.lastPrimaryHeld || secondary !== this.lastSecondaryHeld) {
      this.lastPrimaryHeld = primary;
      this.lastSecondaryHeld = secondary;
      this.cb.onAttackHoldChange?.(primary, secondary);
    }
  }

  private bindTouchControls(): void {
    if (typeof document === 'undefined') return;

    const wireHold = (elId: string, setVal: (active: boolean) => void, emit: () => void) => {
      const btn = document.getElementById(elId);
      if (!btn) return;
      const start = (e: Event) => {
        e.preventDefault();
        e.stopPropagation();
        this.cb.onUnlockAudio();
        setVal(true);
        emit();
      };
      const end = (e: Event) => {
        e.preventDefault();
        e.stopPropagation();
        setVal(false);
        emit();
      };
      this.listen(btn, 'pointerdown', start);
      this.listen(btn, 'pointerup', end);
      this.listen(btn, 'pointercancel', end);
      this.listen(btn, 'pointerleave', end);
    };

    wireHold(
      'btn-dodge-p1',
      (v) => {
        this.btnDodge = v;
      },
      () => this.emitDodge()
    );
    wireHold(
      'btn-crouch-p1',
      (v) => {
        this.btnCrouch = v;
      },
      () => this.emitCrouch()
    );

    const jumpBtn = document.getElementById('btn-jump-p1');
    if (jumpBtn) {
      this.listen(jumpBtn, 'pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.cb.onUnlockAudio();
        if (this.cb.isPlaying()) {
          jumpBtn.classList.add('active');
          this.cb.onJump();
          setTimeout(() => jumpBtn.classList.remove('active'), 140);
        }
      });
    }

    // Dedicated Mobile FIRE button (zero accidental shots when dragging to aim!)
    const fireBtn = document.getElementById('btn-fire-p1');
    if (fireBtn) {
      const fireStart = (e: Event) => {
        e.preventDefault();
        e.stopPropagation();
        this.cb.onUnlockAudio();
        if (!this.cb.isPlaying()) return;
        this.btnFire = true;
        fireBtn.classList.add('active');
        this.emitAttackHold();
        this.cb.onThrow(0.9);
      };
      const fireEnd = (e: Event) => {
        e.preventDefault();
        e.stopPropagation();
        this.btnFire = false;
        fireBtn.classList.remove('active');
        this.emitAttackHold();
      };
      this.listen(fireBtn, 'pointerdown', fireStart);
      this.listen(fireBtn, 'pointerup', fireEnd);
      this.listen(fireBtn, 'pointercancel', fireEnd);
      this.listen(fireBtn, 'pointerleave', fireEnd);
    }

    // Smooth 360° Virtual Thumbstick (replaces broken 32px D-Pad buttons!)
    const joyBase = document.getElementById('touch-joystick');
    const joyKnob = document.getElementById('touch-joystick-knob');
    if (joyBase && joyKnob) {
      const maxR = 34;
      const updateStick = (clientX: number, clientY: number) => {
        const rect = joyBase.getBoundingClientRect();
        const cx = rect.left + rect.width * 0.5;
        const cy = rect.top + rect.height * 0.5;
        let dx = clientX - cx;
        let dy = clientY - cy;
        const dist = Math.hypot(dx, dy);
        if (dist > maxR) {
          dx = (dx / dist) * maxR;
          dy = (dy / dist) * maxR;
        }
        joyKnob.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
        const nx = dx / maxR;
        const ny = -dy / maxR;
        const deadzone = 0.14;
        this.joystickVec.right = Math.abs(nx) < deadzone ? 0 : nx;
        this.joystickVec.forward = Math.abs(ny) < deadzone ? 0 : ny;
      };

      const resetStick = () => {
        this.joystickPointerId = null;
        this.joystickVec.forward = 0;
        this.joystickVec.right = 0;
        joyKnob.style.transform = 'translate(0px, 0px)';
        joyBase.classList.remove('active');
      };

      this.listen(joyBase, 'pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.cb.onUnlockAudio();
        this.joystickPointerId = e.pointerId;
        joyBase.setPointerCapture?.(e.pointerId);
        joyBase.classList.add('active');
        updateStick(e.clientX, e.clientY);
      });

      this.listen(joyBase, 'pointermove', (e) => {
        if (e.pointerId !== this.joystickPointerId) return;
        e.preventDefault();
        updateStick(e.clientX, e.clientY);
      });

      this.listen(joyBase, 'pointerup', (e) => {
        if (e.pointerId !== this.joystickPointerId) return;
        resetStick();
      });

      this.listen(joyBase, 'pointercancel', (e) => {
        if (e.pointerId !== this.joystickPointerId) return;
        resetStick();
      });
    }
  }

  private bindCanvasEvents(): void {
    const appEl = (typeof document !== 'undefined' ? document.getElementById('app') : null) ?? this.canvas;
    this.listen(appEl, 'contextmenu', (e) => e.preventDefault());

    this.listen(
      this.canvas,
      'wheel',
      (e) => {
        if (!this.cb.isPlaying()) return;
        e.preventDefault();
        const now = performance.now();
        if (now - this.lastWheelTime < 150) return;
        this.lastWheelTime = now;
        this.cb.onCycleWeapon(e.deltaY > 0 ? 1 : -1);
      },
      { passive: false }
    );

    this.listen(window, 'mousemove', (e) => {
      if (!this.cb.isPlaying()) return;
      // Reconcile hardware mouse button bitmask on every move so a missed pointerup can NEVER stick LMB/RMB!
      if (typeof e.buttons === 'number') {
        const lmbDown = (e.buttons & 1) !== 0;
        const rmbDown = (e.buttons & 2) !== 0;
        if ((this.lmbHeld && !lmbDown) || (this.rmbHeld && !rmbDown)) {
          if (!lmbDown) this.lmbHeld = false;
          if (!rmbDown) this.rmbHeld = false;
          this.emitAttackHold();
        }
      }
      if (document.pointerLockElement === this.canvas) {
        // Guard against single-frame browser pointer-lock jump spikes
        if (Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) return;
        const sens = BASE_MOUSE_SENS * this.sensitivity;
        this.look.yaw += e.movementX * sens;
        this.look.pitch -= e.movementY * sens;
        this.clampAndEmitLook();
        return;
      }

      const rect = this.canvas.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const nx = Math.max(-1, Math.min(1, ((e.clientX - rect.left) / rect.width) * 2 - 1));
        const ny = Math.max(-1, Math.min(1, ((e.clientY - rect.top) / rect.height) * 2 - 1));
        this.look.yaw = nx * Math.PI * 0.85;
        this.look.pitch = -ny * 0.42;
        this.clampAndEmitLook();
      }
    });

    this.listen(this.canvas, 'pointermove', (e) => {
      if (!this.cb.isPlaying()) return;
      const touch = this.touchSessions.get(e.pointerId);
      if (!touch) return;

      const dx = e.clientX - touch.lastX;
      const dy = e.clientY - touch.lastY;
      touch.lastX = e.clientX;
      touch.lastY = e.clientY;
      touch.moved += Math.hypot(dx, dy);

      const sens = BASE_TOUCH_SENS * this.sensitivity;
      this.look.yaw += dx * sens;
      this.look.pitch -= dy * sens;
      this.clampAndEmitLook();
    });

    this.listen(this.canvas, 'pointerdown', (e) => {
      if (!this.cb.isPlaying()) return;
      this.cb.onUnlockAudio();

      if (e.button === 2) {
        e.preventDefault();
        if (e.pointerType === 'mouse' && document.pointerLockElement !== this.canvas) {
          this.requestPointerLock();
        }
        this.rmbHeld = true;
        this.emitAttackHold();
        this.cb.onSecondaryAttack?.();
        return;
      }

      if (e.button === 1) {
        e.preventDefault();
        this.cb.onJump();
        return;
      }

      if (e.button !== 0) return;

      if (e.pointerType === 'mouse') {
        if (document.pointerLockElement !== this.canvas) {
          this.requestPointerLock();
        }
        this.lmbHeld = true;
        this.emitAttackHold();
        this.cb.onThrow(0.9);
      } else {
        this.canvas.setPointerCapture?.(e.pointerId);
        this.touchSessions.set(e.pointerId, {
          lastX: e.clientX,
          lastY: e.clientY,
          moved: 0,
        });
      }
    });

    const handlePointerUp = (e: PointerEvent, isCancel: boolean) => {
      if (isCancel && e.pointerType === 'mouse') {
        // pointercancel frequently carries button === -1; always clear mouse holds!
        if (this.lmbHeld || this.rmbHeld) {
          this.lmbHeld = false;
          this.rmbHeld = false;
          this.emitAttackHold();
        }
      }
      if (e.button === 0) {
        this.lmbHeld = false;
        this.emitAttackHold();
      }
      if (e.button === 2) {
        this.rmbHeld = false;
        this.emitAttackHold();
        return;
      }

      const touch = this.touchSessions.get(e.pointerId);
      if (!touch) return;
      this.touchSessions.delete(e.pointerId);

      // Dragging to aim NEVER wastes ammo, and OS pointercancel NEVER fires!
      // Only a crisp deliberate stationary tap (< 10px) fires as a quick-tap convenience.
      if (!isCancel && touch.moved < TAP_MAX_MOVE_PX && this.cb.isPlaying()) {
        this.cb.onThrow(0.9, false);
      }
    };

    const clearMouseBtn = (button: number) => {
      if (button === 0 && this.lmbHeld) {
        this.lmbHeld = false;
        this.emitAttackHold();
      }
      if (button === 2 && this.rmbHeld) {
        this.rmbHeld = false;
        this.emitAttackHold();
      }
    };

    this.listen(this.canvas, 'pointerup', (e) => handlePointerUp(e, false));
    this.listen(this.canvas, 'pointercancel', (e) => handlePointerUp(e, true));
    this.listen(window, 'pointerup', (e) => clearMouseBtn(e.button));
    this.listen(window, 'mouseup', (e) => clearMouseBtn(e.button));
  }

  private isDodgeKey(code: string): boolean {
    return code === 'ShiftLeft' || code === 'ShiftRight';
  }

  private isCrouchKey(code: string): boolean {
    return code === 'KeyC' || code === 'ControlLeft' || code === 'ControlRight';
  }

  private isFireKey(code: string): boolean {
    return code === 'Enter' || code === 'KeyJ';
  }

  private bindKeyboardEvents(): void {
    this.listen(window, 'keydown', (e) => {
      // Fix: ESC / P toggles BOTH pause AND unpause!
      if (e.code === 'Escape' || e.code === 'KeyP') {
        if (this.cb.isPlaying() || this.cb.isPaused()) {
          e.preventDefault();
          this.cb.onTogglePause();
        }
        return;
      }

      if (!this.cb.isPlaying()) return;
      this.cb.onUnlockAudio();

      if (
        e.ctrlKey ||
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
      if (!isRepeat && e.code === 'KeyQ') {
        if (this.cb.onQuickSwitch) this.cb.onQuickSwitch();
        else this.cb.onCycleWeapon(1);
      }
      if (!isRepeat && e.code === 'KeyR') this.cb.onReload?.();
      if (!isRepeat && e.code === 'KeyL') this.cb.onRequestLaserAd();
      if (e.code === 'BracketLeft' || e.code === 'Minus') {
        e.preventDefault();
        this.cb.onAdjustSensitivity?.(-0.1);
      }
      if (e.code === 'BracketRight' || e.code === 'Equal') {
        e.preventDefault();
        this.cb.onAdjustSensitivity?.(0.1);
      }

      if (!isRepeat && e.code === 'Space') this.cb.onJump();

      if (this.isCrouchKey(e.code)) {
        this.keyCrouch = true;
        this.emitCrouch();
      }
      if (this.isDodgeKey(e.code)) {
        this.keyDodge = true;
        this.emitDodge();
      }
      if (!isRepeat && this.isFireKey(e.code)) {
        this.keyFire = true;
        this.emitAttackHold();
        this.cb.onThrow(0.9);
      }
    });

    this.listen(window, 'keyup', (e) => {
      this.keys.delete(e.code);

      const dodgeHeld = Array.from(this.keys).some((k) => this.isDodgeKey(k));
      if (this.keyDodge !== dodgeHeld) {
        this.keyDodge = dodgeHeld;
        this.emitDodge();
      }

      const crouchHeld = Array.from(this.keys).some((k) => this.isCrouchKey(k));
      if (this.keyCrouch !== crouchHeld) {
        this.keyCrouch = crouchHeld;
        this.emitCrouch();
      }

      const fireHeld = Array.from(this.keys).some((k) => this.isFireKey(k));
      if (this.keyFire !== fireHeld) {
        this.keyFire = fireHeld;
        this.emitAttackHold();
      }
    });

    this.listen(window, 'blur', () => this.resetAll());
  }

  update(dt: number): void {
    if (!this.cb.isPlaying()) return;
    const turnRate = 1.85 * this.sensitivity;

    const keyFwd = (this.keys.has('KeyW') ? 1 : 0) - (this.keys.has('KeyS') ? 1 : 0);
    const keyRight = (this.keys.has('KeyD') ? 1 : 0) - (this.keys.has('KeyA') ? 1 : 0);
    const fwd = keyFwd !== 0 ? keyFwd : this.joystickVec.forward;
    const right = keyRight !== 0 ? keyRight : this.joystickVec.right;
    this.cb.onMoveInput(fwd, right);

    let yawDelta = 0;
    let pitchDelta = 0;
    if (this.keys.has('ArrowLeft')) yawDelta -= 1;
    if (this.keys.has('ArrowRight')) yawDelta += 1;
    if (this.keys.has('ArrowUp')) pitchDelta += 1;
    if (this.keys.has('ArrowDown')) pitchDelta -= 1;
    if (yawDelta !== 0 || pitchDelta !== 0) {
      this.look.yaw += yawDelta * turnRate * dt;
      this.look.pitch += pitchDelta * turnRate * dt;
      this.clampAndEmitLook();
    }

    if (this.lmbHeld || this.btnFire || Array.from(this.keys).some((k) => this.isFireKey(k))) {
      this.cb.onThrow(0.9, true);
    } else if (this.rmbHeld) {
      this.cb.onSecondaryAttack?.(true);
    }
  }

  resetAll(): void {
    this.touchSessions.clear();
    this.keys.clear();
    this.lmbHeld = false;
    this.rmbHeld = false;
    this.btnFire = false;
    this.keyFire = false;
    this.emitAttackHold();
    this.joystickPointerId = null;
    this.joystickVec = { forward: 0, right: 0 };
    if (typeof document !== 'undefined') {
      const knob = document.getElementById('touch-joystick-knob');
      if (knob) knob.style.transform = 'translate(0px, 0px)';
      document.getElementById('touch-joystick')?.classList.remove('active');
      document.getElementById('btn-fire-p1')?.classList.remove('active');
    }
    this.cb.onMoveInput(0, 0);
    this.btnDodge = false;
    this.keyDodge = false;
    this.btnCrouch = false;
    this.keyCrouch = false;
    this.emitDodge();
    this.emitCrouch();
  }

  dispose(): void {
    this.releasePointerLock();
    this.unlockGameKeys();
    for (const fn of this.cleanups) fn();
    this.cleanups = [];
  }
}
