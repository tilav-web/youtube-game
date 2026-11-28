import type { FighterState, Vec3 } from './types';

export const BRIDGE_HALF_WIDTH = 7.2; // meters (-7.2m .. +7.2m wide tactical cyber-arena!)

export interface ViewportRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ProjectedPoint {
  x: number;
  y: number;
  scale: number;
  depth: number;
  visible: boolean;
}

export interface Camera3DState {
  pos: Vec3;
  facingZ: 1 | -1;
  yaw: number;
  pitch: number;
  fovScale: number;
  shakeX: number;
  shakeY: number;
  thirdPersonBlend: number; // 0 = CS2 First-Person, 1 = Matrix 3rd-Person 3/4 view!
}

/**
 * Hybrid CS2 First-Person + Cinematic 3rd-Person Matrix Camera:
 * - Normal gameplay (thirdPersonBlend = 0): True CS2 First-Person from avatar eye-level!
 *   Crouching lowers the camera directly; jumping lifts the camera with a crisp CS2 landing dip.
 * - Matrix Dodge active (thirdPersonBlend -> 1): Camera smoothly swings out to a dramatic
 *   3/4 3rd-Person angle so you watch your armored Matrix agent bend 82° back in Bullet-Time!
 * - Main Menu demo: stays in 3rd-Person wide view so both armored agents are visible.
 */
export class Camera {
  width = 1280;
  height = 720;
  dpr = 1;

  shakeMag = 0;
  shakeX = 0;
  shakeY = 0;

  matrixAngleBlend: Record<'p1' | 'p2', number> = { p1: 0, p2: 0 };

  resize(cssWidth: number, cssHeight: number, dpr: number): void {
    this.width = Math.max(1, cssWidth);
    this.height = Math.max(1, cssHeight);
    this.dpr = Math.min(1.5, Math.max(1, dpr));
  }

  addShake(amount: number): void {
    this.shakeMag = Math.min(22, Math.max(this.shakeMag, amount));
  }

  update(dt: number, p1ThirdPerson: boolean, p2ThirdPerson: boolean): void {
    // Graceful slow cinematic glide OUT into 3rd-person (2.2), crisp snap BACK into CS2 FPS (14.5)
    const rate1 = p1ThirdPerson ? 2.2 : 14.5;
    const rate2 = p2ThirdPerson ? 2.2 : 14.5;
    this.matrixAngleBlend.p1 += ((p1ThirdPerson ? 1 : 0) - this.matrixAngleBlend.p1) * (1 - Math.exp(-rate1 * dt));
    this.matrixAngleBlend.p2 += ((p2ThirdPerson ? 1 : 0) - this.matrixAngleBlend.p2) * (1 - Math.exp(-rate2 * dt));

    if (this.shakeMag > 0.2) {
      this.shakeX = (Math.random() * 2 - 1) * this.shakeMag;
      this.shakeY = (Math.random() * 2 - 1) * this.shakeMag;
      this.shakeMag *= Math.exp(-15 * dt);
    } else {
      this.shakeMag = 0;
      this.shakeX = 0;
      this.shakeY = 0;
    }
  }

  /**
   * Builds live camera for `fighter`:
   * - `forceThirdPerson = true` (Menu Demo): wide over-the-shoulder showcase.
   * - Otherwise blends seamlessly between CS2 First-Person (`0`) and 3/4 Matrix View (`1`).
   */
  buildOverShoulder(
    fighter: FighterState,
    vp: ViewportRect,
    bulletTime = 0,
    forceThirdPerson = false
  ): Camera3DState {
    const fz = fighter.facingZ;
    const isPortrait = vp.h > vp.w;
    const blend = forceThirdPerson ? 1 : this.matrixAngleBlend[fighter.id];

    // 1. CS2 First-Person Eye Position (crouch lowers eye cleanly, jump lifts eye, landing dip!)
    const isAirborne = fighter.jumpY > 0.04;
    const groundedCrouch = isAirborne ? 0 : fighter.crouchProgress;
    const fpsEyeY =
      fighter.groundY +
      1.66 * fighter.scale +
      fighter.jumpY -
      groundedCrouch * 0.62 * fighter.scale -
      fighter.landingDip;
    const fpsPos: Vec3 = {
      x: fighter.x,
      y: Math.max(0.45, fpsEyeY),
      z: fighter.z + fz * 0.12,
    };

    // 2. Cinematic 3rd-Person Side Angle (smooth glide out for BOTH Matrix Shift AND Slow-Mo Death!)
    const orbitArc = forceThirdPerson ? 0 : Math.sin(blend * Math.PI * 0.5) * 0.35;
    const deathZoom = !fighter.alive && !forceThirdPerson ? 0.65 : 0;
    const tpSide = forceThirdPerson ? (isPortrait ? 0.95 : 1.35) : (isPortrait ? 1.95 : 2.55) + orbitArc + deathZoom * 0.5;
    const tpBack = forceThirdPerson ? (isPortrait ? 5.6 : 4.8) : (isPortrait ? 4.5 : 4.05) + deathZoom;
    const tpHeight = fighter.groundY + (forceThirdPerson ? 2.1 : 1.62 + deathZoom * 0.25);
    const tpPos: Vec3 = {
      x: fighter.x + fz * (tpSide + fighter.sideLean * 0.35),
      y: tpHeight,
      z: fighter.z - fz * tpBack,
    };

    // Smoothly interpolate FPS <-> Matrix 3rd-Person
    const smoothT = blend * blend * (3 - 2 * blend); // smoothstep
    const pos: Vec3 = {
      x: fpsPos.x + (tpPos.x - fpsPos.x) * smoothT,
      y: fpsPos.y + (tpPos.y - fpsPos.y) * smoothT,
      z: fpsPos.z + (tpPos.z - fpsPos.z) * smoothT,
    };

    // In CS2 FPS (smoothT = 0), camera rotates directly by (lookYaw, lookPitch)!
    const tpYaw = forceThirdPerson ? -fz * 0.06 : -fz * 0.36;
    const yaw = fighter.lookYaw * (1 - smoothT * 0.55) + tpYaw * smoothT;
    const pitch = fighter.lookPitch * (1 - smoothT * 0.5) + -0.045 * smoothT;

    return {
      pos,
      facingZ: fz,
      yaw,
      pitch,
      fovScale: Math.min(vp.w, vp.h) * (isPortrait ? 0.95 : 1.06) * (1 + bulletTime * 0.07),
      shakeX: this.shakeX,
      shakeY: this.shakeY,
      thirdPersonBlend: smoothT,
    };
  }

  /**
   * Transforms a world point into camera-local space (+Z forward, +X right, +Y up).
   */
  worldToCamera(world: Vec3, cam: Camera3DState): Vec3 {
    const dx = (world.x - cam.pos.x) * cam.facingZ;
    const dy = world.y - cam.pos.y;
    const dz = (world.z - cam.pos.z) * cam.facingZ;

    const cosY = Math.cos(cam.yaw);
    const sinY = Math.sin(cam.yaw);
    const rx = dx * cosY - dz * sinY;
    const rz1 = dx * sinY + dz * cosY;

    const cosP = Math.cos(cam.pitch);
    const sinP = Math.sin(cam.pitch);
    const ry = dy * cosP - rz1 * sinP;
    const rz = dy * sinP + rz1 * cosP;

    return { x: rx, y: ry, z: rz };
  }

  private projectCameraPoint(c: Vec3, cam: Camera3DState, vp: ViewportRect): ProjectedPoint {
    const scale = cam.fovScale / c.z;
    const centerY = vp.y + vp.h * 0.5;
    return {
      x: vp.x + vp.w * 0.5 + c.x * scale + cam.shakeX,
      y: centerY - c.y * scale + cam.shakeY,
      scale,
      depth: c.z,
      visible: true,
    };
  }

  project(world: Vec3, cam: Camera3DState, vp: ViewportRect): ProjectedPoint {
    const c = this.worldToCamera(world, cam);
    if (c.z <= 0.35) {
      return { x: vp.x + vp.w * 0.5, y: vp.y + vp.h * 0.5, scale: 0, depth: c.z, visible: false };
    }
    return this.projectCameraPoint(c, cam, vp);
  }

  /**
   * Clips a 3D line segment cleanly against the camera near plane (z = near) before projecting,
   * eliminating all wild/glitched lines when looking left, right, up, or down!
   */
  projectClippedLine(
    aWorld: Vec3,
    bWorld: Vec3,
    cam: Camera3DState,
    vp: ViewportRect,
    near = 0.55
  ): [ProjectedPoint, ProjectedPoint] | null {
    let a = this.worldToCamera(aWorld, cam);
    let b = this.worldToCamera(bWorld, cam);

    if (a.z < near && b.z < near) return null;
    if (a.z < near) {
      const t = (near - a.z) / (b.z - a.z);
      a = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: near };
    } else if (b.z < near) {
      const t = (near - b.z) / (a.z - b.z);
      b = { x: b.x + (a.x - b.x) * t, y: b.y + (a.y - b.y) * t, z: near };
    }

    return [this.projectCameraPoint(a, cam, vp), this.projectCameraPoint(b, cam, vp)];
  }

  /**
   * Sutherland-Hodgman 3D near-plane polygon clipper: clips a 3D polygon cleanly against z = near
   * so the 3D rooftop bridge never distorts or flips into center-screen triangles on mouselook!
   */
  projectClippedPolygon(
    points: Vec3[],
    cam: Camera3DState,
    vp: ViewportRect,
    near = 0.55
  ): ProjectedPoint[] {
    const camPts = points.map((p) => this.worldToCamera(p, cam));
    const clipped: Vec3[] = [];

    for (let i = 0; i < camPts.length; i++) {
      const curr = camPts[i];
      const prev = camPts[(i + camPts.length - 1) % camPts.length];
      const currIn = curr.z >= near;
      const prevIn = prev.z >= near;

      if (currIn !== prevIn) {
        const t = (near - prev.z) / (curr.z - prev.z);
        clipped.push({
          x: prev.x + (curr.x - prev.x) * t,
          y: prev.y + (curr.y - prev.y) * t,
          z: near,
        });
      }
      if (currIn) {
        clipped.push(curr);
      }
    }

    if (clipped.length < 3) return [];
    return clipped.map((c) => this.projectCameraPoint(c, cam, vp));
  }

  unprojectCrosshairToTarget(
    nx: number,
    ny: number,
    cam: Camera3DState,
    vp: ViewportRect,
    targetZ: number
  ): Vec3 {
    const sx = vp.x + (nx * 0.5 + 0.5) * vp.w;
    const sy = vp.y + (ny * 0.5 + 0.5) * vp.h;
    const centerY = vp.y + vp.h * 0.5;

    const ux = (sx - (vp.x + vp.w * 0.5)) / Math.max(1, cam.fovScale);
    const uy = (centerY - sy) / Math.max(1, cam.fovScale);
    const uz = 1;

    const cosP = Math.cos(cam.pitch);
    const sinP = Math.sin(cam.pitch);
    const dyC = uy * cosP + uz * sinP;
    const rz1C = -uy * sinP + uz * cosP;

    const cosY = Math.cos(cam.yaw);
    const sinY = Math.sin(cam.yaw);
    const dxC = ux * cosY + rz1C * sinY;
    const dzC = -ux * sinY + rz1C * cosY;

    const dirX = dxC * cam.facingZ;
    const dirY = dyC;
    const dirZ = dzC * cam.facingZ;

    const safeDirZ = Math.abs(dirZ) < 0.05 ? 0.05 * cam.facingZ : dirZ;
    const t = Math.max(4, Math.min(90, (targetZ - cam.pos.z) / safeDirZ));

    return {
      x: cam.pos.x + dirX * t,
      y: Math.max(0.08, cam.pos.y + dirY * t),
      z: targetZ,
    };
  }

  aimAnglesFromSpawnToTarget(spawn: Vec3, target: Vec3, facingZ: 1 | -1): { yaw: number; pitch: number } {
    const dx = (target.x - spawn.x) * facingZ;
    const dy = target.y - spawn.y;
    const dz = Math.max(1.0, (target.z - spawn.z) * facingZ);
    const horiz = Math.hypot(dx, dz);
    const yaw = Math.max(-0.85, Math.min(0.85, Math.atan2(dx, dz)));
    const pitch = Math.max(-0.34, Math.min(0.76, Math.atan2(dy, horiz)));
    return { yaw, pitch };
  }
}
