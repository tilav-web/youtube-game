import type { ViewportRect } from '../camera';
import { KNIFE_SLASH_DURATION, PISTOL_RELOAD_TIME, WEAPON_EQUIP_TIME } from '../fighter';
import type { FighterState } from '../types';
import { WEAPONS } from '../weapons';

export class ViewmodelRenderer {
  drawFirstPersonWeapon(
    ctx: CanvasRenderingContext2D,
    vp: ViewportRect,
    viewer: FighterState,
    visibility: number,
    time: number
  ): void {
    const wCfg = WEAPONS[viewer.selectedWeapon];
    const isMinigun = viewer.minigunTimer > 0;
    const weapon = isMinigun ? 'heavy' : viewer.selectedWeapon;
    const gunAccent = isMinigun ? '#ffd166' : viewer.overcharged ? '#00e5ff' : wCfg.color;
    const suitCol = viewer.color;

    const fov = Math.min(vp.w, vp.h) * 0.92;
    const cx = vp.x + vp.w * 0.5;
    const cy = vp.y + vp.h * 0.5;

    const crouchBobScale = viewer.crouchProgress > 0.35 ? 0.48 : 1.0;
    const walkX = Math.sin(viewer.walkCycle) * 0.055 * viewer.speedRatio * crouchBobScale;
    const walkY = Math.abs(Math.cos(viewer.walkCycle)) * 0.042 * viewer.speedRatio * crouchBobScale;
    const breathX = Math.sin(time * 2.2) * 0.012;
    const breathY = Math.cos(time * 4.4) * 0.009;
    const lookSwayX = -Math.max(-0.1, Math.min(0.1, viewer.lookYaw * 0.14));
    const lookSwayY = Math.max(-0.07, Math.min(0.07, viewer.lookPitch * 0.12));

    const isReloading =
      !isMinigun && (viewer.selectedWeapon === 'neon' || viewer.selectedWeapon === 'rifle') && viewer.reloadTimer > 0;
    const reloadDur = Math.max(0.2, viewer.reloadDuration || PISTOL_RELOAD_TIME);
    const reloadProg = isReloading ? 1 - Math.min(1, viewer.reloadTimer / reloadDur) : 0;
    const reloadDip = isReloading ? Math.sin(reloadProg * Math.PI) : 0;
    const rackSnap = isReloading && reloadProg > 0.82 ? Math.sin(((reloadProg - 0.82) / 0.18) * Math.PI) : 0;

    // CS2 Weapon Deploy / Equip animation progress (0 = start of draw, 1 = fully ready!)
    const equipDur = Math.max(0.15, viewer.equipDuration || WEAPON_EQUIP_TIME[viewer.selectedWeapon]);
    const isEquipping = !isMinigun && viewer.equipTimer > 0;
    const equipProg = isEquipping ? 1 - Math.min(1, viewer.equipTimer / equipDur) : 1;
    const equipRem = isEquipping ? Math.pow(1 - equipProg, 2.35) : 0;

    // =========================================================================
    // REDESIGNED 3D CS2 CYBER-KARAMBIT / TACTICAL KNIFE VIEWMODEL
    // Features: 360° Karambit Finger-Spin Deploy, Armored Glove, Metallic Bevel
    // Sheen, Glowing Plasma Fuller Groove, LMB Fast Slash & RMB Heavy Stab!
    // =========================================================================
    if (weapon === 'knife') {
      const dur = Math.max(0.15, viewer.knifeSlashDuration || KNIFE_SLASH_DURATION);
      const slashProg = viewer.knifeSlashTimer > 0 ? 1 - Math.min(1, viewer.knifeSlashTimer / dur) : 0;
      const isStab = viewer.knifeAttackMode === 'stab';
      const slashArc = slashProg > 0 ? Math.sin(slashProg * Math.PI) : 0;
      const slashSwipe = slashProg > 0 ? Math.sin(slashProg * Math.PI * 1.15) : 0;
      const stabThrust =
        isStab && slashProg > 0
          ? slashProg < 0.22
            ? -Math.sin((slashProg / 0.22) * Math.PI * 0.5) * 0.34
            : Math.sin(((slashProg - 0.22) / 0.78) * Math.PI) * 1.22
          : 0;

      // Subtle CS2 sprint tilt when running fast (+22% speed) with knife out!
      const sprintTilt = viewer.speedRatio * (1 - viewer.crouchProgress * 0.6);
      const kTx =
        0.92 +
        walkX * 1.45 +
        breathX +
        lookSwayX +
        equipRem * 0.42 -
        (isStab ? stabThrust * 0.56 : slashSwipe * 1.24);
      const kTy =
        -0.64 -
        walkY * 1.25 +
        breathY -
        lookSwayY -
        equipRem * 0.92 +
        (isStab ? stabThrust * 0.26 : slashArc * 0.26) -
        (1 - visibility) * 1.45;
      const kTz = 2.08 - (isStab ? stabThrust * 0.72 : slashArc * 0.36) + equipRem * 0.22;

      const baseYaw = -0.44 + sprintTilt * 0.14 - (isStab ? stabThrust * 0.14 : slashSwipe * 1.18);
      const basePitch = 0.14 - equipRem * 0.42 + (isStab ? -stabThrust * 0.22 : slashArc * 0.32);
      const handRoll = -0.18 - sprintTilt * 0.12 - equipRem * 0.35 + (isStab ? stabThrust * 0.22 : slashSwipe * 0.62);

      // Iconic CS2 Karambit 360° finger-ring spin during deploy!
      const spinAngle = isEquipping ? (1 - (1 - Math.pow(1 - equipProg, 3))) * Math.PI * 2 : 0;

      const makeProj = (extraSpin: number, pivotY = 0.02, pivotZ = 0.28) => {
        const cR = Math.cos(handRoll);
        const sR = Math.sin(handRoll);
        const cY = Math.cos(baseYaw);
        const sY = Math.sin(baseYaw);
        const cP = Math.cos(basePitch);
        const sP = Math.sin(basePitch);
        const cS = Math.cos(extraSpin);
        const sS = Math.sin(extraSpin);

        return (x: number, y: number, z: number): { x: number; y: number; s: number } => {
          // Local spin in Y-Z plane around the Karambit pommel finger ring!
          let ly = y;
          let lz = z;
          if (extraSpin !== 0) {
            const dy = y - pivotY;
            const dz = z - pivotZ;
            ly = pivotY + dy * cS - dz * sS;
            lz = pivotZ + dy * sS + dz * cS;
          }
          // Roll around Z
          const xr = x * cR - ly * sR;
          const yr = x * sR + ly * cR;
          // Pitch around X
          const yp = yr * cP + lz * sP;
          const zp = -yr * sP + lz * cP;
          // Yaw around Y
          const xy = xr * cY + zp * sY;
          const zy = -xr * sY + zp * cY;

          const wz = Math.max(0.35, zy + kTz);
          const s = fov / wz;
          return { x: cx + (xy + kTx) * s, y: cy - (yp + kTy) * s, s };
        };
      };

      const armProj = makeProj(0);
      const bladeProj = makeProj(spinAngle);

      const fillP = (
        pts: { x: number; y: number }[],
        fill: string | CanvasGradient,
        stroke?: string,
        lw = 1.3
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

      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, visibility));
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';

      // 1. Armored Cyber Forearm & Tactical Sleeve
      fillP(
        [
          armProj(-0.24, -1.05, -0.75),
          armProj(0.28, -1.05, -0.75),
          armProj(0.2, -0.26, 0.24),
          armProj(-0.18, -0.26, 0.24),
        ],
        '#0a1220',
        'rgba(100, 170, 220, 0.32)',
        1.4
      );
      // Glowing sleeve armor trim stripe
      const st0 = armProj(-0.18, -0.82, -0.45);
      const st1 = armProj(-0.14, -0.34, 0.14);
      ctx.strokeStyle = suitCol;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(st0.x, st0.y);
      ctx.lineTo(st1.x, st1.y);
      ctx.stroke();

      // Wrist armor cuff
      fillP(
        [
          armProj(-0.2, -0.34, 0.12),
          armProj(0.22, -0.34, 0.12),
          armProj(0.2, -0.2, 0.34),
          armProj(-0.17, -0.2, 0.34),
        ],
        '#162336',
        suitCol,
        1.4
      );

      // Sculpted tactical glove palm (behind handle)
      fillP(
        [
          armProj(-0.16, -0.24, 0.28),
          armProj(0.18, -0.24, 0.28),
          armProj(0.16, 0.08, 0.68),
          armProj(-0.14, 0.06, 0.68),
        ],
        '#121d2d',
        'rgba(120, 190, 240, 0.35)',
        1.3
      );

      // 2. Karambit Pommel Finger Ring (exact spin pivot!)
      const ringCenter = bladeProj(0.0, 0.02, 0.24);
      const ringR = Math.max(7, ringCenter.s * 0.115);
      ctx.strokeStyle = '#334d6e';
      ctx.lineWidth = Math.max(3, ringR * 0.36);
      ctx.beginPath();
      ctx.arc(ringCenter.x, ringCenter.y, ringR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = '#00e5ff';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(ringCenter.x, ringCenter.y, ringR, 0, Math.PI * 2);
      ctx.stroke();

      // 3. Ergonomic Curved Carbon-Fiber Karambit Handle (3D dual faces)
      fillP(
        [
          bladeProj(-0.075, -0.06, 0.32),
          bladeProj(-0.075, 0.11, 0.34),
          bladeProj(-0.075, 0.2, 0.78),
          bladeProj(-0.075, 0.03, 0.8),
        ],
        '#142234',
        'rgba(0, 229, 255, 0.5)',
        1.3
      );
      fillP(
        [
          bladeProj(-0.075, 0.11, 0.34),
          bladeProj(0.075, 0.11, 0.34),
          bladeProj(0.075, 0.2, 0.78),
          bladeProj(-0.075, 0.2, 0.78),
        ],
        '#1e324b',
        'rgba(160, 225, 255, 0.45)',
        1.2
      );
      // Neon grip groove accents along handle
      for (const gz of [0.46, 0.58, 0.7]) {
        const ga = bladeProj(-0.08, 0.0, gz);
        const gb = bladeProj(-0.08, 0.14, gz + 0.04);
        ctx.strokeStyle = '#00e5ff';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(ga.x, ga.y);
        ctx.lineTo(gb.x, gb.y);
        ctx.stroke();
      }
      // Titanium bolster / finger guard
      fillP(
        [
          bladeProj(-0.11, -0.02, 0.76),
          bladeProj(0.11, -0.02, 0.76),
          bladeProj(0.11, 0.23, 0.86),
          bladeProj(-0.11, 0.23, 0.86),
        ],
        '#29405e',
        '#00e5ff',
        1.5
      );

      // 4. Multi-Bevel Curved Cyber-Karambit / Claw-Tanto Blade!
      const bRootTop = bladeProj(0.0, 0.22, 0.85);
      const bMidTop = bladeProj(-0.02, 0.44, 1.38);
      const bTip = bladeProj(0.02, 0.26, 2.02); // fierce hooked tip!
      const bMidEdge = bladeProj(-0.04, 0.18, 1.48);
      const bRootBot = bladeProj(-0.03, 0.02, 0.86);

      // Dynamic metallic steel gradient across the blade face
      const bladeGrad = ctx.createLinearGradient(bRootTop.x, bRootTop.y, bTip.x, bTip.y);
      const glintPos = 0.25 + 0.5 * (0.5 + 0.5 * Math.sin(time * 3.2 + viewer.lookYaw * 3));
      bladeGrad.addColorStop(0, '#1b2c44');
      bladeGrad.addColorStop(Math.max(0.05, glintPos - 0.16), '#355276');
      bladeGrad.addColorStop(glintPos, '#88b9e6');
      bladeGrad.addColorStop(Math.min(0.95, glintPos + 0.18), '#263d5a');
      bladeGrad.addColorStop(1, '#4b749f');

      // Primary brushed-steel beveled blade body
      fillP([bRootBot, bRootTop, bMidTop, bTip, bMidEdge], bladeGrad, 'rgba(180, 235, 255, 0.65)', 1.4);

      // Upper spine thickness bevel (gives genuine 3D blade depth!)
      fillP(
        [bRootTop, bladeProj(0.055, 0.22, 0.85), bladeProj(0.04, 0.42, 1.38), bTip, bMidTop],
        '#142336',
        'rgba(140, 205, 255, 0.4)',
        1.1
      );

      // Recessed dark fuller (blood-groove) + glowing cyan plasma energy vein
      const f0 = bladeProj(-0.025, 0.14, 0.96);
      const f1 = bladeProj(-0.03, 0.31, 1.36);
      const f2 = bladeProj(-0.01, 0.28, 1.66);
      ctx.strokeStyle = '#09111d';
      ctx.lineWidth = 4.2;
      ctx.beginPath();
      ctx.moveTo(f0.x, f0.y);
      ctx.lineTo(f1.x, f1.y);
      ctx.lineTo(f2.x, f2.y);
      ctx.stroke();

      ctx.strokeStyle = isStab && slashProg > 0 ? '#ffd166' : '#00e5ff';
      ctx.lineWidth = 1.7;
      ctx.stroke();

      // Blazing razor inner & tip cutting edge!
      const edgeCol = isStab && slashProg > 0 ? '#ffd166' : '#00e5ff';
      ctx.strokeStyle = edgeCol;
      ctx.lineWidth = 4.2;
      ctx.globalAlpha = Math.max(0, Math.min(1, visibility)) * 0.45;
      ctx.beginPath();
      ctx.moveTo(bRootBot.x, bRootBot.y);
      ctx.lineTo(bMidEdge.x, bMidEdge.y);
      ctx.lineTo(bTip.x, bTip.y);
      ctx.stroke();

      ctx.globalAlpha = Math.max(0, Math.min(1, visibility));
      ctx.strokeStyle = '#e6fdff';
      ctx.lineWidth = 1.8;
      ctx.stroke();

      // 5. Gloved Thumb & Index Knuckles wrapping OVER the handle (anchors knife realistically in hand!)
      if (!isEquipping || equipProg > 0.78) {
        fillP(
          [
            armProj(-0.15, -0.02, 0.36),
            armProj(-0.03, 0.12, 0.46),
            armProj(-0.01, 0.16, 0.66),
            armProj(-0.14, 0.05, 0.62),
          ],
          '#19273b',
          suitCol,
          1.2
        );
      }

      ctx.restore();
      return;
    }

    // =========================================================================
    // 3D CS2 CYBER HE FRAG GRENADE VIEWMODEL (SLOT [4])
    // Features: Armored Cyber-Glove Grip, Faceted Dark Steel Shell, Crimson/Gold
    // Hazard Band, Metallic Spoon Lever, Brass Pull-Ring Pin, Hold-to-Prime
    // Cock-Back Pose (Long / Mid / Short), Pin-Yank Animation & Release Swing!
    // =========================================================================
    if (weapon === 'grenade') {
      const hasGrenade = viewer.grenadeCount > 0;
      const pinPulled = viewer.grenadePinPulled && hasGrenade;
      const primeLinear = pinPulled ? Math.min(1, viewer.grenadeHoldTime / 0.22) : 0;
      const primeEase = pinPulled ? 1 - Math.pow(1 - primeLinear, 2.4) : 0;
      const throwSwing =
        viewer.grenadeThrowAnim > 0
          ? Math.sin((1 - Math.min(1, viewer.grenadeThrowAnim / 0.24)) * Math.PI)
          : 0;
      const isShortHold = viewer.grenadeHoldMode === 'short';
      const isMidHold = viewer.grenadeHoldMode === 'medium';

      // Subtle high-tension tremor once pin is pulled & arm is cocked back!
      const tremor = pinPulled && viewer.grenadeHoldTime > 0.22 ? 0.011 : 0;
      const tremorX = tremor ? Math.sin(time * 38) * tremor : 0;
      const tremorY = tremor ? Math.cos(time * 43) * tremor : 0;

      // Mode-specific CS2 preparation stance:
      // - LMB (Long): arm raises high & cocks back overhand
      // - LMB+RMB (Mid): balanced tactical mid-cock
      // - RMB (Short): hand dips lower palm-up ready for an underhand lob!
      const cockX = isShortHold ? -0.14 : isMidHold ? 0.16 : 0.34;
      const cockY = isShortHold ? -0.2 : isMidHold ? 0.08 : 0.28;
      const cockZ = isShortHold ? 0.16 : isMidHold ? -0.24 : -0.36;
      const cockPitch = isShortHold ? -0.28 : isMidHold ? 0.18 : 0.38;
      const cockRoll = isShortHold ? 0.24 : isMidHold ? -0.14 : -0.34;

      const gTx =
        0.78 +
        walkX * 1.25 +
        breathX +
        lookSwayX +
        tremorX +
        equipRem * 0.25 +
        primeEase * cockX -
        throwSwing * 0.52;
      const gTy =
        -0.56 -
        walkY * 1.1 +
        breathY -
        lookSwayY +
        tremorY -
        equipRem * 0.85 +
        primeEase * cockY +
        throwSwing * 0.34 -
        (1 - visibility) * 1.45;
      const gTz = 2.04 + equipRem * 0.2 + primeEase * cockZ + throwSwing * 0.78;

      const gYaw = -0.26 - equipRem * 0.25 - primeEase * (isShortHold ? -0.1 : 0.18) + throwSwing * 0.32;
      const gPitch = 0.08 - equipRem * 0.45 + primeEase * cockPitch - throwSwing * 0.62;
      const gRoll = -0.14 + equipRem * 0.38 + primeEase * cockRoll + throwSwing * 0.28;
      const cR = Math.cos(gRoll);
      const sR = Math.sin(gRoll);
      const cY = Math.cos(gYaw);
      const sY = Math.sin(gYaw);
      const cP = Math.cos(gPitch);
      const sP = Math.sin(gPitch);

      const gProj = (x: number, y: number, z: number): { x: number; y: number; s: number } => {
        const xr = x * cR - y * sR;
        const yr = x * sR + y * cR;
        const yp = yr * cP + z * sP;
        const zp = -yr * sP + z * cP;
        const xy = xr * cY + zp * sY;
        const zy = -xr * sY + zp * cY;
        const wz = Math.max(0.35, zy + gTz);
        const s = fov / wz;
        return { x: cx + (xy + gTx) * s, y: cy - (yp + gTy) * s, s };
      };

      const fillPoly = (
        pts: { x: number; y: number }[],
        fill: string | CanvasGradient,
        stroke?: string,
        lw = 1.4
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

      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, visibility)) * (hasGrenade || throwSwing > 0.05 ? 1 : 0.48);
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';

      // 1. Cyber-Armored Forearm & Glove holding the grenade
      fillPoly(
        [
          gProj(-0.22, -1.05, -0.7),
          gProj(0.28, -1.05, -0.7),
          gProj(0.22, -0.26, 0.28),
          gProj(-0.18, -0.26, 0.28),
        ],
        '#0a1220',
        'rgba(100, 170, 220, 0.32)',
        1.4
      );
      fillPoly(
        [
          gProj(-0.2, -0.34, 0.14),
          gProj(0.22, -0.34, 0.14),
          gProj(0.2, -0.2, 0.36),
          gProj(-0.18, -0.2, 0.36),
        ],
        '#162336',
        suitCol,
        1.4
      );
      // Gloved palm cradling the base
      fillPoly(
        [
          gProj(-0.2, -0.26, 0.32),
          gProj(0.22, -0.26, 0.32),
          gProj(0.2, 0.06, 0.62),
          gProj(-0.18, 0.06, 0.62),
        ],
        '#121d2d',
        'rgba(120, 190, 240, 0.35)',
        1.3
      );

      // Hide the grenade shell during the post-release empty-hand follow-through swing!
      const showGrenadeShell = hasGrenade && viewer.grenadeThrowAnim <= 0.01;
      if (showGrenadeShell) {
        // 2. Faceted 3D HE Frag Grenade Casing
        const center = gProj(0.0, 0.14, 0.56);
        const rx = Math.max(22, center.s * 0.23);
        const ry = Math.max(27, center.s * 0.29);

        const bodyGrad = ctx.createRadialGradient(
          center.x - rx * 0.32,
          center.y - ry * 0.28,
          rx * 0.15,
          center.x,
          center.y,
          ry * 1.1
        );
        bodyGrad.addColorStop(0, '#455b72');
        bodyGrad.addColorStop(0.5, '#1d2b3b');
        bodyGrad.addColorStop(1, '#0b121c');

        ctx.beginPath();
        ctx.ellipse(center.x, center.y, rx, ry, -0.08, 0, Math.PI * 2);
        ctx.fillStyle = bodyGrad;
        ctx.fill();
        ctx.strokeStyle = pinPulled ? '#ff8b8f' : '#607d9b';
        ctx.lineWidth = pinPulled ? 2.0 : 1.6;
        ctx.stroke();

        // Tactical pineapple-grid waffle ribs across the steel shell
        ctx.strokeStyle = 'rgba(130, 175, 215, 0.22)';
        ctx.lineWidth = 1.1;
        for (const dy of [-0.45, 0.0, 0.45]) {
          ctx.beginPath();
          ctx.ellipse(center.x, center.y + ry * dy, rx * (1 - Math.abs(dy) * 0.35), ry * 0.12, -0.08, 0, Math.PI);
          ctx.stroke();
        }

        // High-visibility Crimson + Gold HE Hazard Stripe around the equator
        ctx.strokeStyle = '#ff595e';
        ctx.lineWidth = Math.max(4.5, ry * 0.18);
        ctx.beginPath();
        ctx.ellipse(center.x, center.y - ry * 0.08, rx * 0.94, ry * 0.18, -0.08, 0.08, Math.PI - 0.08);
        ctx.stroke();
        ctx.strokeStyle = '#ffd166';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.ellipse(center.x, center.y - ry * 0.16, rx * 0.92, ry * 0.16, -0.08, 0.12, Math.PI - 0.12);
        ctx.stroke();

        // Top fuse collar & cylindrical striker assembly
        fillPoly(
          [
            gProj(-0.085, 0.4, 0.56),
            gProj(0.085, 0.4, 0.56),
            gProj(0.07, 0.56, 0.56),
            gProj(-0.07, 0.56, 0.56),
          ],
          '#2e4157',
          '#90b4d6',
          1.4
        );

        // Curved safety spoon lever running down the right side (held tight while primed!)
        fillPoly(
          [
            gProj(0.06, 0.55, 0.56),
            gProj(0.24, 0.49, 0.56),
            gProj(0.29, 0.06, 0.56),
            gProj(0.22, 0.04, 0.56),
            gProj(0.18, 0.43, 0.56),
            gProj(0.05, 0.49, 0.56),
          ],
          '#3a506b',
          pinPulled ? '#ffd166' : '#a9c9e8',
          1.4
        );

        // Iconic CS2 Brass Pull-Ring Safety Pin!
        // While unprimed it sits in the grenade; as soon as player holds mouse, it YANKS OUT to the left!
        if (!pinPulled) {
          const pinC = gProj(-0.19, 0.46, 0.56);
          const pinR = Math.max(9, pinC.s * 0.095);
          ctx.strokeStyle = '#ffd166';
          ctx.lineWidth = 2.6;
          ctx.beginPath();
          ctx.arc(pinC.x, pinC.y, pinR, 0, Math.PI * 2);
          ctx.stroke();
        } else if (viewer.grenadeHoldTime < 0.28) {
          const yank = Math.min(1, viewer.grenadeHoldTime / 0.24);
          const yankAlpha = Math.max(0, 1 - Math.max(0, yank - 0.45) / 0.55);
          const pinC = gProj(-0.19 - yank * 0.72, 0.46 - yank * 0.18, 0.56);
          const pinR = Math.max(9, pinC.s * 0.095);
          ctx.save();
          ctx.globalAlpha *= yankAlpha;
          // Left cyber-gloved index finger pulling the brass ring!
          fillPoly(
            [
              gProj(-0.42 - yank * 0.72, 0.36 - yank * 0.18, 0.56),
              gProj(-0.19 - yank * 0.72, 0.42 - yank * 0.18, 0.56),
              gProj(-0.19 - yank * 0.72, 0.54 - yank * 0.18, 0.56),
              gProj(-0.45 - yank * 0.72, 0.5 - yank * 0.18, 0.56),
            ],
            '#19273b',
            suitCol,
            1.2
          );
          ctx.strokeStyle = '#ffd166';
          ctx.lineWidth = 2.8;
          ctx.beginPath();
          ctx.arc(pinC.x, pinC.y, pinR, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }

        // Blinking red arming LED on top-front face (pulses rapidly while primed!)
        const led = gProj(0.0, 0.31, 0.56);
        const ledPulse = 0.45 + 0.55 * Math.abs(Math.sin(time * (pinPulled ? 19 : 7.5)));
        ctx.fillStyle = `rgba(255, 55, 78, ${ledPulse.toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(led.x, led.y, Math.max(3.2, rx * (pinPulled ? 0.18 : 0.14)), 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(led.x, led.y, Math.max(1.4, rx * 0.06), 0, Math.PI * 2);
        ctx.fill();

        // Gloved thumb wrapping over lower-left casing
        fillPoly(
          [
            gProj(-0.22, -0.08, 0.42),
            gProj(-0.08, 0.12, 0.52),
            gProj(-0.02, 0.04, 0.58),
            gProj(-0.18, -0.16, 0.48),
          ],
          '#19273b',
          suitCol,
          1.2
        );
      }

      ctx.restore();
      return;
    }

    // =========================================================================
    // FIREARMS (AK-47 RIFLE & PULSE PISTOL) WITH CS2 DEPLOY + BOLT-RACK ROLL
    // =========================================================================
    const isRifleDeploy = weapon === 'rifle' && isEquipping;
    const boltRack =
      isRifleDeploy && equipProg > 0.5 && equipProg < 0.9
        ? Math.sin(((equipProg - 0.5) / 0.4) * Math.PI)
        : 0;

    const tx =
      1.02 +
      walkX +
      breathX +
      lookSwayX -
      viewer.crouchProgress * 0.09 -
      reloadDip * 0.14 -
      (weapon === 'rifle' ? 0.08 : 0) +
      equipRem * (weapon === 'rifle' ? 0.28 : 0.18);
    const ty =
      -0.66 -
      walkY +
      breathY -
      lookSwayY -
      viewer.jumpY * 0.08 +
      viewer.landingDip * 0.45 -
      viewer.crouchProgress * 0.06 -
      reloadDip * 0.44 +
      rackSnap * 0.07 -
      equipRem * (weapon === 'rifle' ? 0.92 : 0.76) +
      boltRack * 0.05 -
      (1 - visibility) * 1.45;
    const tz = 2.38 - viewer.recoilKick * 0.2 - rackSnap * 0.12 - boltRack * 0.16;

    const yaw =
      -0.19 -
      Math.max(-0.09, Math.min(0.09, viewer.lookYaw * 0.09)) +
      viewer.recoilYaw * 1.4 +
      reloadDip * 0.32 -
      equipRem * 0.22;
    const pitch =
      0.048 +
      viewer.recoilKick * 0.19 +
      viewer.recoilPitch * 1.5 -
      reloadDip * 0.36 +
      rackSnap * 0.1 -
      equipRem * (weapon === 'rifle' ? 0.44 : 0.34) +
      boltRack * 0.08;
    const roll = equipRem * (weapon === 'rifle' ? 0.42 : 0.56) - boltRack * 0.18;
    const cosR = Math.cos(roll);
    const sinR = Math.sin(roll);
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const cosP = Math.cos(pitch);
    const sinP = Math.sin(pitch);

    const proj = (x: number, y: number, z: number): { x: number; y: number; s: number } => {
      const xr = x * cosR - y * sinR;
      const yr = x * sinR + y * cosR;
      const y1 = yr * cosP + z * sinP;
      const z1 = -yr * sinP + z * cosP;
      const x2 = xr * cosY + z1 * sinY;
      const z2 = -xr * sinY + z1 * cosY;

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

      fillPoly([lbb, ltb, ltf, lbf], cols.left, edge, lw);
      fillPoly([ltb, rtb, rtf, ltf], cols.top, edge, lw);
      fillPoly([lbb, rbb, rtb, ltb], cols.rear, edge, lw);
    };

    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, visibility));
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    const slideW = weapon === 'triple' ? 0.25 : weapon === 'heavy' || weapon === 'rifle' ? 0.2 : 0.18;
    const muzzleZ =
      weapon === 'rifle' ? 3.58 : weapon === 'heavy' ? 2.95 : weapon === 'neon' ? 2.86 : weapon === 'emp' ? 2.75 : 2.52;

    if (weapon === 'rifle') {
      // Iconic CS2 AK-47 Cyber-Rifle: wooden/amber handguard + long steel barrel + front sight + curved banana mag!
      drawBox(-0.14, 0.14, 0.05, 0.33, 1.35, 2.55, {
        left: '#6e3b1b',
        top: '#8c4e24',
        rear: '#4b2711',
        edge: '#ff9f1c',
        lw: 1.4,
      });
      // Gas tube + extended rifle barrel
      drawBox(-0.07, 0.07, 0.14, 0.29, 2.55, 3.58, {
        left: '#121c2b',
        top: '#22324a',
        rear: '#0a101a',
        edge: 'rgba(255, 180, 90, 0.45)',
        lw: 1.3,
      });
      // Classic AK-47 front sight post
      drawBox(-0.04, 0.04, 0.29, 0.48, 3.32, 3.45, {
        left: '#182436',
        top: '#2a3c57',
        rear: '#0e1522',
        edge: '#ff9f1c',
        lw: 1.2,
      });
      // Signature curved AK-47 banana magazine beneath receiver
      const m0 = proj(-0.09, -0.02, 1.15);
      const m1 = proj(-0.09, -0.02, 1.62);
      const m2 = proj(-0.09, -0.88, 1.88);
      const m3 = proj(-0.09, -0.94, 1.42);
      fillPoly([m0, m1, m2, m3], '#1b222e', '#ff9f1c', 1.5);
    } else if (weapon === 'neon') {
      drawBox(-0.11, 0.11, 0.12, 0.32, 1.92, 2.86, {
        left: '#0f1826',
        top: '#1c2b40',
        rear: '#0a101a',
        edge: 'rgba(130, 200, 240, 0.34)',
      });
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
      drawBox(-0.27, 0.27, 0.08, 0.34, 1.85, 2.52, {
        left: '#122236',
        top: '#213a58',
        rear: '#0b1524',
        edge: gunAccent,
        lw: 1.4,
      });
    } else if (weapon === 'heavy') {
      drawBox(-0.2, 0.2, 0.06, 0.37, 1.92, 2.95, {
        left: '#241e12',
        top: '#3a3019',
        rear: '#16120b',
        edge: '#ffd166',
        lw: 1.5,
      });
      for (const vz of [2.15, 2.42, 2.68]) {
        fillPoly(
          [proj(-0.12, 0.375, vz), proj(0.12, 0.375, vz), proj(0.12, 0.375, vz + 0.13), proj(-0.12, 0.375, vz + 0.13)],
          '#090806',
          'rgba(255, 209, 102, 0.55)',
          1
        );
      }
    } else if (weapon === 'emp') {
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

    drawBox(-0.12, 0.12, -0.2, 0.0, 0.92, 1.84, {
      left: '#0c1522',
      top: '#172538',
      rear: '#080e18',
      edge: 'rgba(110, 175, 220, 0.28)',
    });
    const lasLed = proj(-0.125, -0.09, 1.48);
    ctx.fillStyle = gunAccent;
    ctx.beginPath();
    ctx.arc(lasLed.x, lasLed.y, Math.max(2, lasLed.s * 0.025), 0, Math.PI * 2);
    ctx.fill();

    const gL0 = proj(-0.14, -1.05, -0.28);
    const gL1 = proj(-0.14, -0.02, 0.04);
    const gL2 = proj(-0.14, -0.02, 0.56);
    const gL3 = proj(-0.14, -1.05, 0.26);
    const gR0 = proj(0.14, -1.05, -0.28);
    const gR1 = proj(0.14, -0.02, 0.04);
    fillPoly([gL0, gL1, gL2, gL3], '#111b2b', 'rgba(120, 175, 220, 0.25)', 1.2);
    fillPoly([gL0, gR0, gR1, gL1], '#0a111c', 'rgba(120, 175, 220, 0.2)', 1.1);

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

    drawBox(-slideW * 0.92, slideW * 0.92, -0.04, 0.13, -0.04, 1.94, {
      left: '#121f33',
      top: '#1e324d',
      rear: '#0b1422',
      edge: 'rgba(125, 190, 235, 0.3)',
    });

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

    const sz0 = 0.0 + slideShift;
    const sz1 = 1.96 + slideShift;
    {
      const lbb = proj(-slideW, 0.12, sz0);
      const ltb = proj(-slideW, 0.38, sz0);
      const lbf = proj(-slideW, 0.12, sz1);
      const ltf = proj(-slideW, 0.38, sz1);
      const rbb = proj(slideW, 0.12, sz0);
      const rtb = proj(slideW, 0.38, sz0);
      const rtf = proj(slideW, 0.38, sz1);

      fillPoly([lbb, ltb, ltf, lbf], '#1d304a', 'rgba(165, 225, 255, 0.42)', 1.3);
      fillPoly([ltb, rtb, rtf, ltf], '#2c4465', 'rgba(185, 235, 255, 0.48)', 1.3);
      fillPoly([lbb, rbb, rtb, ltb], '#0e1929', 'rgba(150, 210, 255, 0.36)', 1.2);
    }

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

    {
      const oz0 = 0.14 + slideShift;
      const oz1 = 0.64 + slideShift;
      const ox = slideW * 0.78;
      drawBox(-ox, ox, 0.38, 0.43, oz0, oz1, {
        left: '#121d2d',
        top: '#1f3149',
        rear: '#0b121d',
        edge: 'rgba(140, 210, 255, 0.32)',
      });
      const gBL = proj(-ox * 0.85, 0.43, oz0 + 0.08);
      const gTL = proj(-ox * 0.72, 0.62, oz0 + 0.12);
      const gTR = proj(ox * 0.72, 0.62, oz0 + 0.12);
      const gBR = proj(ox * 0.85, 0.43, oz0 + 0.08);
      fillPoly([gBL, gTL, gTR, gBR], 'rgba(0, 229, 255, 0.12)', gunAccent, 1.8);

      const hFL = proj(-ox * 0.72, 0.62, oz1 - 0.04);
      const hFB = proj(-ox * 0.85, 0.43, oz1 - 0.02);
      fillPoly([gBL, gTL, hFL, hFB], '#132135', 'rgba(155, 220, 255, 0.45)', 1.2);

      const retDot = proj(0, 0.52, oz0 + 0.18);
      ctx.fillStyle = gunAccent;
      ctx.beginPath();
      ctx.arc(retDot.x, retDot.y, Math.max(2.2, retDot.s * 0.018), 0, Math.PI * 2);
      ctx.fill();
    }

    drawBox(-0.025, 0.025, 0.38, 0.45, 1.84 + slideShift, 1.94 + slideShift, {
      left: '#18283e',
      top: gunAccent,
      rear: gunAccent,
      edge: '#ffffff',
      lw: 0.9,
    });

    // Gloved hand & forearm
    {
      const wristL = proj(-0.26, -1.18, -0.45);
      const wristR = proj(0.32, -1.06, -0.52);
      const armBotL = proj(-0.18, -2.35, -0.95);
      const armBotR = proj(0.75, -2.15, -1.05);
      fillPoly([wristL, wristR, armBotR, armBotL], '#0c1524', 'rgba(130, 195, 235, 0.35)', 1.5);

      const cuffL = proj(-0.25, -1.04, -0.4);
      const cuffR = proj(0.31, -0.94, -0.46);
      ctx.strokeStyle = suitCol;
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(cuffL.x, cuffL.y);
      ctx.lineTo(cuffR.x, cuffR.y);
      ctx.stroke();

      const p0 = proj(-0.22, -1.02, -0.34);
      const p1 = proj(-0.23, -0.18, -0.08);
      const p2 = proj(-0.2, 0.04, 0.14);
      const p3 = proj(0.24, -0.02, -0.02);
      const p4 = proj(0.28, -0.92, -0.4);
      fillPoly([p0, p1, p2, p3, p4], '#152236', 'rgba(140, 200, 240, 0.38)', 1.4);

      const th0 = proj(-0.2, -0.12, 0.06);
      const th1 = proj(-0.21, 0.06, 0.24);
      const th2 = proj(-0.2, 0.07, 0.72);
      const th3 = proj(-0.19, -0.07, 0.68);
      const th4 = proj(-0.19, -0.16, 0.25);
      fillPoly([th0, th1, th2, th3, th4], '#1b2c45', 'rgba(160, 220, 255, 0.45)', 1.4);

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

    if (viewer.muzzleFlashTimer > 0) {
      const mTip = proj(0, 0.23, muzzleZ + 0.16);
      const fScale = Math.min(1, viewer.muzzleFlashTimer / 0.055);
      const baseR = Math.max(12, mTip.s * 0.24 * fScale);

      ctx.globalAlpha = visibility * 0.42 * fScale;
      ctx.fillStyle = gunAccent;
      ctx.beginPath();
      ctx.arc(mTip.x, mTip.y, baseR * 1.45, 0, Math.PI * 2);
      ctx.fill();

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

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(mTip.x, mTip.y, baseR * 0.62, 0, Math.PI * 2);
      ctx.fill();

      const eject = proj(0.32 + (1 - fScale) * 0.55, 0.44 + (1 - fScale) * 0.25, 1.05);
      ctx.fillStyle = weapon === 'heavy' ? '#ffd166' : gunAccent;
      ctx.fillRect(eject.x - 4, eject.y - 2, 8, 4);
    }

    ctx.restore();
  }
}
