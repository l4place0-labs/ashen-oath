import { FIXED_DT, type BalanceConfig } from '../core/config/balance.js';
import { GameCore } from '../core/GameCore.js';
import type { SeededRng } from '../core/rng/SeededRng.js';
import type {
  AbilityId,
  BossId,
  DeepPartial,
  EndingType,
  LoreId,
  RelicId,
  RoomId,
  ShortcutId,
} from '../core/types/common.js';
import type { GameEvent } from '../core/types/events.js';
import type { PlayerInput, ReplayData } from '../core/types/input.js';
import type { AiObservation, CoreStats } from '../core/types/snapshot.js';
import { ActionController, ReplayRecorder } from './ActionController.js';
import {
  createInitialAiMemory,
  ObservationAdapter,
  type AiMemory,
} from './ObservationAdapter.js';
import {
  createAiPolicyRng,
  getPolicyConfig,
  type AiPolicyName,
  type PolicyConfig,
} from './policies.js';
import { StrategicPlanner, type StrategicGoal } from './StrategicPlanner.js';
import { PolicyExperience, TacticalPlanner } from './TacticalPlanner.js';

export interface AiAgentOptions {
  policy: AiPolicyName;
  masterSeed: number;
  paramVariantId?: string;
  startingRoomId?: RoomId;
}

export class AiAgent {
  readonly policyName: AiPolicyName;
  readonly policy: PolicyConfig;
  readonly rng: SeededRng;
  readonly memory: AiMemory;
  readonly experience: PolicyExperience;

  private readonly observationAdapter = new ObservationAdapter();
  private readonly strategicPlanner = new StrategicPlanner();
  private readonly tacticalPlanner = new TacticalPlanner();
  private readonly actionController = new ActionController();
  private readonly reactionDelayTicks: number;

  private activeAttackTracking = false;
  private attackTargetHpSnapshot = 0;

  constructor(options: AiAgentOptions) {
    this.policyName = options.policy;
    this.policy = getPolicyConfig(options.policy);
    this.rng = createAiPolicyRng(options.masterSeed, options.paramVariantId ?? 'default');
    this.memory = createInitialAiMemory(options.startingRoomId ?? 'fv_outskirts');
    this.experience = new PolicyExperience();
    this.reactionDelayTicks =
      this.policy.reactionDelayMax > 0
        ? this.rng.int(this.policy.reactionDelayMin, this.policy.reactionDelayMax)
        : 0;
  }

  decideInput(obs: AiObservation): PlayerInput {
    const { live, delayed } = this.observationAdapter.observe(
      obs,
      this.memory,
      this.reactionDelayTicks,
    );

    // Track attack outcome purely from observed enemy/boss HP changes
    this.trackAttackOutcome(live);

    const goal = this.strategicPlanner.selectGoal(live, this.memory, this.policy);
    const intent = this.tacticalPlanner.decide(
      live,
      delayed,
      goal,
      this.strategicPlanner,
      this.policy,
      this.experience,
      this.rng,
    );

    const input = this.actionController.step(live, intent);

    // Record local interaction bookkeeping when interactPressed is emitted
    if (input.interactPressed && goal.kind === 'interact') {
      this.markGoalInteracted(goal);
    }

    return input;
  }

  private markGoalInteracted(goal: Extract<StrategicGoal, { kind: 'interact' }>): void {
    const roomMem = this.memory.discoveredRooms.get(goal.roomId);
    if (!roomMem) return;
    if (goal.targetKind === 'checkpoint') {
      roomMem.interactedCheckpoints.add(goal.id as Parameters<typeof roomMem.interactedCheckpoints.add>[0]);
    } else if (goal.targetKind === 'npc') {
      roomMem.talkedNpcIds.add(goal.id as Parameters<typeof roomMem.talkedNpcIds.add>[0]);
      if (!this.memory.talkedNpcIds.includes(goal.id as never)) {
        this.memory.talkedNpcIds.push(goal.id as never);
      }
    } else if (goal.targetKind === 'lore') {
      roomMem.readLoreIds.add(goal.id as Parameters<typeof roomMem.readLoreIds.add>[0]);
    } else if (goal.targetKind === 'shrine') {
      roomMem.usedShrineIds.add(goal.id);
    }
  }

  private trackAttackOutcome(obs: AiObservation): void {
    const isAttacking =
      obs.self.state === 'LightAttack' || obs.self.state === 'HeavyAttack';
    const currentTotalEnemyHp =
      obs.visibleEntities.enemies.reduce((acc, e) => acc + e.hp, 0) +
      (obs.visibleEntities.boss ? obs.visibleEntities.boss.hp : 0);

    if (isAttacking && !this.activeAttackTracking) {
      this.activeAttackTracking = true;
      this.attackTargetHpSnapshot = currentTotalEnemyHp;
    } else if (!isAttacking && this.activeAttackTracking) {
      this.activeAttackTracking = false;
      const landed = currentTotalEnemyHp < this.attackTargetHpSnapshot;
      this.experience.recordAttackOutcome(landed);
    }
  }

  recordStepEvents(events: readonly GameEvent[]): void {
    this.experience.recordEvents(events);
  }

  getMctsInvocations(): number {
    return this.tacticalPlanner.mctsInvocations;
  }
}

export interface RunPlaythroughOptions {
  policy: AiPolicyName;
  masterSeed: number;
  paramVariantId?: string;
  balanceOverrides?: DeepPartial<BalanceConfig>;
  startingRoomId?: RoomId;
  maxTicks?: number;
}

export interface PlaythroughResult {
  policy: AiPolicyName;
  masterSeed: number;
  paramVariantId: string;
  completed: boolean;
  timedOut: boolean;
  softlocked: boolean;
  endingType: EndingType | null;
  totalTicks: number;
  durationSeconds: number;
  deaths: number;
  roomsDiscovered: number;
  discoveredRoomIds: RoomId[];
  abilitiesUnlocked: AbilityId[];
  defeatedBosses: BossId[];
  collectedRelics: RelicId[];
  loreReadIds: LoreId[];
  unlockedShortcuts: ShortcutId[];
  bossTtkTicks: Partial<Record<BossId, number>>;
  abilityUnlockTicks: Partial<Record<AbilityId, number>>;
  mctsInvocations: number;
  stats: CoreStats;
  events: GameEvent[];
  milestones: string[];
  experienceSnapshot: ReturnType<PolicyExperience['getWeightsSnapshot']>;
  finalStateHash: string;
  replay: ReplayData;
}

export function runAiPlaythrough(options: RunPlaythroughOptions): PlaythroughResult {
  const paramVariantId = options.paramVariantId ?? 'default';
  const maxTicks = options.maxTicks ?? 42_000;
  const startingRoomId = options.startingRoomId ?? 'fv_outskirts';

  const core = new GameCore({
    masterSeed: options.masterSeed,
    paramVariantId,
    balanceOverrides: options.balanceOverrides,
    startingRoomId,
  });

  const agent = new AiAgent({
    policy: options.policy,
    masterSeed: options.masterSeed,
    paramVariantId,
    startingRoomId,
  });

  const recorder = new ReplayRecorder();
  const initialStateHash = core.getStateHash();
  const allEvents: GameEvent[] = [];
  const expectedEventSignature: string[] = [];
  const milestones: string[] = [`START:${startingRoomId}`];

  let endingType: EndingType | null = null;
  let softlocked = false;
  let completed = false;

  const bossTtkTicks: Partial<Record<BossId, number>> = {};
  const abilityUnlockTicks: Partial<Record<AbilityId, number>> = {};

  for (let t = 0; t < maxTicks; t += 1) {
    const obs = core.getAiObservation();
    const input = agent.decideInput(obs);
    recorder.record(input);

    const stepResult = core.step(input);
    if (stepResult.events.length > 0) {
      agent.recordStepEvents(stepResult.events);
      for (const ev of stepResult.events) {
        allEvents.push(ev);
        expectedEventSignature.push(`${ev.tick}:${ev.type}`);

        if (ev.type === 'ROOM_DISCOVERED') {
          milestones.push(`ROOM:${ev.payload.roomId}`);
        } else if (ev.type === 'BOSS_STARTED') {
          milestones.push(`BOSS_STARTED:${ev.payload.bossId}`);
        } else if (ev.type === 'BOSS_DEFEATED') {
          bossTtkTicks[ev.payload.bossId] = ev.payload.durationTicks;
          milestones.push(`BOSS_DEFEATED:${ev.payload.bossId}`);
        } else if (ev.type === 'ABILITY_UNLOCKED') {
          abilityUnlockTicks[ev.payload.ability] = ev.tick;
          milestones.push(`ABILITY:${ev.payload.ability}`);
        } else if (ev.type === 'PLAYER_SOFTLOCKED') {
          softlocked = true;
        } else if (ev.type === 'GAME_COMPLETED') {
          endingType = ev.payload.endingType;
          milestones.push(`GAME_COMPLETED:${ev.payload.endingType}`);
        }
      }
    }

    if (stepResult.completed) {
      completed = true;
      break;
    }
  }

  const finalSnap = core.getSnapshot();
  const finalStateHash = core.getStateHash();
  const totalTicks = core.getTick();

  const replay: ReplayData = {
    version: 1,
    masterSeed: options.masterSeed,
    paramVariantId,
    balanceOverrides: options.balanceOverrides,
    policyName: options.policy,
    initialStateHash,
    expectedFinalHash: finalStateHash,
    expectedEventSignature,
    totalTicks,
    runs: recorder.getRuns(),
  };

  return {
    policy: options.policy,
    masterSeed: options.masterSeed,
    paramVariantId,
    completed,
    timedOut: !completed,
    softlocked,
    endingType,
    totalTicks,
    durationSeconds: Number((totalTicks * FIXED_DT).toFixed(2)),
    deaths: finalSnap.stats.deaths,
    roomsDiscovered: finalSnap.discoveredRooms.length,
    discoveredRoomIds: [...finalSnap.discoveredRooms],
    abilitiesUnlocked: [...finalSnap.player.abilities],
    defeatedBosses: [...finalSnap.defeatedBosses],
    collectedRelics: [...finalSnap.collectedRelics],
    loreReadIds: [...finalSnap.loreReadIds],
    unlockedShortcuts: [...finalSnap.unlockedShortcuts],
    bossTtkTicks,
    abilityUnlockTicks,
    mctsInvocations: agent.getMctsInvocations(),
    stats: { ...finalSnap.stats },
    events: allEvents,
    milestones,
    experienceSnapshot: agent.experience.getWeightsSnapshot(),
    finalStateHash,
    replay,
  };
}
