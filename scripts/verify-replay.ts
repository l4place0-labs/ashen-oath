import fs from 'node:fs/promises';
import path from 'node:path';
import { GameCore } from '../src/core/GameCore.js';
import { unpackInput, type ReplayData } from '../src/core/types/input.js';

async function main(): Promise<void> {
  const replayPath = path.resolve(process.cwd(), 'reports', 'canonical-replay.json');
  const raw = await fs.readFile(replayPath, 'utf-8');
  const replay = JSON.parse(raw) as ReplayData;

  if (replay.version !== 1 || !Array.isArray(replay.runs)) {
    throw new Error('Invalid canonical-replay.json format');
  }

  // Pure GameCore instantiation without AI planner
  const core = new GameCore({
    masterSeed: replay.masterSeed,
    paramVariantId: replay.paramVariantId,
    balanceOverrides: replay.balanceOverrides,
  });

  const initialHash = core.getStateHash();
  if (initialHash !== replay.initialStateHash) {
    throw new Error(
      `Initial state hash mismatch: got ${initialHash}, expected ${replay.initialStateHash}`,
    );
  }

  const actualEvents: string[] = [];
  let totalTicks = 0;

  for (const run of replay.runs) {
    const input = unpackInput(run.mask);
    for (let i = 0; i < run.count; i += 1) {
      const res = core.step(input);
      totalTicks += 1;
      for (const ev of res.events) {
        actualEvents.push(`${ev.tick}:${ev.type}`);
      }
    }
  }

  const finalHash = core.getStateHash();
  const eventsMatch =
    actualEvents.length === replay.expectedEventSignature.length &&
    actualEvents.every((val, idx) => val === replay.expectedEventSignature[idx]);

  console.log('=== Deterministic Input-Only Replay Verification ===');
  console.log(`Policy: ${replay.policyName ?? 'unknown'}, Seed: ${replay.masterSeed}, Variant: ${replay.paramVariantId}`);
  console.log(`Ticks: ${totalTicks}/${replay.totalTicks}`);
  console.log(`Initial Hash Match: ${initialHash === replay.initialStateHash} (${initialHash})`);
  console.log(`Final Hash Match:   ${finalHash === replay.expectedFinalHash} (${finalHash})`);
  console.log(`Event Signature Match: ${eventsMatch} (${actualEvents.length} events)`);

  if (
    totalTicks !== replay.totalTicks ||
    finalHash !== replay.expectedFinalHash ||
    !eventsMatch
  ) {
    console.error('Replay verification FAILED!');
    if (finalHash !== replay.expectedFinalHash) {
      console.error(`Expected hash ${replay.expectedFinalHash}, got ${finalHash}`);
    }
    if (!eventsMatch) {
      console.error(
        `Expected ${replay.expectedEventSignature.length} events, got ${actualEvents.length}`,
      );
    }
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
