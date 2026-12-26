import Phaser from 'phaser';
import type { AudioManager } from '../audio/AudioManager.js';
import { createGothicButton, drawGothicPanel, FONT_FAMILY, UI_COLORS } from '../ui/uiTheme.js';
import { setDebugProviders } from '../utils/debugBridge.js';
import { type EndingSummary, REGISTRY_KEYS, SCENE_KEYS } from './sceneKeys.js';

export class EndingScene extends Phaser.Scene {
  constructor() {
    super({ key: SCENE_KEYS.ENDING });
  }

  create(data?: Partial<EndingSummary>): void {
    const stored = this.game.registry.get(REGISTRY_KEYS.ENDING_SUMMARY) as EndingSummary | undefined;
    const summary: EndingSummary = {
      endingType: data?.endingType ?? stored?.endingType ?? 'normal',
      durationTicks: data?.durationTicks ?? stored?.durationTicks ?? 0,
      deaths: data?.deaths ?? stored?.deaths ?? 0,
      roomsDiscovered: data?.roomsDiscovered ?? stored?.roomsDiscovered ?? 0,
      relicsCollected: data?.relicsCollected ?? stored?.relicsCollected ?? 0,
      loreRead: data?.loreRead ?? stored?.loreRead ?? 0,
      bossesDefeated: data?.bossesDefeated ?? stored?.bossesDefeated ?? 2,
      seed: data?.seed ?? stored?.seed ?? 1337,
    };

    const audio = this.game.registry.get(REGISTRY_KEYS.AUDIO_MANAGER) as AudioManager;
    const loadedAssets =
      (this.game.registry.get(REGISTRY_KEYS.ASSETS_LOADED_COUNT) as number | undefined) ?? 0;

    setDebugProviders(
      () => ({
        sceneKey: SCENE_KEYS.ENDING,
        ready: true,
        roomId: 'ak_throne',
        playerState: 'Idle',
        x: null,
        y: null,
        hp: null,
        maxHp: null,
        stamina: null,
        healCharges: null,
        abilities: ['shadow_dash', 'ashen_leap'],
        deaths: summary.deaths,
        discoveredRoomsCount: summary.roomsDiscovered,
        completed: true,
        endingType: summary.endingType,
        tick: summary.durationTicks,
        checkpointId: null,
        bossActive: false,
        assetsLoadedCount: loadedAssets,
        fps: this.game.loop.actualFps,
        seed: summary.seed,
        staminaDepletions: 0,
        guardBreaks: 0,
      }),
      () => null,
    );

    audio.playBgm('bgm_menu');
    audio.playSfx('sfx_victory', 500);

    this.add.image(480, 270, 'menu_bg').setDisplaySize(960, 540);
    this.add.rectangle(480, 270, 960, 540, 0x050308, 0.65);

    const panel = this.add.graphics();
    drawGothicPanel(panel, 130, 42, 700, 456, UI_COLORS.borderGold, 0.94);

    const isTrue = summary.endingType === 'true_ember';
    const heading = isTrue ? 'TRUE ENDING — OATH OF THE FIRST EMBER' : 'ENDING — THE EXTINGUISHED VIGIL';

    this.add
      .text(480, 82, heading, {
        fontFamily: FONT_FAMILY,
        fontSize: '21px',
        fontStyle: 'bold',
        color: isTrue ? UI_COLORS.textGold : UI_COLORS.textLight,
      })
      .setOrigin(0.5);

    const narrative = isTrue
      ? [
          'Bearing the Crimson Heartstone, the Ember Flask, and the forgotten verses,',
          'you kneel before the shattered throne and rekindle the First Ember.',
          'Ash turns to warm dawn across the village, chapel, and catacombs alike.',
          'The Oath is fulfilled — not in silence, but in renewal.',
        ].join('\n')
      : [
          'The Ashen King collapses into drifting cinders, his endless vigil broken.',
          'Dawn breaks faintly through the high spire as the citadel gates unseal.',
          'Though ancient relics and scriptures still slumber in the deep catacombs,',
          'the curse of eternal night has finally loosened its iron grip.',
        ].join('\n');

    this.add
      .text(480, 152, narrative, {
        fontFamily: FONT_FAMILY,
        fontSize: '13px',
        color: UI_COLORS.textLight,
        align: 'center',
        lineSpacing: 6,
      })
      .setOrigin(0.5);

    const sec = summary.durationTicks / 60;
    const mins = Math.floor(sec / 60);
    const remSec = (sec % 60).toFixed(1).padStart(4, '0');

    const statsBlock = this.add.graphics();
    statsBlock.fillStyle(0x1b1523, 0.95);
    statsBlock.fillRect(210, 218, 540, 134);
    statsBlock.lineStyle(1, UI_COLORS.borderAsh, 1);
    statsBlock.strokeRect(210, 218, 540, 134);

    this.add
      .text(480, 236, 'CHRONICLE SUMMARY', {
        fontFamily: FONT_FAMILY,
        fontSize: '14px',
        fontStyle: 'bold',
        color: UI_COLORS.textGold,
      })
      .setOrigin(0.5);

    this.add
      .text(
        245,
        262,
        [
          `Clear Time:      ${mins}m ${remSec}s (${summary.durationTicks} ticks)`,
          `Deaths:          ${summary.deaths}`,
          `Rooms Explored:  ${summary.roomsDiscovered} / 15`,
          `Bosses Vanquished: ${summary.bossesDefeated} / 2`,
        ].join('\n'),
        {
          fontFamily: FONT_FAMILY,
          fontSize: '13px',
          color: UI_COLORS.textLight,
          lineSpacing: 5,
        },
      );

    this.add
      .text(
        525,
        262,
        [
          `Ending:          ${summary.endingType}`,
          `Relics Found:    ${summary.relicsCollected} / 2`,
          `Lore Deciphered: ${summary.loreRead} / 10`,
          `World Seed:      ${summary.seed}`,
        ].join('\n'),
        {
          fontFamily: FONT_FAMILY,
          fontSize: '13px',
          color: UI_COLORS.textLight,
          lineSpacing: 5,
        },
      );

    this.add
      .text(
        480,
        384,
        'CREDITS: ASHEN OATH — Deterministic Core, Gothic Pixel Art, WebAudio & AI Verification Team',
        {
          fontFamily: FONT_FAMILY,
          fontSize: '11px',
          color: UI_COLORS.textMuted,
        },
      )
      .setOrigin(0.5);

    createGothicButton(
      this,
      365,
      442,
      200,
      38,
      'Return to Main Menu',
      () => {
        this.scene.start(SCENE_KEYS.MAIN_MENU);
      },
      { testId: 'btn-ending-menu' },
    );

    createGothicButton(
      this,
      595,
      442,
      200,
      38,
      'New Journey',
      () => {
        this.scene.start(SCENE_KEYS.GAME, { mode: 'new', seed: summary.seed });
      },
      { testId: 'btn-ending-new' },
    );
  }
}
