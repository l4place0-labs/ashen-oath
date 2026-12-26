import Phaser from 'phaser';
import type { DebugTelemetry } from '../utils/debugBridge.js';
import { FONT_FAMILY, UI_COLORS } from './uiTheme.js';

/**
 * Strictly read-only Developer / QA Telemetry Panel (toggle via F9 or `).
 * Never exposes any state mutation, cheat, heal, or teleport hooks.
 */
export class TelemetryPanel {
  readonly container: Phaser.GameObjects.Container;
  private readonly bodyText: Phaser.GameObjects.Text;

  constructor(scene: Phaser.Scene) {
    this.container = scene.add.container(14, 118).setDepth(230).setVisible(false);

    const bg = scene.add.graphics();
    bg.fillStyle(0x09070d, 0.88);
    bg.fillRect(0, 0, 268, 224);
    bg.lineStyle(1, UI_COLORS.borderGold, 0.85);
    bg.strokeRect(0, 0, 268, 224);

    const hdr = scene.add.text(10, 8, 'QA TELEMETRY (READ-ONLY) [F9]', {
      fontFamily: FONT_FAMILY,
      fontSize: '11px',
      fontStyle: 'bold',
      color: UI_COLORS.textGold,
    });

    this.bodyText = scene.add.text(10, 28, '', {
      fontFamily: FONT_FAMILY,
      fontSize: '11px',
      color: UI_COLORS.textLight,
      lineSpacing: 3,
    });

    this.container.add([bg, hdr, this.bodyText]);
  }

  toggle(): boolean {
    this.container.setVisible(!this.container.visible);
    return this.container.visible;
  }

  isVisible(): boolean {
    return this.container.visible;
  }

  update(t: DebugTelemetry): void {
    if (!this.container.visible) return;
    this.bodyText.setText([
      `Scene: ${t.sceneKey}   FPS: ${Math.round(t.fps)}`,
      `Tick: ${t.tick} (${(t.tick / 60).toFixed(1)}s)   Seed: ${t.seed ?? '-'}`,
      `Room: ${t.roomId ?? '-'} (${t.discoveredRoomsCount}/15)`,
      `Checkpoint: ${t.checkpointId ?? '-'}`,
      `State: ${t.playerState ?? '-'}`,
      `Pos: (${t.x !== null ? Math.round(t.x) : '-'}, ${t.y !== null ? Math.round(t.y) : '-'})`,
      `HP: ${t.hp ?? '-'}/${t.maxHp ?? '-'}   Stam: ${t.stamina !== null ? Math.round(t.stamina) : '-'}`,
      `Flasks: ${t.healCharges ?? '-'}   Boss: ${t.bossActive ? 'ACTIVE' : 'NO'}`,
      `Abilities: ${t.abilities.length > 0 ? t.abilities.join(', ') : 'none'}`,
      `Deaths: ${t.deaths}   StamDepl: ${t.staminaDepletions}`,
      `GuardBreaks: ${t.guardBreaks}   Assets: ${t.assetsLoadedCount}`,
    ]);
  }
}
