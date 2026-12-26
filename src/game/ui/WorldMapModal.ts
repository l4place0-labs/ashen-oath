import Phaser from 'phaser';
import type { RegionId, RoomId } from '../../core/types/common.js';
import type { AiObservation } from '../../core/types/snapshot.js';
import { ROOM_DATA } from '../../core/world/worldData.js';
import { createGothicButton, drawGothicPanel, FONT_FAMILY, UI_COLORS } from './uiTheme.js';

const REGION_MAP_COLORS: Readonly<Record<RegionId, number>> = {
  forgotten_village: 0x5c6b73,
  ashen_chapel: 0xc29b48,
  crimson_cathedral: 0xa82e43,
  silent_catacombs: 0x487a6b,
  ashen_castle: 0x7c5ca8,
};

const REGION_LABELS: Readonly<Record<RegionId, string>> = {
  forgotten_village: 'Forgotten Village',
  ashen_chapel: 'Ashen Chapel (Hub)',
  crimson_cathedral: 'Crimson Cathedral',
  silent_catacombs: 'Silent Catacombs',
  ashen_castle: 'Ashen Castle',
};

export class WorldMapModal {
  readonly container: Phaser.GameObjects.Container;
  private readonly mapGraphics: Phaser.GameObjects.Graphics;
  private readonly dynamicGroup: Phaser.GameObjects.Container;
  private readonly subtitleText: Phaser.GameObjects.Text;
  private readonly onClose: () => void;

  constructor(scene: Phaser.Scene, onClose: () => void) {
    this.onClose = onClose;
    this.container = scene.add.container(0, 0).setDepth(210).setVisible(false);

    const blocker = scene.add
      .rectangle(480, 270, 960, 540, 0x050408, 0.82)
      .setInteractive();
    const panel = scene.add.graphics();
    drawGothicPanel(panel, 80, 44, 800, 452, UI_COLORS.borderGold);

    const title = scene.add
      .text(480, 74, 'WORLD MAP — REALM OF ASHEN OATH', {
        fontFamily: FONT_FAMILY,
        fontSize: '20px',
        fontStyle: 'bold',
        color: UI_COLORS.textGold,
      })
      .setOrigin(0.5);

    this.subtitleText = scene.add
      .text(480, 100, '', {
        fontFamily: FONT_FAMILY,
        fontSize: '13px',
        color: UI_COLORS.textLight,
      })
      .setOrigin(0.5);

    this.mapGraphics = scene.add.graphics();
    this.dynamicGroup = scene.add.container(0, 0);

    // Region legend at bottom
    const legendEntries: RegionId[] = [
      'forgotten_village',
      'ashen_chapel',
      'crimson_cathedral',
      'silent_catacombs',
      'ashen_castle',
    ];
    legendEntries.forEach((region, idx) => {
      const lx = 110 + idx * 150;
      const ly = 420;
      const swatch = scene.add.rectangle(lx, ly, 12, 12, REGION_MAP_COLORS[region]).setOrigin(0, 0.5);
      const lbl = scene.add
        .text(lx + 18, ly, REGION_LABELS[region], {
          fontFamily: FONT_FAMILY,
          fontSize: '10px',
          color: UI_COLORS.textMuted,
        })
        .setOrigin(0, 0.5);
      this.container.add([swatch, lbl]);
    });

    const closeBtn = createGothicButton(
      scene,
      480,
      462,
      180,
      34,
      'Close (M / Esc)',
      () => {
        this.hide();
        this.onClose();
      },
      { fontSize: '14px' },
    );

    this.container.add([
      blocker,
      panel,
      title,
      this.subtitleText,
      this.mapGraphics,
      this.dynamicGroup,
      closeBtn.container,
    ]);
  }

  refresh(obs: AiObservation): void {
    this.mapGraphics.clear();
    this.dynamicGroup.removeAll(true);

    const discovered = new Set<RoomId>(obs.discoveredGraph.discoveredRooms);
    const currentRoomId = obs.currentRoom.id;
    const defeatedBosses = new Set(obs.discoveredGraph.defeatedBosses);

    this.subtitleText.setText(
      `Current: ${obs.currentRoom.name} (${REGION_LABELS[obs.currentRoom.region]})   |   Discovered: ${discovered.size} / 15 Rooms`,
    );

    const cellW = 94;
    const cellH = 54;
    const originX = 148;
    const originY = 148;
    const boxW = 74;
    const boxH = 38;

    const getCenter = (roomId: RoomId): { cx: number; cy: number } => {
      const r = ROOM_DATA[roomId];
      return {
        cx: originX + r.mapGridX * cellW + boxW * 0.5,
        cy: originY + (r.mapGridY - 1) * cellH + boxH * 0.5,
      };
    };

    // Draw discovered connections first
    this.mapGraphics.lineStyle(2, 0x6f6480, 0.9);
    for (const roomId of discovered) {
      const node = obs.discoveredGraph.rooms[roomId];
      if (!node) continue;
      const from = getCenter(roomId);
      for (const exit of node.exits) {
        if (!discovered.has(exit.targetRoomId)) continue;
        const to = getCenter(exit.targetRoomId);
        this.mapGraphics.lineBetween(from.cx, from.cy, to.cx, to.cy);
      }
    }

    // Draw discovered rooms only
    for (const roomId of discovered) {
      const r = ROOM_DATA[roomId];
      const rx = originX + r.mapGridX * cellW;
      const ry = originY + (r.mapGridY - 1) * cellH;
      const isCurrent = roomId === currentRoomId;
      const regionColor = REGION_MAP_COLORS[r.region];

      this.mapGraphics.fillStyle(isCurrent ? 0x3b2a47 : 0x1e1826, 0.98);
      this.mapGraphics.fillRect(rx, ry, boxW, boxH);
      this.mapGraphics.lineStyle(isCurrent ? 3 : 2, isCurrent ? UI_COLORS.borderGold : regionColor, 1);
      this.mapGraphics.strokeRect(rx, ry, boxW, boxH);

      const label = this.container.scene.add
        .text(rx + boxW * 0.5, ry + 13, r.name.split(' ').slice(0, 2).join(' '), {
          fontFamily: FONT_FAMILY,
          fontSize: '9px',
          color: isCurrent ? UI_COLORS.textGold : UI_COLORS.textLight,
          align: 'center',
        })
        .setOrigin(0.5);
      this.dynamicGroup.add(label);

      // Markers: checkpoint, boss, player
      let badgeX = rx + 10;
      if (r.checkpoints.length > 0) {
        this.mapGraphics.fillStyle(0xffaa44, 1);
        this.mapGraphics.fillCircle(badgeX, ry + boxH - 9, 4);
        badgeX += 11;
      }
      if (r.boss) {
        const defeated = defeatedBosses.has(r.boss.id);
        this.mapGraphics.fillStyle(defeated ? 0x59b882 : 0xd94c5b, 1);
        this.mapGraphics.fillRect(badgeX - 4, ry + boxH - 13, 8, 8);
        badgeX += 11;
      }
      if (r.isSecret) {
        this.mapGraphics.fillStyle(0x54a0ff, 1);
        this.mapGraphics.fillCircle(badgeX, ry + boxH - 9, 3);
      }
      if (isCurrent) {
        const youTag = this.container.scene.add
          .text(rx + boxW - 6, ry + boxH - 9, 'YOU', {
            fontFamily: FONT_FAMILY,
            fontSize: '8px',
            fontStyle: 'bold',
            color: UI_COLORS.textGold,
          })
          .setOrigin(1, 0.5);
        this.dynamicGroup.add(youTag);
      }
    }
  }

  show(obs: AiObservation): void {
    this.refresh(obs);
    this.container.setVisible(true);
  }

  hide(): void {
    this.container.setVisible(false);
  }

  isVisible(): boolean {
    return this.container.visible;
  }
}
