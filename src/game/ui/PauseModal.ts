import Phaser from 'phaser';
import { createGothicButton, drawGothicPanel, FONT_FAMILY, UI_COLORS } from './uiTheme.js';

export interface PauseModalCallbacks {
  onResume: () => void;
  onWorldMap: () => void;
  onManualSave: () => boolean;
  onControls: () => void;
  onSettings: () => void;
  onReturnToTitle: () => void;
}

export class PauseModal {
  readonly container: Phaser.GameObjects.Container;
  private readonly statusText: Phaser.GameObjects.Text;

  constructor(scene: Phaser.Scene, callbacks: PauseModalCallbacks) {
    this.container = scene.add.container(0, 0).setDepth(200).setVisible(false);

    const blocker = scene.add
      .rectangle(480, 270, 960, 540, 0x050408, 0.72)
      .setInteractive();
    const panel = scene.add.graphics();
    drawGothicPanel(panel, 310, 78, 340, 392, UI_COLORS.borderGold);

    const title = scene.add
      .text(480, 112, 'PAUSED', {
        fontFamily: FONT_FAMILY,
        fontSize: '24px',
        fontStyle: 'bold',
        color: UI_COLORS.textGold,
      })
      .setOrigin(0.5);

    this.statusText = scene.add
      .text(480, 444, '', {
        fontFamily: FONT_FAMILY,
        fontSize: '12px',
        color: UI_COLORS.textEmerald,
      })
      .setOrigin(0.5);

    const buttons = [
      createGothicButton(scene, 480, 162, 240, 36, 'Resume', callbacks.onResume, {
        testId: 'btn-pause-resume',
      }),
      createGothicButton(scene, 480, 208, 240, 36, 'World Map (M)', callbacks.onWorldMap, {
        testId: 'btn-pause-map',
      }),
      createGothicButton(
        scene,
        480,
        254,
        240,
        36,
        'Save Progress',
        () => {
          const ok = callbacks.onManualSave();
          this.statusText.setColor(ok ? UI_COLORS.textEmerald : UI_COLORS.textCrimson);
          this.statusText.setText(ok ? 'Progress saved to LocalStorage.' : 'Save failed.');
        },
        { testId: 'btn-pause-save' },
      ),
      createGothicButton(scene, 480, 300, 240, 36, 'Controls', callbacks.onControls, {
        testId: 'btn-pause-controls',
      }),
      createGothicButton(scene, 480, 346, 240, 36, 'Settings', callbacks.onSettings, {
        testId: 'btn-pause-settings',
      }),
      createGothicButton(
        scene,
        480,
        396,
        240,
        36,
        'Return to Title',
        callbacks.onReturnToTitle,
        { testId: 'btn-pause-title' },
      ),
    ];

    this.container.add([blocker, panel, title, this.statusText, ...buttons.map((b) => b.container)]);
  }

  show(reason?: string): void {
    this.statusText.setColor(UI_COLORS.textMuted);
    this.statusText.setText(reason ?? '');
    this.container.setVisible(true);
  }

  hide(): void {
    this.container.setVisible(false);
  }

  isVisible(): boolean {
    return this.container.visible;
  }
}
