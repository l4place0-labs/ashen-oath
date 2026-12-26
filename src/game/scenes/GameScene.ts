import Phaser from 'phaser';
import { FIXED_DT } from '../../core/config/balance.js';
import { GameCore } from '../../core/GameCore.js';
import type { EndingType, PlayerState, RegionId, RoomId } from '../../core/types/common.js';
import type { BossRuntimeState, EnemyRuntimeState } from '../../core/types/entities.js';
import type { GameEvent } from '../../core/types/events.js';
import type { AiObservation, ObservedRoomView } from '../../core/types/snapshot.js';
import type { SaveManager } from '../../core/world/SaveManager.js';
import { NPCS_PROPS_FRAMES, TILE_INDICES } from '../assets/assetManifest.js';
import type { AudioManager } from '../audio/AudioManager.js';
import { KeyboardInputAdapter } from '../input/KeyboardInputAdapter.js';
import { FONT_FAMILY, UI_COLORS } from '../ui/uiTheme.js';
import { setDebugProviders, type DebugTelemetry } from '../utils/debugBridge.js';
import type { GameSceneHudController } from './HudScene.js';
import type { HudScene } from './HudScene.js';
import { type EndingSummary, REGISTRY_KEYS, SCENE_KEYS } from './sceneKeys.js';

const REGION_BG_TINT: Readonly<Record<RegionId, number>> = {
  forgotten_village: 0x8d9aa8,
  ashen_chapel: 0xc4a976,
  crimson_cathedral: 0xb86274,
  silent_catacombs: 0x678f82,
  ashen_castle: 0x8f7bb5,
};

const REGION_TILE_SET: Readonly<
  Record<RegionId, { top: number; solid: number; pillar: number; trim: number }>
> = {
  forgotten_village: TILE_INDICES.forgottenVillage,
  ashen_chapel: TILE_INDICES.ashenChapel,
  crimson_cathedral: TILE_INDICES.crimsonCathedral,
  silent_catacombs: TILE_INDICES.silentCatacombs,
  ashen_castle: TILE_INDICES.ashenCastle,
};

export class GameScene extends Phaser.Scene {
  private core!: GameCore;
  private saveManager!: SaveManager;
  private audio!: AudioManager;
  private inputAdapter!: KeyboardInputAdapter;
  private hudScene: HudScene | null = null;

  private accumulator = 0;
  private paused = false;
  private renderedRoomId: RoomId | null = null;
  private prevPlayerState: PlayerState = 'Idle';
  private prevEnemyStates = new Map<string, string>();
  private prevBossState: string | null = null;
  private lastAttackFxTick = -1;
  private lastShadowAfterimageTick = -1;
  private lastEndingType: EndingType | null = null;
  private transitioningToEnding = false;

  // Parallax layers
  private bgFar!: Phaser.GameObjects.TileSprite;
  private bgMid!: Phaser.GameObjects.TileSprite;
  private bgNear!: Phaser.GameObjects.TileSprite;

  // World layers
  private roomLayer!: Phaser.GameObjects.Container;
  private propsLayer!: Phaser.GameObjects.Container;
  private entitiesLayer!: Phaser.GameObjects.Container;
  private fxLayer!: Phaser.GameObjects.Container;

  // Dynamic visual references
  private shadowGateVisuals: Phaser.GameObjects.TileSprite[] = [];
  private bossGateVisuals: Phaser.GameObjects.TileSprite[] = [];
  private checkpointSprites = new Map<string, Phaser.GameObjects.Sprite>();
  private leverSprites = new Map<string, Phaser.GameObjects.Sprite>();
  private relicSprites = new Map<string, Phaser.GameObjects.Sprite>();
  private interactPromptText!: Phaser.GameObjects.Text;

  private playerSprite!: Phaser.GameObjects.Sprite;
  private enemySprites = new Map<
    string,
    {
      sprite: Phaser.GameObjects.Sprite;
      hpBar: Phaser.GameObjects.Graphics;
      telegraphBadge: Phaser.GameObjects.Text;
      type: EnemyRuntimeState['type'];
    }
  >();
  private bossSprite: Phaser.GameObjects.Sprite | null = null;
  private bossTelegraphBadge: Phaser.GameObjects.Text | null = null;
  private bossIdRendered: string | null = null;
  private projectileSprites = new Map<string, Phaser.GameObjects.Sprite>();
  private emberRainBeams!: Phaser.GameObjects.Graphics;

  private focusPauseHandler?: (reason?: string) => void;

  constructor() {
    super({ key: SCENE_KEYS.GAME });
  }

  init(data?: { mode?: 'new' | 'continue'; seed?: number }): void {
    this.saveManager = this.game.registry.get(REGISTRY_KEYS.SAVE_MANAGER) as SaveManager;
    this.audio = this.game.registry.get(REGISTRY_KEYS.AUDIO_MANAGER) as AudioManager;

    this.accumulator = 0;
    this.paused = false;
    this.renderedRoomId = null;
    this.transitioningToEnding = false;
    this.lastEndingType = null;
    this.prevEnemyStates.clear();
    this.prevBossState = null;

    const initialSeed = data?.seed ?? 1337;
    this.core = new GameCore({ masterSeed: initialSeed, paramVariantId: 'default' });

    if (data?.mode === 'continue') {
      const loadRes = this.saveManager.load();
      if (loadRes.status === 'ok') {
        this.core = new GameCore({
          masterSeed: loadRes.envelope.payload.masterSeed,
          paramVariantId: loadRes.envelope.payload.paramVariantId,
        });
        this.core.loadSnapshot(loadRes.envelope.payload);
      }
    }
  }

  create(): void {
    this.cameras.main.setBackgroundColor('#09070c');

    this.bgFar = this.add
      .tileSprite(0, 0, 960, 540, 'bg_far')
      .setOrigin(0, 0)
      .setScrollFactor(0)
      .setTileScale(2, 2)
      .setDepth(0);
    this.bgMid = this.add
      .tileSprite(0, 0, 960, 540, 'bg_mid')
      .setOrigin(0, 0)
      .setScrollFactor(0)
      .setTileScale(2, 2)
      .setDepth(1);
    this.bgNear = this.add
      .tileSprite(0, 0, 960, 540, 'bg_near')
      .setOrigin(0, 0)
      .setScrollFactor(0)
      .setTileScale(2, 2)
      .setDepth(2);

    this.roomLayer = this.add.container(0, 0).setDepth(5);
    this.propsLayer = this.add.container(0, 0).setDepth(10);
    this.entitiesLayer = this.add.container(0, 0).setDepth(15);
    this.fxLayer = this.add.container(0, 0).setDepth(25);
    this.emberRainBeams = this.add.graphics().setDepth(18);

    this.playerSprite = this.add
      .sprite(0, 0, 'player', 0)
      .setOrigin(0.5, 42 / 48)
      .setDepth(20);
    this.entitiesLayer.add(this.playerSprite);

    this.interactPromptText = this.add
      .text(0, 0, '[E / F]', {
        fontFamily: FONT_FAMILY,
        fontSize: '11px',
        fontStyle: 'bold',
        color: UI_COLORS.textGold,
        backgroundColor: '#120d18',
        padding: { x: 4, y: 2 },
      })
      .setOrigin(0.5, 1)
      .setDepth(30)
      .setVisible(false);

    if (this.input.keyboard) {
      this.inputAdapter = new KeyboardInputAdapter(this.input.keyboard);
    }

    const obs = this.core.getAiObservation();
    this.prevPlayerState = obs.self.state;
    this.rebuildRoomVisuals(obs.currentRoom, obs);
    this.syncVisuals(obs);

    this.cameras.main.startFollow(this.playerSprite, true, 0.14, 0.14);

    // Launch HUD overlay scene
    const controller: GameSceneHudController = {
      isPaused: () => this.paused,
      setPaused: (paused: boolean) => this.setPaused(paused),
      manualSave: () => this.performSave(),
      returnToTitle: () => this.exitToTitle(),
      getObservation: () => this.core.getAiObservation(),
      getTelemetry: () => this.buildTelemetry(),
      getSeed: () => this.core.getSimulationConfig().masterSeed,
    };

    this.scene.launch(SCENE_KEYS.HUD, { controller });
    this.hudScene = this.scene.get(SCENE_KEYS.HUD) as HudScene;
    this.time.delayedCall(60, () => {
      this.hudScene?.showRoomBanner(obs.currentRoom.name, obs.currentRoom.region);
    });

    this.updateBgm(obs);

    setDebugProviders(
      () => this.buildTelemetry(),
      () => this.core.getAiObservation(),
    );

    this.focusPauseHandler = (reason?: string) => {
      if (!this.paused && !this.transitioningToEnding && this.scene.isActive(SCENE_KEYS.GAME)) {
        this.hudScene?.openPauseMenu(reason);
      }
    };
    this.game.events.on('focus-pause', this.focusPauseHandler);

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      if (this.focusPauseHandler) {
        this.game.events.off('focus-pause', this.focusPauseHandler);
      }
      if (this.scene.isActive(SCENE_KEYS.HUD)) {
        this.scene.stop(SCENE_KEYS.HUD);
      }
    });
  }

  private setPaused(nextPaused: boolean): void {
    this.paused = nextPaused;
    this.inputAdapter?.setEnabled(!nextPaused);
  }

  private performSave(): boolean {
    try {
      this.saveManager.save(this.core.getSnapshot(), new Date().toISOString());
      return true;
    } catch {
      return false;
    }
  }

  private exitToTitle(): void {
    this.setPaused(false);
    this.audio.stopBgm();
    if (this.scene.isActive(SCENE_KEYS.HUD)) {
      this.scene.stop(SCENE_KEYS.HUD);
    }
    this.scene.start(SCENE_KEYS.MAIN_MENU);
  }

  private buildTelemetry(): DebugTelemetry {
    const obs = this.core.getAiObservation();
    const snap = this.core.getSnapshot();
    const loadedAssets =
      (this.game.registry.get(REGISTRY_KEYS.ASSETS_LOADED_COUNT) as number | undefined) ?? 0;

    return {
      sceneKey: SCENE_KEYS.GAME,
      ready: true,
      roomId: obs.currentRoom.id,
      playerState: obs.self.state,
      x: obs.self.x,
      y: obs.self.y,
      hp: obs.self.hp,
      maxHp: obs.self.maxHp,
      stamina: obs.self.stamina,
      healCharges: obs.self.healCharges,
      abilities: [...obs.self.abilities],
      deaths: snap.stats.deaths,
      discoveredRoomsCount: obs.discoveredGraph.discoveredRooms.length,
      completed: snap.completed,
      endingType: this.lastEndingType,
      tick: obs.tick,
      checkpointId: obs.discoveredGraph.lastCheckpointId,
      bossActive: obs.discoveredGraph.bossFightActive,
      assetsLoadedCount: loadedAssets,
      fps: this.game.loop.actualFps,
      seed: snap.masterSeed,
      staminaDepletions: snap.stats.staminaDepletions,
      guardBreaks: snap.stats.guardBreaks,
    };
  }

  update(_time: number, delta: number): void {
    if (this.transitioningToEnding) return;

    if (!this.paused && this.inputAdapter) {
      this.inputAdapter.sampleFrame();
      const clampedDeltaSec = Math.min(delta, 100) / 1000;
      this.accumulator += clampedDeltaSec;

      while (this.accumulator + 1e-6 >= FIXED_DT) {
        this.accumulator = Math.max(0, this.accumulator - FIXED_DT);
        const input = this.inputAdapter.consumeStepInput();
        const result = this.core.step(input);
        const obs = this.core.getAiObservation();

        this.audio.handleCoreTickAudio(
          result.events,
          this.prevPlayerState,
          obs.self.state,
          this.prevEnemyStates,
          obs.visibleEntities.enemies,
          this.prevBossState,
          obs.visibleEntities.boss,
        );

        this.handleTickEffects(result.events, obs);
        this.prevPlayerState = obs.self.state;
        this.prevEnemyStates.clear();
        for (const e of obs.visibleEntities.enemies) {
          this.prevEnemyStates.set(e.id, e.aiState);
        }
        this.prevBossState = obs.visibleEntities.boss?.aiState ?? null;

        if (result.completed) {
          this.handleGameCompleted(result.events);
          return;
        }
      }
    }

    const obs = this.core.getAiObservation();
    if (obs.currentRoom.id !== this.renderedRoomId) {
      this.rebuildRoomVisuals(obs.currentRoom, obs);
      this.hudScene?.showRoomBanner(obs.currentRoom.name, obs.currentRoom.region);
      this.updateBgm(obs);
    }

    this.syncVisuals(obs);
  }

  private handleTickEffects(events: readonly GameEvent[], obs: AiObservation): void {
    // Player attack FX
    if (
      (obs.self.state === 'LightAttack' && obs.self.stateTicks === 5) ||
      (obs.self.state === 'HeavyAttack' && obs.self.stateTicks === 14)
    ) {
      if (this.lastAttackFxTick !== obs.tick) {
        this.lastAttackFxTick = obs.tick;
        const isHeavy = obs.self.state === 'HeavyAttack';
        const fxX =
          obs.self.facing === 1 ? obs.self.x + obs.self.w + 18 : obs.self.x - 18;
        const fxY = obs.self.y + obs.self.h * 0.45;
        const fx = this.add
          .sprite(fxX, fxY, 'fx_sheet')
          .setFlipX(obs.self.facing === -1)
          .setScale(isHeavy ? 1.5 : 1.15);
        this.fxLayer.add(fx);
        fx.play(isHeavy ? 'fx_heavy' : 'fx_slash');
        fx.once(Phaser.Animations.Events.ANIMATION_COMPLETE, () => fx.destroy());
        if (isHeavy) {
          this.cameras.main.shake(90, 0.004);
        }
      }
    }

    // Dodge / Shadow Dash ghost trail
    if (
      (obs.self.state === 'AbilityAction' || obs.self.state === 'Dodge') &&
      obs.tick - this.lastShadowAfterimageTick >= 3
    ) {
      this.lastShadowAfterimageTick = obs.tick;
      const ghost = this.add
        .sprite(obs.self.x + obs.self.w * 0.5, obs.self.y + obs.self.h, 'player', 44)
        .setOrigin(0.5, 42 / 48)
        .setFlipX(obs.self.facing === -1)
        .setAlpha(0.45)
        .setTint(obs.self.state === 'AbilityAction' ? 0x805ad5 : 0x8899aa);
      this.fxLayer.add(ghost);
      this.tweens.add({
        targets: ghost,
        alpha: 0,
        duration: 220,
        onComplete: () => ghost.destroy(),
      });
    }

    let shouldAutoSave = false;
    for (const ev of events) {
      if (
        ev.type === 'CHECKPOINT_ACTIVATED' ||
        ev.type === 'BOSS_DEFEATED' ||
        ev.type === 'ABILITY_UNLOCKED' ||
        ev.type === 'ROOM_DISCOVERED' ||
        ev.type === 'SHORTCUT_UNLOCKED' ||
        ev.type === 'RELIC_COLLECTED'
      ) {
        shouldAutoSave = true;
      }

      if (ev.type === 'PLAYER_DAMAGED' && ev.payload.amount > 0) {
        this.cameras.main.shake(120, ev.payload.blocked ? 0.003 : 0.007);
      } else if (ev.type === 'PLAYER_HEALED') {
        const healFx = this.add
          .sprite(obs.self.x + obs.self.w * 0.5, obs.self.y + obs.self.h * 0.5, 'fx_sheet')
          .setScale(1.3);
        this.fxLayer.add(healFx);
        healFx.play('fx_heal');
        healFx.once(Phaser.Animations.Events.ANIMATION_COMPLETE, () => healFx.destroy());
      } else if (ev.type === 'BOSS_STARTED' || ev.type === 'BOSS_DEFEATED') {
        this.updateBgm(obs);
        this.cameras.main.shake(220, 0.009);
      } else if (ev.type === 'ENEMY_DEFEATED') {
        this.handleEnemyDeathVisual(ev.payload.enemyId);
      }
    }

    const notice = this.core.getLatestNotice();
    if (notice) {
      this.hudScene?.showNotice(notice);
      this.core.clearLatestNotice();
    }

    if (shouldAutoSave) {
      this.performSave();
    }
  }

  private handleEnemyDeathVisual(enemyId: string): void {
    const entry = this.enemySprites.get(enemyId);
    if (!entry) return;
    this.enemySprites.delete(enemyId);
    entry.hpBar.destroy();
    entry.telegraphBadge.destroy();
    entry.sprite.clearTint();
    entry.sprite.play(`${entry.type}_death`, true);
    this.tweens.add({
      targets: entry.sprite,
      alpha: 0,
      delay: 320,
      duration: 280,
      onComplete: () => entry.sprite.destroy(),
    });
  }

  private handleGameCompleted(events: readonly GameEvent[]): void {
    this.transitioningToEnding = true;
    const completedEv = events.find((e) => e.type === 'GAME_COMPLETED');
    const snap = this.core.getSnapshot();
    const endingType: EndingType =
      completedEv && completedEv.type === 'GAME_COMPLETED'
        ? completedEv.payload.endingType
        : snap.collectedRelics.length >= 2 && snap.loreReadIds.length >= 6
          ? 'true_ember'
          : 'normal';
    this.lastEndingType = endingType;

    this.performSave();

    const summary: EndingSummary = {
      endingType,
      durationTicks: snap.tick,
      deaths: snap.stats.deaths,
      roomsDiscovered: snap.discoveredRooms.length,
      relicsCollected: snap.collectedRelics.length,
      loreRead: snap.loreReadIds.length,
      bossesDefeated: snap.defeatedBosses.length,
      seed: snap.masterSeed,
    };
    this.game.registry.set(REGISTRY_KEYS.ENDING_SUMMARY, summary);

    this.cameras.main.fadeOut(450, 8, 5, 12);
    this.time.delayedCall(480, () => {
      if (this.scene.isActive(SCENE_KEYS.HUD)) {
        this.scene.stop(SCENE_KEYS.HUD);
      }
      this.scene.start(SCENE_KEYS.ENDING, summary);
    });
  }

  private updateBgm(obs: AiObservation): void {
    if (obs.discoveredGraph.bossFightActive) {
      this.audio.playBgm('bgm_boss');
    } else {
      this.audio.playBgm('bgm_explore', obs.currentRoom.region);
    }
  }

  private rebuildRoomVisuals(room: ObservedRoomView, obs: AiObservation): void {
    this.renderedRoomId = room.id;
    this.roomLayer.removeAll(true);
    this.propsLayer.removeAll(true);
    this.fxLayer.removeAll(true);
    this.shadowGateVisuals = [];
    this.bossGateVisuals = [];
    this.checkpointSprites.clear();
    this.leverSprites.clear();
    this.relicSprites.clear();

    // Clear enemy/boss/projectile sprites from previous room
    for (const entry of this.enemySprites.values()) {
      entry.sprite.destroy();
      entry.hpBar.destroy();
      entry.telegraphBadge.destroy();
    }
    this.enemySprites.clear();

    if (this.bossSprite) {
      this.bossSprite.destroy();
      this.bossSprite = null;
    }
    if (this.bossTelegraphBadge) {
      this.bossTelegraphBadge.destroy();
      this.bossTelegraphBadge = null;
    }
    this.bossIdRendered = null;

    for (const p of this.projectileSprites.values()) {
      p.destroy();
    }
    this.projectileSprites.clear();

    // Camera bounds & parallax region tint
    this.cameras.main.setBounds(0, 0, room.width, room.height);
    const tint = REGION_BG_TINT[room.region];
    this.bgFar.setTint(tint);
    this.bgMid.setTint(tint);
    this.bgNear.setTint(tint);

    const tileSet = REGION_TILE_SET[room.region];

    // Subtle Gothic architectural backdrop motifs
    for (let x = 96; x < room.width - 96; x += 192) {
      if (room.region === 'crimson_cathedral' || room.region === 'ashen_chapel') {
        const glass = this.add
          .image(x, 128, 'tileset_gothic', TILE_INDICES.stainedGlass)
          .setScale(2)
          .setAlpha(0.32);
        this.roomLayer.add(glass);
      } else if (room.region === 'silent_catacombs') {
        const chain = this.add
          .tileSprite(x, 32, 32, 128, 'tileset_gothic', TILE_INDICES.hangingChain)
          .setOrigin(0.5, 0)
          .setAlpha(0.45);
        this.roomLayer.add(chain);
      } else if (room.region === 'ashen_castle') {
        const banner = this.add
          .image(x, 96, 'tileset_gothic', TILE_INDICES.crimsonBanner)
          .setScale(1.5)
          .setAlpha(0.45);
        this.roomLayer.add(banner);
      }
    }

    // Platforms & special gates
    for (const plat of room.platforms) {
      if (plat.shadowGate) {
        const gate = this.add
          .tileSprite(plat.x, plat.y, Math.max(16, plat.w), plat.h, 'tileset_gothic', TILE_INDICES.shadowVeilGate)
          .setOrigin(0, 0);
        this.roomLayer.add(gate);
        this.shadowGateVisuals.push(gate);
      } else if (plat.hiddenWall) {
        const hidden = this.add
          .tileSprite(plat.x, plat.y, plat.w, plat.h, 'tileset_gothic', TILE_INDICES.crackedHiddenWall)
          .setOrigin(0, 0)
          .setAlpha(0.85);
        this.roomLayer.add(hidden);
      } else if (plat.oneWay) {
        const rafterTile =
          room.region === 'ashen_castle' || room.region === 'crimson_cathedral'
            ? TILE_INDICES.ironRafterOneWay
            : TILE_INDICES.woodRafterOneWay;
        const rafter = this.add
          .tileSprite(plat.x, plat.y, plat.w, Math.max(16, plat.h), 'tileset_gothic', rafterTile)
          .setOrigin(0, 0);
        this.roomLayer.add(rafter);
      } else {
        // Solid masonry block
        if (plat.y >= 32 && plat.h >= 16 && plat.w > plat.h) {
          const topStrip = this.add
            .tileSprite(plat.x, plat.y, plat.w, Math.min(32, plat.h), 'tileset_gothic', tileSet.top)
            .setOrigin(0, 0);
          this.roomLayer.add(topStrip);
          if (plat.h > 32) {
            const body = this.add
              .tileSprite(plat.x, plat.y + 32, plat.w, plat.h - 32, 'tileset_gothic', tileSet.solid)
              .setOrigin(0, 0);
            this.roomLayer.add(body);
          }
        } else {
          const block = this.add
            .tileSprite(plat.x, plat.y, plat.w, plat.h, 'tileset_gothic', tileSet.solid)
            .setOrigin(0, 0);
          this.roomLayer.add(block);
        }
      }
    }

    // Hazard pits (broken bridge chasm glow)
    for (const pit of room.hazardPits) {
      const glow = this.add
        .rectangle(pit.x + pit.w * 0.5, pit.y + pit.h * 0.5, pit.w, pit.h, 0x3b0c14, 0.72);
      this.roomLayer.add(glow);
    }

    // Exit indicators & boss gate bars
    for (const exit of room.exits) {
      if (exit.lockedDuringBoss) {
        const bars = this.add
          .tileSprite(exit.x, exit.y, Math.max(16, exit.w), exit.h, 'tileset_gothic', TILE_INDICES.bossGateBars)
          .setOrigin(0, 0);
        this.roomLayer.add(bars);
        this.bossGateVisuals.push(bars);
      }
      if (exit.requiresAbility === 'shadow_dash') {
        const veil = this.add
          .tileSprite(exit.x, exit.y, Math.max(16, exit.w), exit.h, 'tileset_gothic', TILE_INDICES.shadowVeilGate)
          .setOrigin(0, 0)
          .setAlpha(0.75);
        this.roomLayer.add(veil);
        this.shadowGateVisuals.push(veil);
      }
    }

    // Interactive Props: Checkpoints, Lore Tablets, Levers, Shrines, Relics, NPCs
    for (const cp of room.checkpoints) {
      const torch = this.add
        .image(cp.x - 28, cp.y - 44, 'tileset_gothic', TILE_INDICES.wallTorch)
        .setOrigin(0.5);
      this.propsLayer.add(torch);

      const cpSprite = this.add
        .sprite(cp.x, cp.y, 'npcs_props', NPCS_PROPS_FRAMES.checkpointUnlit)
        .setOrigin(0.5, 1)
        .setScale(1.25);
      this.propsLayer.add(cpSprite);
      this.checkpointSprites.set(cp.id, cpSprite);
    }

    for (const tablet of room.loreTablets) {
      const sp = this.add
        .sprite(tablet.x, tablet.y, 'npcs_props', NPCS_PROPS_FRAMES.loreTablet)
        .setOrigin(0.5, 1);
      this.propsLayer.add(sp);
    }

    for (const lever of room.levers) {
      const unlocked = obs.discoveredGraph.unlockedShortcuts.includes(lever.shortcutId);
      const sp = this.add
        .sprite(
          lever.x,
          lever.y,
          'npcs_props',
          unlocked ? NPCS_PROPS_FRAMES.leverOn : NPCS_PROPS_FRAMES.leverOff,
        )
        .setOrigin(0.5, 1);
      this.propsLayer.add(sp);
      this.leverSprites.set(lever.id, sp);
    }

    for (const shrine of room.shrines) {
      const sp = this.add
        .sprite(shrine.x, shrine.y, 'npcs_props', NPCS_PROPS_FRAMES.abilityShrine)
        .setOrigin(0.5, 1)
        .setScale(1.3);
      this.propsLayer.add(sp);
    }

    for (const relic of room.relics) {
      const frame =
        relic.id === 'relic_crimson_heart'
          ? NPCS_PROPS_FRAMES.crimsonRelic
          : NPCS_PROPS_FRAMES.emberFlaskRelic;
      const sp = this.add.sprite(relic.x, relic.y - 6, 'npcs_props', frame).setOrigin(0.5, 1);
      this.tweens.add({
        targets: sp,
        y: relic.y - 12,
        duration: 1100,
        yoyo: true,
        repeat: -1,
        ease: 'Sine.easeInOut',
      });
      this.propsLayer.add(sp);
      this.relicSprites.set(relic.id, sp);
    }

    for (const npc of room.npcs) {
      const frame =
        npc.id === 'npc_pilgrim_elara'
          ? NPCS_PROPS_FRAMES.pilgrimElara
          : npc.id === 'npc_ashen_scribe'
            ? NPCS_PROPS_FRAMES.ashenScribe
            : NPCS_PROPS_FRAMES.hollowKnightNpc;
      const sp = this.add
        .sprite(npc.x, npc.y, 'npcs_props', frame)
        .setOrigin(0.5, 1)
        .setScale(1.35);
      this.propsLayer.add(sp);
    }
  }

  private syncVisuals(obs: AiObservation): void {
    const cam = this.cameras.main;
    this.bgFar.tilePositionX = cam.scrollX * 0.08;
    this.bgMid.tilePositionX = cam.scrollX * 0.2;
    this.bgNear.tilePositionX = cam.scrollX * 0.35;

    // 1. Player sprite
    const self = obs.self;
    this.playerSprite.setPosition(self.x + self.w * 0.5, self.y + self.h);
    this.playerSprite.setFlipX(self.facing === -1);
    this.playerSprite.play(`player_${self.state}`, true);

    if (self.state === 'AbilityAction') {
      this.playerSprite.setTint(0x9a75ff);
      this.playerSprite.setAlpha(0.92);
    } else if (self.state === 'Hit') {
      this.playerSprite.setTint(0xff6b7a);
      this.playerSprite.setAlpha(1);
    } else if (self.invulnTicks > 0 && self.state !== 'Death') {
      this.playerSprite.clearTint();
      this.playerSprite.setAlpha(obs.tick % 4 < 2 ? 0.52 : 0.95);
    } else {
      this.playerSprite.clearTint();
      this.playerSprite.setAlpha(1);
    }

    // 2. Shadow gates & boss gates & props
    const hasDash = self.abilities.includes('shadow_dash');
    for (const gate of this.shadowGateVisuals) {
      gate.setAlpha(hasDash ? 0.22 : 0.85);
    }
    for (const bars of this.bossGateVisuals) {
      bars.setVisible(obs.discoveredGraph.bossFightActive);
    }

    for (const [cpId, sp] of this.checkpointSprites.entries()) {
      if (obs.discoveredGraph.lastCheckpointId === cpId) {
        sp.play('prop_checkpoint_lit', true);
      } else {
        sp.anims.stop();
        sp.setFrame(NPCS_PROPS_FRAMES.checkpointUnlit);
      }
    }

    for (const lever of obs.currentRoom.levers) {
      const sp = this.leverSprites.get(lever.id);
      if (sp) {
        const on = obs.discoveredGraph.unlockedShortcuts.includes(lever.shortcutId);
        sp.setFrame(on ? NPCS_PROPS_FRAMES.leverOn : NPCS_PROPS_FRAMES.leverOff);
      }
    }

    for (const [relicId, sp] of this.relicSprites.entries()) {
      sp.setVisible(!obs.discoveredGraph.collectedRelics.includes(relicId as typeof obs.discoveredGraph.collectedRelics[number]));
    }

    // 3. Interact prompt near player
    this.updateInteractPrompt(obs);

    // 4. Enemies
    this.syncEnemies(obs);

    // 5. Boss
    this.syncBoss(obs.visibleEntities.boss, obs.tick);

    // 6. Projectiles & Ember Rain warning beams
    this.syncProjectiles(obs);
  }

  private updateInteractPrompt(obs: AiObservation): void {
    const px = obs.self.x + obs.self.w * 0.5;
    const py = obs.self.y + obs.self.h;
    let target: { x: number; y: number; label: string } | null = null;

    for (const cp of obs.currentRoom.checkpoints) {
      if (Math.abs(px - cp.x) <= 52 && Math.abs(py - cp.y) <= 56) {
        target = { x: cp.x, y: cp.y - 46, label: '[E / F] Rest' };
        break;
      }
    }
    if (!target) {
      for (const s of obs.currentRoom.shrines) {
        if (Math.abs(px - s.x) <= 52 && Math.abs(py - s.y) <= 56) {
          target = { x: s.x, y: s.y - 46, label: '[E / F] Shrine' };
          break;
        }
      }
    }
    if (!target) {
      for (const l of obs.currentRoom.levers) {
        if (Math.abs(px - l.x) <= 52 && Math.abs(py - l.y) <= 56) {
          target = { x: l.x, y: l.y - 40, label: '[E / F] Lever' };
          break;
        }
      }
    }
    if (!target) {
      for (const r of obs.currentRoom.relics) {
        if (Math.abs(px - r.x) <= 52 && Math.abs(py - r.y) <= 56) {
          target = { x: r.x, y: r.y - 40, label: '[E / F] Relic' };
          break;
        }
      }
    }
    if (!target) {
      for (const t of obs.currentRoom.loreTablets) {
        if (Math.abs(px - t.x) <= 52 && Math.abs(py - t.y) <= 56) {
          target = { x: t.x, y: t.y - 40, label: '[E / F] Read' };
          break;
        }
      }
    }
    if (!target) {
      for (const n of obs.currentRoom.npcs) {
        if (Math.abs(px - n.x) <= 60 && Math.abs(py - n.y) <= 60) {
          target = { x: n.x, y: n.y - 48, label: '[E / F] Talk' };
          break;
        }
      }
    }

    if (target && obs.self.state !== 'Death') {
      this.interactPromptText.setPosition(target.x, target.y).setText(target.label).setVisible(true);
    } else {
      this.interactPromptText.setVisible(false);
    }
  }

  private syncEnemies(obs: AiObservation): void {
    const aliveIds = new Set<string>();

    for (const enemy of obs.visibleEntities.enemies) {
      aliveIds.add(enemy.id);
      let entry = this.enemySprites.get(enemy.id);
      if (!entry) {
        const sprite = this.add
          .sprite(0, 0, enemy.type, 0)
          .setOrigin(0.5, 42 / 48)
          .setDepth(17);
        const hpBar = this.add.graphics().setDepth(19);
        const telegraphBadge = this.add
          .text(0, 0, '!', {
            fontFamily: FONT_FAMILY,
            fontSize: '14px',
            fontStyle: 'bold',
            color: '#ff4d6d',
          })
          .setOrigin(0.5, 1)
          .setDepth(21)
          .setVisible(false);
        this.entitiesLayer.add([sprite, hpBar, telegraphBadge]);
        entry = { sprite, hpBar, telegraphBadge, type: enemy.type };
        this.enemySprites.set(enemy.id, entry);
      }

      entry.sprite.setPosition(enemy.x + enemy.w * 0.5, enemy.y + enemy.h);
      entry.sprite.setFlipX(enemy.facing === -1);

      const animSuffix =
        enemy.aiState === 'telegraph'
          ? 'telegraph'
          : enemy.aiState === 'attack'
            ? 'attack'
            : enemy.aiState === 'stagger'
              ? 'hit'
              : (enemy.aiState === 'patrol' || enemy.aiState === 'chase') && Math.abs(enemy.vx) > 5
                ? 'move'
                : 'idle';
      entry.sprite.play(`${enemy.type}_${animSuffix}`, true);

      if (enemy.hitFlashTicks > 0) {
        entry.sprite.setTint(0xffaaaa);
      } else if (enemy.aiState === 'telegraph') {
        entry.sprite.setTint(obs.tick % 6 < 3 ? 0xff6666 : 0xffcc66);
      } else {
        entry.sprite.clearTint();
      }

      entry.telegraphBadge
        .setPosition(enemy.x + enemy.w * 0.5, enemy.y - 6)
        .setVisible(enemy.aiState === 'telegraph');

      entry.hpBar.clear();
      if (enemy.hp < enemy.maxHp) {
        const bw = 32;
        const bx = enemy.x + enemy.w * 0.5 - bw * 0.5;
        const by = enemy.y - 8;
        entry.hpBar.fillStyle(0x1f0b11, 0.9);
        entry.hpBar.fillRect(bx, by, bw, 4);
        entry.hpBar.fillStyle(0xd9384d, 1);
        entry.hpBar.fillRect(bx, by, Math.round(bw * (enemy.hp / enemy.maxHp)), 4);
      }
    }

    // Clean up any leftover enemy sprites not already handled by death tween
    for (const [id, entry] of this.enemySprites.entries()) {
      if (!aliveIds.has(id)) {
        entry.sprite.destroy();
        entry.hpBar.destroy();
        entry.telegraphBadge.destroy();
        this.enemySprites.delete(id);
      }
    }
  }

  private syncBoss(boss: BossRuntimeState | null, tick: number): void {
    if (!boss) {
      if (this.bossSprite) {
        this.bossSprite.destroy();
        this.bossSprite = null;
      }
      if (this.bossTelegraphBadge) {
        this.bossTelegraphBadge.destroy();
        this.bossTelegraphBadge = null;
      }
      this.bossIdRendered = null;
      return;
    }

    if (!this.bossSprite || this.bossIdRendered !== boss.id) {
      this.bossSprite?.destroy();
      this.bossTelegraphBadge?.destroy();

      const originY = boss.id === 'ashen_king' ? 88 / 96 : 72 / 80;
      this.bossSprite = this.add
        .sprite(0, 0, boss.id, 0)
        .setOrigin(0.5, originY)
        .setDepth(18);
      this.bossTelegraphBadge = this.add
        .text(0, 0, '!!', {
          fontFamily: FONT_FAMILY,
          fontSize: '16px',
          fontStyle: 'bold',
          color: '#ffbe4f',
        })
        .setOrigin(0.5, 1)
        .setDepth(22)
        .setVisible(false);
      this.entitiesLayer.add([this.bossSprite, this.bossTelegraphBadge]);
      this.bossIdRendered = boss.id;
    }

    this.bossSprite.setPosition(boss.x + boss.w * 0.5, boss.y + boss.h);
    this.bossSprite.setFlipX(boss.facing === -1);

    const animSuffix =
      boss.aiState === 'defeated'
        ? 'death'
        : boss.aiState === 'phase_transition'
          ? 'phase2'
          : boss.aiState === 'telegraph'
            ? 'telegraph'
            : boss.aiState === 'attack'
              ? 'attack'
              : boss.aiState === 'approach' && Math.abs(boss.vx) > 5
                ? 'move'
                : 'idle';
    this.bossSprite.play(`${boss.id}_${animSuffix}`, true);

    if (boss.hitFlashTicks > 0) {
      this.bossSprite.setTint(0xffbbbb);
    } else if (boss.aiState === 'telegraph') {
      this.bossSprite.setTint(tick % 6 < 3 ? 0xff7755 : 0xffcc55);
    } else if (boss.phase === 2 && boss.aiState !== 'defeated') {
      this.bossSprite.setTint(0xffc2b8);
    } else {
      this.bossSprite.clearTint();
    }

    if (this.bossTelegraphBadge) {
      this.bossTelegraphBadge
        .setPosition(boss.x + boss.w * 0.5, boss.y - 10)
        .setVisible(boss.aiState === 'telegraph');
    }
  }

  private syncProjectiles(obs: AiObservation): void {
    const activeIds = new Set<string>();
    this.emberRainBeams.clear();

    for (const proj of obs.visibleEntities.projectiles) {
      if (proj.delayTicks > 0) {
        // Draw telegraphed vertical strike lane before ember_spear drops
        this.emberRainBeams.fillStyle(0xff8c3b, 0.28);
        this.emberRainBeams.fillRect(proj.x, proj.y, proj.w, 400);
        this.emberRainBeams.lineStyle(1, 0xffd27a, 0.8);
        this.emberRainBeams.strokeRect(proj.x, proj.y, proj.w, 400);
        continue;
      }

      activeIds.add(proj.id);
      let sp = this.projectileSprites.get(proj.id);
      if (!sp) {
        sp = this.add.sprite(0, 0, 'fx_sheet').setDepth(21);
        const animKey =
          proj.kind === 'arrow'
            ? 'fx_arrow'
            : proj.kind === 'blood_orb'
              ? 'fx_blood_orb'
              : proj.kind === 'ember_spear'
                ? 'fx_ember_spear'
                : 'fx_cinder_wave';
        sp.play(animKey);
        if (proj.kind === 'shockwave') {
          sp.setTint(0xff4d6d);
        }
        this.fxLayer.add(sp);
        this.projectileSprites.set(proj.id, sp);
      }

      sp.setPosition(proj.x + proj.w * 0.5, proj.y + proj.h * 0.5);
      sp.setFlipX(proj.vx < 0);
    }

    for (const [id, sp] of this.projectileSprites.entries()) {
      if (!activeIds.has(id)) {
        sp.destroy();
        this.projectileSprites.delete(id);
      }
    }
  }
}
