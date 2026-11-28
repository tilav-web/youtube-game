import { Camera, type Camera3DState, type ViewportRect } from '../camera';
import { computeFighterSkeleton3D } from '../fighter';
import type { FighterState } from '../types';
import { WEAPONS } from '../weapons';

export class FighterRenderer {
  drawArmoredAgent3D(
    ctx: CanvasRenderingContext2D,
    camera: Camera,
    cam: Camera3DState,
    vp: ViewportRect,
    f: FighterState,
    time: number,
    outerAlpha: number,
    reducedMotion: boolean
  ): void {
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

    if (f.alive && (f.leanProgress > 0.14 || Math.abs(f.sideLean) > 0.15)) {
      this.drawArmoredPose3D(ctx, camera, cam, vp, f, f.leanProgress * 0.28, outerAlpha * 0.14, true, time, reducedMotion, f.sideLean * 0.28);
      this.drawArmoredPose3D(ctx, camera, cam, vp, f, f.leanProgress * 0.56, outerAlpha * 0.22, true, time, reducedMotion, f.sideLean * 0.56);
      this.drawArmoredPose3D(ctx, camera, cam, vp, f, f.leanProgress * 0.82, outerAlpha * 0.3, true, time, reducedMotion, f.sideLean * 0.82);
    }

    const liveAlpha = outerAlpha * (f.alive ? 1.0 : Math.max(0.22, 1 - f.deathTimer * 0.55));
    this.drawArmoredPose3D(ctx, camera, cam, vp, f, f.leanProgress, liveAlpha, false, time, reducedMotion, f.sideLean);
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
    reducedMotion: boolean,
    sideLeanOverride?: number
  ): void {
    const sk = computeFighterSkeleton3D(f, leanVal, { sideLeanOverride });
    const s = f.scale;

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
    const deadGlitch = !f.alive && !isGhost;
    const color = deadGlitch
      ? !reducedMotion && Math.floor(time * 20) % 3 === 0
        ? '#ffffff'
        : '#ff2e63'
      : f.hitFlashTimer > 0 && !isGhost
        ? '#ffffff'
        : f.color;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const traceBody = () => {
      ctx.beginPath();
      ctx.moveTo(pBF.x, pBF.y);
      ctx.lineTo(pBK.x, pBK.y);
      ctx.lineTo(pHip.x, pHip.y);
      ctx.moveTo(pFF.x, pFF.y);
      ctx.lineTo(pFK.x, pFK.y);
      ctx.lineTo(pHip.x, pHip.y);
      ctx.moveTo(pHip.x, pHip.y);
      ctx.lineTo(pSh.x, pSh.y);
      ctx.moveTo(pLS.x, pLS.y);
      ctx.lineTo(pRS.x, pRS.y);
      ctx.moveTo(pLS.x, pLS.y);
      ctx.lineTo(pLE.x, pLE.y);
      ctx.lineTo(pOff.x, pOff.y);
      ctx.moveTo(pRS.x, pRS.y);
      ctx.lineTo(pRE.x, pRE.y);
      ctx.lineTo(pHand.x, pHand.y);
    };

    if (!isGhost) {
      ctx.strokeStyle = f.overcharged && f.alive ? '#00e5ff' : color;
      ctx.globalAlpha = alpha * (f.overcharged ? 0.42 : 0.28);
      ctx.lineWidth = strokeW * 2.15;
      traceBody();
      ctx.stroke();
      ctx.globalAlpha = alpha;
    }

    ctx.strokeStyle = color;
    ctx.lineWidth = strokeW;
    traceBody();
    ctx.stroke();

    if (!isGhost) {
      ctx.strokeStyle = '#e8fff7';
      ctx.globalAlpha = alpha * 0.65;
      ctx.lineWidth = Math.max(1.0, strokeW * 0.32);
      traceBody();
      ctx.stroke();
      ctx.globalAlpha = alpha;
    }

    // Glowing Neon Head
    const headR = Math.max(4.5, sk.headRadius * pHead.scale);
    ctx.beginPath();
    ctx.arc(pHead.x, pHead.y, headR, 0, Math.PI * 2);
    ctx.fillStyle = isGhost ? color : '#061121';
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1.8, strokeW * 0.78);
    ctx.stroke();

    // Gold Helmet Crest
    if (!isGhost && f.helmetHp > 0) {
      ctx.strokeStyle = '#ffd166';
      ctx.lineWidth = Math.max(2, strokeW * 0.65);
      ctx.beginPath();
      ctx.arc(pHead.x, pHead.y - headR * 0.08, headR * 1.24, Math.PI * 1.05, Math.PI * 1.95);
      ctx.stroke();
    }

    // Personal Energy Shield Dome (visibly telegraphs f.shieldHp > 0 on every bot & boss!)
    if (!isGhost && f.alive && f.shieldHp > 0) {
      const centerX = (pHip.x + pSh.x) * 0.5;
      const centerY = (pHip.y + pSh.y) * 0.5;
      const rx = Math.max(12, pHip.scale * 0.56 * s);
      const ry = Math.max(18, pHip.scale * 0.92 * s);
      const pulse = reducedMotion ? 0.85 : 0.72 + Math.sin(time * 7) * 0.28;

      ctx.save();
      ctx.globalAlpha = alpha * (0.12 + 0.05 * f.shieldHp) * pulse;
      ctx.fillStyle = '#00e5ff';
      ctx.beginPath();
      ctx.ellipse(centerX, centerY, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.globalAlpha = alpha * 0.72 * pulse;
      ctx.strokeStyle = f.shieldHp > 1 ? '#7df9ff' : '#00e5ff';
      ctx.lineWidth = Math.max(1.6, strokeW * 0.42);
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.ellipse(centerX, centerY, rx, ry, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    // EMP Disruption Ring cue when dodge is locked
    if (!isGhost && f.alive && f.dodgeDisabledTimer > 0) {
      ctx.save();
      ctx.strokeStyle = '#c77dff';
      ctx.lineWidth = 1.6;
      ctx.globalAlpha = alpha * 0.75;
      ctx.beginPath();
      ctx.arc(pSh.x, pSh.y, Math.max(10, pSh.scale * 0.35 * s), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 3D Tactical Cyber-Pistol in hand
    if (!isGhost && f.alive) {
      this.drawThirdPersonPistol(ctx, camera, cam, vp, f, sk.spearHand, strokeW, alpha, time, color);
    }

    ctx.restore();
  }

  private drawThirdPersonPistol(
    ctx: CanvasRenderingContext2D,
    camera: Camera,
    cam: Camera3DState,
    vp: ViewportRect,
    f: FighterState,
    spearHand: { x: number; y: number; z: number },
    strokeW: number,
    alpha: number,
    time: number,
    fighterColor: string
  ): void {
    const s = f.scale;
    const fz = f.facingZ;
    const wCfg = WEAPONS[f.selectedWeapon];
    const weapon = f.selectedWeapon;
    const gunCol = f.overcharged ? '#00e5ff' : f.id === 'p1' ? wCfg.color : fighterColor;
    const pitchKick = f.aimPitch + f.recoilKick * 0.28;
    const fwd = {
      x: Math.sin(f.aimYaw) * Math.cos(pitchKick) * fz,
      y: Math.sin(pitchKick),
      z: Math.cos(f.aimYaw) * Math.cos(pitchKick) * fz,
    };
    const rLen = Math.hypot(fwd.z, fwd.x) || 1;
    const right = { x: (fwd.z / rLen) * fz, y: 0, z: (-fwd.x / rLen) * fz };
    const up = { x: -fwd.x * fwd.y, y: Math.max(0.25, Math.cos(pitchKick)), z: -fwd.z * fwd.y };

    const gp = (lx: number, ly: number, lz: number) =>
      camera.project(
        {
          x: spearHand.x + (right.x * lx + up.x * ly + fwd.x * lz) * s,
          y: spearHand.y + (right.y * lx + up.y * ly + fwd.y * lz) * s,
          z: spearHand.z + (right.z * lx + up.z * ly + fwd.z * lz) * s,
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

    const supBotB = gp(0, 0.05, slideLen * 0.95);
    const supTopB = gp(0, 0.15, slideLen * 0.95);
    const supTopF = gp(0, 0.15, extLen);
    const supBotF = gp(0, 0.05, extLen);
    const muzzleTip = gp(0, 0.11, extLen + 0.07);

    const optBL = gp(0, 0.17, 0.02 + blow);
    const optTL = gp(0, 0.27, 0.05 + blow);
    const optTR = gp(0, 0.27, 0.2 + blow);
    const optBR = gp(0, 0.17, 0.22 + blow);

    if (!(gripBot.visible && slideB.visible && slideF.visible && supTopF.visible && frameF.visible)) return;

    const edgeCol = '#bfeaff';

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

    ctx.fillStyle = '#162942';
    ctx.beginPath();
    ctx.moveTo(frameB.x, frameB.y);
    ctx.lineTo(slideBotB.x, slideBotB.y);
    ctx.lineTo(slideBotF.x, slideBotF.y);
    ctx.lineTo(frameF.x, frameF.y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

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

    ctx.fillStyle = '#253e5e';
    ctx.strokeStyle = edgeCol;
    ctx.beginPath();
    ctx.moveTo(slideBotB.x, slideBotB.y);
    ctx.lineTo(slideB.x, slideB.y);
    ctx.lineTo(slideF.x, slideF.y);
    ctx.lineTo(slideBotF.x, slideBotF.y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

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

  drawEnemyHpBar(
    ctx: CanvasRenderingContext2D,
    camera: Camera,
    cam: Camera3DState,
    vp: ViewportRect,
    opponent: FighterState
  ): void {
    const sk = computeFighterSkeleton3D(opponent);
    const pTop = camera.project({ x: sk.head.x, y: sk.head.y + 0.55 * opponent.scale, z: sk.head.z }, cam, vp);
    if (!pTop.visible) return;

    const bw = opponent.isBoss ? 58 : 44;
    const bh = opponent.isBoss ? 5.5 : 4.5;
    const bx = pTop.x - bw * 0.5;
    const by = pTop.y - 6;

    ctx.fillStyle = 'rgba(4, 10, 22, 0.85)';
    ctx.fillRect(bx, by, bw, bh);
    ctx.fillStyle = opponent.isBoss ? '#ffd166' : '#ff2e88';
    ctx.fillRect(bx, by, bw * Math.max(0, opponent.hp / opponent.maxHp), bh);

    // Mini armor pips directly above each individual bot's HP bar
    const totalPips = opponent.helmetHp + opponent.shieldHp;
    if (totalPips > 0) {
      const pipSize = 4;
      const gap = 3;
      let px = pTop.x - (totalPips * pipSize + (totalPips - 1) * gap) * 0.5;
      const py = by - 7;
      for (let i = 0; i < opponent.helmetHp; i++) {
        ctx.fillStyle = '#ffd166';
        ctx.fillRect(px, py, pipSize, pipSize);
        px += pipSize + gap;
      }
      for (let i = 0; i < opponent.shieldHp; i++) {
        ctx.fillStyle = '#00e5ff';
        ctx.fillRect(px, py, pipSize, pipSize);
        px += pipSize + gap;
      }
    }
  }
}
