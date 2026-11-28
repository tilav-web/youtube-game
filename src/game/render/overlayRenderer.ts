import { Camera, type Camera3DState, type ViewportRect } from '../camera';
import { computeFighterSkeleton3D, getSpearSpawnPoint3D, KNIFE_SLASH_DURATION, PISTOL_RELOAD_TIME } from '../fighter';
import { ARENA_HALF_D, ARENA_HALF_W, ENEMY_SPAWN_ZONE, PLAYER_SPAWN_ZONE } from '../maps';
import { GRAVITY_3D, hasLineOfSight3D, isSolidCover, type WorldRaycastResult } from '../physics';
import type { FighterState, GrenadeEntity, ObstacleEntity, PowerupEntity, SpearEntity } from '../types';

export class OverlayRenderer {
  private readonly isTouchDevice: boolean;

  constructor() {
    this.isTouchDevice =
      typeof window !== 'undefined' && Boolean(window.matchMedia?.('(pointer: coarse)').matches);
  }

  /**
   * Accurate obstacle-aware Laser Sightline using the live raycast hit point
   * (stops on shields/barrels/enemies/bullets instead of clipping through cover!).
   */
  drawLaserSight3D(
    ctx: CanvasRenderingContext2D,
    camera: Camera,
    cam: Camera3DState,
    vp: ViewportRect,
    viewer: FighterState,
    laserTarget: WorldRaycastResult | null,
    isLaser: boolean
  ): void {
    if (!laserTarget) return;
    const pEnd = camera.project(laserTarget.point, cam, vp);
    if (!pEnd.visible) return;

    const spawn = getSpearSpawnPoint3D(viewer);
    const pStart =
      cam.thirdPersonBlend < 0.35
        ? {
            x: vp.x + vp.w * 0.5 + Math.min(vp.w, vp.h) * 0.16,
            y: vp.y + vp.h * 0.5 + Math.min(vp.w, vp.h) * 0.16,
            visible: true,
          }
        : camera.project(spawn, cam, vp);
    if (!pStart.visible) return;

    ctx.save();
    ctx.strokeStyle = isLaser
      ? 'rgba(0, 229, 255, 0.78)'
      : viewer.overcharged
        ? 'rgba(0, 229, 255, 0.34)'
        : 'rgba(0, 255, 156, 0.16)';
    ctx.lineWidth = isLaser ? 2.1 : 1.1;
    ctx.setLineDash(isLaser ? [8, 4] : [5, 9]);
    ctx.beginPath();
    ctx.moveTo(pStart.x, pStart.y);
    ctx.lineTo(pEnd.x, pEnd.y);
    ctx.stroke();
    ctx.setLineDash([]);

    if (isLaser) {
      const lockColor =
        laserTarget.kind === 'enemy' || laserTarget.kind === 'powerup'
          ? '#ffd166'
          : laserTarget.kind === 'bullet'
            ? '#00ff9c'
            : '#00e5ff';
      ctx.fillStyle = lockColor;
      ctx.beginPath();
      ctx.arc(pEnd.x, pEnd.y, 4.5, 0, Math.PI * 2);
      ctx.fill();

      if (laserTarget.kind === 'enemy' || laserTarget.kind === 'bullet' || laserTarget.kind === 'powerup') {
        ctx.strokeStyle = lockColor;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(pEnd.x, pEnd.y, 11, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  drawIncomingThreatCue3D(
    ctx: CanvasRenderingContext2D,
    camera: Camera,
    cam: Camera3DState,
    vp: ViewportRect,
    viewer: FighterState,
    spears: SpearEntity[],
    obstacles: ObstacleEntity[],
    time: number
  ): void {
    const upright = computeFighterSkeleton3D(viewer, 0, { ignoreJump: true, ignoreCrouch: true });
    for (const sp of spears) {
      if (!sp.active || sp.deflected || sp.owner === viewer.id) continue;
      const toX = viewer.x - sp.x;
      const toZ = viewer.z - sp.z;
      const speedHorizSq = sp.vx * sp.vx + sp.vz * sp.vz;
      if (speedHorizSq < 9) continue;
      const dot = toX * sp.vx + toZ * sp.vz;
      if (dot <= 0) continue; // moving away from player
      const dist = Math.hypot(toX, toZ);
      if (dist > 44) continue;

      const t = dot / speedHorizSq;
      const predX = sp.x + sp.vx * t;
      const predZ = sp.z + sp.vz * t;
      const predY = sp.y + sp.vy * t - 0.5 * GRAVITY_3D * sp.gravityScale * t * t;
      if (Math.hypot(predX - viewer.x, predZ - viewer.z) > 1.35 || predY < -0.2 || predY > 2.3) continue;

      // Suppress false panic alert if player is safely behind solid cover!
      if (!hasLineOfSight3D({ x: sp.x, y: sp.y, z: sp.z }, { x: viewer.x, y: Math.max(0.5, predY), z: viewer.z }, obstacles)) {
        continue;
      }

      const isHigh = predY >= upright.hip.y - 0.05;
      const spProj = camera.project({ x: sp.x, y: sp.y, z: sp.z }, cam, vp);
      const pulse = 0.65 + Math.sin(time * 22) * 0.35;
      const col = isHigh ? '#00ff9c' : '#ffd166';
      const msg = isHigh ? 'INCOMING • MATRIX / COVER!' : 'LOW SHOT • JUMP / COVER!';
      const bannerY = Math.max(96, vp.h * 0.21);
      const fontSize = Math.max(9.5, Math.min(12, vp.w * 0.028));

      ctx.save();
      ctx.globalAlpha = pulse;
      if (spProj.visible) {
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
      }

      ctx.font = `900 ${fontSize.toFixed(1)}px "JetBrains Mono", ui-monospace, monospace`;
      ctx.textAlign = 'center';
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = 'rgba(3, 8, 18, 0.92)';
      ctx.strokeText(msg, vp.x + vp.w * 0.5, vp.y + bannerY);
      ctx.fillStyle = col;
      ctx.fillText(msg, vp.x + vp.w * 0.5, vp.y + bannerY);
      ctx.restore();
      break;
    }
  }

  /**
   * Compact CS2 Rotating Tactical Mini-Radar (forward is always UP, showing cover walls,
   * auto-spawned bots across the 360° arena, and active supply drop crates).
   */
  drawTacticalRadar(
    ctx: CanvasRenderingContext2D,
    vp: ViewportRect,
    viewer: FighterState,
    enemies: FighterState[],
    obstacles: ObstacleEntity[],
    powerups: PowerupEntity[],
    time: number,
    grenades: GrenadeEntity[] = []
  ): void {
    const compact = vp.w < 540 || vp.h < 460;
    const radius = compact ? 38 : 56;
    const padX = compact ? 12 : 16;
    const cx = vp.x + padX + radius;
    const cy = vp.y + (compact ? 74 : 84) + radius;
    const radarRange = 58; // meters visible from center to rim across 76m x 76m 3-lane arena
    const scale = (radius - 4) / radarRange;

    // Rotate world deltas into player's forward-up camera frame
    const sinY = Math.sin(viewer.lookYaw);
    const cosY = Math.cos(viewer.lookYaw);
    const worldToRadar = (wx: number, wz: number): { rx: number; ry: number } => {
      const dx = wx - viewer.x;
      const dz = wz - viewer.z;
      const right = dx * cosY - dz * sinY;
      const fwd = dx * sinY + dz * cosY;
      return { rx: cx + right * scale, ry: cy - fwd * scale };
    };

    ctx.save();
    // Circular CS2 radar clip & backdrop
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(4, 11, 22, 0.78)';
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = 'rgba(0, 229, 255, 0.42)';
    ctx.stroke();

    ctx.save();
    ctx.clip();

    // Subtle range ring & forward FOV wedge
    ctx.fillStyle = 'rgba(0, 255, 156, 0.08)';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, radius, -Math.PI * 0.5 - 0.58, -Math.PI * 0.5 + 0.58);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = 'rgba(0, 229, 255, 0.14)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 0.5, 0, Math.PI * 2);
    ctx.stroke();

    // Arena outer perimeter box
    const corners = [
      worldToRadar(-ARENA_HALF_W, -ARENA_HALF_D),
      worldToRadar(ARENA_HALF_W, -ARENA_HALF_D),
      worldToRadar(ARENA_HALF_W, ARENA_HALF_D),
      worldToRadar(-ARENA_HALF_W, ARENA_HALF_D),
    ];
    ctx.strokeStyle = 'rgba(0, 255, 156, 0.32)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(corners[0].rx, corners[0].ry);
    for (let i = 1; i < 4; i++) ctx.lineTo(corners[i].rx, corners[i].ry);
    ctx.closePath();
    ctx.stroke();

    // Subtle South & North CS2 Spawn Zones on Radar
    const drawRadarPad = (z: { minX: number; maxX: number; minZ: number; maxZ: number }, fill: string) => {
      const pts = [
        worldToRadar(z.minX, z.minZ),
        worldToRadar(z.maxX, z.minZ),
        worldToRadar(z.maxX, z.maxZ),
        worldToRadar(z.minX, z.maxZ),
      ];
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.moveTo(pts[0].rx, pts[0].ry);
      for (let i = 1; i < 4; i++) ctx.lineTo(pts[i].rx, pts[i].ry);
      ctx.closePath();
      ctx.fill();
    };
    drawRadarPad(PLAYER_SPAWN_ZONE, 'rgba(0, 255, 156, 0.16)');
    drawRadarPad(ENEMY_SPAWN_ZONE, 'rgba(255, 46, 136, 0.16)');

    // Cover walls & crouch boxes
    for (const obs of obstacles) {
      if (!obs.alive || !isSolidCover(obs)) continue;
      const hw = obs.width * 0.5;
      const hd = obs.depth * 0.5;
      const pts = [
        worldToRadar(obs.x - hw, obs.z - hd),
        worldToRadar(obs.x + hw, obs.z - hd),
        worldToRadar(obs.x + hw, obs.z + hd),
        worldToRadar(obs.x - hw, obs.z + hd),
      ];
      ctx.fillStyle = obs.kind === 'cover_half' ? 'rgba(255, 209, 102, 0.58)' : 'rgba(130, 195, 235, 0.62)';
      ctx.beginPath();
      ctx.moveTo(pts[0].rx, pts[0].ry);
      for (let i = 1; i < 4; i++) ctx.lineTo(pts[i].rx, pts[i].ry);
      ctx.closePath();
      ctx.fill();
    }

    // Active floating supply drop crates (gold/crimson diamond)
    for (const pu of powerups) {
      if (!pu.alive) continue;
      const p = worldToRadar(pu.x, pu.z);
      const dx = p.rx - cx;
      const dy = p.ry - cy;
      const d = Math.hypot(dx, dy);
      const clampD = Math.min(d, radius - 5);
      const px = d > 0.01 ? cx + (dx / d) * clampD : cx;
      const py = d > 0.01 ? cy + (dy / d) * clampD : cy;
      ctx.fillStyle = pu.kind === 'grenade' ? '#ff595e' : '#ffd166';
      ctx.beginPath();
      ctx.moveTo(px, py - 4);
      ctx.lineTo(px + 4, py);
      ctx.lineTo(px, py + 4);
      ctx.lineTo(px - 4, py);
      ctx.closePath();
      ctx.fill();
    }

    // Live airborne / bouncing HE Frag Grenades (pulsing crimson-orange hazard ping!)
    for (const g of grenades) {
      if (!g.alive) continue;
      const p = worldToRadar(g.x, g.z);
      const dx = p.rx - cx;
      const dy = p.ry - cy;
      const d = Math.hypot(dx, dy);
      if (d > radius - 3) continue;
      const gPulse = 0.5 + 0.5 * Math.sin(time * 24);
      ctx.strokeStyle = `rgba(255, 89, 94, ${(0.45 + gPulse * 0.55).toFixed(2)})`;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(p.rx, p.ry, 5.2, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#ffd166';
      ctx.beginPath();
      ctx.arc(p.rx, p.ry, 2.3, 0, Math.PI * 2);
      ctx.fill();
    }

    // Living bots (clamped to rim edge if > radarRange so you ALWAYS know their direction!)
    const pulse = 0.72 + Math.sin(time * 7) * 0.28;
    for (const e of enemies) {
      if (!e.alive) continue;
      const p = worldToRadar(e.x, e.z);
      const dx = p.rx - cx;
      const dy = p.ry - cy;
      const d = Math.hypot(dx, dy);
      const clamped = d > radius - 5;
      const px = clamped ? cx + (dx / d) * (radius - 5) : p.rx;
      const py = clamped ? cy + (dy / d) * (radius - 5) : p.ry;
      ctx.fillStyle = e.isBoss ? '#ff9f1c' : '#ff2e63';
      ctx.globalAlpha = clamped ? 0.75 * pulse : 0.98;
      ctx.beginPath();
      ctx.arc(px, py, e.isBoss ? 4.2 : 3.1, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Player chevron pointing straight UP (forward)
    ctx.fillStyle = '#00ff9c';
    ctx.beginPath();
    ctx.moveTo(cx, cy - 5.5);
    ctx.lineTo(cx + 4.2, cy + 4.2);
    ctx.lineTo(cx, cy + 2.0);
    ctx.lineTo(cx - 4.2, cy + 4.2);
    ctx.closePath();
    ctx.fill();

    ctx.restore();
    ctx.restore();
  }

  drawOnboardingHints(
    ctx: CanvasRenderingContext2D,
    vp: ViewportRect,
    showThrowHint: boolean,
    showDodgeHint: boolean
  ): void {
    const fontSize = Math.max(9, Math.min(12, vp.w * 0.027));
    if (showThrowHint) {
      const msg = this.isTouchDevice
        ? 'JOYSTICK MOVE • DRAG AIM • TAP FIRE'
        : 'WASD MOVE • MOUSE AIM • CLICK SHOOT';
      const y = Math.max(116, vp.h * 0.26);
      this.drawBanner(ctx, vp, msg, '#00e5ff', y, fontSize);
    }
    if (showDodgeHint) {
      const msg = this.isTouchDevice ? 'INCOMING SHOT — HOLD MATRIX!' : 'INCOMING SHOT — HOLD SHIFT!';
      const y = Math.max(138, vp.h * 0.32);
      this.drawBanner(ctx, vp, msg, '#00ff9c', y, fontSize);
    }
  }

  /**
   * Authentic CS2 3-Second Round Freezetime countdown HUD overlay (3... 2... 1... LIVE!).
   */
  drawFreezeTimeBanner(
    ctx: CanvasRenderingContext2D,
    vp: ViewportRect,
    freezeTimer: number,
    roundLiveFlash: number,
    mapName: string,
    roundTitle: string
  ): void {
    const cx = vp.x + vp.w * 0.5;
    const cy = vp.y + Math.max(132, vp.h * 0.29);

    if (freezeTimer > 0) {
      const digit = Math.max(1, Math.ceil(freezeTimer));
      const frac = freezeTimer - Math.floor(freezeTimer);
      const pop = 1 + Math.min(0.18, frac * 0.18);
      const accent = digit === 1 ? '#ffd166' : '#00e5ff';
      const boxW = Math.min(vp.w - 32, 268);
      const boxH = 92;

      ctx.save();
      ctx.fillStyle = 'rgba(4, 11, 22, 0.78)';
      ctx.strokeStyle = digit === 1 ? 'rgba(255, 209, 102, 0.58)' : 'rgba(0, 229, 255, 0.45)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.roundRect(cx - boxW * 0.5, cy - boxH * 0.5, boxW, boxH, 10);
      ctx.fill();
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.font = '800 10px "JetBrains Mono", ui-monospace, monospace';
      ctx.fillStyle = 'rgba(200, 232, 255, 0.85)';
      ctx.fillText(`FREEZETIME • ${roundTitle}`, cx, cy - 26);

      ctx.save();
      ctx.translate(cx, cy + 12);
      ctx.scale(pop, pop);
      ctx.font = '900 40px "Bahnschrift", "Trebuchet MS", system-ui, sans-serif';
      ctx.fillStyle = accent;
      ctx.shadowColor = accent;
      ctx.shadowBlur = 14;
      ctx.fillText(String(digit), 0, 0);
      ctx.restore();

      ctx.font = '700 9px "JetBrains Mono", ui-monospace, monospace';
      ctx.fillStyle = 'rgba(165, 205, 235, 0.8)';
      ctx.fillText(`${mapName} • [1-4/Q] READY`, cx, cy + 32);

      // Smooth 3-second countdown bar along bottom of pill
      const barW = boxW - 24;
      const pct = Math.max(0, Math.min(1, freezeTimer / 3.0));
      ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
      ctx.fillRect(cx - barW * 0.5, cy + boxH * 0.5 - 6, barW, 3);
      ctx.fillStyle = accent;
      ctx.fillRect(cx - barW * 0.5, cy + boxH * 0.5 - 6, barW * pct, 3);
      ctx.restore();
      return;
    }

    if (roundLiveFlash > 0.04) {
      const a = Math.min(1, roundLiveFlash / 0.65);
      ctx.save();
      ctx.globalAlpha = a;
      ctx.textAlign = 'center';
      ctx.font = '900 28px "Bahnschrift", "Trebuchet MS", system-ui, sans-serif';
      ctx.lineWidth = 4.5;
      ctx.strokeStyle = 'rgba(3, 8, 18, 0.9)';
      ctx.strokeText('LIVE!', cx, cy + 4);
      ctx.fillStyle = '#00ff9c';
      ctx.fillText('LIVE!', cx, cy + 4);
      ctx.restore();
    }
  }

  private drawBanner(
    ctx: CanvasRenderingContext2D,
    vp: ViewportRect,
    msg: string,
    color: string,
    yPx: number,
    fontSize: number
  ): void {
    ctx.save();
    ctx.font = `800 ${fontSize.toFixed(1)}px "JetBrains Mono", ui-monospace, monospace`;
    ctx.textAlign = 'center';
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(3, 8, 18, 0.92)';
    ctx.strokeText(msg, vp.x + vp.w * 0.5, vp.y + yPx);
    ctx.fillStyle = color;
    ctx.fillText(msg, vp.x + vp.w * 0.5, vp.y + yPx);
    ctx.restore();
  }

  drawCrosshair(
    ctx: CanvasRenderingContext2D,
    vp: ViewportRect,
    viewer: FighterState,
    hitmarkerAlpha = 0,
    hitmarkerHeadshot = false
  ): void {
    const cx = vp.x + vp.w * 0.5;
    const cy = vp.y + vp.h * 0.5;
    const isKnife = viewer.minigunTimer <= 0 && viewer.selectedWeapon === 'knife';
    const isGrenade = viewer.minigunTimer <= 0 && viewer.selectedWeapon === 'grenade';
    const isRifle = viewer.minigunTimer <= 0 && viewer.selectedWeapon === 'rifle';
    const col =
      viewer.minigunTimer > 0
        ? '#ffd166'
        : isRifle
          ? '#ff9f1c'
          : isGrenade
            ? '#ff595e'
            : isKnife
              ? '#00e5ff'
              : viewer.overcharged
                ? '#00e5ff'
                : viewer.color;

    ctx.save();
    if (isGrenade) {
      // Tactical CS2 HE Grenade Arc Reticle (Hold LMB/RMB to pull pin & aim, Release to throw!)
      const hasG = viewer.grenadeCount > 0;
      const primed = viewer.grenadePinPulled && hasG;
      const primePct = primed ? Math.min(1, viewer.grenadeHoldTime / 0.22) : 0;
      const modeCol =
        viewer.grenadeHoldMode === 'short'
          ? '#00e5ff'
          : viewer.grenadeHoldMode === 'medium'
            ? '#ffd166'
            : '#ff595e';
      const arcR = primed ? 17 - primePct * 4 : 14;

      ctx.strokeStyle = primed ? modeCol : hasG ? '#ff595e' : 'rgba(255, 89, 94, 0.45)';
      ctx.lineWidth = primed ? 2.4 : 2.0;
      ctx.beginPath();
      ctx.arc(cx, cy, arcR, -Math.PI * 0.8, -Math.PI * 0.2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy, arcR, Math.PI * 0.2, Math.PI * 0.8);
      ctx.stroke();

      if (primed) {
        // Energized pin-pulled readiness ring!
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        ctx.arc(cx, cy, 22, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = modeCol;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.arc(cx, cy, 22, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * primePct);
        ctx.stroke();
      }

      ctx.fillStyle = primed ? '#ffffff' : hasG ? '#ffd166' : 'rgba(255, 255, 255, 0.5)';
      ctx.beginPath();
      ctx.arc(cx, cy, primed ? 2.6 : 2.2, 0, Math.PI * 2);
      ctx.fill();

      ctx.font = '800 9px "JetBrains Mono", ui-monospace, monospace';
      ctx.textAlign = 'center';
      if (primed) {
        const modeLabel =
          viewer.grenadeHoldMode === 'short'
            ? 'SHORT TOSS'
            : viewer.grenadeHoldMode === 'medium'
              ? 'MID THROW'
              : 'LONG THROW';
        ctx.fillStyle = modeCol;
        ctx.fillText(`${modeLabel} • RELEASE TO THROW`, cx, cy + 36);
        ctx.fillStyle = 'rgba(200, 225, 245, 0.72)';
        ctx.font = '700 8px "JetBrains Mono", ui-monospace, monospace';
        ctx.fillText('[1-3 / Q] CANCEL', cx, cy + 48);
      } else {
        ctx.fillStyle = hasG ? 'rgba(255, 209, 102, 0.92)' : 'rgba(255, 89, 94, 0.92)';
        ctx.fillText(
          hasG ? `HE x${viewer.grenadeCount} • HOLD LMB LONG • RMB SHORT` : 'NO GRENADES • SHOOT HE DROP',
          cx,
          cy + 31
        );
      }
      ctx.restore();
      return;
    }

    if (isKnife) {
      // Sleek CS2 Melee Crosshair + glowing slash arc when swinging!
      ctx.strokeStyle = col;
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.arc(cx, cy, 11, -Math.PI * 0.25, Math.PI * 0.25);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy, 11, Math.PI * 0.75, Math.PI * 1.25);
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(cx, cy, 2.0, 0, Math.PI * 2);
      ctx.fill();

      if (viewer.knifeSlashTimer > 0) {
        const dur = Math.max(0.15, viewer.knifeSlashDuration || KNIFE_SLASH_DURATION);
        const p = 1 - Math.min(1, viewer.knifeSlashTimer / dur);
        const a = Math.sin(p * Math.PI);
        const isStab = viewer.knifeAttackMode === 'stab';
        ctx.strokeStyle = isStab ? `rgba(255, 209, 102, ${(0.92 * a).toFixed(2)})` : `rgba(0, 229, 255, ${(0.85 * a).toFixed(2)})`;
        ctx.lineWidth = (isStab ? 5.2 : 4.5) * a;
        ctx.lineCap = 'round';
        ctx.beginPath();
        if (isStab) {
          // Piercing forward heavy stab impact lines
          const rIn = 12 + p * 10;
          const rOut = 38 + p * 18;
          ctx.moveTo(cx - rOut, cy - rOut * 0.65);
          ctx.lineTo(cx - rIn, cy - rIn * 0.65);
          ctx.moveTo(cx + rOut, cy - rOut * 0.65);
          ctx.lineTo(cx + rIn, cy - rIn * 0.65);
          ctx.moveTo(cx, cy + rOut);
          ctx.lineTo(cx, cy + rIn);
        } else {
          ctx.arc(cx, cy, 56, -Math.PI * 0.35 + p * 0.65, Math.PI * 0.25 + p * 0.65);
        }
        ctx.stroke();
      }
      ctx.restore();
      return;
    }

    // CS2 dynamic crosshair spread + AK-47 continuous spray bloom!
    const sprayBloom = Math.min(13, viewer.sprayIndex * 0.85);
    const dynamicSpread =
      6 +
      viewer.speedRatio * 6.5 +
      viewer.recoilKick * 7.5 +
      sprayBloom +
      (viewer.jumpY > 0.05 ? 5.5 : 0) -
      viewer.crouchProgress * 2.5;
    const len = 8.5;

    // Subtle CS2 Follow-Recoil shift showing live spray climb direction
    const followX = cx + viewer.recoilYaw * Math.min(vp.w, vp.h) * 0.38;
    const followY = cy - viewer.recoilPitch * Math.min(vp.w, vp.h) * 0.38;

    ctx.strokeStyle = col;
    ctx.lineWidth = 1.9;
    ctx.beginPath();
    ctx.moveTo(followX - dynamicSpread - len, followY);
    ctx.lineTo(followX - dynamicSpread, followY);
    ctx.moveTo(followX + dynamicSpread, followY);
    ctx.lineTo(followX + dynamicSpread + len, followY);
    ctx.moveTo(followX, followY - dynamicSpread - len);
    ctx.lineTo(followX, followY - dynamicSpread);
    ctx.moveTo(followX, followY + dynamicSpread);
    ctx.lineTo(followX, followY + dynamicSpread + len);
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(followX, followY, 1.8, 0, Math.PI * 2);
    ctx.fill();

    const isReloading =
      viewer.minigunTimer <= 0 && (viewer.selectedWeapon === 'neon' || viewer.selectedWeapon === 'rifle') && viewer.reloadTimer > 0;
    const activeCd = Math.max(viewer.throwCooldown, viewer.realFireCooldown);
    if (isReloading) {
      const dur = Math.max(0.2, viewer.reloadDuration || PISTOL_RELOAD_TIME);
      const pct = 1 - Math.min(1, viewer.reloadTimer / dur);
      ctx.strokeStyle = 'rgba(255, 209, 102, 0.24)';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(cx, cy, 20, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = '#ffd166';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(cx, cy, 20, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * pct);
      ctx.stroke();

      ctx.font = '800 9px "JetBrains Mono", ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ffd166';
      ctx.fillText('RELOADING', cx, cy + 33);
    } else if (isRifle && viewer.rifleMag <= 0 && viewer.rifleReserve <= 0) {
      ctx.font = '800 9px "JetBrains Mono", ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(255, 159, 28, 0.9)';
      ctx.fillText('AK-47 EMPTY • SHOOT DROP [2 PISTOL]', cx, cy + 33);
    } else if (activeCd > 0.03) {
      const maxCd = viewer.minigunTimer > 0 ? 0.085 : isRifle ? 0.11 : viewer.selectedWeapon === 'heavy' ? 0.32 : 0.24;
      const pct = 1 - Math.min(1, activeCd / maxCd);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(followX, followY, 17, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * pct);
      ctx.stroke();
    } else if (isRifle && viewer.rifleMag <= 6 && viewer.rifleReserve > 0) {
      ctx.font = '800 9px "JetBrains Mono", ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(255, 209, 102, 0.85)';
      ctx.fillText(`${viewer.rifleMag}/${viewer.rifleReserve} [R]`, cx, cy + 31);
    } else if (viewer.minigunTimer <= 0 && viewer.selectedWeapon === 'neon' && viewer.magAmmo <= 3) {
      ctx.font = '800 9px "JetBrains Mono", ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(255, 209, 102, 0.82)';
      ctx.fillText(`${viewer.magAmmo}/12 [R]`, cx, cy + 31);
    }

    if (hitmarkerAlpha > 0.04) {
      const hmGap = hitmarkerHeadshot ? 6 : 5;
      const hmLen = hitmarkerHeadshot ? 11 : 8;
      ctx.globalAlpha = hitmarkerAlpha;
      ctx.strokeStyle = hitmarkerHeadshot ? '#ffd166' : '#ffffff';
      ctx.lineWidth = hitmarkerHeadshot ? 2.6 : 2.0;
      ctx.beginPath();
      ctx.moveTo(followX - hmGap - hmLen, followY - hmGap - hmLen);
      ctx.lineTo(followX - hmGap, followY - hmGap);
      ctx.moveTo(followX + hmGap, followY - hmGap);
      ctx.lineTo(followX + hmGap + hmLen, followY - hmGap - hmLen);
      ctx.moveTo(followX - hmGap - hmLen, followY + hmGap + hmLen);
      ctx.lineTo(followX - hmGap, followY + hmGap);
      ctx.moveTo(followX + hmGap, followY + hmGap);
      ctx.lineTo(followX + hmGap + hmLen, followY + hmGap + hmLen);
      ctx.stroke();
    }

    ctx.restore();
  }

  drawScreenFX(
    ctx: CanvasRenderingContext2D,
    vp: ViewportRect,
    params: {
      playerDamageFlash: number;
      deathSlowMoIntensity: number;
      bulletTimeIntensity: number;
      time: number;
      reducedMotion: boolean;
    }
  ): void {
    const { playerDamageFlash, deathSlowMoIntensity, bulletTimeIntensity, time, reducedMotion } = params;
    const statusY = this.isTouchDevice ? Math.min(vp.h - 175, vp.h * 0.66) : Math.max(vp.h * 0.72, vp.h - 118);

    if (playerDamageFlash > 0.04 && deathSlowMoIntensity <= 0.05) {
      ctx.strokeStyle = `rgba(255, 36, 86, ${(0.52 * playerDamageFlash).toFixed(2)})`;
      ctx.lineWidth = 14;
      ctx.strokeRect(vp.x + 7, vp.y + 7, vp.w - 14, vp.h - 14);
    }

    if (deathSlowMoIntensity > 0.05) {
      const a = Math.min(1, deathSlowMoIntensity);
      ctx.fillStyle = `rgba(255, 24, 68, ${(0.14 * a).toFixed(3)})`;
      ctx.fillRect(vp.x, vp.y, vp.w, vp.h);

      ctx.strokeStyle = `rgba(255, 36, 86, ${(0.62 * a).toFixed(2)})`;
      ctx.lineWidth = 12;
      ctx.strokeRect(vp.x + 6, vp.y + 6, vp.w - 12, vp.h - 12);

      if (!reducedMotion) {
        ctx.fillStyle = `rgba(255, 46, 100, ${(0.14 * a).toFixed(2)})`;
        for (let k = 0; k < 5; k++) {
          const gy = vp.y + ((time * 420 + k * 157) % Math.max(100, vp.h));
          ctx.fillRect(vp.x, gy, vp.w, 2 + (k % 3));
        }
      }

      ctx.font = '900 12px "JetBrains Mono", ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(10, 2, 6, 0.92)';
      const msg = '[ SIGNAL LOST • FATAL IMPACT ]';
      ctx.strokeText(msg, vp.x + vp.w * 0.5, vp.y + statusY);
      ctx.fillStyle = `rgba(255, 70, 110, ${(0.95 * a).toFixed(2)})`;
      ctx.fillText(msg, vp.x + vp.w * 0.5, vp.y + statusY);
    } else if (bulletTimeIntensity > 0.05) {
      ctx.strokeStyle = `rgba(0, 255, 156, ${(0.34 * bulletTimeIntensity).toFixed(2)})`;
      ctx.lineWidth = 8;
      ctx.strokeRect(vp.x + 4, vp.y + 4, vp.w - 8, vp.h - 8);
      ctx.font = '800 11px "JetBrains Mono", ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = 'rgba(3, 8, 18, 0.9)';
      ctx.strokeText('<< MATRIX BULLET-TIME >>', vp.x + vp.w * 0.5, vp.y + statusY);
      ctx.fillStyle = `rgba(0, 255, 156, ${(0.92 * bulletTimeIntensity).toFixed(2)})`;
      ctx.fillText('<< MATRIX BULLET-TIME >>', vp.x + vp.w * 0.5, vp.y + statusY);
    }
  }
}
