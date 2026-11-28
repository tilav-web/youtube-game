import type { FighterState, ObstacleEntity, Vec3 } from './types';

export const BRIDGE_HALF_WIDTH = 38; // Wide 76m x 76m 3-lane CS2 arena half-width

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
  thirdPersonBlend: number; // 0 = CS2 First-Person, 1 = Matrix 3rd-Person 3/4 view
}

export class Camera {
  width = 1280;
  height = 720;
  dpr = 1;

  shakeMag = 0;
  shakeX = 0;
  shakeY = 0;
  reducedMotion = false;

  matrixAngleBlend = 0;

  resize(cssWidth: number, cssHeight: number, dpr: number): void {
    this.width = Math.max(1, cssWidth);
    this.height = Math.max(1, cssHeight);
    this.dpr = Math.min(2, Math.max(1, dpr));
  }

  addShake(amount: number): void {
    const scaled = this.reducedMotion ? amount * 0.25 : amount;
    this.shakeMag = Math.min(22, Math.max(this.shakeMag, scaled));
  }

  update(dt: number, thirdPerson: boolean): void {
    const rate = thirdPerson ? 2.6 : 14.5;
    this.matrixAngleBlend += ((thirdPerson ? 1 : 0) - this.matrixAngleBlend) * (1 - Math.exp(-rate * dt));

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

  buildOverShoulder(
    fighter: FighterState,
    vp: ViewportRect,
    bulletTime = 0,
    forceThirdPerson = false,
    includeRecoil = true,
    obstacles?: ObstacleEntity[]
  ): Camera3DState {
    const fz = fighter.facingZ;
    const isPortrait = vp.h > vp.w;
    const blend = forceThirdPerson ? 1 : this.matrixAngleBlend;

    const sinL = Math.sin(fighter.lookYaw);
    const cosL = Math.cos(fighter.lookYaw);
    const fwdX = sinL * fz;
    const fwdZ = cosL * fz;
    const rightX = cosL * fz;
    const rightZ = -sinL * fz;

    const isAirborne = fighter.jumpY > 0.04;
    const groundedCrouch = isAirborne ? 0 : fighter.crouchProgress;
    const fpsEyeY =
      fighter.groundY +
      1.66 * fighter.scale +
      fighter.jumpY -
      groundedCrouch * 0.62 * fighter.scale -
      fighter.landingDip;
    const fpsPos: Vec3 = {
      x: fighter.x + fwdX * 0.12,
      y: Math.max(0.45, fpsEyeY),
      z: fighter.z + fwdZ * 0.12,
    };

    const orbitArc = forceThirdPerson ? 0 : Math.sin(blend * Math.PI * 0.5) * 0.35;
    const deathZoom = !fighter.alive && !forceThirdPerson ? 0.65 : 0;
    const tpSide = forceThirdPerson ? (isPortrait ? 0.95 : 1.35) : (isPortrait ? 1.85 : 2.35) + orbitArc + deathZoom * 0.5;
    const tpBack = forceThirdPerson ? (isPortrait ? 5.6 : 4.8) : (isPortrait ? 4.3 : 3.85) + deathZoom;
    const tpHeight = fighter.groundY + (forceThirdPerson ? 2.1 : 1.66 + deathZoom * 0.25);
    const sideOff = tpSide + fighter.sideLean * 0.35;
    const tpPos: Vec3 = {
      x: fighter.x - fwdX * tpBack + rightX * sideOff,
      y: tpHeight,
      z: fighter.z - fwdZ * tpBack + rightZ * sideOff,
    };

    const smoothT = blend * blend * (3 - 2 * blend);
    let pos: Vec3 = {
      x: fpsPos.x + (tpPos.x - fpsPos.x) * smoothT,
      y: fpsPos.y + (tpPos.y - fpsPos.y) * smoothT,
      z: fpsPos.z + (tpPos.z - fpsPos.z) * smoothT,
    };

    // Prevent 3rd-person Matrix camera from clipping behind or inside solid cover walls!
    if (smoothT > 0.03 && obstacles && obstacles.length > 0) {
      let bestFrac = 1.0;
      const dx = pos.x - fpsPos.x;
      const dy = pos.y - fpsPos.y;
      const dz = pos.z - fpsPos.z;
      for (const obs of obstacles) {
        if (!obs.alive || (obs.kind !== 'cover_full' && obs.kind !== 'cover_half')) continue;
        const pad = 0.28;
        const minX = obs.x - obs.width * 0.5 - pad;
        const maxX = obs.x + obs.width * 0.5 + pad;
        const minY = obs.y - obs.height * 0.5 - pad;
        const maxY = obs.y + obs.height * 0.5 + pad;
        const minZ = obs.z - obs.depth * 0.5 - pad;
        const maxZ = obs.z + obs.depth * 0.5 + pad;

        let tMin = 0;
        let tMax = 1;
        const slab = (o: number, d: number, mn: number, mx: number): boolean => {
          if (Math.abs(d) < 1e-6) return o >= mn && o <= mx;
          let t1 = (mn - o) / d;
          let t2 = (mx - o) / d;
          if (t1 > t2) {
            const tmp = t1;
            t1 = t2;
            t2 = tmp;
          }
          tMin = Math.max(tMin, t1);
          tMax = Math.min(tMax, t2);
          return tMin <= tMax;
        };
        if (slab(fpsPos.x, dx, minX, maxX) && slab(fpsPos.y, dy, minY, maxY) && slab(fpsPos.z, dz, minZ, maxZ)) {
          if (tMin > 0.05 && tMin < bestFrac) {
            bestFrac = Math.max(0.08, tMin - 0.06);
          }
        }
      }
      if (bestFrac < 1.0) {
        pos = {
          x: fpsPos.x + dx * bestFrac,
          y: fpsPos.y + dy * bestFrac,
          z: fpsPos.z + dz * bestFrac,
        };
      }
    }

    const tpYawOffset = forceThirdPerson ? -fz * 0.06 : -fz * 0.28;
    const punchYaw = includeRecoil && !forceThirdPerson ? fighter.recoilYaw * (1 - smoothT * 0.65) : 0;
    const punchPitch = includeRecoil && !forceThirdPerson ? fighter.recoilPitch * (1 - smoothT * 0.65) : 0;
    const yaw = fighter.lookYaw + tpYawOffset * smoothT + punchYaw;
    const pitch = fighter.lookPitch * (1 - smoothT * 0.45) + -0.045 * smoothT + punchPitch;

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

  projectClippedPolygon(points: Vec3[], cam: Camera3DState, vp: ViewportRect, near = 0.55): ProjectedPoint[] {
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

  getCrosshairRay(nx: number, ny: number, cam: Camera3DState, vp: ViewportRect): { origin: Vec3; dir: Vec3 } {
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
    const len = Math.hypot(dirX, dirY, dirZ) || 1;

    return {
      origin: { ...cam.pos },
      dir: { x: dirX / len, y: dirY / len, z: dirZ / len },
    };
  }

  unprojectCrosshairToTarget(
    nx: number,
    ny: number,
    cam: Camera3DState,
    vp: ViewportRect,
    targetZ: number
  ): Vec3 {
    const { origin, dir } = this.getCrosshairRay(nx, ny, cam, vp);
    const safeDirZ = Math.abs(dir.z) < 0.05 ? 0.05 * cam.facingZ : dir.z;
    const t = Math.max(4, Math.min(160, (targetZ - origin.z) / safeDirZ));

    return {
      x: origin.x + dir.x * t,
      y: Math.max(0.08, origin.y + dir.y * t),
      z: targetZ,
    };
  }

  aimAnglesFromSpawnToTarget(spawn: Vec3, target: Vec3, facingZ: 1 | -1): { yaw: number; pitch: number } {
    const dx = (target.x - spawn.x) * facingZ;
    const dy = target.y - spawn.y;
    const dz = (target.z - spawn.z) * facingZ;
    const horiz = Math.max(0.05, Math.hypot(dx, dz));
    const yaw = Math.atan2(dx, dz);
    const pitch = Math.max(-0.58, Math.min(0.76, Math.atan2(dy, horiz)));
    return { yaw, pitch };
  }
}
