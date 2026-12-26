import Phaser from 'phaser';
import type { RegionId, RoomId } from '../../core/types/common.js';
import type { AiObservation, DialogueNotice } from '../../core/types/snapshot.js';
import { ROOM_DATA } from '../../core/world/worldData.js';
import { UI_ICON_FRAMES } from '../assets/assetManifest.js';
import type { AudioManager } from '../audio/AudioManager.js';
import { ControlsModal } from '../ui/ControlsModal.js';
import { PauseModal } from '../ui/PauseModal.js';
import { SettingsModal } from '../ui/SettingsModal.js';
import { TelemetryPanel } from '../ui/TelemetryPanel.js';
import { drawGothicPanel, FONT_FAMILY, UI_COLORS } from '../ui/uiTheme.js';
import { WorldMapModal } from '../ui/WorldMapModal.js';
import type { DebugTelemetry } from '../utils/debugBridge.js';
import { REGISTRY_KEYS, SCENE_KEYS } from './sceneKeys.js';

export interface GameSceneHudController {
  isPaused(): boolean;
  setPaused(paused: boolean): void;
  manualSave(): boolean;
  returnToTitle(): void;
  getObservation(): AiObservation;
  getTelemetry(): DebugTelemetry;
  getSeed(): number;
}

const REGION_DISPLAY: Readonly<Record<RegionId, string>> = {
  forgotten_village: 'Forgotten Village',
  ashen_chapel: 'Ashen Chapel',
  crimson_cathedral: 'Crimson Cathedral',
  silent_catacombs: 'Silent Catacombs',
  ashen_castle: 'Ashen Castle',
};

export class HudScene extends Phaser.Scene {
  private controller!: GameSceneHudController;
  private audio!: AudioManager;

  // Player HUD
  private hpFill!: Phaser.GameObjects.Graphics;
  private stamFill!: Phaser.GameObjects.Graphics;
  private hpText!: Phaser.GameObjects.Text;
  private flaskText!: Phaser.GameObjects.Text;
  private dashBadge!: Phaser.GameObjects.Container;
  private dashCooldownText!: Phaser.GameObjects.Text;
  private leapBadge!: Phaser.GameObjects.Container;

  // Minimap & Location
  private minimapGfx!: Phaser.GameObjects.Graphics;
  private roomLabelText!: Phaser.GameObjects.Text;

  // Boss Bar
  private bossBarContainer!: Phaser.GameObjects.Container;
  private bossNameText!: Phaser.GameObjects.Text;
  private bossPhaseText!: Phaser.GameObjects.Text;
  private bossHpFill!: Phaser.GameObjects.Graphics;

  // Room Banner & Dialogue Notice
  private roomBannerContainer!: Phaser.GameObjects.Container;
  private roomBannerTitle!: Phaser.GameObjects.Text;
  private roomBannerSub!: Phaser.GameObjects.Text;
  private roomBannerTimer = 0;

  private noticeContainer!: Phaser.GameObjects.Container;
  private noticeGfx!: Phaser.GameObjects.Graphics;
  private noticeTitle!: Phaser.GameObjects.Text;
  private noticeBody!: Phaser.GameObjects.Text;
  private noticeTimer = 0;

  // Modals & Telemetry
  private pauseModal!: PauseModal;
  private worldMapModal!: WorldMapModal;
  private settingsModal!: SettingsModal;
  private controlsModal!: ControlsModal;
  private telemetryPanel!: TelemetryPanel;

  private mapOpenedDirectly = false;

  constructor() {
    super({ key: SCENE_KEYS.HUD });
  }

  init(data: { controller: GameSceneHudController }): void {
    this.controller = data.controller;
  }

  create(): void {
    this.audio = this.game.registry.get(REGISTRY_KEYS.AUDIO_MANAGER) as AudioManager;
    this.buildPlayerHud();
    this.buildMinimap();
    this.buildBossBar();
    this.buildBannersAndNotices();
    this.buildModals();
    this.bindHotkeys();
  }

  private buildPlayerHud(): void {
    const frame = this.add.graphics().setDepth(10);
    frame.fillStyle(0x0c0910, 0.82);
    frame.fillRect(12, 12, 266, 94);
    frame.lineStyle(2, UI_COLORS.borderGold, 0.85);
    frame.strokeRect(12, 12, 266, 94);

    // HP Icon & Bar
    this.add.image(28, 30, 'ui_icons', UI_ICON_FRAMES.heart).setDepth(11);
    const hpBg = this.add.graphics().setDepth(11);
    hpBg.fillStyle(UI_COLORS.hpBack, 1);
    hpBg.fillRect(46, 22, 174, 15);
    hpBg.lineStyle(1, UI_COLORS.borderAsh, 1);
    hpBg.strokeRect(46, 22, 174, 15);

    this.hpFill = this.add.graphics().setDepth(12);
    this.hpText = this.add
      .text(226, 30, '120/120', {
        fontFamily: FONT_FAMILY,
        fontSize: '11px',
        fontStyle: 'bold',
        color: UI_COLORS.textLight,
      })
      .setOrigin(0, 0.5)
      .setDepth(12);

    // Stamina Icon & Bar
    this.add.image(28, 54, 'ui_icons', UI_ICON_FRAMES.stamina).setDepth(11);
    const stamBg = this.add.graphics().setDepth(11);
    stamBg.fillStyle(UI_COLORS.staminaBack, 1);
    stamBg.fillRect(46, 48, 174, 12);
    stamBg.lineStyle(1, UI_COLORS.borderAsh, 1);
    stamBg.strokeRect(46, 48, 174, 12);
    this.stamFill = this.add.graphics().setDepth(12);

    // Heal Flask
    this.add.image(28, 84, 'ui_icons', UI_ICON_FRAMES.flask).setDepth(11);
    this.flaskText = this.add
      .text(44, 84, 'x3', {
        fontFamily: FONT_FAMILY,
        fontSize: '14px',
        fontStyle: 'bold',
        color: UI_COLORS.textEmerald,
      })
      .setOrigin(0, 0.5)
      .setDepth(12);

    // Shadow Dash Badge
    this.dashBadge = this.add.container(108, 84).setDepth(12);
    const dashIcon = this.add.image(0, 0, 'ui_icons', UI_ICON_FRAMES.shadowDash);
    const dashLabel = this.add
      .text(14, -5, 'DASH', {
        fontFamily: FONT_FAMILY,
        fontSize: '10px',
        color: UI_COLORS.textShadow,
      })
      .setOrigin(0, 0.5);
    this.dashCooldownText = this.add
      .text(14, 7, 'READY', {
        fontFamily: FONT_FAMILY,
        fontSize: '9px',
        color: UI_COLORS.textLight,
      })
      .setOrigin(0, 0.5);
    this.dashBadge.add([dashIcon, dashLabel, this.dashCooldownText]);
    this.dashBadge.setVisible(false);

    // Ashen Leap Badge
    this.leapBadge = this.add.container(190, 84).setDepth(12);
    const leapIcon = this.add.image(0, 0, 'ui_icons', UI_ICON_FRAMES.ashenLeap);
    const leapLabel = this.add
      .text(14, 0, 'LEAP', {
        fontFamily: FONT_FAMILY,
        fontSize: '10px',
        color: UI_COLORS.textGold,
      })
      .setOrigin(0, 0.5);
    this.leapBadge.add([leapIcon, leapLabel]);
    this.leapBadge.setVisible(false);
  }

  private buildMinimap(): void {
    const bg = this.add.graphics().setDepth(10);
    bg.fillStyle(0x0c0910, 0.84);
    bg.fillRect(772, 12, 176, 118);
    bg.lineStyle(2, UI_COLORS.borderGold, 0.85);
    bg.strokeRect(772, 12, 176, 118);

    this.minimapGfx = this.add.graphics().setDepth(11);
    this.roomLabelText = this.add
      .text(860, 114, '', {
        fontFamily: FONT_FAMILY,
        fontSize: '10px',
        color: UI_COLORS.textGold,
        align: 'center',
      })
      .setOrigin(0.5)
      .setDepth(12);

    const mapHint = this.add
      .text(942, 22, '[M]', {
        fontFamily: FONT_FAMILY,
        fontSize: '10px',
        color: UI_COLORS.textMuted,
      })
      .setOrigin(1, 0.5)
      .setDepth(12)
      .setInteractive({ useHandCursor: true });
    mapHint.on('pointerdown', () => this.toggleWorldMap());
  }

  private buildBossBar(): void {
    this.bossBarContainer = this.add.container(480, 492).setDepth(15).setVisible(false);
    const bg = this.add.graphics();
    bg.fillStyle(0x0d080f, 0.9);
    bg.fillRect(-260, -24, 520, 44);
    bg.lineStyle(2, UI_COLORS.borderCrimson, 0.95);
    bg.strokeRect(-260, -24, 520, 44);

    this.bossNameText = this.add
      .text(-248, -14, '', {
        fontFamily: FONT_FAMILY,
        fontSize: '13px',
        fontStyle: 'bold',
        color: UI_COLORS.textLight,
      })
      .setOrigin(0, 0.5);

    this.bossPhaseText = this.add
      .text(248, -14, '', {
        fontFamily: FONT_FAMILY,
        fontSize: '11px',
        fontStyle: 'bold',
        color: UI_COLORS.textGold,
      })
      .setOrigin(1, 0.5);

    const barTrack = this.add.graphics();
    barTrack.fillStyle(0x280c12, 1);
    barTrack.fillRect(-248, -1, 496, 14);

    this.bossHpFill = this.add.graphics();

    this.bossBarContainer.add([bg, this.bossNameText, this.bossPhaseText, barTrack, this.bossHpFill]);
  }

  private buildBannersAndNotices(): void {
    this.roomBannerContainer = this.add.container(480, 74).setDepth(20).setAlpha(0);
    const bannerGfx = this.add.graphics();
    bannerGfx.fillStyle(0x0d0912, 0.85);
    bannerGfx.fillRect(-210, -26, 420, 52);
    bannerGfx.lineStyle(1, UI_COLORS.borderGold, 0.9);
    bannerGfx.strokeRect(-210, -26, 420, 52);

    this.roomBannerTitle = this.add
      .text(0, -8, '', {
        fontFamily: FONT_FAMILY,
        fontSize: '17px',
        fontStyle: 'bold',
        color: UI_COLORS.textGold,
      })
      .setOrigin(0.5);
    this.roomBannerSub = this.add
      .text(0, 12, '', {
        fontFamily: FONT_FAMILY,
        fontSize: '11px',
        color: UI_COLORS.textMuted,
      })
      .setOrigin(0.5);
    this.roomBannerContainer.add([bannerGfx, this.roomBannerTitle, this.roomBannerSub]);

    this.noticeContainer = this.add.container(0, 0).setDepth(25).setVisible(false);
    this.noticeGfx = this.add.graphics();
    drawGothicPanel(this.noticeGfx, 140, 356, 680, 108, UI_COLORS.borderGold, 0.92);

    this.noticeTitle = this.add
      .text(164, 372, '', {
        fontFamily: FONT_FAMILY,
        fontSize: '14px',
        fontStyle: 'bold',
        color: UI_COLORS.textGold,
      })
      .setOrigin(0, 0);

    this.noticeBody = this.add
      .text(164, 396, '', {
        fontFamily: FONT_FAMILY,
        fontSize: '12px',
        color: UI_COLORS.textLight,
        wordWrap: { width: 632 },
        lineSpacing: 4,
      })
      .setOrigin(0, 0);

    const dismissHint = this.add
      .text(802, 448, '[E / F / Click] Dismiss', {
        fontFamily: FONT_FAMILY,
        fontSize: '10px',
        color: UI_COLORS.textMuted,
      })
      .setOrigin(1, 1)
      .setInteractive({ useHandCursor: true });
    dismissHint.on('pointerdown', () => this.hideNotice());

    this.noticeContainer.add([this.noticeGfx, this.noticeTitle, this.noticeBody, dismissHint]);
  }

  private buildModals(): void {
    this.settingsModal = new SettingsModal(this, this.audio, () => {
      if (!this.pauseModal.isVisible()) {
        this.pauseModal.show();
      }
    });

    this.controlsModal = new ControlsModal(this, () => {
      if (!this.pauseModal.isVisible()) {
        this.pauseModal.show();
      }
    });

    this.worldMapModal = new WorldMapModal(this, () => {
      if (this.mapOpenedDirectly) {
        this.mapOpenedDirectly = false;
        this.controller.setPaused(false);
      } else {
        this.pauseModal.show();
      }
    });

    this.pauseModal = new PauseModal(this, {
      onResume: () => this.resumeGame(),
      onWorldMap: () => {
        this.mapOpenedDirectly = false;
        this.pauseModal.hide();
        this.worldMapModal.show(this.controller.getObservation());
      },
      onManualSave: () => this.controller.manualSave(),
      onControls: () => {
        this.pauseModal.hide();
        this.controlsModal.show();
      },
      onSettings: () => {
        this.pauseModal.hide();
        this.settingsModal.show();
      },
      onReturnToTitle: () => {
        this.controller.returnToTitle();
      },
    });

    this.telemetryPanel = new TelemetryPanel(this);
  }

  private bindHotkeys(): void {
    this.input.keyboard?.on('keydown', (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' || ev.key === 'p' || ev.key === 'P') {
        this.handlePauseKey();
      } else if (ev.key === 'm' || ev.key === 'M') {
        this.toggleWorldMap();
      } else if (ev.key === 'F9' || ev.key === '`') {
        ev.preventDefault();
        this.telemetryPanel.toggle();
      }
    });
  }

  private handlePauseKey(): void {
    if (this.settingsModal.isVisible()) {
      this.settingsModal.hide();
      this.pauseModal.show();
      return;
    }
    if (this.controlsModal.isVisible()) {
      this.controlsModal.hide();
      this.pauseModal.show();
      return;
    }
    if (this.worldMapModal.isVisible()) {
      this.worldMapModal.hide();
      if (this.mapOpenedDirectly) {
        this.mapOpenedDirectly = false;
        this.controller.setPaused(false);
      } else {
        this.pauseModal.show();
      }
      return;
    }
    if (this.controller.isPaused()) {
      this.resumeGame();
    } else {
      this.openPauseMenu();
    }
  }

  private toggleWorldMap(): void {
    if (this.settingsModal.isVisible() || this.controlsModal.isVisible()) return;
    if (this.worldMapModal.isVisible()) {
      this.worldMapModal.hide();
      if (this.mapOpenedDirectly) {
        this.mapOpenedDirectly = false;
        this.controller.setPaused(false);
      } else {
        this.pauseModal.show();
      }
      return;
    }
    if (this.pauseModal.isVisible()) {
      this.mapOpenedDirectly = false;
      this.pauseModal.hide();
      this.worldMapModal.show(this.controller.getObservation());
      return;
    }
    this.mapOpenedDirectly = true;
    this.controller.setPaused(true);
    this.worldMapModal.show(this.controller.getObservation());
  }

  openPauseMenu(reason?: string): void {
    this.controller.setPaused(true);
    this.settingsModal.hide();
    this.controlsModal.hide();
    this.worldMapModal.hide();
    this.pauseModal.show(reason);
  }

  resumeGame(): void {
    this.pauseModal.hide();
    this.worldMapModal.hide();
    this.settingsModal.hide();
    this.controlsModal.hide();
    this.mapOpenedDirectly = false;
    this.controller.setPaused(false);
  }

  showRoomBanner(roomName: string, region: RegionId): void {
    this.roomBannerTitle.setText(roomName.toUpperCase());
    this.roomBannerSub.setText(REGION_DISPLAY[region]);
    this.roomBannerContainer.setAlpha(1);
    this.roomBannerTimer = 160;
  }

  showNotice(notice: DialogueNotice): void {
    this.noticeTitle.setText(notice.title);
    this.noticeBody.setText(notice.lines.join('\n'));
    this.noticeContainer.setVisible(true);
    this.noticeTimer = 260;
  }

  hideNotice(): void {
    this.noticeContainer.setVisible(false);
    this.noticeTimer = 0;
  }

  update(_time: number, _delta: number): void {
    if (!this.controller) return;
    const obs = this.controller.getObservation();
    const tel = this.controller.getTelemetry();

    // HP & Stamina
    const hpRatio = obs.self.maxHp > 0 ? Math.max(0, obs.self.hp / obs.self.maxHp) : 0;
    this.hpFill.clear();
    this.hpFill.fillStyle(UI_COLORS.hpBar, 1);
    this.hpFill.fillRect(47, 23, Math.round(172 * hpRatio), 13);
    this.hpText.setText(`${Math.ceil(obs.self.hp)}/${obs.self.maxHp}`);

    const stamRatio =
      obs.self.maxStamina > 0 ? Math.max(0, obs.self.stamina / obs.self.maxStamina) : 0;
    this.stamFill.clear();
    this.stamFill.fillStyle(UI_COLORS.staminaBar, 1);
    this.stamFill.fillRect(47, 49, Math.round(172 * stamRatio), 10);

    this.flaskText.setText(`x${obs.self.healCharges}`);

    const hasDash = obs.self.abilities.includes('shadow_dash');
    this.dashBadge.setVisible(hasDash);
    if (hasDash) {
      const cd = obs.self.shadowDashCooldownTicks;
      this.dashBadge.setAlpha(cd > 0 ? 0.55 : 1);
      this.dashCooldownText.setText(cd > 0 ? `${(cd / 60).toFixed(1)}s` : 'READY');
    }

    const hasLeap = obs.self.abilities.includes('ashen_leap');
    this.leapBadge.setVisible(hasLeap);

    // Minimap (ONLY discovered rooms)
    this.renderMinimap(obs);
    this.roomLabelText.setText(obs.currentRoom.name);

    // Boss HP Bar
    const boss = obs.visibleEntities.boss;
    if (boss && boss.aiState !== 'defeated' && obs.discoveredGraph.bossFightActive) {
      this.bossBarContainer.setVisible(true);
      const bossDef = obs.currentRoom.bossSpawn;
      this.bossNameText.setText(
        bossDef ? `${bossDef.name} — ${bossDef.title}` : boss.id,
      );
      this.bossPhaseText.setText(boss.phase === 2 ? 'PHASE II' : 'PHASE I');
      this.bossPhaseText.setColor(boss.phase === 2 ? UI_COLORS.textCrimson : UI_COLORS.textGold);

      const bRatio = boss.maxHp > 0 ? Math.max(0, boss.hp / boss.maxHp) : 0;
      this.bossHpFill.clear();
      this.bossHpFill.fillStyle(boss.phase === 2 ? 0xe03b4f : UI_COLORS.hpBar, 1);
      this.bossHpFill.fillRect(-246, 1, Math.round(492 * bRatio), 10);
    } else {
      this.bossBarContainer.setVisible(false);
    }

    // Banner / Notice fade timers
    if (this.roomBannerTimer > 0) {
      this.roomBannerTimer -= 1;
      if (this.roomBannerTimer < 30) {
        this.roomBannerContainer.setAlpha(this.roomBannerTimer / 30);
      }
    }

    if (this.noticeTimer > 0 && !this.controller.isPaused()) {
      this.noticeTimer -= 1;
      if (this.noticeTimer === 0) {
        this.noticeContainer.setVisible(false);
      }
    }

    this.telemetryPanel.update(tel);
  }

  private renderMinimap(obs: AiObservation): void {
    this.minimapGfx.clear();
    const discovered = new Set<RoomId>(obs.discoveredGraph.discoveredRooms);
    const currentRoomId = obs.currentRoom.id;

    const cellW = 21;
    const cellH = 16;
    const baseX = 786;
    const baseY = 30;
    const boxW = 16;
    const boxH = 11;

    this.minimapGfx.lineStyle(1, 0x675b78, 0.85);
    for (const roomId of discovered) {
      const node = obs.discoveredGraph.rooms[roomId];
      if (!node) continue;
      const rA = ROOM_DATA[roomId];
      const ax = baseX + rA.mapGridX * cellW + boxW * 0.5;
      const ay = baseY + (rA.mapGridY - 1) * cellH + boxH * 0.5;
      for (const exit of node.exits) {
        if (!discovered.has(exit.targetRoomId)) continue;
        const rB = ROOM_DATA[exit.targetRoomId];
        const bx = baseX + rB.mapGridX * cellW + boxW * 0.5;
        const by = baseY + (rB.mapGridY - 1) * cellH + boxH * 0.5;
        this.minimapGfx.lineBetween(ax, ay, bx, by);
      }
    }

    for (const roomId of discovered) {
      const r = ROOM_DATA[roomId];
      const rx = baseX + r.mapGridX * cellW;
      const ry = baseY + (r.mapGridY - 1) * cellH;
      const isCurrent = roomId === currentRoomId;

      this.minimapGfx.fillStyle(isCurrent ? 0xc99c4a : 0x2f263c, 1);
      this.minimapGfx.fillRect(rx, ry, boxW, boxH);
      this.minimapGfx.lineStyle(1, isCurrent ? 0xffe4a1 : 0x736884, 1);
      this.minimapGfx.strokeRect(rx, ry, boxW, boxH);

      if (r.checkpoints.length > 0) {
        this.minimapGfx.fillStyle(0xff9933, 1);
        this.minimapGfx.fillRect(rx + 2, ry + 2, 3, 3);
      }
      if (r.boss && !obs.discoveredGraph.defeatedBosses.includes(r.boss.id)) {
        this.minimapGfx.fillStyle(0xe03b4f, 1);
        this.minimapGfx.fillRect(rx + boxW - 5, ry + 2, 3, 3);
      }
    }
  }
}
