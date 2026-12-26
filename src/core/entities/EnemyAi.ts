import type { BalanceConfig } from '../config/balance.js';
import { FIXED_DT } from '../config/balance.js';
import { stepBodyPhysics } from '../combat/collision.js';
import type { SeededRng } from '../rng/SeededRng.js';
import type { Facing, Rect } from '../types/common.js';
import type { EnemyRuntimeState, PlayerRuntimeState, ProjectileState } from '../types/entities.js';
import type { EnemySpawnDef, RoomDef } from '../types/world.js';

export function createEnemyFromSpawn(
  spawn: EnemySpawnDef,
  roomId: RoomDef['id'],
  balance: BalanceConfig,
): EnemyRuntimeState {
  const spec = balance.enemies[spawn.type];
  const dims =
    spawn.type === 'grave_hound'
      ? { w: 34, h: 26 }
      : spawn.type === 'cathedral_knight'
        ? { w: 30, h: 50 }
        : { w: 24, h: 44 };

  return {
    id: spawn.id,
    roomId,
    type: spawn.type,
    x: spawn.x - dims.w * 0.5,
    y: spawn.y - dims.h,
    vx: 0,
    vy: 0,
    w: dims.w,
    h: dims.h,
    facing: -1,
    hp: spec.maxHp,
    maxHp: spec.maxHp,
    poise: spec.poise,
    poiseDamage: 0,
    aiState: 'patrol',
    stateTicks: 0,
    attackSubType: 0,
    attackHitApplied: false,
    patrolMinX: spawn.patrolMinX,
    patrolMaxX: spawn.patrolMaxX,
    patrolDir: 1,
    hitFlashTicks: 0,
  };
}

export function getEnemyAttackHitbox(
  enemy: EnemyRuntimeState,
  balance: BalanceConfig,
): { rect: Rect; damage: number } | null {
  if (enemy.aiState !== 'attack' || enemy.attackHitApplied || enemy.type === 'cursed_archer') {
    return null;
  }
  const spec = balance.enemies[enemy.type];
  if (enemy.type === 'grave_hound') {
    return {
      rect: { x: enemy.x - 4, y: enemy.y, w: enemy.w + 8, h: enemy.h },
      damage: spec.damage,
    };
  }
  const reach = enemy.type === 'cathedral_knight' ? 54 : 42;
  const x = enemy.facing === 1 ? enemy.x + enemy.w - 4 : enemy.x - reach + 4;
  return {
    rect: { x, y: enemy.y + 4, w: reach, h: enemy.h - 6 },
    damage: spec.damage,
  };
}

export function stepEnemyAi(
  enemy: EnemyRuntimeState,
  player: PlayerRuntimeState,
  room: RoomDef,
  balance: BalanceConfig,
  combatRng: SeededRng,
  spawnProjectile: (proj: Omit<ProjectileState, 'id'>) => void,
): void {
  if (enemy.aiState === 'dead') {
    return;
  }
  if (enemy.hitFlashTicks > 0) {
    enemy.hitFlashTicks -= 1;
  }

  const spec = balance.enemies[enemy.type];
  const enemyCenterX = enemy.x + enemy.w * 0.5;
  const enemyCenterY = enemy.y + enemy.h * 0.5;
  const playerCenterX = player.x + player.w * 0.5;
  const playerCenterY = player.y + player.h * 0.5;
  const dx = playerCenterX - enemyCenterX;
  const dy = playerCenterY - enemyCenterY;
  const absDx = Math.abs(dx);
  const absDy = Math.abs(dy);
  const dirToPlayer: Facing = dx >= 0 ? 1 : -1;

  enemy.stateTicks += 1;

  if (enemy.aiState === 'stagger') {
    enemy.vx *= 0.8;
    if (enemy.stateTicks >= 28) {
      enemy.aiState = 'recover';
      enemy.stateTicks = 0;
      enemy.poiseDamage = 0;
    }
  } else if (enemy.aiState === 'telegraph') {
    enemy.vx = 0;
    if (enemy.stateTicks >= spec.telegraphTicks) {
      enemy.aiState = 'attack';
      enemy.stateTicks = 0;
      enemy.attackHitApplied = false;

      if (enemy.type === 'cursed_archer') {
        spawnProjectile({
          sourceId: enemy.id,
          owner: 'enemy',
          kind: 'arrow',
          x: enemyCenterX + enemy.facing * 14,
          y: enemy.y + 14,
          vx: enemy.facing * 360,
          vy: 0,
          w: 14,
          h: 6,
          damage: spec.damage,
          ttlTicks: 150,
          delayTicks: 0,
        });
      } else if (enemy.type === 'grave_hound') {
        enemy.vx = enemy.facing * 340;
        enemy.vy = -120;
      } else if (enemy.type === 'cathedral_knight' && enemy.attackSubType === 1) {
        enemy.vx = enemy.facing * 160;
      }
    }
  } else if (enemy.aiState === 'attack') {
    if (enemy.type !== 'grave_hound') {
      enemy.vx *= 0.85;
    }
    if (enemy.stateTicks >= spec.activeTicks) {
      enemy.aiState = 'recover';
      enemy.stateTicks = 0;
      enemy.vx = 0;
    }
  } else if (enemy.aiState === 'recover') {
    enemy.vx = 0;
    if (enemy.stateTicks >= spec.recoveryTicks) {
      enemy.aiState = absDx <= spec.aggroRange && absDy <= 120 ? 'chase' : 'patrol';
      enemy.stateTicks = 0;
    }
  } else {
    // patrol or chase
    const canAggro =
      player.state !== 'Death' && absDx <= spec.aggroRange && absDy <= 120;

    if (!canAggro) {
      enemy.aiState = 'patrol';
      enemy.vx = enemy.patrolDir * (spec.speed * 0.55);
      enemy.facing = enemy.patrolDir;
      if (enemy.x <= enemy.patrolMinX) {
        enemy.patrolDir = 1;
      } else if (enemy.x + enemy.w >= enemy.patrolMaxX) {
        enemy.patrolDir = -1;
      }
    } else {
      enemy.aiState = 'chase';
      enemy.facing = dirToPlayer;

      if (enemy.type === 'cursed_archer') {
        if (absDx < 110) {
          // Kite away from player while remaining within patrol space
          const kiteDir: Facing = dirToPlayer === 1 ? -1 : 1;
          if (
            (kiteDir === -1 && enemy.x > enemy.patrolMinX) ||
            (kiteDir === 1 && enemy.x + enemy.w < enemy.patrolMaxX)
          ) {
            enemy.vx = kiteDir * spec.speed;
          } else {
            enemy.vx = 0;
            enemy.aiState = 'telegraph';
            enemy.stateTicks = 0;
          }
        } else if (absDx <= spec.attackRange) {
          enemy.vx = 0;
          enemy.aiState = 'telegraph';
          enemy.stateTicks = 0;
        } else {
          enemy.vx = dirToPlayer * spec.speed;
        }
      } else {
        if (absDx <= spec.attackRange && absDy <= 56) {
          enemy.vx = 0;
          enemy.aiState = 'telegraph';
          enemy.stateTicks = 0;
          enemy.attackSubType =
            enemy.type === 'cathedral_knight' ? combatRng.int(0, 1) : 0;
        } else {
          enemy.vx = dirToPlayer * spec.speed;
        }
      }
    }
  }

  const phys = stepBodyPhysics(enemy, room, {
    gravity: balance.physics.gravity,
    maxFallSpeed: balance.physics.maxFallSpeed,
    dt: FIXED_DT,
  });

  if (phys.hitWall && enemy.aiState === 'patrol') {
    enemy.patrolDir = enemy.patrolDir === 1 ? -1 : 1;
  }
}
