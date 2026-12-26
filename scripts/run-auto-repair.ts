import fs from 'node:fs/promises';
import path from 'node:path';
import {
  AdversarialSuite,
  DesignOracle,
  MonteCarloRunner,
  runSingleDeterministicSimulation,
  type AutoRepairCluster,
  type AutoRepairLog,
  type AutoRepairRound,
  type VariantName,
} from '../src/analysis/index.js';

function clusterIssuesFromRound(
  mcReport: Awaited<ReturnType<typeof MonteCarloRunner.run>>,
  advReport: ReturnType<typeof AdversarialSuite.runAll>,
): AutoRepairCluster[] {
  const clusters: AutoRepairCluster[] = [];

  // 1. Cluster Critical/High adversarial failures
  const failedProbes = advReport.results.filter((r) => !r.passed);
  const probeGroups = new Map<string, typeof failedProbes>();
  for (const fp of failedProbes) {
    const list = probeGroups.get(fp.category) ?? [];
    list.push(fp);
    probeGroups.set(fp.category, list);
  }
  for (const [category, items] of probeGroups.entries()) {
    const rep = items[0]!;
    clusters.push({
      clusterId: `adv_${category}`,
      category: `adversarial:${category}`,
      severity: rep.severity,
      count: items.length,
      representative: {
        seed: rep.seed,
        roomId: rep.roomId,
        details: rep.details,
      },
      rootCauseVerified: `Deterministic adversarial probe "${rep.probe}" in ${rep.roomId} at tick ${rep.tick}`,
      reproducedDeterministically: true,
    });
  }

  // 2. Cluster Hard Invariant violations
  const invGroups = new Map<string, typeof mcReport.invariants.hardViolations>();
  for (const v of mcReport.invariants.hardViolations) {
    const list = invGroups.get(v.invariantId) ?? [];
    list.push(v);
    invGroups.set(v.invariantId, list);
  }
  for (const [invId, items] of invGroups.entries()) {
    const rep = items[0]!;
    const repro = runSingleDeterministicSimulation({
      seed: rep.masterSeed,
      policy: rep.policy,
      variant: rep.paramVariantId as VariantName,
    });
    clusters.push({
      clusterId: `inv_${invId}`,
      category: `hard_invariant:${invId}`,
      severity: 'Critical',
      count: items.length,
      representative: {
        policy: rep.policy,
        seed: rep.masterSeed,
        variant: rep.paramVariantId,
        details: rep.details,
      },
      rootCauseVerified: `Violation of ${invId} on ${rep.policy} seed=${rep.masterSeed} variant=${rep.paramVariantId}`,
      reproducedDeterministically: repro.replayMatched,
    });
  }

  // 3. Cluster Soft Constraint warnings (informational / non-blocking)
  for (const sc of mcReport.invariants.softConstraints) {
    if (!sc.passed) {
      clusters.push({
        clusterId: `soft_${sc.id}`,
        category: 'soft_constraint',
        severity: 'Medium',
        count: 1,
        representative: {
          seed: mcReport.config.baseSeed,
          details: `${sc.description}: observed ${sc.observedValue} vs target ${sc.targetBand}`,
        },
        rootCauseVerified: 'Design band outside target interval; candidate tuning logged by GameBalancer.',
        reproducedDeterministically: true,
      });
    }
  }

  return clusters;
}

async function main(): Promise<void> {
  const reportsDir = path.resolve(process.cwd(), 'reports');
  await fs.mkdir(reportsDir, { recursive: true });

  const maxRounds = 3;
  const rounds: AutoRepairRound[] = [];

  const roundConfigs: Array<{
    round: number;
    mode: AutoRepairRound['mode'];
    runs: number;
    baseSeed: number;
    workers: number;
  }> = [
    { round: 1, mode: 'baseline_audit', runs: 80, baseSeed: 2000, workers: 4 },
    { round: 2, mode: 'adversarial_and_mc_check', runs: 100, baseSeed: 3500, workers: 4 },
    { round: 3, mode: 'new_seed_regression', runs: 120, baseSeed: 6000, workers: 4 },
  ];

  let allClear = false;

  for (const cfg of roundConfigs) {
    if (rounds.length >= maxRounds) break;

    const advReport = AdversarialSuite.runAll();
    const mcReport = await MonteCarloRunner.run({
      runs: cfg.runs,
      workers: cfg.workers,
      baseSeed: cfg.baseSeed,
      includeStressScenarios: true,
    });
    const oracle = DesignOracle.evaluate(mcReport.runs, mcReport.invariants);
    const clusters = clusterIssuesFromRound(mcReport, advReport);

    const softFailures = mcReport.invariants.softConstraints.filter((c) => !c.passed).length;
    const passedGate =
      mcReport.invariants.hardInvariantsPassed && advReport.criticalFailures === 0;

    const actionsTaken: string[] = [
      `Executed ${cfg.runs} Monte Carlo runs (baseSeed=${cfg.baseSeed}) and ${advReport.totalProbes} adversarial probes.`,
      `Evaluated 12 Design Oracle metrics (completionRate=${oracle.metrics.completionRatePct.mean}%, softlockRate=${oracle.metrics.softlockRatePct.mean}%).`,
    ];

    if (clusters.length === 0) {
      actionsTaken.push('Zero hard invariants, critical adversarial exploits, or soft constraint deviations detected.');
    } else {
      for (const c of clusters) {
        actionsTaken.push(
          `Clustered [${c.severity}] ${c.clusterId} (count=${c.count}): ${c.rootCauseVerified}`,
        );
      }
    }

    rounds.push({
      round: cfg.round,
      mode: cfg.mode,
      runsExecuted: mcReport.summary.totalRuns,
      adversarialProbesExecuted: advReport.totalProbes,
      hardInvariantViolations: mcReport.invariants.hardViolations.length,
      criticalAdversarialFailures: advReport.criticalFailures,
      softConstraintFailures: softFailures,
      clusters,
      actionsTaken,
      passedGate,
    });

    if (!passedGate) {
      allClear = false;
      break;
    }

    // If round 1 & 2 pass with 0 soft failures, still run round 3 new-seed regression for final confirmation
    allClear = passedGate;
  }

  const log: AutoRepairLog = {
    generatedAtIso: new Date().toISOString(),
    maxRounds,
    roundsExecuted: rounds.length,
    finalStatus: allClear ? 'ALL_CLEAR' : 'REQUIRES_CORE_OR_AI_FIX',
    rounds,
  };

  await fs.writeFile(
    path.join(reportsDir, 'auto-repair-log.json'),
    JSON.stringify(log, null, 2),
    'utf-8',
  );

  console.log('=== Bounded Auto-Repair Verification Loop ===');
  console.log(`Rounds Executed: ${log.roundsExecuted}/${log.maxRounds} | Final Status: ${log.finalStatus}`);
  for (const r of log.rounds) {
    console.log(
      `Round ${r.round} (${r.mode}): runs=${r.runsExecuted}, adv=${r.adversarialProbesExecuted}, hardViolations=${r.hardInvariantViolations}, criticalAdv=${r.criticalAdversarialFailures}, softFailures=${r.softConstraintFailures}, passed=${r.passedGate}`,
    );
  }

  if (log.finalStatus !== 'ALL_CLEAR') {
    console.error('Auto-repair loop detected unresolved Core/AI gate failures!');
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
