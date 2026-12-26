import type {
  AbilityId,
  BossId,
  CheckpointId,
  LoreId,
  NpcId,
  RegionId,
  RelicId,
  RoomId,
  ShortcutId,
} from '../core/types/common.js';
import type { AiObservation } from '../core/types/snapshot.js';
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
} from '../core/types/world.js';

export interface ObservedGateRecord {
  fromRoomId: RoomId;
  exitId: string;
  targetRoomId: RoomId;
  requiresAbility?: AbilityId;
  shortcutId?: ShortcutId;
  hiddenPassage?: boolean;
}

export interface ObservedRoomMemory {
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
  visitCount: number;
  firstVisitedTick: number;
  lastVisitedTick: number;
  interactedCheckpoints: Set<CheckpointId>;
  activatedLevers: Set<ShortcutId>;
  readLoreIds: Set<LoreId>;
  talkedNpcIds: Set<NpcId>;
  collectedRelicIds: Set<RelicId>;
  usedShrineIds: Set<string>;
}

export interface AiMemory {
  currentRoomId: RoomId;
  discoveredRooms: Map<RoomId, ObservedRoomMemory>;
  observedBlockedGates: Map<string, ObservedGateRecord>;
  unvisitedKnownExits: Map<string, { fromRoomId: RoomId; exit: ExitDef }>;
  unlockedAbilities: AbilityId[];
  unlockedShortcuts: ShortcutId[];
  defeatedBosses: BossId[];
  collectedRelics: RelicId[];
  loreReadIds: LoreId[];
  talkedNpcIds: NpcId[];
  roomVisitHistory: RoomId[];
}

export function createInitialAiMemory(initialRoomId: RoomId): AiMemory {
  return {
    currentRoomId: initialRoomId,
    discoveredRooms: new Map<RoomId, ObservedRoomMemory>(),
    observedBlockedGates: new Map<string, ObservedGateRecord>(),
    unvisitedKnownExits: new Map<string, { fromRoomId: RoomId; exit: ExitDef }>(),
    unlockedAbilities: [],
    unlockedShortcuts: [],
    defeatedBosses: [],
    collectedRelics: [],
    loreReadIds: [],
    talkedNpcIds: [],
    roomVisitHistory: [],
  };
}

export function isObservedExitPassable(exit: ExitDef, memory: AiMemory, bossFightActive: boolean): boolean {
  if (bossFightActive && exit.lockedDuringBoss) {
    return false;
  }
  if (exit.requiresAbility && !memory.unlockedAbilities.includes(exit.requiresAbility)) {
    return false;
  }
  if (exit.shortcutId && !memory.unlockedShortcuts.includes(exit.shortcutId)) {
    return false;
  }
  return true;
}

export function updateAiMemoryFromObservation(
  memory: AiMemory,
  obs: AiObservation,
): void {
  const room = obs.currentRoom;
  const prevRoomId = memory.currentRoomId;
  memory.currentRoomId = room.id;

  // Sync abilities, shortcuts, bosses, relics, lore observed via public AiObservation
  memory.unlockedAbilities = [...obs.self.abilities];
  memory.unlockedShortcuts = [...obs.discoveredGraph.unlockedShortcuts];
  memory.defeatedBosses = [...obs.discoveredGraph.defeatedBosses];
  memory.collectedRelics = [...obs.discoveredGraph.collectedRelics];
  memory.loreReadIds = [...obs.discoveredGraph.loreReadIds];

  let roomMem = memory.discoveredRooms.get(room.id);
  const enteredNewVisit = !roomMem || prevRoomId !== room.id || memory.roomVisitHistory.length === 0;

  if (!roomMem) {
    roomMem = {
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
      relics: room.relics,
      npcs: room.npcs,
      loreTablets: room.loreTablets,
      bossSpawn: room.bossSpawn,
      hazardPits: room.hazardPits,
      visitCount: 0,
      firstVisitedTick: obs.tick,
      lastVisitedTick: obs.tick,
      interactedCheckpoints: new Set<CheckpointId>(),
      activatedLevers: new Set<ShortcutId>(),
      readLoreIds: new Set<LoreId>(),
      talkedNpcIds: new Set<NpcId>(),
      collectedRelicIds: new Set<RelicId>(),
      usedShrineIds: new Set<string>(),
    };
    memory.discoveredRooms.set(room.id, roomMem);
  } else {
    // Refresh relics remaining in current room observation
    roomMem.relics = room.relics;
    roomMem.lastVisitedTick = obs.tick;
  }

  if (enteredNewVisit) {
    roomMem.visitCount += 1;
    memory.roomVisitHistory.push(room.id);
  }

  // Sync read lore / collected relics / unlocked shortcuts into roomMem
  for (const loreId of memory.loreReadIds) {
    if (roomMem.loreTablets.some((l) => l.id === loreId)) {
      roomMem.readLoreIds.add(loreId);
    }
  }
  for (const relicId of memory.collectedRelics) {
    roomMem.collectedRelicIds.add(relicId);
  }
  for (const sc of memory.unlockedShortcuts) {
    roomMem.activatedLevers.add(sc);
  }
  for (const ab of memory.unlockedAbilities) {
    for (const sh of roomMem.shrines) {
      if (sh.ability === ab) {
        roomMem.usedShrineIds.add(sh.id);
      }
    }
  }

  // Record observed exits & blocked gates in current room only
  for (const exit of room.exits) {
    const key = `${room.id}:${exit.id}`;
    if (exit.requiresAbility || exit.shortcutId || exit.hiddenPassage) {
      memory.observedBlockedGates.set(key, {
        fromRoomId: room.id,
        exitId: exit.id,
        targetRoomId: exit.targetRoomId,
        requiresAbility: exit.requiresAbility,
        shortcutId: exit.shortcutId,
        hiddenPassage: exit.hiddenPassage,
      });
    }
    if (!memory.discoveredRooms.has(exit.targetRoomId)) {
      memory.unvisitedKnownExits.set(key, { fromRoomId: room.id, exit });
    } else {
      memory.unvisitedKnownExits.delete(key);
    }
  }

  // Prune any unvisitedKnownExits whose target room is now discovered
  for (const [key, entry] of memory.unvisitedKnownExits.entries()) {
    if (memory.discoveredRooms.has(entry.exit.targetRoomId)) {
      memory.unvisitedKnownExits.delete(key);
    }
  }
}

/**
 * Strictly wraps AiObservation consumption, optionally introducing bounded
 * observation lag (used for Novice human-like reaction delay).
 * Never imports worldData, WorldGraph, or GameCore internals.
 */
export class ObservationAdapter {
  private readonly buffer: AiObservation[] = [];
  private lastRoomId: RoomId | null = null;
  private readonly maxBuffer = 24;

  reset(): void {
    this.buffer.length = 0;
    this.lastRoomId = null;
  }

  observe(
    liveObservation: AiObservation,
    memory: AiMemory,
    reactionDelayTicks: number,
  ): { live: AiObservation; delayed: AiObservation } {
    // Always update spatial memory from the room the agent actually stepped into
    updateAiMemoryFromObservation(memory, liveObservation);

    if (this.lastRoomId !== liveObservation.currentRoom.id) {
      // Clear delayed entity buffer on room transition so stale entities aren't projected across rooms
      this.buffer.length = 0;
      this.lastRoomId = liveObservation.currentRoom.id;
    }

    this.buffer.push(liveObservation);
    if (this.buffer.length > this.maxBuffer) {
      this.buffer.shift();
    }

    if (reactionDelayTicks <= 0 || this.buffer.length <= 1) {
      return { live: liveObservation, delayed: liveObservation };
    }

    const idx = Math.max(0, this.buffer.length - 1 - reactionDelayTicks);
    const delayed = this.buffer[idx]!;
    return { live: liveObservation, delayed };
  }
}
