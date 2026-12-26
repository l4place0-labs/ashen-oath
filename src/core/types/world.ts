import type {
  AbilityId,
  BossId,
  CheckpointId,
  EnemyType,
  LoreId,
  NpcId,
  RegionId,
  RelicId,
  RoomId,
  ShortcutId,
} from './common.js';

export interface PlatformDef {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  oneWay?: boolean;
  hiddenWall?: boolean;
  shadowGate?: boolean;
}

export type ExitDirection = 'W' | 'E' | 'N' | 'S' | 'UP' | 'DOWN';

export interface ExitDef {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  targetRoomId: RoomId;
  spawnX: number;
  spawnY: number;
  direction: ExitDirection;
  requiresAbility?: AbilityId;
  shortcutId?: ShortcutId;
  hiddenPassage?: boolean;
  oneWay?: boolean;
  lockedDuringBoss?: boolean;
}

export interface CheckpointDef {
  id: CheckpointId;
  x: number;
  y: number;
  spawnX: number;
  spawnY: number;
  name: string;
}

export interface LeverDef {
  id: string;
  shortcutId: ShortcutId;
  x: number;
  y: number;
  name: string;
}

export interface ShrineDef {
  id: string;
  ability: AbilityId;
  x: number;
  y: number;
  name: string;
}

export interface RelicDef {
  id: RelicId;
  x: number;
  y: number;
  name: string;
  description: string;
  maxHpBonus: number;
  healChargeBonus: number;
}

export interface NpcDef {
  id: NpcId;
  x: number;
  y: number;
  name: string;
  dialogue: readonly string[];
}

export interface LoreTabletDef {
  id: LoreId;
  x: number;
  y: number;
  title: string;
  text: string;
}

export interface EnemySpawnDef {
  id: string;
  type: EnemyType;
  x: number;
  y: number;
  patrolMinX: number;
  patrolMaxX: number;
}

export interface BossSpawnDef {
  id: BossId;
  x: number;
  y: number;
  arenaMinX: number;
  arenaMaxX: number;
  arenaFloorY: number;
  name: string;
  title: string;
}

export interface HazardPitDef {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  safeX: number;
  safeY: number;
  damage: number;
}

export interface RoomDef {
  id: RoomId;
  name: string;
  region: RegionId;
  width: number;
  height: number;
  mapGridX: number;
  mapGridY: number;
  isSecret?: boolean;
  isHub?: boolean;
  platforms: readonly PlatformDef[];
  exits: readonly ExitDef[];
  checkpoints: readonly CheckpointDef[];
  levers: readonly LeverDef[];
  shrines: readonly ShrineDef[];
  relics: readonly RelicDef[];
  npcs: readonly NpcDef[];
  loreTablets: readonly LoreTabletDef[];
  enemies: readonly EnemySpawnDef[];
  boss?: BossSpawnDef;
  hazardPits?: readonly HazardPitDef[];
}
