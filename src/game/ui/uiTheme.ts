import Phaser from 'phaser';

export const UI_COLORS = {
  bgDeep: 0x0b090e,
  bgPanel: 0x15111b,
  bgButton: 0x221a2b,
  bgButtonHover: 0x35253f,
  bgButtonDisabled: 0x16131a,
  borderOuter: 0x050407,
  borderGold: 0x9b7a46,
  borderCrimson: 0x9e2a3b,
  borderAsh: 0x5c5368,
  textLight: '#ebe4d6',
  textGold: '#e3b868',
  textMuted: '#8d8299',
  textCrimson: '#d94c5b',
  textEmerald: '#59b882',
  textShadow: '#54a0ff',
  hpBar: 0xb8293d,
  hpBack: 0x2a1017,
  staminaBar: 0xd99b38,
  staminaBack: 0x291f10,
} as const;

export const FONT_FAMILY = '"Courier New", Consolas, monospace';

export function drawGothicPanel(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  w: number,
  h: number,
  borderColor: number = UI_COLORS.borderGold,
  fillAlpha = 0.94,
): void {
  g.clear();
  g.fillStyle(UI_COLORS.bgPanel, fillAlpha);
  g.fillRect(x, y, w, h);

  g.lineStyle(2, UI_COLORS.borderOuter, 1);
  g.strokeRect(x, y, w, h);

  g.lineStyle(2, borderColor, 0.95);
  g.strokeRect(x + 3, y + 3, w - 6, h - 6);

  // Corner pixel studs
  g.fillStyle(borderColor, 1);
  g.fillRect(x + 5, y + 5, 4, 4);
  g.fillRect(x + w - 9, y + 5, 4, 4);
  g.fillRect(x + 5, y + h - 9, 4, 4);
  g.fillRect(x + w - 9, y + h - 9, 4, 4);
}

export interface GothicButton {
  readonly container: Phaser.GameObjects.Container;
  setEnabled: (enabled: boolean) => void;
  setLabel: (label: string) => void;
  setFocused: (focused: boolean) => void;
  trigger: () => void;
}

export function createGothicButton(
  scene: Phaser.Scene,
  x: number,
  y: number,
  w: number,
  h: number,
  label: string,
  onClick: () => void,
  options?: { enabled?: boolean; fontSize?: string; testId?: string },
): GothicButton {
  let enabled = options?.enabled ?? true;
  let hovered = false;
  let focused = false;

  const container = scene.add.container(x, y);
  const bg = scene.add.graphics();
  const text = scene.add
    .text(0, 0, label, {
      fontFamily: FONT_FAMILY,
      fontSize: options?.fontSize ?? '16px',
      fontStyle: 'bold',
      color: enabled ? UI_COLORS.textLight : UI_COLORS.textMuted,
      align: 'center',
    })
    .setOrigin(0.5);

  const redraw = (): void => {
    bg.clear();
    const fill = !enabled
      ? UI_COLORS.bgButtonDisabled
      : hovered || focused
        ? UI_COLORS.bgButtonHover
        : UI_COLORS.bgButton;
    const border = !enabled
      ? UI_COLORS.borderAsh
      : hovered || focused
        ? UI_COLORS.borderGold
        : UI_COLORS.borderAsh;

    bg.fillStyle(fill, 0.96);
    bg.fillRect(-w / 2, -h / 2, w, h);
    bg.lineStyle(2, UI_COLORS.borderOuter, 1);
    bg.strokeRect(-w / 2, -h / 2, w, h);
    bg.lineStyle(2, border, 1);
    bg.strokeRect(-w / 2 + 2, -h / 2 + 2, w - 4, h - 4);
    text.setColor(
      !enabled ? UI_COLORS.textMuted : hovered || focused ? UI_COLORS.textGold : UI_COLORS.textLight,
    );
  };

  redraw();

  const hitZone = scene.add
    .zone(0, 0, w, h)
    .setOrigin(0.5)
    .setInteractive({ useHandCursor: enabled });

  if (options?.testId) {
    hitZone.setName(options.testId);
  }

  hitZone.on('pointerover', () => {
    if (!enabled) return;
    hovered = true;
    redraw();
  });
  hitZone.on('pointerout', () => {
    hovered = false;
    redraw();
  });
  hitZone.on('pointerdown', () => {
    if (!enabled) return;
    onClick();
  });

  container.add([bg, text, hitZone]);

  return {
    container,
    setEnabled(next: boolean): void {
      enabled = next;
      if (hitZone.input) {
        hitZone.input.cursor = enabled ? 'pointer' : 'default';
      }
      redraw();
    },
    setLabel(nextLabel: string): void {
      text.setText(nextLabel);
    },
    setFocused(nextFocused: boolean): void {
      focused = nextFocused;
      redraw();
    },
    trigger(): void {
      if (enabled) {
        onClick();
      }
    },
  };
}
