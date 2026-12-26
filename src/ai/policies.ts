import { createStreamRng, type SeededRng } from '../core/rng/SeededRng.js';

export type AiPolicyName =
  | 'Conservative'
  | 'Aggressive'
  | 'Explorer'
  | 'Speedrunner'
  | 'Novice';

export const ALL_AI_POLICIES: readonly AiPolicyName[] = [
  'Conservative',
  'Aggressive',
  'Explorer',
  'Speedrunner',
  'Novice',
];

export interface PolicyConfig {
  name: AiPolicyName;
  /** HP ratio below which the agent looks to heal during combat/traversal. */
  healThreshold: number;
  /** HP ratio below which the agent prioritizes healing even inside a boss fight. */
  bossHealThreshold: number;
  /** Preference [0..1] for HeavyAttack over LightAttack during safe openings. */
  preferHeavyRatio: number;
  /** Preference [0..1] for blocking/parrying melee attacks instead of dodging. */
  blockPreference: number;
  /** Probability [0..1] to time Block into the parry window during melee telegraphs. */
  parryAttemptRate: number;
  /** Preference [0..1] for evading via Dodge/ShadowDash when threatened. */
  dodgePreference: number;
  /** Reaction offset in ticks relative to ideal telegraph timing (positive = late). */
  dodgeTimingOffset: number;
  /** Overall combat aggression [0..1]. */
  aggressionBias: number;
  /** Whether to skip optional enemy fights during room traversal when safe. */
  skipOptionalEnemies: boolean;
  /** Whether to seek all secret passages, lore tablets, NPCs, shortcuts, and relics before Ashen King. */
  exploreSecretsAndLore: boolean;
  /** Whether to activate checkpoints along the path. */
  activateCheckpoints: boolean;
  /** Whether to pull shortcut levers along the path. */
  pullShortcuts: boolean;
  /** Observation lag in ticks (Novice = 10..15 ticks; skilled policies = 0). */
  reactionDelayMin: number;
  reactionDelayMax: number;
  /** Probability [0..1] of human-like tactical misplay (greedy swing, late dodge, suboptimal stamina). */
  mistakeRate: number;
  /** Minimum stamina reserve before committing to attacks (keeps enough for a dodge). */
  minStaminaReserve: number;
}

export const AI_POLICY_CONFIGS: Readonly<Record<AiPolicyName, PolicyConfig>> = Object.freeze({
  Conservative: {
    name: 'Conservative',
    healThreshold: 0.55,
    bossHealThreshold: 0.58,
    preferHeavyRatio: 0.15,
    blockPreference: 0.65,
    parryAttemptRate: 0.72,
    dodgePreference: 0.85,
    dodgeTimingOffset: 0,
    aggressionBias: 0.42,
    skipOptionalEnemies: false,
    exploreSecretsAndLore: false,
    activateCheckpoints: true,
    pullShortcuts: true,
    reactionDelayMin: 0,
    reactionDelayMax: 0,
    mistakeRate: 0,
    minStaminaReserve: 24,
  },
  Aggressive: {
    name: 'Aggressive',
    healThreshold: 0.30,
    bossHealThreshold: 0.45,
    preferHeavyRatio: 0.62,
    blockPreference: 0.15,
    parryAttemptRate: 0.25,
    dodgePreference: 0.80,
    dodgeTimingOffset: 0,
    aggressionBias: 0.88,
    skipOptionalEnemies: false,
    exploreSecretsAndLore: false,
    activateCheckpoints: true,
    pullShortcuts: false,
    reactionDelayMin: 0,
    reactionDelayMax: 0,
    mistakeRate: 0,
    minStaminaReserve: 14,
  },
  Explorer: {
    name: 'Explorer',
    healThreshold: 0.48,
    bossHealThreshold: 0.52,
    preferHeavyRatio: 0.38,
    blockPreference: 0.42,
    parryAttemptRate: 0.55,
    dodgePreference: 0.80,
    dodgeTimingOffset: 0,
    aggressionBias: 0.62,
    skipOptionalEnemies: false,
    exploreSecretsAndLore: true,
    activateCheckpoints: true,
    pullShortcuts: true,
    reactionDelayMin: 0,
    reactionDelayMax: 0,
    mistakeRate: 0,
    minStaminaReserve: 20,
  },
  Speedrunner: {
    name: 'Speedrunner',
    healThreshold: 0.45,
    bossHealThreshold: 0.56,
    preferHeavyRatio: 0.56,
    blockPreference: 0.15,
    parryAttemptRate: 0.35,
    dodgePreference: 0.92,
    dodgeTimingOffset: 0,
    aggressionBias: 0.90,
    skipOptionalEnemies: true,
    exploreSecretsAndLore: false,
    activateCheckpoints: false,
    pullShortcuts: false,
    reactionDelayMin: 0,
    reactionDelayMax: 0,
    mistakeRate: 0,
    minStaminaReserve: 14,
  },
  Novice: {
    name: 'Novice',
    healThreshold: 0.48,
    bossHealThreshold: 0.60,
    preferHeavyRatio: 0.36,
    blockPreference: 0.28,
    parryAttemptRate: 0.20,
    dodgePreference: 0.82,
    dodgeTimingOffset: -13,
    aggressionBias: 0.72,
    skipOptionalEnemies: false,
    exploreSecretsAndLore: false,
    activateCheckpoints: true,
    pullShortcuts: false,
    reactionDelayMin: 10,
    reactionDelayMax: 15,
    mistakeRate: 0.04,
    minStaminaReserve: 14,
  },
});

export function getPolicyConfig(policy: AiPolicyName): PolicyConfig {
  return AI_POLICY_CONFIGS[policy];
}

export function createAiPolicyRng(masterSeed: number, paramVariantId: string): SeededRng {
  return createStreamRng(masterSeed, 'aiPolicy', paramVariantId);
}
