import cyberCityUrl from '../assets/bg-cyber-city.jpg';
import { BRIDGE_HALF_WIDTH, Camera, type Camera3DState, type ViewportRect } from './camera';
import { computeFighterSkeleton3D, getArenaZoneLines, getSpearSpawnPoint3D } from './fighter';
import { getSpearSegment3D, GRAVITY_3D, predictTrajectoryPoints3D } from './physics';
import type {
  FighterState,
  FloatingText,
  GameMode,
  ObstacleEntity,
  Particle,
  ShockwaveRing,
  SpearEntity,
  Vec3,
} from './types';
import { WEAPONS } from './weapons';

interface RainStreak {
  u: number;
  y: number;
  speed: number;
  len: number;
  alpha: number;
}

export interface RenderContextData {
  ctx: CanvasRenderingContext2D;
  camera: Camera;
  p1: FighterState;
  p2: FighterState;
  enemies?: FighterState[];
  spears: SpearEntity[];
  obstacles: ObstacleEntity[];
  particles: Particle[];
  rings: ShockwaveRing[];
  texts: FloatingText[];
  mode: GameMode;
  windAccelX: number;
  arenaDistance: number;
  bulletTimeIntensity: number;
  deathSlowMoIntensity?: number;
  hitmarkerAlpha?: number;
  hitmarkerHeadshot?: boolean;
  playerDamageFlash?: number;
  laserAimCharges: number;
  time: number;
  isBossWave: boolean;
  isMenuDemo: boolean;
  showThrowHint: boolean;
  showDodgeHint: boolean;
}

/**
 * Zero-shadowBlur Hybrid CS2 First-Person + 3rd-Person Matrix Renderer:
 * - Renders volumetric Armored Cyberpunk Tactical Agents (not plain stickmen!)
 * - Renders a sleek CS2 First-Person Cyber-Pistol Viewmodel (with recoil, muzzle flash, jump/crouch bob)
 *   during normal combat, and seamlessly swings out to show your full armored agent in 82° Matrix Backbend
 *   whenever Matrix Dodge is active!
 */
export class NeonRenderer {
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

    for (let i = 0; i < 16; i++) {
      this.rain.push({
        u: (i + 0.5) / 16,
        y: Math.random() * 600,
        speed: 75 + Math.random() * 85,
        len: 30 + Math.random() * 48,
        alpha: 0.08 + Math.random() * 0.1,
      });
    }
  }

  updateAmbient(dt: number): void {
    for (const r of this.rain) {
      r.y += r.speed * dt;
      if (r.y > 760) r.y = -60;
    }
  }

  render(data: RenderContextData): void {
    const { ctx, camera, mode, isMenuDemo } = data;
    ctx.setTransform(camera.dpr, 0, 0, camera.dpr, 0, 0);

    if (!isMenuDemo && mode === 'local2p') {
      const halfW = Math.floor(camera.width * 0.5);
      const leftVp: ViewportRect = { x: 0, y: 0, w: halfW, h: camera.height };
      const rightVp: ViewportRect = { x: halfW, y: 0, w: camera.width - halfW, h: camera.height };

      this.renderViewport(data, data.p1, [data.p2], leftVp, false);
      this.renderViewport(data, data.p2, [data.p1], rightVp, false);

      ctx.setTransform(camera.dpr, 0, 0, camera.dpr, 0, 0);
      ctx.strokeStyle = '#00e5ff';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(halfW, 0);
      ctx.lineTo(halfW, camera.height);
      ctx.stroke();
    } else {
      const fullVp: ViewportRect = { x: 0, y: 0, w: camera.width, h: camera.height };
      const opponents = data.enemies && data.enemies.length > 0 ? data.enemies : [data.p2];
      this.renderViewport(data, data.p1, opponents, fullVp, data.laserAimCharges > 0);
    }
  }

  private renderViewport(
    data: RenderContextData,
    viewer: FighterState,
    opponents: FighterState[],
    vp: ViewportRect,
    hasLaserAim: boolean
  ): void {
    const {
      ctx,
      camera,
      spears,
      obstacles,
      particles,
      rings,
      texts,
      arenaDistance,
      bulletTimeIntensity,
      deathSlowMoIntensity = 0,
      hitmarkerAlpha = 0,
      hitmarkerHeadshot = false,
      playerDamageFlash = 0,
      time,
      isBossWave,
      isMenuDemo,
      showThrowHint,
      showDodgeHint,
    } = data;

    ctx.save();
    ctx.setTransform(camera.dpr, 0, 0, camera.dpr, 0, 0);
    ctx.beginPath();
    ctx.rect(vp.x, vp.y, vp.w, vp.h);
    ctx.clip();

    const cam = camera.buildOverShoulder(viewer, vp, bulletTimeIntensity, isMenuDemo);

    // 1. Cyberpunk City Panorama + Rain
    this.drawCityBackdrop(ctx, vp, viewer, cam, isBossWave, bulletTimeIntensity);
    this.drawAmbientRain(ctx, vp, isBossWave, bulletTimeIntensity);

    // 2. 3D Perspective Cyber-Bridge
    this.drawBridge3D(ctx, camera, cam, vp, arenaDistance, isBossWave);

    // 3. Depth-sorted 3D scene items (furthest -> nearest)
    const drawList: { depth: number; draw: () => void }[] = [];

    // Distant Armored Opponents (supports 1v1, 1v2, 1v3, 1v4, 1v5 Boss Squad, 1v6!)
    let primaryOppZ = arenaDistance;
    let nearestOppDist = Infinity;
    for (const opponent of opponents) {
      if (!opponent.alive && opponent.deathTimer > 1.8) continue;
      const oppDepth = (opponent.z - cam.pos.z) * cam.facingZ;
      if (oppDepth <= 0.35) continue;
      if (opponent.alive && oppDepth < nearestOppDist) {
        nearestOppDist = oppDepth;
        primaryOppZ = opponent.z;
      }
      drawList.push({
        depth: oppDepth,
        draw: () => {
          this.drawArmoredAgent3D(ctx, camera, cam, vp, opponent, time, 1.0);
          if (opponent.alive) {
            this.drawEnemyHpBar(ctx, camera, cam, vp, opponent);
          }
        },
      });
    }

    // Viewer's own full 3D Armored Agent — ONLY shown when Matrix 3rd-person camera pulls out (or in Menu Demo)!
    if (cam.thirdPersonBlend > 0.1) {
      const viewerDepth = (viewer.z - cam.pos.z) * cam.facingZ;
      const bodyAlpha = isMenuDemo ? 1.0 : Math.min(1, (cam.thirdPersonBlend - 0.1) / 0.35);
      drawList.push({
        depth: viewerDepth,
        draw: () => {
          this.drawArmoredAgent3D(ctx, camera, cam, vp, viewer, time, bodyAlpha);
        },
      });
    }

    for (const obs of obstacles) {
      if (!obs.alive) continue;
      const d = (obs.z - cam.pos.z) * cam.facingZ;
      if (d <= 0.5) continue;
      drawList.push({
        depth: d,
        draw: () => this.drawObstacle3D(ctx, camera, cam, vp, obs, time),
      });
    }

    for (const sp of spears) {
      const d = (sp.z - cam.pos.z) * cam.facingZ;
      if (d <= 0.35) continue;
      drawList.push({
        depth: d,
        draw: () => this.drawBullet3D(ctx, camera, cam, vp, sp, bulletTimeIntensity),
      });
    }

    for (const r of rings) {
      const d = (r.z - cam.pos.z) * cam.facingZ;
      if (d <= 0.35) continue;
      drawList.push({
        depth: d,
        draw: () => this.drawRing3D(ctx, camera, cam, vp, r),
      });
    }

    drawList.sort((a, b) => b.depth - a.depth);
    for (const item of drawList) item.draw();

    // 4. Straight Laser Sightline
    if (!isMenuDemo && viewer.alive && viewer.throwCooldown <= 0.15) {
      this.drawLaserSight3D(ctx, camera, cam, vp, viewer, primaryOppZ, hasLaserAim);
    }

    // 5. 3D Particles & Floating Callouts
    this.drawParticles3D(ctx, camera, cam, vp, particles);
    this.drawFloatingTexts3D(ctx, camera, cam, vp, texts);

    // 6. CS2 First-Person Cyber-Pistol Viewmodel (slides cleanly out when Matrix 3rd-person activates!)
    if (!isMenuDemo && viewer.alive && cam.thirdPersonBlend < 0.85) {
      this.drawFirstPersonWeapon(ctx, vp, viewer, 1 - cam.thirdPersonBlend, time);
    }

    // 7. Threat Cues, Onboarding & CS2 Crosshair
    if (!isMenuDemo && viewer.alive) {
      this.drawIncomingThreatCue3D(ctx, camera, cam, vp, viewer, spears, time);
      if (showThrowHint && viewer.id === 'p1') {
        this.drawOnboardingBanner(ctx, vp, 'WASD MOVE • MOUSE AIM • CLICK SHOOT', '#00e5ff', 0.24);
      }
      if (showDodgeHint && viewer.id === 'p1') {
        const isTouch = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
        this.drawOnboardingBanner(
          ctx,
          vp,
          isTouch ? 'BULLET INCOMING — HOLD MATRIX!' : 'BULLET INCOMING — HOLD RIGHT-CLICK / SHIFT!',
          '#00ff9c',
          0.31
        );
      }
      this.drawCrosshair(
        ctx,
        vp,
        viewer,
        viewer.id === 'p1' ? hitmarkerAlpha : 0,
        viewer.id === 'p1' ? hitmarkerHeadshot : false
      );
    }

    // 7b. Brief Crimson Edge Flash when Player takes a hit (instant non-verbal damage cue!)
    if (!isMenuDemo && viewer.id === 'p1' && playerDamageFlash > 0.04 && deathSlowMoIntensity <= 0.05) {
      ctx.strokeStyle = `rgba(255, 36, 86, ${(0.52 * playerDamageFlash).toFixed(2)})`;
      ctx.lineWidth = 14;
      ctx.strokeRect(vp.x + 7, vp.y + 7, vp.w - 14, vp.h - 14);
    }

    // 8. Bullet-Time green edge indicator OR Crimson Fatal-Impact Glitch Overlay (totally distinct!)
    if (deathSlowMoIntensity > 0.05 && !isMenuDemo) {
      const a = Math.min(1, deathSlowMoIntensity);
      // Crimson red vignette tint & heavy red frame
      ctx.fillStyle = `rgba(255, 24, 68, ${(0.15 * a).toFixed(3)})`;
      ctx.fillRect(vp.x, vp.y, vp.w, vp.h);

      ctx.strokeStyle = `rgba(255, 36, 86, ${(0.62 * a).toFixed(2)})`;
      ctx.lineWidth = 12;
      ctx.strokeRect(vp.x + 6, vp.y + 6, vp.w - 12, vp.h - 12);

      // Subtle cyberpunk horizontal glitch bars
      ctx.fillStyle = `rgba(255, 46, 100, ${(0.14 * a).toFixed(2)})`;
      for (let k = 0; k < 5; k++) {
        const gy = vp.y + (((time * 420 + k * 157) % Math.max(100, vp.h)));
        ctx.fillRect(vp.x, gy, vp.w, 2 + (k % 3));
      }

      ctx.font = '900 13px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(10, 2, 6, 0.92)';
      const msg = '[ SIGNAL LOST • FATAL IMPACT ]';
      ctx.strokeText(msg, vp.x + vp.w * 0.5, vp.y + vp.h - 92);
      ctx.fillStyle = `rgba(255, 70, 110, ${(0.95 * a).toFixed(2)})`;
      ctx.fillText(msg, vp.x + vp.w * 0.5, vp.y + vp.h - 92);
    } else if (bulletTimeIntensity > 0.05 && !isMenuDemo) {
      ctx.strokeStyle = `rgba(0, 255, 156, ${(0.34 * bulletTimeIntensity).toFixed(2)})`;
      ctx.lineWidth = 8;
      ctx.strokeRect(vp.x + 4, vp.y + 4, vp.w - 8, vp.h - 8);
      ctx.font = '800 11px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = `rgba(0, 255, 156, ${(0.9 * bulletTimeIntensity).toFixed(2)})`;
      ctx.fillText('<< MATRIX BULLET-TIME >>', vp.x + vp.w * 0.5, vp.y + vp.h - 104);
    }

    ctx.restore();
  }

  private ensureBgCache(width: number, height: number, isBossWave: boolean): HTMLCanvasElement | null {
    if (typeof document === 'undefined') return null;
    // Generous 1.32x padding so panning the cyberpunk skyline on CS2 mouselook never exposes edges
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

  private drawCityBackdrop(
    ctx: CanvasRenderingContext2D,
    vp: ViewportRect,
    _viewer: FighterState,
    cam: Camera3DState,
    isBossWave: boolean,
    bulletTime: number
  ): void {
    const cache = this.ensureBgCache(vp.w, vp.h, isBossWave);
    if (cache) {
      const maxX = Math.max(0, (cache.width - vp.w) * 0.48);
      const maxY = Math.max(0, (cache.height - vp.h) * 0.48);
      const px = Math.max(-maxX, Math.min(maxX, -cam.yaw * vp.w * 0.24));
      const py = Math.max(-maxY, Math.min(maxY, cam.pitch * vp.h * 0.3 + (cam.pos.y - 1.66) * 8));
      ctx.drawImage(cache, vp.x + (vp.w - cache.width) * 0.5 + px, vp.y + (vp.h - cache.height) * 0.5 + py);
    } else {
      ctx.fillStyle = '#030812';
      ctx.fillRect(vp.x, vp.y, vp.w, vp.h);
    }

    if (bulletTime > 0.05) {
      ctx.fillStyle = `rgba(0, 255, 156, ${(0.07 * bulletTime).toFixed(3)})`;
      ctx.fillRect(vp.x, vp.y, vp.w, vp.h);
    }
  }

  private drawAmbientRain(ctx: CanvasRenderingContext2D, vp: ViewportRect, isBoss: boolean, bulletTime: number): void {
    const rgb = isBoss ? '255, 92, 168' : '0, 255, 156';
    const boost = 1 + bulletTime;
    for (const r of this.rain) {
      const x = vp.x + r.u * vp.w;
      const y = vp.y + (r.y % (vp.h * 0.55));
      ctx.fillStyle = `rgba(${rgb}, ${Math.min(0.28, r.alpha * boost).toFixed(2)})`;
      ctx.fillRect(x, y, 1.6, r.len);
    }
  }

  private drawBridge3D(
    ctx: CanvasRenderingContext2D,
    camera: Camera,
    cam: Camera3DState,
    vp: ViewportRect,
    arenaDistance: number,
    isBoss: boolean
  ): void {
    const accent = isBoss ? '#ff2e88' : '#00ff9c';
    const accentDim = isBoss ? 'rgba(255, 46, 136, 0.22)' : 'rgba(0, 255, 156, 0.2)';
    const zNear = cam.facingZ === 1 ? -4 : arenaDistance + 4;
    const zFar = cam.facingZ === 1 ? Math.max(66, arenaDistance + 14) : -14;

    // 1. Clipped 3D Rooftop Deck Polygon (guaranteed zero distortion at ANY mouselook angle!)
    const deckPoly = camera.projectClippedPolygon(
      [
        { x: -BRIDGE_HALF_WIDTH, y: 0, z: zNear },
        { x: -BRIDGE_HALF_WIDTH, y: 0, z: zFar },
        { x: BRIDGE_HALF_WIDTH, y: 0, z: zFar },
        { x: BRIDGE_HALF_WIDTH, y: 0, z: zNear },
      ],
      cam,
      vp,
      0.6
    );
    if (deckPoly.length < 3) return;

    let minY = vp.y + vp.h;
    let maxY = vp.y;
    for (const p of deckPoly) {
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }

    const deckGrad = ctx.createLinearGradient(0, Math.max(vp.y, minY), 0, Math.min(vp.y + vp.h, Math.max(minY + 20, maxY)));
    deckGrad.addColorStop(0, 'rgba(6, 16, 32, 0.8)');
    deckGrad.addColorStop(0.5, 'rgba(5, 12, 26, 0.94)');
    deckGrad.addColorStop(1, 'rgba(3, 7, 16, 0.98)');
    ctx.fillStyle = deckGrad;
    ctx.beginPath();
    ctx.moveTo(deckPoly[0].x, deckPoly[0].y);
    for (let i = 1; i < deckPoly.length; i++) {
      ctx.lineTo(deckPoly[i].x, deckPoly[i].y);
    }
    ctx.closePath();
    ctx.fill();

    const strokeLine3D = (a: Vec3, b: Vec3) => {
      const seg = camera.projectClippedLine(a, b, cam, vp, 0.6);
      if (!seg) return;
      ctx.moveTo(seg[0].x, seg[0].y);
      ctx.lineTo(seg[1].x, seg[1].y);
    };

    // 2. Clipped perspective grid lines (wide tactical arena!)
    ctx.strokeStyle = accentDim;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (const laneX of [-5.6, -4.2, -2.8, -1.4, 0, 1.4, 2.8, 4.2, 5.6]) {
      strokeLine3D({ x: laneX, y: 0, z: zNear }, { x: laneX, y: 0, z: zFar });
    }
    const zMin = Math.min(zNear, zFar);
    const zMax = Math.max(zNear, zFar);
    for (let z = Math.ceil(zMin / 4) * 4; z <= zMax; z += 4) {
      strokeLine3D({ x: -BRIDGE_HALF_WIDTH, y: 0, z }, { x: BRIDGE_HALF_WIDTH, y: 0, z });
    }
    ctx.stroke();

    // 2b. Middle Neutral Separation Zone (Player |   | Bots) with 2 glowing floor boundary lines!
    const { p1MaxZ, p2MinZ } = getArenaZoneLines(arenaDistance);
    const neutralPoly = camera.projectClippedPolygon(
      [
        { x: -BRIDGE_HALF_WIDTH, y: 0.01, z: p1MaxZ },
        { x: -BRIDGE_HALF_WIDTH, y: 0.01, z: p2MinZ },
        { x: BRIDGE_HALF_WIDTH, y: 0.01, z: p2MinZ },
        { x: BRIDGE_HALF_WIDTH, y: 0.01, z: p1MaxZ },
      ],
      cam,
      vp,
      0.6
    );
    if (neutralPoly.length >= 3) {
      ctx.fillStyle = isBoss ? 'rgba(255, 159, 28, 0.10)' : 'rgba(0, 229, 255, 0.08)';
      ctx.beginPath();
      ctx.moveTo(neutralPoly[0].x, neutralPoly[0].y);
      for (let i = 1; i < neutralPoly.length; i++) {
        ctx.lineTo(neutralPoly[i].x, neutralPoly[i].y);
      }
      ctx.closePath();
      ctx.fill();

      // Subtle diagonal tactical hatch marks inside the neutral buffer strip
      ctx.strokeStyle = isBoss ? 'rgba(255, 159, 28, 0.22)' : 'rgba(0, 229, 255, 0.18)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      for (let hx = -BRIDGE_HALF_WIDTH; hx <= BRIDGE_HALF_WIDTH - 1.2; hx += 2.2) {
        strokeLine3D({ x: hx, y: 0.015, z: p1MaxZ }, { x: Math.min(BRIDGE_HALF_WIDTH, hx + 1.8), y: 0.015, z: p2MinZ });
      }
      ctx.stroke();
    }

    // Two distinct glowing floor boundary lines: Player limit (Neon Green) & Bot limit (Neon Pink)
    const drawZoneLine = (zLine: number, glowCol: string, coreCol: string) => {
      const seg = camera.projectClippedLine(
        { x: -BRIDGE_HALF_WIDTH, y: 0.02, z: zLine },
        { x: BRIDGE_HALF_WIDTH, y: 0.02, z: zLine },
        cam,
        vp,
        0.6
      );
      if (!seg) return;
      ctx.strokeStyle = glowCol;
      ctx.lineWidth = 6.5;
      ctx.beginPath();
      ctx.moveTo(seg[0].x, seg[0].y);
      ctx.lineTo(seg[1].x, seg[1].y);
      ctx.stroke();

      ctx.strokeStyle = coreCol;
      ctx.lineWidth = 2.4;
      ctx.stroke();

      // Side-rail marker posts right on the zone lines so boundaries pop even at FPS eye level
      ctx.strokeStyle = coreCol;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      for (const side of [-BRIDGE_HALF_WIDTH, BRIDGE_HALF_WIDTH]) {
        strokeLine3D({ x: side, y: 0, z: zLine }, { x: side, y: 1.25, z: zLine });
      }
      ctx.stroke();
    };
    drawZoneLine(p1MaxZ, 'rgba(0, 255, 156, 0.34)', '#00ff9c');
    drawZoneLine(p2MinZ, 'rgba(255, 46, 136, 0.34)', '#ff2e88');

    // 3. Clipped glowing deck edges
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    strokeLine3D({ x: -BRIDGE_HALF_WIDTH, y: 0, z: zNear }, { x: -BRIDGE_HALF_WIDTH, y: 0, z: zFar });
    strokeLine3D({ x: BRIDGE_HALF_WIDTH, y: 0, z: zNear }, { x: BRIDGE_HALF_WIDTH, y: 0, z: zFar });
    ctx.stroke();

    // 4. Clipped elevated neon handrails & cyber-pylons
    ctx.strokeStyle = isBoss ? 'rgba(255, 46, 136, 0.55)' : 'rgba(0, 229, 255, 0.5)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    strokeLine3D({ x: -BRIDGE_HALF_WIDTH, y: 0.72, z: zNear }, { x: -BRIDGE_HALF_WIDTH, y: 0.72, z: zFar });
    strokeLine3D({ x: BRIDGE_HALF_WIDTH, y: 0.72, z: zNear }, { x: BRIDGE_HALF_WIDTH, y: 0.72, z: zFar });
    for (let z = 0; z <= arenaDistance + 10; z += 10) {
      for (const side of [-BRIDGE_HALF_WIDTH, BRIDGE_HALF_WIDTH]) {
        strokeLine3D({ x: side, y: 0, z }, { x: side, y: 0.95, z });
      }
    }
    ctx.stroke();
  }

  /**
   * Classic Sleek Glowing Neon Matrix Stick-Agent (clean from every 3D angle, zero polygon artifacts!):
   * Dual-pass luminous neon limbs, crisp dark cyber-core head, iconic 3-stage Matrix backbend
   * ghost afterimages, armor helmet arc, personal energy shield dome, and 3D cyber-pistol.
   */
  private drawArmoredAgent3D(
    ctx: CanvasRenderingContext2D,
    camera: Camera,
    cam: Camera3DState,
    vp: ViewportRect,
    f: FighterState,
    time: number,
    outerAlpha: number
  ): void {
    // Soft dark ground shadow under feet (no circular border ring!)
    const baseProj = camera.project({ x: f.x, y: f.groundY + 0.01, z: f.z }, cam, vp);
    if (baseProj.visible) {
      const rx = Math.max(4, 0.38 * f.scale * baseProj.scale);
      const ry = Math.max(1.5, rx * 0.24);
      ctx.save();
      ctx.globalAlpha = outerAlpha * (f.jumpY > 0.05 ? 0.16 : 0.35);
      ctx.fillStyle = '#02060d';
      ctx.beginPath();
      ctx.ellipse(baseProj.x, baseProj.y, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Iconic 3-stage Matrix ghost afterimages while bending backward OR twisting sideways (Shift+A/D)!
    if (f.alive && (f.leanProgress > 0.14 || Math.abs(f.sideLean) > 0.15)) {
      this.drawArmoredPose3D(ctx, camera, cam, vp, f, f.leanProgress * 0.28, outerAlpha * 0.14, true, time, f.sideLean * 0.28);
      this.drawArmoredPose3D(ctx, camera, cam, vp, f, f.leanProgress * 0.56, outerAlpha * 0.22, true, time, f.sideLean * 0.56);
      this.drawArmoredPose3D(ctx, camera, cam, vp, f, f.leanProgress * 0.82, outerAlpha * 0.3, true, time, f.sideLean * 0.82);
    }

    const liveAlpha = outerAlpha * (f.alive ? 1.0 : Math.max(0.22, 1 - f.deathTimer * 0.55));
    this.drawArmoredPose3D(ctx, camera, cam, vp, f, f.leanProgress, liveAlpha, false, time, f.sideLean);
  }

  private drawArmoredPose3D(
    ctx: CanvasRenderingContext2D,
    camera: Camera,
    cam: Camera3DState,
    vp: ViewportRect,
    f: FighterState,
    leanVal: number,
    alpha: number,
    isGhost: boolean,
    time: number,
    sideLeanOverride?: number
  ): void {
    const sk = computeFighterSkeleton3D(f, leanVal, { sideLeanOverride });
    const s = f.scale;
    const fz = f.facingZ;

    const pBF = camera.project(sk.backFoot, cam, vp);
    const pFF = camera.project(sk.frontFoot, cam, vp);
    const pBK = camera.project(sk.backKnee, cam, vp);
    const pFK = camera.project(sk.frontKnee, cam, vp);
    const pHip = camera.project(sk.hip, cam, vp);
    const pSh = camera.project(sk.shoulderCenter, cam, vp);
    const pLS = camera.project(sk.leftShoulder, cam, vp);
    const pRS = camera.project(sk.rightShoulder, cam, vp);
    const pLE = camera.project(sk.leftElbow, cam, vp);
    const pRE = camera.project(sk.rightElbow, cam, vp);
    const pHead = camera.project(sk.head, cam, vp);
    const pOff = camera.project(sk.offHand, cam, vp);
    const pHand = camera.project(sk.spearHand, cam, vp);

    if (!pHip.visible || !pHead.visible) return;

    const strokeW = Math.max(2.0, pHip.scale * 0.082 * s);
    // Defeated fighters flicker crimson-red / white glitch sparks instead of staying steady green!
    const deadGlitch = !f.alive && !isGhost;
    const color = deadGlitch
      ? Math.floor(time * 26) % 3 === 0
        ? '#ffffff'
        : '#ff2e63'
      : f.hitFlashTimer > 0 && !isGhost
        ? '#ffffff'
        : f.color;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Build clean articulated neon skeleton path (zero distracting circular borders around body!)
    const traceBody = () => {
      ctx.beginPath();
      // Back & front legs
      ctx.moveTo(pBF.x, pBF.y);
      ctx.lineTo(pBK.x, pBK.y);
      ctx.lineTo(pHip.x, pHip.y);
      ctx.moveTo(pFF.x, pFF.y);
      ctx.lineTo(pFK.x, pFK.y);
      ctx.lineTo(pHip.x, pHip.y);
      // Spine & shoulders
      ctx.moveTo(pHip.x, pHip.y);
      ctx.lineTo(pSh.x, pSh.y);
      ctx.moveTo(pLS.x, pLS.y);
      ctx.lineTo(pRS.x, pRS.y);
      // Articulated Arms with Matrix balance-wave Elbows!
      ctx.moveTo(pLS.x, pLS.y);
      ctx.lineTo(pLE.x, pLE.y);
      ctx.lineTo(pOff.x, pOff.y);
      ctx.moveTo(pRS.x, pRS.y);
      ctx.lineTo(pRE.x, pRE.y);
      ctx.lineTo(pHand.x, pHand.y);
    };

    // Pass 1: Soft outer neon halo (cyan tint when Overcharged; zero circular border!)
    if (!isGhost) {
      ctx.strokeStyle = f.overcharged && f.alive ? '#00e5ff' : color;
      ctx.globalAlpha = alpha * (f.overcharged ? 0.42 : 0.28);
      ctx.lineWidth = strokeW * 2.15;
      traceBody();
      ctx.stroke();
      ctx.globalAlpha = alpha;
    }

    // Pass 2: Crisp main neon skeleton
    ctx.strokeStyle = color;
    ctx.lineWidth = strokeW;
    traceBody();
    ctx.stroke();

    // Pass 3: Bright inner white-hot core on live fighters
    if (!isGhost) {
      ctx.strokeStyle = '#e8fff7';
      ctx.globalAlpha = alpha * 0.65;
      ctx.lineWidth = Math.max(1.0, strokeW * 0.32);
      traceBody();
      ctx.stroke();
      ctx.globalAlpha = alpha;
    }

    // Classic Glowing Neon Head
    const headR = Math.max(4.5, sk.headRadius * pHead.scale);
    ctx.beginPath();
    ctx.arc(pHead.x, pHead.y, headR, 0, Math.PI * 2);
    ctx.fillStyle = isGhost ? color : '#061121';
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1.8, strokeW * 0.78);
    ctx.stroke();

    // Helmet Crest (Gold for armored / Boss)
    if (!isGhost && f.helmetHp > 0) {
      ctx.strokeStyle = '#ffd166';
      ctx.lineWidth = Math.max(2, strokeW * 0.65);
      ctx.beginPath();
      ctx.arc(pHead.x, pHead.y - headR * 0.08, headR * 1.24, Math.PI * 1.05, Math.PI * 1.95);
      ctx.stroke();
    }

    // High-Visibility 3D Tactical Cyber-Pistol in Avatar's Hand (clearly visible during Shift Matrix 3rd-Person!)
    if (!isGhost && f.alive) {
      const wCfg = WEAPONS[f.selectedWeapon];
      const weapon = f.selectedWeapon;
      const gunCol = f.overcharged ? '#00e5ff' : f.id === 'p1' ? wCfg.color : color;
      const pitchKick = f.aimPitch + f.recoilKick * 0.28;
      const fwd = {
        x: Math.sin(f.aimYaw) * Math.cos(pitchKick) * fz,
        y: Math.sin(pitchKick),
        z: Math.cos(f.aimYaw) * Math.cos(pitchKick) * fz,
      };
      // Build local 3D right & up basis perpendicular to barrel direction
      const rLen = Math.hypot(fwd.z, fwd.x) || 1;
      const right = { x: (fwd.z / rLen) * fz, y: 0, z: (-fwd.x / rLen) * fz };
      const up = { x: -fwd.x * fwd.y, y: Math.max(0.25, Math.cos(pitchKick)), z: -fwd.z * fwd.y };

      const gp = (lx: number, ly: number, lz: number) =>
        camera.project(
          {
            x: sk.spearHand.x + (right.x * lx + up.x * ly + fwd.x * lz) * s,
            y: sk.spearHand.y + (right.y * lx + up.y * ly + fwd.y * lz) * s,
            z: sk.spearHand.z + (right.z * lx + up.z * ly + fwd.z * lz) * s,
          },
          cam,
          vp
        );

      const slideLen = weapon === 'heavy' ? 0.62 : weapon === 'triple' ? 0.56 : 0.52;
      const extLen = weapon === 'heavy' ? 0.88 : weapon === 'neon' ? 0.78 : weapon === 'emp' ? 0.76 : 0.68;
      const blow = -f.recoilKick * 0.1;

      const gripBot = gp(0, -0.24, -0.08);
      const gripTopB = gp(0, 0.02, -0.02);
      const gripTopF = gp(0, 0.02, 0.13);
      const gripBotF = gp(0, -0.22, 0.06);

      const frameB = gp(0, 0.01, -0.08);
      const frameF = gp(0, 0.01, slideLen * 0.94);
      const slideB = gp(0, 0.17, -0.1 + blow);
      const slideF = gp(0, 0.17, slideLen + blow);
      const slideBotB = gp(0, 0.06, -0.09 + blow);
      const slideBotF = gp(0, 0.06, slideLen + blow);

      // Barrel extension / Suppressor / Compensator
      const supBotB = gp(0, 0.05, slideLen * 0.95);
      const supTopB = gp(0, 0.15, slideLen * 0.95);
      const supTopF = gp(0, 0.15, extLen);
      const supBotF = gp(0, 0.05, extLen);
      const muzzleTip = gp(0, 0.11, extLen + 0.07);

      // Mini Holographic Reflex Sight on top of the 3D slide!
      const optBL = gp(0, 0.17, 0.02 + blow);
      const optTL = gp(0, 0.27, 0.05 + blow);
      const optTR = gp(0, 0.27, 0.2 + blow);
      const optBR = gp(0, 0.17, 0.22 + blow);

      if (gripBot.visible && slideB.visible && slideF.visible && supTopF.visible && frameF.visible) {
        const edgeCol = '#bfeaff';

        // 1. Angled Sculpted Grip
        ctx.fillStyle = '#122136';
        ctx.strokeStyle = edgeCol;
        ctx.lineWidth = Math.max(1.4, strokeW * 0.35);
        ctx.beginPath();
        ctx.moveTo(gripBot.x, gripBot.y);
        ctx.lineTo(gripTopB.x, gripTopB.y);
        ctx.lineTo(gripTopF.x, gripTopF.y);
        ctx.lineTo(gripBotF.x, gripBotF.y);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // 2. Lower Frame + Under-barrel Tactical Module
        ctx.fillStyle = '#162942';
        ctx.beginPath();
        ctx.moveTo(frameB.x, frameB.y);
        ctx.lineTo(slideBotB.x, slideBotB.y);
        ctx.lineTo(slideBotF.x, slideBotF.y);
        ctx.lineTo(frameF.x, frameF.y);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // 3. Front Suppressor / Compensator / EMP Prong Extension
        ctx.fillStyle = weapon === 'heavy' ? '#362b14' : weapon === 'emp' ? '#2c1947' : '#101d30';
        ctx.strokeStyle = weapon === 'heavy' ? '#ffd166' : gunCol;
        ctx.lineWidth = Math.max(1.6, strokeW * 0.42);
        ctx.beginPath();
        ctx.moveTo(supBotB.x, supBotB.y);
        ctx.lineTo(supTopB.x, supTopB.y);
        ctx.lineTo(supTopF.x, supTopF.y);
        ctx.lineTo(supBotF.x, supBotF.y);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // 4. Chunky Metallic Blowback Top Slide
        ctx.fillStyle = '#253e5e';
        ctx.strokeStyle = edgeCol;
        ctx.lineWidth = Math.max(1.6, strokeW * 0.42);
        ctx.beginPath();
        ctx.moveTo(slideBotB.x, slideBotB.y);
        ctx.lineTo(slideB.x, slideB.y);
        ctx.lineTo(slideF.x, slideF.y);
        ctx.lineTo(slideBotF.x, slideBotF.y);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // 5. Holographic Reflex Sight Hood on top of slide
        if (optTL.visible && optTR.visible) {
          ctx.fillStyle = 'rgba(0, 229, 255, 0.28)';
          ctx.strokeStyle = gunCol;
          ctx.lineWidth = Math.max(1.3, strokeW * 0.34);
          ctx.beginPath();
          ctx.moveTo(optBL.x, optBL.y);
          ctx.lineTo(optTL.x, optTL.y);
          ctx.lineTo(optTR.x, optTR.y);
          ctx.lineTo(optBR.x, optBR.y);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        }

        // 6. Bright Glowing Dual-Pass Neon Energy Rail along slide (makes the pistol POP in Matrix 3rd-person!)
        const railB = gp(0, 0.12, 0.04 + blow);
        const railF = gp(0, 0.12, slideLen * 0.96 + blow);
        ctx.strokeStyle = gunCol;
        ctx.globalAlpha = alpha * 0.45;
        ctx.lineWidth = Math.max(4.5, strokeW * 1.15);
        ctx.beginPath();
        ctx.moveTo(railB.x, railB.y);
        ctx.lineTo(railF.x, railF.y);
        ctx.stroke();

        ctx.globalAlpha = alpha;
        ctx.lineWidth = Math.max(2.0, strokeW * 0.52);
        ctx.stroke();

        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = Math.max(0.9, strokeW * 0.22);
        ctx.stroke();

        // 7. Crisp 3D Muzzle Flash Starburst right off the avatar's gun when firing (epic in Matrix 3rd-person!)
        if (f.muzzleFlashTimer > 0 && muzzleTip.visible) {
          const fl = Math.min(1, f.muzzleFlashTimer / 0.035);
          const r = Math.max(8, strokeW * 3.8 * fl);
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(muzzleTip.x, muzzleTip.y, r * 0.48, 0, Math.PI * 2);
          ctx.fill();

          ctx.strokeStyle = gunCol;
          ctx.lineWidth = Math.max(1.8, strokeW * 0.5);
          for (let k = 0; k < 6; k++) {
            const a = (k / 6) * Math.PI * 2 + time * 16;
            ctx.beginPath();
            ctx.moveTo(muzzleTip.x, muzzleTip.y);
            ctx.lineTo(muzzleTip.x + Math.cos(a) * r, muzzleTip.y + Math.sin(a) * r);
            ctx.stroke();
          }
        }
      }
    }

    ctx.restore();
  }

  /**
   * True 3D-Projected CS2-Style First-Person Tactical Cyber-Pistol Viewmodel (lower-right foreground).
   * Renders genuine 3D foreshortened gunmetal prisms (Left / Top / Rear faces), animated blowback slide,
   * holographic reflex sight with glowing reticle, weapon-specific suppressor/compensator/EMP prongs,
   * sculpted tactical gloved hand + thumb grip, breathing + CS2 figure-8 walk-bob, and 3D muzzle flash!
   */
  private drawFirstPersonWeapon(
    ctx: CanvasRenderingContext2D,
    vp: ViewportRect,
    viewer: FighterState,
    visibility: number,
    time: number
  ): void {
    const wCfg = WEAPONS[viewer.selectedWeapon];
    const weapon = viewer.selectedWeapon;
    const gunAccent = viewer.overcharged ? '#00e5ff' : wCfg.color;
    const suitCol = viewer.color;

    const fov = Math.min(vp.w, vp.h) * 0.92;
    const cx = vp.x + vp.w * 0.5;
    const cy = vp.y + vp.h * 0.5;

    // Breathing + CS2 figure-8 walk-bob + mouselook sway + jump/crouch/landing dip + recoil!
    const crouchBobScale = viewer.crouchProgress > 0.35 ? 0.48 : 1.0;
    const walkX = Math.sin(viewer.walkCycle) * 0.055 * viewer.speedRatio * crouchBobScale;
    const walkY = Math.abs(Math.cos(viewer.walkCycle)) * 0.042 * viewer.speedRatio * crouchBobScale;
    const breathX = Math.sin(time * 2.2) * 0.012;
    const breathY = Math.cos(time * 4.4) * 0.009;
    const lookSwayX = -Math.max(-0.1, Math.min(0.1, viewer.lookYaw * 0.14));
    const lookSwayY = Math.max(-0.07, Math.min(0.07, viewer.lookPitch * 0.12));

    const tx = 1.02 + walkX + breathX + lookSwayX - viewer.crouchProgress * 0.09;
    const ty =
      -0.66 -
      walkY +
      breathY -
      lookSwayY -
      viewer.jumpY * 0.08 +
      viewer.landingDip * 0.45 -
      viewer.crouchProgress * 0.06 -
      (1 - visibility) * 1.45;
    const tz = 2.38 - viewer.recoilKick * 0.2;

    const yaw = -0.19 - Math.max(-0.09, Math.min(0.09, viewer.lookYaw * 0.09));
    const pitch = 0.048 + viewer.recoilKick * 0.19;
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const cosP = Math.cos(pitch);
    const sinP = Math.sin(pitch);

    // Local 3D weapon-space projector -> screen pixels
    const proj = (x: number, y: number, z: number): { x: number; y: number; s: number } => {
      // Pitch up around X, then yaw inward around Y
      const y1 = y * cosP + z * sinP;
      const z1 = -y * sinP + z * cosP;
      const x2 = x * cosY + z1 * sinY;
      const z2 = -x * sinY + z1 * cosY;

      const wx = x2 + tx;
      const wy = y1 + ty;
      const wz = Math.max(0.35, z2 + tz);
      const s = fov / wz;
      return { x: cx + wx * s, y: cy - wy * s, s };
    };

    const fillPoly = (
      pts: { x: number; y: number }[],
      fill: string | CanvasGradient,
      stroke?: string,
      lw = 1.2
    ) => {
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
      if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = lw;
        ctx.stroke();
      }
    };

    const drawBox = (
      x0: number,
      x1: number,
      y0: number,
      y1: number,
      z0: number,
      z1: number,
      cols: { left: string; top: string; rear: string; edge?: string; lw?: number }
    ) => {
      const lbb = proj(x0, y0, z0);
      const ltb = proj(x0, y1, z0);
      const lbf = proj(x0, y0, z1);
      const ltf = proj(x0, y1, z1);
      const rbb = proj(x1, y0, z0);
      const rtb = proj(x1, y1, z0);
      const rtf = proj(x1, y1, z1);
      const edge = cols.edge ?? 'rgba(145, 210, 255, 0.28)';
      const lw = cols.lw ?? 1.1;

      // Left face (visible because gun is to the right of camera)
      fillPoly([lbb, ltb, ltf, lbf], cols.left, edge, lw);
      // Top face (visible because gun is below eye-level)
      fillPoly([ltb, rtb, rtf, ltf], cols.top, edge, lw);
      // Rear backplate face (facing the player)
      fillPoly([lbb, rbb, rtb, ltb], cols.rear, edge, lw);
    };

    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, visibility));
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    const slideW = weapon === 'triple' ? 0.25 : weapon === 'heavy' ? 0.21 : 0.18;
    const muzzleZ = weapon === 'heavy' ? 2.95 : weapon === 'neon' ? 2.86 : weapon === 'emp' ? 2.75 : 2.52;

    // 1. WEAPON-SPECIFIC BARREL / SUPPRESSOR / COMPENSATOR (furthest forward!)
    if (weapon === 'neon') {
      // Matte tactical USP-S Cyber-Suppressor with glowing neon cooling rings
      drawBox(-0.11, 0.11, 0.12, 0.32, 1.92, 2.86, {
        left: '#0f1826',
        top: '#1c2b40',
        rear: '#0a101a',
        edge: 'rgba(130, 200, 240, 0.34)',
      });
      // Subtle glowing suppressor port rings near muzzle
      for (const rz of [2.52, 2.72]) {
        const a = proj(-0.115, 0.14, rz);
        const b = proj(-0.115, 0.31, rz);
        const c = proj(0.115, 0.31, rz);
        ctx.strokeStyle = gunAccent;
        ctx.lineWidth = 2.1;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.lineTo(c.x, c.y);
        ctx.stroke();
      }
    } else if (weapon === 'triple') {
      // Wide Tri-Barrel Cyber-Shotpistol Shroud
      drawBox(-0.27, 0.27, 0.08, 0.34, 1.85, 2.52, {
        left: '#122236',
        top: '#213a58',
        rear: '#0b1524',
        edge: gunAccent,
        lw: 1.4,
      });
    } else if (weapon === 'heavy') {
      // Heavy Desert-Eagle / Wingman Gold-Trimmed Ported Compensator
      drawBox(-0.2, 0.2, 0.06, 0.37, 1.92, 2.95, {
        left: '#241e12',
        top: '#3a3019',
        rear: '#16120b',
        edge: '#ffd166',
        lw: 1.5,
      });
      // 3 dark top compensator vents
      for (const vz of [2.15, 2.42, 2.68]) {
        fillPoly(
          [proj(-0.12, 0.375, vz), proj(0.12, 0.375, vz), proj(0.12, 0.375, vz + 0.13), proj(-0.12, 0.375, vz + 0.13)],
          '#090806',
          'rgba(255, 209, 102, 0.55)',
          1
        );
      }
    } else if (weapon === 'emp') {
      // Twin Protruding Purple Plasma Coil Prongs
      drawBox(-0.22, -0.1, 0.13, 0.31, 1.92, 2.75, {
        left: '#1d1230',
        top: '#322052',
        rear: '#120b1f',
        edge: '#c77dff',
      });
      drawBox(0.1, 0.22, 0.13, 0.31, 1.92, 2.75, {
        left: '#1d1230',
        top: '#322052',
        rear: '#120b1f',
        edge: '#c77dff',
      });
      // Crackling EMP plasma arc between prongs
      const pL = proj(-0.1, 0.22, 2.55);
      const pM = proj(0, 0.24 + Math.sin(time * 38) * 0.05, 2.62);
      const pR = proj(0.1, 0.22, 2.55);
      ctx.strokeStyle = '#e0aaff';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(pL.x, pL.y);
      ctx.lineTo(pM.x, pM.y);
      ctx.lineTo(pR.x, pR.y);
      ctx.stroke();
    }

    // 2. UNDER-BARREL TACTICAL LASER / LIGHT MODULE
    drawBox(-0.12, 0.12, -0.2, 0.0, 0.92, 1.84, {
      left: '#0c1522',
      top: '#172538',
      rear: '#080e18',
      edge: 'rgba(110, 175, 220, 0.28)',
    });
    // Tiny glowing tactical laser indicator dot on side of module
    const lasLed = proj(-0.125, -0.09, 1.48);
    ctx.fillStyle = gunAccent;
    ctx.beginPath();
    ctx.arc(lasLed.x, lasLed.y, Math.max(2, lasLed.s * 0.025), 0, Math.PI * 2);
    ctx.fill();

    // 3. LOWER POLYMER RECEIVER FRAME + TRIGGER GUARD + ANGLED GRIP
    // Angled Pistol Grip (slanted back slightly like a real pistol)
    const gL0 = proj(-0.14, -1.05, -0.28);
    const gL1 = proj(-0.14, -0.02, 0.04);
    const gL2 = proj(-0.14, -0.02, 0.56);
    const gL3 = proj(-0.14, -1.05, 0.26);
    const gR0 = proj(0.14, -1.05, -0.28);
    const gR1 = proj(0.14, -0.02, 0.04);
    fillPoly([gL0, gL1, gL2, gL3], '#111b2b', 'rgba(120, 175, 220, 0.25)', 1.2);
    fillPoly([gL0, gR0, gR1, gL1], '#0a111c', 'rgba(120, 175, 220, 0.2)', 1.1);

    // Trigger Guard silhouette
    const tg0 = proj(-0.08, -0.04, 0.52);
    const tg1 = proj(-0.08, -0.24, 0.56);
    const tg2 = proj(-0.08, -0.24, 0.96);
    const tg3 = proj(-0.08, -0.04, 0.98);
    ctx.strokeStyle = '#334d6e';
    ctx.lineWidth = Math.max(2.4, tg0.s * 0.025);
    ctx.beginPath();
    ctx.moveTo(tg0.x, tg0.y);
    ctx.lineTo(tg1.x, tg1.y);
    ctx.lineTo(tg2.x, tg2.y);
    ctx.lineTo(tg3.x, tg3.y);
    ctx.stroke();

    // Main Lower Receiver Frame
    drawBox(-slideW * 0.92, slideW * 0.92, -0.04, 0.13, -0.04, 1.94, {
      left: '#121f33',
      top: '#1e324d',
      rear: '#0b1422',
      edge: 'rgba(125, 190, 235, 0.3)',
    });

    // 4. GLOWING INNER CHAMBER / BARREL (revealed dramatically when slide kicks back on recoil!)
    const slideShift = -viewer.recoilKick * 0.36;
    if (viewer.recoilKick > 0.04) {
      drawBox(-slideW * 0.6, slideW * 0.6, 0.13, 0.32, 1.1, 1.96, {
        left: '#2a4563',
        top: gunAccent,
        rear: '#1a2f47',
        edge: '#ffffff',
        lw: 1.0,
      });
    }

    // 5. ANIMATED BLOWBACK TOP SLIDE (brushed metallic gunmetal + neon energy rail + serrations!)
    const sz0 = 0.0 + slideShift;
    const sz1 = 1.96 + slideShift;
    const slideLeftGrad = ctx.createLinearGradient(
      proj(-slideW, 0.38, sz0).x,
      proj(-slideW, 0.38, sz0).y,
      proj(-slideW, 0.12, sz1).x,
      proj(-slideW, 0.12, sz1).y
    );
    slideLeftGrad.addColorStop(0, '#2a405e');
    slideLeftGrad.addColorStop(0.55, '#192940');
    slideLeftGrad.addColorStop(1, '#101c2e');

    const slideTopGrad = ctx.createLinearGradient(
      proj(0, 0.38, sz0).x,
      proj(0, 0.38, sz0).y,
      proj(0, 0.38, sz1).x,
      proj(0, 0.38, sz1).y
    );
    slideTopGrad.addColorStop(0, '#395578');
    slideTopGrad.addColorStop(0.5, '#273c59');
    slideTopGrad.addColorStop(1, '#1a2c44');

    // Draw 3D slide with rich metallic gradients
    {
      const lbb = proj(-slideW, 0.12, sz0);
      const ltb = proj(-slideW, 0.38, sz0);
      const lbf = proj(-slideW, 0.12, sz1);
      const ltf = proj(-slideW, 0.38, sz1);
      const rbb = proj(slideW, 0.12, sz0);
      const rtb = proj(slideW, 0.38, sz0);
      const rtf = proj(slideW, 0.38, sz1);

      fillPoly([lbb, ltb, ltf, lbf], slideLeftGrad, 'rgba(165, 225, 255, 0.42)', 1.3);
      fillPoly([ltb, rtb, rtf, ltf], slideTopGrad, 'rgba(185, 235, 255, 0.48)', 1.3);
      fillPoly([lbb, rbb, rtb, ltb], '#0e1929', 'rgba(150, 210, 255, 0.36)', 1.2);
    }

    // Ejection Port cutout on top-right of slide (adds authentic mechanical detail!)
    fillPoly(
      [
        proj(-0.02, 0.385, 0.88 + slideShift),
        proj(slideW * 0.92, 0.385, 0.88 + slideShift),
        proj(slideW * 0.92, 0.385, 1.38 + slideShift),
        proj(-0.02, 0.385, 1.38 + slideShift),
      ],
      '#0b1320',
      'rgba(160, 220, 255, 0.45)',
      1.0
    );

    // 5 crisp diagonal rear slide grip serrations on Left Face
    ctx.strokeStyle = 'rgba(10, 18, 30, 0.78)';
    ctx.lineWidth = 2.0;
    for (let i = 0; i < 5; i++) {
      const zS = 0.12 + i * 0.085 + slideShift;
      const sTop = proj(-slideW - 0.004, 0.35, zS + 0.04);
      const sBot = proj(-slideW - 0.004, 0.16, zS);
      ctx.beginPath();
      ctx.moveTo(sTop.x, sTop.y);
      ctx.lineTo(sBot.x, sBot.y);
      ctx.stroke();
    }

    // Recessed Glowing Neon Energy Strip along Left Side of Slide (crisp dual-pass glow!)
    {
      const eBack = proj(-slideW - 0.005, 0.25, 0.62 + slideShift);
      const eFront = proj(-slideW - 0.005, 0.25, 1.84 + slideShift);
      ctx.strokeStyle = gunAccent;
      ctx.globalAlpha = visibility * 0.38;
      ctx.lineWidth = 7.5;
      ctx.beginPath();
      ctx.moveTo(eBack.x, eBack.y);
      ctx.lineTo(eFront.x, eFront.y);
      ctx.stroke();

      ctx.globalAlpha = visibility;
      ctx.lineWidth = 3.0;
      ctx.stroke();

      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.1;
      ctx.stroke();
    }

    // Top Center Neon Energy Rail Spine (forward of reflex sight)
    {
      const tBack = proj(0, 0.388, 1.42 + slideShift);
      const tFront = proj(0, 0.388, 1.86 + slideShift);
      ctx.strokeStyle = gunAccent;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(tBack.x, tBack.y);
      ctx.lineTo(tFront.x, tFront.y);
      ctx.stroke();
    }

    // Rear Backplate Striker Indicator + Glowing Twin Tritium Rear Dots
    {
      const dotL = proj(-slideW * 0.56, 0.34, sz0 - 0.005);
      const dotR = proj(slideW * 0.56, 0.34, sz0 - 0.005);
      const core = proj(0, 0.23, sz0 - 0.005);
      ctx.fillStyle = gunAccent;
      for (const d of [dotL, dotR]) {
        ctx.beginPath();
        ctx.arc(d.x, d.y, Math.max(2.2, d.s * 0.022), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = viewer.overcharged ? '#00e5ff' : 'rgba(130, 210, 255, 0.55)';
      ctx.fillRect(core.x - 5, core.y - 3, 10, 6);
    }

    // 6. SLEEK HOLOGRAPHIC REFLEX SIGHT (mounted atop rear slide!)
    {
      const oz0 = 0.14 + slideShift;
      const oz1 = 0.64 + slideShift;
      const ox = slideW * 0.78;
      // Reflex base mount
      drawBox(-ox, ox, 0.38, 0.43, oz0, oz1, {
        left: '#121d2d',
        top: '#1f3149',
        rear: '#0b121d',
        edge: 'rgba(140, 210, 255, 0.32)',
      });
      // Translucent cyan holographic glass window
      const gBL = proj(-ox * 0.85, 0.43, oz0 + 0.08);
      const gTL = proj(-ox * 0.72, 0.62, oz0 + 0.12);
      const gTR = proj(ox * 0.72, 0.62, oz0 + 0.12);
      const gBR = proj(ox * 0.85, 0.43, oz0 + 0.08);
      fillPoly([gBL, gTL, gTR, gBR], 'rgba(0, 229, 255, 0.12)', gunAccent, 1.8);

      // Left hood wall of optic for 3D depth
      const hFL = proj(-ox * 0.72, 0.62, oz1 - 0.04);
      const hFB = proj(-ox * 0.85, 0.43, oz1 - 0.02);
      fillPoly([gBL, gTL, hFL, hFB], '#132135', 'rgba(155, 220, 255, 0.45)', 1.2);

      // Floating glowing holographic reticle dot inside the glass!
      const retDot = proj(0, 0.52, oz0 + 0.18);
      ctx.fillStyle = gunAccent;
      ctx.beginPath();
      ctx.arc(retDot.x, retDot.y, Math.max(2.2, retDot.s * 0.018), 0, Math.PI * 2);
      ctx.fill();
    }

    // Front Tritium Blade Sight
    drawBox(-0.025, 0.025, 0.38, 0.45, 1.84 + slideShift, 1.94 + slideShift, {
      left: '#18283e',
      top: gunAccent,
      rear: gunAccent,
      edge: '#ffffff',
      lw: 0.9,
    });

    // 7. SCULPTED TACTICAL GLOVED HAND, THUMB & CYBER-SLEEVE FOREARM (CS2-style!)
    {
      const wristL = proj(-0.26, -1.18, -0.45);
      const wristR = proj(0.32, -1.06, -0.52);
      const armBotL = proj(-0.18, -2.35, -0.95);
      const armBotR = proj(0.75, -2.15, -1.05);

      // Dark matte cyber-tactical forearm sleeve
      const sleeveGrad = ctx.createLinearGradient(wristL.x, wristL.y, armBotR.x, armBotR.y);
      sleeveGrad.addColorStop(0, '#142033');
      sleeveGrad.addColorStop(0.5, '#0b1321');
      sleeveGrad.addColorStop(1, '#060b14');
      fillPoly([wristL, wristR, armBotR, armBotL], sleeveGrad, 'rgba(130, 195, 235, 0.35)', 1.5);

      // Neon suit-color glowing wrist cuff band
      const cuffL = proj(-0.25, -1.04, -0.4);
      const cuffR = proj(0.31, -0.94, -0.46);
      ctx.strokeStyle = suitCol;
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(cuffL.x, cuffL.y);
      ctx.lineTo(cuffR.x, cuffR.y);
      ctx.stroke();

      // Gloved Right Hand Palm wrapping around rear & left side of pistol grip
      const p0 = proj(-0.22, -1.02, -0.34);
      const p1 = proj(-0.23, -0.18, -0.08);
      const p2 = proj(-0.2, 0.04, 0.14);
      const p3 = proj(0.24, -0.02, -0.02);
      const p4 = proj(0.28, -0.92, -0.4);
      fillPoly([p0, p1, p2, p3, p4], '#152236', 'rgba(140, 200, 240, 0.38)', 1.4);

      // Sculpted Tactical Thumb resting naturally forward along left side of frame!
      const th0 = proj(-0.2, -0.12, 0.06);
      const th1 = proj(-0.21, 0.06, 0.24);
      const th2 = proj(-0.2, 0.07, 0.72);
      const th3 = proj(-0.19, -0.07, 0.68);
      const th4 = proj(-0.19, -0.16, 0.25);
      fillPoly([th0, th1, th2, th3, th4], '#1b2c45', 'rgba(160, 220, 255, 0.45)', 1.4);

      // Curled Gloved Fingers wrapping front of grip (3 layered knuckle bands)
      for (let fIdx = 0; fIdx < 3; fIdx++) {
        const fy = -0.34 - fIdx * 0.2;
        const fz = 0.44 - fIdx * 0.07;
        const f0 = proj(-0.17, fy + 0.08, fz - 0.14);
        const f1 = proj(-0.18, fy + 0.09, fz + 0.14);
        const f2 = proj(-0.16, fy - 0.07, fz + 0.12);
        const f3 = proj(-0.16, fy - 0.08, fz - 0.14);
        fillPoly([f0, f1, f2, f3], '#192840', 'rgba(145, 205, 245, 0.36)', 1.2);
      }
    }

    // 8. VIVID MULTI-RAY 3D MUZZLE FLASH STARBURST + EJECTED NEON CASING ON SHOT!
    if (viewer.muzzleFlashTimer > 0) {
      const mTip = proj(0, 0.23, muzzleZ + 0.16);
      const fScale = Math.min(1, viewer.muzzleFlashTimer / 0.055);
      const baseR = Math.max(12, mTip.s * 0.24 * fScale);

      // Outer glowing neon halo
      ctx.globalAlpha = visibility * 0.42 * fScale;
      ctx.fillStyle = gunAccent;
      ctx.beginPath();
      ctx.arc(mTip.x, mTip.y, baseR * 1.45, 0, Math.PI * 2);
      ctx.fill();

      // Sharp star spikes
      ctx.globalAlpha = visibility * fScale;
      ctx.strokeStyle = gunAccent;
      ctx.lineWidth = 3.6;
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2 + time * 18;
        const spike = baseR * (k % 2 === 0 ? 2.5 : 1.55);
        ctx.beginPath();
        ctx.moveTo(mTip.x, mTip.y);
        ctx.lineTo(mTip.x + Math.cos(a) * spike, mTip.y + Math.sin(a) * spike);
        ctx.stroke();
      }

      // White-hot core flash
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(mTip.x, mTip.y, baseR * 0.62, 0, Math.PI * 2);
      ctx.fill();

      // Tiny glowing ejected casing leaping out of the right ejection port!
      const eject = proj(0.32 + (1 - fScale) * 0.55, 0.44 + (1 - fScale) * 0.25, 1.05);
      ctx.fillStyle = weapon === 'heavy' ? '#ffd166' : gunAccent;
      ctx.fillRect(eject.x - 4, eject.y - 2, 8, 4);
    }

    ctx.restore();
  }

  private drawEnemyHpBar(
    ctx: CanvasRenderingContext2D,
    camera: Camera,
    cam: Camera3DState,
    vp: ViewportRect,
    opponent: FighterState
  ): void {
    const sk = computeFighterSkeleton3D(opponent);
    const pTop = camera.project({ x: sk.head.x, y: sk.head.y + 0.55 * opponent.scale, z: sk.head.z }, cam, vp);
    if (!pTop.visible) return;

    const bw = 44;
    const bh = 4.5;
    const bx = pTop.x - bw * 0.5;
    const by = pTop.y - 6;
    ctx.fillStyle = 'rgba(4, 10, 22, 0.85)';
    ctx.fillRect(bx, by, bw, bh);
    ctx.fillStyle = opponent.isBoss ? '#ffd166' : '#ff2e88';
    ctx.fillRect(bx, by, bw * Math.max(0, opponent.hp / opponent.maxHp), bh);
  }

  private drawBullet3D(
    ctx: CanvasRenderingContext2D,
    camera: Camera,
    cam: Camera3DState,
    vp: ViewportRect,
    sp: SpearEntity,
    bulletTime: number
  ): void {
    const { tail, tip } = getSpearSegment3D(sp);
    const seg = camera.projectClippedLine(tail, tip, cam, vp, 0.45);
    if (!seg) return;
    const [pTail, pTip] = seg;

    const col = sp.overcharged ? '#00e5ff' : sp.color;
    const widthPx = Math.max(2.0, Math.min(11, pTip.scale * (sp.weapon === 'heavy' ? 0.085 : 0.058)));

    ctx.save();
    if (sp.trail.length > 2 && !sp.stuck) {
      ctx.strokeStyle = col;
      ctx.globalAlpha = sp.deflected ? 0.2 : 0.36;
      ctx.lineWidth = Math.max(1.2, widthPx * 0.7);
      ctx.beginPath();
      let started = false;
      for (const pt of sp.trail) {
        const pp = camera.project(pt, cam, vp);
        if (!pp.visible) continue;
        if (!started) {
          ctx.moveTo(pp.x, pp.y);
          started = true;
        } else {
          ctx.lineTo(pp.x, pp.y);
        }
      }
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    if (bulletTime > 0.15 && sp.active && !sp.deflected) {
      const pMid = camera.project({ x: sp.x, y: sp.y, z: sp.z }, cam, vp);
      if (pMid.visible) {
        ctx.strokeStyle = `rgba(0, 255, 156, ${(0.58 * bulletTime).toFixed(2)})`;
        ctx.lineWidth = 1.6;
        const r = Math.max(8, pMid.scale * 0.36);
        ctx.beginPath();
        ctx.arc(pMid.x, pMid.y, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(pMid.x, pMid.y, r * 1.55, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    ctx.lineCap = 'round';
    ctx.strokeStyle = col;
    ctx.globalAlpha = 0.34;
    ctx.lineWidth = widthPx * 2.5;
    ctx.beginPath();
    ctx.moveTo(pTail.x, pTail.y);
    ctx.lineTo(pTip.x, pTip.y);
    ctx.stroke();

    ctx.globalAlpha = 1;
    ctx.lineWidth = widthPx * 1.15;
    ctx.stroke();

    ctx.fillStyle = sp.weapon === 'heavy' ? '#ffd166' : '#ffffff';
    ctx.beginPath();
    ctx.arc(pTip.x, pTip.y, Math.max(3.2, widthPx * 1.05), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private drawLaserSight3D(
    ctx: CanvasRenderingContext2D,
    camera: Camera,
    cam: Camera3DState,
    vp: ViewportRect,
    viewer: FighterState,
    opponentZ: number,
    isLaser: boolean
  ): void {
    const spawn = getSpearSpawnPoint3D(viewer);
    const pts = predictTrajectoryPoints3D(
      spawn,
      viewer.facingZ,
      viewer.aimYaw,
      viewer.aimPitch,
      0.9,
      viewer.selectedWeapon,
      viewer.overcharged,
      0,
      16,
      0.06
    );
    if (pts.length === 0) return;

    let endPt: Vec3 = pts[pts.length - 1];
    for (const pt of pts) {
      if ((viewer.facingZ === 1 && pt.z >= opponentZ) || (viewer.facingZ === -1 && pt.z <= opponentZ)) {
        endPt = pt;
        break;
      }
    }

    const pEnd = camera.project(endPt, cam, vp);
    if (!pEnd.visible) return;

    // In CS2 FPS mode, originate laser cleanly from the 3D FPS under-barrel module; in 3rd-person, from 3D hand!
    const pStart =
      cam.thirdPersonBlend < 0.35
        ? { x: vp.x + vp.w * 0.59, y: vp.y + vp.h * 0.61, visible: true }
        : camera.project(spawn, cam, vp);
    if (!pStart.visible) return;

    ctx.save();
    ctx.strokeStyle = isLaser
      ? 'rgba(0, 229, 255, 0.72)'
      : viewer.overcharged
        ? 'rgba(0, 229, 255, 0.35)'
        : 'rgba(0, 255, 156, 0.16)';
    ctx.lineWidth = isLaser ? 2 : 1.1;
    ctx.setLineDash(isLaser ? [8, 4] : [5, 9]);
    ctx.beginPath();
    ctx.moveTo(pStart.x, pStart.y);
    ctx.lineTo(pEnd.x, pEnd.y);
    ctx.stroke();
    ctx.setLineDash([]);

    if (isLaser) {
      ctx.fillStyle = '#00e5ff';
      ctx.beginPath();
      ctx.arc(pEnd.x, pEnd.y, 4.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawObstacle3D(
    ctx: CanvasRenderingContext2D,
    camera: Camera,
    cam: Camera3DState,
    vp: ViewportRect,
    obs: ObstacleEntity,
    time: number
  ): void {
    const pCenter = camera.project({ x: obs.x, y: obs.y, z: obs.z }, cam, vp);
    if (!pCenter.visible) return;
    const wPx = obs.width * pCenter.scale;
    const hPx = obs.height * pCenter.scale;
    const x = pCenter.x - wPx * 0.5;
    const y = pCenter.y - hPx * 0.5;

    if (obs.kind === 'shield') {
      ctx.fillStyle = 'rgba(0, 229, 255, 0.22)';
      ctx.strokeStyle = obs.flashTimer > 0 ? '#ffffff' : '#00e5ff';
      ctx.lineWidth = 2.2;
      ctx.fillRect(x, y, wPx, hPx);
      ctx.strokeRect(x, y, wPx, hPx);
    } else if (obs.kind === 'barrel') {
      const pulse = 0.72 + Math.sin(time * 8) * 0.28;
      ctx.fillStyle = `rgba(255, 89, 94, ${(0.24 + pulse * 0.14).toFixed(2)})`;
      ctx.strokeStyle = '#ff595e';
      ctx.lineWidth = 2;
      ctx.fillRect(x, y, wPx, hPx);
      ctx.strokeRect(x, y, wPx, hPx);
      if (wPx > 14) {
        ctx.fillStyle = '#ffd166';
        ctx.font = `900 ${Math.max(8, Math.min(13, wPx * 0.38)).toFixed(0)}px "JetBrains Mono", monospace`;
        ctx.textAlign = 'center';
        ctx.fillText('TNT', pCenter.x, pCenter.y + 4);
      }
    }
  }

  private drawRing3D(
    ctx: CanvasRenderingContext2D,
    camera: Camera,
    cam: Camera3DState,
    vp: ViewportRect,
    r: ShockwaveRing
  ): void {
    const p = camera.project({ x: r.x, y: r.y, z: r.z }, cam, vp);
    if (!p.visible) return;
    const progress = 1 - r.life / r.maxLife;
    const rad = Math.max(4, (r.radius + (r.maxRadius - r.radius) * progress) * p.scale);
    ctx.save();
    ctx.globalAlpha = Math.max(0, 1 - progress);
    ctx.strokeStyle = r.color;
    ctx.lineWidth = Math.max(1.2, r.lineWidth * (1 - progress * 0.6));
    ctx.beginPath();
    ctx.arc(p.x, p.y, rad, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  private drawParticles3D(
    ctx: CanvasRenderingContext2D,
    camera: Camera,
    cam: Camera3DState,
    vp: ViewportRect,
    particles: Particle[]
  ): void {
    if (particles.length === 0) return;
    ctx.save();
    for (const pt of particles) {
      const pp = camera.project({ x: pt.x, y: pt.y, z: pt.z }, cam, vp);
      if (!pp.visible) continue;
      const sz = Math.max(1.8, Math.min(7, pt.size * pp.scale * 0.04));
      ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
      ctx.fillStyle = pt.color;
      ctx.fillRect(pp.x - sz * 0.5, pp.y - sz * 0.5, sz, sz);
    }
    ctx.restore();
  }

  private drawFloatingTexts3D(
    ctx: CanvasRenderingContext2D,
    camera: Camera,
    cam: Camera3DState,
    vp: ViewportRect,
    texts: FloatingText[]
  ): void {
    if (texts.length === 0) return;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(3, 8, 18, 0.92)';

    for (const t of texts) {
      const pp = camera.project({ x: t.x, y: t.y, z: t.z }, cam, vp);
      if (!pp.visible) continue;
      const progress = 1 - t.life / t.maxLife;
      const pop = progress < 0.14 ? 0.72 + (progress / 0.14) * 0.42 : 1.0;
      ctx.globalAlpha = Math.max(0, Math.min(1, (t.life / t.maxLife) * 1.45));

      const fs = Math.round(18 * t.scale * pop);
      ctx.font = `900 ${fs}px "Eurostile", "Trebuchet MS", system-ui, sans-serif`;
      ctx.lineWidth = 4.5;
      ctx.strokeText(t.text, pp.x, pp.y);
      ctx.fillStyle = t.color;
      ctx.fillText(t.text, pp.x, pp.y);

      if (t.subText) {
        ctx.font = `800 ${Math.round(11 * t.scale)}px "JetBrains Mono", monospace`;
        ctx.lineWidth = 3;
        ctx.strokeText(t.subText, pp.x, pp.y + 16 * t.scale);
        ctx.fillStyle = '#ffffff';
        ctx.fillText(t.subText, pp.x, pp.y + 16 * t.scale);
      }
    }
    ctx.restore();
  }

  private drawIncomingThreatCue3D(
    ctx: CanvasRenderingContext2D,
    camera: Camera,
    cam: Camera3DState,
    vp: ViewportRect,
    viewer: FighterState,
    spears: SpearEntity[],
    time: number
  ): void {
    const upright = computeFighterSkeleton3D(viewer, 0, { ignoreJump: true, ignoreCrouch: true });
    for (const sp of spears) {
      if (!sp.active || sp.deflected || sp.owner === viewer.id) continue;
      const dz = (viewer.z - sp.z) * viewer.facingZ;
      const vzToward = sp.vz * (-viewer.facingZ);
      if (vzToward <= 3 || dz > 0 || Math.abs(dz) > 22) continue;

      const t = Math.abs(dz) / Math.max(5, vzToward);
      const predX = sp.x + sp.vx * t;
      const predY = sp.y + sp.vy * t - 0.5 * GRAVITY_3D * sp.gravityScale * t * t;
      if (Math.abs(predX - viewer.x) > 1.35 || predY < -0.2 || predY > 2.3) continue;

      const isHigh = predY >= upright.hip.y - 0.05;
      const spProj = camera.project({ x: sp.x, y: sp.y, z: sp.z }, cam, vp);
      if (!spProj.visible) continue;

      const pulse = 0.65 + Math.sin(time * 22) * 0.35;
      const col = isHigh ? '#00ff9c' : '#ffd166';
      const msg = isHigh ? 'HIGH • MATRIX / CROUCH!' : 'LOW • JUMP / PARRY!';

      ctx.save();
      ctx.globalAlpha = pulse;
      ctx.strokeStyle = col;
      ctx.lineWidth = 2;
      const r = Math.max(12, Math.min(28, spProj.scale * 0.32));
      ctx.beginPath();
      ctx.moveTo(spProj.x, spProj.y - r);
      ctx.lineTo(spProj.x + r, spProj.y);
      ctx.lineTo(spProj.x, spProj.y + r);
      ctx.lineTo(spProj.x - r, spProj.y);
      ctx.closePath();
      ctx.stroke();

      ctx.font = '900 12px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = 'rgba(3, 8, 18, 0.92)';
      ctx.strokeText(msg, vp.x + vp.w * 0.5, vp.y + vp.h * 0.2);
      ctx.fillStyle = col;
      ctx.fillText(msg, vp.x + vp.w * 0.5, vp.y + vp.h * 0.2);
      ctx.restore();
      break;
    }
  }

  private drawOnboardingBanner(
    ctx: CanvasRenderingContext2D,
    vp: ViewportRect,
    msg: string,
    color: string,
    yFrac: number
  ): void {
    ctx.save();
    ctx.font = '800 12px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(3, 8, 18, 0.92)';
    ctx.strokeText(msg, vp.x + vp.w * 0.5, vp.y + vp.h * yFrac);
    ctx.fillStyle = color;
    ctx.fillText(msg, vp.x + vp.w * 0.5, vp.y + vp.h * yFrac);
    ctx.restore();
  }

  private drawCrosshair(
    ctx: CanvasRenderingContext2D,
    vp: ViewportRect,
    viewer: FighterState,
    hitmarkerAlpha = 0,
    hitmarkerHeadshot = false
  ): void {
    // Fixed dead-center CS2 crosshair! Moving mouse rotates the 3D world around this reticle.
    const cx = vp.x + vp.w * 0.5;
    const cy = vp.y + vp.h * 0.5;
    const col = viewer.overcharged ? '#00e5ff' : viewer.color;

    // CS2 dynamic crosshair spread (widens on movement/recoil/jump, snaps tight on counter-strafe/crouch!)
    const dynamicSpread =
      6 +
      viewer.speedRatio * 6.5 +
      viewer.recoilKick * 8 +
      (viewer.jumpY > 0.05 ? 4.5 : 0) -
      viewer.crouchProgress * 2.5;
    const len = 8.5;

    ctx.save();
    ctx.strokeStyle = col;
    ctx.lineWidth = 1.9;
    ctx.beginPath();
    ctx.moveTo(cx - dynamicSpread - len, cy);
    ctx.lineTo(cx - dynamicSpread, cy);
    ctx.moveTo(cx + dynamicSpread, cy);
    ctx.lineTo(cx + dynamicSpread + len, cy);
    ctx.moveTo(cx, cy - dynamicSpread - len);
    ctx.lineTo(cx, cy - dynamicSpread);
    ctx.moveTo(cx, cy + dynamicSpread);
    ctx.lineTo(cx, cy + dynamicSpread + len);
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(cx, cy, 1.8, 0, Math.PI * 2);
    ctx.fill();

    if (viewer.throwCooldown > 0.03) {
      const maxCd = viewer.selectedWeapon === 'heavy' ? 0.3 : 0.22;
      const pct = 1 - Math.min(1, viewer.throwCooldown / maxCd);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(cx, cy, 17, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * pct);
      ctx.stroke();
    }

    // Crisp CS2 diagonal X Hitmarker flash when YOUR shot hits a bot (White = body, Gold = HEADSHOT!)
    if (hitmarkerAlpha > 0.04) {
      const hmGap = hitmarkerHeadshot ? 6 : 5;
      const hmLen = hitmarkerHeadshot ? 11 : 8;
      ctx.globalAlpha = hitmarkerAlpha;
      ctx.strokeStyle = hitmarkerHeadshot ? '#ffd166' : '#ffffff';
      ctx.lineWidth = hitmarkerHeadshot ? 2.6 : 2.0;
      ctx.beginPath();
      ctx.moveTo(cx - hmGap - hmLen, cy - hmGap - hmLen);
      ctx.lineTo(cx - hmGap, cy - hmGap);
      ctx.moveTo(cx + hmGap, cy - hmGap);
      ctx.lineTo(cx + hmGap + hmLen, cy - hmGap - hmLen);
      ctx.moveTo(cx - hmGap - hmLen, cy + hmGap + hmLen);
      ctx.lineTo(cx - hmGap, cy + hmGap);
      ctx.moveTo(cx + hmGap, cy + hmGap);
      ctx.lineTo(cx + hmGap + hmLen, cy + hmGap + hmLen);
      ctx.stroke();
    }

    ctx.restore();
  }
}
