import type { SeededRng } from '../core/rng/SeededRng.js';
import type { BossRuntimeState, ProjectileState } from '../core/types/entities.js';
import type { AiObservation } from '../core/types/snapshot.js';
import type { PolicyConfig } from './policies.js';

export type BossMctsAction =
  | 'approach'
  | 'retreat'
  | 'light_attack'
  | 'heavy_attack'
  | 'dodge_through'
  | 'dodge_away'
  | 'block_parry'
  | 'jump_evade'
  | 'heal';

interface SimState {
  playerX: number;
  playerHp: number;
  playerMaxHp: number;
  playerStamina: number;
  healCharges: number;
  dodgeCd: number;
  dashCd: number;
  hasDash: boolean;
  bossX: number;
  bossHp: number;
  bossMaxHp: number;
  bossState: BossRuntimeState['aiState'];
  bossPattern: BossRuntimeState['pattern'];
  bossPhase: 1 | 2;
  arenaMinX: number;
  arenaMaxX: number;
  incomingGroundWave: boolean;
  incomingRain: boolean;
  incomingOrb: boolean;
}

interface MctsNode {
  action: BossMctsAction | null;
  parent: MctsNode | null;
  children: MctsNode[];
  untriedActions: BossMctsAction[];
  visits: number;
  totalValue: number;
}

const ALL_BOSS_ACTIONS: readonly BossMctsAction[] = [
  'approach',
  'retreat',
  'light_attack',
  'heavy_attack',
  'dodge_through',
  'dodge_away',
  'block_parry',
  'jump_evade',
  'heal',
];

export class BossMcts {
  static readonly MAX_DEPTH = 4;
  static readonly ROLLOUTS = 16;

  chooseAction(
    obs: AiObservation,
    boss: BossRuntimeState,
    policy: PolicyConfig,
    rng: SeededRng,
    experience: { aggroWeight: number; dodgeWeight: number; parryWeight: number; healUrgencyWeight: number },
  ): BossMctsAction {
    const initial = this.buildSimState(obs, boss);
    const root: MctsNode = {
      action: null,
      parent: null,
      children: [],
      untriedActions: this.getLegalActions(initial, policy),
      visits: 0,
      totalValue: 0,
    };

    for (let r = 0; r < BossMcts.ROLLOUTS; r += 1) {
      let node = root;
      const state: SimState = { ...initial };
      let depth = 0;
      let cumulativeReward = 0;

      // 1. Selection
      while (
        node.untriedActions.length === 0 &&
        node.children.length > 0 &&
        depth < BossMcts.MAX_DEPTH
      ) {
        node = this.selectUcb1(node);
        if (node.action) {
          cumulativeReward += this.stepSim(state, node.action, policy, experience, rng);
        }
        depth += 1;
      }

      // 2. Expansion
      if (node.untriedActions.length > 0 && depth < BossMcts.MAX_DEPTH) {
        const idx = rng.int(0, node.untriedActions.length - 1);
        const action = node.untriedActions.splice(idx, 1)[0]!;
        cumulativeReward += this.stepSim(state, action, policy, experience, rng);
        const child: MctsNode = {
          action,
          parent: node,
          children: [],
          untriedActions: this.getLegalActions(state, policy),
          visits: 0,
          totalValue: 0,
        };
        node.children.push(child);
        node = child;
        depth += 1;
      }

      // 3. Rollout
      while (depth < BossMcts.MAX_DEPTH && state.playerHp > 0 && state.bossHp > 0) {
        const legal = this.getLegalActions(state, policy);
        const action = rng.pick(legal);
        cumulativeReward += this.stepSim(state, action, policy, experience, rng);
        depth += 1;
      }

      // Terminal heuristic bonus
      const hpRatio = state.playerHp / state.playerMaxHp;
      const bossDamagePct = (initial.bossHp - state.bossHp) / state.bossMaxHp;
      const value = cumulativeReward + bossDamagePct * 120 + hpRatio * 45 - (state.playerHp <= 0 ? 150 : 0);

      // 4. Backpropagation
      let cur: MctsNode | null = node;
      while (cur) {
        cur.visits += 1;
        cur.totalValue += value;
        cur = cur.parent;
      }
    }

    if (root.children.length === 0) {
      return 'approach';
    }

    let best = root.children[0]!;
    let bestScore = -Infinity;
    for (const child of root.children) {
      const mean = child.visits > 0 ? child.totalValue / child.visits : -Infinity;
      if (mean > bestScore) {
        bestScore = mean;
        best = child;
      }
    }
    return best.action ?? 'approach';
  }

  private buildSimState(obs: AiObservation, boss: BossRuntimeState): SimState {
    const px = obs.self.x + obs.self.w * 0.5;
    const bx = boss.x + boss.w * 0.5;
    const projectiles: readonly ProjectileState[] = obs.visibleEntities.projectiles;

    let incomingGroundWave = false;
    let incomingRain = false;
    let incomingOrb = false;

    for (const p of projectiles) {
      const dist = Math.abs(p.x + p.w * 0.5 - px);
      if (p.kind === 'cinder_wave' || p.kind === 'shockwave') {
        if (dist < 190) incomingGroundWave = true;
      } else if (p.kind === 'ember_spear') {
        if (dist < 56) incomingRain = true;
      } else if (p.kind === 'blood_orb') {
        if (dist < 180) incomingOrb = true;
      }
    }

    return {
      playerX: px,
      playerHp: obs.self.hp,
      playerMaxHp: obs.self.maxHp,
      playerStamina: obs.self.stamina,
      healCharges: obs.self.healCharges,
      dodgeCd: obs.self.dodgeCooldownTicks,
      dashCd: obs.self.shadowDashCooldownTicks,
      hasDash: obs.self.abilities.includes('shadow_dash'),
      bossX: bx,
      bossHp: boss.hp,
      bossMaxHp: boss.maxHp,
      bossState: boss.aiState,
      bossPattern: boss.pattern,
      bossPhase: boss.phase,
      arenaMinX: boss.arenaMinX,
      arenaMaxX: boss.arenaMaxX,
      incomingGroundWave,
      incomingRain,
      incomingOrb,
    };
  }

  private getLegalActions(state: SimState, policy: PolicyConfig): BossMctsAction[] {
    const absDx = Math.abs(state.playerX - state.bossX);
    const actions: BossMctsAction[] = [];

    for (const a of ALL_BOSS_ACTIONS) {
      if (a === 'heal') {
        if (state.healCharges > 0 && state.playerHp < state.playerMaxHp * 0.85) {
          actions.push(a);
        }
      } else if (a === 'light_attack') {
        if (state.playerStamina >= 14 && absDx <= 88) {
          actions.push(a);
        }
      } else if (a === 'heavy_attack') {
        if (state.playerStamina >= 28 && absDx <= 88 && policy.aggressionBias >= 0.35) {
          actions.push(a);
        }
      } else if (a === 'dodge_through' || a === 'dodge_away') {
        if ((state.dodgeCd <= 0 && state.playerStamina >= 20) || (state.hasDash && state.dashCd <= 0 && state.playerStamina >= 18)) {
          actions.push(a);
        }
      } else if (a === 'block_parry') {
        if (state.playerStamina >= 18 && absDx <= 110) {
          actions.push(a);
        }
      } else {
        actions.push(a);
      }
    }

    return actions.length > 0 ? actions : ['approach'];
  }

  private selectUcb1(node: MctsNode): MctsNode {
    const logParent = Math.log(Math.max(1, node.visits));
    let best = node.children[0]!;
    let bestUcb = -Infinity;
    for (const child of node.children) {
      const mean = child.totalValue / Math.max(1, child.visits);
      const explore = 18 * Math.sqrt(logParent / Math.max(1, child.visits));
      const ucb = mean + explore;
      if (ucb > bestUcb) {
        bestUcb = ucb;
        best = child;
      }
    }
    return best;
  }

  private stepSim(
    state: SimState,
    action: BossMctsAction,
    policy: PolicyConfig,
    exp: { aggroWeight: number; dodgeWeight: number; parryWeight: number; healUrgencyWeight: number },
    rng: SeededRng,
  ): number {
    const absDx = Math.abs(state.playerX - state.bossX);
    const dirToBoss = state.bossX >= state.playerX ? 1 : -1;
    let reward = 0;

    const bossInvuln = state.bossState === 'phase_transition';
    const bossSafeWindow =
      state.bossState === 'recover' ||
      state.bossState === 'stagger' ||
      state.bossState === 'approach';
    const bossThreat =
      state.bossState === 'telegraph' || state.bossState === 'attack';

    const hpRatio = state.playerHp / state.playerMaxHp;

    // 1. Evaluate incoming projectile threats
    if (state.incomingGroundWave) {
      if (action === 'jump_evade' || action === 'dodge_through' || action === 'dodge_away') {
        reward += 24;
        state.incomingGroundWave = false;
      } else {
        state.playerHp = Math.max(0, state.playerHp - 22);
        reward -= 32;
      }
    }
    if (state.incomingRain) {
      if (action === 'dodge_away' || action === 'dodge_through' || action === 'approach' || action === 'retreat') {
        reward += 20;
        state.incomingRain = false;
      } else {
        state.playerHp = Math.max(0, state.playerHp - 24);
        reward -= 35;
      }
    }
    if (state.incomingOrb) {
      if (action === 'dodge_through' || action === 'dodge_away' || action === 'jump_evade') {
        reward += 18;
        state.incomingOrb = false;
      } else if (action === 'block_parry') {
        state.playerHp = Math.max(0, state.playerHp - 5);
        state.playerStamina = Math.max(0, state.playerStamina - 18);
        reward += 4;
      } else {
        state.playerHp = Math.max(0, state.playerHp - 18);
        reward -= 25;
      }
    }

    // 2. Evaluate action vs boss state
    if (action === 'heal') {
      const canSafeHeal =
        state.bossState === 'phase_transition' ||
        state.bossState === 'stagger' ||
        (state.bossState === 'recover' && absDx >= 130) ||
        (!bossThreat && absDx >= 220);

      if (canSafeHeal && hpRatio <= policy.bossHealThreshold + 0.15) {
        state.healCharges -= 1;
        state.playerHp = Math.min(state.playerMaxHp, state.playerHp + 48);
        reward += 38 * exp.healUrgencyWeight + (hpRatio < 0.35 ? 25 : 0);
      } else {
        reward -= 22;
      }
    } else if (action === 'light_attack' || action === 'heavy_attack') {
      const cost = action === 'heavy_attack' ? 28 : 14;
      const dmg = action === 'heavy_attack' ? 50 : 24;
      if (bossInvuln) {
        reward -= 12;
      } else if (bossSafeWindow && absDx <= 86) {
        state.bossHp = Math.max(0, state.bossHp - dmg);
        state.playerStamina = Math.max(0, state.playerStamina - cost);
        const heavyBonus =
          action === 'heavy_attack'
            ? (state.bossState === 'stagger' || state.bossState === 'recover' ? 14 : -4) *
              (0.5 + policy.preferHeavyRatio)
            : 8 * (1.2 - policy.preferHeavyRatio);
        reward += (dmg * 0.75 + heavyBonus) * exp.aggroWeight;
      } else if (bossThreat && absDx <= 115) {
        // Trading into a boss telegraph/attack usually gets punished
        state.playerHp = Math.max(0, state.playerHp - 26);
        state.playerStamina = Math.max(0, state.playerStamina - cost);
        reward -= 28;
      } else {
        reward -= 8;
      }
    } else if (action === 'dodge_through' || action === 'dodge_away') {
      state.playerStamina = Math.max(0, state.playerStamina - 20);
      state.dodgeCd = 20;
      const move = action === 'dodge_through' ? dirToBoss * 110 : -dirToBoss * 110;
      state.playerX = Math.max(state.arenaMinX + 20, Math.min(state.arenaMaxX - 20, state.playerX + move));

      if (bossThreat) {
        const bonus =
          action === 'dodge_away' && state.bossPattern === 'cinder_nova'
            ? 32
            : action === 'dodge_through' && state.bossPattern !== 'cinder_nova'
              ? 28
              : 22;
        reward += bonus * policy.dodgePreference * exp.dodgeWeight;
      } else {
        reward -= 8;
      }
    } else if (action === 'block_parry') {
      const meleeThreat =
        bossThreat &&
        state.bossPattern !== 'blood_orb_volley' &&
        state.bossPattern !== 'cinder_wave' &&
        state.bossPattern !== 'ember_rain' &&
        state.bossPattern !== 'cinder_nova';

      if (meleeThreat && absDx <= 105) {
        const parrySuccess = rng.next() < policy.parryAttemptRate;
        if (parrySuccess) {
          state.bossState = 'stagger';
          state.playerStamina = Math.min(100, state.playerStamina + 15);
          reward += 34 * policy.blockPreference * exp.parryWeight;
        } else {
          state.playerHp = Math.max(0, state.playerHp - 7);
          state.playerStamina = Math.max(0, state.playerStamina - 18);
          reward += 14 * policy.blockPreference;
        }
      } else {
        reward -= 12;
      }
    } else if (action === 'jump_evade') {
      if (
        bossThreat &&
        (state.bossPattern === 'sanctified_lunge' ||
          state.bossPattern === 'ash_step_thrust' ||
          state.bossPattern === 'cinder_wave' ||
          state.bossPattern === 'plunge_shockwave')
      ) {
        reward += 22;
      } else {
        reward -= 4;
      }
    } else if (action === 'approach') {
      const step = dirToBoss * 55;
      state.playerX = Math.max(state.arenaMinX + 20, Math.min(state.arenaMaxX - 20, state.playerX + step));
      if (!bossThreat && absDx > 80) {
        reward += 10 * policy.aggressionBias;
      } else if (bossThreat && absDx < 120) {
        state.playerHp = Math.max(0, state.playerHp - 22);
        reward -= 24;
      }
    } else if (action === 'retreat') {
      state.playerX = Math.max(
        state.arenaMinX + 20,
        Math.min(state.arenaMaxX - 20, state.playerX - dirToBoss * 65),
      );
      if (bossThreat && absDx < 120) {
        reward += 12;
      } else {
        reward -= 4;
      }
    }

    // Passive stamina regen & boss state advance in rollout
    state.playerStamina = Math.min(100, state.playerStamina + 12);
    state.dodgeCd = Math.max(0, state.dodgeCd - 12);
    state.dashCd = Math.max(0, state.dashCd - 12);

    if (state.bossState === 'telegraph') {
      state.bossState = 'recover';
    } else if (state.bossState === 'recover' || state.bossState === 'stagger' || state.bossState === 'phase_transition') {
      state.bossState = 'approach';
    } else if (state.bossState === 'approach') {
      state.bossState = 'telegraph';
    }

    return reward;
  }
}
