import { describe, expect, it } from 'vitest';
import {
  createBalanceConfig,
  createStreamRng,
  DEFAULT_BALANCE_CONFIG,
  EMPTY_INPUT,
  GameCore,
  packInput,
  SeededRng,
  unpackInput,
  type PlayerInput,
} from '../../src/core/index.js';

describe('SeededRng, Balance & Replay Determinism', () => {
  it('produces identical sequences per stream and isolates distinct streams', () => {
    const a1 = SeededRng.fromStream(1337, 'master', 'default');
    const a2 = SeededRng.fromStream(1337, 'master', 'default');
    const b = SeededRng.fromStream(1337, 'combat', 'default');
    const c = createStreamRng(1337, 'aiPolicy', 'default');
    const d = SeededRng.fromStream(1337, 'master', 'enemy_hp_plus_15');

    const seq1 = Array.from({ length: 12 }, () => a1.next());
    const seq2 = Array.from({ length: 12 }, () => a2.next());
    const seqB = Array.from({ length: 12 }, () => b.next());
    const seqC = Array.from({ length: 12 }, () => c.next());
    const seqD = Array.from({ length: 12 }, () => d.next());

    expect(seq1).toEqual(seq2);
    expect(seq1).not.toEqual(seqB);
    expect(seq1).not.toEqual(seqC);
    expect(seq1).not.toEqual(seqD);

    const saved = a1.getState();
    const next3 = [a1.int(1, 100), a1.int(1, 100), a1.int(1, 100)];
    a2.setState(saved);
    expect([a2.int(1, 100), a2.int(1, 100), a2.int(1, 100)]).toEqual(next3);
  });

  it('deep-freezes DEFAULT_BALANCE_CONFIG and applies variant overrides cleanly', () => {
    expect(Object.isFrozen(DEFAULT_BALANCE_CONFIG)).toBe(true);
    expect(Object.isFrozen(DEFAULT_BALANCE_CONFIG.physics)).toBe(true);
    expect(Object.isFrozen(DEFAULT_BALANCE_CONFIG.combat.lightAttack)).toBe(true);

    const hpVar = createBalanceConfig(undefined, 'enemy_hp_plus_15');
    expect(hpVar.enemies.hollow_soldier.maxHp).toBeGreaterThan(
      DEFAULT_BALANCE_CONFIG.enemies.hollow_soldier.maxHp,
    );
    expect(hpVar.bosses.ashen_king.maxHp).toBeGreaterThan(
      DEFAULT_BALANCE_CONFIG.bosses.ashen_king.maxHp,
    );
    // Default config remains untouched
    expect(DEFAULT_BALANCE_CONFIG.enemies.hollow_soldier.maxHp).toBe(55);

    const lowHeal = createBalanceConfig(undefined, 'low_heal_2');
    expect(lowHeal.player.baseHealCharges).toBe(2);

    const tightStamina = createBalanceConfig(undefined, 'stamina_tight');
    expect(tightStamina.player.maxStamina).toBe(85);
  });

  it('packs and unpacks all 13 PlayerInput bits losslessly', () => {
    const keys = Object.keys(EMPTY_INPUT) as (keyof PlayerInput)[];
    expect(keys).toHaveLength(13);

    for (let i = 0; i < keys.length; i += 1) {
      const sample: PlayerInput = { ...EMPTY_INPUT, [keys[i]!]: true };
      const mask = packInput(sample);
      expect(mask).toBe(1 << i);
      expect(unpackInput(mask)).toEqual(sample);
    }

    const allTrue: PlayerInput = {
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
    expect(unpackInput(packInput(allTrue))).toEqual(allTrue);
  });

  it('produces bit-identical state hashes and event signatures across replay & snapshot restore', () => {
    const inputs: PlayerInput[] = [];
    for (let t = 0; t < 260; t += 1) {
      inputs.push({
        ...EMPTY_INPUT,
        right: t < 180,
        left: t >= 180 && t < 220,
        jumpPressed: t === 35 || t === 110,
        jumpHeld: (t >= 35 && t < 48) || (t >= 110 && t < 122),
        lightAttackPressed: t === 150 || t === 225,
        dodgePressed: t === 170,
        interactPressed: t === 10,
      });
    }

    const coreA = new GameCore({ masterSeed: 4242, paramVariantId: 'default' });
    const coreB = new GameCore({ masterSeed: 4242, paramVariantId: 'default' });
    const eventsA: string[] = [];
    const eventsB: string[] = [];

    let midSnapshot = coreA.getSnapshot();
    for (let i = 0; i < inputs.length; i += 1) {
      const resA = coreA.step(inputs[i]!);
      const resB = coreB.step(unpackInput(packInput(inputs[i]!)));
      for (const e of resA.events) eventsA.push(`${e.tick}:${e.type}`);
      for (const e of resB.events) eventsB.push(`${e.tick}:${e.type}`);
      if (i === 129) {
        midSnapshot = coreA.getSnapshot();
      }
    }

    expect(coreA.getStateHash()).toBe(coreB.getStateHash());
    expect(eventsA).toEqual(eventsB);

    const coreC = new GameCore({ masterSeed: 4242, paramVariantId: 'default' });
    coreC.loadSnapshot(midSnapshot);
    for (let i = 130; i < inputs.length; i += 1) {
      coreC.step(inputs[i]!);
    }
    expect(coreC.getStateHash()).toBe(coreA.getStateHash());
  });
});
