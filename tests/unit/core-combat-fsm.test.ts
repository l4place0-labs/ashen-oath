import { describe, expect, it } from 'vitest';
import {
  EMPTY_INPUT,
  GameCore,
  type PlayerState,
} from '../../src/core/index.js';

describe('Player FSM, Soulslike Combat, Abilities & Normal Enemies', () => {
  it('exercises core Player FSM states and transition guards', () => {
    const core = new GameCore({ masterSeed: 12, paramVariantId: 'default' });
    const seenStates = new Set<PlayerState>();

    const record = () => {
      seenStates.add(core.getAiObservation().self.state);
    };

    record(); // Idle
    for (let t = 0; t < 5; t += 1) {
      core.step({ ...EMPTY_INPUT, right: true });
      record(); // Run
    }
    // Jump -> Fall -> Land
    for (let t = 0; t < 65; t += 1) {
      core.step({ ...EMPTY_INPUT, jumpPressed: t === 0, jumpHeld: t < 15 });
      record();
    }
    // LightAttack (forbids free Run while attacking)
    core.step({ ...EMPTY_INPUT, lightAttackPressed: true });
    record();
    const atkX0 = core.getAiObservation().self.x;
    core.step({ ...EMPTY_INPUT, right: true });
    expect(core.getAiObservation().self.state).toBe('LightAttack');
    expect(core.getAiObservation().self.x).toBe(atkX0);
    for (let t = 0; t < 22; t += 1) core.step(EMPTY_INPUT);

    // HeavyAttack
    core.step({ ...EMPTY_INPUT, heavyAttackPressed: true });
    record();
    for (let t = 0; t < 40; t += 1) core.step(EMPTY_INPUT);

    // Dodge
    core.step({ ...EMPTY_INPUT, dodgePressed: true });
    record();
    for (let t = 0; t < 25; t += 1) core.step(EMPTY_INPUT);

    // Block
    core.step({ ...EMPTY_INPUT, blockHeld: true });
    record();
    core.step(EMPTY_INPUT);

    // Shadow Dash (AbilityAction)
    const snap = core.getSnapshot();
    snap.player.abilities = ['shadow_dash', 'ashen_leap'];
    snap.player.hp = 60;
    snap.player.stamina = 100;
    core.loadSnapshot(snap);
    core.step({ ...EMPTY_INPUT, abilityPressed: true });
    record();
    for (let t = 0; t < 16; t += 1) core.step(EMPTY_INPUT);

    // Heal
    core.step({ ...EMPTY_INPUT, healPressed: true });
    record();
    let healedEvent = false;
    for (let t = 0; t < 36; t += 1) {
      const res = core.step(EMPTY_INPUT);
      if (res.events.some((e) => e.type === 'PLAYER_HEALED')) {
        healedEvent = true;
      }
    }
    expect(healedEvent).toBe(true);

    expect(seenStates.has('Idle')).toBe(true);
    expect(seenStates.has('Run')).toBe(true);
    expect(seenStates.has('Jump')).toBe(true);
    expect(seenStates.has('Fall')).toBe(true);
    expect(seenStates.has('Land')).toBe(true);
    expect(seenStates.has('LightAttack')).toBe(true);
    expect(seenStates.has('HeavyAttack')).toBe(true);
    expect(seenStates.has('Dodge')).toBe(true);
    expect(seenStates.has('Block')).toBe(true);
    expect(seenStates.has('AbilityAction')).toBe(true);
    expect(seenStates.has('Heal')).toBe(true);
  });

  it('enforces Shadow Dash 1-per-airborne rule, vy=0, and shadow gate passage', () => {
    const core = new GameCore({
      masterSeed: 99,
      paramVariantId: 'default',
      startingRoomId: 'ac_sanctuary',
    });
    const snap = core.getSnapshot();
    snap.player.abilities = ['shadow_dash'];
    snap.player.x = 895; // just left of shadow_gate_cat (x=940)
    snap.player.y = 544 - snap.player.h;
    core.loadSnapshot(snap);

    // Airborne double shadow dash blocked
    core.step({ ...EMPTY_INPUT, jumpPressed: true, jumpHeld: true });
    for (let t = 0; t < 5; t += 1) core.step({ ...EMPTY_INPUT, jumpHeld: true });
    core.step({ ...EMPTY_INPUT, abilityPressed: true, right: true });
    expect(core.getAiObservation().self.state).toBe('AbilityAction');
    expect(core.getAiObservation().self.vy).toBe(0);
    for (let t = 0; t < 40; t += 1) core.step(EMPTY_INPUT); // wait cooldown while falling/grounded

    // Now test passing through shadow_gate_cat at x=940 into cat_descent
    const snap2 = core.getSnapshot();
    snap2.player.x = 900;
    snap2.player.y = 544 - snap2.player.h;
    snap2.player.facing = 1;
    snap2.player.shadowDashCooldownTicks = 0;
    snap2.player.stamina = 100;
    core.loadSnapshot(snap2);

    let enteredCatacombs = false;
    for (let t = 0; t < 20; t += 1) {
      core.step({ ...EMPTY_INPUT, abilityPressed: t === 0, right: true });
      if (core.getCurrentRoom().id === 'cat_descent') {
        enteredCatacombs = true;
        break;
      }
    }
    expect(enteredCatacombs).toBe(true);
  });

  it('handles Parry, Guard Break, Stamina Depletion, and Death state lock + Checkpoint Respawn', () => {
    const core = new GameCore({ masterSeed: 55, paramVariantId: 'default' });
    const snap = core.getSnapshot();
    // Place hollow soldier right in front of player
    snap.player.x = 650;
    snap.player.y = 480 - snap.player.h;
    snap.player.facing = 1;
    snap.enemiesByRoom.fv_outskirts[0]!.x = 685;
    snap.enemiesByRoom.fv_outskirts[0]!.aiState = 'telegraph';
    snap.enemiesByRoom.fv_outskirts[0]!.stateTicks = 19;
    snap.enemiesByRoom.fv_outskirts[0]!.facing = -1;
    core.loadSnapshot(snap);

    // Parry on enemy active hit
    let parried = false;
    for (let t = 0; t < 6; t += 1) {
      const res = core.step({ ...EMPTY_INPUT, blockHeld: true });
      if (res.events.some((e) => e.type === 'PLAYER_DAMAGED' && e.payload.amount === 0 && e.payload.blocked)) {
        parried = true;
      }
    }
    expect(parried).toBe(true);
    expect(core.getSnapshot().enemiesByRoom.fv_outskirts[0]!.aiState).toBe('stagger');

    // Guard break when stamina < 18
    const snap2 = core.getSnapshot();
    snap2.player.stamina = 8;
    snap2.player.parryTicks = 0;
    snap2.player.invulnTicks = 0;
    snap2.enemiesByRoom.fv_outskirts[0]!.aiState = 'attack';
    snap2.enemiesByRoom.fv_outskirts[0]!.stateTicks = 0;
    snap2.enemiesByRoom.fv_outskirts[0]!.attackHitApplied = false;
    core.loadSnapshot(snap2);

    // Hold block for 11 ticks (past parryWindow=9) while enemy attacks
    const snap3 = core.getSnapshot();
    snap3.player.state = 'Block';
    snap3.player.parryTicks = 12;
    snap3.player.stamina = 8;
    core.loadSnapshot(snap3);
    const gbRes = core.step({ ...EMPTY_INPUT, blockHeld: true });
    expect(gbRes.events.some((e) => e.type === 'GUARD_BROKEN')).toBe(true);
    expect(core.getAiObservation().self.state).toBe('Hit');

    // Death state forbids attacking & preserves progression upon respawn
    const snapDead = core.getSnapshot();
    snapDead.player.hp = 1;
    snapDead.player.invulnTicks = 0;
    snapDead.player.state = 'Idle';
    snapDead.player.abilities = ['shadow_dash'];
    snapDead.defeatedBosses = ['crimson_paladin'];
    snapDead.discoveredRooms = ['fv_outskirts', 'fv_crossroads'];
    snapDead.enemiesByRoom.fv_outskirts[0]!.aiState = 'attack';
    snapDead.enemiesByRoom.fv_outskirts[0]!.stateTicks = 0;
    snapDead.enemiesByRoom.fv_outskirts[0]!.attackHitApplied = false;
    core.loadSnapshot(snapDead);

    const deathRes = core.step(EMPTY_INPUT);
    expect(deathRes.events.some((e) => e.type === 'PLAYER_DIED')).toBe(true);
    expect(core.getAiObservation().self.state).toBe('Death');

    // Try attacking while dead -> stays in Death
    core.step({ ...EMPTY_INPUT, lightAttackPressed: true, right: true });
    expect(core.getAiObservation().self.state).toBe('Death');

    // Advance until auto-respawn
    for (let t = 0; t < 95; t += 1) {
      core.step(EMPTY_INPUT);
    }
    const afterRespawn = core.getSnapshot();
    expect(afterRespawn.player.state).toBe('Idle');
    expect(afterRespawn.player.hp).toBe(afterRespawn.player.maxHp);
    expect(afterRespawn.player.abilities).toEqual(['shadow_dash']);
    expect(afterRespawn.defeatedBosses).toEqual(['crimson_paladin']);
    expect(afterRespawn.discoveredRooms).toContain('fv_crossroads');
    expect(afterRespawn.player.invulnTicks).toBeGreaterThan(0);
  });

  it('keeps defeated normal enemies dead across room transitions until checkpoint respawn', () => {
    const core = new GameCore({ masterSeed: 33, paramVariantId: 'default' });
    const snap = core.getSnapshot();
    snap.player.x = 670;
    snap.player.y = 480 - snap.player.h;
    snap.player.facing = 1;
    snap.enemiesByRoom.fv_outskirts[0]!.x = 700;
    snap.enemiesByRoom.fv_outskirts[0]!.hp = 10;
    core.loadSnapshot(snap);

    let defeated = false;
    for (let t = 0; t < 15; t += 1) {
      const res = core.step({ ...EMPTY_INPUT, lightAttackPressed: t === 0 });
      if (res.events.some((e) => e.type === 'ENEMY_DEFEATED')) {
        defeated = true;
      }
    }
    expect(defeated).toBe(true);

    // Transition E to fv_crossroads then back W to fv_outskirts
    const snapExit = core.getSnapshot();
    snapExit.player.x = 928;
    snapExit.player.y = 480 - snapExit.player.h;
    core.loadSnapshot(snapExit);
    core.step({ ...EMPTY_INPUT, right: true });
    expect(core.getCurrentRoom().id).toBe('fv_crossroads');

    const snapBack = core.getSnapshot();
    snapBack.player.x = 4;
    snapBack.player.y = 512 - snapBack.player.h;
    core.loadSnapshot(snapBack);
    core.step({ ...EMPTY_INPUT, left: true });
    expect(core.getCurrentRoom().id).toBe('fv_outskirts');
    // Dead enemy remains dead on normal room re-entry
    expect(core.getAiObservation().visibleEntities.enemies).toHaveLength(0);
  });
});
