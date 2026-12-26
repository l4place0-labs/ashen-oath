import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AI_POLICY_CONFIGS,
  ALL_AI_POLICIES,
  AiAgent,
  BossMcts,
  createAiPolicyRng,
  createInitialAiMemory,
  ObservationAdapter,
  PolicyExperience,
  StrategicPlanner,
  TacticalPlanner,
} from '../../src/ai/index.js';
import { EMPTY_INPUT, GameCore } from '../../src/core/index.js';

describe('AI Restricted Observation, Memory, Policies, Experience & Boss MCTS', () => {
  it('core.getAiObservation() leaks zero undiscovered rooms, unvisited enemies, or RNG state', () => {
    const core = new GameCore({ masterSeed: 1001, paramVariantId: 'default' });
    const obs = core.getAiObservation();

    // Only starting room is discovered initially
    expect(obs.currentRoom.id).toBe('fv_outskirts');
    expect(obs.discoveredGraph.discoveredRooms).toEqual(['fv_outskirts']);
    expect(Object.keys(obs.discoveredGraph.rooms)).toEqual(['fv_outskirts']);

    // Enemies are strictly from currentRoom (fv_outskirts has 1 hollow_soldier)
    expect(obs.visibleEntities.enemies.length).toBe(1);
    for (const enemy of obs.visibleEntities.enemies) {
      expect(enemy.roomId).toBe('fv_outskirts');
    }
    expect(obs.visibleEntities.boss).toBeNull();

    // Observation JSON must not contain RNG state or undiscovered room IDs
    const serialized = JSON.stringify(obs);
    expect(serialized).not.toContain('masterRng');
    expect(serialized).not.toContain('combatRng');
    expect(serialized).not.toContain('envRng');
    expect(serialized).not.toContain('ak_throne');
    expect(serialized).not.toContain('cc_boss_altar');
    expect(serialized).not.toContain('cat_secret_vault');
    expect(serialized).not.toContain('ashen_king');
    expect(serialized).not.toContain('crimson_paladin');
  });

  it('src/ai modules never import worldData or WorldGraph and AiMemory only knows visited rooms/observed exits', () => {
    const aiDir = path.resolve(process.cwd(), 'src/ai');
    const aiFiles = fs.readdirSync(aiDir).filter((f) => f.endsWith('.ts'));
    for (const file of aiFiles) {
      const content = fs.readFileSync(path.join(aiDir, file), 'utf8');
      expect(content, `${file} must not import worldData`).not.toMatch(/from\s+['"].*worldData/);
      expect(content, `${file} must not import WorldGraph`).not.toMatch(/from\s+['"].*WorldGraph/);
    }

    const core = new GameCore({ masterSeed: 1001, paramVariantId: 'default' });
    const adapter = new ObservationAdapter();
    const memory = createInitialAiMemory('fv_outskirts');

    const { live, delayed } = adapter.observe(core.getAiObservation(), memory, 12);
    expect(live.currentRoom.id).toBe('fv_outskirts');
    expect(delayed.currentRoom.id).toBe('fv_outskirts');
    expect([...memory.discoveredRooms.keys()]).toEqual(['fv_outskirts']);
    expect([...memory.unvisitedKnownExits.values()].map((e) => e.exit.targetRoomId)).toEqual([
      'fv_crossroads',
    ]);
    expect(memory.discoveredRooms.has('ac_sanctuary')).toBe(false);
    expect(memory.discoveredRooms.has('ak_throne')).toBe(false);
  });

  it('ObservationAdapter applies bounded lag and clears stale entities on room transition', () => {
    const core = new GameCore({ masterSeed: 202, paramVariantId: 'default' });
    const adapter = new ObservationAdapter();
    const memory = createInitialAiMemory('fv_outskirts');

    // Step 15 ticks in fv_outskirts
    for (let t = 0; t < 15; t += 1) {
      core.step({ ...EMPTY_INPUT, right: true });
      adapter.observe(core.getAiObservation(), memory, 12);
    }

    core.step({ ...EMPTY_INPUT, right: true });
    const res1 = adapter.observe(core.getAiObservation(), memory, 12);
    expect(res1.delayed.tick).toBeLessThan(res1.live.tick);
    expect(res1.live.tick - res1.delayed.tick).toBe(12);

    // Move snapshot to fv_crossroads and verify adapter flushes old room buffer
    const snap = core.getSnapshot();
    snap.currentRoomId = 'fv_crossroads';
    snap.discoveredRooms.push('fv_crossroads');
    snap.player.x = 80;
    snap.player.y = 512 - snap.player.h;
    core.loadSnapshot(snap);

    const res2 = adapter.observe(core.getAiObservation(), memory, 12);
    expect(res2.live.currentRoom.id).toBe('fv_crossroads');
    expect(res2.delayed.currentRoom.id).toBe('fv_crossroads');
    for (const enemy of res2.delayed.visibleEntities.enemies) {
      expect(enemy.roomId).toBe('fv_crossroads');
    }
  });

  it('defines 5 distinct AI policies and produces measurably different behavior', () => {
    expect(ALL_AI_POLICIES).toHaveLength(5);

    const configs = ALL_AI_POLICIES.map((p) => AI_POLICY_CONFIGS[p]);
    const signatures = new Set(
      configs.map((c) =>
        JSON.stringify({
          healThreshold: c.healThreshold,
          bossHealThreshold: c.bossHealThreshold,
          preferHeavyRatio: c.preferHeavyRatio,
          blockPreference: c.blockPreference,
          skipOptionalEnemies: c.skipOptionalEnemies,
          exploreSecretsAndLore: c.exploreSecretsAndLore,
          reactionDelayMax: c.reactionDelayMax,
          mistakeRate: c.mistakeRate,
        }),
      ),
    );
    expect(signatures.size).toBe(5);

    // Novice invariants: authentic reaction lag + mistakes, non-random
    const novice = AI_POLICY_CONFIGS.Novice;
    expect(novice.reactionDelayMin).toBe(10);
    expect(novice.reactionDelayMax).toBe(15);
    expect(novice.mistakeRate).toBeGreaterThan(0);

    // Verify measurable behavioral divergence in a live boss encounter (crimson_paladin)
    const runBossSample = (policy: (typeof ALL_AI_POLICIES)[number]) => {
      const core = new GameCore({
        masterSeed: 1001,
        paramVariantId: 'default',
        startingRoomId: 'cc_boss_altar',
      });
      const agent = new AiAgent({
        policy,
        masterSeed: 1001,
        startingRoomId: 'cc_boss_altar',
      });
      let light = 0;
      let heavy = 0;
      let blockTicks = 0;
      let dodge = 0;
      for (let t = 0; t < 1800; t += 1) {
        const obs = core.getAiObservation();
        const input = agent.decideInput(obs);
        if (input.lightAttackPressed) light += 1;
        if (input.heavyAttackPressed) heavy += 1;
        if (input.blockHeld) blockTicks += 1;
        if (input.dodgePressed) dodge += 1;
        const step = core.step(input);
        agent.recordStepEvents(step.events);
        if (core.getSnapshot().defeatedBosses.includes('crimson_paladin')) break;
      }
      return { light, heavy, blockTicks, dodge, stats: core.getSnapshot().stats };
    };

    const con = runBossSample('Conservative');
    const agg = runBossSample('Aggressive');
    const spd = runBossSample('Speedrunner');

    expect(con.blockTicks).toBeGreaterThan(agg.blockTicks);
    expect(agg.heavy).toBeGreaterThan(con.heavy);
    expect(spd.blockTicks).toBe(0);
    expect(con.dodge + agg.dodge + spd.dodge).toBeGreaterThan(0);

    // Strategic differences: Explorer pursues secrets/lore, Speedrunner skips optional levers/enemies
    const planner = new StrategicPlanner();
    const coreVault = new GameCore({
      masterSeed: 1001,
      paramVariantId: 'default',
      startingRoomId: 'cat_secret_vault',
    });
    const mem = createInitialAiMemory('cat_secret_vault');
    const obsVault = coreVault.getAiObservation();
    const adapter = new ObservationAdapter();
    adapter.observe(obsVault, mem, 0);

    const explorerGoal = planner.selectGoal(obsVault, mem, AI_POLICY_CONFIGS.Explorer);
    const speedGoal = planner.selectGoal(obsVault, mem, AI_POLICY_CONFIGS.Speedrunner);
    expect(explorerGoal.kind).toBe('interact');
    expect(speedGoal.kind).toBe('exit');
  });

  it('PolicyExperience clamps weights within [0.65, 1.45] and BossMcts is deterministic via aiPolicy RNG', () => {
    const exp = new PolicyExperience();

    // Stress repeated damage + deaths + stamina depletions
    for (let i = 0; i < 40; i += 1) {
      exp.recordEvents([
        {
          seq: i * 3 + 1,
          tick: i * 10 + 1,
          type: 'PLAYER_DAMAGED',
          payload: { roomId: 'ak_throne', amount: 28, blocked: false, sourceId: 'ashen_king', hpAfter: 30 },
        },
        {
          seq: i * 3 + 2,
          tick: i * 10 + 2,
          type: 'PLAYER_DIED',
          payload: { roomId: 'ak_throne', cause: 'combat', killerId: 'ashen_king', deathsTotal: i + 1 },
        },
        {
          seq: i * 3 + 3,
          tick: i * 10 + 3,
          type: 'STAMINA_DEPLETED',
          payload: { roomId: 'ak_throne', action: 'dodge' },
        },
      ]);
      exp.recordAttackOutcome(false);
    }

    const snap = exp.getWeightsSnapshot();
    for (const w of [
      snap.aggroWeight,
      snap.dodgeWeight,
      snap.parryWeight,
      snap.healUrgencyWeight,
      snap.cautionWeight,
    ]) {
      expect(w).toBeGreaterThanOrEqual(0.65);
      expect(w).toBeLessThanOrEqual(1.45);
    }
    expect(exp.deathsCount).toBe(40);
    expect(snap.cautionWeight).toBe(1.45);
    expect(snap.healUrgencyWeight).toBe(1.45);
    expect(snap.aggroWeight).toBe(0.65);

    // BossMcts determinism via aiPolicy RNG
    const core = new GameCore({
      masterSeed: 777,
      paramVariantId: 'default',
      startingRoomId: 'ak_throne',
    });
    core.step({ ...EMPTY_INPUT });
    const obs = core.getAiObservation();
    const boss = obs.visibleEntities.boss!;
    expect(boss).not.toBeNull();

    const mctsA = new BossMcts();
    const mctsB = new BossMcts();
    const rngA = createAiPolicyRng(777, 'default');
    const rngB = createAiPolicyRng(777, 'default');

    const actionsA = Array.from({ length: 8 }, () =>
      mctsA.chooseAction(obs, boss, AI_POLICY_CONFIGS.Conservative, rngA, exp),
    );
    const actionsB = Array.from({ length: 8 }, () =>
      mctsB.chooseAction(obs, boss, AI_POLICY_CONFIGS.Conservative, rngB, exp),
    );
    expect(actionsA).toEqual(actionsB);
    expect(BossMcts.MAX_DEPTH).toBe(4);
    expect(BossMcts.ROLLOUTS).toBe(16);

    // TacticalPlanner only invokes BossMcts during boss fights (0 invocations outside boss rooms)
    const tp = new TacticalPlanner();
    const outCore = new GameCore({ masterSeed: 777, paramVariantId: 'default' });
    const outMem = createInitialAiMemory('fv_outskirts');
    const outObs = outCore.getAiObservation();
    new ObservationAdapter().observe(outObs, outMem, 0);
    const outGoal = new StrategicPlanner().selectGoal(outObs, outMem, AI_POLICY_CONFIGS.Conservative);
    tp.decide(outObs, outObs, outGoal, new StrategicPlanner(), AI_POLICY_CONFIGS.Conservative, exp, rngA);
    expect(tp.mctsInvocations).toBe(0);
  });
});
