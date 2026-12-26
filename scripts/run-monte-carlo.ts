import fs from 'node:fs/promises';
import path from 'node:path';
import { ALL_AI_POLICIES, type AiPolicyName } from '../src/ai/policies.js';
import {
  DesignOracle,
  GameBalancer,
  MonteCarloRunner,
  runSingleDeterministicSimulation,
  type VariantName,
} from '../src/analysis/index.js';

interface ParsedCliArgs {
  runs: number;
  workers: number;
  seed: number;
  policy?: AiPolicyName;
  variant?: VariantName;
  single: boolean;
}

function parseArgs(argv: readonly string[]): ParsedCliArgs {
  const args: ParsedCliArgs = {
    runs: 1200,
    workers: 4,
    seed: 1000,
    single: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const raw = argv[i]!;
    if (raw === '--') continue;
    let key = raw;
    let val: string | undefined;
    if (raw.includes('=')) {
      const idx = raw.indexOf('=');
      key = raw.slice(0, idx);
      val = raw.slice(idx + 1);
    } else if (i + 1 < argv.length && !argv[i + 1]!.startsWith('--')) {
      val = argv[i + 1];
      i += 1;
    }

    if (key === '--runs' && val !== undefined) {
      args.runs = Math.max(1, Number.parseInt(val, 10));
    } else if (key === '--workers' && val !== undefined) {
      args.workers = Math.max(1, Number.parseInt(val, 10));
    } else if (key === '--seed' && val !== undefined) {
      args.seed = Number.parseInt(val, 10);
    } else if (key === '--policy' && val !== undefined) {
      if (!ALL_AI_POLICIES.includes(val as AiPolicyName)) {
        throw new Error(`Unknown policy "${val}". Valid: ${ALL_AI_POLICIES.join(', ')}`);
      }
      args.policy = val as AiPolicyName;
      args.single = true;
    } else if (key === '--variant' && val !== undefined) {
      args.variant = val as VariantName;
      args.single = true;
    } else if (key === '--single') {
      args.single = true;
    }
  }

  return args;
}

async function main(): Promise<void> {
  const cli = parseArgs(process.argv.slice(2));

  if (cli.single) {
    const policy = cli.policy ?? 'Conservative';
    const variant = cli.variant ?? 'default';
    console.log(
      `=== Single-Run Exact Reproduction (seed=${cli.seed}, policy=${policy}, variant=${variant}) ===`,
    );
    const { record, replayMatched } = runSingleDeterministicSimulation({
      seed: cli.seed,
      policy,
      variant,
    });
    console.log(JSON.stringify({ replayMatched, record }, null, 2));
    if (
      !replayMatched ||
      record.softlocked ||
      record.gateViolations.length > 0 ||
      record.bossBypassViolations.length > 0
    ) {
      process.exit(1);
    }
    return;
  }

  const reportsDir = path.resolve(process.cwd(), 'reports');
  await fs.mkdir(reportsDir, { recursive: true });

  console.log(
    `=== Running Monte Carlo Simulation (runs=${cli.runs}, workers=${cli.workers}, baseSeed=${cli.seed}) ===`,
  );

  const mcReport = await MonteCarloRunner.run({
    runs: cli.runs,
    workers: cli.workers,
    baseSeed: cli.seed,
    includeStressScenarios: true,
  });

  const oracleReport = DesignOracle.evaluate(mcReport.runs, mcReport.invariants);
  const balanceReport = GameBalancer.proposeCandidates(
    oracleReport,
    mcReport.invariants,
  );

  await fs.writeFile(
    path.join(reportsDir, 'monte-carlo-report.json'),
    JSON.stringify(mcReport, null, 2),
    'utf-8',
  );
  await fs.writeFile(
    path.join(reportsDir, 'design-oracle.json'),
    JSON.stringify(oracleReport, null, 2),
    'utf-8',
  );
  await fs.writeFile(
    path.join(reportsDir, 'balance-candidates.json'),
    JSON.stringify(balanceReport, null, 2),
    'utf-8',
  );

  console.log(
    `Completed ${mcReport.summary.totalRuns} runs in ${(mcReport.elapsedMs / 1000).toFixed(2)}s | Completion: ${mcReport.summary.completionRatePct}% | Softlocks: ${mcReport.summary.softlockedRuns} | Hard Invariants Passed: ${mcReport.invariants.hardInvariantsPassed} | Soft Constraints Passed: ${mcReport.invariants.softConstraintsPassed}`,
  );
  console.log('--- Per-Policy Summary ---');
  for (const policy of ALL_AI_POLICIES) {
    const p = oracleReport.perPolicy[policy];
    console.log(
      `${policy.padEnd(12)} | n=${String(p.runs).padStart(4)} | win=${p.completionRatePct.toFixed(1).padStart(5)}% | dur(completed)=${p.durationSecondsCompleted.mean.toFixed(1).padStart(6)}s | deaths=${p.deathsPerRun.mean.toFixed(2)} | rooms=${p.roomsDiscovered.mean.toFixed(1)}`,
    );
  }

  if (!mcReport.invariants.hardInvariantsPassed) {
    console.error('Monte Carlo FAILED due to Hard Invariant violations:');
    console.error(JSON.stringify(mcReport.invariants.hardViolations.slice(0, 10), null, 2));
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
