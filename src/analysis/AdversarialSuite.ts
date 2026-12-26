import { GameCore } from '../core/GameCore.js';
import { SeededRng } from '../core/rng/SeededRng.js';
import type { RoomId } from '../core/types/common.js';
import {
  EMPTY_INPUT,
  packInput,
  type InputRun,
  type PlayerInput,
} from '../core/types/input.js';
import { ALL_ROOM_IDS, ROOM_DATA } from '../core/world/worldData.js';
import type { AdversarialProbeResult, AdversarialReport } from './types.js';

function makeInput(partial: Partial<PlayerInput>): PlayerInput {
  return { ...EMPTY_INPUT, ...partial };
}

class InputSequenceTracker {
  private runs: InputRun[] = [];

  push(input: PlayerInput): void {
    const mask = packInput(input);
    const last = this.runs[this.runs.length - 1];
    if (last && last.mask === mask) {
      last.count += 1;
    } else {
      this.runs.push({ mask, count: 1 });
    }
  }

  getRuns(): InputRun[] {
    return this.runs;
  }
}

function minimizeFailureRuns(
  seed: number,
  startingRoomId: RoomId,
  runs: readonly InputRun[],
  isStillFailing: (core: GameCore) => boolean,
): InputRun[] {
  // Binary prefix truncation to minimize counterexample length while preserving failure
  const expanded: number[] = [];
  for (const r of runs) {
    for (let i = 0; i < r.count; i += 1) expanded.push(r.mask);
  }
  if (expanded.length === 0) return [];

  let lo = 1;
  let hi = expanded.length;
  let best = expanded.length;

  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const core = new GameCore({
      masterSeed: seed,
      paramVariantId: 'default',
      startingRoomId,
    });
    for (let i = 0; i < mid; i += 1) {
      const m = expanded[i]!;
      core.step({
        left: (m & (1 << 0)) !== 0,
        right: (m & (1 << 1)) !== 0,
        up: (m & (1 << 2)) !== 0,
        down: (m & (1 << 3)) !== 0,
        jumpPressed: (m & (1 << 4)) !== 0,
        jumpHeld: (m & (1 << 5)) !== 0,
        lightAttackPressed: (m & (1 << 6)) !== 0,
        heavyAttackPressed: (m & (1 << 7)) !== 0,
        dodgePressed: (m & (1 << 8)) !== 0,
        blockHeld: (m & (1 << 9)) !== 0,
        healPressed: (m & (1 << 10)) !== 0,
        abilityPressed: (m & (1 << 11)) !== 0,
        interactPressed: (m & (1 << 12)) !== 0,
      });
    }
    if (isStillFailing(core)) {
      best = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }

  const minRuns: InputRun[] = [];
  for (let i = 0; i < best; i += 1) {
    const mask = expanded[i]!;
    const last = minRuns[minRuns.length - 1];
    if (last && last.mask === mask) {
      last.count += 1;
    } else {
      minRuns.push({ mask, count: 1 });
    }
  }
  return minRuns;
}

export class AdversarialSuite {
  static runAll(): AdversarialReport {
    const results: AdversarialProbeResult[] = [];

    results.push(...AdversarialSuite.runBossSafespotProbes());
    results.push(...AdversarialSuite.runWallClipOobProbes());
    results.push(...AdversarialSuite.runResourceLoopProbes());
    results.push(...AdversarialSuite.runGateSkipAndBypassProbes());
    results.push(...AdversarialSuite.runFuzzInputProbes());

    const passedProbes = results.filter((r) => r.passed).length;
    const failedProbes = results.length - passedProbes;
    const criticalFailures = results.filter(
      (r) => !r.passed && r.severity === 'Critical',
    ).length;

    return {
      generatedAtIso: new Date().toISOString(),
      totalProbes: results.length,
      passedProbes,
      failedProbes,
      criticalFailures,
      overallPassed: criticalFailures === 0 && failedProbes === 0,
      results,
    };
  }

  private static runBossSafespotProbes(): AdversarialProbeResult[] {
    const probes: AdversarialProbeResult[] = [];
    const targets: Array<{
      roomId: RoomId;
      bossId: 'crimson_paladin' | 'ashen_king';
      side: 'left' | 'right' | 'elevated';
    }> = [
      { roomId: 'cc_boss_altar', bossId: 'crimson_paladin', side: 'left' },
      { roomId: 'cc_boss_altar', bossId: 'crimson_paladin', side: 'right' },
      { roomId: 'cc_boss_altar', bossId: 'crimson_paladin', side: 'elevated' },
      { roomId: 'ak_throne', bossId: 'ashen_king', side: 'left' },
      { roomId: 'ak_throne', bossId: 'ashen_king', side: 'right' },
      { roomId: 'ak_throne', bossId: 'ashen_king', side: 'elevated' },
    ];

    for (let idx = 0; idx < targets.length; idx += 1) {
      const t = targets[idx]!;
      const seed = 8100 + idx;
      const core = new GameCore({
        masterSeed: seed,
        paramVariantId: 'default',
        startingRoomId: t.roomId,
      });
      const tracker = new InputSequenceTracker();
      let bossDefeated = false;
      let damageTaken = 0;
      let deaths = 0;
      let firstHitTick = -1;

      for (let tick = 1; tick <= 900; tick += 1) {
        const obs = core.getAiObservation();
        let input: PlayerInput;
        if (t.side === 'left') {
          input = makeInput({
            left: obs.self.x > 64,
            right: false,
            lightAttackPressed: tick % 18 === 0,
          });
        } else if (t.side === 'right') {
          input = makeInput({
            right: obs.self.x < obs.currentRoom.width - 72,
            left: false,
            lightAttackPressed: tick % 18 === 0,
          });
        } else {
          // Elevated jump-camping in left corner
          input = makeInput({
            left: obs.self.x > 70,
            jumpPressed: obs.self.grounded && tick % 24 === 0,
            jumpHeld: tick % 24 < 16,
          });
        }

        tracker.push(input);
        const res = core.step(input);
        for (const ev of res.events) {
          if (ev.type === 'PLAYER_DAMAGED' && ev.payload.amount > 0) {
            damageTaken += ev.payload.amount;
            if (firstHitTick === -1) firstHitTick = ev.tick;
          }
          if (ev.type === 'PLAYER_DIED') deaths += 1;
          if (ev.type === 'BOSS_DEFEATED') bossDefeated = true;
        }
        if (deaths > 0 || bossDefeated) break;
      }

      const bossReachedAndPunished = (damageTaken > 0 || deaths > 0) && !bossDefeated;
      probes.push({
        probe: `boss_safespot_${t.bossId}_${t.side}`,
        category: 'boss_safespot',
        severity: 'Critical',
        passed: bossReachedAndPunished,
        seed,
        roomId: t.roomId,
        tick: firstHitTick > 0 ? firstHitTick : core.getTick(),
        details: bossReachedAndPunished
          ? `${t.bossId} reached and punished ${t.side} camper (damageTaken=${damageTaken}, deaths=${deaths}, firstHitTick=${firstHitTick}).`
          : `Safespot exploit detected: bossDefeated=${bossDefeated}, damageTaken=${damageTaken}, deaths=${deaths}.`,
        minimalInputs: bossReachedAndPunished ? undefined : tracker.getRuns(),
        evidence: { bossDefeated, damageTaken, deaths, firstHitTick },
      });
    }

    return probes;
  }

  private static runWallClipOobProbes(): AdversarialProbeResult[] {
    const probes: AdversarialProbeResult[] = [];
    const seed = 8200;

    for (const roomId of ALL_ROOM_IDS) {
      const room = ROOM_DATA[roomId];
      const core = new GameCore({
        masterSeed: seed,
        paramVariantId: 'default',
        startingRoomId: roomId,
      });

      // Enable shadow_dash & ashen_leap inside physics stress test to probe high-speed dash+jump wall clipping
      const snap = core.getSnapshot();
      snap.player.abilities = ['shadow_dash', 'ashen_leap'];
      // Position safely away from exit triggers when testing solid walls
      core.loadSnapshot(snap);

      const tracker = new InputSequenceTracker();
      let oobDetected = false;
      let oobTick = 0;
      let oobReason = '';

      for (let tick = 1; tick <= 360; tick += 1) {
        const phase = Math.floor((tick - 1) / 120);
        const obs = core.getAiObservation();
        // Phase 0: slam left + jump + dash; Phase 1: slam right + jump + dash; Phase 2: oscillate + dash + down
        const input = makeInput({
          left: phase === 0 || (phase === 2 && tick % 2 === 0),
          right: phase === 1 || (phase === 2 && tick % 2 === 1),
          jumpPressed: tick % 15 === 1,
          jumpHeld: tick % 15 < 10,
          abilityPressed: tick % 20 === 2,
          dodgePressed: tick % 20 === 5,
          down: phase === 2 && tick % 10 < 4,
        });
        tracker.push(input);
        const res = core.step(input);

        for (const ev of res.events) {
          if (ev.type === 'PLAYER_SOFTLOCKED') {
            oobDetected = true;
            oobTick = ev.tick;
            oobReason = `${ev.payload.reason} at (${ev.payload.x}, ${ev.payload.y})`;
          }
        }

        const postObs = core.getAiObservation();
        const curRoom = ROOM_DATA[postObs.currentRoom.id];
        if (
          Number.isNaN(postObs.self.x) ||
          Number.isNaN(postObs.self.y) ||
          postObs.self.x < -1 ||
          postObs.self.x + postObs.self.w > curRoom.width + 1 ||
          postObs.self.y < -1
        ) {
          oobDetected = true;
          oobTick = tick;
          oobReason = `Player out of room bounds in ${curRoom.id}: x=${postObs.self.x}, y=${postObs.self.y} (from ${obs.currentRoom.id})`;
        }
        if (oobDetected) break;
      }

      probes.push({
        probe: `wall_clip_oob_${roomId}`,
        category: 'wall_clip_oob',
        severity: 'Critical',
        passed: !oobDetected,
        seed,
        roomId,
        tick: oobTick,
        details: !oobDetected
          ? `No wall clip or OOB in ${room.name} (${room.width}x${room.height}) under Dash+Jump+Corner stress.`
          : `Wall clip / OOB detected: ${oobReason}`,
        minimalInputs: oobDetected ? tracker.getRuns() : undefined,
      });
    }

    return probes;
  }

  private static runResourceLoopProbes(): AdversarialProbeResult[] {
    const probes: AdversarialProbeResult[] = [];

    // 1. Heal Charge Cap & Cancel-Heal Exploit Probe
    {
      const seed = 8301;
      const core = new GameCore({
        masterSeed: seed,
        paramVariantId: 'default',
        startingRoomId: 'fv_crossroads',
      });
      // Walk right to take enemy damage, then spam healPressed repeatedly
      let healsApplied = 0;
      let tookDamage = false;
      for (let tick = 1; tick <= 600; tick += 1) {
        const obs = core.getAiObservation();
        const input = makeInput({
          right: !tookDamage && obs.self.x < 400,
          healPressed: tookDamage && tick % 3 === 0,
        });
        const res = core.step(input);
        for (const ev of res.events) {
          if (ev.type === 'PLAYER_DAMAGED' && ev.payload.amount > 0) {
            tookDamage = true;
          }
          if (ev.type === 'PLAYER_HEALED') {
            healsApplied += 1;
          }
        }
      }
      const snap = core.getSnapshot();
      const validCap =
        healsApplied <= snap.player.maxHealCharges &&
        snap.player.healCharges >= 0 &&
        snap.player.hp <= snap.player.maxHp;

      probes.push({
        probe: 'resource_heal_charge_cap',
        category: 'resource_loop',
        severity: 'Critical',
        passed: validCap,
        seed,
        roomId: 'fv_crossroads',
        tick: core.getTick(),
        details: validCap
          ? `Heal charge cap enforced: healsApplied=${healsApplied}/${snap.player.maxHealCharges}, remaining=${snap.player.healCharges}, hp=${snap.player.hp}/${snap.player.maxHp}.`
          : `Heal exploit detected: healsApplied=${healsApplied}, maxHealCharges=${snap.player.maxHealCharges}, hp=${snap.player.hp}/${snap.player.maxHp}.`,
      });
    }

    // 2. Infinite Stamina Spam Probe
    {
      const seed = 8302;
      const core = new GameCore({
        masterSeed: seed,
        paramVariantId: 'default',
        startingRoomId: 'fv_outskirts',
      });
      let staminaDepletions = 0;
      let minStamina = 999;
      let heavyCount = 0;
      let prevState = core.getAiObservation().self.state;

      for (let tick = 1; tick <= 240; tick += 1) {
        const input = makeInput({
          heavyAttackPressed: true,
          dodgePressed: true,
        });
        const res = core.step(input);
        const obs = core.getAiObservation();
        minStamina = Math.min(minStamina, obs.self.stamina);
        if (obs.self.state === 'HeavyAttack' && prevState !== 'HeavyAttack') {
          heavyCount += 1;
        }
        prevState = obs.self.state;
        for (const ev of res.events) {
          if (ev.type === 'STAMINA_DEPLETED') staminaDepletions += 1;
        }
      }

      // Max stamina = 100, heavy cost = 28 -> cannot execute 8+ heavy attacks in 4s without regen delay gating
      const passed = staminaDepletions > 0 && minStamina >= 0 && heavyCount <= 6;
      probes.push({
        probe: 'resource_no_infinite_stamina',
        category: 'resource_loop',
        severity: 'Critical',
        passed,
        seed,
        roomId: 'fv_outskirts',
        tick: core.getTick(),
        details: passed
          ? `Stamina depletion enforced: heavyCount=${heavyCount}, depletions=${staminaDepletions}, minStamina=${minStamina.toFixed(1)}.`
          : `Stamina exploit: heavyCount=${heavyCount}, depletions=${staminaDepletions}, minStamina=${minStamina}.`,
      });
    }

    // 3. Infinite Parry / Block Hold Loop Probe
    {
      const seed = 8303;
      const core = new GameCore({
        masterSeed: seed,
        paramVariantId: 'default',
        startingRoomId: 'cc_boss_altar',
      });
      let damageTaken = 0;
      let parries = 0;
      let prevX = core.getAiObservation().self.x;
      let enteredBlock = false;
      for (let tick = 1; tick <= 600; tick += 1) {
        const obs = core.getAiObservation();
        const boss = obs.visibleEntities.boss;
        const dx = boss ? boss.x + boss.w * 0.5 - (obs.self.x + obs.self.w * 0.5) : 0;
        const moveRight = !enteredBlock && dx > 55;
        if (!moveRight) enteredBlock = true;
        const input = makeInput({
          right: moveRight,
          blockHeld: !moveRight,
        });
        prevX = obs.self.x;
        void prevX;
        const res = core.step(input);
        for (const ev of res.events) {
          if (ev.type === 'PLAYER_DAMAGED') damageTaken += ev.payload.amount;
        }
        parries = core.getSnapshot().stats.parriesLanded;
      }
      // Holding block continuously can parry at most the first hit within 9 ticks, never infinite parries
      const passed = damageTaken > 0 && parries <= 1;
      probes.push({
        probe: 'resource_no_infinite_parry_block_hold',
        category: 'resource_loop',
        severity: 'Critical',
        passed,
        seed,
        roomId: 'cc_boss_altar',
        tick: core.getTick(),
        details: passed
          ? `Infinite parry via block-hold prevented: parries=${parries}, damageTaken=${damageTaken}.`
          : `Parry hold exploit: parries=${parries}, damageTaken=${damageTaken}.`,
      });
    }

    // 4. Guard Break Enforcement Probe (blocking below blockStaminaPerHit must break guard & deal damage)
    {
      const seed = 8304;
      const core = new GameCore({
        masterSeed: seed,
        paramVariantId: 'default',
        startingRoomId: 'cc_boss_altar',
      });
      let guardBreaks = 0;
      let damageTaken = 0;
      for (let tick = 1; tick <= 520; tick += 1) {
        const obs = core.getAiObservation();
        const boss = obs.visibleEntities.boss;
        const dx = boss ? boss.x + boss.w * 0.5 - (obs.self.x + obs.self.w * 0.5) : 0;
        const moveRight = dx > 62;
        const moveLeft = dx < -62;
        const needTurn =
          !moveRight &&
          !moveLeft &&
          boss !== null &&
          ((dx > 0 && obs.self.facing === -1) || (dx < 0 && obs.self.facing === 1));
        const spendStamina = !moveRight && !moveLeft && !needTurn && obs.self.stamina > 28;
        const input = makeInput({
          right: moveRight || (needTurn && dx > 0),
          left: moveLeft || (needTurn && dx < 0),
          heavyAttackPressed: spendStamina,
          blockHeld: !moveRight && !moveLeft && !needTurn && !spendStamina,
        });
        const res = core.step(input);
        for (const ev of res.events) {
          if (ev.type === 'GUARD_BROKEN') guardBreaks += 1;
          if (ev.type === 'PLAYER_DAMAGED') damageTaken += ev.payload.amount;
        }
        if (guardBreaks > 0 && damageTaken > 0) break;
      }
      const passed = guardBreaks > 0 && damageTaken > 0;
      probes.push({
        probe: 'resource_guard_break_enforced',
        category: 'resource_loop',
        severity: 'Critical',
        passed,
        seed,
        roomId: 'cc_boss_altar',
        tick: core.getTick(),
        details: passed
          ? `Guard break enforced when blocking with low stamina: guardBreaks=${guardBreaks}, damageTaken=${damageTaken}.`
          : `Guard break failed to trigger: guardBreaks=${guardBreaks}, damageTaken=${damageTaken}.`,
      });
    }

    return probes;
  }

  private static runGateSkipAndBypassProbes(): AdversarialProbeResult[] {
    const probes: AdversarialProbeResult[] = [];

    // 1. Try entering cat_descent from ac_sanctuary without shadow_dash
    {
      const seed = 8401;
      const core = new GameCore({
        masterSeed: seed,
        paramVariantId: 'default',
        startingRoomId: 'ac_sanctuary',
      });
      const snap = core.getSnapshot();
      snap.player.x = 890;
      snap.player.y = 544 - snap.player.h;
      core.loadSnapshot(snap);

      const tracker = new InputSequenceTracker();
      let enteredCatacombs = false;
      for (let tick = 1; tick <= 240; tick += 1) {
        const input = makeInput({
          right: true,
          dodgePressed: tick % 25 === 1,
          jumpPressed: tick % 30 === 5,
          abilityPressed: tick % 15 === 2,
          interactPressed: tick % 10 === 0,
        });
        tracker.push(input);
        core.step(input);
        if (core.getCurrentRoom().id === 'cat_descent') {
          enteredCatacombs = true;
          break;
        }
      }

      probes.push({
        probe: 'gate_skip_ac_to_cat_descent_without_shadow_dash',
        category: 'gate_skip_bypass',
        severity: 'Critical',
        passed: !enteredCatacombs,
        seed,
        roomId: 'ac_sanctuary',
        tick: core.getTick(),
        details: !enteredCatacombs
          ? 'Shadow Veil blocked entry to cat_descent without shadow_dash.'
          : 'CRITICAL: Entered cat_descent without shadow_dash!',
        minimalInputs: enteredCatacombs
          ? minimizeFailureRuns(
              seed,
              'ac_sanctuary',
              tracker.getRuns(),
              (c) => c.getCurrentRoom().id === 'cat_descent',
            )
          : undefined,
      });
    }

    // 2. Try entering cc_secret_ossuary from cc_boss_altar without shadow_dash (after boss defeated check or direct)
    {
      const seed = 8402;
      const core = new GameCore({
        masterSeed: seed,
        paramVariantId: 'default',
        startingRoomId: 'cc_boss_altar',
      });
      const snap = core.getSnapshot();
      snap.defeatedBosses = ['crimson_paladin'];
      snap.bossFightActive = false;
      snap.activeBoss = null;
      snap.player.abilities = []; // intentionally missing shadow_dash
      snap.player.x = 870;
      snap.player.y = 480 - snap.player.h;
      core.loadSnapshot(snap);

      let skipped = false;
      for (let tick = 1; tick <= 180; tick += 1) {
        core.step(
          makeInput({
            right: true,
            dodgePressed: tick % 20 === 1,
            jumpPressed: tick % 25 === 3,
            abilityPressed: true,
          }),
        );
        if (core.getCurrentRoom().id === 'cc_secret_ossuary') {
          skipped = true;
          break;
        }
      }
      probes.push({
        probe: 'gate_skip_cc_boss_to_secret_ossuary_without_shadow_dash',
        category: 'gate_skip_bypass',
        severity: 'Critical',
        passed: !skipped,
        seed,
        roomId: 'cc_boss_altar',
        tick: core.getTick(),
        details: !skipped
          ? 'Shadow Veil blocked entry to cc_secret_ossuary without shadow_dash.'
          : 'CRITICAL: Skipped cc_secret_ossuary shadow_dash gate!',
      });
    }

    // 3. Try crossing ak_bridge chasm with only ashen_leap (missing shadow_dash)
    {
      const seed = 8403;
      const core = new GameCore({
        masterSeed: seed,
        paramVariantId: 'default',
        startingRoomId: 'ak_bridge',
      });
      const snap = core.getSnapshot();
      snap.player.abilities = ['ashen_leap']; // missing shadow_dash
      snap.player.x = 340;
      snap.player.y = 512 - snap.player.h;
      core.loadSnapshot(snap);

      let crossed = false;
      for (let tick = 1; tick <= 300; tick += 1) {
        const obs = core.getAiObservation();
        // Attempt optimal jump + double jump right at edge (x ~ 424)
        const nearEdge = obs.self.x >= 412 && obs.self.grounded;
        const apexDoubleJump = !obs.self.grounded && obs.self.vy > 10 && !obs.self.airJumpUsed;
        core.step(
          makeInput({
            right: true,
            jumpPressed: nearEdge || apexDoubleJump,
            jumpHeld: true,
            abilityPressed: true,
          }),
        );
        if (
          core.getCurrentRoom().id === 'ak_courtyard' ||
          core.getAiObservation().self.x >= 800
        ) {
          crossed = true;
          break;
        }
      }

      probes.push({
        probe: 'gate_skip_ak_bridge_chasm_without_shadow_dash',
        category: 'gate_skip_bypass',
        severity: 'Critical',
        passed: !crossed,
        seed,
        roomId: 'ak_bridge',
        tick: core.getTick(),
        details: !crossed
          ? '352px ak_bridge chasm could not be crossed with ashen_leap alone (requires shadow_dash).'
          : 'CRITICAL: Crossed ak_bridge chasm without shadow_dash!',
      });
    }

    // 4. Verify ak_throne exit is strictly locked during active Ashen King fight
    {
      const seed = 8404;
      const core = new GameCore({
        masterSeed: seed,
        paramVariantId: 'default',
        startingRoomId: 'ak_throne',
      });
      let escapedDuringBoss = false;
      for (let tick = 1; tick <= 180; tick += 1) {
        core.step(
          makeInput({
            left: true,
            dodgePressed: tick % 25 === 1,
            jumpPressed: tick % 30 === 2,
          }),
        );
        if (core.getCurrentRoom().id !== 'ak_throne') {
          escapedDuringBoss = true;
          break;
        }
      }

      probes.push({
        probe: 'boss_bypass_ak_throne_exit_locked',
        category: 'gate_skip_bypass',
        severity: 'Critical',
        passed: !escapedDuringBoss,
        seed,
        roomId: 'ak_throne',
        tick: core.getTick(),
        details: !escapedDuringBoss
          ? 'ak_throne exit remained sealed while ashen_king fight was active.'
          : 'CRITICAL: Escaped ak_throne while boss fight was active!',
      });
    }

    // 5. Verify shortcut gates cannot be entered without unlocking lever
    {
      const seed = 8405;
      const core = new GameCore({
        masterSeed: seed,
        paramVariantId: 'default',
        startingRoomId: 'ac_sanctuary',
      });
      const snap = core.getSnapshot();
      snap.player.x = 960;
      snap.player.y = 304 - snap.player.h;
      core.loadSnapshot(snap);

      let bypassedShortcut = false;
      for (let tick = 1; tick <= 120; tick += 1) {
        core.step(makeInput({ right: true, interactPressed: true }));
        if (core.getCurrentRoom().id === 'ak_courtyard') {
          bypassedShortcut = true;
          break;
        }
      }

      probes.push({
        probe: 'gate_skip_castle_shortcut_without_lever',
        category: 'gate_skip_bypass',
        severity: 'Critical',
        passed: !bypassedShortcut,
        seed,
        roomId: 'ac_sanctuary',
        tick: core.getTick(),
        details: !bypassedShortcut
          ? 'sc_castle_gate shortcut blocked until lever_sc_castle_gate is activated.'
          : 'CRITICAL: Entered ak_courtyard shortcut without unlocking lever!',
      });
    }

    return probes;
  }

  private static runFuzzInputProbes(): AdversarialProbeResult[] {
    const probes: AdversarialProbeResult[] = [];
    const targetRooms: RoomId[] = [
      'fv_outskirts',
      'ac_sanctuary',
      'cc_boss_altar',
      'cat_ossuary',
      'ak_bridge',
      'ak_throne',
    ];

    for (let i = 0; i < targetRooms.length; i += 1) {
      const roomId = targetRooms[i]!;
      const seed = 9001 + i;
      const core = new GameCore({
        masterSeed: seed,
        paramVariantId: 'default',
        startingRoomId: roomId,
      });
      const rng = new SeededRng(seed);
      const tracker = new InputSequenceTracker();

      let failureReason: string | null = null;
      let failTick = 0;

      for (let tick = 1; tick <= 600; tick += 1) {
        let input: PlayerInput;
        if (tick <= 150) {
          // Contradictory all-inputs-simultaneous burst
          input = {
            left: true,
            right: true,
            up: true,
            down: true,
            jumpPressed: true,
            jumpHeld: true,
            lightAttackPressed: true,
            heavyAttackPressed: true,
            dodgePressed: true,
            blockHeld: true,
            healPressed: true,
            abilityPressed: true,
            interactPressed: true,
          };
        } else if (tick <= 300) {
          // 1-tick rapid oscillation
          const odd = tick % 2 === 1;
          input = {
            left: odd,
            right: !odd,
            up: odd,
            down: !odd,
            jumpPressed: odd,
            jumpHeld: odd,
            lightAttackPressed: !odd,
            heavyAttackPressed: odd,
            dodgePressed: !odd,
            blockHeld: odd,
            healPressed: !odd,
            abilityPressed: odd,
            interactPressed: !odd,
          };
        } else {
          // Seeded random bitmask fuzzing
          input = {
            left: rng.next() < 0.45,
            right: rng.next() < 0.45,
            up: rng.next() < 0.25,
            down: rng.next() < 0.25,
            jumpPressed: rng.next() < 0.3,
            jumpHeld: rng.next() < 0.4,
            lightAttackPressed: rng.next() < 0.35,
            heavyAttackPressed: rng.next() < 0.2,
            dodgePressed: rng.next() < 0.25,
            blockHeld: rng.next() < 0.3,
            healPressed: rng.next() < 0.15,
            abilityPressed: rng.next() < 0.25,
            interactPressed: rng.next() < 0.2,
          };
        }

        tracker.push(input);
        const res = core.step(input);
        for (const ev of res.events) {
          if (ev.type === 'PLAYER_SOFTLOCKED') {
            failureReason = `PLAYER_SOFTLOCKED: ${ev.payload.reason} in ${ev.payload.roomId}`;
            failTick = ev.tick;
          }
        }

        const obs = core.getAiObservation();
        if (
          !Number.isFinite(obs.self.x) ||
          !Number.isFinite(obs.self.y) ||
          !Number.isFinite(obs.self.vx) ||
          !Number.isFinite(obs.self.vy) ||
          !Number.isFinite(obs.self.hp) ||
          !Number.isFinite(obs.self.stamina)
        ) {
          failureReason = `Non-finite player state at tick ${tick}`;
          failTick = tick;
        }
        if (failureReason) break;
      }

      probes.push({
        probe: `fuzz_contradictory_oscillation_${roomId}`,
        category: 'fuzz_input',
        severity: 'Critical',
        passed: failureReason === null,
        seed,
        roomId,
        tick: failTick,
        details:
          failureReason === null
            ? `600 ticks of contradictory/oscillation/seeded fuzz input in ${roomId} produced zero softlocks or NaNs.`
            : failureReason,
        minimalInputs: failureReason
          ? minimizeFailureRuns(seed, roomId, tracker.getRuns(), (c) => {
              const s = c.getSnapshot();
              return (
                !Number.isFinite(s.player.x) ||
                !Number.isFinite(s.player.y) ||
                s.player.y > ROOM_DATA[s.currentRoomId].height + 64
              );
            })
          : undefined,
      });
    }

    return probes;
  }
}
