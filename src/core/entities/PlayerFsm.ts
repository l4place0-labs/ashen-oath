import type { BalanceConfig } from '../config/balance.js';
import { FIXED_DT } from '../config/balance.js';
import { stepBodyPhysics } from '../combat/collision.js';
import type { Facing, PlayerState, Rect } from '../types/common.js';
import type { PlayerRuntimeState } from '../types/entities.js';
import type { PlayerInput } from '../types/input.js';
import type { RoomDef } from '../types/world.js';

export interface PlayerStepCallbacks {
  onStaminaDepleted: (action: string) => void;
  onHealApplied: (amount: number, hpAfter: number, chargesRemaining: number) => void;
  onShadowDashUsed: () => void;
  onDoubleJumpUsed: () => void;
  onLanded: () => void;
}

export function canPlayerCancelIntoAction(state: PlayerState, stateTicks: number): boolean {
  switch (state) {
    case 'Idle':
    case 'Run':
    case 'Block':
      return true;
    case 'Land':
      return stateTicks >= 1;
    case 'Jump':
    case 'Fall':
      return true;
    default:
      return false;
  }
}

export function isPlayerInvulnerable(player: PlayerRuntimeState, balance: BalanceConfig): boolean {
  if (player.state === 'Death') {
    return true;
  }
  if (player.invulnTicks > 0) {
    return true;
  }
  if (
    player.state === 'Dodge' &&
    player.stateTicks >= balance.combat.dodge.iframeStart &&
    player.stateTicks <= balance.combat.dodge.iframeEnd
  ) {
    return true;
  }
  if (
    player.state === 'AbilityAction' &&
    player.stateTicks >= balance.combat.shadowDash.iframeStart &&
    player.stateTicks <= balance.combat.shadowDash.iframeEnd
  ) {
    return true;
  }
  return false;
}

export function getPlayerAttackHitbox(
  player: PlayerRuntimeState,
  balance: BalanceConfig,
): { rect: Rect; damage: number; stagger: number; isHeavy: boolean } | null {
  if (player.attackHitApplied) {
    return null;
  }
  if (player.state === 'LightAttack') {
    const spec = balance.combat.lightAttack;
    if (player.stateTicks >= spec.startup && player.stateTicks < spec.startup + spec.active) {
      const x =
        player.facing === 1 ? player.x + player.w - 4 : player.x - spec.range + 4;
      const y = player.y + (player.h - spec.height) * 0.5;
      return {
        rect: { x, y, w: spec.range, h: spec.height },
        damage: spec.damage,
        stagger: spec.stagger,
        isHeavy: false,
      };
    }
  } else if (player.state === 'HeavyAttack') {
    const spec = balance.combat.heavyAttack;
    if (player.stateTicks >= spec.startup && player.stateTicks < spec.startup + spec.active) {
      const x =
        player.facing === 1 ? player.x + player.w - 4 : player.x - spec.range + 4;
      const y = player.y + (player.h - spec.height) * 0.5;
      return {
        rect: { x, y, w: spec.range, h: spec.height },
        damage: spec.damage,
        stagger: spec.stagger,
        isHeavy: true,
      };
    }
  }
  return null;
}

function consumeStamina(
  player: PlayerRuntimeState,
  cost: number,
  action: string,
  balance: BalanceConfig,
  callbacks: PlayerStepCallbacks,
): boolean {
  if (player.stamina < cost) {
    callbacks.onStaminaDepleted(action);
    return false;
  }
  player.stamina = Math.max(0, player.stamina - cost);
  player.staminaRegenDelayTicks = balance.player.staminaRegenDelayTicks;
  if (player.stamina === 0) {
    callbacks.onStaminaDepleted(action);
  }
  return true;
}

function setState(player: PlayerRuntimeState, nextState: PlayerState): void {
  player.state = nextState;
  player.stateTicks = 0;
  player.attackHitApplied = false;
  player.healApplied = false;
  if (nextState !== 'Block') {
    player.parryTicks = 0;
  }
}

export function stepPlayerFsm(
  player: PlayerRuntimeState,
  input: PlayerInput,
  room: RoomDef,
  balance: BalanceConfig,
  callbacks: PlayerStepCallbacks,
): void {
  // Timers
  if (player.invulnTicks > 0) player.invulnTicks -= 1;
  if (player.dodgeCooldownTicks > 0) player.dodgeCooldownTicks -= 1;
  if (player.shadowDashCooldownTicks > 0) player.shadowDashCooldownTicks -= 1;
  if (player.staminaRegenDelayTicks > 0) player.staminaRegenDelayTicks -= 1;
  if (player.dropThroughTicks > 0) player.dropThroughTicks -= 1;

  const standingOnOneWay =
    player.grounded &&
    room.platforms.some(
      (p) =>
        p.oneWay &&
        player.x + player.w > p.x &&
        player.x < p.x + p.w &&
        Math.abs(player.y + player.h - p.y) <= 2,
    );

  if (input.down && input.jumpPressed && standingOnOneWay) {
    player.dropThroughTicks = 14;
    player.jumpBufferTicks = 0;
  } else if (input.jumpPressed) {
    player.jumpBufferTicks = balance.physics.jumpBufferTicks;
  } else if (player.jumpBufferTicks > 0) {
    player.jumpBufferTicks -= 1;
  }

  // Death state is terminal until checkpoint respawn
  if (player.state === 'Death') {
    player.vx = 0;
    player.stateTicks += 1;
    if (player.respawnTimerTicks > 0) {
      player.respawnTimerTicks -= 1;
    }
    stepBodyPhysics(player, room, {
      gravity: balance.physics.gravity,
      maxFallSpeed: balance.physics.maxFallSpeed,
      dt: FIXED_DT,
    });
    return;
  }

  player.stateTicks += 1;

  const moveDir: Facing | 0 =
    input.left && !input.right ? -1 : input.right && !input.left ? 1 : 0;

  // Handle locked/committed states first
  if (player.state === 'Hit') {
    player.vx *= 0.85;
    if (player.stateTicks >= player.hitStunDuration) {
      setState(player, player.grounded ? 'Idle' : 'Fall');
    }
  } else if (player.state === 'LightAttack') {
    const spec = balance.combat.lightAttack;
    const total = spec.startup + spec.active + spec.recovery;
    if (player.grounded) {
      player.vx = 0;
    } else {
      player.vx *= 0.94;
    }
    if (player.stateTicks >= total) {
      setState(player, player.grounded ? 'Idle' : 'Fall');
    }
  } else if (player.state === 'HeavyAttack') {
    const spec = balance.combat.heavyAttack;
    const total = spec.startup + spec.active + spec.recovery;
    if (player.grounded) {
      player.vx = 0;
    } else {
      player.vx *= 0.94;
    }
    if (player.stateTicks >= total) {
      setState(player, player.grounded ? 'Idle' : 'Fall');
    }
  } else if (player.state === 'Dodge') {
    const spec = balance.combat.dodge;
    if (player.stateTicks >= spec.duration) {
      player.dodgeCooldownTicks = spec.cooldown;
      player.vx = 0;
      setState(player, player.grounded ? 'Idle' : 'Fall');
    }
  } else if (player.state === 'AbilityAction') {
    const spec = balance.combat.shadowDash;
    player.vy = 0;
    player.vx = player.facing * spec.speed;
    if (player.stateTicks >= spec.duration) {
      player.vx = player.facing * balance.physics.runSpeed * 0.4;
      setState(player, player.grounded ? 'Idle' : 'Fall');
    }
  } else if (player.state === 'Heal') {
    player.vx = 0;
    if (!player.healApplied && player.stateTicks >= balance.player.healApplyTick) {
      player.healApplied = true;
      if (player.healCharges > 0 && player.hp < player.maxHp) {
        player.healCharges -= 1;
        const prevHp = player.hp;
        player.hp = Math.min(player.maxHp, player.hp + balance.player.healAmount);
        callbacks.onHealApplied(player.hp - prevHp, player.hp, player.healCharges);
      }
    }
    if (player.stateTicks >= balance.player.healTotalTicks) {
      setState(player, player.grounded ? 'Idle' : 'Fall');
    }
  } else {
    // Free / cancellable states: Idle, Run, Jump, Fall, Land, Block
    if (player.state === 'Land' && player.stateTicks >= balance.player.landTicks) {
      setState(player, moveDir !== 0 ? 'Run' : 'Idle');
    }

    if (moveDir !== 0 && player.state !== 'Block') {
      player.facing = moveDir;
    }

    // Priority transitions from free states
    let transitioned = false;

    // 1. Shadow Dash (AbilityAction)
    if (
      input.abilityPressed &&
      player.abilities.includes('shadow_dash') &&
      player.shadowDashCooldownTicks <= 0 &&
      (player.grounded || !player.airDashUsed)
    ) {
      if (
        consumeStamina(
          player,
          balance.combat.shadowDash.stamina,
          'shadow_dash',
          balance,
          callbacks,
        )
      ) {
        if (moveDir !== 0) {
          player.facing = moveDir;
        }
        if (!player.grounded) {
          player.airDashUsed = true;
        }
        player.shadowDashCooldownTicks =
          balance.combat.shadowDash.duration + balance.combat.shadowDash.cooldown;
        player.vy = 0;
        player.vx = player.facing * balance.combat.shadowDash.speed;
        setState(player, 'AbilityAction');
        callbacks.onShadowDashUsed();
        transitioned = true;
      }
    }

    // 2. Dodge (grounded)
    if (
      !transitioned &&
      input.dodgePressed &&
      (player.grounded || player.coyoteTicks > 0) &&
      player.dodgeCooldownTicks <= 0
    ) {
      if (consumeStamina(player, balance.combat.dodge.stamina, 'dodge', balance, callbacks)) {
        if (moveDir !== 0) {
          player.facing = moveDir;
        }
        player.vx = player.facing * balance.combat.dodge.speed;
        setState(player, 'Dodge');
        transitioned = true;
      }
    }

    // 3. Heal (grounded)
    if (
      !transitioned &&
      input.healPressed &&
      player.grounded &&
      player.healCharges > 0 &&
      player.hp < player.maxHp
    ) {
      player.vx = 0;
      setState(player, 'Heal');
      transitioned = true;
    }

    // 4. Heavy Attack
    if (!transitioned && input.heavyAttackPressed) {
      if (
        consumeStamina(
          player,
          balance.combat.heavyAttack.stamina,
          'heavy_attack',
          balance,
          callbacks,
        )
      ) {
        if (moveDir !== 0) player.facing = moveDir;
        if (player.grounded) player.vx = 0;
        setState(player, 'HeavyAttack');
        transitioned = true;
      }
    }

    // 5. Light Attack
    if (!transitioned && input.lightAttackPressed) {
      if (
        consumeStamina(
          player,
          balance.combat.lightAttack.stamina,
          'light_attack',
          balance,
          callbacks,
        )
      ) {
        if (moveDir !== 0) player.facing = moveDir;
        if (player.grounded) player.vx = 0;
        setState(player, 'LightAttack');
        transitioned = true;
      }
    }

    // 6. Block (grounded only)
    if (!transitioned && input.blockHeld && player.grounded && player.stamina > 0) {
      player.vx = 0;
      if (player.state !== 'Block') {
        setState(player, 'Block');
      }
      player.parryTicks += 1;
      transitioned = true;
    } else if (!transitioned && player.state === 'Block') {
      setState(player, 'Idle');
    }

    // 7. Jump / Ashen Leap (double jump) & Movement
    if (!transitioned) {
      const canGroundJump = player.grounded || player.coyoteTicks > 0;
      if (player.jumpBufferTicks > 0 && canGroundJump) {
        player.vy = balance.physics.jumpVelocity;
        player.grounded = false;
        player.coyoteTicks = 0;
        player.jumpBufferTicks = 0;
        setState(player, 'Jump');
      } else if (
        input.jumpPressed &&
        !canGroundJump &&
        player.abilities.includes('ashen_leap') &&
        !player.airJumpUsed
      ) {
        player.vy = balance.physics.doubleJumpVelocity;
        player.airJumpUsed = true;
        player.jumpBufferTicks = 0;
        setState(player, 'Jump');
        callbacks.onDoubleJumpUsed();
      }

      // Variable jump cut on releasing jump early
      if (!input.jumpHeld && player.vy < -180 && player.state === 'Jump') {
        player.vy *= 0.65;
      }

      // Horizontal run steering
      player.vx = moveDir * balance.physics.runSpeed;

      if (player.grounded) {
        if (player.state !== 'Land') {
          if (moveDir !== 0) {
            if (player.state !== 'Run') setState(player, 'Run');
          } else if (player.state !== 'Idle') {
            setState(player, 'Idle');
          }
        }
      } else {
        if (player.vy < 0) {
          if (player.state !== 'Jump') setState(player, 'Jump');
        } else {
          if (player.state !== 'Fall') setState(player, 'Fall');
        }
      }
    }
  }

  // Stamina regeneration
  if (
    player.staminaRegenDelayTicks === 0 &&
    player.state !== 'LightAttack' &&
    player.state !== 'HeavyAttack' &&
    player.state !== 'Dodge' &&
    player.state !== 'AbilityAction' &&
    player.state !== 'Hit'
  ) {
    const rate =
      player.state === 'Block'
        ? balance.player.staminaBlockRegenPerSec
        : balance.player.staminaRegenPerSec;
    player.stamina = Math.min(player.maxStamina, player.stamina + rate * FIXED_DT);
  }

  // Physics step
  const wasGrounded = player.grounded;
  const fallSpeedBeforeLand = player.vy;
  const dropThroughOneWay = player.dropThroughTicks > 0;

  const phys = stepBodyPhysics(player, room, {
    gravity: balance.physics.gravity,
    maxFallSpeed: balance.physics.maxFallSpeed,
    dt: FIXED_DT,
    ignoreGravity: player.state === 'AbilityAction',
    ignoreShadowGates: player.state === 'AbilityAction',
    dropThroughOneWay,
  });

  player.grounded = phys.grounded;
  if (player.grounded) {
    player.coyoteTicks = balance.physics.coyoteTicks;
    player.airJumpUsed = false;
    player.airDashUsed = false;

    if (!wasGrounded) {
      callbacks.onLanded();
      if (
        (player.state === 'Jump' || player.state === 'Fall') &&
        fallSpeedBeforeLand > 140
      ) {
        setState(player, 'Land');
      } else if (player.state === 'Jump' || player.state === 'Fall') {
        setState(player, moveDir !== 0 ? 'Run' : 'Idle');
      }
    }
  } else if (player.coyoteTicks > 0) {
    player.coyoteTicks -= 1;
  }
}
