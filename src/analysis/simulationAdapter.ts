import { runAiPlaythrough, type PlaythroughResult } from '../ai/AiAgent.js';
import {
  FIXED_DT,
  getVariantOverrides,
  type BalanceConfig,
} from '../core/config/balance.js';
import type { AbilityId, BossId, DeepPartial } from '../core/types/common.js';
import type {
  MonteCarloTask,
  ProgressionEventMarker,
  SimulationRunRecord,
  VariantName,
} from './types.js';

function mergeOverrides(
  ...parts: Array<DeepPartial<BalanceConfig> | undefined>
): DeepPartial<BalanceConfig> {
  const result: Record<string, unknown> = {};
  for (const part of parts) {
    if (!part) continue;
    for (const [k, v] of Object.entries(part)) {
      if (v === undefined) continue;
      const existing = result[k];
      if (
        v !== null &&
        typeof v === 'object' &&
        !Array.isArray(v) &&
        existing !== null &&
        typeof existing === 'object' &&
        !Array.isArray(existing)
      ) {
        result[k] = mergeOverrides(
          existing as DeepPartial<BalanceConfig>,
          v as DeepPartial<BalanceConfig>,
        );
      } else {
        result[k] = v;
      }
    }
  }
  return result as DeepPartial<BalanceConfig>;
}

export function resolveVariantSpec(variant: VariantName): {
  paramVariantId: VariantName;
  balanceOverrides?: DeepPartial<BalanceConfig>;
  isStressScenario: boolean;
} {
  if (variant === 'stress_extreme') {
    return {
      paramVariantId: variant,
      balanceOverrides: mergeOverrides(
        getVariantOverrides('low_heal_2'),
        getVariantOverrides('enemy_dmg_plus_15'),
        getVariantOverrides('stamina_tight'),
      ),
      isStressScenario: true,
    };
  }
  if (variant === 'stress_boss_rush') {
    return {
      paramVariantId: variant,
      balanceOverrides: mergeOverrides(
        getVariantOverrides('boss_fast_telegraph'),
        getVariantOverrides('enemy_hp_plus_15'),
        getVariantOverrides('enemy_dmg_plus_15'),
      ),
      isStressScenario: true,
    };
  }
  return {
    paramVariantId: variant,
    balanceOverrides: undefined,
    isStressScenario: false,
  };
}

export function analyzePlaythroughResult(
  result: PlaythroughResult,
  runIndex: number,
  isStressScenario: boolean,
): SimulationRunRecord {
  const unlockedAbilitiesAtTick = new Set<AbilityId>();
  const defeatedBossesAtTick = new Set<BossId>();
  const gateViolations: string[] = [];
  const bossBypassViolations: string[] = [];
  const softlockReasons: string[] = [];
  const progressionMarkers: ProgressionEventMarker[] = [];

  for (const ev of result.events) {
    if (ev.type === 'ABILITY_UNLOCKED') {
      unlockedAbilitiesAtTick.add(ev.payload.ability);
      progressionMarkers.push({
        tick: ev.tick,
        type: ev.type,
        detail: ev.payload.ability,
      });
    } else if (ev.type === 'ROOM_DISCOVERED') {
      const roomId = ev.payload.roomId;
      progressionMarkers.push({
        tick: ev.tick,
        type: ev.type,
        detail: roomId,
      });

      if (roomId === 'cat_descent' && !unlockedAbilitiesAtTick.has('shadow_dash')) {
        gateViolations.push(`tick=${ev.tick}: entered cat_descent without shadow_dash`);
      }
      if (
        roomId === 'cc_secret_ossuary' &&
        !unlockedAbilitiesAtTick.has('shadow_dash') &&
        !unlockedAbilitiesAtTick.has('ashen_leap')
      ) {
        gateViolations.push(
          `tick=${ev.tick}: entered cc_secret_ossuary without shadow_dash or ashen_leap`,
        );
      }
      if (roomId === 'ak_bridge' && !unlockedAbilitiesAtTick.has('ashen_leap')) {
        gateViolations.push(`tick=${ev.tick}: entered ak_bridge without ashen_leap`);
      }
      if (
        roomId === 'ak_courtyard' &&
        (!unlockedAbilitiesAtTick.has('ashen_leap') ||
          !unlockedAbilitiesAtTick.has('shadow_dash'))
      ) {
        gateViolations.push(
          `tick=${ev.tick}: entered ak_courtyard without both ashen_leap and shadow_dash`,
        );
      }
    } else if (ev.type === 'BOSS_STARTED') {
      progressionMarkers.push({
        tick: ev.tick,
        type: ev.type,
        detail: ev.payload.bossId,
      });
    } else if (ev.type === 'BOSS_DEFEATED') {
      defeatedBossesAtTick.add(ev.payload.bossId);
      progressionMarkers.push({
        tick: ev.tick,
        type: ev.type,
        detail: ev.payload.bossId,
      });
    } else if (ev.type === 'PLAYER_SOFTLOCKED') {
      softlockReasons.push(
        `tick=${ev.tick} room=${ev.payload.roomId} reason=${ev.payload.reason} (${ev.payload.x},${ev.payload.y})`,
      );
    } else if (ev.type === 'GAME_COMPLETED') {
      progressionMarkers.push({
        tick: ev.tick,
        type: ev.type,
        detail: ev.payload.endingType,
      });
      if (!defeatedBossesAtTick.has('crimson_paladin')) {
        bossBypassViolations.push(
          `tick=${ev.tick}: GAME_COMPLETED without defeating crimson_paladin`,
        );
      }
      if (!defeatedBossesAtTick.has('ashen_king')) {
        bossBypassViolations.push(
          `tick=${ev.tick}: GAME_COMPLETED without defeating ashen_king`,
        );
      }
    }
  }

  const crimsonPaladinTtkTicks = result.bossTtkTicks.crimson_paladin;
  const ashenKingTtkTicks = result.bossTtkTicks.ashen_king;
  const shadowDashUnlockTicks = result.abilityUnlockTicks.shadow_dash;
  const ashenLeapUnlockTicks = result.abilityUnlockTicks.ashen_leap;

  const backtrackEfficiency = Number(
    (result.roomsDiscovered / Math.max(1, result.stats.totalRoomTransitions)).toFixed(4),
  );

  return {
    runIndex,
    policy: result.policy,
    masterSeed: result.masterSeed,
    paramVariantId: result.paramVariantId,
    isStressScenario,
    completed: result.completed,
    timedOut: result.timedOut,
    softlocked: result.softlocked,
    endingType: result.endingType,
    totalTicks: result.totalTicks,
    durationSeconds: result.durationSeconds,
    deaths: result.deaths,
    roomsDiscovered: result.roomsDiscovered,
    roomsDiscoveredPct: Number(((result.roomsDiscovered / 15) * 100).toFixed(2)),
    discoveredRoomIds: result.discoveredRoomIds,
    abilitiesUnlocked: result.abilitiesUnlocked,
    defeatedBosses: result.defeatedBosses,
    collectedRelics: result.collectedRelics,
    loreReadCount: result.loreReadIds.length,
    unlockedShortcuts: result.unlockedShortcuts,
    bossTtkSeconds: {
      crimson_paladin:
        crimsonPaladinTtkTicks !== undefined
          ? Number((crimsonPaladinTtkTicks * FIXED_DT).toFixed(2))
          : null,
      ashen_king:
        ashenKingTtkTicks !== undefined
          ? Number((ashenKingTtkTicks * FIXED_DT).toFixed(2))
          : null,
    },
    abilityUnlockSeconds: {
      shadow_dash:
        shadowDashUnlockTicks !== undefined
          ? Number((shadowDashUnlockTicks * FIXED_DT).toFixed(2))
          : null,
      ashen_leap:
        ashenLeapUnlockTicks !== undefined
          ? Number((ashenLeapUnlockTicks * FIXED_DT).toFixed(2))
          : null,
    },
    backtrackEfficiency,
    stats: result.stats,
    mctsInvocations: result.mctsInvocations,
    initialStateHash: result.replay.initialStateHash,
    finalStateHash: result.finalStateHash,
    gateViolations,
    bossBypassViolations,
    softlockReasons,
    progressionMarkers,
  };
}

export function executeSimulationTask(task: MonteCarloTask): {
  record: SimulationRunRecord;
  playthrough: PlaythroughResult;
} {
  const variantSpec = resolveVariantSpec(task.paramVariantId);
  const playthrough = runAiPlaythrough({
    policy: task.policy,
    masterSeed: task.masterSeed,
    paramVariantId: task.paramVariantId,
    balanceOverrides: task.balanceOverrides ?? variantSpec.balanceOverrides,
    maxTicks: task.maxTicks,
  });

  const record = analyzePlaythroughResult(
    playthrough,
    task.runIndex,
    task.isStressScenario || variantSpec.isStressScenario,
  );

  return { record, playthrough };
}
