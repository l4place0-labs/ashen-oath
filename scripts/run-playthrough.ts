import fs from 'node:fs/promises';
import path from 'node:path';
import { ALL_AI_POLICIES, runAiPlaythrough, type PlaythroughResult } from '../src/ai/index.js';
import type { GameEvent } from '../src/core/types/events.js';

function verify13StepChain(events: readonly GameEvent[]): {
  passed: boolean;
  steps: Array<{ step: number; label: string; tick: number }>;
  error?: string;
} {
  const steps: Array<{ step: number; label: string; tick: number }> = [];
  let cursorTick = 0;

  const expectStep = (
    step: number,
    label: string,
    predicate: (ev: GameEvent) => boolean,
  ): boolean => {
    const found = events.find((e) => e.tick >= cursorTick && predicate(e));
    if (!found) {
      return false;
    }
    steps.push({ step, label, tick: found.tick });
    cursorTick = found.tick;
    return true;
  };

  // Step 1 is New Game start at fv_outskirts (tick 0)
  steps.push({ step: 1, label: 'New Game (fv_outskirts)', tick: 0 });

  const checks: Array<[number, string, (ev: GameEvent) => boolean]> = [
    [2, 'Discover fv_crossroads', (e) => e.type === 'ROOM_DISCOVERED' && e.payload.roomId === 'fv_crossroads'],
    [3, 'Discover ac_sanctuary', (e) => e.type === 'ROOM_DISCOVERED' && e.payload.roomId === 'ac_sanctuary'],
    [4, 'Traverse Cathedral (cc_nave -> cc_cloister -> cc_belfry -> cc_boss_altar)', (e) => e.type === 'ROOM_DISCOVERED' && e.payload.roomId === 'cc_boss_altar'],
    [5, 'Defeat Crimson Paladin', (e) => e.type === 'BOSS_DEFEATED' && e.payload.bossId === 'crimson_paladin'],
    [6, 'Unlock Shadow Dash', (e) => e.type === 'ABILITY_UNLOCKED' && e.payload.ability === 'shadow_dash'],
    [7, 'Backtrack & descend into cat_descent', (e) => e.type === 'ROOM_DISCOVERED' && e.payload.roomId === 'cat_descent'],
    [8, 'Unlock Ashen Leap at cat_shrine', (e) => e.type === 'ABILITY_UNLOCKED' && e.payload.ability === 'ashen_leap'],
    [9, 'Ascend back to ac_sanctuary & reach ak_bridge', (e) => e.type === 'ROOM_DISCOVERED' && e.payload.roomId === 'ak_bridge'],
    [10, 'Cross ak_bridge to ak_courtyard', (e) => e.type === 'ROOM_DISCOVERED' && e.payload.roomId === 'ak_courtyard'],
    [11, 'Enter ak_throne (BOSS_STARTED: ashen_king)', (e) => e.type === 'BOSS_STARTED' && e.payload.bossId === 'ashen_king'],
    [12, 'Defeat Ashen King', (e) => e.type === 'BOSS_DEFEATED' && e.payload.bossId === 'ashen_king'],
    [13, 'Trigger GAME_COMPLETED ending', (e) => e.type === 'GAME_COMPLETED'],
  ];

  for (const [step, label, pred] of checks) {
    if (!expectStep(step, label, pred)) {
      return {
        passed: false,
        steps,
        error: `Failed at step ${step}: ${label} (after tick ${cursorTick})`,
      };
    }
  }

  return { passed: true, steps };
}

async function main(): Promise<void> {
  const canonicalSeed = 1001;
  const reportsDir = path.resolve(process.cwd(), 'reports');
  await fs.mkdir(reportsDir, { recursive: true });

  const results: Record<string, PlaythroughResult> = {};
  for (const policy of ALL_AI_POLICIES) {
    const res = runAiPlaythrough({
      policy,
      masterSeed: canonicalSeed,
      paramVariantId: 'default',
    });
    results[policy] = res;
  }

  const canonical = results.Speedrunner!;
  const chainCheck = verify13StepChain(canonical.events);

  const canonicalReplayPath = path.join(reportsDir, 'canonical-replay.json');
  await fs.writeFile(
    canonicalReplayPath,
    JSON.stringify(canonical.replay, null, 2),
    'utf-8',
  );

  const policyComparison = {
    generatedAtIso: new Date().toISOString(),
    masterSeed: canonicalSeed,
    paramVariantId: 'default',
    canonicalPolicy: 'Speedrunner',
    canonical13StepChain: chainCheck,
    policies: ALL_AI_POLICIES.map((policy) => {
      const r = results[policy]!;
      return {
        policy,
        completed: r.completed,
        endingType: r.endingType,
        softlocked: r.softlocked,
        totalTicks: r.totalTicks,
        durationSeconds: r.durationSeconds,
        deaths: r.deaths,
        roomsDiscovered: r.roomsDiscovered,
        collectedRelics: r.collectedRelics,
        loreReadCount: r.loreReadIds.length,
        unlockedShortcuts: r.unlockedShortcuts,
        abilitiesUnlocked: r.abilitiesUnlocked,
        defeatedBosses: r.defeatedBosses,
        damageTaken: r.stats.damageTaken,
        damageDealt: r.stats.damageDealt,
        healsUsed: r.stats.healsUsed,
        parriesLanded: r.stats.parriesLanded,
        staminaDepletions: r.stats.staminaDepletions,
        guardBreaks: r.stats.guardBreaks,
        totalRoomTransitions: r.stats.totalRoomTransitions,
        backtrackEfficiency: Number(
          (r.roomsDiscovered / Math.max(1, r.stats.totalRoomTransitions)).toFixed(4),
        ),
        enemiesDefeated: r.stats.enemiesDefeated,
        mctsInvocations: r.mctsInvocations,
        bossTtkTicks: r.bossTtkTicks,
        finalStateHash: r.finalStateHash,
      };
    }),
  };

  const comparisonPath = path.join(reportsDir, 'policy-comparison.json');
  await fs.writeFile(
    comparisonPath,
    JSON.stringify(policyComparison, null, 2),
    'utf-8',
  );

  console.log('=== Canonical 5-Policy Playthrough Comparison (Seed 1001) ===');
  for (const p of policyComparison.policies) {
    console.log(
      `${p.policy.padEnd(12)} | completed=${String(p.completed).padEnd(5)} | time=${p.durationSeconds.toFixed(2).padStart(6)}s | deaths=${p.deaths} | rooms=${p.roomsDiscovered}/15 | dmgTaken=${p.damageTaken} | heals=${p.healsUsed} | parries=${p.parriesLanded} | ending=${p.endingType}`,
    );
  }
  console.log(`Canonical 13-step chain passed: ${chainCheck.passed}`);
  if (!chainCheck.passed) {
    console.error(chainCheck.error);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
