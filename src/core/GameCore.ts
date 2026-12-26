import { createBalanceConfig, FIXED_DT, type BalanceConfig } from './config/balance.js';
import { rectsOverlap, stepBodyPhysics } from './combat/collision.js';
import { createBossFromSpawn, getBossAttackHitbox, stepBossAi } from './entities/BossAi.js';
import { createEnemyFromSpawn, getEnemyAttackHitbox, stepEnemyAi } from './entities/EnemyAi.js';
import {
  getPlayerAttackHitbox,
  isPlayerInvulnerable,
  stepPlayerFsm,
} from './entities/PlayerFsm.js';
import { SeededRng } from './rng/SeededRng.js';
import type {
  AbilityId,
  BossId,
  CheckpointId,
  EndingType,
  LoreId,
  NpcId,
  Rect,
  RelicId,
  RoomId,
  ShortcutId,
} from './types/common.js';
import type {
  BossRuntimeState,
  EnemyRuntimeState,
  PlayerRuntimeState,
  ProjectileState,
} from './types/entities.js';
import type { GameEvent } from './types/events.js';
import type { PlayerInput } from './types/input.js';
import type {
  AiObservation,
  CoreStats,
  DialogueNotice,
  DiscoveredRoomGraphNode,
  GameSnapshot,
  SimulationConfig,
  StepResult,
} from './types/snapshot.js';
import type { RoomDef } from './types/world.js';
import { fnv1aHex } from './world/SaveManager.js';
import { ALL_ROOM_IDS, CHECKPOINT_INDEX, ROOM_DATA } from './world/worldData.js';
import { WorldGraph } from './world/WorldGraph.js';

export class GameCore {
  private readonly config: SimulationConfig;
  private readonly balance: BalanceConfig;

  private masterRng: SeededRng;
  private envRng: SeededRng;
  private combatRng: SeededRng;

  private tick = 0;
  private eventSeq = 0;
  private currentRoomId: RoomId;
  private lastCheckpointId: CheckpointId = 'cp_village';
  private discoveredRooms: RoomId[] = [];
  private unlockedShortcuts: ShortcutId[] = [];
  private defeatedBosses: BossId[] = [];
  private collectedRelics: RelicId[] = [];
  private loreReadIds: LoreId[] = [];
  private talkedNpcIds: NpcId[] = [];
  private secretsFound: string[] = [];

  private bossFightActive = false;
  private bossStartedTick = 0;
  private victoryBeatTicks = 0;
  private completed = false;
  private gameOver = false;
  private nextProjectileSeq = 1;

  private player: PlayerRuntimeState;
  private enemiesByRoom: Record<RoomId, EnemyRuntimeState[]>;
  private activeBoss: BossRuntimeState | null = null;
  private projectiles: ProjectileState[] = [];
  private stats: CoreStats;

  private latestNotice: DialogueNotice | null = null;
  private pendingEvents: GameEvent[] = [];

  constructor(config: SimulationConfig) {
    this.config = { ...config };
    this.balance = createBalanceConfig(config.balanceOverrides, config.paramVariantId);

    this.masterRng = SeededRng.fromStream(config.masterSeed, 'master', config.paramVariantId);
    this.envRng = SeededRng.fromStream(config.masterSeed, 'environment', config.paramVariantId);
    this.combatRng = SeededRng.fromStream(config.masterSeed, 'combat', config.paramVariantId);

    const startRoomId: RoomId = config.startingRoomId ?? 'fv_outskirts';
    this.currentRoomId = startRoomId;

    const startRoom = WorldGraph.getRoom(startRoomId);
    const defaultSpawn = startRoom.checkpoints[0]
      ? { x: startRoom.checkpoints[0].spawnX, y: startRoom.checkpoints[0].spawnY }
      : { x: 120, y: startRoom.height - 64 };

    this.player = {
      x: defaultSpawn.x - this.balance.player.width * 0.5,
      y: defaultSpawn.y - this.balance.player.height,
      vx: 0,
      vy: 0,
      w: this.balance.player.width,
      h: this.balance.player.height,
      facing: 1,
      hp: this.balance.player.maxHp,
      maxHp: this.balance.player.maxHp,
      stamina: this.balance.player.maxStamina,
      maxStamina: this.balance.player.maxStamina,
      staminaRegenDelayTicks: 0,
      healCharges: this.balance.player.baseHealCharges,
      maxHealCharges: this.balance.player.baseHealCharges,
      state: 'Idle',
      stateTicks: 0,
      grounded: true,
      coyoteTicks: this.balance.physics.coyoteTicks,
      jumpBufferTicks: 0,
      dropThroughTicks: 0,
      airJumpUsed: false,
      airDashUsed: false,
      dodgeCooldownTicks: 0,
      shadowDashCooldownTicks: 0,
      invulnTicks: 0,
      parryTicks: 0,
      attackHitApplied: false,
      healApplied: false,
      hitStunDuration: this.balance.player.hitStunTicks,
      respawnTimerTicks: 0,
      abilities: [],
    };

    this.stats = {
      deaths: 0,
      damageTaken: 0,
      damageDealt: 0,
      healsUsed: 0,
      staminaDepletions: 0,
      guardBreaks: 0,
      totalRoomTransitions: 0,
      enemiesDefeated: 0,
      parriesLanded: 0,
      shadowDashesUsed: 0,
      doubleJumpsUsed: 0,
    };

    this.enemiesByRoom = this.createInitialEnemiesByRoom();
    this.discoveredRooms.push(startRoomId);
    if (startRoom.checkpoints[0]) {
      this.lastCheckpointId = startRoom.checkpoints[0].id;
    }
    this.enterRoomSetup(startRoomId, false);
  }

  private createInitialEnemiesByRoom(): Record<RoomId, EnemyRuntimeState[]> {
    const map = {} as Record<RoomId, EnemyRuntimeState[]>;
    for (const roomId of ALL_ROOM_IDS) {
      const room = ROOM_DATA[roomId];
      map[roomId] = room.enemies
        .map((spawn) => createEnemyFromSpawn(spawn, roomId, this.balance))
        .sort((a, b) => a.id.localeCompare(b.id));
    }
    return map;
  }

  private respawnRoomEnemies(): void {
    this.enemiesByRoom = this.createInitialEnemiesByRoom();
  }

  private emit<T extends GameEvent['type']>(
    type: T,
    payload: Extract<GameEvent, { type: T }>['payload'],
  ): void {
    this.eventSeq += 1;
    this.pendingEvents.push({
      seq: this.eventSeq,
      tick: this.tick,
      type,
      payload,
    } as GameEvent);
  }

  getBalance(): Readonly<BalanceConfig> {
    return this.balance;
  }

  getSimulationConfig(): Readonly<SimulationConfig> {
    return this.config;
  }

  getCurrentRoom(): RoomDef {
    return WorldGraph.getRoom(this.currentRoomId);
  }

  getTick(): number {
    return this.tick;
  }

  getLatestNotice(): DialogueNotice | null {
    return this.latestNotice;
  }

  clearLatestNotice(): void {
    this.latestNotice = null;
  }

  getEnvironmentRng(): SeededRng {
    return this.envRng;
  }

  getMasterRng(): SeededRng {
    return this.masterRng;
  }

  private enterRoomSetup(roomId: RoomId, countTransition: boolean): void {
    const room = WorldGraph.getRoom(roomId);
    this.currentRoomId = roomId;
    this.projectiles = [];

    if (countTransition) {
      this.stats.totalRoomTransitions += 1;
    }

    if (!this.discoveredRooms.includes(roomId)) {
      this.discoveredRooms.push(roomId);
      this.emit('ROOM_DISCOVERED', {
        roomId,
        region: room.region,
        discoveredCount: this.discoveredRooms.length,
      });
    }

    if (room.isSecret && !this.secretsFound.includes(roomId)) {
      this.secretsFound.push(roomId);
      this.emit('SECRET_FOUND', {
        roomId,
        secretId: roomId,
      });
    }

    if (room.boss && !this.defeatedBosses.includes(room.boss.id)) {
      this.activeBoss = createBossFromSpawn(room.boss, roomId, this.balance);
      this.activeBoss.aiState = 'approach';
      this.activeBoss.startedTick = this.tick;
      this.bossFightActive = true;
      this.bossStartedTick = this.tick;
      this.emit('BOSS_STARTED', {
        roomId,
        bossId: room.boss.id,
        maxHp: this.activeBoss.maxHp,
      });
    } else {
      this.activeBoss = null;
      this.bossFightActive = false;
    }
  }

  step(input: PlayerInput): StepResult {
    this.pendingEvents = [];
    this.tick += 1;

    // Post-final-boss victory beat countdown
    if (this.victoryBeatTicks > 0 && !this.completed) {
      this.victoryBeatTicks -= 1;
      if (this.victoryBeatTicks === 0) {
        this.completed = true;
        const endingType: EndingType =
          this.collectedRelics.length >= 2 && this.loreReadIds.length >= 6
            ? 'true_ember'
            : 'normal';
        this.emit('GAME_COMPLETED', {
          endingType,
          durationTicks: this.tick,
          deaths: this.stats.deaths,
          roomsDiscovered: this.discoveredRooms.length,
        });
      }
      return {
        tick: this.tick,
        events: this.pendingEvents,
        completed: this.completed,
        gameOver: this.gameOver,
      };
    }

    if (this.completed) {
      return {
        tick: this.tick,
        events: this.pendingEvents,
        completed: true,
        gameOver: this.gameOver,
      };
    }

    const room = this.getCurrentRoom();

    // 1 & 2. Player FSM + Physics
    stepPlayerFsm(this.player, input, room, this.balance, {
      onStaminaDepleted: (action) => {
        this.stats.staminaDepletions += 1;
        this.emit('STAMINA_DEPLETED', { roomId: this.currentRoomId, action });
      },
      onHealApplied: (amount, hpAfter, chargesRemaining) => {
        this.stats.healsUsed += 1;
        this.emit('PLAYER_HEALED', {
          roomId: this.currentRoomId,
          amount,
          hpAfter,
          chargesRemaining,
        });
      },
      onShadowDashUsed: () => {
        this.stats.shadowDashesUsed += 1;
      },
      onDoubleJumpUsed: () => {
        this.stats.doubleJumpsUsed += 1;
      },
      onLanded: () => {
        // Hook for ambient dust / land audio triggers if observed
      },
    });

    // Hazard pits (e.g. Shattered Bridge chasm)
    if (room.hazardPits && this.player.state !== 'Death') {
      const pRect = this.getPlayerRect();
      for (const pit of room.hazardPits) {
        if (rectsOverlap(pRect, pit)) {
          this.applyHazardDamage(pit.damage, pit.id);
          if (this.player.hp > 0) {
            this.player.x = pit.safeX - this.player.w * 0.5;
            this.player.y = pit.safeY - this.player.h;
            this.player.vx = 0;
            this.player.vy = 0;
            this.player.grounded = true;
            this.player.invulnTicks = Math.max(this.player.invulnTicks, 30);
          }
          break;
        }
      }
    }

    // 3. Interactions & Exits (only when alive)
    if (this.player.state !== 'Death') {
      if (input.interactPressed) {
        this.handleInteractions(room);
      }
      this.handleExitTransitions(room);
    } else if (this.player.respawnTimerTicks === 0) {
      this.respawnAtCheckpoint();
    }

    // Refresh room reference after potential room transition
    const activeRoom = this.getCurrentRoom();

    // 4. Update active enemies (sorted ascending by id) & active boss
    const enemies = this.enemiesByRoom[activeRoom.id] ?? [];
    for (const enemy of enemies) {
      stepEnemyAi(
        enemy,
        this.player,
        activeRoom,
        this.balance,
        this.combatRng,
        (proj) => this.spawnProjectile(proj),
      );
    }

    if (this.activeBoss && this.activeBoss.roomId === activeRoom.id) {
      stepBossAi(
        this.activeBoss,
        this.player,
        activeRoom,
        this.balance,
        this.combatRng,
        (proj) => this.spawnProjectile(proj),
      );
    }

    // Step projectiles
    this.stepProjectiles(activeRoom);

    // 5. Resolve Combat
    this.resolveCombat(enemies);

    // 6. Softlock watchdog
    this.checkSoftlockWatchdog(activeRoom);

    return {
      tick: this.tick,
      events: this.pendingEvents,
      completed: this.completed,
      gameOver: this.gameOver,
    };
  }

  private getPlayerRect(): Rect {
    return {
      x: this.player.x,
      y: this.player.y,
      w: this.player.w,
      h: this.player.h,
    };
  }

  private handleInteractions(room: RoomDef): void {
    const px = this.player.x + this.player.w * 0.5;
    const py = this.player.y + this.player.h;

    for (const cp of room.checkpoints) {
      if (Math.abs(px - cp.x) <= 52 && Math.abs(py - cp.y) <= 56) {
        this.lastCheckpointId = cp.id;
        this.player.hp = this.player.maxHp;
        this.player.stamina = this.player.maxStamina;
        this.player.healCharges = this.player.maxHealCharges;
        this.respawnRoomEnemies();
        this.emit('CHECKPOINT_ACTIVATED', {
          checkpointId: cp.id,
          roomId: room.id,
        });
        this.latestNotice = {
          sourceType: 'checkpoint',
          title: cp.name,
          lines: ['Progress bound to the Ember Brazier. Vitals & flasks restored.'],
          tick: this.tick,
        };
        return;
      }
    }

    for (const shrine of room.shrines) {
      if (Math.abs(px - shrine.x) <= 52 && Math.abs(py - shrine.y) <= 56) {
        if (!this.player.abilities.includes(shrine.ability)) {
          this.player.abilities.push(shrine.ability);
          this.emit('ABILITY_UNLOCKED', {
            ability: shrine.ability,
            roomId: room.id,
            source: shrine.id,
          });
          this.latestNotice = {
            sourceType: 'ability',
            title: shrine.name,
            lines: ['Unlocked Ashen Leap! Press Jump again while airborne to double-jump.'],
            tick: this.tick,
          };
        }
        return;
      }
    }

    for (const lever of room.levers) {
      if (Math.abs(px - lever.x) <= 52 && Math.abs(py - lever.y) <= 56) {
        if (!this.unlockedShortcuts.includes(lever.shortcutId)) {
          this.unlockedShortcuts.push(lever.shortcutId);
          this.emit('SHORTCUT_UNLOCKED', {
            shortcutId: lever.shortcutId,
            roomId: room.id,
          });
          this.latestNotice = {
            sourceType: 'shortcut',
            title: lever.name,
            lines: ['Mechanism shifted — a shortcut gate has opened.'],
            tick: this.tick,
          };
        }
        return;
      }
    }

    for (const relic of room.relics) {
      if (Math.abs(px - relic.x) <= 52 && Math.abs(py - relic.y) <= 56) {
        if (!this.collectedRelics.includes(relic.id)) {
          this.collectedRelics.push(relic.id);
          this.player.maxHp += relic.maxHpBonus;
          this.player.hp = Math.min(this.player.maxHp, this.player.hp + relic.maxHpBonus);
          this.player.maxHealCharges += relic.healChargeBonus;
          this.player.healCharges += relic.healChargeBonus;
          this.emit('RELIC_COLLECTED', {
            relicId: relic.id,
            roomId: room.id,
          });
          this.latestNotice = {
            sourceType: 'relic',
            title: relic.name,
            lines: [relic.description],
            tick: this.tick,
          };
        }
        return;
      }
    }

    for (const tablet of room.loreTablets) {
      if (Math.abs(px - tablet.x) <= 52 && Math.abs(py - tablet.y) <= 56) {
        if (!this.loreReadIds.includes(tablet.id)) {
          this.loreReadIds.push(tablet.id);
        }
        this.emit('LORE_READ', {
          loreId: tablet.id,
          roomId: room.id,
        });
        this.latestNotice = {
          sourceType: 'lore',
          title: tablet.title,
          lines: [tablet.text],
          tick: this.tick,
        };
        return;
      }
    }

    for (const npc of room.npcs) {
      if (Math.abs(px - npc.x) <= 60 && Math.abs(py - npc.y) <= 60) {
        if (!this.talkedNpcIds.includes(npc.id)) {
          this.talkedNpcIds.push(npc.id);
        }
        this.emit('NPC_TALKED', {
          npcId: npc.id,
          roomId: room.id,
        });
        this.latestNotice = {
          sourceType: 'npc',
          title: npc.name,
          lines: npc.dialogue,
          tick: this.tick,
        };
        return;
      }
    }
  }

  private handleExitTransitions(room: RoomDef): void {
    const pRect = this.getPlayerRect();
    const progression = {
      abilities: new Set<AbilityId>(this.player.abilities),
      unlockedShortcuts: new Set<ShortcutId>(this.unlockedShortcuts),
      bossFightActive: this.bossFightActive,
    };

    for (const exit of room.exits) {
      if (!rectsOverlap(pRect, exit)) {
        continue;
      }
      if (!WorldGraph.isExitPassable(exit, progression)) {
        continue;
      }

      const targetRoom = WorldGraph.getRoom(exit.targetRoomId);
      this.player.x = Math.max(
        4,
        Math.min(targetRoom.width - this.player.w - 4, exit.spawnX - this.player.w * 0.5),
      );
      this.player.y = Math.max(4, exit.spawnY - this.player.h);
      this.player.vx = 0;
      this.player.vy = 0;
      this.player.grounded = true;
      this.player.coyoteTicks = this.balance.physics.coyoteTicks;
      this.player.airJumpUsed = false;
      this.player.airDashUsed = false;
      if (this.player.state === 'AbilityAction' || this.player.state === 'Dodge') {
        this.player.state = 'Idle';
        this.player.stateTicks = 0;
      }
      // Run one zero-gravity physics clamp so player is seated cleanly in target room
      stepBodyPhysics(this.player, targetRoom, {
        gravity: this.balance.physics.gravity,
        maxFallSpeed: this.balance.physics.maxFallSpeed,
        dt: FIXED_DT,
      });

      this.enterRoomSetup(exit.targetRoomId, true);
      return;
    }
  }

  private spawnProjectile(proj: Omit<ProjectileState, 'id'>): void {
    const id = `proj_${this.nextProjectileSeq}`;
    this.nextProjectileSeq += 1;
    this.projectiles.push({ id, ...proj });
  }

  private stepProjectiles(room: RoomDef): void {
    const kept: ProjectileState[] = [];
    for (const p of this.projectiles) {
      if (p.delayTicks > 0) {
        p.delayTicks -= 1;
        kept.push(p);
        continue;
      }
      p.x += p.vx * FIXED_DT;
      p.y += p.vy * FIXED_DT;
      p.ttlTicks -= 1;

      if (p.ttlTicks <= 0) continue;
      if (p.x + p.w < 0 || p.x > room.width || p.y > room.height || p.y + p.h < 0) {
        continue;
      }

      let hitSolid = false;
      for (const plat of room.platforms) {
        if (plat.oneWay || plat.hiddenWall || plat.shadowGate) continue;
        if (rectsOverlap(p, plat)) {
          hitSolid = true;
          break;
        }
      }
      if (!hitSolid) {
        kept.push(p);
      }
    }
    this.projectiles = kept;
  }

  private resolveCombat(enemies: EnemyRuntimeState[]): void {
    // A. Player attacks vs enemies & boss
    const playerAttack = getPlayerAttackHitbox(this.player, this.balance);
    if (playerAttack) {
      let landedAny = false;

      for (const enemy of enemies) {
        if (enemy.aiState === 'dead') continue;
        if (rectsOverlap(playerAttack.rect, enemy)) {
          landedAny = true;
          enemy.hp = Math.max(0, enemy.hp - playerAttack.damage);
          enemy.hitFlashTicks = 6;
          this.stats.damageDealt += playerAttack.damage;

          if (enemy.hp === 0) {
            enemy.aiState = 'dead';
            enemy.vx = 0;
            this.stats.enemiesDefeated += 1;
            this.emit('ENEMY_DEFEATED', {
              roomId: this.currentRoomId,
              enemyId: enemy.id,
              enemyType: enemy.type,
            });
          } else {
            enemy.poiseDamage += playerAttack.stagger;
            if (enemy.poiseDamage >= enemy.poise && enemy.aiState !== 'stagger') {
              enemy.aiState = 'stagger';
              enemy.stateTicks = 0;
              enemy.poiseDamage = 0;
            }
          }
        }
      }

      if (
        this.activeBoss &&
        this.activeBoss.aiState !== 'defeated' &&
        !this.activeBoss.invulnerable &&
        rectsOverlap(playerAttack.rect, this.activeBoss)
      ) {
        landedAny = true;
        const boss = this.activeBoss;
        boss.hp = Math.max(0, boss.hp - playerAttack.damage);
        boss.hitFlashTicks = 6;
        this.stats.damageDealt += playerAttack.damage;

        if (boss.phase === 2 && Math.abs(boss.x - this.player.x) < 100) {
          boss.consecutiveStaggerHits += 1;
        }

        if (boss.hp === 0) {
          this.handleBossDefeated(boss);
        } else if (
          playerAttack.isHeavy &&
          boss.staggerCooldownTicks === 0 &&
          boss.aiState !== 'attack' &&
          boss.aiState !== 'phase_transition'
        ) {
          boss.aiState = 'stagger';
          boss.stateTicks = 0;
        }
      }

      if (landedAny) {
        this.player.attackHitApplied = true;
      }
    }

    if (this.player.state === 'Death') {
      return;
    }

    const playerRect = this.getPlayerRect();

    // B. Enemy melee attacks vs Player
    for (const enemy of enemies) {
      const enemyAtk = getEnemyAttackHitbox(enemy, this.balance);
      if (!enemyAtk) continue;
      if (rectsOverlap(enemyAtk.rect, playerRect)) {
        const outcome = this.applyIncomingAttackToPlayer(
          enemyAtk.damage,
          enemy.id,
          enemy.x + enemy.w * 0.5,
          true,
        );
        if (outcome === 'parried') {
          enemy.aiState = 'stagger';
          enemy.stateTicks = 0;
          enemy.poiseDamage = 0;
        }
        if (outcome !== 'ignored') {
          enemy.attackHitApplied = true;
        }
      }
    }

    // C. Boss melee attacks vs Player
    if (this.activeBoss && this.activeBoss.aiState !== 'defeated') {
      const bossAtk = getBossAttackHitbox(this.activeBoss, this.balance);
      if (bossAtk && rectsOverlap(bossAtk.rect, playerRect)) {
        const outcome = this.applyIncomingAttackToPlayer(
          bossAtk.damage,
          this.activeBoss.id,
          this.activeBoss.x + this.activeBoss.w * 0.5,
          true,
        );
        if (outcome === 'parried' && this.activeBoss.staggerCooldownTicks === 0) {
          this.activeBoss.aiState = 'stagger';
          this.activeBoss.stateTicks = 0;
        }
        if (outcome !== 'ignored') {
          this.activeBoss.attackHitApplied = true;
        }
      }
    }

    // D. Active projectiles vs Player
    const remainingProjectiles: ProjectileState[] = [];
    for (const proj of this.projectiles) {
      if (proj.delayTicks === 0 && rectsOverlap(proj, playerRect)) {
        const outcome = this.applyIncomingAttackToPlayer(
          proj.damage,
          proj.sourceId,
          proj.x + proj.w * 0.5,
          false,
        );
        if (outcome === 'ignored') {
          remainingProjectiles.push(proj);
        }
      } else {
        remainingProjectiles.push(proj);
      }
    }
    this.projectiles = remainingProjectiles;
  }

  private handleBossDefeated(boss: BossRuntimeState): void {
    boss.aiState = 'defeated';
    boss.invulnerable = true;
    boss.vx = 0;
    this.bossFightActive = false;
    // Immediately clear all active boss projectiles/hazards
    this.projectiles = [];
    // Post-victory invulnerability prevents mutual-kill softlocks
    this.player.invulnTicks = Math.max(this.player.invulnTicks, 60);

    if (!this.defeatedBosses.includes(boss.id)) {
      this.defeatedBosses.push(boss.id);
    }

    this.emit('BOSS_DEFEATED', {
      roomId: this.currentRoomId,
      bossId: boss.id,
      durationTicks: Math.max(1, this.tick - this.bossStartedTick),
    });

    if (boss.id === 'crimson_paladin' && !this.player.abilities.includes('shadow_dash')) {
      this.player.abilities.push('shadow_dash');
      this.emit('ABILITY_UNLOCKED', {
        ability: 'shadow_dash',
        roomId: this.currentRoomId,
        source: 'crimson_paladin',
      });
      this.latestNotice = {
        sourceType: 'ability',
        title: 'Shadow Dash Unlocked',
        lines: [
          'The Crimson Paladin falls. Press Ability (K / Shift) to phase through Shadow Veils and attacks.',
        ],
        tick: this.tick,
      };
    } else if (boss.id === 'ashen_king') {
      this.victoryBeatTicks = 60;
    }
  }

  private applyIncomingAttackToPlayer(
    rawDamage: number,
    sourceId: string,
    sourceCenterX: number,
    isMelee: boolean,
  ): 'ignored' | 'parried' | 'blocked' | 'hit' {
    if (isPlayerInvulnerable(this.player, this.balance)) {
      return 'ignored';
    }

    const playerCenterX = this.player.x + this.player.w * 0.5;
    const attackFromRight = sourceCenterX >= playerCenterX;
    const facingThreat =
      (attackFromRight && this.player.facing === 1) ||
      (!attackFromRight && this.player.facing === -1);

    if (this.player.state === 'Block' && facingThreat) {
      // Check Parry Window
      if (isMelee && this.player.parryTicks <= this.balance.combat.block.parryWindowTicks) {
        this.stats.parriesLanded += 1;
        this.player.stamina = Math.min(
          this.player.maxStamina,
          this.player.stamina + this.balance.combat.block.parryStaminaRefund,
        );
        this.player.invulnTicks = Math.max(this.player.invulnTicks, 12);
        this.emit('PLAYER_DAMAGED', {
          roomId: this.currentRoomId,
          amount: 0,
          blocked: true,
          sourceId,
          hpAfter: this.player.hp,
        });
        return 'parried';
      }

      const blockCost = this.balance.combat.block.blockStaminaPerHit;
      if (this.player.stamina < blockCost) {
        // Guard Break!
        this.player.stamina = 0;
        this.player.staminaRegenDelayTicks = this.balance.player.staminaRegenDelayTicks;
        this.stats.guardBreaks += 1;
        this.stats.staminaDepletions += 1;
        this.emit('GUARD_BROKEN', { roomId: this.currentRoomId, sourceId });
        this.emit('STAMINA_DEPLETED', { roomId: this.currentRoomId, action: 'block' });

        const dmg = Math.max(1, Math.ceil(rawDamage * this.balance.combat.block.damageReduction));
        this.inflictDirectDamage(dmg, sourceId, sourceCenterX, true, this.balance.player.guardBreakStunTicks);
        return 'hit';
      }

      // Normal Block
      this.player.stamina = Math.max(0, this.player.stamina - blockCost);
      this.player.staminaRegenDelayTicks = this.balance.player.staminaRegenDelayTicks;
      if (this.player.stamina === 0) {
        this.stats.staminaDepletions += 1;
        this.emit('STAMINA_DEPLETED', { roomId: this.currentRoomId, action: 'block' });
      }
      const blockedDmg = Math.max(
        1,
        Math.ceil(rawDamage * (1 - this.balance.combat.block.damageReduction)),
      );
      this.inflictDirectDamage(blockedDmg, sourceId, sourceCenterX, true, 0);
      return 'blocked';
    }

    this.inflictDirectDamage(
      rawDamage,
      sourceId,
      sourceCenterX,
      false,
      this.balance.player.hitStunTicks,
    );
    return 'hit';
  }

  private applyHazardDamage(damage: number, sourceId: string): void {
    this.inflictDirectDamage(
      damage,
      sourceId,
      this.player.x + this.player.w * 0.5,
      false,
      this.balance.player.hitStunTicks,
    );
  }

  private inflictDirectDamage(
    amount: number,
    sourceId: string,
    sourceCenterX: number,
    blocked: boolean,
    stunTicks: number,
  ): void {
    this.player.hp = Math.max(0, this.player.hp - amount);
    this.stats.damageTaken += amount;
    this.player.invulnTicks = Math.max(this.player.invulnTicks, this.balance.player.hitInvulnTicks);

    this.emit('PLAYER_DAMAGED', {
      roomId: this.currentRoomId,
      amount,
      blocked,
      sourceId,
      hpAfter: this.player.hp,
    });

    if (this.player.hp <= 0) {
      this.player.hp = 0;
      this.player.state = 'Death';
      this.player.stateTicks = 0;
      this.player.vx = 0;
      this.player.respawnTimerTicks = this.balance.player.deathTicks;
      this.stats.deaths += 1;
      this.emit('PLAYER_DIED', {
        roomId: this.currentRoomId,
        cause: blocked ? 'guard_break' : 'combat',
        killerId: sourceId,
        deathsTotal: this.stats.deaths,
      });
      return;
    }

    if (stunTicks > 0) {
      const knockDir = this.player.x + this.player.w * 0.5 >= sourceCenterX ? 1 : -1;
      this.player.vx = knockDir * 140;
      this.player.state = 'Hit';
      this.player.stateTicks = 0;
      this.player.hitStunDuration = stunTicks;
      this.player.attackHitApplied = false;
      this.player.healApplied = false;
    }
  }

  respawnAtCheckpoint(): void {
    const cpEntry = CHECKPOINT_INDEX[this.lastCheckpointId];
    const targetRoomId = cpEntry.roomId;
    const cp = cpEntry.def;

    this.bossFightActive = false;
    this.activeBoss = null;
    this.projectiles = [];
    this.respawnRoomEnemies();

    this.currentRoomId = targetRoomId;
    this.player.x = cp.spawnX - this.player.w * 0.5;
    this.player.y = cp.spawnY - this.player.h;
    this.player.vx = 0;
    this.player.vy = 0;
    this.player.hp = this.player.maxHp;
    this.player.stamina = this.player.maxStamina;
    this.player.healCharges = this.player.maxHealCharges;
    this.player.state = 'Idle';
    this.player.stateTicks = 0;
    this.player.grounded = true;
    this.player.airJumpUsed = false;
    this.player.airDashUsed = false;
    this.player.invulnTicks = this.balance.player.respawnInvulnTicks;
    this.player.respawnTimerTicks = 0;
    this.player.attackHitApplied = false;
    this.player.healApplied = false;

    this.enterRoomSetup(targetRoomId, false);
  }

  private checkSoftlockWatchdog(room: RoomDef): void {
    if (this.player.state === 'Death') {
      if (this.player.y + this.player.h > room.height) {
        this.player.y = room.height - this.player.h;
        this.player.vy = 0;
      }
      return;
    }

    if (
      this.player.y > room.height + 64 ||
      this.player.x < -32 ||
      this.player.x > room.width + 32
    ) {
      this.emit('PLAYER_SOFTLOCKED', {
        roomId: room.id,
        reason: 'out_of_bounds',
        x: Math.round(this.player.x),
        y: Math.round(this.player.y),
      });
      this.respawnAtCheckpoint();
    }
  }

  getSnapshot(): GameSnapshot {
    return JSON.parse(
      JSON.stringify({
        version: 1,
        tick: this.tick,
        eventSeq: this.eventSeq,
        masterSeed: this.config.masterSeed,
        paramVariantId: this.config.paramVariantId,
        currentRoomId: this.currentRoomId,
        lastCheckpointId: this.lastCheckpointId,
        discoveredRooms: this.discoveredRooms,
        unlockedShortcuts: this.unlockedShortcuts,
        defeatedBosses: this.defeatedBosses,
        collectedRelics: this.collectedRelics,
        loreReadIds: this.loreReadIds,
        talkedNpcIds: this.talkedNpcIds,
        bossFightActive: this.bossFightActive,
        bossStartedTick: this.bossStartedTick,
        victoryBeatTicks: this.victoryBeatTicks,
        completed: this.completed,
        gameOver: this.gameOver,
        nextProjectileSeq: this.nextProjectileSeq,
        player: this.player,
        enemiesByRoom: this.enemiesByRoom,
        activeBoss: this.activeBoss,
        projectiles: this.projectiles,
        stats: this.stats,
        rng: {
          master: this.masterRng.getState(),
          environment: this.envRng.getState(),
          combat: this.combatRng.getState(),
        },
      } satisfies GameSnapshot),
    ) as GameSnapshot;
  }

  loadSnapshot(snap: GameSnapshot): void {
    const clone = JSON.parse(JSON.stringify(snap)) as GameSnapshot;
    this.tick = clone.tick;
    this.eventSeq = clone.eventSeq;
    this.currentRoomId = clone.currentRoomId;
    this.lastCheckpointId = clone.lastCheckpointId;
    this.discoveredRooms = clone.discoveredRooms;
    this.unlockedShortcuts = clone.unlockedShortcuts;
    this.defeatedBosses = clone.defeatedBosses;
    this.collectedRelics = clone.collectedRelics;
    this.loreReadIds = clone.loreReadIds;
    this.talkedNpcIds = clone.talkedNpcIds;
    this.bossFightActive = clone.bossFightActive;
    this.bossStartedTick = clone.bossStartedTick;
    this.victoryBeatTicks = clone.victoryBeatTicks;
    this.completed = clone.completed;
    this.gameOver = clone.gameOver;
    this.nextProjectileSeq = clone.nextProjectileSeq;
    this.player = clone.player;
    this.enemiesByRoom = clone.enemiesByRoom;
    this.activeBoss = clone.activeBoss;
    this.projectiles = clone.projectiles;
    this.stats = clone.stats;
    this.masterRng.setState(clone.rng.master);
    this.envRng.setState(clone.rng.environment);
    this.combatRng.setState(clone.rng.combat);
  }

  getStateHash(): string {
    const round2 = (n: number): number => Math.round(n * 100) / 100;
    const canonical = {
      tick: this.tick,
      currentRoomId: this.currentRoomId,
      lastCheckpointId: this.lastCheckpointId,
      discoveredRooms: this.discoveredRooms,
      unlockedShortcuts: this.unlockedShortcuts,
      defeatedBosses: this.defeatedBosses,
      collectedRelics: this.collectedRelics,
      loreReadIds: this.loreReadIds,
      bossFightActive: this.bossFightActive,
      victoryBeatTicks: this.victoryBeatTicks,
      completed: this.completed,
      player: {
        x: round2(this.player.x),
        y: round2(this.player.y),
        vx: round2(this.player.vx),
        vy: round2(this.player.vy),
        hp: this.player.hp,
        maxHp: this.player.maxHp,
        stamina: round2(this.player.stamina),
        healCharges: this.player.healCharges,
        state: this.player.state,
        stateTicks: this.player.stateTicks,
        grounded: this.player.grounded,
        abilities: this.player.abilities,
      },
      currentEnemies: (this.enemiesByRoom[this.currentRoomId] ?? []).map((e) => ({
        id: e.id,
        x: round2(e.x),
        y: round2(e.y),
        hp: e.hp,
        aiState: e.aiState,
        stateTicks: e.stateTicks,
      })),
      activeBoss: this.activeBoss
        ? {
            id: this.activeBoss.id,
            x: round2(this.activeBoss.x),
            y: round2(this.activeBoss.y),
            hp: this.activeBoss.hp,
            phase: this.activeBoss.phase,
            aiState: this.activeBoss.aiState,
            pattern: this.activeBoss.pattern,
            stateTicks: this.activeBoss.stateTicks,
          }
        : null,
      projectiles: this.projectiles.map((p) => ({
        id: p.id,
        x: round2(p.x),
        y: round2(p.y),
        delayTicks: p.delayTicks,
      })),
      stats: this.stats,
      rng: {
        master: this.masterRng.getState(),
        environment: this.envRng.getState(),
        combat: this.combatRng.getState(),
      },
    };
    return fnv1aHex(JSON.stringify(canonical));
  }

  /**
   * Restricted Observation View for AI Agents & Read-Only Telemetry.
   * NEVER exposes undiscovered rooms, enemies in other rooms, or RNG state.
   */
  getAiObservation(): AiObservation {
    const room = this.getCurrentRoom();
    const discoveredRoomNodes: Record<string, DiscoveredRoomGraphNode> = {};
    for (const roomId of this.discoveredRooms) {
      const r = WorldGraph.getRoom(roomId);
      discoveredRoomNodes[roomId] = {
        id: r.id,
        region: r.region,
        exits: r.exits.map((e) => ({ ...e })),
      };
    }

    const visibleEnemies = (this.enemiesByRoom[this.currentRoomId] ?? [])
      .filter((e) => e.aiState !== 'dead')
      .map((e) => ({ ...e }));

    return {
      tick: this.tick,
      self: {
        x: this.player.x,
        y: this.player.y,
        vx: this.player.vx,
        vy: this.player.vy,
        w: this.player.w,
        h: this.player.h,
        facing: this.player.facing,
        hp: this.player.hp,
        maxHp: this.player.maxHp,
        stamina: this.player.stamina,
        maxStamina: this.player.maxStamina,
        healCharges: this.player.healCharges,
        maxHealCharges: this.player.maxHealCharges,
        state: this.player.state,
        stateTicks: this.player.stateTicks,
        grounded: this.player.grounded,
        airJumpUsed: this.player.airJumpUsed,
        airDashUsed: this.player.airDashUsed,
        dodgeCooldownTicks: this.player.dodgeCooldownTicks,
        shadowDashCooldownTicks: this.player.shadowDashCooldownTicks,
        invulnTicks: this.player.invulnTicks,
        abilities: [...this.player.abilities],
      },
      currentRoom: {
        id: room.id,
        name: room.name,
        region: room.region,
        width: room.width,
        height: room.height,
        platforms: room.platforms,
        exits: room.exits,
        checkpoints: room.checkpoints,
        levers: room.levers,
        shrines: room.shrines,
        relics: room.relics.filter((r) => !this.collectedRelics.includes(r.id)),
        npcs: room.npcs,
        loreTablets: room.loreTablets,
        bossSpawn: room.boss,
        hazardPits: room.hazardPits ?? [],
      },
      visibleEntities: {
        enemies: visibleEnemies,
        boss: this.activeBoss ? { ...this.activeBoss } : null,
        projectiles: this.projectiles.map((p) => ({ ...p })),
      },
      discoveredGraph: {
        discoveredRooms: [...this.discoveredRooms],
        rooms: discoveredRoomNodes,
        unlockedShortcuts: [...this.unlockedShortcuts],
        defeatedBosses: [...this.defeatedBosses],
        collectedRelics: [...this.collectedRelics],
        loreReadIds: [...this.loreReadIds],
        lastCheckpointId: this.lastCheckpointId,
        bossFightActive: this.bossFightActive,
      },
    };
  }
}
