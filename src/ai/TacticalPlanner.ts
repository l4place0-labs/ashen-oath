import type { SeededRng } from '../core/rng/SeededRng.js';
import type { BossRuntimeState, EnemyRuntimeState, ProjectileState } from '../core/types/entities.js';
import type { GameEvent } from '../core/types/events.js';
import type { AiObservation } from '../core/types/snapshot.js';
import { BossMcts, type BossMctsAction } from './BossMcts.js';
import type { PolicyConfig } from './policies.js';
import type { IntraRoomWaypoint, StrategicGoal } from './StrategicPlanner.js';
import { StrategicPlanner } from './StrategicPlanner.js';

export type TacticalIntent =
  | { kind: 'heal' }
  | { kind: 'light_attack'; facing: 1 | -1 }
  | { kind: 'heavy_attack'; facing: 1 | -1 }
  | { kind: 'dodge'; dir: 1 | -1 }
  | { kind: 'shadow_dash'; dir: 1 | -1 }
  | { kind: 'block'; facing: 1 | -1 }
  | { kind: 'jump_evade'; dir: 1 | -1 | 0 }
  | { kind: 'interact' }
  | { kind: 'move'; dir: 1 | -1 | 0 }
  | { kind: 'navigate'; waypoint: IntraRoomWaypoint };

function clampWeight(v: number): number {
  return Math.max(0.65, Math.min(1.45, v));
}

export class PolicyExperience {
  damageTakenCount = 0;
  deathsCount = 0;
  whiffedAttacks = 0;
  landedHits = 0;
  parriesLanded = 0;
  staminaDepletions = 0;
  guardBreaks = 0;
  healsUsed = 0;

  aggroWeight = 1.0;
  dodgeWeight = 1.0;
  parryWeight = 1.0;
  healUrgencyWeight = 1.0;
  cautionWeight = 1.0;

  recordEvents(events: readonly GameEvent[]): void {
    for (const ev of events) {
      if (ev.type === 'PLAYER_DAMAGED') {
        if (ev.payload.blocked && ev.payload.amount === 0) {
          // Parry!
          this.parriesLanded += 1;
          this.parryWeight = clampWeight(this.parryWeight + 0.06);
          this.cautionWeight = clampWeight(this.cautionWeight - 0.01);
        } else if (ev.payload.amount > 0) {
          this.damageTakenCount += 1;
          this.cautionWeight = clampWeight(this.cautionWeight + 0.05);
          this.dodgeWeight = clampWeight(this.dodgeWeight + 0.04);
          this.aggroWeight = clampWeight(this.aggroWeight - 0.03);
          if (ev.payload.hpAfter < 50) {
            this.healUrgencyWeight = clampWeight(this.healUrgencyWeight + 0.05);
          }
        }
      } else if (ev.type === 'PLAYER_DIED') {
        this.deathsCount += 1;
        this.cautionWeight = clampWeight(this.cautionWeight + 0.08);
        this.healUrgencyWeight = clampWeight(this.healUrgencyWeight + 0.08);
        this.dodgeWeight = clampWeight(this.dodgeWeight + 0.05);
        this.aggroWeight = clampWeight(this.aggroWeight - 0.04);
      } else if (ev.type === 'STAMINA_DEPLETED') {
        this.staminaDepletions += 1;
        this.aggroWeight = clampWeight(this.aggroWeight - 0.04);
        this.cautionWeight = clampWeight(this.cautionWeight + 0.04);
      } else if (ev.type === 'GUARD_BROKEN') {
        this.guardBreaks += 1;
        this.parryWeight = clampWeight(this.parryWeight - 0.05);
        this.dodgeWeight = clampWeight(this.dodgeWeight + 0.06);
      } else if (ev.type === 'PLAYER_HEALED') {
        this.healsUsed += 1;
      } else if (ev.type === 'ENEMY_DEFEATED' || ev.type === 'BOSS_DEFEATED') {
        this.aggroWeight = clampWeight(this.aggroWeight + 0.03);
      }
    }
  }

  recordAttackOutcome(landed: boolean): void {
    if (landed) {
      this.landedHits += 1;
      this.aggroWeight = clampWeight(this.aggroWeight + 0.02);
    } else {
      this.whiffedAttacks += 1;
      this.aggroWeight = clampWeight(this.aggroWeight - 0.035);
      this.cautionWeight = clampWeight(this.cautionWeight + 0.02);
    }
  }

  getWeightsSnapshot(): {
    aggroWeight: number;
    dodgeWeight: number;
    parryWeight: number;
    healUrgencyWeight: number;
    cautionWeight: number;
    damageTakenCount: number;
    whiffedAttacks: number;
    landedHits: number;
    parriesLanded: number;
  } {
    return {
      aggroWeight: Number(this.aggroWeight.toFixed(4)),
      dodgeWeight: Number(this.dodgeWeight.toFixed(4)),
      parryWeight: Number(this.parryWeight.toFixed(4)),
      healUrgencyWeight: Number(this.healUrgencyWeight.toFixed(4)),
      cautionWeight: Number(this.cautionWeight.toFixed(4)),
      damageTakenCount: this.damageTakenCount,
      whiffedAttacks: this.whiffedAttacks,
      landedHits: this.landedHits,
      parriesLanded: this.parriesLanded,
    };
  }
}

export class TacticalPlanner {
  private readonly bossMcts = new BossMcts();
  private lastBossState = '';
  private lastMistakeState = '';
  private windowMistakeTriggered = false;
  private cachedMctsAction: BossMctsAction = 'approach';
  public mctsInvocations = 0;

  reset(): void {
    this.lastBossState = '';
    this.lastMistakeState = '';
    this.windowMistakeTriggered = false;
    this.cachedMctsAction = 'approach';
    this.mctsInvocations = 0;
  }

  decide(
    liveObs: AiObservation,
    delayedObs: AiObservation,
    goal: StrategicGoal,
    strategic: StrategicPlanner,
    policy: PolicyConfig,
    experience: PolicyExperience,
    rng: SeededRng,
  ): TacticalIntent {
    const self = liveObs.self;
    const entityObs = policy.reactionDelayMax > 0 ? delayedObs : liveObs;
    const px = self.x + self.w * 0.5;
    const py = self.y + self.h;
    const hpRatio = self.hp / Math.max(1, self.maxHp);

    // 1. Top Behavior Tree Selector: Boss Combat
    if (goal.kind === 'defeat_boss' && entityObs.visibleEntities.boss) {
      return this.decideBossCombat(
        liveObs,
        entityObs,
        entityObs.visibleEntities.boss,
        policy,
        experience,
        rng,
      );
    }

    // 2. Urgent Projectile Evasion during traversal/enemy combat
    const projThreat = this.findIncomingProjectileThreat(px, self.y, self.h, entityObs.visibleEntities.projectiles);
    if (projThreat) {
      const projCenterX = projThreat.x + projThreat.w * 0.5;
      const dirToProj: 1 | -1 = projCenterX >= px ? 1 : -1;
      if (projThreat.kind === 'arrow') {
        if (self.grounded && self.dodgeCooldownTicks === 0 && self.stamina >= 20) {
          return { kind: 'dodge', dir: dirToProj };
        }
        if (self.grounded) {
          return { kind: 'jump_evade', dir: dirToProj };
        }
      }
    }

    // 3. Behavior Tree: Survive / Heal outside boss fight when safe
    const nearestThreat = this.findNearestEnemy(px, py, entityObs.visibleEntities.enemies);
    const nearestDist = nearestThreat
      ? Math.abs(nearestThreat.x + nearestThreat.w * 0.5 - px)
      : Infinity;

    const effectiveHealThresh = Math.min(
      0.72,
      policy.healThreshold * (0.85 + 0.15 * experience.healUrgencyWeight),
    );
    if (
      self.grounded &&
      self.healCharges > 0 &&
      hpRatio <= effectiveHealThresh &&
      (!nearestThreat || nearestDist > 210 || nearestThreat.aiState === 'recover' || nearestThreat.aiState === 'stagger')
    ) {
      return { kind: 'heal' };
    }

    // 4. Behavior Tree: Normal Enemy Combat
    if (nearestThreat) {
      const enemyCenterX = nearestThreat.x + nearestThreat.w * 0.5;
      const enemyBottom = nearestThreat.y + nearestThreat.h;
      const absDx = Math.abs(enemyCenterX - px);
      const absDy = Math.abs(enemyBottom - py);
      const dirToEnemy: 1 | -1 = enemyCenterX >= px ? 1 : -1;

      const shouldEngage =
        !policy.skipOptionalEnemies
          ? absDx <= 230 && absDy <= 62
          : absDx <= 72 && absDy <= 50 && nearestThreat.aiState !== 'patrol';

      if (shouldEngage) {
        return this.decideEnemyCombat(
          liveObs,
          nearestThreat,
          absDx,
          dirToEnemy,
          policy,
          experience,
          rng,
        );
      }
    }

    // 5. Behavior Tree: Interact with Shrine / Checkpoint / Lever / Relic / Lore / NPC
    if (goal.kind === 'interact') {
      const dx = Math.abs(px - goal.x);
      const dy = Math.abs(py - goal.y);
      if (dx <= 40 && dy <= 48 && self.grounded) {
        return { kind: 'interact' };
      }
      const waypoint = strategic.computeIntraRoomWaypoint(liveObs, goal.x, goal.y);
      return { kind: 'navigate', waypoint };
    }

    // 6. Behavior Tree: Navigate to Strategic Exit
    if (goal.kind === 'exit') {
      const exitCenterX = goal.exit.x + goal.exit.w * 0.5;
      const exitBottomY = goal.exit.y + goal.exit.h;
      const waypoint = strategic.computeIntraRoomWaypoint(liveObs, exitCenterX, exitBottomY, {
        isHiddenPassageDrop: Boolean(goal.exit.hiddenPassage),
      });
      if (
        policy.skipOptionalEnemies &&
        waypoint.kind === 'walk' &&
        Math.abs(waypoint.x - px) >= 96 &&
        liveObs.currentRoom.hazardPits.length === 0 &&
        self.grounded &&
        self.abilities.includes('shadow_dash') &&
        self.shadowDashCooldownTicks === 0 &&
        self.stamina >= 32
      ) {
        const dashDir: 1 | -1 = waypoint.x >= px ? 1 : -1;
        return { kind: 'shadow_dash', dir: dashDir };
      }
      return { kind: 'navigate', waypoint };
    }

    return { kind: 'move', dir: 0 };
  }

  private decideEnemyCombat(
    obs: AiObservation,
    enemy: EnemyRuntimeState,
    absDx: number,
    dirToEnemy: 1 | -1,
    policy: PolicyConfig,
    experience: PolicyExperience,
    rng: SeededRng,
  ): TacticalIntent {
    const self = obs.self;

    // React to enemy telegraph/attack
    const isMeleeEnemy = enemy.type !== 'cursed_archer';
    if (
      isMeleeEnemy &&
      (enemy.aiState === 'telegraph' || enemy.aiState === 'attack') &&
      absDx <= 92
    ) {
      const idealReactTick = enemy.type === 'grave_hound' ? 8 : 10;
      const reactTick = idealReactTick + policy.dodgeTimingOffset;
      const inReactionWindow =
        enemy.aiState === 'attack' || enemy.stateTicks >= reactTick;

      if (inReactionWindow) {
        // Novice mistake: occasionally swings greedily instead of defending
        if (policy.mistakeRate > 0 && rng.next() < policy.mistakeRate * 0.7) {
          if (self.stamina >= 14 && absDx <= 62) {
            return { kind: 'light_attack', facing: dirToEnemy };
          }
        }

        // Utility scoring: Block/Parry vs Dodge
        const blockScore =
          policy.blockPreference * experience.parryWeight * (self.stamina >= 18 && self.grounded ? 1.0 : 0);
        const dodgeScore =
          policy.dodgePreference * experience.dodgeWeight * (self.dodgeCooldownTicks === 0 && self.stamina >= 20 && self.grounded ? 1.0 : 0);

        if (blockScore > dodgeScore && blockScore > 0.35 && enemy.stateTicks >= 11) {
          return { kind: 'block', facing: dirToEnemy };
        }
        if (dodgeScore > 0) {
          // Dodge through enemy (toward them) or away if cornered
          const dodgeDir: 1 | -1 =
            absDx < 70 && self.x > 80 && self.x < obs.currentRoom.width - 80
              ? dirToEnemy
              : (dirToEnemy === 1 ? -1 : 1);
          return { kind: 'dodge', dir: dodgeDir };
        }
      }
    }

    // Attack window: stagger, recover, patrol, or early chase
    const safeAttackRange = 64;
    if (absDx <= safeAttackRange) {
      if (self.stamina < policy.minStaminaReserve + 14) {
        // Recover stamina safely at spacing
        return { kind: 'move', dir: absDx < 45 ? (dirToEnemy === 1 ? -1 : 1) : 0 };
      }

      const useHeavy =
        self.stamina >= 28 + policy.minStaminaReserve &&
        (enemy.aiState === 'recover' || enemy.aiState === 'stagger' || enemy.type === 'cathedral_knight') &&
        rng.next() < policy.preferHeavyRatio;

      if (useHeavy && self.stamina >= 28) {
        return { kind: 'heavy_attack', facing: dirToEnemy };
      }
      if (self.stamina >= 14) {
        return { kind: 'light_attack', facing: dirToEnemy };
      }
    }

    // Close the gap
    return { kind: 'move', dir: dirToEnemy };
  }

  private decideBossCombat(
    liveObs: AiObservation,
    entityObs: AiObservation,
    boss: BossRuntimeState,
    policy: PolicyConfig,
    experience: PolicyExperience,
    rng: SeededRng,
  ): TacticalIntent {
    const self = liveObs.self;
    const px = self.x + self.w * 0.5;
    const bx = boss.x + boss.w * 0.5;
    const dx = bx - px;
    const absDx = Math.abs(dx);
    const dirToBoss: 1 | -1 = dx >= 0 ? 1 : -1;
    const hpRatio = self.hp / Math.max(1, self.maxHp);
    const learnedHealBonus =
      policy.reactionDelayMax > 0
        ? Math.min(0.22, experience.deathsCount * 0.035 + Math.max(0, experience.cautionWeight - 1) * 0.18)
        : 0;
    const effectiveBossHealThresh = Math.min(
      0.74,
      policy.bossHealThreshold * (0.85 + 0.25 * experience.healUrgencyWeight) + learnedHealBonus,
    );
    const effectiveMistakeRate =
      policy.mistakeRate *
      Math.max(0.20, 1 - experience.deathsCount * 0.12 - experience.damageTakenCount * 0.006);
    const learnedTimingOffset =
      policy.dodgeTimingOffset < 0
        ? Math.min(-9, Math.round(policy.dodgeTimingOffset + experience.deathsCount * 0.7))
        : policy.dodgeTimingOffset;
    const waveDetectRange = policy.reactionDelayMax > 0 ? 160 : 95;
    const orbDetectRange = policy.reactionDelayMax > 0 ? 145 : 85;
    const spearDelayWindow = policy.reactionDelayMax > 0 ? 30 : 20;

    // 1. Immediate projectile reflex (ground waves / falling ember spears / blood orbs)
    for (const proj of entityObs.visibleEntities.projectiles) {
      const projCenterX = proj.x + proj.w * 0.5;
      const dist = Math.abs(projCenterX - px);
      if (proj.kind === 'ember_spear' && dist <= 40 && proj.delayTicks <= spearDelayWindow) {
        const roomMid = liveObs.currentRoom.width * 0.5;
        const evadeDir: 1 | -1 = px < roomMid ? 1 : -1;
        if (self.grounded && self.dodgeCooldownTicks === 0 && self.stamina >= 20) {
          return { kind: 'dodge', dir: evadeDir };
        }
        return { kind: 'move', dir: evadeDir };
      }
      if ((proj.kind === 'cinder_wave' || proj.kind === 'shockwave') && dist <= waveDetectRange) {
        const approaching = (proj.vx > 0 && projCenterX < px) || (proj.vx < 0 && projCenterX > px);
        if (approaching) {
          if (self.grounded) {
            return { kind: 'jump_evade', dir: dirToBoss };
          }
          if (self.abilities.includes('shadow_dash') && self.shadowDashCooldownTicks === 0 && self.stamina >= 18) {
            return { kind: 'shadow_dash', dir: dirToBoss };
          }
        }
      }
      if (proj.kind === 'blood_orb' && dist <= orbDetectRange && proj.y + proj.h >= self.y && proj.y <= self.y + self.h) {
        const approaching = (proj.vx > 0 && projCenterX < px) || (proj.vx < 0 && projCenterX > px);
        if (approaching) {
          if (self.grounded && self.dodgeCooldownTicks === 0 && self.stamina >= 20) {
            return { kind: 'dodge', dir: dirToBoss };
          }
          if (self.grounded) {
            return { kind: 'jump_evade', dir: dirToBoss };
          }
        }
      }
    }

    // 2. Boss Phase Transition -> Heal if below threshold or regain spacing & stamina
    if (boss.aiState === 'phase_transition') {
      if (self.grounded && self.healCharges > 0 && hpRatio <= effectiveBossHealThresh + 0.15) {
        return { kind: 'heal' };
      }
      if (absDx < 150) {
        return { kind: 'move', dir: dirToBoss === 1 ? -1 : 1 };
      }
      return { kind: 'move', dir: 0 };
    }

    // 3. Novice human-like mistakes during boss fights (rolled ONCE per boss pattern window, not every tick!)
    const mistakeSig = `${boss.aiState}:${boss.pattern}:${boss.comboStep}`;
    if (mistakeSig !== this.lastMistakeState) {
      this.lastMistakeState = mistakeSig;
      this.windowMistakeTriggered =
        effectiveMistakeRate > 0 && rng.next() < effectiveMistakeRate;
    }
    if (this.windowMistakeTriggered && boss.aiState === 'telegraph' && absDx <= 86 && self.stamina >= 14) {
      // Greedy extra swing into boss telegraph
      return { kind: 'light_attack', facing: dirToBoss };
    }

    // 4. Invoke lightweight BossMcts ONLY once per boss telegraph/recovery/stagger decision window
    const stateSig = `${boss.aiState}:${boss.pattern}:${boss.comboStep}`;
    const isDecisionTick =
      (boss.aiState === 'telegraph' && boss.stateTicks === 12) ||
      (boss.aiState === 'recover' && boss.stateTicks === 1) ||
      (boss.aiState === 'stagger' && boss.stateTicks === 1);

    if (
      (isDecisionTick || stateSig !== this.lastBossState) &&
      (boss.aiState === 'telegraph' || boss.aiState === 'recover' || boss.aiState === 'stagger')
    ) {
      this.mctsInvocations += 1;
      this.lastBossState = stateSig;
      this.cachedMctsAction = this.bossMcts.chooseAction(
        entityObs,
        boss,
        policy,
        rng,
        experience,
      );
    }

    // 5. Execute timely response for telegraphs & attacks
    if (boss.aiState === 'telegraph' || boss.aiState === 'attack') {
      const isMultiCombo =
        boss.pattern === 'combo_cleave' || boss.pattern === 'twin_oath_combo';
      const threatRange =
        boss.pattern === 'cinder_nova'
          ? 116
          : boss.pattern === 'sanctified_lunge' || boss.pattern === 'ash_step_thrust'
            ? 240
            : boss.pattern === 'plunge_shockwave'
              ? 220
              : isMultiCombo && boss.aiState === 'attack'
                ? 150
                : 108;

      // Ranged patterns: punish up close during early telegraph or reposition, dodge projectiles when spawned
      if (boss.pattern === 'blood_orb_volley' || boss.pattern === 'cinder_wave') {
        if (policy.reactionDelayMax > 0 && boss.aiState === 'telegraph') {
          if (boss.pattern === 'cinder_wave' && self.grounded && boss.stateTicks >= 5) {
            return { kind: 'jump_evade', dir: dirToBoss };
          }
          if (boss.pattern === 'blood_orb_volley' && self.grounded && self.dodgeCooldownTicks === 0 && self.stamina >= 20 && boss.stateTicks >= 6) {
            return { kind: 'dodge', dir: dirToBoss };
          }
        }
        if (boss.aiState === 'telegraph' && boss.stateTicks <= 6 && absDx <= 76 && self.stamina >= 26) {
          return { kind: 'light_attack', facing: dirToBoss };
        }
        if (absDx > 72) {
          return { kind: 'move', dir: dirToBoss };
        }
        return { kind: 'move', dir: 0 };
      }

      if (boss.pattern === 'ember_rain') {
        if (boss.aiState === 'telegraph' && boss.stateTicks <= 8 && absDx <= 74 && self.stamina >= 34) {
          return { kind: 'light_attack', facing: dirToBoss };
        }
        const roomMid = liveObs.currentRoom.width * 0.5;
        const sidestep: 1 | -1 = px < roomMid ? 1 : -1;
        return { kind: 'move', dir: sidestep };
      }

      if (boss.pattern === 'plunge_shockwave') {
        const away: 1 | -1 = dirToBoss === 1 ? -1 : 1;
        if (policy.reactionDelayMax > 0 && boss.aiState === 'attack' && self.grounded) {
          return { kind: 'jump_evade', dir: away };
        }
        if (boss.aiState === 'telegraph' && boss.stateTicks >= 16 && absDx < 150) {
          if (self.grounded && self.dodgeCooldownTicks === 0 && self.stamina >= 20) {
            return { kind: 'dodge', dir: away };
          }
        }
        if (absDx < 130) {
          return { kind: 'move', dir: away };
        }
        return { kind: 'move', dir: 0 };
      }

      // Lunge / thrust: jump in place when close on early telegraph, or dash/dodge past
      if (boss.pattern === 'sanctified_lunge' || boss.pattern === 'ash_step_thrust') {
        const jumpTick = boss.pattern === 'ash_step_thrust' ? 7 : 9;
        const reactTick = Math.max(1, jumpTick + learnedTimingOffset);
        if ((boss.aiState === 'attack' || boss.stateTicks >= reactTick) && absDx <= threatRange) {
          if (!self.grounded) {
            return { kind: 'move', dir: absDx > 36 ? dirToBoss : 0 };
          }
          if (
            boss.aiState === 'telegraph' &&
            boss.stateTicks <= (policy.reactionDelayMax > 0 ? reactTick + 2 : reactTick + 3)
          ) {
            // Jump in place if close so boss dashes beneath us and stays within immediate punish range
            return { kind: 'jump_evade', dir: absDx <= 110 ? 0 : dirToBoss };
          }
          if (
            self.abilities.includes('shadow_dash') &&
            self.shadowDashCooldownTicks === 0 &&
            self.stamina >= 18
          ) {
            return { kind: 'shadow_dash', dir: dirToBoss };
          }
          if (self.dodgeCooldownTicks === 0 && self.stamina >= 20) {
            const away: 1 | -1 = dirToBoss === 1 ? -1 : 1;
            return { kind: 'dodge', dir: absDx <= 110 ? dirToBoss : away };
          }
        }
        if (boss.aiState === 'telegraph' && absDx < 90 && boss.stateTicks < reactTick) {
          return { kind: 'move', dir: dirToBoss === 1 ? -1 : 1 };
        }
      }

      // Melee cleave / combo / nova telegraphs
      // Works cleanly across both 1.0x and 0.85x (boss_fast_telegraph) telegraph scales
      const baseMeleeReact =
        boss.pattern === 'royal_greatsword_arc' || boss.pattern === 'cinder_nova'
          ? 16
          : boss.pattern === 'crimson_cleave' || boss.pattern === 'twin_oath_combo'
            ? 15
            : 14;
      const meleeReactAt = Math.max(1, baseMeleeReact + learnedTimingOffset);

      const readyToDefend =
        isMultiCombo && boss.aiState === 'attack' && boss.comboStep >= 1
          ? policy.reactionDelayMax === 0 && absDx <= 105 && boss.stateTicks <= 4
          : boss.aiState === 'attack' || boss.stateTicks >= meleeReactAt;

      if (readyToDefend && absDx <= threatRange) {
        if (boss.pattern === 'cinder_nova') {
          const away: 1 | -1 = dirToBoss === 1 ? -1 : 1;
          if (self.grounded && self.dodgeCooldownTicks === 0 && self.stamina >= 20) {
            return { kind: 'dodge', dir: away };
          }
          return { kind: 'move', dir: away };
        }

        // Parry attempt on melee telegraphs (parryWindowTicks = 9; starting at tick >= 17 catches 22..24 tick telegraphs cleanly!)
        if (
          this.cachedMctsAction === 'block_parry' &&
          policy.blockPreference >= 0.4 &&
          self.grounded &&
          self.stamina >= 18 &&
          boss.aiState === 'telegraph' &&
          boss.stateTicks >= 17
        ) {
          return { kind: 'block', facing: dirToBoss };
        }

        if (self.grounded && self.dodgeCooldownTicks === 0 && self.stamina >= 20) {
          const canDodgeThrough =
            !isMultiCombo &&
            ((dirToBoss === 1 && boss.x + boss.w < boss.arenaMaxX - 64) ||
              (dirToBoss === -1 && boss.x > boss.arenaMinX + 64));
          const dodgeDir: 1 | -1 =
            isMultiCombo || !canDodgeThrough
              ? (dirToBoss === 1 ? -1 : 1)
              : dirToBoss;
          return { kind: 'dodge', dir: dodgeDir };
        }

        if (
          self.abilities.includes('shadow_dash') &&
          self.shadowDashCooldownTicks === 0 &&
          self.stamina >= 18
        ) {
          return { kind: 'shadow_dash', dir: dirToBoss };
        }
      }

      // Safe heal window if far outside threat range
      if (
        self.grounded &&
        self.healCharges > 0 &&
        hpRatio <= effectiveBossHealThresh &&
        absDx > threatRange + 70
      ) {
        return { kind: 'heal' };
      }

      if (absDx <= threatRange && boss.aiState === 'telegraph') {
        const blockTick = policy.reactionDelayMax > 0 ? 6 : 16;
        if (
          policy.blockPreference >= 0.25 &&
          self.grounded &&
          self.stamina >= 8 &&
          boss.stateTicks >= blockTick &&
          boss.pattern !== 'cinder_nova'
        ) {
          return { kind: 'block', facing: dirToBoss };
        }
        return { kind: 'move', dir: 0 };
      }
      if (isMultiCombo && boss.aiState === 'attack' && absDx <= 155) {
        return { kind: 'move', dir: dirToBoss === 1 ? -1 : 1 };
      }
      if (absDx > threatRange + 40 && boss.aiState === 'telegraph') {
        return { kind: 'move', dir: dirToBoss };
      }
    }

    // 6. Boss Recover / Stagger -> Punish aggressively or Heal!
    if (boss.aiState === 'recover' || boss.aiState === 'stagger') {
      if (
        self.grounded &&
        self.healCharges > 0 &&
        hpRatio <= effectiveBossHealThresh &&
        (boss.aiState === 'stagger' || absDx >= 88 || boss.stateTicks <= 6)
      ) {
        return { kind: 'heal' };
      }

      if (absDx <= 76) {
        // Retain enough stamina so regen covers upcoming dodge before next telegraph finishes
        const tightStamina = self.maxStamina < 95;
        const reserveAfterAttack =
          policy.minStaminaReserve > 0
            ? boss.stateTicks <= 16
              ? (tightStamina
                  ? 14
                  : policy.skipOptionalEnemies
                    ? 9
                    : policy.reactionDelayMax > 0
                      ? 16
                      : 9)
              : Math.max(14, policy.minStaminaReserve)
            : 0;

        const mctsHeavy = this.cachedMctsAction === 'heavy_attack';
        const heavyWindowOk =
          policy.reactionDelayMax > 0
            ? boss.aiState === 'stagger'
              ? boss.stateTicks <= 14
              : boss.stateTicks <= 6
            : boss.aiState === 'stagger'
              ? boss.stateTicks <= 26
              : boss.stateTicks <= 10;
        if (
          (mctsHeavy || rng.next() < policy.preferHeavyRatio) &&
          self.stamina >= 28 + reserveAfterAttack &&
          heavyWindowOk
        ) {
          return { kind: 'heavy_attack', facing: dirToBoss };
        }
        const maxRecoverSwingTick = policy.reactionDelayMax > 0 ? 17 : 26;
        if (
          self.stamina >= 14 + reserveAfterAttack &&
          (boss.aiState === 'stagger' || boss.stateTicks <= maxRecoverSwingTick)
        ) {
          return { kind: 'light_attack', facing: dirToBoss };
        }
        return { kind: 'move', dir: 0 };
      }
      if (
        absDx >= 95 &&
        absDx <= 175 &&
        boss.stateTicks <= 12 &&
        self.abilities.includes('shadow_dash') &&
        self.shadowDashCooldownTicks === 0 &&
        self.stamina >= 38
      ) {
        return { kind: 'shadow_dash', dir: dirToBoss };
      }
      return { kind: 'move', dir: dirToBoss };
    }

    // 7. Boss Approach -> Heal if safe & far, or close to melee range
    if (
      self.grounded &&
      self.healCharges > 0 &&
      hpRatio <= effectiveBossHealThresh &&
      absDx >= 180
    ) {
      return { kind: 'heal' };
    }

    if (absDx > 66) {
      return { kind: 'move', dir: dirToBoss };
    }

    return { kind: 'move', dir: 0 };
  }

  private findIncomingProjectileThreat(
    px: number,
    py: number,
    ph: number,
    projectiles: readonly ProjectileState[],
  ): ProjectileState | null {
    for (const p of projectiles) {
      if (p.delayTicks > 0) continue;
      if (p.y + p.h < py - 10 || p.y > py + ph + 10) continue;
      const pcx = p.x + p.w * 0.5;
      const dist = Math.abs(pcx - px);
      const approaching = (p.vx > 0 && pcx < px) || (p.vx < 0 && pcx > px);
      if (approaching && dist <= 115) {
        return p;
      }
    }
    return null;
  }

  private findNearestEnemy(
    px: number,
    py: number,
    enemies: readonly EnemyRuntimeState[],
  ): EnemyRuntimeState | null {
    let best: EnemyRuntimeState | null = null;
    let bestDist = Infinity;
    for (const e of enemies) {
      if (e.aiState === 'dead') continue;
      const ecx = e.x + e.w * 0.5;
      const eby = e.y + e.h;
      const dy = Math.abs(eby - py);
      if (dy > 90) continue;
      const d = Math.abs(ecx - px) + dy * 1.5;
      if (d < bestDist) {
        bestDist = d;
        best = e;
      }
    }
    return best;
  }
}
