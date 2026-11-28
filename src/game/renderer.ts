import { Camera, type Camera3DState, type ViewportRect } from './camera';
import { getPlayerEyeSpawnPoint3D } from './fighter';
import {
  getSpearSegment3D,
  hasLineOfSight3D,
  isSolidCover,
  simulateGrenadeTrajectory3D,
  type WorldRaycastResult,
} from './physics';
import { BackdropRenderer } from './render/backdrop';
import { FighterRenderer } from './render/fighterRenderer';
import { OverlayRenderer } from './render/overlayRenderer';
import { ViewmodelRenderer } from './render/viewmodelRenderer';
import type {
  FighterState,
  FloatingText,
  GrenadeEntity,
  ObstacleEntity,
  Particle,
  PowerupEntity,
  PowerupKind,
  ShockwaveRing,
  SpearEntity,
  Vec3,
} from './types';

export interface RenderContextData {
  ctx: CanvasRenderingContext2D;
  camera: Camera;
  p1: FighterState;
  p2: FighterState;
  enemies?: FighterState[];
  spears: SpearEntity[];
  grenades?: GrenadeEntity[];
  obstacles: ObstacleEntity[];
  powerups?: PowerupEntity[];
  particles: Particle[];
  rings: ShockwaveRing[];
  texts: FloatingText[];
  arenaDistance: number;
  bulletTimeIntensity: number;
  deathSlowMoIntensity?: number;
  hitmarkerAlpha?: number;
  hitmarkerHeadshot?: boolean;
  playerDamageFlash?: number;
  laserAimCharges: number;
  laserTarget?: WorldRaycastResult | null;
  time: number;
  isBossWave: boolean;
  isMenuDemo: boolean;
  showThrowHint: boolean;
  showDodgeHint: boolean;
  freezeTimeTimer?: number;
  roundLiveFlash?: number;
  mapName?: string;
  roundTitle?: string;
  reducedMotion?: boolean;
}

export class NeonRenderer {
  private backdrop = new BackdropRenderer();
  private fighters = new FighterRenderer();
  private viewmodel = new ViewmodelRenderer();
  private overlays = new OverlayRenderer();

  updateAmbient(dt: number): void {
    this.backdrop.updateAmbient(dt);
  }

  render(data: RenderContextData): void {
    const {
      ctx,
      camera,
      p1,
      p2,
      enemies,
      spears,
      grenades = [],
      obstacles,
      powerups = [],
      particles,
      rings,
      texts,
      arenaDistance,
      bulletTimeIntensity,
      deathSlowMoIntensity = 0,
      hitmarkerAlpha = 0,
      hitmarkerHeadshot = false,
      playerDamageFlash = 0,
      laserAimCharges,
      laserTarget = null,
      time,
      isBossWave,
      isMenuDemo,
      showThrowHint,
      showDodgeHint,
      freezeTimeTimer = 0,
      roundLiveFlash = 0,
      mapName = '',
      roundTitle = '',
      reducedMotion = false,
    } = data;

    const vp: ViewportRect = { x: 0, y: 0, w: camera.width, h: camera.height };
    const opponents = enemies && enemies.length > 0 ? enemies : [p2];

    ctx.save();
    ctx.setTransform(camera.dpr, 0, 0, camera.dpr, 0, 0);
    ctx.beginPath();
    ctx.rect(vp.x, vp.y, vp.w, vp.h);
    ctx.clip();

    const cam = camera.buildOverShoulder(p1, vp, bulletTimeIntensity, isMenuDemo, true, obstacles);

    // 1. Cyberpunk Skyline (360° wrap), Rain & Wide Open CS2 Arena Floor
    this.backdrop.drawCityBackdrop(ctx, vp, cam, isBossWave, bulletTimeIntensity);
    this.backdrop.drawAmbientRain(ctx, vp, isBossWave, bulletTimeIntensity);
    this.backdrop.drawBridge3D(ctx, camera, cam, vp, arenaDistance, isBossWave);

    // 2. True 360° Camera-Space Depth-Sorted 3D Scene (furthest -> nearest)
    const drawList: { depth: number; draw: () => void }[] = [];

    for (const opponent of opponents) {
      if (!opponent.alive && opponent.deathTimer > 1.8) continue;
      const oppCam = camera.worldToCamera({ x: opponent.x, y: opponent.groundY + 1.0, z: opponent.z }, cam);
      if (oppCam.z <= 0.35) continue;
      const enemyHeadPos: Vec3 = {
        x: opponent.x,
        y: opponent.groundY + opponent.jumpY + 1.68 * opponent.scale,
        z: opponent.z,
      };
      const showHpBar = opponent.alive && hasLineOfSight3D(cam.pos, enemyHeadPos, obstacles);
      drawList.push({
        depth: oppCam.z,
        draw: () => {
          this.fighters.drawArmoredAgent3D(ctx, camera, cam, vp, opponent, time, 1.0, reducedMotion);
          if (showHpBar) {
            this.fighters.drawEnemyHpBar(ctx, camera, cam, vp, opponent);
          }
        },
      });
    }

    if (cam.thirdPersonBlend > 0.1) {
      const viewerCam = camera.worldToCamera({ x: p1.x, y: p1.groundY + 1.0, z: p1.z }, cam);
      if (viewerCam.z > 0.35) {
        const bodyAlpha = isMenuDemo ? 1.0 : Math.min(1, (cam.thirdPersonBlend - 0.1) / 0.35);
        drawList.push({
          depth: viewerCam.z,
          draw: () => {
            this.fighters.drawArmoredAgent3D(ctx, camera, cam, vp, p1, time, bodyAlpha, reducedMotion);
          },
        });
      }
    }

    for (const obs of obstacles) {
      if (!obs.alive) continue;
      const hw = obs.width * 0.5;
      const hd = obs.depth * 0.5;
      const x0 = obs.x - hw;
      const x1 = obs.x + hw;
      const z0 = obs.z - hd;
      const z1 = obs.z + hd;
      // Check if ANY corner of this 3D cover block is in front of the camera lens
      const maxCornerZ = Math.max(
        camera.worldToCamera({ x: x0, y: obs.y, z: z0 }, cam).z,
        camera.worldToCamera({ x: x1, y: obs.y, z: z0 }, cam).z,
        camera.worldToCamera({ x: x1, y: obs.y, z: z1 }, cam).z,
        camera.worldToCamera({ x: x0, y: obs.y, z: z1 }, cam).z
      );
      if (maxCornerZ <= 0.2) continue;

      // Sort by closest XZ point on the wall to camera so enemies behind the wall ALWAYS draw first (opaque occlusion!)
      const nearX = Math.max(x0, Math.min(x1, cam.pos.x));
      const nearZ = Math.max(z0, Math.min(z1, cam.pos.z));
      const nearCamZ = camera.worldToCamera({ x: nearX, y: obs.y, z: nearZ }, cam).z;
      const sortDepth = nearCamZ > 0.15 ? nearCamZ : Math.max(0.15, maxCornerZ * 0.5);
      drawList.push({
        depth: sortDepth,
        draw: () => this.drawObstacle3D(ctx, camera, cam, vp, obs, time),
      });
    }

    for (const pu of powerups) {
      if (!pu.alive) continue;
      const d = camera.worldToCamera({ x: pu.x, y: pu.y, z: pu.z }, cam).z;
      if (d <= 0.5) continue;
      drawList.push({
        depth: d,
        draw: () => this.drawPowerupCrate3D(ctx, camera, cam, vp, pu, time, reducedMotion),
      });
    }

    for (const sp of spears) {
      const d = camera.worldToCamera({ x: sp.x, y: sp.y, z: sp.z }, cam).z;
      if (d <= 0.3) continue;
      drawList.push({
        depth: d,
        draw: () => this.drawBullet3D(ctx, camera, cam, vp, sp, bulletTimeIntensity),
      });
    }

    for (const g of grenades) {
      if (!g.alive) continue;
      const d = camera.worldToCamera({ x: g.x, y: g.y, z: g.z }, cam).z;
      if (d <= 0.25) continue;
      drawList.push({
        depth: d,
        draw: () => this.drawGrenade3D(ctx, camera, cam, vp, g, time),
      });
    }

    for (const r of rings) {
      const d = camera.worldToCamera({ x: r.x, y: r.y, z: r.z }, cam).z;
      if (d <= 0.3) continue;
      drawList.push({
        depth: d,
        draw: () => this.drawRing3D(ctx, camera, cam, vp, r),
      });
    }

    drawList.sort((a, b) => b.depth - a.depth);
    for (const item of drawList) item.draw();

    // 3. Raycast-accurate Laser Sightline (hidden when holding Cyber Knife or HE Grenade!)
    if (
      !isMenuDemo &&
      p1.alive &&
      p1.selectedWeapon !== 'knife' &&
      p1.selectedWeapon !== 'grenade' &&
      p1.throwCooldown <= 0.15
    ) {
      this.overlays.drawLaserSight3D(ctx, camera, cam, vp, p1, laserTarget, laserAimCharges > 0);
    }

    // 3.5 Live 3D CS2 Grenade Throw Trajectory Preview while holding LMB/RMB with pin pulled!
    if (
      !isMenuDemo &&
      p1.alive &&
      p1.minigunTimer <= 0 &&
      p1.selectedWeapon === 'grenade' &&
      p1.grenadePinPulled &&
      p1.grenadeCount > 0
    ) {
      this.drawGrenadeTrajectoryPreview3D(ctx, camera, cam, vp, p1, obstacles, time);
    }

    // 4. Particles & Floating Callouts
    this.drawParticles3D(ctx, camera, cam, vp, particles);
    this.drawFloatingTexts3D(ctx, camera, cam, vp, texts);

    // 5. CS2 First-Person Cyber-Pistol Viewmodel
    if (!isMenuDemo && p1.alive && cam.thirdPersonBlend < 0.85) {
      this.viewmodel.drawFirstPersonWeapon(ctx, vp, p1, 1 - cam.thirdPersonBlend, time);
    }

    // 6. Threat Cues, CS2 Mini-Radar, Freezetime Countdown, Onboarding & Crosshair
    if (!isMenuDemo && p1.alive) {
      this.overlays.drawIncomingThreatCue3D(ctx, camera, cam, vp, p1, spears, obstacles, time);
      this.overlays.drawTacticalRadar(ctx, vp, p1, opponents, obstacles, powerups, time, grenades);
      if (freezeTimeTimer > 0 || roundLiveFlash > 0.04) {
        this.overlays.drawFreezeTimeBanner(ctx, vp, freezeTimeTimer, roundLiveFlash, mapName, roundTitle);
      } else {
        this.overlays.drawOnboardingHints(ctx, vp, showThrowHint, showDodgeHint);
      }
      this.overlays.drawCrosshair(ctx, vp, p1, hitmarkerAlpha, hitmarkerHeadshot);
    }

    // 7. Damage Flash, Bullet-Time & Fatal Impact Overlays
    if (!isMenuDemo) {
      this.overlays.drawScreenFX(ctx, vp, {
        playerDamageFlash,
        deathSlowMoIntensity,
        bulletTimeIntensity,
        time,
        reducedMotion,
      });
    }

    ctx.restore();
  }

  private drawBullet3D(
    ctx: CanvasRenderingContext2D,
    camera: Camera,
    cam: Camera3DState,
    vp: ViewportRect,
    sp: SpearEntity,
    bulletTime: number
  ): void {
    let tail: Vec3;
    let tip: Vec3;
    if (sp.deflected) {
      // Visually tumble deflected bullets using spinAngle!
      const half = sp.length * 0.4;
      const dx = Math.cos(sp.spinAngle) * half;
      const dy = Math.sin(sp.spinAngle) * half;
      tail = { x: sp.x - dx, y: sp.y - dy, z: sp.z };
      tip = { x: sp.x + dx, y: sp.y + dy, z: sp.z };
    } else {
      const seg3 = getSpearSegment3D(sp);
      const speed = Math.hypot(sp.vx, sp.vy, sp.vz);
      if (speed > 90) {
        // Stretch high-velocity tracer tail so 620–670 m/s rounds stay visually razor-crisp!
        const streakLen = Math.min(8.5, speed * 0.0145);
        const inv = 1 / speed;
        tail = {
          x: seg3.tip.x - sp.vx * inv * streakLen,
          y: seg3.tip.y - sp.vy * inv * streakLen,
          z: seg3.tip.z - sp.vz * inv * streakLen,
        };
      } else {
        tail = seg3.tail;
      }
      tip = seg3.tip;
    }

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

    // Subtle Matrix bullet-time ripple ONLY on incoming enemy bullets (capped so it never flashes huge!)
    if (bulletTime > 0.15 && sp.active && !sp.deflected && sp.owner === 'p2') {
      const pMid = camera.project({ x: sp.x, y: sp.y, z: sp.z }, cam, vp);
      if (pMid.visible) {
        ctx.strokeStyle = `rgba(0, 255, 156, ${(0.42 * bulletTime).toFixed(2)})`;
        ctx.lineWidth = 1.4;
        const r = Math.max(7, Math.min(24, pMid.scale * 0.28));
        ctx.beginPath();
        ctx.arc(pMid.x, pMid.y, r, 0, Math.PI * 2);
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

  private drawGrenade3D(
    ctx: CanvasRenderingContext2D,
    camera: Camera,
    cam: Camera3DState,
    vp: ViewportRect,
    g: GrenadeEntity,
    time: number
  ): void {
    const p = camera.project({ x: g.x, y: g.y, z: g.z }, cam, vp);
    if (!p.visible) return;

    ctx.save();
    // 1. Soft airborne smoke/crimson arc trail so player can track bounce & bank-shots clearly!
    if (g.trail.length > 1) {
      ctx.strokeStyle = 'rgba(255, 110, 94, 0.42)';
      ctx.lineWidth = Math.max(1.5, Math.min(4.2, p.scale * 0.04));
      ctx.lineCap = 'round';
      ctx.beginPath();
      let started = false;
      for (const pt of g.trail) {
        const tp = camera.project(pt, cam, vp);
        if (!tp.visible) continue;
        if (!started) {
          ctx.moveTo(tp.x, tp.y);
          started = true;
        } else {
          ctx.lineTo(tp.x, tp.y);
        }
      }
      ctx.stroke();
    }

    // 2. Spinning 3D HE Frag Shell with crimson hazard band & accelerating red fuse LED!
    const rad = Math.max(4.5, Math.min(18, p.scale * 0.145));
    ctx.translate(p.x, p.y);
    ctx.rotate(g.spin);

    // Subtle ground danger halo when fuse < 0.75s
    const urgency = 1 - Math.max(0, Math.min(1, g.fuse / g.maxFuse));
    const blinkFreq = 10 + urgency * 24;
    const blinkOn = Math.sin(time * blinkFreq) > -0.1;

    if (blinkOn) {
      ctx.fillStyle = `rgba(255, 59, 78, ${(0.22 + urgency * 0.25).toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(0, 0, rad * 1.9, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = '#1b2a3b';
    ctx.strokeStyle = '#90b4d6';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.ellipse(0, 0, rad * 0.92, rad * 1.12, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Red HE equatorial band
    ctx.fillStyle = '#ff595e';
    ctx.fillRect(-rad * 0.85, -rad * 0.22, rad * 1.7, rad * 0.44);

    // Metallic striker cap
    ctx.fillStyle = '#ffd166';
    ctx.fillRect(-rad * 0.35, -rad * 1.32, rad * 0.7, rad * 0.35);

    // Bright blinking fuse LED
    if (blinkOn) {
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(0, 0, Math.max(1.8, rad * 0.32), 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  /**
   * Renders a crisp 3D predicted throw arc + wall/floor ricochet marker while holding LMB/RMB
   * with the HE grenade pin pulled — updates live for LONG / MID / SHORT throws!
   */
  private drawGrenadeTrajectoryPreview3D(
    ctx: CanvasRenderingContext2D,
    camera: Camera,
    cam: Camera3DState,
    vp: ViewportRect,
    viewer: FighterState,
    obstacles: ObstacleEntity[],
    time: number
  ): void {
    const origin = getPlayerEyeSpawnPoint3D(viewer);
    const fwdX = Math.sin(viewer.lookYaw);
    const fwdZ = Math.cos(viewer.lookYaw);
    const startPos: Vec3 = {
      x: origin.x + fwdX * 0.45,
      y: origin.y - 0.1,
      z: origin.z + fwdZ * 0.45,
    };

    const sim = simulateGrenadeTrajectory3D(
      {
        pos: startPos,
        yaw: viewer.lookYaw,
        pitch: viewer.lookPitch,
        throwMode: viewer.grenadeHoldMode,
      },
      obstacles
    );
    if (sim.points.length < 2) return;

    const arcCol =
      viewer.grenadeHoldMode === 'short'
        ? '#00e5ff'
        : viewer.grenadeHoldMode === 'medium'
          ? '#ffd166'
          : '#ff595e';

    ctx.save();
    ctx.lineCap = 'round';
    ctx.setLineDash([7, 6]);
    ctx.lineDashOffset = -time * 28;
    ctx.strokeStyle = arcCol;
    ctx.globalAlpha = 0.72;
    ctx.lineWidth = 2.4;

    for (let i = 1; i < sim.points.length; i++) {
      const seg = camera.projectClippedLine(sim.points[i - 1], sim.points[i], cam, vp, 0.35);
      if (!seg) continue;
      ctx.beginPath();
      ctx.moveTo(seg[0].x, seg[0].y);
      ctx.lineTo(seg[1].x, seg[1].y);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // First wall/floor bounce diamond marker
    if (sim.bouncePoint) {
      const bp = camera.project(sim.bouncePoint, cam, vp);
      if (bp.visible) {
        const r = Math.max(5, Math.min(13, bp.scale * 0.14));
        ctx.globalAlpha = 0.92;
        ctx.strokeStyle = '#ffd166';
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        ctx.moveTo(bp.x, bp.y - r);
        ctx.lineTo(bp.x + r, bp.y);
        ctx.lineTo(bp.x, bp.y + r);
        ctx.lineTo(bp.x - r, bp.y);
        ctx.closePath();
        ctx.stroke();
      }
    }

    // End / blast preview ring
    const ep = camera.project(sim.endPoint, cam, vp);
    if (ep.visible) {
      const r = Math.max(7, Math.min(20, ep.scale * 0.22));
      ctx.globalAlpha = 0.85;
      ctx.strokeStyle = arcCol;
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.arc(ep.x, ep.y, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(ep.x, ep.y, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  /**
   * True 360° 3D Projected Solid Prism Obstacles (CS2 concrete/steel cover walls, crouch crates,
   * translucent energy shields, and TNT barrels — clipped cleanly down to near = 0.18m).
   */
  private drawObstacle3D(
    ctx: CanvasRenderingContext2D,
    camera: Camera,
    cam: Camera3DState,
    vp: ViewportRect,
    obs: ObstacleEntity,
    time: number
  ): void {
    const hw = obs.width * 0.5;
    const hh = obs.height * 0.5;
    const hd = obs.depth * 0.5;

    const x0 = obs.x - hw;
    const x1 = obs.x + hw;
    const y0 = obs.y - hh;
    const y1 = obs.y + hh;
    const z0 = obs.z - hd;
    const z1 = obs.z + hd;

    const drawFace = (pts: Vec3[], fill: string, stroke: string, lw = 1.8) => {
      const poly = camera.projectClippedPolygon(pts, cam, vp, 0.18);
      if (poly.length < 3) return;
      ctx.beginPath();
      ctx.moveTo(poly[0].x, poly[0].y);
      for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i].x, poly[i].y);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lw;
      ctx.stroke();
    };

    const solid = isSolidCover(obs);
    const isHalf = obs.kind === 'cover_half';
    const isShield = obs.kind === 'shield';
    const pulse = isShield || solid ? 1 : 0.72 + Math.sin(time * 8) * 0.28;

    let strokeCol: string;
    let faceZFill: string;
    let faceXFill: string;
    let topFill: string;

    if (solid) {
      const hitGlow = obs.flashTimer > 0;
      strokeCol = hitGlow ? '#ffffff' : obs.accent ?? (isHalf ? '#ffd166' : '#00e5ff');
      // Opaque dark armored concrete / cyber-plating with crisp 3D directional shading
      faceZFill = hitGlow ? '#253c59' : isHalf ? '#1b2638' : '#132033';
      faceXFill = hitGlow ? '#1c2f48' : isHalf ? '#131c2b' : '#0c1624';
      topFill = isHalf ? '#2b394e' : '#1e324c';
    } else if (isShield) {
      strokeCol = obs.flashTimer > 0 ? '#ffffff' : '#00e5ff';
      faceZFill = 'rgba(0, 229, 255, 0.22)';
      faceXFill = 'rgba(0, 175, 220, 0.16)';
      topFill = 'rgba(100, 240, 255, 0.28)';
    } else {
      strokeCol = '#ff595e';
      faceZFill = `rgba(255, 89, 94, ${(0.28 + pulse * 0.14).toFixed(2)})`;
      faceXFill = 'rgba(200, 48, 62, 0.34)';
      topFill = 'rgba(255, 130, 110, 0.38)';
    }

    // Draw visible side X faces (-X or +X depending on camera position)
    if (cam.pos.x < x0) {
      drawFace(
        [
          { x: x0, y: y0, z: z0 },
          { x: x0, y: y1, z: z0 },
          { x: x0, y: y1, z: z1 },
          { x: x0, y: y0, z: z1 },
        ],
        faceXFill,
        strokeCol,
        solid ? 1.6 : 1.5
      );
    } else if (cam.pos.x > x1) {
      drawFace(
        [
          { x: x1, y: y0, z: z0 },
          { x: x1, y: y1, z: z0 },
          { x: x1, y: y1, z: z1 },
          { x: x1, y: y0, z: z1 },
        ],
        faceXFill,
        strokeCol,
        solid ? 1.6 : 1.5
      );
    }

    // Draw visible Z faces (-Z or +Z depending on camera position — full 360°!)
    if (cam.pos.z < z0) {
      drawFace(
        [
          { x: x0, y: y0, z: z0 },
          { x: x0, y: y1, z: z0 },
          { x: x1, y: y1, z: z0 },
          { x: x1, y: y0, z: z0 },
        ],
        faceZFill,
        strokeCol,
        solid ? 2.0 : 2.1
      );
    } else if (cam.pos.z > z1) {
      drawFace(
        [
          { x: x0, y: y0, z: z1 },
          { x: x0, y: y1, z: z1 },
          { x: x1, y: y1, z: z1 },
          { x: x1, y: y0, z: z1 },
        ],
        faceZFill,
        strokeCol,
        solid ? 2.0 : 2.1
      );
    }

    // Top face when camera is above top (crouch boxes clearly show tactical top rim!)
    if (cam.pos.y > y1) {
      drawFace(
        [
          { x: x0, y: y1, z: z0 },
          { x: x1, y: y1, z: z0 },
          { x: x1, y: y1, z: z1 },
          { x: x0, y: y1, z: z1 },
        ],
        topFill,
        isHalf ? '#ffd166' : strokeCol,
        isHalf ? 2.0 : 1.5
      );
    }

    // Subtle mid horizontal armor trim line on tall concrete walls for depth readability
    if (solid && !isHalf) {
      const midY = y0 + obs.height * 0.52;
      const trimZ = cam.pos.z < z0 ? z0 : cam.pos.z > z1 ? z1 : null;
      if (trimZ !== null) {
        const seg = camera.projectClippedLine({ x: x0, y: midY, z: trimZ }, { x: x1, y: midY, z: trimZ }, cam, vp, 0.2);
        if (seg) {
          ctx.save();
          ctx.strokeStyle = 'rgba(0, 229, 255, 0.28)';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(seg[0].x, seg[0].y);
          ctx.lineTo(seg[1].x, seg[1].y);
          ctx.stroke();
          ctx.restore();
        }
      }
    }

    if (obs.kind === 'barrel') {
      const faceZ = cam.pos.z < obs.z ? z0 : z1;
      const pCenter = camera.project({ x: obs.x, y: obs.y, z: faceZ }, cam, vp);
      if (pCenter.visible) {
        const wPx = obs.width * pCenter.scale;
        if (wPx > 14) {
          ctx.fillStyle = '#ffd166';
          ctx.font = `900 ${Math.max(8, Math.min(13, wPx * 0.38)).toFixed(0)}px "JetBrains Mono", ui-monospace, monospace`;
          ctx.textAlign = 'center';
          ctx.fillText('TNT', pCenter.x, pCenter.y + 4);
        }
      }
    }
  }

  private drawPowerupCrate3D(
    ctx: CanvasRenderingContext2D,
    camera: Camera,
    cam: Camera3DState,
    vp: ViewportRect,
    pu: PowerupEntity,
    time: number,
    reducedMotion: boolean
  ): void {
    const palette: Record<PowerupKind, { col: string; fill: string; label: string; glyph: string }> = {
      rifle_ammo: { col: '#ff9f1c', fill: 'rgba(255, 159, 28, 0.30)', label: 'AK-47 +30', glyph: 'AK' },
      grenade: { col: '#ff595e', fill: 'rgba(255, 89, 94, 0.30)', label: 'HE GRENADE +2', glyph: 'HE' },
      minigun: { col: '#ffd166', fill: 'rgba(255, 209, 102, 0.28)', label: 'AK-47 +30', glyph: 'AK' },
      medkit: { col: '#00ff9c', fill: 'rgba(0, 255, 156, 0.26)', label: '+75 HP', glyph: '+' },
      shield: { col: '#00e5ff', fill: 'rgba(0, 229, 255, 0.26)', label: 'SHIELD +2', glyph: '◆' },
      freeze: { col: '#c77dff', fill: 'rgba(199, 125, 255, 0.28)', label: 'EMP FREEZE', glyph: '⚡' },
    };
    const cfg = palette[pu.kind];

    // Gentle urgency blink in final 3 seconds before despawning
    const blinkAlpha = pu.life < 3.0 && !reducedMotion ? 0.45 + 0.55 * Math.abs(Math.sin(time * 9)) : 1.0;

    // 1. Vertical holographic beacon beam down to the bridge deck
    const beamSeg = camera.projectClippedLine(
      { x: pu.x, y: 0.02, z: pu.z },
      { x: pu.x, y: pu.y - 0.48, z: pu.z },
      cam,
      vp,
      0.55
    );
    ctx.save();
    ctx.globalAlpha = blinkAlpha;
    if (beamSeg) {
      ctx.strokeStyle = cfg.col;
      ctx.globalAlpha = blinkAlpha * 0.22;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(beamSeg[0].x, beamSeg[0].y);
      ctx.lineTo(beamSeg[1].x, beamSeg[1].y);
      ctx.stroke();
      ctx.globalAlpha = blinkAlpha;
    }

    // 2. Rotating 3D holographic gift cube (projected 3D faces!)
    const half = 0.44;
    const angle = reducedMotion ? 0.45 : time * 1.85 + pu.phase;
    const cA = Math.cos(angle);
    const sA = Math.sin(angle);
    const rotPt = (lx: number, ly: number, lz: number): Vec3 => ({
      x: pu.x + lx * cA - lz * sA,
      y: pu.y + ly,
      z: pu.z + lx * sA + lz * cA,
    });

    const faces: { pts: Vec3[]; normalZ: number }[] = [
      { pts: [rotPt(-half, -half, -half), rotPt(half, -half, -half), rotPt(half, half, -half), rotPt(-half, half, -half)], normalZ: -cA },
      { pts: [rotPt(half, -half, half), rotPt(-half, -half, half), rotPt(-half, half, half), rotPt(half, half, half)], normalZ: cA },
      { pts: [rotPt(-half, -half, half), rotPt(-half, -half, -half), rotPt(-half, half, -half), rotPt(-half, half, half)], normalZ: sA },
      { pts: [rotPt(half, -half, -half), rotPt(half, -half, half), rotPt(half, half, half), rotPt(half, half, -half)], normalZ: -sA },
      { pts: [rotPt(-half, half, -half), rotPt(half, half, -half), rotPt(half, half, half), rotPt(-half, half, half)], normalZ: -0.5 },
    ];

    for (const face of faces) {
      const poly = camera.projectClippedPolygon(face.pts, cam, vp, 0.55);
      if (poly.length < 3) continue;
      ctx.beginPath();
      ctx.moveTo(poly[0].x, poly[0].y);
      for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i].x, poly[i].y);
      ctx.closePath();
      ctx.fillStyle = cfg.fill;
      ctx.fill();
      ctx.strokeStyle = cfg.col;
      ctx.lineWidth = 2.0;
      ctx.stroke();
    }

    // 3. Bright glowing gift glyph + floating reward badge & remaining-time bar
    const pCenter = camera.project({ x: pu.x, y: pu.y, z: pu.z }, cam, vp);
    if (pCenter.visible) {
      const glyphSize = Math.max(10, Math.min(20, pCenter.scale * 0.42));
      ctx.fillStyle = '#ffffff';
      ctx.font = `900 ${glyphSize.toFixed(0)}px "JetBrains Mono", ui-monospace, monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(cfg.glyph, pCenter.x, pCenter.y);
      ctx.textBaseline = 'alphabetic';

      const pTop = camera.project({ x: pu.x, y: pu.y + 0.85, z: pu.z }, cam, vp);
      if (pTop.visible) {
        ctx.font = '900 10px "JetBrains Mono", ui-monospace, monospace';
        ctx.lineWidth = 3.2;
        ctx.strokeStyle = 'rgba(3, 8, 18, 0.92)';
        ctx.strokeText(cfg.label, pTop.x, pTop.y - 6);
        ctx.fillStyle = cfg.col;
        ctx.fillText(cfg.label, pTop.x, pTop.y - 6);

        const bw = 46;
        const bh = 3.5;
        const frac = Math.max(0, Math.min(1, pu.life / pu.maxLife));
        ctx.fillStyle = 'rgba(4, 10, 22, 0.85)';
        ctx.fillRect(pTop.x - bw * 0.5, pTop.y - 2, bw, bh);
        ctx.fillStyle = cfg.col;
        ctx.fillRect(pTop.x - bw * 0.5, pTop.y - 2, bw * frac, bh);
      }
    }

    ctx.restore();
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
    const rad = Math.max(4, Math.min(130, r.radius * p.scale));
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
      ctx.font = `900 ${fs}px "Bahnschrift", "Trebuchet MS", system-ui, sans-serif`;
      ctx.lineWidth = 4.5;
      ctx.strokeText(t.text, pp.x, pp.y);
      ctx.fillStyle = t.color;
      ctx.fillText(t.text, pp.x, pp.y);

      if (t.subText) {
        ctx.font = `800 ${Math.round(11 * t.scale)}px "JetBrains Mono", ui-monospace, monospace`;
        ctx.lineWidth = 3;
        ctx.strokeText(t.subText, pp.x, pp.y + 16 * t.scale);
        ctx.fillStyle = '#ffffff';
        ctx.fillText(t.subText, pp.x, pp.y + 16 * t.scale);
      }
    }
    ctx.restore();
  }
}
