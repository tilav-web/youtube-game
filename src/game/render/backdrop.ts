import cyberCityUrl from '../../assets/bg-cyber-city.jpg';
import { Camera, type Camera3DState, type ViewportRect } from '../camera';
import { ARENA_HALF_D, ARENA_HALF_W, ENEMY_SPAWN_ZONE, PLAYER_SPAWN_ZONE } from '../maps';
import type { Vec3 } from '../types';

interface RainStreak {
  u: number;
  v: number; // normalized 0..1 vertical progress (eliminates wrap snapping at any height!)
  speed: number; // normalized loops per second
  len: number;
  alpha: number;
}

export class BackdropRenderer {
  private rain: RainStreak[] = [];
  private cityImg: HTMLImageElement | null = null;
  private cityReady = false;
  private bgCache: HTMLCanvasElement | null = null;
  private bgCacheKey = '';

  constructor() {
    if (typeof Image !== 'undefined') {
      const img = new Image();
      img.onload = () => {
        this.cityReady = true;
        this.bgCacheKey = '';
      };
      img.src = cyberCityUrl;
      this.cityImg = img;
    }

    for (let i = 0; i < 20; i++) {
      this.rain.push({
        u: (i + 0.15 + Math.random() * 0.7) / 20,
        v: Math.random(),
        speed: 0.22 + Math.random() * 0.24,
        len: 28 + Math.random() * 44,
        alpha: 0.07 + Math.random() * 0.1,
      });
    }
  }

  updateAmbient(dt: number): void {
    for (const r of this.rain) {
      r.v += r.speed * dt;
      if (r.v >= 1) r.v -= Math.floor(r.v);
    }
  }

  private ensureBgCache(width: number, height: number, isBossWave: boolean): HTMLCanvasElement | null {
    if (typeof document === 'undefined') return null;
    const padW = Math.ceil(width * 1.32);
    const padH = Math.ceil(height * 1.32);
    const key = `${padW}x${padH}_${isBossWave ? 'b' : 'n'}_${this.cityReady ? 1 : 0}`;
    if (this.bgCache && this.bgCacheKey === key) return this.bgCache;

    if (!this.bgCache) this.bgCache = document.createElement('canvas');
    this.bgCache.width = padW;
    this.bgCache.height = padH;
    const bctx = this.bgCache.getContext('2d');
    if (!bctx) return null;

    const grad = bctx.createLinearGradient(0, 0, 0, padH);
    grad.addColorStop(0, isBossWave ? '#0e0518' : '#030812');
    grad.addColorStop(0.55, isBossWave ? '#1d0a2c' : '#08182d');
    grad.addColorStop(1, '#03060f');
    bctx.fillStyle = grad;
    bctx.fillRect(0, 0, padW, padH);

    if (this.cityReady && this.cityImg && this.cityImg.naturalWidth > 0) {
      const img = this.cityImg;
      const aspect = img.naturalWidth / img.naturalHeight;
      let drawW = padW;
      let drawH = drawW / aspect;
      if (drawH < padH) {
        drawH = padH;
        drawW = drawH * aspect;
      }
      bctx.globalAlpha = 0.85;
      bctx.drawImage(img, (padW - drawW) * 0.5, (padH - drawH) * 0.42, drawW, drawH);
      bctx.globalAlpha = 1;

      const veil = bctx.createLinearGradient(0, 0, 0, padH);
      veil.addColorStop(0, isBossWave ? 'rgba(30, 6, 38, 0.45)' : 'rgba(3, 9, 20, 0.36)');
      veil.addColorStop(0.5, 'rgba(4, 12, 24, 0.16)');
      veil.addColorStop(1, 'rgba(3, 6, 14, 0.58)');
      bctx.fillStyle = veil;
      bctx.fillRect(0, 0, padW, padH);
    }

    this.bgCacheKey = key;
    return this.bgCache;
  }

  drawCityBackdrop(
    ctx: CanvasRenderingContext2D,
    vp: ViewportRect,
    cam: Camera3DState,
    isBossWave: boolean,
    bulletTime: number
  ): void {
    const cache = this.ensureBgCache(vp.w, vp.h, isBossWave);
    if (cache) {
      // Seamless 360° horizontal skyline wrapping when rotating around the wide CS2 arena!
      const maxY = Math.max(0, (cache.height - vp.h) * 0.48);
      const py = Math.max(-maxY, Math.min(maxY, cam.pitch * vp.h * 0.32 + (cam.pos.y - 1.66) * 8));
      const drawY = vp.y + (vp.h - cache.height) * 0.5 + py;
      const tileW = cache.width;
      const normYaw = (((cam.yaw / (Math.PI * 2)) % 1) + 1) % 1;
      const offsetX = -normYaw * tileW;
      ctx.drawImage(cache, vp.x + offsetX, drawY);
      ctx.drawImage(cache, vp.x + offsetX + tileW, drawY);
      if (offsetX > 0) {
        ctx.drawImage(cache, vp.x + offsetX - tileW, drawY);
      }
    } else {
      ctx.fillStyle = '#030812';
      ctx.fillRect(vp.x, vp.y, vp.w, vp.h);
    }

    if (bulletTime > 0.05) {
      ctx.fillStyle = `rgba(0, 255, 156, ${(0.07 * bulletTime).toFixed(3)})`;
      ctx.fillRect(vp.x, vp.y, vp.w, vp.h);
    }
  }

  drawAmbientRain(ctx: CanvasRenderingContext2D, vp: ViewportRect, isBoss: boolean, bulletTime: number): void {
    const rgb = isBoss ? '255, 92, 168' : '0, 255, 156';
    const boost = 1 + bulletTime;
    const spanH = vp.h * 0.62;
    for (const r of this.rain) {
      const x = vp.x + r.u * vp.w;
      const y = vp.y - r.len + r.v * (spanH + r.len);
      ctx.fillStyle = `rgba(${rgb}, ${Math.min(0.28, r.alpha * boost).toFixed(2)})`;
      ctx.fillRect(x, y, 1.5, r.len);
    }
  }

  /**
   * Wide open 56m x 64m 360° CS2 tactical arena floor — ZERO middle dividing lines!
   * Clean grid lines, subtle mid center landmark, and glowing outer perimeter boundary walls.
   */
  drawBridge3D(
    ctx: CanvasRenderingContext2D,
    camera: Camera,
    cam: Camera3DState,
    vp: ViewportRect,
    _arenaDistance: number,
    isBoss: boolean
  ): void {
    const accent = isBoss ? '#ff2e88' : '#00ff9c';
    const accentDim = isBoss ? 'rgba(255, 46, 136, 0.16)' : 'rgba(0, 255, 156, 0.15)';
    const xMin = -ARENA_HALF_W;
    const xMax = ARENA_HALF_W;
    const zMin = -ARENA_HALF_D;
    const zMax = ARENA_HALF_D;

    const deckPoly = camera.projectClippedPolygon(
      [
        { x: xMin, y: 0, z: zMin },
        { x: xMin, y: 0, z: zMax },
        { x: xMax, y: 0, z: zMax },
        { x: xMax, y: 0, z: zMin },
      ],
      cam,
      vp,
      0.4
    );
    if (deckPoly.length < 3) return;

    let minY = vp.y + vp.h;
    let maxY = vp.y;
    for (const p of deckPoly) {
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }

    const gradTop = Math.max(vp.y, minY);
    const gradBot = Math.min(vp.y + vp.h, Math.max(gradTop + 20, maxY));
    const deckGrad = ctx.createLinearGradient(0, gradTop, 0, gradBot);
    deckGrad.addColorStop(0, 'rgba(6, 15, 29, 0.84)');
    deckGrad.addColorStop(0.55, 'rgba(5, 12, 24, 0.94)');
    deckGrad.addColorStop(1, 'rgba(3, 7, 15, 0.98)');
    ctx.fillStyle = deckGrad;
    ctx.beginPath();
    ctx.moveTo(deckPoly[0].x, deckPoly[0].y);
    for (let i = 1; i < deckPoly.length; i++) {
      ctx.lineTo(deckPoly[i].x, deckPoly[i].y);
    }
    ctx.closePath();
    ctx.fill();

    const strokeLine3D = (a: Vec3, b: Vec3) => {
      const seg = camera.projectClippedLine(a, b, cam, vp, 0.4);
      if (!seg) return;
      ctx.moveTo(seg[0].x, seg[0].y);
      ctx.lineTo(seg[1].x, seg[1].y);
    };

    // Clean 6m CS2 tactical floor grid across the wide 76m x 76m arena
    ctx.strokeStyle = accentDim;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    for (let x = -36; x <= 36; x += 6) {
      strokeLine3D({ x, y: 0, z: zMin }, { x, y: 0, z: zMax });
    }
    for (let z = -36; z <= 36; z += 6) {
      strokeLine3D({ x: xMin, y: 0, z }, { x: xMax, y: 0, z });
    }
    ctx.stroke();

    // Subtle longitudinal CS2 3-Lane visual guide strips separating A-Site (West) | MID | B-Site (East) — zero barrier!
    ctx.strokeStyle = isBoss ? 'rgba(255, 159, 28, 0.14)' : 'rgba(0, 229, 255, 0.14)';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    for (const laneDividerX of [-15.5, 15.5]) {
      strokeLine3D({ x: laneDividerX, y: 0.012, z: zMin + 9 }, { x: laneDividerX, y: 0.012, z: zMax - 9 });
    }
    ctx.stroke();

    // Subtle decorative center crosshair compass on the floor at (0, 0) (no barrier!)
    ctx.strokeStyle = isBoss ? 'rgba(255, 159, 28, 0.24)' : 'rgba(0, 229, 255, 0.22)';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    strokeLine3D({ x: -4.2, y: 0.015, z: 0 }, { x: 4.2, y: 0.015, z: 0 });
    strokeLine3D({ x: 0, y: 0.015, z: -4.2 }, { x: 0, y: 0.015, z: 4.2 });
    ctx.stroke();

    // Clean CS2 Team Spawn Zone floor pads (South = Player Spawn, North = Enemy Spawn; free roaming everywhere!)
    const drawSpawnPad = (
      zone: { minX: number; maxX: number; minZ: number; maxZ: number },
      fill: string,
      stroke: string
    ) => {
      const poly = camera.projectClippedPolygon(
        [
          { x: zone.minX, y: 0.015, z: zone.minZ },
          { x: zone.minX, y: 0.015, z: zone.maxZ },
          { x: zone.maxX, y: 0.015, z: zone.maxZ },
          { x: zone.maxX, y: 0.015, z: zone.minZ },
        ],
        cam,
        vp,
        0.4
      );
      if (poly.length < 3) return;
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.moveTo(poly[0].x, poly[0].y);
      for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i].x, poly[i].y);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1.9;
      ctx.stroke();
    };
    drawSpawnPad(PLAYER_SPAWN_ZONE, 'rgba(0, 255, 156, 0.075)', 'rgba(0, 255, 156, 0.45)');
    drawSpawnPad(ENEMY_SPAWN_ZONE, 'rgba(255, 46, 136, 0.075)', 'rgba(255, 46, 136, 0.45)');

    // Glowing outer perimeter walls / rails around all 4 arena boundaries
    const drawPerimeterEdge = (a: Vec3, b: Vec3, posts: number) => {
      const wallPoly = camera.projectClippedPolygon(
        [
          { x: a.x, y: 0, z: a.z },
          { x: a.x, y: 1.05, z: a.z },
          { x: b.x, y: 1.05, z: b.z },
          { x: b.x, y: 0, z: b.z },
        ],
        cam,
        vp,
        0.4
      );
      if (wallPoly.length >= 3) {
        ctx.fillStyle = isBoss ? 'rgba(255, 46, 136, 0.07)' : 'rgba(0, 229, 255, 0.06)';
        ctx.beginPath();
        ctx.moveTo(wallPoly[0].x, wallPoly[0].y);
        for (let i = 1; i < wallPoly.length; i++) ctx.lineTo(wallPoly[i].x, wallPoly[i].y);
        ctx.closePath();
        ctx.fill();
      }

      ctx.strokeStyle = accent;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      strokeLine3D(a, b);
      ctx.stroke();

      ctx.strokeStyle = isBoss ? 'rgba(255, 46, 136, 0.6)' : 'rgba(0, 229, 255, 0.55)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      strokeLine3D({ x: a.x, y: 1.05, z: a.z }, { x: b.x, y: 1.05, z: b.z });
      for (let i = 0; i <= posts; i++) {
        const t = i / posts;
        const px = a.x + (b.x - a.x) * t;
        const pz = a.z + (b.z - a.z) * t;
        strokeLine3D({ x: px, y: 0, z: pz }, { x: px, y: 1.2, z: pz });
      }
      ctx.stroke();
    };

    drawPerimeterEdge({ x: xMin, y: 0, z: zMin }, { x: xMin, y: 0, z: zMax }, 8);
    drawPerimeterEdge({ x: xMax, y: 0, z: zMin }, { x: xMax, y: 0, z: zMax }, 8);
    drawPerimeterEdge({ x: xMin, y: 0, z: zMax }, { x: xMax, y: 0, z: zMax }, 7);
    drawPerimeterEdge({ x: xMin, y: 0, z: zMin }, { x: xMax, y: 0, z: zMin }, 7);
  }
}
