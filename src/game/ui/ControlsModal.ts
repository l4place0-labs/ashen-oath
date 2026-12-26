import Phaser from 'phaser';
import { CONTROL_BINDING_ROWS } from '../input/KeyboardInputAdapter.js';
import { createGothicButton, drawGothicPanel, FONT_FAMILY, UI_COLORS } from './uiTheme.js';

export class ControlsModal {
  readonly container: Phaser.GameObjects.Container;
  private readonly onClose: () => void;

  constructor(scene: Phaser.Scene, onClose: () => void) {
    this.onClose = onClose;
    this.container = scene.add.container(0, 0).setDepth(210).setVisible(false);

    const blocker = scene.add
      .rectangle(480, 270, 960, 540, 0x050408, 0.8)
      .setInteractive();
    const panel = scene.add.graphics();
    drawGothicPanel(panel, 130, 48, 700, 444, UI_COLORS.borderGold);

    const title = scene.add
      .text(480, 76, 'CONTROLS', {
        fontFamily: FONT_FAMILY,
        fontSize: '22px',
        fontStyle: 'bold',
        color: UI_COLORS.textGold,
      })
      .setOrigin(0.5);

    const hdrAction = scene.add.text(170, 108, 'ACTION', {
      fontFamily: FONT_FAMILY,
      fontSize: '13px',
      fontStyle: 'bold',
      color: UI_COLORS.textGold,
    });
    const hdrA = scene.add.text(450, 108, 'WASD + KEYS', {
      fontFamily: FONT_FAMILY,
      fontSize: '13px',
      fontStyle: 'bold',
      color: UI_COLORS.textGold,
    });
    const hdrB = scene.add.text(630, 108, 'ARROWS + ZXC', {
      fontFamily: FONT_FAMILY,
      fontSize: '13px',
      fontStyle: 'bold',
      color: UI_COLORS.textGold,
    });

    this.container.add([blocker, panel, title, hdrAction, hdrA, hdrB]);

    CONTROL_BINDING_ROWS.forEach((row, idx) => {
      const y = 134 + idx * 25;
      const tAction = scene.add.text(170, y, row.action, {
        fontFamily: FONT_FAMILY,
        fontSize: '13px',
        color: UI_COLORS.textLight,
      });
      const tA = scene.add.text(450, y, row.schemeA, {
        fontFamily: FONT_FAMILY,
        fontSize: '13px',
        color: UI_COLORS.textEmerald,
      });
      const tB = scene.add.text(630, y, row.schemeB, {
        fontFamily: FONT_FAMILY,
        fontSize: '13px',
        color: UI_COLORS.textShadow,
      });
      this.container.add([tAction, tA, tB]);
    });

    const closeBtn = createGothicButton(
      scene,
      480,
      458,
      180,
      34,
      'Close',
      () => {
        this.hide();
        this.onClose();
      },
      { fontSize: '15px' },
    );
    this.container.add(closeBtn.container);
  }

  show(): void {
    this.container.setVisible(true);
  }

  hide(): void {
    this.container.setVisible(false);
  }

  isVisible(): boolean {
    return this.container.visible;
  }
}
