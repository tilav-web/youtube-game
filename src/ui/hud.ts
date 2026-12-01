import type { Difficulty, FighterState, GameMode, SaveData, WeaponType } from '../game/types';
import { SKINS, WEAPON_ORDER, WEAPONS } from '../game/weapons';

export interface HudCallbacks {
  onStartEndless(): void;
  onStartDuel(): void;
  onResume(): void;
  onPauseClick(): void;
  onRestart(): void;
  onReturnMenu(): void;
  onToggleAudio(): void;
  onToggleFullscreen(): void;
  onSelectWeapon(weapon: WeaponType): void;
  onEquipSkin(skinId: string): void;
  onChangeDifficulty(difficulty: Difficulty): void;
  onChangeSensitivity(sensitivity: number): void;
  onChangeVolume(volume: number): void;
  onRequestLaserAd(): void;
  onRequestReviveAd(): void;
}

const STAMINA_RING_CIRCUMFERENCE = 2 * Math.PI * 44; // ~276.46

const WEAPON_SVGS: Record<WeaponType, string> = {
  rifle: `<svg viewBox="0 0 32 14" class="weapon-ico" fill="currentColor"><rect x="2" y="5" width="17" height="3.2" rx="1"/><rect x="19" y="5.6" width="10" height="1.8" rx="0.6"/><rect x="26.5" y="3.2" width="1.5" height="2.6"/><path d="M12.5 8 L15.5 8 L17.2 13 L14.4 13.4 Z"/><path d="M2 5.2 L5.5 5.2 L4.5 10.5 L1.5 9.8 Z"/></svg>`,
  neon: `<svg viewBox="0 0 28 14" class="weapon-ico" fill="currentColor"><rect x="6" y="3" width="16" height="4.2" rx="1.2"/><path d="M7 7 L11.5 7 L10.2 13 L6 12.6 Z"/><rect x="13" y="7" width="4" height="2.2" rx="0.6" opacity="0.65"/></svg>`,
  knife: `<svg viewBox="0 0 28 14" class="weapon-ico" fill="currentColor"><path d="M4 9.5 L10 7.5 L11.5 10 L5.2 12 Z"/><path d="M11 6.5 L25 3.5 L21 9 L11.5 9.6 Z"/></svg>`,
  grenade: `<svg viewBox="0 0 28 14" class="weapon-ico" fill="currentColor"><rect x="12" y="1" width="4" height="2.2" rx="0.6"/><circle cx="10.2" cy="2.6" r="1.4" fill="none" stroke="currentColor" stroke-width="1.2"/><ellipse cx="14" cy="8.4" rx="4.4" ry="4.9"/><rect x="10.2" y="7.5" width="7.6" height="1.5" fill="#060c18" opacity="0.55"/></svg>`,
  triple: `<svg viewBox="0 0 28 14" class="weapon-ico" fill="currentColor"><circle cx="21" cy="3" r="2.2"/><circle cx="24" cy="7" r="2.2"/><circle cx="21" cy="11" r="2.2"/><line x1="4" y1="7" x2="17" y2="7" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`,
  heavy: `<svg viewBox="0 0 28 14" class="weapon-ico" fill="currentColor"><rect x="2" y="3" width="15" height="8" rx="1.5"/><polygon points="17,3 27,7 17,11"/></svg>`,
  emp: `<svg viewBox="0 0 28 14" class="weapon-ico" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="2,7 10,7 13,2.5 16,11.5 19,7 26,7"/></svg>`,
};

function requireEl<T extends Element = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing required HUD element: #${id}`);
  return el as unknown as T;
}

export class HudController {
  private cb: HudCallbacks;
  private cleanups: (() => void)[] = [];

  private hudEl = requireEl('hud');
  private menuEl = requireEl('menu-overlay');
  private settingsEl = requireEl('settings-overlay');
  private pauseEl = requireEl('pause-overlay');
  private gameoverEl = requireEl('gameover-overlay');

  private p1NameEl = requireEl('p1-name');
  private p2NameEl = requireEl('p2-name');
  private p1ArmorEl = requireEl('p1-armor');
  private p2ArmorEl = requireEl('p2-armor');
  private p1HpText = requireEl('p1-hp-text');
  private p2HpText = requireEl('p2-hp-text');
  private p1HpFill = requireEl('p1-hp-fill');
  private p2HpFill = requireEl('p2-hp-fill');
  private p1StaminaRing = requireEl<SVGCircleElement>('p1-stamina-ring');
  private desktopStaminaFill = requireEl('desktop-stamina-fill');
  private btnDodgeP1 = requireEl('btn-dodge-p1');

  private waveBadge = requireEl('wave-badge');
  private streakBadge = requireEl('streak-badge');
  private streakBarFill = requireEl('streak-bar-fill');
  private scoreBadge = requireEl('score-badge');
  private buffChip = requireEl('buff-chip');
  private buffLabel = requireEl('buff-label');
  private weaponBar = requireEl('weapon-bar');

  private btnAudio = requireEl('btn-audio');
  private icoAudioOn = requireEl('ico-audio-on');
  private icoAudioOff = requireEl('ico-audio-off');
  private btnFullscreen = requireEl('btn-fullscreen');
  private btnLaserAd = requireEl('btn-laser-ad');
  private laserLabel = requireEl('laser-label');
  private laserBadge = requireEl('laser-badge');
  private desktopLaserChip = requireEl('desktop-laser-chip');
  private desktopLaserText = requireEl('desktop-laser-text');
  private btnReviveAd = requireEl('btn-revive-ad');

  private menuBestScore = requireEl('menu-best-score');
  private menuBestWave = requireEl('menu-best-wave');
  private settingsSkins = requireEl('settings-skins');

  private gameoverKicker = requireEl('gameover-kicker');
  private gameoverTitle = requireEl('gameover-title');
  private gameoverStats = requireEl('gameover-stats');

  private sensSliders: HTMLInputElement[] = [
    requireEl<HTMLInputElement>('slider-sens-pause'),
    requireEl<HTMLInputElement>('slider-sens-menu'),
  ];
  private sensInputs: HTMLInputElement[] = [
    requireEl<HTMLInputElement>('input-sens-pause'),
    requireEl<HTMLInputElement>('input-sens-menu'),
  ];
  private sensPresetBtns: HTMLButtonElement[] = Array.from(
    document.querySelectorAll<HTMLButtonElement>('[data-sens-preset]')
  );
  private volSliders: HTMLInputElement[] = [
    requireEl<HTMLInputElement>('slider-vol-pause'),
    requireEl<HTMLInputElement>('slider-vol-menu'),
  ];
  private volValues: HTMLElement[] = [requireEl('val-vol-pause'), requireEl('val-vol-menu')];
  private pauseAudioBtn = requireEl('btn-pause-audio');
  private menuAudioBtn = requireEl('btn-menu-audio');

  private difficultyBtns: Record<Difficulty, (HTMLElement | null)[]> = {
    easy: [document.getElementById('btn-diff-easy'), document.getElementById('btn-pause-diff-easy')],
    medium: [document.getElementById('btn-diff-medium'), document.getElementById('btn-pause-diff-medium')],
    hard: [document.getElementById('btn-diff-hard'), document.getElementById('btn-pause-diff-hard')],
  };

  private weaponSlots = new Map<WeaponType, HTMLButtonElement>();
  private lastSaveSnapshot: SaveData | null = null;
  private lastHudKey = '';

  constructor(cb: HudCallbacks) {
    this.cb = cb;
    this.buildWeaponBar();
    this.bindButtons();
  }

  private on(el: Element | null, event: string, handler: EventListener): void {
    if (!el) return;
    el.addEventListener(event, handler);
    this.cleanups.push(() => el.removeEventListener(event, handler));
  }

  private buildWeaponBar(): void {
    this.weaponBar.innerHTML = '';
    WEAPON_ORDER.forEach((id, idx) => {
      const w = WEAPONS[id];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'weapon-slot';
      btn.style.color = w.color;
      btn.title = `${w.name} [${idx + 1}]`;
      btn.innerHTML = `
        <span class="weapon-key">${idx + 1}</span>
        ${WEAPON_SVGS[id]}
        <span class="weapon-name">${w.shortName}</span>
        <span class="weapon-ammo">${id === 'neon' ? '12/∞' : id === 'knife' ? 'MELEE' : id === 'grenade' ? 'x0' : '0/0'}</span>
      `;
      this.on(btn, 'click', (e) => {
        e.stopPropagation();
        this.cb.onSelectWeapon(id);
      });
      this.weaponSlots.set(id, btn);
      this.weaponBar.appendChild(btn);
    });
  }

  private bindButtons(): void {
    this.on(document.getElementById('btn-play-endless'), 'click', () => this.cb.onStartEndless());
    this.on(document.getElementById('btn-play-duel'), 'click', () => this.cb.onStartDuel());

    this.on(document.getElementById('btn-open-settings'), 'click', () => {
      this.menuEl.classList.add('hidden');
      this.settingsEl.classList.remove('hidden');
      if (this.lastSaveSnapshot) this.syncMenuStats(this.lastSaveSnapshot);
    });
    this.on(document.getElementById('btn-close-settings'), 'click', () => {
      this.settingsEl.classList.add('hidden');
      this.menuEl.classList.remove('hidden');
    });

    this.on(document.getElementById('btn-pause'), 'click', () => this.cb.onPauseClick());
    this.on(document.getElementById('btn-resume'), 'click', () => this.cb.onResume());
    this.on(document.getElementById('btn-restart-pause'), 'click', () => this.cb.onRestart());
    this.on(document.getElementById('btn-menu-pause'), 'click', () => this.cb.onReturnMenu());
    this.on(document.getElementById('btn-play-again'), 'click', () => this.cb.onRestart());
    this.on(document.getElementById('btn-menu-gameover'), 'click', () => this.cb.onReturnMenu());

    this.on(this.btnAudio, 'click', () => this.cb.onToggleAudio());
    this.on(this.pauseAudioBtn, 'click', () => this.cb.onToggleAudio());
    this.on(this.menuAudioBtn, 'click', () => this.cb.onToggleAudio());

    this.on(this.btnFullscreen, 'click', (e) => {
      e.stopPropagation();
      this.cb.onToggleFullscreen();
    });
    this.on(document.getElementById('btn-pause-fullscreen'), 'click', () => this.cb.onToggleFullscreen());
    this.on(document.getElementById('btn-settings-fullscreen'), 'click', () => this.cb.onToggleFullscreen());

    this.on(this.btnLaserAd, 'click', (e) => {
      e.stopPropagation();
      this.cb.onRequestLaserAd();
    });
    this.on(this.desktopLaserChip, 'click', (e) => {
      e.stopPropagation();
      this.cb.onRequestLaserAd();
    });
    this.on(this.btnReviveAd, 'click', () => this.cb.onRequestReviveAd());

    for (const diff of ['easy', 'medium', 'hard'] as Difficulty[]) {
      for (const btn of this.difficultyBtns[diff]) {
        this.on(btn, 'click', () => this.cb.onChangeDifficulty(diff));
      }
    }

    for (const slider of this.sensSliders) {
      this.on(slider, 'input', () => {
        const val = parseFloat(slider.value);
        if (Number.isFinite(val)) this.cb.onChangeSensitivity(val);
      });
    }
    for (const numInput of this.sensInputs) {
      this.on(numInput, 'change', () => {
        const val = parseFloat(numInput.value);
        if (Number.isFinite(val)) this.cb.onChangeSensitivity(val);
        else if (this.lastSaveSnapshot) this.syncSettings(this.lastSaveSnapshot);
      });
      this.on(numInput, 'keydown', (e) => {
        e.stopPropagation();
        if ((e as KeyboardEvent).key === 'Enter') numInput.blur();
      });
    }
    for (const presetBtn of this.sensPresetBtns) {
      this.on(presetBtn, 'click', () => {
        const val = parseFloat(presetBtn.dataset.sensPreset ?? '');
        if (Number.isFinite(val)) this.cb.onChangeSensitivity(val);
      });
    }
    for (const slider of this.volSliders) {
      this.on(slider, 'input', () => {
        const val = parseFloat(slider.value);
        if (Number.isFinite(val)) this.cb.onChangeVolume(val);
      });
    }
  }

  syncDifficulty(difficulty: Difficulty): void {
    for (const diff of ['easy', 'medium', 'hard'] as Difficulty[]) {
      for (const btn of this.difficultyBtns[diff]) {
        btn?.classList.toggle('active', diff === difficulty);
      }
    }
  }

  syncSettings(save: SaveData): void {
    const sensFixed = save.mouseSensitivity.toFixed(2);
    const volPct = `${Math.round(save.masterVolume * 100)}%`;
    for (const s of this.sensSliders) s.value = sensFixed;
    for (const inp of this.sensInputs) {
      if (document.activeElement !== inp) inp.value = sensFixed;
    }
    for (const btn of this.sensPresetBtns) {
      const pVal = parseFloat(btn.dataset.sensPreset ?? '');
      btn.classList.toggle('active', Number.isFinite(pVal) && Math.abs(pVal - save.mouseSensitivity) < 0.015);
    }
    for (const s of this.volSliders) s.value = save.masterVolume.toFixed(2);
    for (const v of this.volValues) v.textContent = volPct;
  }

  showMenu(save: SaveData): void {
    this.syncMenuStats(save);
    this.menuEl.classList.remove('hidden');
    this.settingsEl.classList.add('hidden');
    this.hudEl.classList.add('hidden');
    this.pauseEl.classList.add('hidden');
    this.gameoverEl.classList.add('hidden');
  }

  showPlaying(supportsRewardedAds: boolean): void {
    this.menuEl.classList.add('hidden');
    this.settingsEl.classList.add('hidden');
    this.pauseEl.classList.add('hidden');
    this.gameoverEl.classList.add('hidden');
    this.hudEl.classList.remove('hidden');
    this.btnLaserAd.classList.toggle('hidden', !supportsRewardedAds);
    this.desktopLaserChip.classList.toggle('hidden', !supportsRewardedAds);
  }

  showPaused(): void {
    this.pauseEl.classList.remove('hidden');
  }

  hidePaused(): void {
    this.pauseEl.classList.add('hidden');
  }

  syncMenuStats(save: SaveData): void {
    this.lastSaveSnapshot = save;
    this.menuBestScore.textContent = String(save.bestScore);
    this.menuBestWave.textContent = String(save.bestWave);

    this.settingsSkins.innerHTML = '';
    for (const skin of SKINS) {
      const equipped = save.equippedSkin === skin.id;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `skin-chip${equipped ? ' equipped' : ''}`;
      btn.title = `Select ${skin.name}`;

      const swatch = document.createElement('span');
      swatch.className = 'skin-swatch';
      swatch.style.background = skin.color;
      swatch.style.boxShadow = `0 0 10px ${skin.color}`;

      const nameEl = document.createElement('span');
      nameEl.className = 'skin-name';
      nameEl.textContent = skin.name;

      btn.append(swatch, nameEl);
      btn.addEventListener('click', () => this.cb.onEquipSkin(skin.id));
      this.settingsSkins.appendChild(btn);
    }
  }

  private renderArmorPips(el: HTMLElement, helmetHp: number, shieldHp: number): void {
    let html = '';
    for (let i = 0; i < helmetHp; i++) html += '<span class="pip helmet" title="Helmet"></span>';
    for (let i = 0; i < shieldHp; i++) html += '<span class="pip shield" title="Energy Shield"></span>';
    if (el.innerHTML !== html) el.innerHTML = html;
  }

  updateHud(params: {
    mode: GameMode;
    p1: FighterState;
    p2: FighterState;
    enemies?: FighterState[];
    wave: number;
    duelRound: number;
    duelP1Wins: number;
    duelP2Wins: number;
    dodgeStreak: number;
    score: number;
    coins: number;
    ammo: Record<WeaponType, number>;
    laserShotsLeft: number;
    minigunTimer?: number;
    enemyFreezeTimer?: number;
    audioEnabled: boolean;
    supportsRewardedAds: boolean;
  }): void {
    const {
      mode,
      p1,
      p2,
      enemies,
      wave,
      duelRound,
      duelP1Wins,
      duelP2Wins,
      dodgeStreak,
      score,
      coins,
      ammo,
      laserShotsLeft,
      minigunTimer = 0,
      enemyFreezeTimer = 0,
      audioEnabled,
      supportsRewardedAds,
    } = params;

    const enemyList = enemies && enemies.length > 0 ? enemies : [p2];
    const totalBots = enemyList.length;
    let aliveBots = 0;
    let squadHp = 0;
    let squadMaxHp = 0;
    let hasBoss = false;
    let squadHelmets = 0;
    let squadShields = 0;
    for (const e of enemyList) {
      if (e.alive) {
        aliveBots++;
        squadHelmets += e.helmetHp;
        squadShields += e.shieldHp;
      }
      if (e.isBoss) hasBoss = true;
      squadHp += Math.max(0, e.hp);
      squadMaxHp += e.maxHp;
    }

    const miniDeci = Math.ceil(minigunTimer * 10);
    const freezeDeci = Math.ceil(enemyFreezeTimer * 10);
    const reloadDeci = Math.ceil(p1.reloadTimer * 10);
    const key = `${mode}|${Math.ceil(p1.hp)}|${Math.ceil(squadHp)}|${aliveBots}/${totalBots}|${Math.round(
      p1.stamina * 40
    )}|${p1.helmetHp}|${p1.shieldHp}|${squadHelmets}|${squadShields}|${p1.dodgeDisabledTimer > 0}|${wave}|${duelRound}|${duelP1Wins}-${duelP2Wins}|${dodgeStreak}|${score}|${coins}|${
      p1.selectedWeapon
    }|${p1.magAmmo}/${p1.magCapacity}|${p1.rifleMag}/${p1.rifleReserve}|${p1.grenadeCount}|${reloadDeci}|${ammo.triple}|${ammo.heavy}|${ammo.emp}|${laserShotsLeft}|${miniDeci}|${freezeDeci}|${audioEnabled}|${supportsRewardedAds}`;
    if (key === this.lastHudKey) return;
    this.lastHudKey = key;

    this.p1NameEl.textContent = p1.name;
    this.p2NameEl.textContent =
      mode === 'endless' && totalBots > 1
        ? hasBoss
          ? `BOSS (${aliveBots}/${totalBots})`
          : `SQUAD (${aliveBots}/${totalBots})`
        : p2.name;
    this.p1HpText.textContent = String(Math.max(0, Math.ceil(p1.hp)));
    this.p2HpText.textContent = String(Math.max(0, Math.ceil(squadHp)));
    this.renderArmorPips(this.p1ArmorEl, p1.helmetHp, p1.shieldHp);
    this.renderArmorPips(this.p2ArmorEl, Math.min(4, squadHelmets), Math.min(4, squadShields));

    this.p1HpFill.style.width = `${Math.max(0, (p1.hp / p1.maxHp) * 100)}%`;
    this.p2HpFill.style.width = `${Math.max(0, (squadHp / Math.max(1, squadMaxHp)) * 100)}%`;

    const staminaFrac = Math.max(0, Math.min(1, p1.stamina));
    const p1Off = STAMINA_RING_CIRCUMFERENCE * (1 - staminaFrac);
    this.p1StaminaRing.style.strokeDashoffset = p1Off.toFixed(1);
    this.desktopStaminaFill.style.width = `${(staminaFrac * 100).toFixed(0)}%`;
    const isLow = p1.stamina < 0.15 || p1.dodgeDisabledTimer > 0;
    this.btnDodgeP1.classList.toggle('low', isLow);
    this.desktopStaminaFill.classList.toggle('low', isLow);

    this.icoAudioOn.classList.toggle('hidden', !audioEnabled);
    this.icoAudioOff.classList.toggle('hidden', audioEnabled);
    this.pauseAudioBtn.textContent = audioEnabled ? 'SOUND: ON' : 'SOUND: OFF';
    this.menuAudioBtn.textContent = audioEnabled ? 'SOUND: ON' : 'SOUND: OFF';

    if (minigunTimer > 0.05 && enemyFreezeTimer > 0.05) {
      this.buffChip.classList.remove('hidden', 'freeze');
      this.buffLabel.textContent = `MINIGUN ${minigunTimer.toFixed(1)}s • EMP ${enemyFreezeTimer.toFixed(1)}s`;
    } else if (minigunTimer > 0.05) {
      this.buffChip.classList.remove('hidden', 'freeze');
      this.buffLabel.textContent = `MINIGUN ${minigunTimer.toFixed(1)}s`;
    } else if (enemyFreezeTimer > 0.05) {
      this.buffChip.classList.remove('hidden');
      this.buffChip.classList.add('freeze');
      this.buffLabel.textContent = `EMP FREEZE ${enemyFreezeTimer.toFixed(1)}s`;
    } else {
      this.buffChip.classList.add('hidden');
    }

    // Dodge & Clash Streak gauge
    const streak = Math.max(0, Math.round(dodgeStreak));
    const fillPct = Math.min(100, (streak / 5) * 100);
    this.streakBarFill.style.width = `${fillPct.toFixed(0)}%`;
    this.streakBadge.textContent = streak > 0 ? `STREAK x${streak}` : 'READY';

    if (mode === 'duel') {
      this.waveBadge.textContent = `DUEL R${duelRound} (${duelP1Wins}-${duelP2Wins})`;
      this.waveBadge.classList.toggle('boss', duelRound === 3);
      this.scoreBadge.textContent = `${score} PTS`;
    } else {
      const isBoss = wave % 5 === 0;
      this.waveBadge.textContent = isBoss ? `BOSS • 1v${totalBots}` : `1v${totalBots} • W${wave}`;
      this.waveBadge.classList.toggle('boss', isBoss);
      this.scoreBadge.textContent = `${score} PTS`;
    }

    this.btnLaserAd.classList.toggle('hidden', !supportsRewardedAds);
    this.desktopLaserChip.classList.toggle('hidden', !supportsRewardedAds);
    if (supportsRewardedAds) {
      this.btnLaserAd.classList.toggle('charged', laserShotsLeft > 0);
      this.laserLabel.textContent = laserShotsLeft > 0 ? `x${laserShotsLeft}` : 'LASER';
      this.laserBadge.textContent = laserShotsLeft > 0 ? 'ON' : 'AD';
      this.desktopLaserChip.classList.toggle('charged', laserShotsLeft > 0);
      this.desktopLaserText.textContent = laserShotsLeft > 0 ? `LASER x${laserShotsLeft}` : '[L] LASER AD';
    }

    for (const id of WEAPON_ORDER) {
      const slot = this.weaponSlots.get(id);
      if (!slot) continue;
      const isSelected = p1.selectedWeapon === id;
      const isRifle = id === 'rifle';
      const isPistol = id === 'neon';
      const isKnife = id === 'knife';
      const isGrenade = id === 'grenade';
      const isEmpty = (isRifle && p1.rifleMag <= 0 && p1.rifleReserve <= 0) || (isGrenade && p1.grenadeCount <= 0);
      const isReloadingThis = isSelected && minigunTimer <= 0 && p1.reloadTimer > 0 && (isRifle || isPistol);
      const isLowThis =
        minigunTimer <= 0 &&
        !isReloadingThis &&
        ((isPistol && p1.magAmmo <= 3) || (isRifle && p1.rifleMag > 0 && p1.rifleMag <= 6));

      slot.classList.toggle('selected', isSelected);
      slot.classList.toggle('empty', isEmpty);
      slot.classList.toggle('reloading', isReloadingThis);
      slot.classList.toggle('low-ammo', isLowThis);

      const ammoEl = slot.querySelector('.weapon-ammo');
      if (ammoEl) {
        if (isRifle) {
          ammoEl.textContent = isReloadingThis ? 'RLD...' : `${p1.rifleMag}/${p1.rifleReserve}`;
        } else if (isPistol) {
          ammoEl.textContent = minigunTimer > 0 ? '∞ AUTO' : isReloadingThis ? 'RLD...' : `${p1.magAmmo}/∞`;
        } else if (isKnife) {
          ammoEl.textContent = 'MELEE';
        } else if (isGrenade) {
          ammoEl.textContent = `x${p1.grenadeCount}`;
        } else {
          ammoEl.textContent = `x${ammo[id]}`;
        }
      }
    }
  }

  showGameOver(params: {
    mode: GameMode;
    duelWon?: boolean;
    duelScoreText?: string;
    score: number;
    bestScore: number;
    wave: number;
    dodges: number;
    clashes: number;
    canRevive: boolean;
  }): void {
    const {
      mode,
      duelWon,
      duelScoreText,
      score,
      bestScore,
      wave,
      dodges,
      clashes,
      canRevive,
    } = params;

    if (mode === 'duel') {
      this.gameoverKicker.textContent = duelWon ? 'ARENA VICTORY' : 'ARENA DEFEAT';
      this.gameoverKicker.classList.toggle('danger', !duelWon);
      this.gameoverTitle.textContent = duelWon ? 'CHAMPION' : 'ELIMINATED';
      this.gameoverTitle.className = `panel-title ${duelWon ? 'neon-green' : 'neon-pink'}`;
      this.gameoverStats.innerHTML = `
        <div class="stat-box"><span class="stat-label">ROUNDS</span><span class="stat-value neon-cyan">${duelScoreText ?? '0-0'}</span></div>
        <div class="stat-box"><span class="stat-label">DODGES</span><span class="stat-value neon-green">${dodges}</span></div>
        <div class="stat-box"><span class="stat-label">SCORE</span><span class="stat-value neon-gold">${score}</span></div>
      `;
    } else {
      this.gameoverKicker.textContent = 'SYSTEM BREACHED';
      this.gameoverKicker.classList.add('danger');
      this.gameoverTitle.textContent = 'GAME OVER';
      this.gameoverTitle.className = 'panel-title neon-pink';
      this.gameoverStats.innerHTML = `
        <div class="stat-box"><span class="stat-label">SCORE</span><span class="stat-value">${score}</span></div>
        <div class="stat-box"><span class="stat-label">WAVE</span><span class="stat-value neon-cyan">${wave}</span></div>
        <div class="stat-box"><span class="stat-label">BEST</span><span class="stat-value neon-gold">${bestScore}</span></div>
      `;
      if (clashes > 0) {
        this.gameoverKicker.textContent = `CLASHES: ${clashes} • DODGES: ${dodges}`;
      }
    }

    this.btnReviveAd.classList.toggle('hidden', !canRevive);
    this.gameoverEl.classList.remove('hidden');
  }

  dispose(): void {
    for (const fn of this.cleanups) fn();
    this.cleanups = [];
  }
}
