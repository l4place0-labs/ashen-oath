import { describe, expect, it } from 'vitest';
import { runAiPlaythrough } from '../../src/ai/index.js';
import { GameCore, unpackInput } from '../../src/core/index.js';

describe('Full New Game AI Playthrough, 13-Step Progression & Bit-Exact Replay', () => {
  it('completes a full New Game run via normal PlayerInput frames hitting all 13 progression milestones in order', () => {
    const result = runAiPlaythrough({
      policy: 'Speedrunner',
      masterSeed: 1001,
      paramVariantId: 'default',
    });

    expect(result.completed).toBe(true);
    expect(result.timedOut).toBe(false);
    expect(result.softlocked).toBe(false);
    expect(result.endingType).toBe('normal');
    expect(result.durationSeconds).toBeLessThan(240);
    expect(result.mctsInvocations).toBeGreaterThan(0);

    // Build ordered progression checkpoints from actual emitted events
    const discoveredRooms = result.events
      .filter((e) => e.type === 'ROOM_DISCOVERED')
      .map((e) => e.payload.roomId);

    // Verify all 13 critical progression steps in chronological order
    const stepTicks: number[] = [];
    const findEventTick = (
      predicate: (e: (typeof result.events)[number]) => boolean,
      afterTick = 0,
    ): number => {
      const found = result.events.find((e) => e.tick >= afterTick && predicate(e));
      expect(found, `Missing expected progression event after tick ${afterTick}`).toBeDefined();
      return found!.tick;
    };

    // 1. New Game in fv_outskirts (initial room)
    expect(result.discoveredRoomIds[0]).toBe('fv_outskirts');
    // 2. fv_crossroads
    stepTicks.push(findEventTick((e) => e.type === 'ROOM_DISCOVERED' && e.payload.roomId === 'fv_crossroads'));
    // 3. ac_sanctuary
    stepTicks.push(findEventTick((e) => e.type === 'ROOM_DISCOVERED' && e.payload.roomId === 'ac_sanctuary', stepTicks.at(-1)));
    // 4. cc_nave -> cc_cloister -> cc_belfry -> cc_boss_altar
    stepTicks.push(findEventTick((e) => e.type === 'ROOM_DISCOVERED' && e.payload.roomId === 'cc_nave', stepTicks.at(-1)));
    stepTicks.push(findEventTick((e) => e.type === 'ROOM_DISCOVERED' && e.payload.roomId === 'cc_cloister', stepTicks.at(-1)));
    stepTicks.push(findEventTick((e) => e.type === 'ROOM_DISCOVERED' && e.payload.roomId === 'cc_belfry', stepTicks.at(-1)));
    stepTicks.push(findEventTick((e) => e.type === 'ROOM_DISCOVERED' && e.payload.roomId === 'cc_boss_altar', stepTicks.at(-1)));
    // 5. crimson_paladin BOSS_STARTED + BOSS_DEFEATED
    stepTicks.push(findEventTick((e) => e.type === 'BOSS_STARTED' && e.payload.bossId === 'crimson_paladin', stepTicks.at(-1)));
    stepTicks.push(findEventTick((e) => e.type === 'BOSS_DEFEATED' && e.payload.bossId === 'crimson_paladin', stepTicks.at(-1)));
    // 6. ABILITY_UNLOCKED: 'shadow_dash'
    stepTicks.push(findEventTick((e) => e.type === 'ABILITY_UNLOCKED' && e.payload.ability === 'shadow_dash', stepTicks.at(-1)));
    // 7. Backtrack & descend into cat_descent
    stepTicks.push(findEventTick((e) => e.type === 'ROOM_DISCOVERED' && e.payload.roomId === 'cat_descent', stepTicks.at(-1)));
    // 8. cat_ossuary -> cat_shrine
    stepTicks.push(findEventTick((e) => e.type === 'ROOM_DISCOVERED' && e.payload.roomId === 'cat_ossuary', stepTicks.at(-1)));
    stepTicks.push(findEventTick((e) => e.type === 'ROOM_DISCOVERED' && e.payload.roomId === 'cat_shrine', stepTicks.at(-1)));
    // 9. ABILITY_UNLOCKED: 'ashen_leap'
    stepTicks.push(findEventTick((e) => e.type === 'ABILITY_UNLOCKED' && e.payload.ability === 'ashen_leap', stepTicks.at(-1)));
    // 10. Ascend to ak_bridge -> ak_courtyard -> ak_throne
    stepTicks.push(findEventTick((e) => e.type === 'ROOM_DISCOVERED' && e.payload.roomId === 'ak_bridge', stepTicks.at(-1)));
    stepTicks.push(findEventTick((e) => e.type === 'ROOM_DISCOVERED' && e.payload.roomId === 'ak_courtyard', stepTicks.at(-1)));
    stepTicks.push(findEventTick((e) => e.type === 'ROOM_DISCOVERED' && e.payload.roomId === 'ak_throne', stepTicks.at(-1)));
    // 11 & 12. ashen_king BOSS_STARTED + BOSS_DEFEATED
    stepTicks.push(findEventTick((e) => e.type === 'BOSS_STARTED' && e.payload.bossId === 'ashen_king', stepTicks.at(-1)));
    stepTicks.push(findEventTick((e) => e.type === 'BOSS_DEFEATED' && e.payload.bossId === 'ashen_king', stepTicks.at(-1)));
    // 13. GAME_COMPLETED
    stepTicks.push(findEventTick((e) => e.type === 'GAME_COMPLETED', stepTicks.at(-1)));

    // Strictly monotonic progression ticks
    for (let i = 1; i < stepTicks.length; i += 1) {
      expect(stepTicks[i]!).toBeGreaterThanOrEqual(stepTicks[i - 1]!);
    }
    expect(discoveredRooms.length).toBeGreaterThanOrEqual(12);

    // Verify bit-exact input-only replay determinism (no AI instantiation during replay)
    const replayCore = new GameCore({
      masterSeed: result.replay.masterSeed,
      paramVariantId: result.replay.paramVariantId,
      balanceOverrides: result.replay.balanceOverrides,
    });
    expect(replayCore.getStateHash()).toBe(result.replay.initialStateHash);

    const replayEventSig: string[] = [];
    let replayedTicks = 0;
    for (const run of result.replay.runs) {
      const input = unpackInput(run.mask);
      for (let i = 0; i < run.count; i += 1) {
        const res = replayCore.step(input);
        replayedTicks += 1;
        for (const ev of res.events) {
          replayEventSig.push(`${ev.tick}:${ev.type}`);
        }
      }
    }

    expect(replayedTicks).toBe(result.replay.totalTicks);
    expect(replayCore.getStateHash()).toBe(result.replay.expectedFinalHash);
    expect(replayEventSig).toEqual(result.replay.expectedEventSignature);
  }, 30_000);

  it('Explorer discovers all 15 rooms, collects both relics, reads >= 6 lore tablets, and unlocks true_ember ending', () => {
    const result = runAiPlaythrough({
      policy: 'Explorer',
      masterSeed: 1001,
      paramVariantId: 'default',
    });

    expect(result.completed).toBe(true);
    expect(result.softlocked).toBe(false);
    expect(result.endingType).toBe('true_ember');
    expect(result.roomsDiscovered).toBe(15);
    expect(result.collectedRelics).toHaveLength(2);
    expect(result.loreReadIds.length).toBeGreaterThanOrEqual(6);
    expect(result.defeatedBosses).toEqual(['crimson_paladin', 'ashen_king']);
    expect(result.abilitiesUnlocked).toEqual(['shadow_dash', 'ashen_leap']);
  }, 30_000);
});
