import Phaser from 'phaser';
import {
  ASSET_MANIFEST,
  AUDIO_ASSETS,
  BOSS_ANIM_FRAMES,
  ENEMY_ANIM_FRAMES,
  FX_FRAMES,
  IMAGE_ASSETS,
  NPCS_PROPS_FRAMES,
  PLAYER_ANIM_FRAMES,
  SPRITESHEET_ASSETS,
} from '../assets/assetManifest.js';
import { FONT_FAMILY, UI_COLORS } from '../ui/uiTheme.js';
import { resolveAssetUrl } from '../utils/assetUrl.js';
import { setDebugProviders } from '../utils/debugBridge.js';
import { REGISTRY_KEYS, SCENE_KEYS } from './sceneKeys.js';

export class PreloadScene extends Phaser.Scene {
  private loadedCount = 0;

  constructor() {
    super({ key: SCENE_KEYS.PRELOAD });
  }

  preload(): void {
    this.loadedCount = 0;
    const total = ASSET_MANIFEST.length;

    setDebugProviders(
      () => ({
        sceneKey: SCENE_KEYS.PRELOAD,
        ready: false,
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
        assetsLoadedCount: this.loadedCount,
        fps: this.game.loop.actualFps,
        seed: null,
        staminaDepletions: 0,
        guardBreaks: 0,
      }),
      () => null,
    );

    this.cameras.main.setBackgroundColor('#0a080c');

    this.add
      .text(480, 210, 'ASHEN OATH', {
        fontFamily: FONT_FAMILY,
        fontSize: '30px',
        fontStyle: 'bold',
        color: UI_COLORS.textGold,
      })
      .setOrigin(0.5);

    const statusText = this.add
      .text(480, 250, 'Loading Chronicle Assets...', {
        fontFamily: FONT_FAMILY,
        fontSize: '14px',
        color: UI_COLORS.textLight,
      })
      .setOrigin(0.5);

    const barBg = this.add.graphics();
    barBg.fillStyle(0x1b1523, 1);
    barBg.fillRect(280, 280, 400, 22);
    barBg.lineStyle(2, UI_COLORS.borderGold, 1);
    barBg.strokeRect(280, 280, 400, 22);

    const barFill = this.add.graphics();

    this.load.on('filecomplete', () => {
      this.loadedCount += 1;
      this.game.registry.set(REGISTRY_KEYS.ASSETS_LOADED_COUNT, this.loadedCount);
      const ratio = total > 0 ? this.loadedCount / total : 1;
      barFill.clear();
      barFill.fillStyle(UI_COLORS.borderCrimson, 1);
      barFill.fillRect(284, 284, Math.round(392 * ratio), 14);
      statusText.setText(`Loading Chronicle Assets... ${this.loadedCount} / ${total}`);
    });

    for (const img of IMAGE_ASSETS) {
      this.load.image(img.key, resolveAssetUrl(img.path));
    }

    for (const sheet of SPRITESHEET_ASSETS) {
      this.load.spritesheet(sheet.key, resolveAssetUrl(sheet.path), {
        frameWidth: sheet.frameWidth,
        frameHeight: sheet.frameHeight,
      });
    }

    for (const audio of AUDIO_ASSETS) {
      this.load.audio(audio.key, resolveAssetUrl(audio.path));
    }
  }

  create(): void {
    this.registerAnimations();
    this.scene.start(SCENE_KEYS.MAIN_MENU);
  }

  private registerAnimations(): void {
    const createAnim = (
      key: string,
      sheetKey: string,
      start: number,
      end: number,
      frameRate: number,
      repeat: number,
    ): void => {
      if (this.anims.exists(key)) return;
      this.anims.create({
        key,
        frames: this.anims.generateFrameNumbers(sheetKey, { start, end }),
        frameRate,
        repeat,
      });
    };

    for (const [state, range] of Object.entries(PLAYER_ANIM_FRAMES)) {
      createAnim(`player_${state}`, 'player', range.start, range.end, range.frameRate, range.repeat);
    }

    const enemyKeys = [
      'hollow_soldier',
      'cursed_archer',
      'grave_hound',
      'cathedral_knight',
    ] as const;
    for (const enemyKey of enemyKeys) {
      for (const [state, range] of Object.entries(ENEMY_ANIM_FRAMES)) {
        createAnim(
          `${enemyKey}_${state}`,
          enemyKey,
          range.start,
          range.end,
          range.frameRate,
          range.repeat,
        );
      }
    }

    const bossKeys = ['crimson_paladin', 'ashen_king'] as const;
    for (const bossKey of bossKeys) {
      for (const [state, range] of Object.entries(BOSS_ANIM_FRAMES)) {
        createAnim(
          `${bossKey}_${state}`,
          bossKey,
          range.start,
          range.end,
          range.frameRate,
          range.repeat,
        );
      }
    }

    createAnim('prop_checkpoint_lit', 'npcs_props', NPCS_PROPS_FRAMES.checkpointLitA, NPCS_PROPS_FRAMES.checkpointLitB, 6, -1);
    createAnim('fx_slash', 'fx_sheet', FX_FRAMES.slashArcStart, FX_FRAMES.slashArcEnd, 18, 0);
    createAnim('fx_heavy', 'fx_sheet', FX_FRAMES.heavyCleaveStart, FX_FRAMES.heavyCleaveEnd, 14, 0);
    createAnim('fx_shadow', 'fx_sheet', FX_FRAMES.shadowAfterimageStart, FX_FRAMES.shadowAfterimageEnd, 12, 0);
    createAnim('fx_blood_orb', 'fx_sheet', FX_FRAMES.bloodOrbStart, FX_FRAMES.bloodOrbEnd, 10, -1);
    createAnim('fx_arrow', 'fx_sheet', FX_FRAMES.cursedBoltStart, FX_FRAMES.cursedBoltEnd, 12, -1);
    createAnim('fx_cinder_wave', 'fx_sheet', FX_FRAMES.cinderWaveStart, FX_FRAMES.cinderWaveEnd, 12, -1);
    createAnim('fx_ember_spear', 'fx_sheet', FX_FRAMES.emberSpearStart, FX_FRAMES.emberSpearEnd, 12, -1);
    createAnim('fx_heal', 'fx_sheet', FX_FRAMES.healSparkleStart, FX_FRAMES.healSparkleEnd, 10, 0);
  }
}
