import { parentPort } from 'node:worker_threads';
import { GameCore } from '../core/GameCore.js';
import { unpackInput } from '../core/types/input.js';
import { executeSimulationTask } from './simulationAdapter.js';
import type { MonteCarloTask, SimulationRunRecord } from './types.js';

export interface WorkerRequest {
  type: 'run_task';
  task: MonteCarloTask;
  verifyReplay: boolean;
}

export interface WorkerReplayOutcome {
  checked: boolean;
  matched: boolean;
  reason?: string;
}

export interface WorkerResponse {
  type: 'task_result';
  record: SimulationRunRecord;
  replayOutcome: WorkerReplayOutcome;
}

if (parentPort) {
  parentPort.on('message', (msg: WorkerRequest) => {
    if (msg.type !== 'run_task') return;
    const { record, playthrough } = executeSimulationTask(msg.task);

    let replayOutcome: WorkerReplayOutcome = { checked: false, matched: true };
    if (msg.verifyReplay) {
      const replay = playthrough.replay;
      const replayCore = new GameCore({
        masterSeed: replay.masterSeed,
        paramVariantId: replay.paramVariantId,
        balanceOverrides: replay.balanceOverrides,
      });

      const initialMatch = replayCore.getStateHash() === replay.initialStateHash;
      const sig: string[] = [];
      for (const run of replay.runs) {
        const input = unpackInput(run.mask);
        for (let i = 0; i < run.count; i += 1) {
          const res = replayCore.step(input);
          for (const ev of res.events) {
            sig.push(`${ev.tick}:${ev.type}`);
          }
        }
      }
      const finalHashMatch = replayCore.getStateHash() === replay.expectedFinalHash;
      const sigMatch =
        sig.length === replay.expectedEventSignature.length &&
        sig.every((val, idx) => val === replay.expectedEventSignature[idx]);

      const matched = initialMatch && finalHashMatch && sigMatch;
      replayOutcome = {
        checked: true,
        matched,
        reason: matched
          ? undefined
          : `initialMatch=${initialMatch}, finalHashMatch=${finalHashMatch}, sigMatch=${sigMatch}`,
      };
    }

    const response: WorkerResponse = {
      type: 'task_result',
      record,
      replayOutcome,
    };
    parentPort!.postMessage(response);
  });
}
