import type { AbilityId, RoomId, ShortcutId } from '../types/common.js';
import type { ExitDef, RoomDef } from '../types/world.js';
import { ALL_ROOM_IDS, ROOM_DATA } from './worldData.js';

export interface ProgressionState {
  abilities: ReadonlySet<AbilityId>;
  unlockedShortcuts: ReadonlySet<ShortcutId>;
  bossFightActive?: boolean;
}

export class WorldGraph {
  static getRoom(roomId: RoomId): RoomDef {
    const room = ROOM_DATA[roomId];
    if (!room) {
      throw new Error(`Unknown roomId: ${String(roomId)}`);
    }
    return room;
  }

  static getAllRooms(): readonly RoomDef[] {
    return ALL_ROOM_IDS.map((id) => ROOM_DATA[id]);
  }

  static isExitPassable(exit: ExitDef, state: ProgressionState): boolean {
    if (state.bossFightActive && exit.lockedDuringBoss) {
      return false;
    }
    if (exit.requiresAbility && !state.abilities.has(exit.requiresAbility)) {
      return false;
    }
    if (exit.shortcutId && !state.unlockedShortcuts.has(exit.shortcutId)) {
      return false;
    }
    return true;
  }

  static getPassableExits(roomId: RoomId, state: ProgressionState): readonly ExitDef[] {
    return WorldGraph.getRoom(roomId).exits.filter((exit) =>
      WorldGraph.isExitPassable(exit, state),
    );
  }

  static findShortestRoomPath(
    fromRoomId: RoomId,
    toRoomId: RoomId,
    state: ProgressionState,
  ): RoomId[] | null {
    if (fromRoomId === toRoomId) {
      return [fromRoomId];
    }
    const queue: RoomId[][] = [[fromRoomId]];
    const visited = new Set<RoomId>([fromRoomId]);

    while (queue.length > 0) {
      const path = queue.shift()!;
      const current = path[path.length - 1]!;
      const exits = WorldGraph.getPassableExits(current, state);
      for (const exit of exits) {
        if (visited.has(exit.targetRoomId)) continue;
        const nextPath = [...path, exit.targetRoomId];
        if (exit.targetRoomId === toRoomId) {
          return nextPath;
        }
        visited.add(exit.targetRoomId);
        queue.push(nextPath);
      }
    }
    return null;
  }

  static getReachableRooms(fromRoomId: RoomId, state: ProgressionState): Set<RoomId> {
    const visited = new Set<RoomId>([fromRoomId]);
    const queue: RoomId[] = [fromRoomId];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      for (const exit of WorldGraph.getPassableExits(curr, state)) {
        if (!visited.has(exit.targetRoomId)) {
          visited.add(exit.targetRoomId);
          queue.push(exit.targetRoomId);
        }
      }
    }
    return visited;
  }
}
