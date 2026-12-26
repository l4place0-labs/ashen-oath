import type { BalanceConfig } from '../config/balance.js';
import type { RngSnapshot } from '../rng/SeededRng.js';
import type {
  AbilityId,
  BossId,
  CheckpointId,
  DeepPartial,
  LoreId,
  NpcId,
  RegionId,
  RelicId,
  RoomId,
  ShortcutId,
} from './common.js';
import type {
  BossRuntimeState,
  EnemyRuntimeState,
  PlayerRuntimeState,
  ProjectileState,
} from './entities.js';
import type { GameEvent } from './events.js';
import type {
  BossSpawnDef,
  CheckpointDef,
  ExitDef,
  HazardPitDef,
  LeverDef,
  LoreTabletDef,
  NpcDef,
  PlatformDef,
  RelicDef,
  ShrineDef,
} from './world.js';

export interface SimulationConfig {
  masterSeed: number;
  paramVariantId: string;
  balanceOverrides?: DeepPartial<BalanceConfig>;
  startingRoomId?: RoomId;
}

export interface CoreStats {
  deaths: number;
  damageTaken: number;
  damageDealt: number;
  healsUsed: number;
  staminaDepletions: number;
  guardBreaks: number;
  totalRoomTransitions: number;
  enemiesDefeated: number;
  parriesLanded: number;
  shadowDashesUsed: number;
  doubleJumpsUsed: number;
}

export interface DialogueNotice {
  sourceType: 'npc' | 'lore' | 'relic' | 'ability' | 'checkpoint' | 'shortcut';
  title: string;
  lines: readonly string[];
  tick: number;
}

export interface GameSnapshot {
  version: 1;
  tick: number;
  eventSeq: number;
  masterSeed: number;
  paramVariantId: string;
  currentRoomId: RoomId;
  lastCheckpointId: CheckpointId;
  discoveredRooms: RoomId[];
  unlockedShortcuts: ShortcutId[];
  defeatedBosses: BossId[];
  collectedRelics: RelicId[];
  loreReadIds: LoreId[];
  talkedNpcIds: NpcId[];
  bossFightActive: boolean;
  bossStartedTick: number;
  victoryBeatTicks: number;
  completed: boolean;
  gameOver: boolean;
  nextProjectileSeq: number;
  player: PlayerRuntimeState;
  enemiesByRoom: Record<RoomId, EnemyRuntimeState[]>;
  activeBoss: BossRuntimeState | null;
  projectiles: ProjectileState[];
  stats: CoreStats;
  rng: {
    master: RngSnapshot;
    environment: RngSnapshot;
    combat: RngSnapshot;
  };
}

export interface StepResult {
  tick: number;
  events: GameEvent[];
  completed: boolean;
  gameOver: boolean;
}

export interface ObservedRoomView {
  id: RoomId;
  name: string;
  region: RegionId;
  width: number;
  height: number;
  platforms: readonly PlatformDef[];
  exits: readonly ExitDef[];
  checkpoints: readonly CheckpointDef[];
  levers: readonly LeverDef[];
  shrines: readonly ShrineDef[];
  relics: readonly RelicDef[];
  npcs: readonly NpcDef[];
  loreTablets: readonly LoreTabletDef[];
  bossSpawn?: BossSpawnDef;
  hazardPits: readonly HazardPitDef[];
}

export interface DiscoveredRoomGraphNode {
  id: RoomId;
  region: RegionId;
  exits: readonly ExitDef[];
}

export interface AiObservation {
  tick: number;
  self: {
    x: number;
    y: number;
    vx: number;
    vy: number;
    w: number;
    h: number;
    facing: 1 | -1;
    hp: number;
    maxHp: number;
    stamina: number;
    maxStamina: number;
    healCharges: number;
    maxHealCharges: number;
    state: PlayerRuntimeState['state'];
    stateTicks: number;
    grounded: boolean;
    airJumpUsed: boolean;
    airDashUsed: boolean;
    dodgeCooldownTicks: number;
    shadowDashCooldownTicks: number;
    invulnTicks: number;
    abilities: readonly AbilityId[];
  };
  currentRoom: ObservedRoomView;
  visibleEntities: {
    enemies: readonly EnemyRuntimeState[];
    boss: BossRuntimeState | null;
    projectiles: readonly ProjectileState[];
  };
  discoveredGraph: {
    discoveredRooms: readonly RoomId[];
    rooms: Record<string, DiscoveredRoomGraphNode>;
    unlockedShortcuts: readonly ShortcutId[];
    defeatedBosses: readonly BossId[];
    collectedRelics: readonly RelicId[];
    loreReadIds: readonly LoreId[];
    lastCheckpointId: CheckpointId;
    bossFightActive: boolean;
  };
}
