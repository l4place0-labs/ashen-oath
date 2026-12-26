import type { DeepPartial } from '../types/common.js';

export const TICK_RATE = 60;
export const FIXED_DT = 1 / TICK_RATE;
export const TILE_SIZE = 32;

export interface AttackFrameSpec {
  damage: number;
  stamina: number;
  startup: number;
  active: number;
  recovery: number;
  stagger: number;
  range: number;
  height: number;
}

export interface EnemyBalanceSpec {
  maxHp: number;
  damage: number;
  speed: number;
  poise: number;
  telegraphTicks: number;
  activeTicks: number;
  recoveryTicks: number;
  aggroRange: number;
  attackRange: number;
}

export interface BalanceConfig {
  physics: {
    gravity: number;
    maxFallSpeed: number;
    runSpeed: number;
    jumpVelocity: number;
    doubleJumpVelocity: number;
    coyoteTicks: number;
    jumpBufferTicks: number;
    tileSize: number;
  };
  player: {
    width: number;
    height: number;
    maxHp: number;
    maxStamina: number;
    staminaRegenPerSec: number;
    staminaBlockRegenPerSec: number;
    staminaRegenDelayTicks: number;
    baseHealCharges: number;
    healAmount: number;
    healTotalTicks: number;
    healApplyTick: number;
    respawnInvulnTicks: number;
    hitInvulnTicks: number;
    hitStunTicks: number;
    guardBreakStunTicks: number;
    landTicks: number;
    deathTicks: number;
  };
  combat: {
    lightAttack: AttackFrameSpec;
    heavyAttack: AttackFrameSpec;
    dodge: {
      stamina: number;
      duration: number;
      iframeStart: number;
      iframeEnd: number;
      speed: number;
      cooldown: number;
    };
    shadowDash: {
      stamina: number;
      duration: number;
      iframeStart: number;
      iframeEnd: number;
      speed: number;
      cooldown: number;
    };
    block: {
      damageReduction: number;
      parryWindowTicks: number;
      parryStaggerTicks: number;
      parryStaminaRefund: number;
      blockStaminaPerHit: number;
    };
  };
  enemies: {
    hollow_soldier: EnemyBalanceSpec;
    cursed_archer: EnemyBalanceSpec;
    grave_hound: EnemyBalanceSpec;
    cathedral_knight: EnemyBalanceSpec;
  };
  bosses: {
    crimson_paladin: {
      maxHp: number;
      phase2Threshold: number;
      phaseTransitionTicks: number;
      moveSpeed: number;
      telegraphScale: number;
      cleaveDamage: number;
      lungeDamage: number;
      orbDamage: number;
      plungeDamage: number;
      staggerCooldownTicks: number;
      antiSafespotTicks: number;
    };
    ashen_king: {
      maxHp: number;
      phase2Threshold: number;
      phaseTransitionTicks: number;
      moveSpeed: number;
      telegraphScale: number;
      arcDamage: number;
      waveDamage: number;
      thrustDamage: number;
      emberRainDamage: number;
      novaDamage: number;
      staggerCooldownTicks: number;
      antiSafespotTicks: number;
    };
  };
}

const RAW_DEFAULT_BALANCE: BalanceConfig = {
  physics: {
    gravity: 1100,
    maxFallSpeed: 640,
    runSpeed: 210,
    jumpVelocity: -495,
    doubleJumpVelocity: -465,
    coyoteTicks: 6,
    jumpBufferTicks: 7,
    tileSize: 32,
  },
  player: {
    width: 24,
    height: 44,
    maxHp: 120,
    maxStamina: 100,
    staminaRegenPerSec: 38,
    staminaBlockRegenPerSec: 14,
    staminaRegenDelayTicks: 24,
    baseHealCharges: 3,
    healAmount: 48,
    healTotalTicks: 34,
    healApplyTick: 22,
    respawnInvulnTicks: 90,
    hitInvulnTicks: 24,
    hitStunTicks: 16,
    guardBreakStunTicks: 36,
    landTicks: 4,
    deathTicks: 90,
  },
  combat: {
    lightAttack: {
      damage: 24,
      stamina: 14,
      startup: 5,
      active: 6,
      recovery: 9,
      stagger: 16,
      range: 56,
      height: 40,
    },
    heavyAttack: {
      damage: 50,
      stamina: 28,
      startup: 14,
      active: 7,
      recovery: 17,
      stagger: 45,
      range: 70,
      height: 48,
    },
    dodge: {
      stamina: 20,
      duration: 20,
      iframeStart: 2,
      iframeEnd: 13,
      speed: 340,
      cooldown: 8,
    },
    shadowDash: {
      stamina: 18,
      duration: 14,
      iframeStart: 0,
      iframeEnd: 12,
      speed: 580,
      cooldown: 36,
    },
    block: {
      damageReduction: 0.75,
      parryWindowTicks: 9,
      parryStaggerTicks: 48,
      parryStaminaRefund: 15,
      blockStaminaPerHit: 18,
    },
  },
  enemies: {
    hollow_soldier: {
      maxHp: 55,
      damage: 16,
      speed: 95,
      poise: 15,
      telegraphTicks: 20,
      activeTicks: 6,
      recoveryTicks: 24,
      aggroRange: 220,
      attackRange: 52,
    },
    cursed_archer: {
      maxHp: 42,
      damage: 14,
      speed: 85,
      poise: 12,
      telegraphTicks: 28,
      activeTicks: 4,
      recoveryTicks: 30,
      aggroRange: 340,
      attackRange: 290,
    },
    grave_hound: {
      maxHp: 48,
      damage: 18,
      speed: 165,
      poise: 14,
      telegraphTicks: 18,
      activeTicks: 14,
      recoveryTicks: 32,
      aggroRange: 250,
      attackRange: 96,
    },
    cathedral_knight: {
      maxHp: 115,
      damage: 24,
      speed: 82,
      poise: 40,
      telegraphTicks: 24,
      activeTicks: 8,
      recoveryTicks: 34,
      aggroRange: 230,
      attackRange: 66,
    },
  },
  bosses: {
    crimson_paladin: {
      maxHp: 420,
      phase2Threshold: 0.55,
      phaseTransitionTicks: 45,
      moveSpeed: 125,
      telegraphScale: 1.0,
      cleaveDamage: 24,
      lungeDamage: 26,
      orbDamage: 18,
      plungeDamage: 28,
      staggerCooldownTicks: 90,
      antiSafespotTicks: 90,
    },
    ashen_king: {
      maxHp: 640,
      phase2Threshold: 0.5,
      phaseTransitionTicks: 55,
      moveSpeed: 138,
      telegraphScale: 1.0,
      arcDamage: 28,
      waveDamage: 22,
      thrustDamage: 26,
      emberRainDamage: 24,
      novaDamage: 30,
      staggerCooldownTicks: 90,
      antiSafespotTicks: 90,
    },
  },
};

function deepFreeze<T>(obj: T): T {
  if (obj && typeof obj === 'object') {
    Object.freeze(obj);
    for (const key of Object.keys(obj as Record<string, unknown>)) {
      deepFreeze((obj as Record<string, unknown>)[key]);
    }
  }
  return obj;
}

function deepClone<T>(obj: T): T {
  return JSON.parse(JSON.stringify(obj)) as T;
}

function mergeDeep<T extends object>(target: T, source: DeepPartial<T>): T {
  for (const key of Object.keys(source) as (keyof T)[]) {
    const val = source[key];
    if (val === undefined) continue;
    const existing = target[key];
    if (
      val !== null &&
      typeof val === 'object' &&
      !Array.isArray(val) &&
      existing !== null &&
      typeof existing === 'object' &&
      !Array.isArray(existing)
    ) {
      mergeDeep(existing as object, val as DeepPartial<object>);
    } else {
      (target as Record<keyof T, unknown>)[key] = val as unknown;
    }
  }
  return target;
}

export const DEFAULT_BALANCE_CONFIG: Readonly<BalanceConfig> = deepFreeze(
  deepClone(RAW_DEFAULT_BALANCE),
);

export type ParamVariantId =
  | 'default'
  | 'enemy_hp_plus_15'
  | 'enemy_dmg_plus_15'
  | 'stamina_tight'
  | 'boss_fast_telegraph'
  | 'low_heal_2';

export function getVariantOverrides(paramVariantId: string): DeepPartial<BalanceConfig> {
  switch (paramVariantId) {
    case 'enemy_hp_plus_15':
      return {
        enemies: {
          hollow_soldier: { maxHp: Math.round(RAW_DEFAULT_BALANCE.enemies.hollow_soldier.maxHp * 1.15) },
          cursed_archer: { maxHp: Math.round(RAW_DEFAULT_BALANCE.enemies.cursed_archer.maxHp * 1.15) },
          grave_hound: { maxHp: Math.round(RAW_DEFAULT_BALANCE.enemies.grave_hound.maxHp * 1.15) },
          cathedral_knight: { maxHp: Math.round(RAW_DEFAULT_BALANCE.enemies.cathedral_knight.maxHp * 1.15) },
        },
        bosses: {
          crimson_paladin: { maxHp: Math.round(RAW_DEFAULT_BALANCE.bosses.crimson_paladin.maxHp * 1.15) },
          ashen_king: { maxHp: Math.round(RAW_DEFAULT_BALANCE.bosses.ashen_king.maxHp * 1.15) },
        },
      };
    case 'enemy_dmg_plus_15':
      return {
        enemies: {
          hollow_soldier: { damage: Math.round(RAW_DEFAULT_BALANCE.enemies.hollow_soldier.damage * 1.15) },
          cursed_archer: { damage: Math.round(RAW_DEFAULT_BALANCE.enemies.cursed_archer.damage * 1.15) },
          grave_hound: { damage: Math.round(RAW_DEFAULT_BALANCE.enemies.grave_hound.damage * 1.15) },
          cathedral_knight: { damage: Math.round(RAW_DEFAULT_BALANCE.enemies.cathedral_knight.damage * 1.15) },
        },
        bosses: {
          crimson_paladin: {
            cleaveDamage: Math.round(RAW_DEFAULT_BALANCE.bosses.crimson_paladin.cleaveDamage * 1.15),
            lungeDamage: Math.round(RAW_DEFAULT_BALANCE.bosses.crimson_paladin.lungeDamage * 1.15),
            orbDamage: Math.round(RAW_DEFAULT_BALANCE.bosses.crimson_paladin.orbDamage * 1.15),
            plungeDamage: Math.round(RAW_DEFAULT_BALANCE.bosses.crimson_paladin.plungeDamage * 1.15),
          },
          ashen_king: {
            arcDamage: Math.round(RAW_DEFAULT_BALANCE.bosses.ashen_king.arcDamage * 1.15),
            waveDamage: Math.round(RAW_DEFAULT_BALANCE.bosses.ashen_king.waveDamage * 1.15),
            thrustDamage: Math.round(RAW_DEFAULT_BALANCE.bosses.ashen_king.thrustDamage * 1.15),
            emberRainDamage: Math.round(RAW_DEFAULT_BALANCE.bosses.ashen_king.emberRainDamage * 1.15),
            novaDamage: Math.round(RAW_DEFAULT_BALANCE.bosses.ashen_king.novaDamage * 1.15),
          },
        },
      };
    case 'stamina_tight':
      return {
        player: {
          maxStamina: 85,
          staminaRegenPerSec: 30,
        },
      };
    case 'boss_fast_telegraph':
      return {
        bosses: {
          crimson_paladin: { telegraphScale: 0.85 },
          ashen_king: { telegraphScale: 0.85 },
        },
      };
    case 'low_heal_2':
      return {
        player: {
          baseHealCharges: 2,
        },
      };
    case 'default':
    default:
      return {};
  }
}

export function createBalanceConfig(
  overrides?: DeepPartial<BalanceConfig>,
  paramVariantId = 'default',
): BalanceConfig {
  const cfg = deepClone(RAW_DEFAULT_BALANCE);
  const variant = getVariantOverrides(paramVariantId);
  mergeDeep(cfg, variant);
  if (overrides) {
    mergeDeep(cfg, overrides);
  }
  return cfg;
}
