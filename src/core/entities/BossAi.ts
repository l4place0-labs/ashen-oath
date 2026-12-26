import type { BalanceConfig } from '../config/balance.js';
import { FIXED_DT } from '../config/balance.js';
import { stepBodyPhysics } from '../combat/collision.js';
import type { SeededRng } from '../rng/SeededRng.js';
import type { Facing, Rect } from '../types/common.js';
import type {
  BossAttackPattern,
  BossRuntimeState,
  PlayerRuntimeState,
  ProjectileState,
} from '../types/entities.js';
import type { BossSpawnDef, RoomDef } from '../types/world.js';

export function createBossFromSpawn(
  spawn: BossSpawnDef,
  roomId: RoomDef['id'],
  balance: BalanceConfig,
): BossRuntimeState {
  const isKing = spawn.id === 'ashen_king';
  const maxHp = isKing
    ? balance.bosses.ashen_king.maxHp
    : balance.bosses.crimson_paladin.maxHp;
  const dims = isKing ? { w: 44, h: 68 } : { w: 40, h: 62 };

  return {
    id: spawn.id,
    roomId,
    x: spawn.x - dims.w * 0.5,
    y: spawn.y - dims.h,
    vx: 0,
    vy: 0,
    w: dims.w,
    h: dims.h,
    facing: -1,
    hp: maxHp,
    maxHp,
    phase: 1,
    aiState: 'dormant',
    pattern: 'idle',
    stateTicks: 0,
    comboStep: 0,
    attackHitApplied: false,
    startedTick: 0,
    arenaMinX: spawn.arenaMinX,
    arenaMaxX: spawn.arenaMaxX,
    arenaFloorY: spawn.arenaFloorY,
    staggerCooldownTicks: 0,
    playerCampTicks: 0,
    consecutiveStaggerHits: 0,
    invulnerable: false,
    hitFlashTicks: 0,
  };
}

function scaleTelegraph(baseTicks: number, scale: number): number {
  return Math.max(8, Math.round(baseTicks * scale));
}

export function getBossAttackHitbox(
  boss: BossRuntimeState,
  balance: BalanceConfig,
): { rect: Rect; damage: number } | null {
  if (boss.aiState !== 'attack' || boss.attackHitApplied) {
    return null;
  }

  if (boss.id === 'crimson_paladin') {
    const spec = balance.bosses.crimson_paladin;
    if (boss.pattern === 'crimson_cleave' || boss.pattern === 'combo_cleave') {
      const reach = 74;
      const x = boss.facing === 1 ? boss.x + boss.w - 6 : boss.x - reach + 6;
      const dmg =
        boss.pattern === 'combo_cleave' && boss.comboStep > 0
          ? spec.cleaveDamage + 4
          : spec.cleaveDamage;
      return {
        rect: { x, y: boss.y + 6, w: reach, h: boss.h - 8 },
        damage: dmg,
      };
    }
    if (boss.pattern === 'sanctified_lunge') {
      return {
        rect: { x: boss.x - 4, y: boss.y + 6, w: boss.w + 8, h: boss.h - 8 },
        damage: spec.lungeDamage,
      };
    }
    if (boss.pattern === 'plunge_shockwave' && boss.stateTicks >= 16) {
      return {
        rect: { x: boss.x - 16, y: boss.y + 10, w: boss.w + 32, h: boss.h - 10 },
        damage: spec.plungeDamage,
      };
    }
    return null;
  }

  // ashen_king
  const spec = balance.bosses.ashen_king;
  if (boss.pattern === 'royal_greatsword_arc' || boss.pattern === 'twin_oath_combo') {
    const reach = 84;
    const x = boss.facing === 1 ? boss.x + boss.w - 8 : boss.x - reach + 8;
    const dmg =
      boss.pattern === 'twin_oath_combo'
        ? spec.arcDamage + boss.comboStep * 2 - 4
        : spec.arcDamage;
    return {
      rect: { x, y: boss.y + 4, w: reach, h: boss.h - 6 },
      damage: dmg,
    };
  }
  if (boss.pattern === 'ash_step_thrust') {
    const reach = 64;
    const x = boss.facing === 1 ? boss.x + boss.w - 6 : boss.x - reach + 6;
    return {
      rect: { x, y: boss.y + 8, w: reach, h: boss.h - 10 },
      damage: spec.thrustDamage,
    };
  }
  if (boss.pattern === 'cinder_nova') {
    return {
      rect: { x: boss.x - 46, y: boss.y - 12, w: boss.w + 92, h: boss.h + 16 },
      damage: spec.novaDamage,
    };
  }
  return null;
}

function chooseNextBossPattern(
  boss: BossRuntimeState,
  absDx: number,
  antiSafespotTriggered: boolean,
  combatRng: SeededRng,
): BossAttackPattern {
  if (boss.id === 'crimson_paladin') {
    if (antiSafespotTriggered) {
      return boss.phase === 2 && combatRng.next() < 0.55
        ? 'plunge_shockwave'
        : 'blood_orb_volley';
    }
    if (absDx <= 86) {
      if (boss.phase === 2) {
        return combatRng.pick(['combo_cleave', 'crimson_cleave', 'sanctified_lunge'] as const);
      }
      return combatRng.pick(['crimson_cleave', 'sanctified_lunge'] as const);
    }
    if (absDx <= 210) {
      if (boss.phase === 2) {
        return combatRng.pick([
          'sanctified_lunge',
          'plunge_shockwave',
          'blood_orb_volley',
        ] as const);
      }
      return combatRng.pick(['sanctified_lunge', 'blood_orb_volley'] as const);
    }
    return boss.phase === 2 && combatRng.next() < 0.5
      ? 'plunge_shockwave'
      : 'blood_orb_volley';
  }

  // ashen_king
  if (antiSafespotTriggered) {
    return boss.phase === 2 && combatRng.next() < 0.6 ? 'ember_rain' : 'ash_step_thrust';
  }
  if (boss.phase === 2 && boss.consecutiveStaggerHits >= 3 && absDx < 96) {
    boss.consecutiveStaggerHits = 0;
    return 'cinder_nova';
  }
  if (absDx <= 98) {
    if (boss.phase === 2) {
      return combatRng.pick([
        'twin_oath_combo',
        'royal_greatsword_arc',
        'cinder_nova',
      ] as const);
    }
    return combatRng.pick(['royal_greatsword_arc', 'ash_step_thrust'] as const);
  }
  if (absDx <= 240) {
    if (boss.phase === 2) {
      return combatRng.pick(['ash_step_thrust', 'cinder_wave', 'ember_rain'] as const);
    }
    return combatRng.pick(['ash_step_thrust', 'cinder_wave'] as const);
  }
  return boss.phase === 2 && combatRng.next() < 0.55 ? 'ember_rain' : 'cinder_wave';
}

function getPatternTelegraphTicks(
  boss: BossRuntimeState,
  pattern: BossAttackPattern,
  balance: BalanceConfig,
): number {
  const scale =
    boss.id === 'crimson_paladin'
      ? balance.bosses.crimson_paladin.telegraphScale
      : balance.bosses.ashen_king.telegraphScale;

  switch (pattern) {
    case 'crimson_cleave':
      return scaleTelegraph(22, scale);
    case 'combo_cleave':
      return scaleTelegraph(20, scale);
    case 'sanctified_lunge':
      return scaleTelegraph(24, scale);
    case 'blood_orb_volley':
      return scaleTelegraph(26, scale);
    case 'plunge_shockwave':
      return scaleTelegraph(22, scale);
    case 'royal_greatsword_arc':
      return scaleTelegraph(24, scale);
    case 'twin_oath_combo':
      return scaleTelegraph(22, scale);
    case 'cinder_wave':
      return scaleTelegraph(26, scale);
    case 'ash_step_thrust':
      return scaleTelegraph(20, scale);
    case 'ember_rain':
      return scaleTelegraph(28, scale);
    case 'cinder_nova':
      return scaleTelegraph(24, scale);
    default:
      return 20;
  }
}

export function stepBossAi(
  boss: BossRuntimeState,
  player: PlayerRuntimeState,
  room: RoomDef,
  balance: BalanceConfig,
  combatRng: SeededRng,
  spawnProjectile: (proj: Omit<ProjectileState, 'id'>) => void,
): void {
  if (boss.aiState === 'defeated' || boss.aiState === 'dormant') {
    return;
  }
  if (boss.hitFlashTicks > 0) boss.hitFlashTicks -= 1;
  if (boss.staggerCooldownTicks > 0) boss.staggerCooldownTicks -= 1;

  const isKing = boss.id === 'ashen_king';
  const spec = isKing ? balance.bosses.ashen_king : balance.bosses.crimson_paladin;

  // Phase 2 transition check
  if (
    boss.phase === 1 &&
    boss.hp > 0 &&
    boss.hp <= boss.maxHp * spec.phase2Threshold &&
    boss.aiState !== 'phase_transition'
  ) {
    boss.phase = 2;
    boss.aiState = 'phase_transition';
    boss.pattern = isKing ? 'phase_awakening' : 'phase_roar';
    boss.stateTicks = 0;
    boss.vx = 0;
    boss.vy = 0;
    boss.invulnerable = true;
    return;
  }

  const bossCenterX = boss.x + boss.w * 0.5;
  const playerCenterX = player.x + player.w * 0.5;
  const playerBottom = player.y + player.h;
  const dx = playerCenterX - bossCenterX;
  const absDx = Math.abs(dx);
  const dirToPlayer: Facing = dx >= 0 ? 1 : -1;

  // Anti-safespot tracking
  const nearEdge =
    playerCenterX < boss.arenaMinX + 70 || playerCenterX > boss.arenaMaxX - 70;
  const elevated = playerBottom < boss.arenaFloorY - 60;
  if (player.state !== 'Death' && (nearEdge || elevated)) {
    boss.playerCampTicks += 1;
  } else {
    boss.playerCampTicks = Math.max(0, boss.playerCampTicks - 2);
  }

  boss.stateTicks += 1;

  if (boss.aiState === 'phase_transition') {
    boss.vx = 0;
    if (boss.stateTicks >= spec.phaseTransitionTicks) {
      boss.invulnerable = false;
      boss.aiState = 'approach';
      boss.pattern = 'idle';
      boss.stateTicks = 0;
    }
  } else if (boss.aiState === 'stagger') {
    boss.vx = 0;
    if (boss.stateTicks >= 32) {
      boss.aiState = 'recover';
      boss.stateTicks = 0;
      boss.staggerCooldownTicks = spec.staggerCooldownTicks;
    }
  } else if (boss.aiState === 'telegraph') {
    boss.vx = 0;
    const telegraphTicks = getPatternTelegraphTicks(boss, boss.pattern, balance);
    if (boss.stateTicks >= telegraphTicks) {
      boss.aiState = 'attack';
      boss.stateTicks = 0;
      boss.comboStep = 0;
      boss.attackHitApplied = false;

      if (boss.pattern === 'sanctified_lunge') {
        boss.vx = boss.facing * 430;
      } else if (boss.pattern === 'ash_step_thrust') {
        boss.vx = boss.facing * 480;
      } else if (boss.pattern === 'plunge_shockwave') {
        boss.vy = -340;
        boss.vx = dirToPlayer * Math.min(340, absDx * 2.2);
      } else if (boss.pattern === 'blood_orb_volley') {
        const orbDmg = balance.bosses.crimson_paladin.orbDamage;
        for (const offsetY of [-20, 0, 18]) {
          spawnProjectile({
            sourceId: boss.id,
            owner: 'boss',
            kind: 'blood_orb',
            x: bossCenterX + boss.facing * 20,
            y: boss.y + 24 + offsetY * 0.4,
            vx: boss.facing * 300,
            vy: offsetY * 2.2,
            w: 14,
            h: 14,
            damage: orbDmg,
            ttlTicks: 160,
            delayTicks: 0,
          });
        }
      } else if (boss.pattern === 'cinder_wave') {
        spawnProjectile({
          sourceId: boss.id,
          owner: 'boss',
          kind: 'cinder_wave',
          x: bossCenterX + boss.facing * 24,
          y: boss.arenaFloorY - 28,
          vx: boss.facing * 340,
          vy: 0,
          w: 24,
          h: 28,
          damage: balance.bosses.ashen_king.waveDamage,
          ttlTicks: 170,
          delayTicks: 0,
        });
      } else if (boss.pattern === 'ember_rain') {
        const rainDmg = balance.bosses.ashen_king.emberRainDamage;
        const targets = [
          Math.max(boss.arenaMinX + 40, Math.min(boss.arenaMaxX - 40, playerCenterX)),
          boss.arenaMinX + 160,
          (boss.arenaMinX + boss.arenaMaxX) * 0.5,
          boss.arenaMaxX - 160,
        ];
        targets.forEach((tx, idx) => {
          spawnProjectile({
            sourceId: boss.id,
            owner: 'boss',
            kind: 'ember_spear',
            x: tx - 10,
            y: 120,
            vx: 0,
            vy: 520,
            w: 20,
            h: 42,
            damage: rainDmg,
            ttlTicks: 110,
            delayTicks: 24 + idx * 6,
          });
        });
      }
    }
  } else if (boss.aiState === 'attack') {
    if (boss.pattern === 'crimson_cleave' || boss.pattern === 'royal_greatsword_arc') {
      boss.vx = 0;
      if (boss.stateTicks >= 8) {
        boss.aiState = 'recover';
        boss.stateTicks = 0;
      }
    } else if (boss.pattern === 'combo_cleave') {
      boss.vx = boss.facing * 85;
      if (boss.comboStep === 0 && boss.stateTicks >= 8) {
        boss.comboStep = 1;
        boss.stateTicks = 0;
        boss.attackHitApplied = false;
        boss.facing = dirToPlayer;
      } else if (boss.comboStep === 1 && boss.stateTicks >= 16) {
        boss.aiState = 'recover';
        boss.stateTicks = 0;
        boss.vx = 0;
      }
    } else if (boss.pattern === 'twin_oath_combo') {
      boss.vx = boss.facing * 105;
      if (boss.comboStep < 2 && boss.stateTicks >= 10) {
        boss.comboStep += 1;
        boss.stateTicks = 0;
        boss.attackHitApplied = false;
        boss.facing = dirToPlayer;
      } else if (boss.comboStep === 2 && boss.stateTicks >= 14) {
        boss.aiState = 'recover';
        boss.stateTicks = 0;
        boss.vx = 0;
      }
    } else if (boss.pattern === 'sanctified_lunge' || boss.pattern === 'ash_step_thrust') {
      if (boss.stateTicks >= 14) {
        boss.vx = 0;
        boss.aiState = 'recover';
        boss.stateTicks = 0;
      }
    } else if (boss.pattern === 'plunge_shockwave') {
      if (boss.y + boss.h >= boss.arenaFloorY - 2 && boss.stateTicks >= 10) {
        boss.vx = 0;
        const plungeDmg = balance.bosses.crimson_paladin.plungeDamage;
        for (const dir of [-1, 1] as const) {
          spawnProjectile({
            sourceId: boss.id,
            owner: 'boss',
            kind: 'shockwave',
            x: bossCenterX + dir * 20,
            y: boss.arenaFloorY - 22,
            vx: dir * 320,
            vy: 0,
            w: 22,
            h: 22,
            damage: plungeDmg - 6,
            ttlTicks: 110,
            delayTicks: 0,
          });
        }
        boss.aiState = 'recover';
        boss.stateTicks = 0;
      } else if (boss.stateTicks >= 42) {
        boss.vx = 0;
        boss.aiState = 'recover';
        boss.stateTicks = 0;
      }
    } else if (boss.pattern === 'cinder_nova') {
      boss.vx = 0;
      if (boss.stateTicks >= 8) {
        boss.aiState = 'recover';
        boss.stateTicks = 0;
      }
    } else {
      boss.vx = 0;
      if (boss.stateTicks >= 10) {
        boss.aiState = 'recover';
        boss.stateTicks = 0;
      }
    }
  } else if (boss.aiState === 'recover') {
    boss.vx = 0;
    const recoveryTicks =
      boss.pattern === 'twin_oath_combo'
        ? 46
        : boss.pattern === 'combo_cleave' || boss.pattern === 'plunge_shockwave'
          ? 42
          : 34;
    if (boss.stateTicks >= recoveryTicks) {
      boss.aiState = 'approach';
      boss.pattern = 'idle';
      boss.stateTicks = 0;
    }
  } else {
    // approach
    boss.facing = dirToPlayer;
    const antiSafespot = boss.playerCampTicks >= spec.antiSafespotTicks;
    if (antiSafespot || absDx <= 260 || boss.stateTicks >= 45) {
      boss.playerCampTicks = 0;
      boss.pattern = chooseNextBossPattern(boss, absDx, antiSafespot, combatRng);
      boss.aiState = 'telegraph';
      boss.stateTicks = 0;
      boss.vx = 0;
    } else {
      boss.vx = dirToPlayer * spec.moveSpeed;
    }
  }

  stepBodyPhysics(boss, room, {
    gravity: balance.physics.gravity,
    maxFallSpeed: balance.physics.maxFallSpeed,
    dt: FIXED_DT,
  });

  // Strict arena X clamping
  if (boss.x < boss.arenaMinX) {
    boss.x = boss.arenaMinX;
    if (boss.vx < 0) boss.vx = 0;
  }
  const maxAllowedX = boss.arenaMaxX - boss.w;
  if (boss.x > maxAllowedX) {
    boss.x = maxAllowedX;
    if (boss.vx > 0) boss.vx = 0;
  }
}
