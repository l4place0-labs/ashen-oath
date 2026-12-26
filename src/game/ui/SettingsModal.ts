import Phaser from 'phaser';
import type { AudioManager } from '../audio/AudioManager.js';
import { createGothicButton, drawGothicPanel, FONT_FAMILY, UI_COLORS } from './uiTheme.js';

export class SettingsModal {
  readonly container: Phaser.GameObjects.Container;
  private readonly audio: AudioManager;
  private readonly scene: Phaser.Scene;
  private readonly onClose: () => void;
  private masterFill!: Phaser.GameObjects.Graphics;
  private bgmFill!: Phaser.GameObjects.Graphics;
  private sfxFill!: Phaser.GameObjects.Graphics;
  private masterPctText!: Phaser.GameObjects.Text;
  private bgmPctText!: Phaser.GameObjects.Text;
  private sfxPctText!: Phaser.GameObjects.Text;
  private fullscreenBtnLabel!: (label: string) => void;

  constructor(scene: Phaser.Scene, audio: AudioManager, onClose: () => void) {
    this.scene = scene;
    this.audio = audio;
    this.onClose = onClose;

    this.container = scene.add.container(0, 0).setDepth(210).setVisible(false);

    const blocker = scene.add
      .rectangle(480, 270, 960, 540, 0x050408, 0.78)
      .setInteractive();
    const panel = scene.add.graphics();
    drawGothicPanel(panel, 210, 95, 540, 350, UI_COLORS.borderGold);

    const title = scene.add
      .text(480, 128, 'SETTINGS', {
        fontFamily: FONT_FAMILY,
        fontSize: '22px',
        fontStyle: 'bold',
        color: UI_COLORS.textGold,
      })
      .setOrigin(0.5);

    this.container.add([blocker, panel, title]);

    const addVolumeRow = (
      y: number,
      label: string,
      key: 'masterVolume' | 'bgmVolume' | 'sfxVolume',
    ): { fill: Phaser.GameObjects.Graphics; pctText: Phaser.GameObjects.Text } => {
      const lbl = scene.add
        .text(245, y, label, {
          fontFamily: FONT_FAMILY,
          fontSize: '15px',
          color: UI_COLORS.textLight,
        })
        .setOrigin(0, 0.5);

      const trackBg = scene.add.graphics();
      trackBg.fillStyle(0x211a2b, 1);
      trackBg.fillRect(410, y - 8, 170, 16);
      trackBg.lineStyle(1, UI_COLORS.borderAsh, 1);
      trackBg.strokeRect(410, y - 8, 170, 16);

      const fill = scene.add.graphics();
      const pctText = scene.add
        .text(640, y, '100%', {
          fontFamily: FONT_FAMILY,
          fontSize: '14px',
          color: UI_COLORS.textGold,
        })
        .setOrigin(0.5);

      const minusBtn = createGothicButton(
        scene,
        390,
        y,
        28,
        26,
        '-',
        () => {
          const cur = this.audio.getSettings()[key];
          this.audio.updateSettings({ [key]: Math.max(0, Math.round((cur - 0.1) * 10) / 10) });
          this.refresh();
        },
        { fontSize: '16px' },
      );

      const plusBtn = createGothicButton(
        scene,
        600,
        y,
        28,
        26,
        '+',
        () => {
          const cur = this.audio.getSettings()[key];
          this.audio.updateSettings({ [key]: Math.min(1, Math.round((cur + 0.1) * 10) / 10) });
          this.refresh();
        },
        { fontSize: '16px' },
      );

      const barZone = scene.add
        .zone(495, y, 170, 22)
        .setOrigin(0.5)
        .setInteractive({ useHandCursor: true });
      barZone.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
        const ratio = Math.max(0, Math.min(1, (pointer.x - 410) / 170));
        this.audio.updateSettings({ [key]: Math.round(ratio * 20) / 20 });
        this.refresh();
      });

      this.container.add([lbl, trackBg, fill, pctText, minusBtn.container, plusBtn.container, barZone]);
      return { fill, pctText };
    };

    const masterRow = addVolumeRow(185, 'Master Volume', 'masterVolume');
    const bgmRow = addVolumeRow(235, 'Music Volume', 'bgmVolume');
    const sfxRow = addVolumeRow(285, 'SFX Volume', 'sfxVolume');
    this.masterFill = masterRow.fill;
    this.bgmFill = bgmRow.fill;
    this.sfxFill = sfxRow.fill;
    this.masterPctText = masterRow.pctText;
    this.bgmPctText = bgmRow.pctText;
    this.sfxPctText = sfxRow.pctText;

    const fsBtn = createGothicButton(
      scene,
      480,
      340,
      280,
      34,
      'Toggle Fullscreen (F11)',
      () => {
        this.toggleFullscreen();
      },
      { fontSize: '14px' },
    );
    this.fullscreenBtnLabel = fsBtn.setLabel;

    const closeBtn = createGothicButton(
      scene,
      480,
      400,
      180,
      36,
      'Close',
      () => {
        this.hide();
        this.onClose();
      },
      { fontSize: '15px' },
    );

    this.container.add([fsBtn.container, closeBtn.container]);
    this.refresh();
  }

  toggleFullscreen(): void {
    try {
      if (this.scene.scale.isFullscreen) {
        this.scene.scale.stopFullscreen();
        this.audio.updateSettings({ fullscreenPreferred: false });
      } else {
        this.scene.scale.startFullscreen();
        this.audio.updateSettings({ fullscreenPreferred: true });
      }
    } catch {
      // Headless browsers may disallow fullscreen API
    }
    this.refresh();
  }

  refresh(): void {
    const s = this.audio.getSettings();
    const drawFill = (g: Phaser.GameObjects.Graphics, y: number, ratio: number): void => {
      g.clear();
      g.fillStyle(UI_COLORS.borderGold, 1);
      g.fillRect(412, y - 6, Math.round(166 * ratio), 12);
    };

    drawFill(this.masterFill, 185, s.masterVolume);
    drawFill(this.bgmFill, 235, s.bgmVolume);
    drawFill(this.sfxFill, 285, s.sfxVolume);

    this.masterPctText.setText(`${Math.round(s.masterVolume * 100)}%`);
    this.bgmPctText.setText(`${Math.round(s.bgmVolume * 100)}%`);
    this.sfxPctText.setText(`${Math.round(s.sfxVolume * 100)}%`);

    const isFs = Boolean(this.scene.scale?.isFullscreen);
    this.fullscreenBtnLabel(isFs ? 'Fullscreen: ON (F11)' : 'Fullscreen: OFF (F11)');
  }

  show(): void {
    this.refresh();
    this.container.setVisible(true);
  }

  hide(): void {
    this.container.setVisible(false);
  }

  isVisible(): boolean {
    return this.container.visible;
  }
}
