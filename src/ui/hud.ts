import type { AimStyle, Difficulty, FighterState, GameMode, SaveData, WeaponType } from '../game/types';
import { SKINS, WEAPON_ORDER, WEAPONS } from '../game/weapons';

export interface HudCallbacks {
  onStartEndless(): void;
  onStartLocal2P(): void;
  onResume(): void;
  onPauseClick(): void;
  onRestart(): void;
  onReturnMenu(): void;
  onToggleAudio(): void;
  onSelectWeapon(weapon: WeaponType): void;
  onBuyWeaponPack(weapon: WeaponType): void;
  onBuyOrEquipSkin(skinId: string): void;
  onChangeAimStyle(style: AimStyle): void;
  onChangeDifficulty(difficulty: Difficulty): void;
  onRequestLaserAd(): void;
  onRequestReviveAd(): void;
  onRequestDoubleCoinsAd(): void;
}

const STAMINA_RING_CIRCUMFERENCE = 2 * Math.PI * 44; // ~276.46

const WEAPON_SVGS: Record<WeaponType, string> = {
  neon: `<svg viewBox="0 0 28 14" class="weapon-ico" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="4" y="4" width="14" height="5" rx="2" fill="currentColor" stroke="none"/><path d="M18 4 C23 4 26 6.5 26 6.5 C26 6.5 23 9 18 9 Z" fill="currentColor" stroke="none"/></svg>`,
  triple: `<svg viewBox="0 0 28 14" class="weapon-ico" fill="currentColor"><circle cx="21" cy="3" r="2.2"/><circle cx="24" cy="7" r="2.2"/><circle cx="21" cy="11" r="2.2"/><line x1="4" y1="7" x2="17" y2="7" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`,
  heavy: `<svg viewBox="0 0 28 14" class="weapon-ico" fill="currentColor"><rect x="2" y="3" width="15" height="8" rx="1.5"/><polygon points="17,3 27,7 17,11"/></svg>`,
  emp: `<svg viewBox="0 0 28 14" class="weapon-ico" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="2,7 10,7 13,2.5 16,11.5 19,7 26,7"/></svg>`,
};

export class HudController {
  private cb: HudCallbacks;

  private hudEl = document.getElementById('hud')!;
  private menuEl = document.getElementById('menu-overlay')!;
  private arsenalEl = document.getElementById('arsenal-overlay')!;
  private pauseEl = document.getElementById('pause-overlay')!;
  private gameoverEl = document.getElementById('gameover-overlay')!;

  private p1NameEl = document.getElementById('p1-name')!;
  private p2NameEl = document.getElementById('p2-name')!;
  private p1ArmorEl = document.getElementById('p1-armor')!;
  private p2ArmorEl = document.getElementById('p2-armor')!;
  private p1HpText = document.getElementById('p1-hp-text')!;
  private p2HpText = document.getElementById('p2-hp-text')!;
  private p1HpFill = document.getElementById('p1-hp-fill') as HTMLElement;
  private p2HpFill = document.getElementById('p2-hp-fill') as HTMLElement;
  private p1StaminaRing = document.getElementById('p1-stamina-ring') as unknown as SVGCircleElement;
  private p2StaminaRing = document.getElementById('p2-stamina-ring') as unknown as SVGCircleElement;
  private btnDodgeP1 = document.getElementById('btn-dodge-p1')!;
  private btnDodgeP2 = document.getElementById('btn-dodge-p2')!;

  private waveBadge = document.getElementById('wave-badge')!;
  private windBadge = document.getElementById('wind-badge')!;
  private windBarFill = document.getElementById('wind-bar-fill') as HTMLElement;
  private scoreBadge = document.getElementById('score-badge')!;
  private hudCoins = document.getElementById('hud-coins')!;
  private weaponBar = document.getElementById('weapon-bar')!;
  private dodgeZoneP2 = document.getElementById('dodge-zone-p2')!;

  private btnAudio = document.getElementById('btn-audio')!;
  private icoAudioOn = document.getElementById('ico-audio-on')!;
  private icoAudioOff = document.getElementById('ico-audio-off')!;
  private btnLaserAd = document.getElementById('btn-laser-ad')!;
  private laserLabel = document.getElementById('laser-label')!;
  private laserBadge = document.getElementById('laser-badge')!;
  private btnReviveAd = document.getElementById('btn-revive-ad')!;
  private btnDoubleCoinsAd = document.getElementById('btn-double-coins-ad')!;

  private menuBestScore = document.getElementById('menu-best-score')!;
  private menuBestWave = document.getElementById('menu-best-wave')!;
  private menuCoins = document.getElementById('menu-coins')!;
  private arsenalCoins = document.getElementById('arsenal-coins')!;
  private arsenalWeapons = document.getElementById('arsenal-weapons')!;
  private arsenalSkins = document.getElementById('arsenal-skins')!;

  private gameoverKicker = document.getElementById('gameover-kicker')!;
  private gameoverTitle = document.getElementById('gameover-title')!;
  private gameoverStats = document.getElementById('gameover-stats')!;

  private aimSlingshotBtns = [
    document.getElementById('btn-aim-slingshot'),
    document.getElementById('btn-pause-aim-slingshot'),
  ];
  private aimDirectBtns = [
    document.getElementById('btn-aim-direct'),
    document.getElementById('btn-pause-aim-direct'),
  ];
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

  private buildWeaponBar(): void {
    this.weaponBar.innerHTML = '';
    WEAPON_ORDER.forEach((id) => {
      const w = WEAPONS[id];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'weapon-slot';
      btn.style.color = w.color;
      btn.innerHTML = `
        ${WEAPON_SVGS[id]}
        <span class="weapon-name">${w.shortName}</span>
        <span class="weapon-ammo">${id === 'neon' ? 'INF' : 'x0'}</span>
      `;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.cb.onSelectWeapon(id);
      });
      this.weaponSlots.set(id, btn);
      this.weaponBar.appendChild(btn);
    });
  }

  private bindButtons(): void {
    document.getElementById('btn-play-endless')?.addEventListener('click', () => this.cb.onStartEndless());
    document.getElementById('btn-play-local')?.addEventListener('click', () => this.cb.onStartLocal2P());
    document.getElementById('btn-open-arsenal')?.addEventListener('click', () => {
      this.menuEl.classList.add('hidden');
      this.arsenalEl.classList.remove('hidden');
      if (this.lastSaveSnapshot) this.syncMenuStats(this.lastSaveSnapshot);
    });
    document.getElementById('btn-close-arsenal')?.addEventListener('click', () => {
      this.arsenalEl.classList.add('hidden');
      this.menuEl.classList.remove('hidden');
    });

    document.getElementById('btn-pause')?.addEventListener('click', () => this.cb.onPauseClick());
    document.getElementById('btn-resume')?.addEventListener('click', () => this.cb.onResume());
    document.getElementById('btn-restart-pause')?.addEventListener('click', () => this.cb.onRestart());
    document.getElementById('btn-menu-pause')?.addEventListener('click', () => this.cb.onReturnMenu());
    document.getElementById('btn-play-again')?.addEventListener('click', () => this.cb.onRestart());
    document.getElementById('btn-menu-gameover')?.addEventListener('click', () => this.cb.onReturnMenu());

    this.btnAudio.addEventListener('click', () => this.cb.onToggleAudio());
    this.btnLaserAd.addEventListener('click', () => this.cb.onRequestLaserAd());
    this.btnReviveAd.addEventListener('click', () => this.cb.onRequestReviveAd());
    this.btnDoubleCoinsAd.addEventListener('click', () => this.cb.onRequestDoubleCoinsAd());

    for (const btn of this.aimSlingshotBtns) {
      btn?.addEventListener('click', () => this.cb.onChangeAimStyle('slingshot'));
    }
    for (const btn of this.aimDirectBtns) {
      btn?.addEventListener('click', () => this.cb.onChangeAimStyle('direct'));
    }
    for (const diff of ['easy', 'medium', 'hard'] as Difficulty[]) {
      for (const btn of this.difficultyBtns[diff]) {
        btn?.addEventListener('click', () => this.cb.onChangeDifficulty(diff));
      }
    }
  }

  syncAimStyle(style: AimStyle): void {
    for (const btn of this.aimSlingshotBtns) {
      btn?.classList.toggle('active', style === 'slingshot');
    }
    for (const btn of this.aimDirectBtns) {
      btn?.classList.toggle('active', style === 'direct');
    }
  }

  syncDifficulty(difficulty: Difficulty): void {
    for (const diff of ['easy', 'medium', 'hard'] as Difficulty[]) {
      for (const btn of this.difficultyBtns[diff]) {
        btn?.classList.toggle('active', diff === difficulty);
      }
    }
  }

  showMenu(save: SaveData): void {
    this.syncMenuStats(save);
    this.menuEl.classList.remove('hidden');
    this.arsenalEl.classList.add('hidden');
    this.hudEl.classList.add('hidden');
    this.pauseEl.classList.add('hidden');
    this.gameoverEl.classList.add('hidden');
  }

  showPlaying(mode: GameMode): void {
    this.menuEl.classList.add('hidden');
    this.arsenalEl.classList.add('hidden');
    this.pauseEl.classList.add('hidden');
    this.gameoverEl.classList.add('hidden');
    this.hudEl.classList.remove('hidden');
    this.weaponBar.classList.toggle('hidden', mode === 'local2p');
    this.dodgeZoneP2.classList.toggle('hidden', mode !== 'local2p');
    this.btnLaserAd.classList.toggle('hidden', mode === 'local2p');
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
    this.menuCoins.textContent = String(save.coins);
    this.arsenalCoins.textContent = String(save.coins);
    this.hudCoins.textContent = String(save.coins);

    this.arsenalWeapons.innerHTML = '';
    for (const id of WEAPON_ORDER) {
      if (id === 'neon') continue;
      const w = WEAPONS[id];
      const owned = save.ammo[id];

      const card = document.createElement('div');
      card.className = 'arsenal-card';

      const info = document.createElement('div');
      info.className = 'arsenal-info';
      const title = document.createElement('div');
      title.className = 'arsenal-name';
      title.style.color = w.color;
      title.textContent = `${w.name} • x${owned}`;
      const desc = document.createElement('div');
      desc.className = 'arsenal-desc';
      desc.textContent = w.description;
      info.append(title, desc);

      const buyBtn = document.createElement('button');
      buyBtn.type = 'button';
      buyBtn.className = 'buy-btn';
      buyBtn.disabled = save.coins < w.cost;
      buyBtn.textContent = `+${w.packAmount} (${w.cost} CR)`;
      buyBtn.addEventListener('click', () => this.cb.onBuyWeaponPack(id));

      card.append(info, buyBtn);
      this.arsenalWeapons.appendChild(card);
    }

    this.arsenalSkins.innerHTML = '';
    for (const skin of SKINS) {
      const unlocked = save.unlockedSkins.includes(skin.id);
      const equipped = save.equippedSkin === skin.id;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `skin-chip${equipped ? ' equipped' : ''}`;

      const swatch = document.createElement('span');
      swatch.className = 'skin-swatch';
      swatch.style.background = skin.color;
      swatch.style.boxShadow = `0 0 10px ${skin.color}`;

      const label = document.createElement('span');
      label.textContent = equipped ? 'ACTIVE' : unlocked ? skin.name : `${skin.cost} CR`;

      btn.append(swatch, label);
      btn.addEventListener('click', () => this.cb.onBuyOrEquipSkin(skin.id));
      this.arsenalSkins.appendChild(btn);
    }
  }

  private renderArmorPips(el: HTMLElement, f: FighterState): void {
    let html = '';
    for (let i = 0; i < f.helmetHp; i++) html += '<span class="pip helmet" title="Helmet"></span>';
    for (let i = 0; i < f.shieldHp; i++) html += '<span class="pip shield" title="Shield"></span>';
    if (el.innerHTML !== html) el.innerHTML = html;
  }

  updateHud(params: {
    mode: GameMode;
    p1: FighterState;
    p2: FighterState;
    enemies?: FighterState[];
    wave: number;
    windAccel: number;
    score: number;
    coins: number;
    ammo: Record<WeaponType, number>;
    laserShotsLeft: number;
    audioEnabled: boolean;
  }): void {
    const { mode, p1, p2, enemies, wave, windAccel, score, coins, ammo, laserShotsLeft, audioEnabled } = params;

    const enemyList = mode === 'endless' && enemies && enemies.length > 0 ? enemies : [p2];
    const totalBots = enemyList.length;
    let aliveBots = 0;
    let squadHp = 0;
    let squadMaxHp = 0;
    let hasBoss = false;
    for (const e of enemyList) {
      if (e.alive) aliveBots++;
      if (e.isBoss) hasBoss = true;
      squadHp += Math.max(0, e.hp);
      squadMaxHp += e.maxHp;
    }

    // Fast dirty-check: skip DOM writes completely when HUD state has not changed
    const key = `${mode}|${Math.ceil(p1.hp)}|${Math.ceil(squadHp)}|${aliveBots}/${totalBots}|${Math.round(
      p1.stamina * 40
    )}|${Math.round(p2.stamina * 40)}|${p1.helmetHp}|${p1.shieldHp}|${p2.helmetHp}|${p2.shieldHp}|${
      p1.dodgeDisabledTimer > 0
    }|${p2.dodgeDisabledTimer > 0}|${wave}|${Math.round(windAccel)}|${score}|${coins}|${p1.selectedWeapon}|${
      ammo.triple
    }|${ammo.heavy}|${ammo.emp}|${laserShotsLeft}|${audioEnabled}`;
    if (key === this.lastHudKey) return;
    this.lastHudKey = key;

    this.p1NameEl.textContent = p1.name;
    this.p2NameEl.textContent =
      mode === 'endless' && totalBots > 1
        ? hasBoss
          ? `BOSS SQUAD (${aliveBots}/${totalBots})`
          : `BOTS (${aliveBots}/${totalBots})`
        : p2.name;
    this.p1HpText.textContent = String(Math.max(0, Math.ceil(p1.hp)));
    this.p2HpText.textContent = String(Math.max(0, Math.ceil(squadHp)));
    this.renderArmorPips(this.p1ArmorEl, p1);
    this.renderArmorPips(this.p2ArmorEl, p2);

    this.p1HpFill.style.width = `${Math.max(0, (p1.hp / p1.maxHp) * 100)}%`;
    this.p2HpFill.style.width = `${Math.max(0, (squadHp / Math.max(1, squadMaxHp)) * 100)}%`;

    // Live radial stamina rings right on the Matrix Dodge thumb pads!
    const p1Off = STAMINA_RING_CIRCUMFERENCE * (1 - Math.max(0, Math.min(1, p1.stamina)));
    const p2Off = STAMINA_RING_CIRCUMFERENCE * (1 - Math.max(0, Math.min(1, p2.stamina)));
    this.p1StaminaRing.style.strokeDashoffset = p1Off.toFixed(1);
    this.p2StaminaRing.style.strokeDashoffset = p2Off.toFixed(1);
    this.btnDodgeP1.classList.toggle('low', p1.stamina < 0.15 || p1.dodgeDisabledTimer > 0);
    this.btnDodgeP2.classList.toggle('low', p2.stamina < 0.15 || p2.dodgeDisabledTimer > 0);

    this.icoAudioOn.classList.toggle('hidden', !audioEnabled);
    this.icoAudioOff.classList.toggle('hidden', audioEnabled);
    this.hudCoins.textContent = String(coins);

    // Dodge & Clash Streak gauge (0..5+)
    const streak = Math.max(0, Math.round(windAccel));
    const fillPct = Math.min(100, (streak / 5) * 100);
    this.windBarFill.style.left = '0%';
    this.windBarFill.style.width = `${fillPct.toFixed(0)}%`;
    this.windBadge.textContent = streak > 0 ? `DODGE x${streak}` : 'READY';

    if (mode === 'local2p') {
      this.waveBadge.textContent = '1v1 DUEL';
      this.waveBadge.classList.remove('boss');
      this.scoreBadge.textContent = 'LEFT vs RIGHT';
    } else {
      const isBoss = wave % 5 === 0;
      this.waveBadge.textContent = isBoss ? `BOSS • 1v${totalBots}` : `1v${totalBots} • W${wave}`;
      this.waveBadge.classList.toggle('boss', isBoss);
      this.scoreBadge.textContent = `${score} PTS`;

      this.btnLaserAd.classList.toggle('charged', laserShotsLeft > 0);
      this.laserLabel.textContent = laserShotsLeft > 0 ? `x${laserShotsLeft}` : 'LASER';
      this.laserBadge.textContent = laserShotsLeft > 0 ? 'ON' : 'AD';

      for (const id of WEAPON_ORDER) {
        const slot = this.weaponSlots.get(id);
        if (!slot) continue;
        const count = ammo[id];
        const isEmpty = id !== 'neon' && count <= 0;
        slot.classList.toggle('selected', p1.selectedWeapon === id);
        slot.classList.toggle('empty', isEmpty);
        const ammoEl = slot.querySelector('.weapon-ammo');
        if (ammoEl) {
          ammoEl.textContent = id === 'neon' ? 'INF' : `x${count}`;
        }
      }
    }
  }

  showGameOver(params: {
    mode: GameMode;
    winnerText?: string;
    score: number;
    wave: number;
    sessionCoins: number;
    dodges: number;
    clashes: number;
    canRevive: boolean;
    canDoubleCoins: boolean;
  }): void {
    const { mode, winnerText, score, wave, sessionCoins, dodges, clashes, canRevive, canDoubleCoins } = params;

    if (mode === 'local2p') {
      this.gameoverKicker.textContent = 'DUEL COMPLETE';
      this.gameoverKicker.classList.remove('danger');
      this.gameoverTitle.textContent = winnerText ?? 'DUEL OVER';
      this.gameoverTitle.className = `panel-title ${winnerText?.includes('1') ? 'neon-green' : 'neon-pink'}`;
      this.gameoverStats.innerHTML = `
        <div class="stat-box"><span class="stat-label">MODE</span><span class="stat-value">1v1</span></div>
        <div class="stat-box"><span class="stat-label">DODGES</span><span class="stat-value neon-green">${dodges}</span></div>
        <div class="stat-box"><span class="stat-label">CLASHES</span><span class="stat-value neon-cyan">${clashes}</span></div>
      `;
      this.btnReviveAd.classList.add('hidden');
      this.btnDoubleCoinsAd.classList.add('hidden');
    } else {
      this.gameoverKicker.textContent = 'SYSTEM BREACHED';
      this.gameoverKicker.classList.add('danger');
      this.gameoverTitle.textContent = 'GAME OVER';
      this.gameoverTitle.className = 'panel-title neon-pink';
      this.gameoverStats.innerHTML = `
        <div class="stat-box"><span class="stat-label">SCORE</span><span class="stat-value">${score}</span></div>
        <div class="stat-box"><span class="stat-label">WAVE</span><span class="stat-value neon-cyan">${wave}</span></div>
        <div class="stat-box"><span class="stat-label">CREDITS</span><span class="stat-value neon-gold">+${sessionCoins}</span></div>
      `;
      this.btnReviveAd.classList.toggle('hidden', !canRevive);
      this.btnDoubleCoinsAd.classList.toggle('hidden', !canDoubleCoins || sessionCoins <= 0);
    }

    this.gameoverEl.classList.remove('hidden');
  }
}
