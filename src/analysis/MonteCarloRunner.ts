import { Worker } from 'node:worker_threads';
import { ALL_AI_POLICIES, type AiPolicyName } from '../ai/policies.js';
import { GameCore } from '../core/GameCore.js';
import { unpackInput } from '../core/types/input.js';
import {
  DesignInvariantChecker,
  type ReplayDeterminismSummary,
} from './DesignInvariantChecker.js';
import type { WorkerRequest, WorkerResponse } from './monteCarloWorker.js';
import { executeSimulationTask, resolveVariantSpec } from './simulationAdapter.js';
import type {
  MonteCarloConfig,
  MonteCarloReport,
  MonteCarloTask,
  SimulationRunRecord,
  VariantName,
} from './types.js';

export const STANDARD_VARIANTS: readonly VariantName[] = [
  'default',
  'enemy_hp_plus_15',
  'enemy_dmg_plus_15',
  'stamina_tight',
  'boss_fast_telegraph',
  'low_heal_2',
];

export const STRESS_VARIANTS: readonly VariantName[] = [
  'stress_extreme',
  'stress_boss_rush',
];

function buildWorkerExecArgv(): string[] {
  const filtered: string[] = [];
  const raw = process.execArgv;
  for (let i = 0; i < raw.length; i += 1) {
    const arg = raw[i]!;
    if (arg === '-e' || arg === '--eval' || arg === '-p' || arg === '--print') {
      if (i + 1 < raw.length) i += 1;
      continue;
    }
    if (arg.startsWith('--eval=')) continue;
    filtered.push(arg);
  }
  const hasTsx = filtered.some((a) => a.includes('tsx'));
  if (!hasTsx) {
    filtered.push('--import', 'tsx');
  }
  return filtered;
}

export function buildMonteCarloTasks(config: MonteCarloConfig): {
  tasks: MonteCarloTask[];
  variantsUsed: VariantName[];
  policiesUsed: AiPolicyName[];
  maxTicks: number;
} {
  const policiesUsed = [...(config.policies ?? ALL_AI_POLICIES)];
  const includeStress = config.includeStressScenarios ?? true;
  const variantsUsed: VariantName[] = config.variants
    ? [...config.variants]
    : includeStress
      ? [...STANDARD_VARIANTS, ...STRESS_VARIANTS]
      : [...STANDARD_VARIANTS];

  const maxTicks = config.maxTicks ?? 42_000;
  const tasks: MonteCarloTask[] = [];

  for (let i = 0; i < config.runs; i += 1) {
    const policy = policiesUsed[i % policiesUsed.length]!;
    // Weight default variant more heavily (first 40% or deterministic cycle giving 3x weight to default)
    let variant: VariantName;
    if (config.variants) {
      variant = variantsUsed[Math.floor(i / policiesUsed.length) % variantsUsed.length]!;
    } else {
      const cyclePos = Math.floor(i / policiesUsed.length) % 10;
      if (cyclePos <= 2) {
        variant = 'default';
      } else if (cyclePos <= 7) {
        variant = STANDARD_VARIANTS[cyclePos - 2]!;
      } else {
        variant = STRESS_VARIANTS[cyclePos - 8]!;
      }
    }

    const spec = resolveVariantSpec(variant);
    const masterSeed = config.baseSeed + Math.floor(i / policiesUsed.length) * 17 + (i % policiesUsed.length);

    tasks.push({
      runIndex: i,
      policy,
      masterSeed,
      paramVariantId: variant,
      balanceOverrides: spec.balanceOverrides,
      isStressScenario: spec.isStressScenario,
      maxTicks,
    });
  }

  return { tasks, variantsUsed, policiesUsed, maxTicks };
}

export function runSingleDeterministicSimulation(options: {
  seed: number;
  policy: AiPolicyName;
  variant: VariantName;
  maxTicks?: number;
}): {
  record: SimulationRunRecord;
  replayMatched: boolean;
} {
  const spec = resolveVariantSpec(options.variant);
  const task: MonteCarloTask = {
    runIndex: 0,
    policy: options.policy,
    masterSeed: options.seed,
    paramVariantId: options.variant,
    balanceOverrides: spec.balanceOverrides,
    isStressScenario: spec.isStressScenario,
    maxTicks: options.maxTicks ?? 42_000,
  };
  const { record, playthrough } = executeSimulationTask(task);

  const replayCore = new GameCore({
    masterSeed: playthrough.replay.masterSeed,
    paramVariantId: playthrough.replay.paramVariantId,
    balanceOverrides: playthrough.replay.balanceOverrides,
  });
  const sig: string[] = [];
  for (const run of playthrough.replay.runs) {
    const input = unpackInput(run.mask);
    for (let i = 0; i < run.count; i += 1) {
      const res = replayCore.step(input);
      for (const ev of res.events) {
        sig.push(`${ev.tick}:${ev.type}`);
      }
    }
  }
  const replayMatched =
    replayCore.getStateHash() === playthrough.replay.expectedFinalHash &&
    sig.length === playthrough.replay.expectedEventSignature.length &&
    sig.every((val, idx) => val === playthrough.replay.expectedEventSignature[idx]);

  return { record, replayMatched };
}

export class MonteCarloRunner {
  static async run(config: MonteCarloConfig): Promise<MonteCarloReport> {
    const startedAt = Date.now();
    const { tasks, variantsUsed, policiesUsed, maxTicks } = buildMonteCarloTasks(config);
    const workersCount = Math.max(1, Math.min(config.workers, tasks.length));

    const records: SimulationRunRecord[] = new Array(tasks.length);
    const replaySummary: ReplayDeterminismSummary = {
      totalChecked: 0,
      matched: 0,
      mismatches: [],
    };

    // Sample up to 10 runs across policies for deterministic replay verification
    const replayCheckIndices = new Set<number>();
    const sampleStep = Math.max(1, Math.floor(tasks.length / 10));
    for (let idx = 0; idx < tasks.length && replayCheckIndices.size < 10; idx += sampleStep) {
      replayCheckIndices.add(idx);
    }
    if (tasks.length > 0) replayCheckIndices.add(0);

    if (workersCount === 1) {
      for (const task of tasks) {
        const shouldVerify = replayCheckIndices.has(task.runIndex);
        const { record, playthrough } = executeSimulationTask(task);
        records[task.runIndex] = record;

        if (shouldVerify) {
          replaySummary.totalChecked += 1;
          const replayCore = new GameCore({
            masterSeed: playthrough.replay.masterSeed,
            paramVariantId: playthrough.replay.paramVariantId,
            balanceOverrides: playthrough.replay.balanceOverrides,
          });
          const sig: string[] = [];
          for (const r of playthrough.replay.runs) {
            const input = unpackInput(r.mask);
            for (let j = 0; j < r.count; j += 1) {
              const res = replayCore.step(input);
              for (const ev of res.events) sig.push(`${ev.tick}:${ev.type}`);
            }
          }
          const matched =
            replayCore.getStateHash() === playthrough.replay.expectedFinalHash &&
            sig.length === playthrough.replay.expectedEventSignature.length &&
            sig.every((v, idx) => v === playthrough.replay.expectedEventSignature[idx]);
          if (matched) {
            replaySummary.matched += 1;
          } else {
            replaySummary.mismatches.push({
              policy: task.policy,
              masterSeed: task.masterSeed,
              paramVariantId: task.paramVariantId,
              reason: 'Replay hash or event signature mismatch',
            });
          }
        }
      }
    } else {
      await MonteCarloRunner.executeWithWorkerPool(
        tasks,
        workersCount,
        replayCheckIndices,
        records,
        replaySummary,
      );
    }

    const invariants = DesignInvariantChecker.evaluate(records, replaySummary);
    const completedRuns = records.filter((r) => r.completed).length;
    const softlockedRuns = records.filter((r) => r.softlocked).length;
    const timedOutRuns = records.filter((r) => r.timedOut).length;
    const trueEmberEndings = records.filter((r) => r.endingType === 'true_ember').length;
    const normalEndings = records.filter((r) => r.endingType === 'normal').length;

    return {
      generatedAtIso: new Date().toISOString(),
      config: {
        runs: config.runs,
        workers: workersCount,
        baseSeed: config.baseSeed,
        maxTicks,
        policies: policiesUsed,
        variants: variantsUsed,
      },
      elapsedMs: Date.now() - startedAt,
      summary: {
        totalRuns: records.length,
        completedRuns,
        completionRatePct:
          records.length > 0
            ? Number(((completedRuns / records.length) * 100).toFixed(2))
            : 0,
        softlockedRuns,
        timedOutRuns,
        trueEmberEndings,
        normalEndings,
        hardInvariantsPassed: invariants.hardInvariantsPassed,
        softConstraintsPassed: invariants.softConstraintsPassed,
      },
      invariants,
      runs: records,
    };
  }

  private static async executeWithWorkerPool(
    tasks: readonly MonteCarloTask[],
    workersCount: number,
    replayCheckIndices: ReadonlySet<number>,
    recordsOut: SimulationRunRecord[],
    replaySummary: ReplayDeterminismSummary,
  ): Promise<void> {
    const workerUrl = new URL('./monteCarloWorker.ts', import.meta.url);
    const execArgv = buildWorkerExecArgv();

    let nextIndex = 0;

    const runWorker = (): Promise<void> =>
      new Promise((resolve, reject) => {
        const worker = new Worker(workerUrl, { execArgv });

        const dispatchNext = (): void => {
          if (nextIndex >= tasks.length) {
            void worker.terminate();
            resolve();
            return;
          }
          const task = tasks[nextIndex]!;
          nextIndex += 1;
          const req: WorkerRequest = {
            type: 'run_task',
            task,
            verifyReplay: replayCheckIndices.has(task.runIndex),
          };
          worker.postMessage(req);
        };

        worker.on('message', (msg: WorkerResponse) => {
          if (msg.type === 'task_result') {
            recordsOut[msg.record.runIndex] = msg.record;
            if (msg.replayOutcome.checked) {
              replaySummary.totalChecked += 1;
              if (msg.replayOutcome.matched) {
                replaySummary.matched += 1;
              } else {
                replaySummary.mismatches.push({
                  policy: msg.record.policy,
                  masterSeed: msg.record.masterSeed,
                  paramVariantId: msg.record.paramVariantId,
                  reason: msg.replayOutcome.reason ?? 'Replay mismatch',
                });
              }
            }
            dispatchNext();
          }
        });

        worker.on('error', (err) => {
          reject(err);
        });

        worker.on('exit', (code) => {
          if (code !== 0 && nextIndex < tasks.length) {
            reject(new Error(`Monte Carlo worker exited unexpectedly with code ${code}`));
          }
        });

        dispatchNext();
      });

    const workers: Promise<void>[] = [];
    for (let w = 0; w < workersCount; w += 1) {
      workers.push(runWorker());
    }
    await Promise.all(workers);
  }
}
