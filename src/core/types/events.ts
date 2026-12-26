import type {
  AbilityId,
  BossId,
  CheckpointId,
  EndingType,
  EnemyType,
  LoreId,
  NpcId,
  RegionId,
  RelicId,
  RoomId,
  ShortcutId,
} from './common.js';

export type CanonicalEventType =
  | 'PLAYER_DIED'
  | 'PLAYER_DAMAGED'
  | 'BOSS_STARTED'
  | 'BOSS_DEFEATED'
  | 'ABILITY_UNLOCKED'
  | 'ROOM_DISCOVERED'
  | 'CHECKPOINT_ACTIVATED'
  | 'PLAYER_SOFTLOCKED'
  | 'PLAYER_HEALED'
  | 'ENEMY_DEFEATED'
  | 'GAME_COMPLETED';

export type InformationalEventType =
  | 'SHORTCUT_UNLOCKED'
  | 'LORE_READ'
  | 'NPC_TALKED'
  | 'SECRET_FOUND'
  | 'RELIC_COLLECTED'
  | 'STAMINA_DEPLETED'
  | 'GUARD_BROKEN';

export type GameEventType = CanonicalEventType | InformationalEventType;

export type GameEvent =
  | {
      seq: number;
      tick: number;
      type: 'PLAYER_DIED';
      payload: { roomId: RoomId; cause: string; killerId?: string; deathsTotal: number };
    }
  | {
      seq: number;
      tick: number;
      type: 'PLAYER_DAMAGED';
      payload: {
        roomId: RoomId;
        amount: number;
        blocked: boolean;
        sourceId: string;
        hpAfter: number;
      };
    }
  | {
      seq: number;
      tick: number;
      type: 'BOSS_STARTED';
      payload: { roomId: RoomId; bossId: BossId; maxHp: number };
    }
  | {
      seq: number;
      tick: number;
      type: 'BOSS_DEFEATED';
      payload: { roomId: RoomId; bossId: BossId; durationTicks: number };
    }
  | {
      seq: number;
      tick: number;
      type: 'ABILITY_UNLOCKED';
      payload: { ability: AbilityId; roomId: RoomId; source: string };
    }
  | {
      seq: number;
      tick: number;
      type: 'ROOM_DISCOVERED';
      payload: { roomId: RoomId; region: RegionId; discoveredCount: number };
    }
  | {
      seq: number;
      tick: number;
      type: 'CHECKPOINT_ACTIVATED';
      payload: { checkpointId: CheckpointId; roomId: RoomId };
    }
  | {
      seq: number;
      tick: number;
      type: 'PLAYER_SOFTLOCKED';
      payload: { roomId: RoomId; reason: string; x: number; y: number };
    }
  | {
      seq: number;
      tick: number;
      type: 'PLAYER_HEALED';
      payload: { roomId: RoomId; amount: number; hpAfter: number; chargesRemaining: number };
    }
  | {
      seq: number;
      tick: number;
      type: 'ENEMY_DEFEATED';
      payload: { roomId: RoomId; enemyId: string; enemyType: EnemyType };
    }
  | {
      seq: number;
      tick: number;
      type: 'GAME_COMPLETED';
      payload: {
        endingType: EndingType;
        durationTicks: number;
        deaths: number;
        roomsDiscovered: number;
      };
    }
  | {
      seq: number;
      tick: number;
      type: 'SHORTCUT_UNLOCKED';
      payload: { shortcutId: ShortcutId; roomId: RoomId };
    }
  | {
      seq: number;
      tick: number;
      type: 'LORE_READ';
      payload: { loreId: LoreId; roomId: RoomId };
    }
  | {
      seq: number;
      tick: number;
      type: 'NPC_TALKED';
      payload: { npcId: NpcId; roomId: RoomId };
    }
  | {
      seq: number;
      tick: number;
      type: 'SECRET_FOUND';
      payload: { roomId: RoomId; secretId: string };
    }
  | {
      seq: number;
      tick: number;
      type: 'RELIC_COLLECTED';
      payload: { relicId: RelicId; roomId: RoomId };
    }
  | {
      seq: number;
      tick: number;
      type: 'STAMINA_DEPLETED';
      payload: { roomId: RoomId; action: string };
    }
  | {
      seq: number;
      tick: number;
      type: 'GUARD_BROKEN';
      payload: { roomId: RoomId; sourceId: string };
    };
