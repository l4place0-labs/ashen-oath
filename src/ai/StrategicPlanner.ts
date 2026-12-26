import type { AbilityId, RoomId } from '../core/types/common.js';
import type { AiObservation, ObservedRoomView } from '../core/types/snapshot.js';
import type { ExitDef, PlatformDef } from '../core/types/world.js';
import {
  isObservedExitPassable,
  type AiMemory,
  type ObservedRoomMemory,
} from './ObservationAdapter.js';
import type { PolicyConfig } from './policies.js';

export type StrategicGoal =
  | { kind: 'defeat_boss'; roomId: RoomId }
  | { kind: 'interact'; roomId: RoomId; targetKind: 'shrine' | 'checkpoint' | 'lever' | 'relic' | 'lore' | 'npc'; id: string; x: number; y: number }
  | { kind: 'exit'; roomId: RoomId; exit: ExitDef }
  | { kind: 'wait'; roomId: RoomId };

export type NavigationStepKind =
  | 'walk'
  | 'jump'
  | 'double_jump'
  | 'chasm_jump_dash'
  | 'shadow_dash'
  | 'drop_through';

export interface IntraRoomWaypoint {
  kind: NavigationStepKind;
  x: number;
  y: number;
  takeoffX?: number;
  takeoffY?: number;
  facing?: 1 | -1;
  surfaceId?: string;
  steerDelayTicks?: number;
}

interface WalkableSurface {
  id: string;
  x: number;
  y: number;
  w: number;
  oneWay: boolean;
}

interface SurfaceEdge {
  toIdx: number;
  kind: NavigationStepKind;
  takeoffX: number;
  takeoffY: number;
  landX: number;
  landY: number;
  cost: number;
  facing?: 1 | -1;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export class StrategicPlanner {
  /**
   * Selects the current macro objective strictly from AiObservation + AiMemory.
   */
  selectGoal(
    obs: AiObservation,
    memory: AiMemory,
    policy: PolicyConfig,
  ): StrategicGoal {
    const room = obs.currentRoom;
    const roomMem = memory.discoveredRooms.get(room.id);

    // 1. Active boss fight always takes top strategic priority
    if (obs.discoveredGraph.bossFightActive && obs.visibleEntities.boss) {
      return { kind: 'defeat_boss', roomId: room.id };
    }

    // 2. Unclaimed ability shrine in current room
    for (const shrine of room.shrines) {
      if (!memory.unlockedAbilities.includes(shrine.ability)) {
        return {
          kind: 'interact',
          roomId: room.id,
          targetKind: 'shrine',
          id: shrine.id,
          x: shrine.x,
          y: shrine.y,
        };
      }
    }

    // 3. Relics in current room (Explorer always, others if right here or safe)
    if (policy.exploreSecretsAndLore || policy.name === 'Conservative') {
      for (const relic of room.relics) {
        if (!memory.collectedRelics.includes(relic.id)) {
          return {
            kind: 'interact',
            roomId: room.id,
            targetKind: 'relic',
            id: relic.id,
            x: relic.x,
            y: relic.y,
          };
        }
      }
    }

    // 4. Shortcut levers in current room
    if (policy.pullShortcuts) {
      for (const lever of room.levers) {
        if (!memory.unlockedShortcuts.includes(lever.shortcutId)) {
          return {
            kind: 'interact',
            roomId: room.id,
            targetKind: 'lever',
            id: lever.id,
            x: lever.x,
            y: lever.y,
          };
        }
      }
    }

    // 5. Checkpoints in current room
    if (roomMem) {
      for (const cp of room.checkpoints) {
        const alreadyBound = obs.discoveredGraph.lastCheckpointId === cp.id;
        const alreadyInteracted = roomMem.interactedCheckpoints.has(cp.id);
        const needHeal =
          obs.self.hp < obs.self.maxHp * 0.72 ||
          obs.self.healCharges < obs.self.maxHealCharges;
        // Speedrunner binds zero-detour on-path floor checkpoints along the critical route
        const allowCp =
          policy.activateCheckpoints ||
          cp.id === 'cp_chapel' ||
          cp.id === 'cp_cathedral' ||
          cp.id === 'cp_catacombs' ||
          cp.id === 'cp_castle';
        if (allowCp && ((!alreadyBound && !alreadyInteracted) || (needHeal && !alreadyInteracted))) {
          return {
            kind: 'interact',
            roomId: room.id,
            targetKind: 'checkpoint',
            id: cp.id,
            x: cp.x,
            y: cp.y,
          };
        }
      }
    }

    // 6. Lore tablets & NPCs for Explorer
    if (policy.exploreSecretsAndLore && roomMem) {
      for (const tablet of room.loreTablets) {
        if (!memory.loreReadIds.includes(tablet.id) && !roomMem.readLoreIds.has(tablet.id)) {
          return {
            kind: 'interact',
            roomId: room.id,
            targetKind: 'lore',
            id: tablet.id,
            x: tablet.x,
            y: tablet.y,
          };
        }
      }
      for (const npc of room.npcs) {
        if (!roomMem.talkedNpcIds.has(npc.id) && !memory.talkedNpcIds.includes(npc.id)) {
          return {
            kind: 'interact',
            roomId: room.id,
            targetKind: 'npc',
            id: npc.id,
            x: npc.x,
            y: npc.y,
          };
        }
      }
    }

    // 7. Find next target room via A* / BFS over discovered room graph
    const nextRoomTarget = this.selectNextRoomGoal(obs, memory, policy);
    if (nextRoomTarget) {
      return nextRoomTarget;
    }

    return { kind: 'wait', roomId: room.id };
  }

  private selectNextRoomGoal(
    obs: AiObservation,
    memory: AiMemory,
    policy: PolicyConfig,
  ): StrategicGoal | null {
    const currentRoomId = obs.currentRoom.id;

    // For Explorer: check if any previously discovered room still has unread lore, uncollected relics, NPCs, or levers
    if (policy.exploreSecretsAndLore) {
      const pendingInteractionRoom = this.findNearestRoomWithPendingExploration(
        currentRoomId,
        memory,
      );
      if (pendingInteractionRoom && pendingInteractionRoom !== currentRoomId) {
        const path = this.findDiscoveredRoomPath(currentRoomId, pendingInteractionRoom, memory);
        if (path && path.length >= 2) {
          const exit = this.pickBestExitBetween(currentRoomId, path[1]!, memory);
          if (exit) return { kind: 'exit', roomId: currentRoomId, exit };
        }
      }
    }

    // Collect candidate unvisited passable exits across all discovered rooms
    const candidates: Array<{
      fromRoomId: RoomId;
      exit: ExitDef;
      hops: number;
      score: number;
    }> = [];

    for (const entry of memory.unvisitedKnownExits.values()) {
      if (!isObservedExitPassable(entry.exit, memory, false)) {
        continue;
      }
      // Non-explorer policies don't deliberately hunt hidden passages
      if (!policy.exploreSecretsAndLore && entry.exit.hiddenPassage) {
        continue;
      }

      const path = this.findDiscoveredRoomPath(currentRoomId, entry.fromRoomId, memory);
      if (!path) continue;
      const hops = path.length - 1;

      let priorityPenalty = 0;

      // Explorer delays entering ak_throne until all other passable unvisited exits & discoveries are cleared
      if (policy.exploreSecretsAndLore && entry.exit.targetRoomId === 'ak_throne') {
        priorityPenalty += 1000;
      }

      // Speedrunner skips the optional post-paladin secret ossuary behind cc_boss_altar
      // when another critical path gate (like shadow_dash gate in hub) is available
      if (
        policy.skipOptionalEnemies &&
        entry.fromRoomId === 'cc_boss_altar' &&
        entry.exit.direction === 'E'
      ) {
        priorityPenalty += 500;
      }

      // Prefer forward/required ability-unlocked gates over backtracking if in same room,
      // except when deprioritized above
      if (entry.exit.requiresAbility) {
        priorityPenalty -= 0.25;
      }
      if (entry.exit.targetRoomId === 'ak_throne' && !policy.exploreSecretsAndLore) {
        priorityPenalty -= 2;
      }

      candidates.push({
        fromRoomId: entry.fromRoomId,
        exit: entry.exit,
        hops,
        score: hops + priorityPenalty,
      });
    }

    if (candidates.length === 0) {
      // Fallback: if Explorer skipped hiddenPassage or something, allow any passable unvisited exit
      for (const entry of memory.unvisitedKnownExits.values()) {
        if (!isObservedExitPassable(entry.exit, memory, false)) continue;
        const path = this.findDiscoveredRoomPath(currentRoomId, entry.fromRoomId, memory);
        if (!path) continue;
        candidates.push({
          fromRoomId: entry.fromRoomId,
          exit: entry.exit,
          hops: path.length - 1,
          score: path.length - 1,
        });
      }
    }

    // Also include discovered rooms that still have an undefeated boss (e.g. after respawning on death!)
    for (const [roomId, roomMem] of memory.discoveredRooms.entries()) {
      if (!roomMem.bossSpawn) continue;
      if (memory.defeatedBosses.includes(roomMem.bossSpawn.id)) continue;
      if (roomId === currentRoomId) continue;

      const path = this.findDiscoveredRoomPath(currentRoomId, roomId, memory);
      if (!path || path.length < 2) continue;
      const stepExit = this.pickBestExitBetween(currentRoomId, path[1]!, memory);
      if (!stepExit) continue;

      const hops = path.length - 1;
      // For Explorer, finish remaining unvisited non-throne exits before retrying ak_throne
      const bossPenalty =
        policy.exploreSecretsAndLore && roomId === 'ak_throne' ? 1000 : -0.5;
      candidates.push({
        fromRoomId: currentRoomId,
        exit: stepExit,
        hops,
        score: hops + bossPenalty,
      });
    }

    if (candidates.length === 0) {
      return null;
    }

    candidates.sort((a, b) => a.score - b.score || a.hops - b.hops);
    const chosen = candidates[0]!;

    if (chosen.fromRoomId === currentRoomId) {
      return { kind: 'exit', roomId: currentRoomId, exit: chosen.exit };
    }

    const path = this.findDiscoveredRoomPath(currentRoomId, chosen.fromRoomId, memory);
    if (!path || path.length < 2) {
      return null;
    }

    const stepExit = this.pickBestExitBetween(currentRoomId, path[1]!, memory);
    if (!stepExit) return null;
    return { kind: 'exit', roomId: currentRoomId, exit: stepExit };
  }

  private findNearestRoomWithPendingExploration(
    fromRoomId: RoomId,
    memory: AiMemory,
  ): RoomId | null {
    let bestRoom: RoomId | null = null;
    let bestHops = Infinity;

    for (const [roomId, roomMem] of memory.discoveredRooms.entries()) {
      if (this.hasPendingExplorationInRoom(roomMem, memory)) {
        const path = this.findDiscoveredRoomPath(fromRoomId, roomId, memory);
        if (path && path.length - 1 < bestHops) {
          bestHops = path.length - 1;
          bestRoom = roomId;
        }
      }
    }
    return bestRoom;
  }

  private hasPendingExplorationInRoom(roomMem: ObservedRoomMemory, memory: AiMemory): boolean {
    for (const sh of roomMem.shrines) {
      if (!memory.unlockedAbilities.includes(sh.ability)) return true;
    }
    for (const rel of roomMem.relics) {
      if (!roomMem.collectedRelicIds.has(rel.id) && !memory.collectedRelics.includes(rel.id)) {
        return true;
      }
    }
    for (const lev of roomMem.levers) {
      if (!memory.unlockedShortcuts.includes(lev.shortcutId)) return true;
    }
    for (const tab of roomMem.loreTablets) {
      if (!memory.loreReadIds.includes(tab.id) && !roomMem.readLoreIds.has(tab.id)) {
        return true;
      }
    }
    for (const npc of roomMem.npcs) {
      if (!roomMem.talkedNpcIds.has(npc.id) && !memory.talkedNpcIds.includes(npc.id)) {
        return true;
      }
    }
    return false;
  }

  /**
   * A* / Dijkstra shortest path over ONLY the agent's discovered room graph.
   */
  findDiscoveredRoomPath(
    fromRoomId: RoomId,
    toRoomId: RoomId,
    memory: AiMemory,
  ): RoomId[] | null {
    if (fromRoomId === toRoomId) {
      return [fromRoomId];
    }
    if (!memory.discoveredRooms.has(fromRoomId) || !memory.discoveredRooms.has(toRoomId)) {
      return null;
    }

    const dist = new Map<RoomId, number>([[fromRoomId, 0]]);
    const prev = new Map<RoomId, RoomId>();
    const open = new Set<RoomId>([fromRoomId]);

    while (open.size > 0) {
      let current: RoomId | null = null;
      let bestCost = Infinity;
      for (const id of open) {
        const d = dist.get(id) ?? Infinity;
        if (d < bestCost) {
          bestCost = d;
          current = id;
        }
      }
      if (!current) break;
      if (current === toRoomId) {
        const path: RoomId[] = [];
        let cur: RoomId | undefined = toRoomId;
        while (cur) {
          path.unshift(cur);
          cur = prev.get(cur);
        }
        return path;
      }
      open.delete(current);

      const roomMem = memory.discoveredRooms.get(current);
      if (!roomMem) continue;
      for (const exit of roomMem.exits) {
        if (!isObservedExitPassable(exit, memory, false)) continue;
        if (!memory.discoveredRooms.has(exit.targetRoomId)) continue;
        const alt = bestCost + 1;
        if (alt < (dist.get(exit.targetRoomId) ?? Infinity)) {
          dist.set(exit.targetRoomId, alt);
          prev.set(exit.targetRoomId, current);
          open.add(exit.targetRoomId);
        }
      }
    }
    return null;
  }

  private pickBestExitBetween(
    fromRoomId: RoomId,
    toRoomId: RoomId,
    memory: AiMemory,
  ): ExitDef | null {
    const roomMem = memory.discoveredRooms.get(fromRoomId);
    if (!roomMem) return null;
    const passable = roomMem.exits.filter(
      (e) => e.targetRoomId === toRoomId && isObservedExitPassable(e, memory, false),
    );
    if (passable.length === 0) return null;
    // Prefer shortcut exits if unlocked, otherwise first passable
    const shortcut = passable.find((e) => Boolean(e.shortcutId));
    return shortcut ?? passable[0]!;
  }

  /**
   * Computes the immediate intra-room waypoint to reach (targetX, targetY)
   * from the player's current position using only `obs.currentRoom`.
   */
  computeIntraRoomWaypoint(
    obs: AiObservation,
    targetX: number,
    targetY: number,
    options?: { isHiddenPassageDrop?: boolean },
  ): IntraRoomWaypoint {
    const room = obs.currentRoom;
    const playerCenterX = obs.self.x + obs.self.w * 0.5;
    const playerBottomY = obs.self.y + obs.self.h;
    const abilities = new Set<AbilityId>(obs.self.abilities);

    // Check if target is directly on a shadow gate path on same level
    const blockingGate = this.findShadowGateBetween(
      room,
      playerCenterX,
      playerBottomY,
      targetX,
      targetY,
    );
    if (blockingGate && abilities.has('shadow_dash') && Math.abs(playerBottomY - targetY) <= 56) {
      const dir: 1 | -1 = targetX >= playerCenterX ? 1 : -1;
      const onApproachSide =
        (dir === 1 && playerCenterX < blockingGate.x + blockingGate.w && playerCenterX >= blockingGate.x - 68) ||
        (dir === -1 && playerCenterX > blockingGate.x && playerCenterX <= blockingGate.x + blockingGate.w + 68);
      if (onApproachSide) {
        return {
          kind: 'shadow_dash',
          x: targetX,
          y: targetY,
          facing: dir,
        };
      }
      const dashTriggerX =
        dir === 1 ? blockingGate.x - 36 : blockingGate.x + blockingGate.w + 36;
      return {
        kind: 'walk',
        x: dashTriggerX,
        y: playerBottomY,
        facing: dir,
      };
    }

    const surfaces = this.extractWalkableSurfaces(room);
    if (surfaces.length === 0) {
      return { kind: 'walk', x: targetX, y: targetY };
    }

    const startIdx = this.findCurrentOrNearestSurface(surfaces, playerCenterX, playerBottomY);
    const goalIdx = this.findGoalSurface(surfaces, targetX, targetY, options?.isHiddenPassageDrop);

    if (startIdx === -1 || goalIdx === -1) {
      return { kind: 'walk', x: targetX, y: targetY };
    }

    // Same surface!
    if (startIdx === goalIdx) {
      if (options?.isHiddenPassageDrop) {
        const surf = surfaces[goalIdx]!;
        const dropX = clamp(targetX, surf.x + 16, surf.x + surf.w - 16);
        if (Math.abs(playerCenterX - dropX) <= 18 && obs.self.grounded) {
          return { kind: 'drop_through', x: dropX, y: targetY };
        }
        return { kind: 'walk', x: dropX, y: surf.y, surfaceId: surf.id };
      }

      // Check if an unwanted exit portal lies directly in our horizontal path on this floor
      // (e.g. cat_vault_to_ossuary in cat_secret_vault when walking between relic and NPC)
      if (!options?.isHiddenPassageDrop && obs.self.grounded) {
        const unwantedExit = this.findUnwantedExitOnPath(
          room,
          playerCenterX,
          playerBottomY,
          targetX,
        );
        if (unwantedExit) {
          const dir: 1 | -1 = targetX >= playerCenterX ? 1 : -1;
          const portalEdge =
            dir === 1 ? unwantedExit.x - 20 : unwantedExit.x + unwantedExit.w + 20;
          if (Math.abs(playerCenterX - portalEdge) <= 22) {
            const landX =
              dir === 1 ? unwantedExit.x + unwantedExit.w + 36 : unwantedExit.x - 36;
            return {
              kind: abilities.has('ashen_leap') ? 'double_jump' : 'jump',
              x: clamp(landX, 40, room.width - 40),
              y: surfaces[startIdx]!.y,
              takeoffX: portalEdge,
              takeoffY: surfaces[startIdx]!.y,
              facing: dir,
              surfaceId: surfaces[startIdx]!.id,
              steerDelayTicks: 18,
            };
          }
          return {
            kind: 'walk',
            x: portalEdge,
            y: surfaces[startIdx]!.y,
            facing: dir,
            surfaceId: surfaces[startIdx]!.id,
          };
        }
      }

      // Check if walking along same surface crosses a shadow gate
      if (blockingGate && abilities.has('shadow_dash')) {
        const dir: 1 | -1 = targetX >= playerCenterX ? 1 : -1;
        const onApproachSide =
          (dir === 1 && playerCenterX < blockingGate.x + blockingGate.w && playerCenterX >= blockingGate.x - 68) ||
          (dir === -1 && playerCenterX > blockingGate.x && playerCenterX <= blockingGate.x + blockingGate.w + 68);
        if (onApproachSide) {
          return { kind: 'shadow_dash', x: targetX, y: targetY, facing: dir };
        }
        const triggerX =
          dir === 1 ? blockingGate.x - 34 : blockingGate.x + blockingGate.w + 34;
        return { kind: 'walk', x: triggerX, y: surfaces[startIdx]!.y, facing: dir };
      }

      return { kind: 'walk', x: targetX, y: surfaces[goalIdx]!.y, surfaceId: surfaces[goalIdx]!.id };
    }

    // Build surface navigation graph and run Dijkstra
    const edges = this.buildSurfaceEdges(surfaces, room, abilities);
    const nextEdge = this.shortestSurfaceStep(surfaces.length, edges, startIdx, goalIdx);
    if (!nextEdge) {
      return { kind: 'walk', x: targetX, y: targetY };
    }

    if (nextEdge.kind === 'walk') {
      return {
        kind: 'walk',
        x: nextEdge.landX,
        y: nextEdge.landY,
        surfaceId: surfaces[nextEdge.toIdx]!.id,
      };
    }

    if (nextEdge.kind === 'drop_through') {
      if (Math.abs(playerCenterX - nextEdge.takeoffX) <= 16 && obs.self.grounded) {
        return {
          kind: 'drop_through',
          x: nextEdge.landX,
          y: nextEdge.landY,
          takeoffX: nextEdge.takeoffX,
          takeoffY: nextEdge.takeoffY,
        };
      }
      return {
        kind: 'walk',
        x: nextEdge.takeoffX,
        y: nextEdge.takeoffY,
        surfaceId: surfaces[startIdx]!.id,
      };
    }

    // Jump / double_jump / chasm_jump_dash
    const distToTakeoff = Math.abs(playerCenterX - nextEdge.takeoffX);
    if (distToTakeoff <= 16 && obs.self.grounded) {
      return {
        kind: nextEdge.kind,
        x: nextEdge.landX,
        y: nextEdge.landY,
        takeoffX: nextEdge.takeoffX,
        takeoffY: nextEdge.takeoffY,
        facing: nextEdge.landX >= nextEdge.takeoffX ? 1 : -1,
        surfaceId: surfaces[nextEdge.toIdx]!.id,
      };
    }

    return {
      kind: 'walk',
      x: nextEdge.takeoffX,
      y: nextEdge.takeoffY,
      surfaceId: surfaces[startIdx]!.id,
    };
  }

  private findUnwantedExitOnPath(
    room: ObservedRoomView,
    px: number,
    py: number,
    targetX: number,
  ): ExitDef | null {
    const minX = Math.min(px, targetX);
    const maxX = Math.max(px, targetX);
    for (const exit of room.exits) {
      // Only guard interior floor-level portals (away from outer walls)
      if (exit.x <= 48 || exit.x + exit.w >= room.width - 48) continue;
      if (exit.y + exit.h < py - 10 || exit.y > py) continue;
      // Target itself must be past the exit (not inside the exit!)
      if (targetX >= exit.x && targetX <= exit.x + exit.w) continue;
      if (exit.x + exit.w > minX + 8 && exit.x < maxX - 8) {
        return exit;
      }
    }
    return null;
  }

  private findShadowGateBetween(
    room: ObservedRoomView,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): PlatformDef | null {
    const minX = Math.min(x1, x2);
    const maxX = Math.max(x1, x2);
    for (const p of room.platforms) {
      if (!p.shadowGate) continue;
      if (p.x + p.w >= minX && p.x <= maxX) {
        const minY = Math.min(y1, y2) - 44;
        const maxY = Math.max(y1, y2);
        if (p.y + p.h >= minY && p.y <= maxY) {
          return p;
        }
      }
    }
    return null;
  }

  private extractWalkableSurfaces(room: ObservedRoomView): WalkableSurface[] {
    const surfaces: WalkableSurface[] = [];
    for (const p of room.platforms) {
      if (p.hiddenWall || p.shadowGate) continue;
      if (p.y < 64 || p.w < 48) continue;
      surfaces.push({
        id: p.id,
        x: p.x,
        y: p.y,
        w: p.w,
        oneWay: Boolean(p.oneWay),
      });
    }
    return surfaces;
  }

  private findCurrentOrNearestSurface(
    surfaces: readonly WalkableSurface[],
    px: number,
    py: number,
  ): number {
    // 1. Exact standing surface
    for (let i = 0; i < surfaces.length; i += 1) {
      const s = surfaces[i]!;
      if (px >= s.x - 10 && px <= s.x + s.w + 10 && Math.abs(py - s.y) <= 10) {
        return i;
      }
    }
    // 2. Nearest surface below player
    let bestIdx = -1;
    let bestScore = Infinity;
    for (let i = 0; i < surfaces.length; i += 1) {
      const s = surfaces[i]!;
      const horizDist =
        px < s.x ? s.x - px : px > s.x + s.w ? px - (s.x + s.w) : 0;
      const vertDist = s.y >= py - 8 ? s.y - py : (py - s.y) * 3;
      const score = Math.abs(vertDist) + horizDist * 1.5;
      if (score < bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  private findGoalSurface(
    surfaces: readonly WalkableSurface[],
    tx: number,
    ty: number,
    isHiddenPassageDrop?: boolean,
  ): number {
    // For hidden passage drop-through (like false_floor_secret in cat_ossuary),
    // target the one-way surface directly above the hidden exit
    if (isHiddenPassageDrop) {
      let bestOneWay = -1;
      let bestDist = Infinity;
      for (let i = 0; i < surfaces.length; i += 1) {
        const s = surfaces[i]!;
        if (!s.oneWay) continue;
        if (tx >= s.x && tx <= s.x + s.w && s.y <= ty) {
          const d = ty - s.y;
          if (d < bestDist) {
            bestDist = d;
            bestOneWay = i;
          }
        }
      }
      if (bestOneWay !== -1) return bestOneWay;
    }

    let bestIdx = -1;
    let bestScore = Infinity;
    for (let i = 0; i < surfaces.length; i += 1) {
      const s = surfaces[i]!;
      const horizDist =
        tx < s.x ? s.x - tx : tx > s.x + s.w ? tx - (s.x + s.w) : 0;
      const vertDist = Math.abs(s.y - ty);
      const score = vertDist + horizDist * 2;
      if (score < bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  private buildSurfaceEdges(
    surfaces: readonly WalkableSurface[],
    room: ObservedRoomView,
    abilities: ReadonlySet<AbilityId>,
  ): SurfaceEdge[][] {
    const n = surfaces.length;
    const adj: SurfaceEdge[][] = Array.from({ length: n }, () => []);
    const hasDoubleJump = abilities.has('ashen_leap');
    const hasDash = abilities.has('shadow_dash');

    const hasHazardGapBetween = (x1: number, x2: number): boolean => {
      const minX = Math.min(x1, x2);
      const maxX = Math.max(x1, x2);
      return room.hazardPits.some((pit) => pit.x < maxX && pit.x + pit.w > minX);
    };

    for (let i = 0; i < n; i += 1) {
      const a = surfaces[i]!;
      for (let j = 0; j < n; j += 1) {
        if (i === j) continue;
        const b = surfaces[j]!;

        const dy = a.y - b.y; // > 0 means b is higher than a
        const overlapStart = Math.max(a.x, b.x);
        const overlapEnd = Math.min(a.x + a.w, b.x + b.w);
        const hasOverlap = overlapEnd - overlapStart >= 16;

        const gap =
          a.x + a.w < b.x
            ? b.x - (a.x + a.w)
            : b.x + b.w < a.x
              ? a.x - (b.x + b.w)
              : 0;

        // 1. Adjacent walk edge (same height, touching)
        if (Math.abs(dy) <= 4 && gap <= 12 && !hasHazardGapBetween(a.x + a.w * 0.5, b.x + b.w * 0.5)) {
          const boundaryX =
            a.x + a.w <= b.x + 12
              ? b.x + 24
              : b.x + b.w - 24;
          adj[i]!.push({
            toIdx: j,
            kind: 'walk',
            takeoffX: clamp(boundaryX, a.x + 14, a.x + a.w - 14),
            takeoffY: a.y,
            landX: clamp(boundaryX, b.x + 14, b.x + b.w - 14),
            landY: b.y,
            cost: 10,
          });
          continue;
        }

        // 2. Drop down from higher surface A to lower surface B
        if (dy < -8) {
          if (a.oneWay && hasOverlap) {
            const dropX = (overlapStart + overlapEnd) * 0.5;
            adj[i]!.push({
              toIdx: j,
              kind: 'drop_through',
              takeoffX: dropX,
              takeoffY: a.y,
              landX: dropX,
              landY: b.y,
              cost: 18 + Math.abs(dy) * 0.1,
            });
          } else {
            // Walk off left or right edge of A if B catches us safely
            if (b.x < a.x && b.x + b.w >= a.x - 130 && !hasHazardGapBetween(a.x, a.x - 24)) {
              const walkX = a.x - 18;
              if (walkX >= b.x + 10 && walkX <= b.x + b.w - 10) {
                adj[i]!.push({
                  toIdx: j,
                  kind: 'walk',
                  takeoffX: a.x + 12,
                  takeoffY: a.y,
                  landX: walkX,
                  landY: b.y,
                  cost: 22 + Math.abs(dy) * 0.1,
                });
              }
            }
            if (b.x + b.w > a.x + a.w && b.x <= a.x + a.w + 130 && !hasHazardGapBetween(a.x + a.w, a.x + a.w + 24)) {
              const walkX = a.x + a.w + 18;
              if (walkX >= b.x + 10 && walkX <= b.x + b.w - 10) {
                adj[i]!.push({
                  toIdx: j,
                  kind: 'walk',
                  takeoffX: a.x + a.w - 12,
                  takeoffY: a.y,
                  landX: walkX,
                  landY: b.y,
                  cost: 22 + Math.abs(dy) * 0.1,
                });
              }
            }
          }
        }

        // 3. Jump / Double Jump / Chasm Dash-Jump from A to B
        if (dy >= -16 && dy <= (hasDoubleJump ? 190 : 102)) {
          const singleJumpOk = dy <= 96;
          // Choose safe takeoffX & landX respecting solid ceiling overhangs
          const candidates = this.computeJumpTakeoffCandidates(a, b, hasDoubleJump);
          for (const cand of candidates) {
            const dx = Math.abs(cand.landX - cand.takeoffX);
            const maxSingleDx = dy > 40 ? 142 : 165;
            const maxDoubleDx = dy > 100 ? 185 : 265;

            if (singleJumpOk && dx <= maxSingleDx) {
              adj[i]!.push({
                toIdx: j,
                kind: 'jump',
                takeoffX: cand.takeoffX,
                takeoffY: a.y,
                landX: cand.landX,
                landY: b.y,
                cost: 25 + dy * 0.2 + dx * 0.1,
              });
              break;
            }
            if (hasDoubleJump && dx <= maxDoubleDx) {
              adj[i]!.push({
                toIdx: j,
                kind: 'double_jump',
                takeoffX: cand.takeoffX,
                takeoffY: a.y,
                landX: cand.landX,
                landY: b.y,
                cost: 35 + dy * 0.2 + dx * 0.1,
              });
              break;
            }
            if (hasDoubleJump && hasDash && Math.abs(dy) <= 32 && dx <= 415) {
              adj[i]!.push({
                toIdx: j,
                kind: 'chasm_jump_dash',
                takeoffX: cand.takeoffX,
                takeoffY: a.y,
                landX: cand.landX,
                landY: b.y,
                cost: 60 + dx * 0.1,
              });
              break;
            }
          }
        }
      }
    }

    return adj;
  }

  private computeJumpTakeoffCandidates(
    a: WalkableSurface,
    b: WalkableSurface,
    _hasDoubleJump: boolean,
  ): Array<{ takeoffX: number; landX: number }> {
    const out: Array<{ takeoffX: number; landX: number }> = [];

    if (b.oneWay) {
      // Can jump through one-way platforms from anywhere under or near B
      const idealLand = clamp(a.x + a.w * 0.5, b.x + 28, b.x + b.w - 28);
      const takeoffX = clamp(idealLand, a.x + 20, a.x + a.w - 20);
      out.push({ takeoffX, landX: idealLand });

      // Also edge-to-edge closest jump
      if (a.x + a.w < b.x) {
        out.push({ takeoffX: a.x + a.w - 20, landX: b.x + 28 });
      } else if (b.x + b.w < a.x) {
        out.push({ takeoffX: a.x + 20, landX: b.x + b.w - 28 });
      }
      return out;
    }

    // Solid platform B: takeoff MUST NOT be directly under [b.x - 16, b.x + b.w + 16] if B is higher
    const needClearance = a.y > b.y + 8;
    const minClearLeft = b.x - 32;
    const minClearRight = b.x + b.w + 32;

    if (!needClearance) {
      if (a.x + a.w <= b.x) {
        out.push({ takeoffX: a.x + a.w - 22, landX: b.x + 28 });
      } else if (b.x + b.w <= a.x) {
        out.push({ takeoffX: a.x + 22, landX: b.x + b.w - 28 });
      } else {
        const tx = clamp(b.x + b.w * 0.5, a.x + 20, a.x + a.w - 20);
        out.push({ takeoffX: tx, landX: clamp(tx, b.x + 24, b.x + b.w - 24) });
      }
      return out;
    }

    if (a.x + 14 <= minClearLeft) {
      const tx = clamp(minClearLeft - 6, a.x + 16, a.x + a.w - 16);
      if (tx <= b.x - 24) {
        out.push({ takeoffX: tx, landX: b.x + 28 });
      }
    }
    if (a.x + a.w - 14 >= minClearRight) {
      const tx = clamp(minClearRight + 6, a.x + 16, a.x + a.w - 16);
      if (tx >= b.x + b.w + 24) {
        out.push({ takeoffX: tx, landX: b.x + b.w - 28 });
      }
    }
    return out;
  }

  private shortestSurfaceStep(
    n: number,
    adj: SurfaceEdge[][],
    startIdx: number,
    goalIdx: number,
  ): SurfaceEdge | null {
    const dist = new Array<number>(n).fill(Infinity);
    const firstEdge = new Array<SurfaceEdge | null>(n).fill(null);
    const visited = new Array<boolean>(n).fill(false);
    dist[startIdx] = 0;

    for (let step = 0; step < n; step += 1) {
      let u = -1;
      let best = Infinity;
      for (let i = 0; i < n; i += 1) {
        if (!visited[i] && dist[i]! < best) {
          best = dist[i]!;
          u = i;
        }
      }
      if (u === -1 || u === goalIdx) break;
      visited[u] = true;

      for (const edge of adj[u]!) {
        const alt = dist[u]! + edge.cost;
        if (alt < dist[edge.toIdx]!) {
          dist[edge.toIdx] = alt;
          firstEdge[edge.toIdx] = u === startIdx ? edge : firstEdge[u]!;
        }
      }
    }

    return firstEdge[goalIdx] ?? null;
  }
}
