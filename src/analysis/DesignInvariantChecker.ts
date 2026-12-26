import type { AiPolicyName } from '../ai/policies.js';
import type {
  HardInvariantId,
  InvariantCheckReport,
  InvariantViolation,
  SimulationRunRecord,
  SoftConstraintCheck,
} from './types.js';

export interface ReplayDeterminismSummary {
  totalChecked: number;
  matched: number;
  mismatches: Array<{
    policy: AiPolicyName;
    masterSeed: number;
    paramVariantId: string;
    reason: string;
  }>;
}

function mean(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  let sum = 0;
  for (const v of values) sum += v;
  return Number((sum / values.length).toFixed(2));
}

export class DesignInvariantChecker {
  static evaluate(
    runs: readonly SimulationRunRecord[],
    replaySummary?: ReplayDeterminismSummary,
  ): InvariantCheckReport {
    const violations: InvariantViolation[] = [];

    let softlockViolations = 0;
    let gateSkipViolations = 0;
    let bossBypassViolations = 0;
    let wallClipViolations = 0;

    let paladinDefeats = 0;
    let kingDefeats = 0;

    for (const run of runs) {
      if (run.softlocked || run.softlockReasons.length > 0) {
        const hasOob = run.softlockReasons.some((r) => r.includes('out_of_bounds'));
        if (hasOob) {
          wallClipViolations += 1;
          violations.push({
            invariantId: 'NO_WALL_CLIP_OOB',
            runIndex: run.runIndex,
            policy: run.policy,
            masterSeed: run.masterSeed,
            paramVariantId: run.paramVariantId,
            details: run.softlockReasons.join('; '),
          });
        }
        softlockViolations += 1;
        violations.push({
          invariantId: 'NO_CRITICAL_SOFTLOCK',
          runIndex: run.runIndex,
          policy: run.policy,
          masterSeed: run.masterSeed,
          paramVariantId: run.paramVariantId,
          details:
            run.softlockReasons.length > 0
              ? run.softlockReasons.join('; ')
              : 'PLAYER_SOFTLOCKED emitted',
        });
      }

      if (run.gateViolations.length > 0) {
        gateSkipViolations += 1;
        violations.push({
          invariantId: 'NO_ABILITY_GATE_SKIP',
          runIndex: run.runIndex,
          policy: run.policy,
          masterSeed: run.masterSeed,
          paramVariantId: run.paramVariantId,
          details: run.gateViolations.join('; '),
        });
      }

      if (run.bossBypassViolations.length > 0) {
        bossBypassViolations += 1;
        violations.push({
          invariantId: 'NO_BOSS_BYPASS',
          runIndex: run.runIndex,
          policy: run.policy,
          masterSeed: run.masterSeed,
          paramVariantId: run.paramVariantId,
          details: run.bossBypassViolations.join('; '),
        });
      }

      if (run.defeatedBosses.includes('crimson_paladin')) {
        paladinDefeats += 1;
      }
      if (run.defeatedBosses.includes('ashen_king')) {
        kingDefeats += 1;
      }
    }

    let unbeatableBossViolations = 0;
    if (runs.length > 0) {
      if (paladinDefeats === 0) {
        unbeatableBossViolations += 1;
        violations.push({
          invariantId: 'NO_UNBEATABLE_BOSS',
          runIndex: 0,
          policy: runs[0]!.policy,
          masterSeed: runs[0]!.masterSeed,
          paramVariantId: runs[0]!.paramVariantId,
          details: 'crimson_paladin was never defeated across all simulated runs',
        });
      }
      if (kingDefeats === 0) {
        unbeatableBossViolations += 1;
        violations.push({
          invariantId: 'NO_UNBEATABLE_BOSS',
          runIndex: 0,
          policy: runs[0]!.policy,
          masterSeed: runs[0]!.masterSeed,
          paramVariantId: runs[0]!.paramVariantId,
          details: 'ashen_king was never defeated across all simulated runs',
        });
      }
    }

    let replayViolations = 0;
    if (replaySummary) {
      if (replaySummary.totalChecked === 0 || replaySummary.matched < replaySummary.totalChecked) {
        replayViolations = Math.max(1, replaySummary.mismatches.length);
        for (const m of replaySummary.mismatches) {
          violations.push({
            invariantId: 'REPLAY_DETERMINISM_100',
            runIndex: -1,
            policy: m.policy,
            masterSeed: m.masterSeed,
            paramVariantId: m.paramVariantId,
            details: m.reason,
          });
        }
        if (replaySummary.totalChecked === 0) {
          violations.push({
            invariantId: 'REPLAY_DETERMINISM_100',
            runIndex: -1,
            policy: 'Conservative',
            masterSeed: 0,
            paramVariantId: 'default',
            details: 'Zero replay determinism checks were executed',
          });
        }
      }
    }

    const hardInvariantSummary: Record<
      HardInvariantId,
      { passed: boolean; violationCount: number; description: string }
    > = {
      NO_CRITICAL_SOFTLOCK: {
        passed: softlockViolations === 0,
        violationCount: softlockViolations,
        description: 'Zero PLAYER_SOFTLOCKED events on any playthrough',
      },
      NO_ABILITY_GATE_SKIP: {
        passed: gateSkipViolations === 0,
        violationCount: gateSkipViolations,
        description:
          'No entry into shadow_dash or ashen_leap gated rooms without unlocking required abilities first',
      },
      NO_BOSS_BYPASS: {
        passed: bossBypassViolations === 0,
        violationCount: bossBypassViolations,
        description:
          'GAME_COMPLETED strictly requires both crimson_paladin and ashen_king defeated',
      },
      NO_WALL_CLIP_OOB: {
        passed: wallClipViolations === 0,
        violationCount: wallClipViolations,
        description: 'No out-of-bounds wall clip softlocks',
      },
      NO_UNBEATABLE_BOSS: {
        passed: unbeatableBossViolations === 0,
        violationCount: unbeatableBossViolations,
        description: 'Both Crimson Paladin and Ashen King are defeatable via normal inputs',
      },
      REPLAY_DETERMINISM_100: {
        passed: replayViolations === 0,
        violationCount: replayViolations,
        description: '100% bit-exact state hash and event signature replay determinism',
      },
    };

    const hardInvariantsPassed = violations.length === 0;

    // Soft constraints evaluated primarily on baseline / non-stress runs when present
    const baselineRuns = runs.filter((r) => !r.isStressScenario);
    const evalPool = baselineRuns.length > 0 ? baselineRuns : runs;

    const speedrunnerCompleted = evalPool
      .filter((r) => r.policy === 'Speedrunner' && r.completed)
      .map((r) => r.durationSeconds);
    const speedrunnerAvg = mean(speedrunnerCompleted);

    const explorerCompleted = evalPool
      .filter((r) => r.policy === 'Explorer' && r.completed)
      .map((r) => r.durationSeconds);
    const explorerAvg = mean(explorerCompleted);

    const conservativeRuns = evalPool.filter((r) => r.policy === 'Conservative');
    const conservativeWinRate =
      conservativeRuns.length > 0
        ? Number(
            (
              (conservativeRuns.filter((r) => r.completed).length / conservativeRuns.length) *
              100
            ).toFixed(2),
          )
        : null;

    const aggressiveRuns = evalPool.filter((r) => r.policy === 'Aggressive');
    const aggressiveWinRate =
      aggressiveRuns.length > 0
        ? Number(
            (
              (aggressiveRuns.filter((r) => r.completed).length / aggressiveRuns.length) *
              100
            ).toFixed(2),
          )
        : null;

    const noviceRuns = evalPool.filter((r) => r.policy === 'Novice');
    const noviceWinRate =
      noviceRuns.length > 0
        ? Number(
            (
              (noviceRuns.filter((r) => r.completed).length / noviceRuns.length) *
              100
            ).toFixed(2),
          )
        : null;

    const bossTtks: number[] = [];
    for (const r of evalPool) {
      if (r.bossTtkSeconds.crimson_paladin !== null) {
        bossTtks.push(r.bossTtkSeconds.crimson_paladin);
      }
      if (r.bossTtkSeconds.ashen_king !== null) {
        bossTtks.push(r.bossTtkSeconds.ashen_king);
      }
    }
    const avgBossTtk = mean(bossTtks);

    const softConstraints: SoftConstraintCheck[] = [
      {
        id: 'speedrunner_clear_time_60_240s',
        description: 'Speedrunner average clear time within [60s, 240s]',
        targetBand: '60s..240s',
        observedValue: speedrunnerAvg,
        passed: speedrunnerAvg === null ? true : speedrunnerAvg >= 60 && speedrunnerAvg <= 240,
        sampleSize: speedrunnerCompleted.length,
        note: speedrunnerCompleted.length === 0 ? 'No Speedrunner runs in pool' : undefined,
      },
      {
        id: 'explorer_clear_time_120_480s',
        description: 'Explorer average clear time within [120s, 480s]',
        targetBand: '120s..480s',
        observedValue: explorerAvg,
        passed: explorerAvg === null ? true : explorerAvg >= 120 && explorerAvg <= 480,
        sampleSize: explorerCompleted.length,
        note: explorerCompleted.length === 0 ? 'No Explorer runs in pool' : undefined,
      },
      {
        id: 'conservative_win_rate_gte_75',
        description: 'Conservative win rate >= 75%',
        targetBand: '>= 75%',
        observedValue: conservativeWinRate,
        passed: conservativeWinRate === null ? true : conservativeWinRate >= 75,
        sampleSize: conservativeRuns.length,
      },
      {
        id: 'aggressive_win_rate_gte_75',
        description: 'Aggressive win rate >= 75%',
        targetBand: '>= 75%',
        observedValue: aggressiveWinRate,
        passed: aggressiveWinRate === null ? true : aggressiveWinRate >= 75,
        sampleSize: aggressiveRuns.length,
      },
      {
        id: 'novice_win_rate_15_65',
        description: 'Novice win rate within [15%, 65%]',
        targetBand: '15%..65%',
        observedValue: noviceWinRate,
        passed: noviceWinRate === null ? true : noviceWinRate >= 15 && noviceWinRate <= 65,
        sampleSize: noviceRuns.length,
      },
      {
        id: 'avg_boss_ttk_20_120s',
        description: 'Average boss TTK within [20s, 120s]',
        targetBand: '20s..120s',
        observedValue: avgBossTtk,
        passed: avgBossTtk === null ? true : avgBossTtk >= 20 && avgBossTtk <= 120,
        sampleSize: bossTtks.length,
      },
    ];

    const softConstraintsPassed = softConstraints.every((c) => c.passed);

    return {
      generatedAtIso: new Date().toISOString(),
      totalRunsChecked: runs.length,
      hardInvariantsPassed,
      hardInvariantSummary,
      hardViolations: violations,
      softConstraintsPassed,
      softConstraints,
    };
  }
}
