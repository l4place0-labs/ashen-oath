import Phaser from 'phaser';
import type { SaveManager } from '../../core/world/SaveManager.js';
import type { AudioManager } from '../audio/AudioManager.js';
import { ControlsModal } from '../ui/ControlsModal.js';
import { SettingsModal } from '../ui/SettingsModal.js';
import {
  createGothicButton,
  drawGothicPanel,
  FONT_FAMILY,
  type GothicButton,
  UI_COLORS,
} from '../ui/uiTheme.js';
import { setDebugProviders } from '../utils/debugBridge.js';
import { REGISTRY_KEYS, SCENE_KEYS } from './sceneKeys.js';

export class MainMenuScene extends Phaser.Scene {
  private buttons: GothicButton[] = [];
  private focusIdx = 0;
  private settingsModal!: SettingsModal;
  private controlsModal!: ControlsModal;
  private creditsContainer!: Phaser.GameObjects.Container;

  constructor() {
    super({ key: SCENE_KEYS.MAIN_MENU });
  }

  create(): void {
    const saveManager = this.game.registry.get(REGISTRY_KEYS.SAVE_MANAGER) as SaveManager;
    const audio = this.game.registry.get(REGISTRY_KEYS.AUDIO_MANAGER) as AudioManager;
    const loadedAssets =
      (this.game.registry.get(REGISTRY_KEYS.ASSETS_LOADED_COUNT) as number | undefined) ?? 0;

    setDebugProviders(
      () => ({
        sceneKey: SCENE_KEYS.MAIN_MENU,
        ready: true,
        roomId: null,
        playerState: null,
        x: null,
        y: null,
        hp: null,
        maxHp: null,
        stamina: null,
        healCharges: null,
        abilities: [],
        deaths: 0,
        discoveredRoomsCount: 0,
        completed: false,
        endingType: null,
        tick: 0,
        checkpointId: null,
        bossActive: false,
        assetsLoadedCount: loadedAssets,
        fps: this.game.loop.actualFps,
        seed: null,
        staminaDepletions: 0,
        guardBreaks: 0,
      }),
      () => null,
    );

    this.add.image(480, 270, 'menu_bg').setDisplaySize(960, 540);
    this.add.rectangle(480, 270, 960, 540, 0x060409, 0.25);

    const logo = this.add.image(480, 112, 'logo_ashen_oath').setOrigin(0.5);
    this.tweens.add({
      targets: logo,
      y: 116,
      duration: 2200,
      yoyo: true,
      repeat: -1,
      ease: 'Sine.easeInOut',
    });

    this.add
      .text(480, 186, '灰烬誓约  —  A Gothic Metroidvania Soulslike', {
        fontFamily: FONT_FAMILY,
        fontSize: '13px',
        color: UI_COLORS.textMuted,
      })
      .setOrigin(0.5);

    audio.playBgm('bgm_menu');

    const saveStatus = saveManager.load();
    const canContinue = saveStatus.status === 'ok';

    this.settingsModal = new SettingsModal(this, audio, () => {});
    this.controlsModal = new ControlsModal(this, () => {});
    this.creditsContainer = this.buildCreditsModal();

    const startNewGame = (): void => {
      audio.tryUnlock();
      this.scene.start(SCENE_KEYS.GAME, { mode: 'new', seed: 1337 });
    };

    const continueGame = (): void => {
      if (!canContinue) return;
      audio.tryUnlock();
      this.scene.start(SCENE_KEYS.GAME, { mode: 'continue' });
    };

    this.buttons = [
      createGothicButton(this, 480, 240, 250, 38, 'New Game', startNewGame, {
        testId: 'btn-new-game',
      }),
      createGothicButton(
        this,
        480,
        288,
        250,
        38,
        canContinue
          ? `Continue (${saveStatus.envelope.payload.currentRoomId})`
          : 'Continue',
        continueGame,
        { enabled: canContinue, testId: 'btn-continue' },
      ),
      createGothicButton(
        this,
        480,
        336,
        250,
        38,
        'Settings',
        () => {
          audio.tryUnlock();
          this.settingsModal.show();
        },
        { testId: 'btn-settings' },
      ),
      createGothicButton(
        this,
        480,
        384,
        250,
        38,
        'Controls',
        () => {
          audio.tryUnlock();
          this.controlsModal.show();
        },
        { testId: 'btn-controls' },
      ),
      createGothicButton(
        this,
        480,
        432,
        250,
        38,
        'Credits',
        () => {
          audio.tryUnlock();
          this.creditsContainer.setVisible(true);
        },
        { testId: 'btn-credits' },
      ),
    ];

    this.focusIdx = 0;
    this.updateButtonFocus();

    // Save recovery / corruption toast if applicable
    if (saveStatus.status === 'ok' && saveStatus.recovered) {
      this.showToast('Primary save corrupted — recovered cleanly from backup.', UI_COLORS.textGold);
    } else if (saveStatus.status === 'corrupted') {
      this.showToast('Saved data was corrupted and could not be recovered.', UI_COLORS.textCrimson);
    }

    this.add
      .text(480, 514, 'Enter / Click to Select   |   F11: Fullscreen   |   WASD / Arrows + J/K/L', {
        fontFamily: FONT_FAMILY,
        fontSize: '12px',
        color: UI_COLORS.textMuted,
      })
      .setOrigin(0.5);

    this.input.keyboard?.on('keydown', (ev: KeyboardEvent) => {
      audio.tryUnlock();
      if (this.settingsModal.isVisible() || this.controlsModal.isVisible() || this.creditsContainer.visible) {
        if (ev.key === 'Escape') {
          this.settingsModal.hide();
          this.controlsModal.hide();
          this.creditsContainer.setVisible(false);
        }
        return;
      }

      if (ev.key === 'ArrowDown' || ev.key === 's' || ev.key === 'S') {
        this.focusIdx = (this.focusIdx + 1) % this.buttons.length;
        this.updateButtonFocus();
      } else if (ev.key === 'ArrowUp' || ev.key === 'w' || ev.key === 'W') {
        this.focusIdx = (this.focusIdx - 1 + this.buttons.length) % this.buttons.length;
        this.updateButtonFocus();
      } else if (ev.key === 'Enter' || ev.key === ' ') {
        this.buttons[this.focusIdx]?.trigger();
      }
    });
  }

  private updateButtonFocus(): void {
    this.buttons.forEach((btn, idx) => btn.setFocused(idx === this.focusIdx));
  }

  private showToast(message: string, color: string): void {
    const toastBg = this.add.graphics().setDepth(190);
    toastBg.fillStyle(0x16111c, 0.94);
    toastBg.fillRect(210, 466, 540, 30);
    toastBg.lineStyle(1, UI_COLORS.borderGold, 0.9);
    toastBg.strokeRect(210, 466, 540, 30);

    const toastText = this.add
      .text(480, 481, message, {
        fontFamily: FONT_FAMILY,
        fontSize: '12px',
        color,
      })
      .setOrigin(0.5)
      .setDepth(191);

    this.time.delayedCall(4500, () => {
      toastBg.destroy();
      toastText.destroy();
    });
  }

  private buildCreditsModal(): Phaser.GameObjects.Container {
    const container = this.add.container(0, 0).setDepth(210).setVisible(false);
    const blocker = this.add.rectangle(480, 270, 960, 540, 0x050408, 0.8).setInteractive();
    const panel = scenePanel(this, 220, 110, 520, 320);

    const title = this.add
      .text(480, 145, 'CREDITS', {
        fontFamily: FONT_FAMILY,
        fontSize: '22px',
        fontStyle: 'bold',
        color: UI_COLORS.textGold,
      })
      .setOrigin(0.5);

    const body = this.add
      .text(
        480,
        255,
        [
          'ASHEN OATH (灰烬誓约)',
          '',
          'Deterministic Game Core & World Architecture',
          'Gothic Pixel Art & Procedural PCM Audio Synthesis',
          'Phaser 3 Browser Client, Input, HUD & Telemetry',
          'Autonomous 5-Policy AI & Monte Carlo Verification',
          '',
          'Built with TypeScript, Phaser 3, Vite, Vitest & Playwright',
        ].join('\n'),
        {
          fontFamily: FONT_FAMILY,
          fontSize: '13px',
          color: UI_COLORS.textLight,
          align: 'center',
          lineSpacing: 6,
        },
      )
      .setOrigin(0.5);

    const closeBtn = createGothicButton(this, 480, 386, 170, 34, 'Close', () => {
      container.setVisible(false);
    });

    container.add([blocker, panel, title, body, closeBtn.container]);
    return container;
  }
}

function scenePanel(
  scene: Phaser.Scene,
  x: number,
  y: number,
  w: number,
  h: number,
): Phaser.GameObjects.Graphics {
  const g = scene.add.graphics();
  drawGothicPanel(g, x, y, w, h, UI_COLORS.borderGold);
  return g;
}
