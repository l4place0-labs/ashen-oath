import { ALL_AI_POLICIES, type AiPolicyName } from '../ai/policies.js';
import type {
  DesignIssue,
  DesignOracleReport,
  InvariantCheckReport,
  MetricSummary,
  PolicyMetricsBreakdown,
  SimulationRunRecord,
  VariantMetricsBreakdown,
} from './types.js';

function round2(n: number): number {
  return Number(n.toFixed(2));
}

function round4(n: number): number {
  return Number(n.toFixed(4));
}

function quantile(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0]!;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  const frac = pos - lo;
  return sorted[lo]! * (1 - frac) + sorted[hi]! * frac;
}

export function computeMetricSummary(
  rawValues: readonly number[],
  decimals = 2,
): MetricSummary {
  const n = rawValues.length;
  if (n === 0) {
    return {
      n: 0,
      mean: 0,
      median: 0,
      p10: 0,
      p90: 0,
      min: 0,
      max: 0,
      stdDev: 0,
      ci95Low: 0,
      ci95High: 0,
    };
  }

  const fmt = decimals === 4 ? round4 : round2;
  const sorted = [...rawValues].sort((a, b) => a - b);
  let sum = 0;
  for (const v of sorted) sum += v;
  const mean = sum / n;

  let sqDiffSum = 0;
  for (const v of sorted) {
    const d = v - mean;
    sqDiffSum += d * d;
  }
  const variance = n > 1 ? sqDiffSum / (n - 1) : 0;
  const stdDev = Math.sqrt(variance);
  const se = n > 0 ? stdDev / Math.sqrt(n) : 0;
  // Normal 95% CI (z = 1.96)
  const margin = 1.96 * se;

  return {
    n,
    mean: fmt(mean),
    median: fmt(quantile(sorted, 0.5)),
    p10: fmt(quantile(sorted, 0.1)),
    p90: fmt(quantile(sorted, 0.9)),
    min: fmt(sorted[0]!),
    max: fmt(sorted[n - 1]!),
    stdDev: fmt(stdDev),
    ci95Low: fmt(mean - margin),
    ci95High: fmt(mean + margin),
  };
}

function computeProportionMetricSummary(flags: readonly boolean[]): MetricSummary {
  const n = flags.length;
  if (n === 0) {
    return computeMetricSummary([]);
  }
  const values: number[] = flags.map((b) => (b ? 100 : 0));
  const summary = computeMetricSummary(values, 2);
  // Wilson score 95% CI for binomial proportions (%)
  const p = values.reduce((a, b) => a + b, 0) / (100 * n);
  const z = 1.96;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p) + z2 / (4 * n)) / n)) / denom;
  return {
    ...summary,
    ci95Low: round2(Math.max(0, (center - half) * 100)),
    ci95High: round2(Math.min(100, (center + half) * 100)),
  };
}

function buildPolicyBreakdown(
  policy: AiPolicyName,
  runs: readonly SimulationRunRecord[],
): PolicyMetricsBreakdown {
  const completedRuns = runs.filter((r) => r.completed);
  const softlockedRuns = runs.filter((r) => r.softlocked).length;
  const timedOutRuns = runs.filter((r) => r.timedOut).length;

  return {
    policy,
    runs: runs.length,
    completionRatePct:
      runs.length > 0 ? round2((completedRuns.length / runs.length) * 100) : 0,
    softlockRatePct:
      runs.length > 0 ? round2((softlockedRuns / runs.length) * 100) : 0,
    timeoutRatePct:
      runs.length > 0 ? round2((timedOutRuns / runs.length) * 100) : 0,
    durationSecondsCompleted: computeMetricSummary(
      completedRuns.map((r) => r.durationSeconds),
    ),
    durationSecondsAll: computeMetricSummary(runs.map((r) => r.durationSeconds)),
    deathsPerRun: computeMetricSummary(runs.map((r) => r.deaths)),
    roomsDiscovered: computeMetricSummary(runs.map((r) => r.roomsDiscovered)),
    damageTaken: computeMetricSummary(runs.map((r) => r.stats.damageTaken)),
    healsUsed: computeMetricSummary(runs.map((r) => r.stats.healsUsed)),
    staminaDepletions: computeMetricSummary(
      runs.map((r) => r.stats.staminaDepletions),
    ),
    guardBreaks: computeMetricSummary(runs.map((r) => r.stats.guardBreaks)),
    crimsonPaladinTtkSeconds: computeMetricSummary(
      runs
        .map((r) => r.bossTtkSeconds.crimson_paladin)
        .filter((v): v is number => v !== null),
    ),
    ashenKingTtkSeconds: computeMetricSummary(
      runs
        .map((r) => r.bossTtkSeconds.ashen_king)
        .filter((v): v is number => v !== null),
    ),
    shadowDashUnlockSeconds: computeMetricSummary(
      runs
        .map((r) => r.abilityUnlockSeconds.shadow_dash)
        .filter((v): v is number => v !== null),
    ),
    ashenLeapUnlockSeconds: computeMetricSummary(
      runs
        .map((r) => r.abilityUnlockSeconds.ashen_leap)
        .filter((v): v is number => v !== null),
    ),
    backtrackEfficiency: computeMetricSummary(
      runs.map((r) => r.backtrackEfficiency),
      4,
    ),
  };
}

export class DesignOracle {
  static evaluate(
    runs: readonly SimulationRunRecord[],
    invariants?: InvariantCheckReport,
  ): DesignOracleReport {
    const defaultRuns = runs.filter((r) => !r.isStressScenario);
    const stressRuns = runs.filter((r) => r.isStressScenario);
    const completedRuns = runs.filter((r) => r.completed);

    const metrics: DesignOracleReport['metrics'] = {
      completionRatePct: computeProportionMetricSummary(
        runs.map((r) => r.completed),
      ),
      playthroughDurationSeconds: computeMetricSummary(
        completedRuns.map((r) => r.durationSeconds),
      ),
      playthroughDurationAllSeconds: computeMetricSummary(
        runs.map((r) => r.durationSeconds),
      ),
      deathsPerRun: computeMetricSummary(runs.map((r) => r.deaths)),
      roomsDiscoveredCount: computeMetricSummary(
        runs.map((r) => r.roomsDiscovered),
      ),
      roomsDiscoveredPct: computeMetricSummary(
        runs.map((r) => r.roomsDiscoveredPct),
      ),
      totalDamageTaken: computeMetricSummary(
        runs.map((r) => r.stats.damageTaken),
      ),
      healChargesUsed: computeMetricSummary(runs.map((r) => r.stats.healsUsed)),
      staminaDepletions: computeMetricSummary(
        runs.map((r) => r.stats.staminaDepletions),
      ),
      guardBreaks: computeMetricSummary(runs.map((r) => r.stats.guardBreaks)),
      crimsonPaladinTtkSeconds: computeMetricSummary(
        runs
          .map((r) => r.bossTtkSeconds.crimson_paladin)
          .filter((v): v is number => v !== null),
      ),
      ashenKingTtkSeconds: computeMetricSummary(
        runs
          .map((r) => r.bossTtkSeconds.ashen_king)
          .filter((v): v is number => v !== null),
      ),
      shadowDashUnlockSeconds: computeMetricSummary(
        runs
          .map((r) => r.abilityUnlockSeconds.shadow_dash)
          .filter((v): v is number => v !== null),
      ),
      ashenLeapUnlockSeconds: computeMetricSummary(
        runs
          .map((r) => r.abilityUnlockSeconds.ashen_leap)
          .filter((v): v is number => v !== null),
      ),
      backtrackEfficiencyRatio: computeMetricSummary(
        runs.map((r) => r.backtrackEfficiency),
        4,
      ),
      softlockRatePct: computeProportionMetricSummary(
        runs.map((r) => r.softlocked),
      ),
      timeoutRatePct: computeProportionMetricSummary(
        runs.map((r) => r.timedOut),
      ),
      softlockOrTimeoutRatePct: computeProportionMetricSummary(
        runs.map((r) => r.softlocked || r.timedOut),
      ),
    };

    const perPolicy = {} as Record<AiPolicyName, PolicyMetricsBreakdown>;
    for (const p of ALL_AI_POLICIES) {
      perPolicy[p] = buildPolicyBreakdown(
        p,
        runs.filter((r) => r.policy === p),
      );
    }

    const perVariant: Record<string, VariantMetricsBreakdown> = {};
    const variantNames = Array.from(new Set(runs.map((r) => r.paramVariantId)));
    for (const v of variantNames) {
      const vRuns = runs.filter((r) => r.paramVariantId === v);
      const vCompleted = vRuns.filter((r) => r.completed);
      const sumCompletedDur = vCompleted.reduce((a, b) => a + b.durationSeconds, 0);
      const sumDeaths = vRuns.reduce((a, b) => a + b.deaths, 0);
      const sumDmg = vRuns.reduce((a, b) => a + b.stats.damageTaken, 0);
      const sumHeals = vRuns.reduce((a, b) => a + b.stats.healsUsed, 0);
      perVariant[v] = {
        variant: v,
        isStressScenario: vRuns.some((r) => r.isStressScenario),
        runs: vRuns.length,
        completionRatePct:
          vRuns.length > 0
            ? round2((vCompleted.length / vRuns.length) * 100)
            : 0,
        softlockRatePct:
          vRuns.length > 0
            ? round2(
                (vRuns.filter((r) => r.softlocked).length / vRuns.length) * 100,
              )
            : 0,
        avgDurationSecondsCompleted:
          vCompleted.length > 0 ? round2(sumCompletedDur / vCompleted.length) : 0,
        avgDeaths: vRuns.length > 0 ? round2(sumDeaths / vRuns.length) : 0,
        avgDamageTaken: vRuns.length > 0 ? round2(sumDmg / vRuns.length) : 0,
        avgHealsUsed: vRuns.length > 0 ? round2(sumHeals / vRuns.length) : 0,
      };
    }

    let fastestWin: DesignOracleReport['extremes']['fastestWin'] = null;
    let slowestWin: DesignOracleReport['extremes']['slowestWin'] = null;
    for (const r of completedRuns) {
      if (!fastestWin || r.durationSeconds < fastestWin.durationSeconds) {
        fastestWin = {
          policy: r.policy,
          seed: r.masterSeed,
          variant: r.paramVariantId,
          durationSeconds: r.durationSeconds,
        };
      }
      if (!slowestWin || r.durationSeconds > slowestWin.durationSeconds) {
        slowestWin = {
          policy: r.policy,
          seed: r.masterSeed,
          variant: r.paramVariantId,
          durationSeconds: r.durationSeconds,
        };
      }
    }

    let highestDeaths: DesignOracleReport['extremes']['highestDeaths'] = null;
    let highestDamageTaken: DesignOracleReport['extremes']['highestDamageTaken'] =
      null;
    for (const r of runs) {
      if (!highestDeaths || r.deaths > highestDeaths.deaths) {
        highestDeaths = {
          policy: r.policy,
          seed: r.masterSeed,
          variant: r.paramVariantId,
          deaths: r.deaths,
          completed: r.completed,
        };
      }
      if (
        !highestDamageTaken ||
        r.stats.damageTaken > highestDamageTaken.damageTaken
      ) {
        highestDamageTaken = {
          policy: r.policy,
          seed: r.masterSeed,
          variant: r.paramVariantId,
          damageTaken: r.stats.damageTaken,
        };
      }
    }

    const sampleFailedRuns = runs
      .filter((r) => !r.completed)
      .slice(0, 10)
      .map((r) => ({
        policy: r.policy,
        seed: r.masterSeed,
        variant: r.paramVariantId,
        durationSeconds: r.durationSeconds,
        deaths: r.deaths,
        roomsDiscovered: r.roomsDiscovered,
      }));

    const flaggedIssues: DesignIssue[] = [];

    if (invariants && !invariants.hardInvariantsPassed) {
      flaggedIssues.push({
        id: 'HARD_INVARIANT_FAILURE',
        severity: 'critical',
        category: 'correctness',
        title: 'Hard Design Invariant Violated',
        description: `${invariants.hardViolations.length} hard invariant violation(s) detected across simulation runs.`,
        evidence: {
          violations: invariants.hardViolations.slice(0, 10),
        },
      });
    }

    if (invariants) {
      for (const sc of invariants.softConstraints) {
        if (!sc.passed) {
          flaggedIssues.push({
            id: `SOFT_CONSTRAINT_${sc.id.toUpperCase()}`,
            severity: 'warning',
            category: 'pacing_or_difficulty',
            title: `Soft Constraint Out of Band: ${sc.description}`,
            description: `Observed ${sc.observedValue} vs target band ${sc.targetBand} (n=${sc.sampleSize}).`,
            evidence: {
              constraintId: sc.id,
              targetBand: sc.targetBand,
              observedValue: sc.observedValue,
              sampleSize: sc.sampleSize,
            },
          });
        }
      }
    }

    // Check Boss TTK balance & Novice / Stress behavior
    if (
      metrics.crimsonPaladinTtkSeconds.n > 0 &&
      metrics.crimsonPaladinTtkSeconds.mean < 20
    ) {
      flaggedIssues.push({
        id: 'PALADIN_TTK_FAST',
        severity: 'info',
        category: 'boss_pacing',
        title: 'Crimson Paladin TTK below 20s target',
        description: `Average Crimson Paladin TTK is ${metrics.crimsonPaladinTtkSeconds.mean}s (95% CI [${metrics.crimsonPaladinTtkSeconds.ci95Low}s, ${metrics.crimsonPaladinTtkSeconds.ci95High}s]).`,
        evidence: { ...metrics.crimsonPaladinTtkSeconds },
      });
    }

    if (
      metrics.ashenKingTtkSeconds.n > 0 &&
      metrics.ashenKingTtkSeconds.mean < 20
    ) {
      flaggedIssues.push({
        id: 'ASHEN_KING_TTK_FAST',
        severity: 'info',
        category: 'boss_pacing',
        title: 'Ashen King TTK below 20s target',
        description: `Average Ashen King TTK is ${metrics.ashenKingTtkSeconds.mean}s (95% CI [${metrics.ashenKingTtkSeconds.ci95Low}s, ${metrics.ashenKingTtkSeconds.ci95High}s]).`,
        evidence: { ...metrics.ashenKingTtkSeconds },
      });
    }

    if (perPolicy.Novice.runs > 0 && perPolicy.Novice.completionRatePct > 65) {
      flaggedIssues.push({
        id: 'NOVICE_WIN_RATE_HIGH',
        severity: 'warning',
        category: 'difficulty_curve',
        title: 'Novice completion rate exceeds 65% ceiling',
        description: `Novice policy completed ${perPolicy.Novice.completionRatePct}% of runs (target 15%..65%).`,
        evidence: {
          noviceCompletionRatePct: perPolicy.Novice.completionRatePct,
          noviceAvgDeaths: perPolicy.Novice.deathsPerRun.mean,
        },
      });
    } else if (
      perPolicy.Novice.runs > 0 &&
      perPolicy.Novice.completionRatePct < 15
    ) {
      flaggedIssues.push({
        id: 'NOVICE_WIN_RATE_LOW',
        severity: 'warning',
        category: 'difficulty_curve',
        title: 'Novice completion rate below 15% floor',
        description: `Novice policy completed only ${perPolicy.Novice.completionRatePct}% of runs (target 15%..65%).`,
        evidence: {
          noviceCompletionRatePct: perPolicy.Novice.completionRatePct,
          noviceAvgDeaths: perPolicy.Novice.deathsPerRun.mean,
        },
      });
    }

    const stressEntry = perVariant.stress_extreme;
    if (stressEntry && stressEntry.completionRatePct < 50) {
      flaggedIssues.push({
        id: 'STRESS_EXTREME_ATTRITION',
        severity: 'info',
        category: 'stress_resilience',
        title: 'High attrition under combined stress scenario',
        description: `Combined stress_extreme variant (low_heal_2 + enemy_dmg_plus_15 + stamina_tight) yielded ${stressEntry.completionRatePct}% completion with ${stressEntry.avgDeaths} avg deaths.`,
        evidence: { ...stressEntry },
      });
    }

    const uncertaintyNotes: string[] = [
      `95% confidence intervals use normal approximation (mean ± 1.96*SE) for continuous metrics and Wilson score intervals for binomial rates.`,
      `Monte Carlo sample includes ${defaultRuns.length} standard/single-perturbation runs and ${stressRuns.length} combined extreme stress runs (total n=${runs.length}).`,
      `AI policies run under strict ObservationAdapter isolation (undiscovered rooms, hidden enemies, and RNG state remain inaccessible).`,
    ];

    return {
      generatedAtIso: new Date().toISOString(),
      totalRuns: runs.length,
      defaultVariantRuns: defaultRuns.length,
      stressRuns: stressRuns.length,
      metrics,
      perPolicy,
      perVariant,
      extremes: {
        fastestWin,
        slowestWin,
        highestDeaths,
        highestDamageTaken,
        sampleFailedRuns,
      },
      uncertaintyNotes,
      flaggedIssues,
    };
  }
}
